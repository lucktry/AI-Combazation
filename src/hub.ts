import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import type { WebSocket } from 'ws';
import { ClipboardWatcher, hashText } from './clipboard';
import { detectAllClients } from './detector';
import { evaluateAgentReadOnlyCapability } from './diagnostics';
import { ModelDiscoveryService } from './model-discovery';
import { Store } from './store';
import type {
  AdapterType,
  AgentConfig,
  AgentConnectionState,
  AgentRuntimeStatus,
  DetectedClientInfo,
  PendingTask,
  RunLiveProgress,
  RunLogEntry,
  RunRecord,
  WorkspaceLockInfo,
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

export type InMemoryGatePhase = 'acquiring_lock' | 'verifying' | 'verified_dispatching';

export interface ActiveGateWorker {
  ownerToken: string;
  gateId: string;
  phase: InMemoryGatePhase;
  epoch: number;
  abortController: AbortController;
  promise?: Promise<void>;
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
  readonly modelDiscovery: ModelDiscoveryService;
  private bridgeClients: Map<string, BridgeClientInfo> = new Map();
  private mcpHeartbeats: Map<string, string> = new Map();
  private pendingTasks: Map<string, PendingTaskEntry> = new Map();
  private runControls: Map<string, RunControl> = new Map();
  private runLiveProgress: Map<string, RunLiveProgress> = new Map();
  private detectedClients: DetectedClientInfo[] = [];
  private verifiedAgents: Map<string, { verifiedAt: string; detail?: string }> = new Map();
  private agentLastErrors: Map<string, { at: string; message: string }> = new Map();
  private activeAgentRuns: Map<string, { runId: string; taskTitle: string; startedAt: string }> =
    new Map();
  private workspaceLocks: Map<
    string,
    {
      workspaceDir: string;
      activeRunId: string;
      activeOwnerToken?: string;
      waiters: Array<{
        runId: string;
        ownerToken?: string;
        resolve: () => void;
        reject: (err: Error) => void;
      }>;
    }
  > = new Map();
  private runWorkspaceKeys: Map<string, string> = new Map();
  private activeGateWorkers: Map<string, ActiveGateWorker> = new Map();
  private gateWorkerEpochSeq = 0;
  private shuttingDown = false;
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
    this.modelDiscovery = new ModelDiscoveryService(store.dataDir, store.vault);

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

  setRunLiveProgress(progress: RunLiveProgress): void {
    const copy: RunLiveProgress = { ...progress };
    this.runLiveProgress.set(progress.runId, copy);
    this.emit('run:progress', copy);
  }

  emitNodeStatus(payload: {
    runId: string;
    stepId: string;
    stepType?: string;
    round?: number;
    agentId?: string;
    agentName?: string;
    status: 'running' | 'waiting_input' | 'completed' | 'failed';
    verdict?: string;
    durationMs?: number;
    updatedAt?: string;
  }): void {
    this.emit('node:status', {
      ...payload,
      updatedAt: payload.updatedAt || new Date().toISOString(),
    });
  }

  getRunLiveProgress(runId: string): RunLiveProgress | undefined {
    const entry = this.runLiveProgress.get(runId);
    return entry ? { ...entry } : undefined;
  }

  getAllRunLiveProgress(): Record<string, RunLiveProgress> {
    const out: Record<string, RunLiveProgress> = {};
    for (const [k, v] of this.runLiveProgress.entries()) {
      out[k] = { ...v };
    }
    return out;
  }

  isShuttingDown(): boolean {
    return this.shuttingDown;
  }

  shutdown(): void {
    this.shuttingDown = true;
    this.clipboardWatcher.stop();
    for (const [runId] of this.activeGateWorkers) {
      this.cancelGateWorker(runId);
    }
    for (const [taskId] of this.pendingTasks) {
      this.cancelPendingTask(taskId, 'Hub shutting down');
    }
    // Graceful shutdown (SIGINT/SIGTERM) must NOT call abortRun() or mark runs/handoffs/gates 'aborted'.
    // Stop in-memory waiters and signal child processes so startup recovery cleanly handles
    // unclaimed resume, claimed/dispatched unknown-outcome, and pending human_gate preservation.
    for (const [, ctrl] of this.runControls) {
      ctrl.paused = false;
      const waiters = ctrl.resumeWaiters.splice(0, ctrl.resumeWaiters.length);
      for (const fn of waiters) fn();
      ctrl.abortController.abort(new Error('Hub shutting down'));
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
    this.verifiedAgents.set(agentId, { verifiedAt: now, detail: 'MCP 实时通信已验证' });
    this.agentLastErrors.delete(agentId);
    this.emit('agents:status', this.getAgentStatuses());
  }

  markAgentRunning(agentId: string, runId: string, taskTitle: string): void {
    this.activeAgentRuns.set(agentId, {
      runId,
      taskTitle,
      startedAt: new Date().toISOString(),
    });
    this.emit('agents:status', this.getAgentStatuses());
  }

  markAgentIdle(agentId: string, runId?: string): void {
    const cur = this.activeAgentRuns.get(agentId);
    if (cur && (!runId || cur.runId === runId)) {
      this.activeAgentRuns.delete(agentId);
      this.emit('agents:status', this.getAgentStatuses());
    }
  }

  markAgentVerified(agentId: string, detail?: string): void {
    this.verifiedAgents.set(agentId, {
      verifiedAt: new Date().toISOString(),
      detail,
    });
    this.agentLastErrors.delete(agentId);
    this.emit('agents:status', this.getAgentStatuses());
  }

  markAgentError(agentId: string, message: string): void {
    this.agentLastErrors.set(agentId, {
      at: new Date().toISOString(),
      message,
    });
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
    const agyDetected = this.detectedClients.find((c) => c.id === 'antigravity');

    const STATE_LABELS: Record<AgentConnectionState, string> = {
      not_installed: '未安装',
      installed: '已安装',
      auth_detected: '已检测到登录信息',
      verified: '连接验证通过',
      running: '正在执行',
      offline_or_error: '离线或异常',
    };

    return agents.map((agent) => {
      const waitingTaskCount = this.listPendingTasks(agent.id).length;
      const bridge = this.getBridgeClient(agent.id);
      const mcpSeen = this.mcpHeartbeats.get(agent.id);
      const verified = this.verifiedAgents.get(agent.id);
      const lastErr = this.agentLastErrors.get(agent.id);
      const activeRun = this.activeAgentRuns.get(agent.id);

      let state: AgentConnectionState = 'not_installed';
      let online = false;
      let lastSeen: string | undefined = verified?.verifiedAt || mcpSeen;
      let detail: string | undefined;
      let actualModel: string | undefined;
      let reasoningEffort: string | undefined;
      let version: string | undefined;
      let installPath: string | undefined;
      let authSummary: string | undefined;
      let permissionLabel: string | undefined;

      switch (agent.adapter) {
        case 'mcp': {
          lastSeen = mcpSeen || verified?.verifiedAt;
          const isLegacyAgy = agent.id === 'gemini-hydrogen';
          actualModel = isLegacyAgy
            ? agyDetected?.defaultModel || 'Gemini 4'
            : '外部客户端控制';
          version = isLegacyAgy ? agyDetected?.version : undefined;
          installPath = isLegacyAgy ? agyDetected?.executablePath || agyDetected?.entryPath : undefined;
          permissionLabel = 'MCP 协议双向调度';
          if (mcpSeen && nowMs - Date.parse(mcpSeen) < 120_000) {
            state = 'verified';
            online = true;
            authSummary = isLegacyAgy
              ? agyDetected?.authMethod || 'Antigravity MCP 实时会话'
              : '外部 MCP 客户端实时会话';
            detail = 'MCP 实时通信已验证';
          } else if (isLegacyAgy && agyDetected?.installed) {
            state = agyDetected.authStatus === 'authenticated' ? 'auth_detected' : 'installed';
            online = false;
            authSummary = agyDetected.authMethod || '已检测到 Antigravity';
            detail = agyDetected.detail || '已安装，等待 MCP 客户端发起实时调用';
          } else if (isLegacyAgy) {
            state = 'not_installed';
            online = false;
            authSummary = '未检测到 Antigravity 客户端';
            detail = '等待 Antigravity MCP 客户端接入';
          } else {
            state = 'installed';
            online = false;
            authSummary = '由外部 MCP 客户端独立管理授权';
            detail = '等待外部 MCP 客户端接入（如 Claude Desktop / Antigravity / Cursor）';
          }
          break;
        }
        case 'file_relay': {
          permissionLabel = '共享文件接力板（协作.md）';
          authSummary = '由外部客户端独立管理授权';
          state = verified || (lastSeen && nowMs - Date.parse(lastSeen) < 120_000) ? 'verified' : 'installed';
          online = Boolean(lastSeen && nowMs - Date.parse(lastSeen) < 120_000);
          actualModel = '外部客户端控制';
          detail = online
            ? '共享文件接力客户端近期有联系'
            : '等待外部客户端签收或心跳（离线不等同于额度耗尽）';
          break;
        }
        case 'web_bridge': {
          permissionLabel = '浏览器网页桥接';
          if (bridge) {
            state = 'verified';
            online = true;
            lastSeen = bridge.lastSeen;
            const url = typeof bridge.meta.url === 'string' ? bridge.meta.url : '';
            authSummary = '复用浏览器当前登录态';
            detail = url ? `浏览器已挂载: ${url}` : '浏览器桥接已连接';
          } else {
            state = 'offline_or_error';
            online = false;
            authSummary = '未挂载浏览器页面';
            detail = '未检测到在线浏览器桥接标签页';
          }
          break;
        }
        case 'clipboard_relay': {
          permissionLabel = '本机剪贴板中继';
          authSummary = '人工复制/回传模式';
          state = verified ? 'verified' : 'installed';
          online = Boolean(verified);
          detail = agent.config.clipboardAutoForward
            ? '剪贴板中继（自动捕获转发）'
            : '剪贴板中继（复制/确认回传）';
          break;
        }
        case 'folder_bridge': {
          permissionLabel = '共享文件夹读写';
          authSummary = '本地文件交换通道';
          state = verified ? 'verified' : 'installed';
          online = Boolean(verified);
          detail = `文件夹桥接: ${agent.config.folderDir || '默认目录'}`;
          break;
        }
        case 'cli': {
          const preset = agent.config.cliPreset || 'generic';
          if (preset === 'dsh') {
            const hasBin = Boolean(agent.config.dshBinPath || dshDetected?.installed);
            actualModel = agent.config.cliModel || dshDetected?.defaultModel || 'deepseek-flash';
            reasoningEffort = agent.config.dshReasoningEffort || 'high';
            version = dshDetected?.version;
            installPath = agent.config.dshBinPath || dshDetected?.entryPath;
            authSummary =
              dshDetected?.authMethod ||
              (agent.config.dshProvider === 'deepseek-account'
                ? 'DeepSeek 桌面账号登录授权'
                : 'DeepSeek API Key');
            permissionLabel = '工作区开发读写 (headless CLI)';
            if (!hasBin) {
              state = 'not_installed';
              online = false;
              detail = '未检测到 DeepSeek Harness CLI';
            } else if (verified) {
              state = 'verified';
              online = true;
              detail = `已通过连接验证 · ${actualModel}`;
            } else if (dshDetected?.authStatus === 'authenticated') {
              state = 'auth_detected';
              online = false;
              detail = `已检测到登录凭证（${actualModel}），点击测试连接完成验证`;
            } else {
              state = 'installed';
              online = false;
              detail = '已检测到 dsh CLI，尚未检测到登录信息';
            }
          } else if (preset === 'codex') {
            const hasBin = Boolean(agent.config.cliCommand || codexDetected?.installed);
            const sandbox = agent.config.codexSandbox || 'read-only';
            actualModel = agent.config.cliModel || codexDetected?.defaultModel || 'gpt-6.3-astra';
            reasoningEffort =
              agent.config.codexReasoningEffort || agent.config.reasoningEffort || undefined;
            version = codexDetected?.version;
            installPath = agent.config.cliCommand || codexDetected?.executablePath;
            authSummary = codexDetected?.authMethod || '未检测到 Codex 登录态';
            permissionLabel =
              sandbox === 'read-only'
                ? '只读沙箱 (read-only)'
                : sandbox === 'workspace-write'
                  ? '工作区读写 (workspace-write)'
                  : '完全访问 (danger-full-access)';
            if (!hasBin) {
              state = 'not_installed';
              online = false;
              detail = '未检测到可执行的 Codex CLI';
            } else if (verified) {
              state = 'verified';
              online = true;
              detail = `已通过连接验证 · ${actualModel} (${sandbox})`;
            } else if (codexDetected?.authStatus === 'authenticated') {
              state = 'auth_detected';
              online = false;
              detail = `已检测到 ChatGPT 登录授权（${actualModel}），点击测试连接完成验证`;
            } else {
              state = 'installed';
              online = false;
              detail = '已检测到 Codex CLI，尚未检测到登录授权';
            }
          } else {
            const hasCmd = Boolean(agent.config.cliCommand?.trim());
            actualModel = agent.config.cliModel || 'custom-cli';
            installPath = agent.config.cliCommand?.trim();
            authSummary = '本地命令行环境';
            permissionLabel = '自定义 CLI 执行';
            if (!hasCmd) {
              state = 'not_installed';
              online = false;
              detail = '未配置 CLI 命令';
            } else if (verified) {
              state = 'verified';
              online = true;
              detail = `CLI 已验证: ${agent.config.cliCommand}`;
            } else {
              state = 'installed';
              online = false;
              detail = `CLI 已配置: ${agent.config.cliCommand}（未测试连接）`;
            }
          }
          break;
        }
        case 'api': {
          const configured = Boolean(agent.config.apiKey?.trim() || agent.config.apiBaseUrl?.trim());
          actualModel = agent.config.model || '未指定模型';
          reasoningEffort = agent.config.reasoningEffort || undefined;
          authSummary = agent.config.apiKey?.trim()
        ? this.store.vault.scheme === 'dpapi-aes-256-gcm'
          ? '已配置 API Key（Windows DPAPI + AES-256-GCM 加密凭据库保护，前端脱敏显示）'
          : '已配置 API Key（本地 AES-256-GCM 加密凭据库保护，前端脱敏显示）'
        : '无 API Key（自定义网关 / 本地）';
          permissionLabel = agent.config.allowWorkspaceWrite
            ? '远程 API + 本地工作区读写（已手动授权）'
            : '远程 API 文本推理（未授权本地写入）';
          if (!configured) {
            state = 'not_installed';
            online = false;
            detail = '未配置 API Key / Base URL';
          } else if (verified) {
            state = 'verified';
            online = true;
            detail = `API 已验证 (${agent.config.apiFormat || 'openai'}): ${actualModel}`;
          } else {
            state = 'auth_detected';
            online = false;
            detail = `已配置 API 凭证（${actualModel}），点击测试连接验证连通性`;
          }
          break;
        }
        case 'desktop_ui': {
          state = 'not_installed';
          online = false;
          permissionLabel = '桌面 UI 预留通道';
          authSummary = '未启用';
          detail = '预留备用通道（当前未启用）';
          break;
        }
      }

      if (activeRun) {
        state = 'running';
        online = true;
        lastSeen = activeRun.startedAt;
        detail = `正在执行：${activeRun.taskTitle}`;
      } else if (
        lastErr &&
        (!verified || Date.parse(lastErr.at) > Date.parse(verified.verifiedAt))
      ) {
        state = 'offline_or_error';
        online = false;
        lastSeen = lastErr.at;
        detail = `最近连接/执行异常：${lastErr.message.slice(0, 120)}`;
      }

      const roCap = evaluateAgentReadOnlyCapability(agent);

      return {
        agentId: agent.id,
        online,
        connectionType: agent.adapter,
        lastSeen,
        detail,
        waitingTaskCount,
        state,
        stateLabel: STATE_LABELS[state],
        actualModel,
        reasoningEffort,
        version,
        installPath,
        authSummary,
        permissionLabel,
        verifiedAt: verified?.verifiedAt,
        activeRunId: activeRun?.runId,
        activeTaskTitle: activeRun?.taskTitle,
        lastError: lastErr?.message,
        readOnlyCapability: roCap.capability,
        readOnlyLabel: roCap.label,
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

  getWorkspaceLocks(): WorkspaceLockInfo[] {
    const out: WorkspaceLockInfo[] = [];
    for (const lock of this.workspaceLocks.values()) {
      out.push({
        workspaceDir: lock.workspaceDir,
        activeRunId: lock.activeRunId,
        queuedRunIds: lock.waiters.map((w) => w.runId),
      });
    }
    return out;
  }

  beginGateWorker(runId: string, gateId: string): ActiveGateWorker | undefined {
    if (this.activeGateWorkers.has(runId)) return undefined;
    const worker: ActiveGateWorker = {
      ownerToken: `gw_${crypto.randomBytes(8).toString('hex')}`,
      gateId,
      phase: 'acquiring_lock',
      epoch: ++this.gateWorkerEpochSeq,
      abortController: new AbortController(),
    };
    this.activeGateWorkers.set(runId, worker);
    return worker;
  }

  getGateWorker(runId: string): ActiveGateWorker | undefined {
    return this.activeGateWorkers.get(runId);
  }

  setGateWorkerPhase(runId: string, ownerToken: string, phase: InMemoryGatePhase): boolean {
    const w = this.activeGateWorkers.get(runId);
    if (!w || w.ownerToken !== ownerToken) return false;
    w.phase = phase;
    return true;
  }

  isGateWorkerCurrent(runId: string, ownerToken: string): boolean {
    const w = this.activeGateWorkers.get(runId);
    return Boolean(w && w.ownerToken === ownerToken && !w.abortController.signal.aborted);
  }

  cancelGateWorker(runId: string): void {
    const w = this.activeGateWorkers.get(runId);
    if (!w) return;
    w.abortController.abort();
    this.releaseWorkspaceSlot(runId, w.ownerToken);
    this.activeGateWorkers.delete(runId);
  }

  endGateWorker(runId: string, ownerToken: string): void {
    const w = this.activeGateWorkers.get(runId);
    if (w && w.ownerToken === ownerToken) {
      this.activeGateWorkers.delete(runId);
    }
  }

  async acquireWorkspaceSlot(
    runId: string,
    workspaceDir: string | undefined,
    signal: AbortSignal,
    ownerToken?: string,
    timeoutMs = 30_000
  ): Promise<void> {
    if (!workspaceDir || !workspaceDir.trim()) return;
    const resolvedDir = path.resolve(workspaceDir.trim());
    const key = resolvedDir.toLowerCase();
    const existing = this.workspaceLocks.get(key);
    if (!existing) {
      this.workspaceLocks.set(key, {
        workspaceDir: resolvedDir,
        activeRunId: runId,
        activeOwnerToken: ownerToken,
        waiters: [],
      });
      this.runWorkspaceKeys.set(runId, key);
      this.emit('workspace:locks', this.getWorkspaceLocks());
      return;
    }
    if (existing.activeRunId === runId) {
      // P2.1-B2: Same runId may only re-enter with the EXACT matching ownerToken.
      // Different/missing tokens from a concurrent recovery or worker MUST NOT bypass the lock!
      if (ownerToken && existing.activeOwnerToken === ownerToken) {
        return;
      }
      if (!ownerToken && !existing.activeOwnerToken) {
        return;
      }
    }
    if (signal.aborted) {
      throw new Error('Run aborted');
    }
    await new Promise<void>((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      const cleanup = () => {
        signal.removeEventListener('abort', onAbort);
        if (timer) clearTimeout(timer);
      };
      const waiter = {
        runId,
        ownerToken,
        resolve: () => {
          cleanup();
          resolve();
        },
        reject: (err: Error) => {
          cleanup();
          reject(err);
        },
      };
      const onAbort = () => {
        const idx = existing.waiters.indexOf(waiter);
        if (idx >= 0) existing.waiters.splice(idx, 1);
        cleanup();
        this.emit('workspace:locks', this.getWorkspaceLocks());
        reject(new Error('Run aborted'));
      };
      if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
        timer = setTimeout(() => {
          const idx = existing.waiters.indexOf(waiter);
          if (idx >= 0) existing.waiters.splice(idx, 1);
          cleanup();
          this.emit('workspace:locks', this.getWorkspaceLocks());
          const busyErr = new Error('工作区目录正被其他任务占用，抢锁超时，请稍后重试') as Error & {
            code?: string;
            statusCode?: number;
          };
          busyErr.code = 'workspace_busy';
          busyErr.statusCode = 409;
          reject(busyErr);
        }, timeoutMs);
        timer.unref?.();
      }
      signal.addEventListener('abort', onAbort, { once: true });
      existing.waiters.push(waiter);
      this.emit('workspace:locks', this.getWorkspaceLocks());
    });
    this.runWorkspaceKeys.set(runId, key);
    this.emit('workspace:locks', this.getWorkspaceLocks());
  }

  releaseWorkspaceSlot(runId: string, ownerToken?: string): void {
    const key = this.runWorkspaceKeys.get(runId);
    const lock = key
      ? this.workspaceLocks.get(key)
      : Array.from(this.workspaceLocks.values()).find(
          (l) => l.activeRunId === runId || l.waiters.some((w) => w.runId === runId)
        );
    if (!lock) {
      if (key) this.runWorkspaceKeys.delete(runId);
      return;
    }
    const resolvedKey = path.resolve(lock.workspaceDir).toLowerCase();
    if (lock.activeRunId !== runId) {
      const idx = lock.waiters.findIndex(
        (w) => w.runId === runId && (ownerToken === undefined || w.ownerToken === ownerToken)
      );
      if (idx >= 0) lock.waiters.splice(idx, 1);
      this.emit('workspace:locks', this.getWorkspaceLocks());
      return;
    }
    // P2.1-B2: Only the EXACT current ownerToken (or undefined iff lock has no token) may release the lock!
    if (lock.activeOwnerToken !== ownerToken) {
      return;
    }
    this.runWorkspaceKeys.delete(runId);
    const next = lock.waiters.shift();
    if (next) {
      lock.activeRunId = next.runId;
      lock.activeOwnerToken = next.ownerToken;
      this.runWorkspaceKeys.set(next.runId, resolvedKey);
      next.resolve();
    } else {
      this.workspaceLocks.delete(resolvedKey);
    }
    this.emit('workspace:locks', this.getWorkspaceLocks());
  }

  cleanupRunControl(runId: string, ownerToken?: string): void {
    this.runControls.delete(runId);
    this.releaseWorkspaceSlot(runId, ownerToken);
    let releasedAgent = false;
    for (const [agentId, active] of Array.from(this.activeAgentRuns.entries())) {
      if (active.runId === runId) {
        this.activeAgentRuns.delete(agentId);
        releasedAgent = true;
      }
    }
    if (releasedAgent) {
      this.emit('agents:status', this.getAgentStatuses());
    }
  }

  isRunPaused(runId: string): boolean {
    return Boolean(this.runControls.get(runId)?.paused) || this.store.getRun(runId)?.status === 'paused';
  }

  pauseRun(runId: string): boolean {
    const ctrl = this.runControls.get(runId);
    const run = this.store.getRun(runId);
    if (!ctrl && !(run && run.status === 'waiting_input' && run.waitingSource === 'human_gate')) {
      return false;
    }
    if (ctrl) ctrl.paused = true;
    const worker = this.activeGateWorkers.get(runId);
    if (worker) {
      this.cancelGateWorker(runId);
    }
    if (run && (run.status === 'running' || run.status === 'waiting_input')) {
      run.pausedFromStatus = run.status;
      run.pausedGateState =
        run.waitingSource === 'human_gate' && run.humanGate ? run.humanGate.status : undefined;
      run.status = 'paused';
      run.stateRevision = (run.stateRevision ?? 0) + 1;
      run.updatedAt = new Date().toISOString();
      this.store.saveRun(run);
      this.emit('run:updated', structuredClone(run));
      return true;
    }
    return Boolean(ctrl);
  }

  resumeRun(runId: string): boolean {
    const ctrl = this.runControls.get(runId);
    const run = this.store.getRun(runId);
    if (!ctrl && !(run && run.status === 'paused' && run.waitingSource === 'human_gate')) {
      return false;
    }
    if (ctrl) {
      ctrl.paused = false;
      const waiters = ctrl.resumeWaiters.splice(0, ctrl.resumeWaiters.length);
      for (const fn of waiters) fn();
    }
    if (run && run.status === 'paused') {
      if (run.waitingSource === 'human_gate' && run.humanGate) {
        if (run.humanGate.status === 'pending' || run.pausedGateState === 'pending') {
          run.status = 'waiting_input';
        } else if (run.humanGate.status === 'decision_recorded') {
          run.status = 'waiting_input';
        } else {
          run.status = run.pausedFromStatus || 'running';
        }
      } else {
        run.status = run.pausedFromStatus || 'running';
      }
      run.pausedFromStatus = undefined;
      run.pausedGateState = undefined;
      run.stateRevision = (run.stateRevision ?? 0) + 1;
      run.updatedAt = new Date().toISOString();
      this.store.saveRun(run);
      this.emit('run:updated', structuredClone(run));
      return true;
    }
    return Boolean(ctrl);
  }

  abortRun(runId: string): boolean {
    this.cancelGateWorker(runId);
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
      if (
        run.humanGate &&
        (run.humanGate.status === 'pending' || run.humanGate.status === 'decision_recorded')
      ) {
        const prev = structuredClone(run.humanGate);
        run.humanGate.status = 'aborted';
        run.humanGateHistory = Array.isArray(run.humanGateHistory) ? run.humanGateHistory : [];
        if (!run.humanGateHistory.some((h) => h.gateId === prev.gateId)) {
          run.humanGateHistory.push(structuredClone(run.humanGate));
        }
        run.waitingSource = undefined;
      }
      if (run.waitingSource === 'file_relay') {
        for (const h of run.handoffs || []) {
          if (['waiting_client', 'ready', 'returned', 'working'].includes(h.status)) {
            h.status = 'aborted';
            h.updatedAt = new Date().toISOString();
          }
        }
        run.waitingSource = undefined;
      }
      run.status = 'aborted';
      run.pausedFromStatus = undefined;
      run.pausedGateState = undefined;
      run.stateRevision = (run.stateRevision ?? 0) + 1;
      run.updatedAt = new Date().toISOString();
      this.store.saveRun(run);
      const prevProgress = this.runLiveProgress.get(runId);
      if (prevProgress && !['completed', 'failed', 'aborted'].includes(prevProgress.phase)) {
        this.setRunLiveProgress({
          ...prevProgress,
          phase: 'aborted',
          updatedAt: run.updatedAt,
          lastEventText: '任务已中止',
        });
      }
      this.emit('run:updated', run);
      return true;
    }
    return Boolean(ctrl);
  }

  async waitIfPaused(runId: string): Promise<void> {
    const ctrl = this.runControls.get(runId);
    if (!ctrl || !ctrl.paused) return;
    const run = this.store.getRun(runId);
    if (run && (run.status === 'running' || run.status === 'waiting_input')) {
      run.status = 'paused';
      run.updatedAt = new Date().toISOString();
      this.store.saveRun(run);
      this.emit('run:updated', structuredClone(run));
    }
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
