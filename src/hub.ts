import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { WebSocket } from 'ws';
import { ClipboardWatcher, hashText } from './clipboard';
import { detectAllClients } from './detector';
import { Store } from './store';
import type {
  AdapterType,
  AgentConfig,
  AgentRuntimeStatus,
  DetectedClientInfo,
  PendingTask,
  RunLogEntry,
  RunRecord,
} from './types';

export interface BridgeClientInfo {
  agentId: string;
  ws: WebSocket;
  meta: Record<string, unknown>;
  connectedAt: string;
  lastSeen: string;
}

export interface PendingTaskEntry {
  task: PendingTask;
  resolve: (result: { content: string; metadata?: Record<string, unknown> }) => void;
  reject: (err: Error) => void;
  timeoutTimer?: NodeJS.Timeout;
}

export interface RunControl {
  abortController: AbortController;
  paused: boolean;
  resumeWaiters: Array<() => void>;
  completionPromise?: Promise<RunRecord>;
}

export class Hub extends EventEmitter {
  readonly store: Store;
  readonly clipboardWatcher: ClipboardWatcher;
  private bridgeClients: Map<string, BridgeClientInfo> = new Map();
  private mcpHeartbeats: Map<string, string> = new Map();
  private pendingTasks: Map<string, PendingTaskEntry> = new Map();
  private runControls: Map<string, RunControl> = new Map();
  private detectedClients: DetectedClientInfo[] = [];
  private latestClipboardCandidate: {
    taskId: string;
    agentId: string;
    text: string;
    hash: string;
    capturedAt: string;
  } | null = null;

  constructor(store: Store, initialDetectedClients: DetectedClientInfo[] = []) {
    super();
    this.store = store;
    this.detectedClients = initialDetectedClients;
    this.clipboardWatcher = new ClipboardWatcher();

    this.clipboardWatcher.on('change', (payload: { text: string; hash: string }) => {
      this.handleClipboardChange(payload.text, payload.hash);
    });

    if (this.store.getSettings().clipboardWatcherEnabled) {
      void this.clipboardWatcher.start().catch(() => {
        // Ignore clipboard startup failures in headless environments
      });
    }
  }

  getDetectedClients(): DetectedClientInfo[] {
    return structuredClone(this.detectedClients);
  }

  async refreshDetectedClients(): Promise<DetectedClientInfo[]> {
    this.detectedClients = await detectAllClients(this);
    this.emit('clients:detected', this.getDetectedClients());
    this.emit('agents:status', this.getAgentStatuses());
    return this.getDetectedClients();
  }

  appendRunLog(
    runId: string,
    entry: Omit<RunLogEntry, 'id' | 'runId' | 'timestamp'>
  ): RunLogEntry | undefined {
    const run = this.store.getRun(runId);
    if (!run) return undefined;
    const full: RunLogEntry = {
      ...entry,
      id: `log_${crypto.randomBytes(5).toString('hex')}`,
      runId,
      timestamp: new Date().toISOString(),
    };
    run.logs = Array.isArray(run.logs) ? run.logs : [];
    run.logs.push(full);
    if (run.logs.length > 500) {
      run.logs = run.logs.slice(run.logs.length - 500);
    }
    run.updatedAt = full.timestamp;
    this.store.saveRun(run);
    this.emit('run:log', full);
    return full;
  }

  shutdown(): void {
    this.clipboardWatcher.stop();
    for (const [taskId] of this.pendingTasks) {
      this.cancelPendingTask(taskId, 'Hub shutting down');
    }
    for (const [runId] of this.runControls) {
      this.abortRun(runId);
    }
    for (const client of this.bridgeClients.values()) {
      try {
        client.ws.close();
      } catch {
        // Ignore
      }
    }
    this.bridgeClients.clear();
  }

  private handleClipboardChange(text: string, hash: string): void {
    const waitingClipboardTasks = Array.from(this.pendingTasks.values())
      .map((e) => e.task)
      .filter((t) => t.status === 'waiting' && t.adapter === 'clipboard_relay');

    if (waitingClipboardTasks.length === 0) return;
    const targetTask = waitingClipboardTasks[waitingClipboardTasks.length - 1];
    if (targetTask.clipboardPromptHash && targetTask.clipboardPromptHash === hash) {
      return;
    }

    const agent = this.store.getAgent(targetTask.agentId);
    if (agent?.config.clipboardAutoForward) {
      this.submitTaskResponse(targetTask.id, text, {
        source: 'clipboard_auto',
        hash,
      });
      return;
    }

    this.latestClipboardCandidate = {
      taskId: targetTask.id,
      agentId: targetTask.agentId,
      text,
      hash,
      capturedAt: new Date().toISOString(),
    };
    this.emit('clipboard:captured', {
      taskId: targetTask.id,
      agentId: targetTask.agentId,
      preview: text.length > 600 ? `${text.slice(0, 600)}...` : text,
      fullText: text,
      hash,
      capturedAt: this.latestClipboardCandidate.capturedAt,
    });
  }

  getLatestClipboardCandidate() {
    return this.latestClipboardCandidate;
  }

  clearClipboardCandidate(taskId?: string): void {
    if (!taskId || this.latestClipboardCandidate?.taskId === taskId) {
      this.latestClipboardCandidate = null;
    }
  }

  touchMcpAgent(agentId: string): void {
    const now = new Date().toISOString();
    this.mcpHeartbeats.set(agentId, now);
    this.emit('agents:status', this.getAgentStatuses());
  }

  registerBridgeClient(agentId: string, ws: WebSocket, meta: Record<string, unknown> = {}): void {
    const existing = this.bridgeClients.get(agentId);
    if (existing && existing.ws !== ws) {
      try {
        existing.ws.close();
      } catch {
        // Ignore
      }
    }
    const now = new Date().toISOString();
    this.bridgeClients.set(agentId, {
      agentId,
      ws,
      meta,
      connectedAt: now,
      lastSeen: now,
    });
    this.emit('agents:status', this.getAgentStatuses());

    for (const entry of this.pendingTasks.values()) {
      if (
        entry.task.agentId === agentId &&
        entry.task.adapter === 'web_bridge' &&
        entry.task.status === 'waiting'
      ) {
        this.dispatchBridgeTask(entry.task);
      }
    }
  }

  touchBridgeClient(agentId: string, meta?: Record<string, unknown>): void {
    const info = this.bridgeClients.get(agentId);
    if (!info) return;
    info.lastSeen = new Date().toISOString();
    if (meta) {
      info.meta = { ...info.meta, ...meta };
    }
  }

  unregisterBridgeClient(agentId: string, ws: WebSocket): void {
    const existing = this.bridgeClients.get(agentId);
    if (existing && existing.ws === ws) {
      this.bridgeClients.delete(agentId);
      this.emit('agents:status', this.getAgentStatuses());
    }
  }

  getBridgeClient(agentId: string): BridgeClientInfo | undefined {
    const info = this.bridgeClients.get(agentId);
    if (!info || info.ws.readyState !== 1) return undefined;
    return info;
  }

  dispatchBridgeTask(task: PendingTask): boolean {
    const client = this.getBridgeClient(task.agentId);
    if (!client) return false;
    try {
      task.status = 'claimed';
      client.ws.send(
        JSON.stringify({
          type: 'dispatch',
          taskId: task.id,
          runId: task.runId,
          agentId: task.agentId,
          fromAgentId: task.fromAgentId,
          prompt: task.prompt,
          systemPrompt: task.systemPrompt ?? '',
        })
      );
      this.emit('task:updated', structuredClone(task));
      return true;
    } catch {
      task.status = 'waiting';
      return false;
    }
  }

  getAgentStatuses(): AgentRuntimeStatus[] {
    const agents = this.store.listAgents();
    const nowMs = Date.now();
    const dshDetected = this.detectedClients.find((c) => c.id === 'deepseek-harness');
    const codexDetected = this.detectedClients.find((c) => c.id === 'codex');

    return agents.map((agent) => {
      const waitingTaskCount = this.listPendingTasks(agent.id).length;
      const bridge = this.getBridgeClient(agent.id);
      const mcpSeen = this.mcpHeartbeats.get(agent.id);

      let online = false;
      let lastSeen: string | undefined;
      let detail: string | undefined;

      switch (agent.adapter) {
        case 'mcp': {
          lastSeen = mcpSeen;
          if (mcpSeen && nowMs - Date.parse(mcpSeen) < 120_000) {
            online = true;
            detail = 'MCP 已连接';
          } else {
            detail = '等待 MCP 客户端连接';
          }
          break;
        }
        case 'web_bridge': {
          if (bridge) {
            online = true;
            lastSeen = bridge.lastSeen;
            const url = typeof bridge.meta.url === 'string' ? bridge.meta.url : '';
            detail = url ? `浏览器已挂载: ${url}` : '浏览器桥接已连接';
          } else {
            detail = '未检测到浏览器桥接标签页';
          }
          break;
        }
        case 'clipboard_relay': {
          online = true;
          detail = agent.config.clipboardAutoForward
            ? '剪贴板中继（自动捕获转发）'
            : '剪贴板中继（复制/确认回传）';
          break;
        }
        case 'folder_bridge': {
          online = true;
          detail = `文件夹桥接: ${agent.config.folderDir || '默认目录'}`;
          break;
        }
        case 'cli': {
          const preset = agent.config.cliPreset || 'generic';
          if (preset === 'dsh') {
            online = Boolean(agent.config.dshBinPath || dshDetected?.installed);
            detail = online
              ? `原生 DSH CLI (${agent.config.cliModel || dshDetected?.defaultModel || 'deepseek-flash'} · ${agent.config.dshProvider || dshDetected?.defaultProvider || 'deepseek-account'})`
              : '未检测到 dsh CLI';
          } else if (preset === 'codex') {
            online = Boolean(agent.config.cliCommand || codexDetected?.installed);
            detail = online
              ? `原生 Codex CLI (${agent.config.codexSandbox || 'read-only'} · ${agent.config.cliModel || codexDetected?.defaultModel || '默认模型'})`
              : '未检测到 codex CLI';
          } else {
            online = Boolean(agent.config.cliCommand?.trim());
            detail = online ? `CLI: ${agent.config.cliCommand}` : '未配置 CLI 命令';
          }
          break;
        }
        case 'api': {
          online = Boolean(agent.config.apiKey?.trim() || agent.config.apiBaseUrl?.trim());
          detail = online
            ? `API (${agent.config.apiFormat || 'openai'}): ${agent.config.model || '未指定模型'}`
            : '未配置 API Key / Base URL';
          break;
        }
        case 'desktop_ui': {
          online = false;
          detail = '预留备用通道（当前未启用）';
          break;
        }
      }

      return {
        agentId: agent.id,
        online,
        connectionType: agent.adapter,
        lastSeen,
        detail,
        waitingTaskCount,
      };
    });
  }

  createPendingTask(params: {
    runId: string;
    stepId: string;
    agentId: string;
    adapter: AdapterType;
    fromAgentId: string;
    prompt: string;
    systemPrompt?: string;
    clipboardPromptHash?: string;
    metadata?: Record<string, unknown>;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): { task: PendingTask; promise: Promise<{ content: string; metadata?: Record<string, unknown> }> } {
    const task: PendingTask = {
      id: `task_${crypto.randomBytes(6).toString('hex')}`,
      runId: params.runId,
      stepId: params.stepId,
      agentId: params.agentId,
      adapter: params.adapter,
      fromAgentId: params.fromAgentId,
      prompt: params.prompt,
      systemPrompt: params.systemPrompt,
      status: 'waiting',
      createdAt: new Date().toISOString(),
      clipboardPromptHash: params.clipboardPromptHash ?? hashText(params.prompt),
      metadata: params.metadata,
    };

    const promise = new Promise<{ content: string; metadata?: Record<string, unknown> }>(
      (resolve, reject) => {
        const entry: PendingTaskEntry = {
          task,
          resolve,
          reject,
        };

        if (params.timeoutMs && params.timeoutMs > 0) {
          entry.timeoutTimer = setTimeout(() => {
            if (this.pendingTasks.has(task.id)) {
              this.cancelPendingTask(task.id, `Task ${task.id} timed out after ${params.timeoutMs}ms`);
            }
          }, params.timeoutMs);
          entry.timeoutTimer.unref?.();
        }

        if (params.signal) {
          const onAbort = () => {
            this.cancelPendingTask(task.id, 'Task aborted');
          };
          if (params.signal.aborted) {
            onAbort();
            return;
          }
          params.signal.addEventListener('abort', onAbort, { once: true });
        }

        this.pendingTasks.set(task.id, entry);
        this.emit('task:created', structuredClone(task));
      }
    );

    return { task, promise };
  }

  listPendingTasks(agentId?: string): PendingTask[] {
    return Array.from(this.pendingTasks.values())
      .map((e) => e.task)
      .filter((t) => (t.status === 'waiting' || t.status === 'claimed') && (!agentId || t.agentId === agentId))
      .map((t) => structuredClone(t));
  }

  getPendingTask(taskId: string): PendingTask | undefined {
    const entry = this.pendingTasks.get(taskId);
    return entry ? structuredClone(entry.task) : undefined;
  }

  submitTaskResponse(
    taskId: string,
    content: string,
    metadata?: Record<string, unknown>
  ): boolean {
    const entry = this.pendingTasks.get(taskId);
    if (!entry) return false;

    if (entry.timeoutTimer) {
      clearTimeout(entry.timeoutTimer);
    }
    entry.task.status = 'completed';
    this.pendingTasks.delete(taskId);
    this.clearClipboardCandidate(taskId);
    this.emit('task:resolved', {
      taskId,
      runId: entry.task.runId,
      agentId: entry.task.agentId,
      status: 'completed',
    });
    entry.resolve({ content, metadata });
    return true;
  }

  cancelPendingTask(taskId: string, reason = 'Cancelled'): boolean {
    const entry = this.pendingTasks.get(taskId);
    if (!entry) return false;

    if (entry.timeoutTimer) {
      clearTimeout(entry.timeoutTimer);
    }
    entry.task.status = 'cancelled';
    this.pendingTasks.delete(taskId);
    this.clearClipboardCandidate(taskId);
    this.emit('task:resolved', {
      taskId,
      runId: entry.task.runId,
      agentId: entry.task.agentId,
      status: 'cancelled',
      reason,
    });
    entry.reject(new Error(reason));
    return true;
  }

  registerRunControl(runId: string, control: RunControl): void {
    this.runControls.set(runId, control);
  }

  getRunControl(runId: string): RunControl | undefined {
    return this.runControls.get(runId);
  }

  cleanupRunControl(runId: string): void {
    this.runControls.delete(runId);
  }

  pauseRun(runId: string): boolean {
    const ctrl = this.runControls.get(runId);
    if (!ctrl) return false;
    ctrl.paused = true;
    const run = this.store.getRun(runId);
    if (run && run.status === 'running') {
      run.status = 'paused';
      run.updatedAt = new Date().toISOString();
      this.store.saveRun(run);
      this.emit('run:updated', run);
    }
    return true;
  }

  resumeRun(runId: string): boolean {
    const ctrl = this.runControls.get(runId);
    if (!ctrl) return false;
    ctrl.paused = false;
    const waiters = ctrl.resumeWaiters.splice(0, ctrl.resumeWaiters.length);
    for (const fn of waiters) fn();
    const run = this.store.getRun(runId);
    if (run && run.status === 'paused') {
      run.status = 'running';
      run.updatedAt = new Date().toISOString();
      this.store.saveRun(run);
      this.emit('run:updated', run);
    }
    return true;
  }

  abortRun(runId: string): boolean {
    const ctrl = this.runControls.get(runId);
    if (ctrl) {
      ctrl.paused = false;
      const waiters = ctrl.resumeWaiters.splice(0, ctrl.resumeWaiters.length);
      for (const fn of waiters) fn();
      ctrl.abortController.abort();
    }
    for (const entry of Array.from(this.pendingTasks.values())) {
      if (entry.task.runId === runId) {
        this.cancelPendingTask(entry.task.id, 'Run aborted');
      }
    }
    const run = this.store.getRun(runId);
    if (
      run &&
      (run.status === 'running' ||
        run.status === 'paused' ||
        run.status === 'waiting_input' ||
        run.status === 'review_failed')
    ) {
      run.status = 'aborted';
      run.updatedAt = new Date().toISOString();
      this.store.saveRun(run);
      this.emit('run:updated', run);
      return true;
    }
    return Boolean(ctrl);
  }

  async waitIfPaused(runId: string): Promise<void> {
    const ctrl = this.runControls.get(runId);
    if (!ctrl || !ctrl.paused) return;
    await new Promise<void>((resolve) => {
      ctrl.resumeWaiters.push(resolve);
    });
  }

  async waitForPendingTaskForAgent(agentId: string, timeoutMs: number): Promise<PendingTask | null> {
    const existing = this.listPendingTasks(agentId).find((t) => t.status === 'waiting');
    if (existing) {
      return existing;
    }
    return new Promise<PendingTask | null>((resolve) => {
      const onCreated = (task: PendingTask) => {
        if (task.agentId === agentId) {
          cleanup();
          resolve(task);
        }
      };
      const timer = setTimeout(() => {
        cleanup();
        resolve(null);
      }, timeoutMs);
      timer.unref?.();
      const cleanup = () => {
        clearTimeout(timer);
        this.off('task:created', onCreated);
      };
      this.on('task:created', onCreated);
    });
  }
}

export function buildFormattedRelayPrompt(agent: AgentConfig, prompt: string): string {
  const sys = agent.systemPrompt?.trim();
  if (!sys) return prompt;
  return `[角色设定: ${agent.name}]\n${sys}\n\n${prompt}`;
}
