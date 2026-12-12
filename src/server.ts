import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { dispatchToAgent } from './adapters';
import { getAssetText } from './assets';
import { writeClipboard } from './clipboard';
import {
  applyOneClickClientConfig,
  detectAntigravity,
  detectCodex,
  detectDeepSeekHarness,
} from './detector';
import type { Hub } from './hub';
import { handleMcpRequest, type JsonRpcRequest } from './mcp/protocol';
import {
  formatRunAsMarkdown,
  injectGuidanceToRun,
  sendDirectMessage,
  startPipelineRun,
  takeoverRun,
} from './orchestrator';
import type { AgentConfig, DetectedClientId, PipelineConfig } from './types';

export interface ServerInstance {
  httpServer: http.Server;
  host: string;
  port: number;
  url: string;
  close: () => Promise<void>;
}

const MAX_BODY_BYTES = 10 * 1024 * 1024;

function readJsonBody<T = Record<string, unknown>>(req: IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({} as T);
        return;
      }
      try {
        resolve(JSON.parse(raw) as T);
      } catch (err) {
        reject(new Error(`Invalid JSON body: ${err instanceof Error ? err.message : String(err)}`));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function sendText(
  res: ServerResponse,
  statusCode: number,
  content: string,
  contentType = 'text/plain; charset=utf-8'
): void {
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
  });
  res.end(content);
}

function sanitizeAgentForClient(agent: AgentConfig): AgentConfig {
  return agent;
}

export async function startServer(
  hub: Hub,
  options: { host: string; port: number }
): Promise<ServerInstance> {
  const uiClients = new Set<WebSocket>();
  const uiWss = new WebSocketServer({ noServer: true });
  const bridgeWss = new WebSocketServer({ noServer: true });

  const broadcastUi = (event: string, payload: unknown) => {
    const msg = JSON.stringify({ event, payload });
    for (const ws of uiClients) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(msg);
      }
    }
  };

  const onRunUpdated = (run: unknown) => broadcastUi('run:updated', run);
  const onRunLog = (log: unknown) => broadcastUi('run:log', log);
  const onMessageCreated = (data: unknown) => broadcastUi('message:created', data);
  const onTaskCreated = (task: unknown) => broadcastUi('task:created', task);
  const onTaskUpdated = (task: unknown) => broadcastUi('task:updated', task);
  const onTaskResolved = (data: unknown) => broadcastUi('task:resolved', data);
  const onAgentsStatus = (statuses: unknown) => broadcastUi('agents:status', statuses);
  const onClientsDetected = (clients: unknown) => broadcastUi('clients:detected', clients);
  const onClipboardCaptured = (data: unknown) => broadcastUi('clipboard:captured', data);

  hub.on('run:updated', onRunUpdated);
  hub.on('run:log', onRunLog);
  hub.on('message:created', onMessageCreated);
  hub.on('task:created', onTaskCreated);
  hub.on('task:updated', onTaskUpdated);
  hub.on('task:resolved', onTaskResolved);
  hub.on('agents:status', onAgentsStatus);
  hub.on('clients:detected', onClientsDetected);
  hub.on('clipboard:captured', onClipboardCaptured);

  const buildStateSnapshot = (reqHost?: string) => {
    const actualAddress = httpServer.address();
    const actualPort =
      actualAddress && typeof actualAddress === 'object' ? actualAddress.port : options.port;
    const baseUrl = reqHost ? `http://${reqHost}` : `http://${options.host}:${actualPort}`;
    const isSea = process.env.AI_COMBAZATION_SEA === '1';
    const command = process.execPath;
    const baseArgs = isSea ? [] : [path.resolve(process.argv[1] || 'dist/bundle.cjs')];

    return {
      agents: hub.store.listAgents().map(sanitizeAgentForClient),
      statuses: hub.getAgentStatuses(),
      detectedClients: hub.getDetectedClients(),
      pipelines: hub.store.listPipelines(),
      settings: hub.store.getSettings(),
      pendingTasks: hub.listPendingTasks(),
      runs: hub.store.listRuns(30),
      clipboardCandidate: hub.getLatestClipboardCandidate(),
      serverInfo: {
        url: baseUrl,
        wsBridgeUrl: `${baseUrl.replace(/^http/, 'ws')}/ws/bridge`,
        mcpHttpUrl: `${baseUrl}/mcp`,
        dataDir: hub.store.dataDir,
        executablePath: command,
        isSea,
        mcpStdioCommand: command,
        mcpStdioArgs: [...baseArgs, '--mcp-stdio', '--hub', baseUrl, '--agent', 'gemini-hydrogen'],
        platform: process.platform,
      },
    };
  };

  uiWss.on('connection', (ws) => {
    uiClients.add(ws);
    ws.send(JSON.stringify({ event: 'state:snapshot', payload: buildStateSnapshot() }));
    ws.on('close', () => {
      uiClients.delete(ws);
    });
  });

  bridgeWss.on('connection', (ws) => {
    let registeredAgentId: string | null = null;

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString('utf8')) as {
          type?: string;
          agentId?: string;
          taskId?: string;
          content?: string;
          error?: string;
          meta?: Record<string, unknown>;
        };

        if (msg.type === 'register' && typeof msg.agentId === 'string' && msg.agentId.trim()) {
          registeredAgentId = msg.agentId.trim();
          hub.registerBridgeClient(registeredAgentId, ws, msg.meta ?? {});
          ws.send(
            JSON.stringify({
              type: 'registered',
              agentId: registeredAgentId,
              agents: hub.store.listAgents().map((a) => ({
                id: a.id,
                name: a.name,
                adapter: a.adapter,
              })),
            })
          );
          return;
        }

        if (msg.type === 'ping') {
          if (registeredAgentId) {
            hub.touchBridgeClient(registeredAgentId, msg.meta);
          }
          ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
          return;
        }

        if (msg.type === 'list_agents') {
          ws.send(
            JSON.stringify({
              type: 'agents',
              agents: hub.store.listAgents().map((a) => ({
                id: a.id,
                name: a.name,
                adapter: a.adapter,
              })),
            })
          );
          return;
        }

        if (msg.type === 'result' && typeof msg.taskId === 'string') {
          if (msg.error) {
            hub.cancelPendingTask(msg.taskId, `Browser Bridge error: ${msg.error}`);
          } else if (typeof msg.content === 'string') {
            hub.submitTaskResponse(msg.taskId, msg.content, {
              source: 'web_bridge',
              agentId: registeredAgentId ?? undefined,
            });
          }
        }
      } catch {
        // Ignore malformed WS message
      }
    });

    ws.on('close', () => {
      if (registeredAgentId) {
        hub.unregisterBridgeClient(registeredAgentId, ws);
      }
    });
  });

  const httpServer = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = reqUrl.pathname;
    const method = req.method || 'GET';

    try {
      // Static Dashboard & Bridge assets
      if (method === 'GET' && pathname === '/') {
        const html = getAssetText('web/index.html');
        if (!html) return sendText(res, 404, 'web/index.html not found');
        return sendText(res, 200, html, 'text/html; charset=utf-8');
      }
      if (method === 'GET' && pathname === '/styles.css') {
        const css = getAssetText('web/styles.css');
        if (!css) return sendText(res, 404, 'web/styles.css not found');
        return sendText(res, 200, css, 'text/css; charset=utf-8');
      }
      if (method === 'GET' && pathname === '/app.js') {
        const js = getAssetText('web/app.js');
        if (!js) return sendText(res, 404, 'web/app.js not found');
        return sendText(res, 200, js, 'application/javascript; charset=utf-8');
      }
      if (method === 'GET' && pathname === '/bridge/combazation-bridge.user.js') {
        const rawScript = getAssetText('bridge/combazation-bridge.user.js');
        if (!rawScript) return sendText(res, 404, 'Bridge userscript not found');
        const hostHeader = req.headers.host || `${options.host}:${options.port}`;
        const wsUrl = `ws://${hostHeader}/ws/bridge`;
        const httpUrl = `http://${hostHeader}`;
        const customized = rawScript
          .replaceAll('__DEFAULT_WS_URL__', wsUrl)
          .replaceAll('__DEFAULT_HTTP_URL__', httpUrl);
        return sendText(res, 200, customized, 'application/javascript; charset=utf-8');
      }
      if (method === 'GET' && pathname.startsWith('/bridge/extension/')) {
        const fileName = path.basename(pathname);
        if (!['manifest.json', 'content.js', 'popup.html'].includes(fileName)) {
          return sendText(res, 404, 'Extension file not found');
        }
        const content = getAssetText(`bridge/extension/${fileName}`);
        if (!content) return sendText(res, 404, 'Extension asset empty');
        const ctype = fileName.endsWith('.json')
          ? 'application/json; charset=utf-8'
          : fileName.endsWith('.html')
            ? 'text/html; charset=utf-8'
            : 'application/javascript; charset=utf-8';
        return sendText(res, 200, content, ctype);
      }

      // Health & State
      if (method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          app: 'ai-combazation',
          version: '1.0.0',
          uptimeSec: Math.round(process.uptime()),
          dataDir: hub.store.dataDir,
        });
      }

      if (method === 'GET' && pathname === '/api/state') {
        return sendJson(res, 200, buildStateSnapshot(req.headers.host));
      }

      // Client Auto-Detection & One-Click Setup
      if (method === 'GET' && pathname === '/api/clients') {
        const clients =
          hub.getDetectedClients().length > 0
            ? hub.getDetectedClients()
            : await hub.refreshDetectedClients();
        return sendJson(res, 200, { clients });
      }

      if (method === 'POST' && pathname === '/api/clients/detect') {
        const clients = await hub.refreshDetectedClients();
        broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
        return sendJson(res, 200, { clients });
      }

      const clientApplyMatch = pathname.match(/^\/api\/clients\/([^/]+)\/apply$/);
      if (clientApplyMatch && method === 'POST') {
        const clientId = decodeURIComponent(clientApplyMatch[1]) as DetectedClientId;
        const body = await readJsonBody<{ writeAntigravityMcpFile?: boolean }>(req);
        const hostHeader = req.headers.host || `${options.host}:${options.port}`;
        const result = await applyOneClickClientConfig(hub, clientId, {
          hubUrl: `http://${hostHeader}`,
          writeAntigravityMcpFile: Boolean(body.writeAntigravityMcpFile),
        });
        await hub.refreshDetectedClients();
        broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
        return sendJson(res, 200, result);
      }

      const clientTestMatch = pathname.match(/^\/api\/clients\/([^/]+)\/test$/);
      if (clientTestMatch && method === 'POST') {
        const clientId = decodeURIComponent(clientTestMatch[1]) as DetectedClientId;
        const body = await readJsonBody<{ livePromptTest?: boolean }>(req);
        if (clientId === 'deepseek-harness') {
          const info = await detectDeepSeekHarness();
          await hub.refreshDetectedClients();
          if (body.livePromptTest && info.installed) {
            const agent = hub.store.getAgent('deepseek-fish');
            if (agent && agent.adapter === 'cli') {
              const ac = new AbortController();
              const resTest = await dispatchToAgent(
                hub,
                agent,
                '连接测试：请仅回复 OK',
                { runId: 'test', stepId: 'test', fromAgentId: 'human', timeoutMs: 45_000, signal: ac.signal }
              );
              return sendJson(res, 200, { ok: true, client: info, reply: resTest.content, metadata: resTest.metadata });
            }
          }
          return sendJson(res, 200, {
            ok: info.installed && info.authStatus === 'authenticated',
            client: info,
            message: info.detail,
          });
        }
        if (clientId === 'codex') {
          const info = await detectCodex();
          await hub.refreshDetectedClients();
          if (body.livePromptTest && info.installed) {
            const agent = hub.store.getAgent('gpt-astra');
            if (agent && agent.adapter === 'cli') {
              const ac = new AbortController();
              const resTest = await dispatchToAgent(
                hub,
                agent,
                '连接测试：请仅回复 OK',
                { runId: 'test', stepId: 'test', fromAgentId: 'human', timeoutMs: 45_000, signal: ac.signal, stepType: 'audit' }
              );
              return sendJson(res, 200, { ok: true, client: info, reply: resTest.content, metadata: resTest.metadata });
            }
          }
          return sendJson(res, 200, {
            ok: info.installed && info.authStatus === 'authenticated',
            client: info,
            message: info.detail,
          });
        }
        if (clientId === 'antigravity') {
          const info = await detectAntigravity(hub);
          await hub.refreshDetectedClients();
          return sendJson(res, 200, {
            ok: info.installed,
            client: info,
            message: info.detail,
          });
        }
        return sendJson(res, 404, { error: `Unknown client: ${clientId}` });
      }

      // Agents CRUD
      if (method === 'GET' && pathname === '/api/agents') {
        return sendJson(res, 200, {
          agents: hub.store.listAgents(),
          statuses: hub.getAgentStatuses(),
        });
      }

      if (method === 'POST' && pathname === '/api/agents') {
        const body = await readJsonBody<AgentConfig>(req);
        if (!body.id || !body.name || !body.adapter) {
          return sendJson(res, 400, { error: 'id, name, and adapter are required' });
        }
        const saved = hub.store.upsertAgent({
          id: body.id.trim(),
          name: body.name.trim(),
          role: body.role?.trim() || '',
          color: body.color || '#38bdf8',
          avatar: body.avatar || body.name.slice(0, 2).toUpperCase(),
          adapter: body.adapter,
          systemPrompt: body.systemPrompt || '',
          config: body.config || {},
        });
        broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
        return sendJson(res, 200, { agent: saved });
      }

      const agentMatch = pathname.match(/^\/api\/agents\/([^/]+)$/);
      if (agentMatch) {
        const agentId = decodeURIComponent(agentMatch[1]);
        if (method === 'PUT') {
          const body = await readJsonBody<Partial<AgentConfig>>(req);
          const existing = hub.store.getAgent(agentId);
          if (!existing) return sendJson(res, 404, { error: 'Agent not found' });
          const updated = hub.store.upsertAgent({
            ...existing,
            ...body,
            id: agentId,
            config: {
              ...existing.config,
              ...(body.config ?? {}),
            },
          });
          broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
          return sendJson(res, 200, { agent: updated });
        }
        if (method === 'DELETE') {
          const deleted = hub.store.deleteAgent(agentId);
          broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
          return sendJson(res, deleted ? 200 : 404, { ok: deleted });
        }
      }

      const agentTestMatch = pathname.match(/^\/api\/agents\/([^/]+)\/test$/);
      if (agentTestMatch && method === 'POST') {
        const agentId = decodeURIComponent(agentTestMatch[1]);
        const agent = hub.store.getAgent(agentId);
        if (!agent) return sendJson(res, 404, { error: 'Agent not found' });
        const body = await readJsonBody<{ prompt?: string }>(req);
        const testPrompt =
          body.prompt?.trim() || '连接测试：请回复 OK 以及你的名字（如收到请简短回应）。';

        if (agent.adapter === 'api' || agent.adapter === 'cli') {
          const ac = new AbortController();
          const result = await dispatchToAgent(hub, agent, testPrompt, {
            runId: 'test',
            stepId: 'test',
            fromAgentId: 'human',
            timeoutMs: 60_000,
            signal: ac.signal,
            stepType: agent.config.codexSandbox === 'read-only' ? 'audit' : 'work',
          });
          return sendJson(res, 200, { ok: true, reply: result.content, metadata: result.metadata });
        }

        if (agent.adapter === 'web_bridge') {
          const bridge = hub.getBridgeClient(agent.id);
          return sendJson(res, 200, {
            ok: Boolean(bridge),
            message: bridge
              ? `浏览器桥接已在线 (${String(bridge.meta.url || '已连接')})`
              : '未检测到在线的浏览器桥接标签页，请先在对应 AI 网页打开 Bridge。',
          });
        }

        if (agent.adapter === 'clipboard_relay') {
          await writeClipboard(testPrompt);
          return sendJson(res, 200, {
            ok: true,
            message: '已将测试提示词写入系统剪贴板。',
          });
        }

        if (agent.adapter === 'folder_bridge') {
          const baseDir = agent.config.folderDir?.trim() || path.join(hub.store.dataDir, 'bridge-folders');
          const inbox = path.join(baseDir, agent.id, 'inbox');
          const outbox = path.join(baseDir, agent.id, 'outbox');
          fs.mkdirSync(inbox, { recursive: true });
          fs.mkdirSync(outbox, { recursive: true });
          return sendJson(res, 200, {
            ok: true,
            message: `文件夹桥接目录就绪: ${path.join(baseDir, agent.id)}`,
          });
        }

        if (agent.adapter === 'desktop_ui') {
          return sendJson(res, 200, {
            ok: false,
            message: 'desktop_ui 为未来兼容封闭软件的预留通道，当前尚未启用。',
          });
        }

        const status = hub.getAgentStatuses().find((s) => s.agentId === agent.id);
        return sendJson(res, 200, {
          ok: Boolean(status?.online),
          message: status?.detail || 'MCP 就绪，等待客户端连接。',
        });
      }

      // Pipelines CRUD
      if (method === 'POST' && pathname === '/api/pipelines') {
        const body = await readJsonBody<PipelineConfig>(req);
        if (!body.id || !body.name || !Array.isArray(body.steps)) {
          return sendJson(res, 400, { error: 'id, name, and steps are required' });
        }
        const saved = hub.store.upsertPipeline(body);
        broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
        return sendJson(res, 200, { pipeline: saved });
      }

      const pipelineMatch = pathname.match(/^\/api\/pipelines\/([^/]+)$/);
      if (pipelineMatch) {
        const pipelineId = decodeURIComponent(pipelineMatch[1]);
        if (method === 'PUT') {
          const body = await readJsonBody<PipelineConfig>(req);
          const existing = hub.store.getPipeline(pipelineId);
          if (!existing) return sendJson(res, 404, { error: 'Pipeline not found' });
          const updated = hub.store.upsertPipeline({
            ...existing,
            ...body,
            id: pipelineId,
          });
          broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
          return sendJson(res, 200, { pipeline: updated });
        }
        if (method === 'DELETE') {
          const deleted = hub.store.deletePipeline(pipelineId);
          broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
          return sendJson(res, deleted ? 200 : 404, { ok: deleted });
        }
      }

      // Runs
      if (method === 'GET' && pathname === '/api/runs') {
        return sendJson(res, 200, { runs: hub.store.listRuns(50) });
      }

      if (method === 'POST' && pathname === '/api/runs') {
        const body = await readJsonBody<{
          pipelineId?: string;
          input?: string;
          initiatorAgentId?: string;
          workspaceDir?: string;
          workspaceFiles?: string[];
          includeGitDiff?: boolean;
          testCommand?: string;
          maxRoundsOverride?: number;
          targetAgentOverride?: string;
          timeoutSec?: number;
        }>(req);

        if (!body.pipelineId || !body.input?.trim()) {
          return sendJson(res, 400, { error: 'pipelineId and input are required' });
        }

        const { run } = startPipelineRun(hub, {
          pipelineId: body.pipelineId,
          input: body.input,
          initiatorAgentId: body.initiatorAgentId || 'human',
          workspaceDir: body.workspaceDir,
          workspaceFiles: body.workspaceFiles,
          includeGitDiff: body.includeGitDiff,
          testCommand: body.testCommand,
          maxRoundsOverride: body.maxRoundsOverride,
          targetAgentOverride: body.targetAgentOverride,
          timeoutSec: body.timeoutSec,
        });

        return sendJson(res, 201, { run });
      }

      const runMatch = pathname.match(/^\/api\/runs\/([^/]+)$/);
      if (runMatch && method === 'GET') {
        const runId = decodeURIComponent(runMatch[1]);
        const run = hub.store.getRun(runId);
        if (!run) return sendJson(res, 404, { error: 'Run not found' });
        return sendJson(res, 200, { run });
      }

      const runExportMatch = pathname.match(/^\/api\/runs\/([^/]+)\/export$/);
      if (runExportMatch && method === 'GET') {
        const runId = decodeURIComponent(runExportMatch[1]);
        const run = hub.store.getRun(runId);
        if (!run) return sendJson(res, 404, { error: 'Run not found' });
        const md = formatRunAsMarkdown(hub, run);
        res.writeHead(200, {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Content-Disposition': `attachment; filename="${runId}.md"`,
        });
        res.end(md);
        return;
      }

      const runActionMatch = pathname.match(
        /^\/api\/runs\/([^/]+)\/(pause|resume|abort|inject|takeover)$/
      );
      if (runActionMatch && method === 'POST') {
        const runId = decodeURIComponent(runActionMatch[1]);
        const action = runActionMatch[2];
        if (action === 'pause') {
          return sendJson(res, 200, { ok: hub.pauseRun(runId) });
        }
        if (action === 'resume') {
          return sendJson(res, 200, { ok: hub.resumeRun(runId) });
        }
        if (action === 'abort') {
          return sendJson(res, 200, { ok: hub.abortRun(runId) });
        }
        if (action === 'inject') {
          const body = await readJsonBody<{ content?: string }>(req);
          if (!body.content?.trim()) {
            return sendJson(res, 400, { error: 'content is required' });
          }
          const updated = injectGuidanceToRun(hub, runId, body.content);
          if (!updated) return sendJson(res, 404, { error: 'Run not found' });
          return sendJson(res, 200, { run: updated });
        }
        if (action === 'takeover') {
          const body = await readJsonBody<{ action?: 'approve' | 'extra_round'; note?: string }>(
            req
          );
          const updated = takeoverRun(hub, runId, {
            action: body.action === 'extra_round' ? 'extra_round' : 'approve',
            note: body.note,
          });
          if (!updated) return sendJson(res, 404, { error: 'Run not found' });
          return sendJson(res, 200, { run: updated });
        }
      }

      // Direct message
      if (method === 'POST' && pathname === '/api/messages/direct') {
        const body = await readJsonBody<{
          fromAgentId?: string;
          toAgentId?: string;
          content?: string;
          waitForReply?: boolean;
          timeoutSec?: number;
        }>(req);
        if (!body.toAgentId || !body.content?.trim()) {
          return sendJson(res, 400, { error: 'toAgentId and content are required' });
        }
        const resMsg = await sendDirectMessage(hub, {
          fromAgentId: body.fromAgentId || 'human',
          toAgentId: body.toAgentId,
          content: body.content,
          waitForReply: body.waitForReply ?? false,
          timeoutSec: body.timeoutSec,
        });
        return sendJson(res, 200, resMsg);
      }

      // Task manual reply / recopy
      const taskReplyMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/reply$/);
      if (taskReplyMatch && method === 'POST') {
        const taskId = decodeURIComponent(taskReplyMatch[1]);
        const body = await readJsonBody<{ content?: string; verdict?: 'APPROVE' | 'REJECT' }>(req);
        let content = body.content ?? '';
        if (!content.trim()) {
          return sendJson(res, 400, { error: 'content is required' });
        }
        if (body.verdict === 'APPROVE' || body.verdict === 'REJECT') {
          if (!content.includes('[VERDICT:')) {
            content = `[VERDICT: ${body.verdict}]\n${content}`;
          }
        }
        const ok = hub.submitTaskResponse(taskId, content, { source: 'dashboard_manual' });
        if (!ok) return sendJson(res, 404, { error: 'Pending task not found or already resolved' });
        return sendJson(res, 200, { ok: true, taskId });
      }

      const taskRecopyMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/recopy$/);
      if (taskRecopyMatch && method === 'POST') {
        const taskId = decodeURIComponent(taskRecopyMatch[1]);
        const task = hub.getPendingTask(taskId);
        if (!task) return sendJson(res, 404, { error: 'Pending task not found' });
        hub.clipboardWatcher.markSelfWrite(task.prompt);
        await writeClipboard(task.prompt);
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'POST' && pathname === '/api/clipboard/discard') {
        const body = await readJsonBody<{ taskId?: string }>(req);
        hub.clearClipboardCandidate(body.taskId);
        broadcastUi('clipboard:cleared', { taskId: body.taskId });
        return sendJson(res, 200, { ok: true });
      }

      // Settings
      if (method === 'PUT' && pathname === '/api/settings') {
        const body = await readJsonBody<{
          clipboardWatcherEnabled?: boolean;
          defaultWorkspaceDir?: string;
          defaultTimeoutSec?: number;
        }>(req);
        const updated = hub.store.updateSettings(body);
        if (updated.clipboardWatcherEnabled) {
          void hub.clipboardWatcher.start().catch(() => {});
        } else {
          hub.clipboardWatcher.stop();
        }
        broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
        return sendJson(res, 200, { settings: updated });
      }

      // Export unpacked Chrome/Edge browser extension
      if (method === 'POST' && pathname === '/api/bridge/export-extension') {
        const body = await readJsonBody<{ targetDir?: string }>(req);
        const destDir = body.targetDir?.trim()
          ? path.resolve(body.targetDir.trim())
          : path.join(hub.store.dataDir, 'browser-extension');
        fs.mkdirSync(destDir, { recursive: true });
        for (const name of ['manifest.json', 'content.js', 'popup.html']) {
          const text = getAssetText(`bridge/extension/${name}`);
          if (text !== null) {
            fs.writeFileSync(path.join(destDir, name), text, 'utf8');
          }
        }
        return sendJson(res, 200, { ok: true, dir: destDir });
      }

      // Streamable HTTP MCP endpoint
      if (method === 'POST' && pathname === '/mcp') {
        const callerAgent = reqUrl.searchParams.get('agent') || undefined;
        const rpcReq = await readJsonBody<JsonRpcRequest>(req);
        const rpcRes = await handleMcpRequest(hub, rpcReq, callerAgent);
        if (rpcRes === null) {
          res.writeHead(202);
          res.end();
          return;
        }
        return sendJson(res, 200, rpcRes);
      }

      sendJson(res, 404, { error: `Not found: ${method} ${pathname}` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { error: msg });
    }
  });

  httpServer.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(request.url || '/', `http://${request.headers.host || '127.0.0.1'}`);
    if (reqUrl.pathname === '/ws/ui') {
      uiWss.handleUpgrade(request, socket, head, (ws) => {
        uiWss.emit('connection', ws, request);
      });
    } else if (reqUrl.pathname === '/ws/bridge') {
      bridgeWss.handleUpgrade(request, socket, head, (ws) => {
        bridgeWss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(options.port, options.host, () => {
      httpServer.off('error', reject);
      resolve();
    });
  });

  const addr = httpServer.address();
  const actualPort = addr && typeof addr === 'object' ? addr.port : options.port;
  const url = `http://${options.host}:${actualPort}`;

  return {
    httpServer,
    host: options.host,
    port: actualPort,
    url,
    close: async () => {
      hub.off('run:updated', onRunUpdated);
      hub.off('run:log', onRunLog);
      hub.off('message:created', onMessageCreated);
      hub.off('task:created', onTaskCreated);
      hub.off('task:updated', onTaskUpdated);
      hub.off('task:resolved', onTaskResolved);
      hub.off('agents:status', onAgentsStatus);
      hub.off('clients:detected', onClientsDetected);
      hub.off('clipboard:captured', onClipboardCaptured);
      for (const ws of uiClients) ws.close();
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
    },
  };
}
