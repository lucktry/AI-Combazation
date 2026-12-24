import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { dispatchToAgent } from './adapters';
import {
  getAssetText,
  getEmbeddedAiGirlAsset,
  getEmbeddedAiGirlsManifest,
  getEmbeddedAiGirlsManifestScript,
  getEmbeddedAiGirlsPersonasManifest,
} from './assets';
import { normalizePersonaId, normalizePersonaMode } from './personas';
import {
  createWorkspaceCheckpoint,
  diffCheckpointWithCurrent,
  previewCheckpointRestore,
  restoreWorkspaceCheckpoint,
} from './checkpoints';
import { writeClipboard } from './clipboard';
import {
  applyOneClickClientConfig,
  buildClaudeMcpEntry,
  detectAntigravity,
  detectCodex,
  detectDeepSeekHarness,
  inspectClaudeDesktopMcpConfig,
  writeAntigravityMcpConfig,
  writeClaudeDesktopMcpConfig,
} from './detector';
import {
  buildRelayConnectGuide,
  claimRelayHandoff,
  heartbeatRelayAgent,
  renderRelayBoardMarkdown,
  stripHandoffInternalFields,
  submitRelayHandoff,
} from './handoff-relay';
import type { Hub } from './hub';
import { handleMcpRequest, type JsonRpcRequest } from './mcp/protocol';
import {
  listDshProviders,
  maskApiKey,
  redactSecrets,
  safeUrlOrigin,
  type ModelDiscoveryRequest,
} from './model-discovery';
import {
  collectRoundEvidence,
  controlRunRounds,
  decideHumanGate,
  duplicateRun,
  formatRunAsMarkdown,
  forwardRunMessage,
  injectGuidanceToRun,
  postRunChatMessage,
  processRecordedGateDecision,
  retryRun,
  revokeHumanGate,
  sendDirectMessage,
  startPipelineRun,
  summarizeRunCollaboration,
  takeoverRun,
  ValidationError,
} from './orchestrator';
import {
  computePipelineCapabilities,
  isBuiltinPipeline,
  isBuiltinPipelineId,
  normalizePipelineConfig,
  previewPromptTemplate,
  validatePipelineDefinition,
  validateRawPipelineInput,
} from './pipeline-engine';
import {
  CHAT_VIBE_PRESETS,
  GroupChatManager,
  type ChatVibeId,
} from './group-chat';
import {
  createNativeFolderPicker,
  verifyLocalInteractiveRequest,
} from './native-folder-picker';
import {
  arePipelineStepsSemanticallyEqual,
  compileWorkflowGraphToSteps,
  decompileStepsToWorkflowGraph,
  isLayoutOnlyPipelineUpdate,
  syncWorkflowGraphBudget,
  syncWorkflowGraphFromSteps,
} from './workflow-graph';
import {
  previewPipelineStepBindings,
  resolvePipelineStepBindings,
} from './role-resolution';
import type {
  AgentConfig,
  AppSettings,
  CollabMode,
  DetectedClientId,
  PipelineConfig,
  PipelineStep,
  ProjectRecord,
  ReviewScope,
  StepRunOverride,
  WorkflowGraph,
} from './types';

export interface ServerInstance {
  httpServer: http.Server;
  host: string;
  port: number;
  url: string;
  close: () => Promise<void>;
}

const MAX_BODY_BYTES = 10 * 1024 * 1024;
const MAX_AVATAR_BYTES = 512 * 1024;

function readRawBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new ValidationError(`文件超出大小限制（最大 ${Math.round(maxBytes / 1024)} KB）`, 400, 'avatar_too_large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const PNG_CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32Bytes(buf: Buffer, start: number, end: number): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) {
    c = PNG_CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function validatePngStructure(buf: Buffer): boolean {
  if (buf.length < 33) return false;
  let offset = 8;
  let hasIhdr = false;
  let hasIdat = false;
  let hasIend = false;
  while (offset + 12 <= buf.length) {
    const chunkLen = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkLen;
    if (dataEnd + 4 > buf.length) return false;
    const expectedCrc = buf.readUInt32BE(dataEnd);
    const actualCrc = crc32Bytes(buf, offset + 4, dataEnd);
    if (expectedCrc !== actualCrc) return false;
    if (!hasIhdr) {
      if (type !== 'IHDR' || chunkLen !== 13) return false;
      const w = buf.readUInt32BE(dataStart);
      const h = buf.readUInt32BE(dataStart + 4);
      const bitDepth = buf[dataStart + 8];
      const colorType = buf[dataStart + 9];
      if (w < 1 || w > 4096 || h < 1 || h > 4096) return false;
      if (![1, 2, 4, 8, 16].includes(bitDepth) || ![0, 2, 3, 4, 6].includes(colorType)) return false;
      hasIhdr = true;
    } else if (type === 'IDAT') {
      if (chunkLen > 0) hasIdat = true;
    } else if (type === 'IEND') {
      if (chunkLen !== 0) return false;
      hasIend = true;
      break;
    }
    offset = dataEnd + 4;
  }
  return hasIhdr && hasIdat && hasIend;
}

function validateJpegStructure(buf: Buffer): boolean {
  if (buf.length < 12 || buf[0] !== 0xff || buf[1] !== 0xd8) return false;
  let offset = 2;
  let hasSof = false;
  let hasSos = false;
  let hasEoi = false;
  while (offset + 1 < buf.length) {
    if (buf[offset] !== 0xff) return false;
    while (offset < buf.length && buf[offset] === 0xff) offset += 1;
    if (offset >= buf.length) return false;
    const marker = buf[offset++];
    if (marker === 0xd9) {
      hasEoi = true;
      break;
    }
    if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
      continue;
    }
    if (offset + 2 > buf.length) return false;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) return false;
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      if (segLen < 8) return false;
      const h = buf.readUInt16BE(offset + 3);
      const w = buf.readUInt16BE(offset + 5);
      if (w < 1 || w > 4096 || h < 1 || h > 4096) return false;
      hasSof = true;
    }
    if (marker === 0xda) {
      hasSos = true;
      offset += segLen;
      // Scan entropy-coded payload for EOI (FF D9)
      while (offset + 1 < buf.length) {
        if (buf[offset] === 0xff) {
          let nextIdx = offset + 1;
          while (nextIdx < buf.length && buf[nextIdx] === 0xff) nextIdx += 1;
          if (nextIdx >= buf.length) break;
          const m = buf[nextIdx];
          if (m === 0x00 || (m >= 0xd0 && m <= 0xd7)) {
            offset = nextIdx + 1;
            continue;
          }
          if (m === 0xd9) {
            hasEoi = true;
            break;
          }
          offset = nextIdx - 1;
          break;
        }
        offset += 1;
      }
      if (hasEoi) break;
      continue;
    }
    offset += segLen;
  }
  return hasSof && hasSos && hasEoi;
}

function validateWebpStructure(buf: Buffer): boolean {
  if (buf.length < 24) return false;
  if (buf.subarray(0, 4).toString('ascii') !== 'RIFF' || buf.subarray(8, 12).toString('ascii') !== 'WEBP') {
    return false;
  }
  const riffSize = buf.readUInt32LE(4);
  if (riffSize < 12 || 8 + riffSize > buf.length) return false;
  const fourcc = buf.subarray(12, 16).toString('ascii');
  const chunkLen = buf.readUInt32LE(16);
  if (20 + chunkLen > 8 + riffSize) return false;
  if (fourcc === 'VP8 ') {
    if (chunkLen < 10) return false;
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return false;
    const w = buf.readUInt16LE(26) & 0x3fff;
    const h = buf.readUInt16LE(28) & 0x3fff;
    return w >= 1 && w <= 4096 && h >= 1 && h <= 4096;
  }
  if (fourcc === 'VP8L') {
    if (chunkLen < 5 || buf[20] !== 0x2f) return false;
    const bits = buf.readUInt32LE(21);
    const w = (bits & 0x3fff) + 1;
    const h = ((bits >> 14) & 0x3fff) + 1;
    return w >= 1 && w <= 4096 && h >= 1 && h <= 4096;
  }
  if (fourcc === 'VP8X') {
    if (chunkLen < 10) return false;
    const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
    const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    return w >= 1 && w <= 4096 && h >= 1 && h <= 4096;
  }
  return false;
}

function validateAvatarImageBuffer(buf: Buffer): { ext: 'png' | 'jpg' | 'webp'; mime: string } {
  if (!buf || buf.length === 0) {
    throw new ValidationError('头像文件内容不能为空', 400, 'avatar_empty');
  }
  if (buf.length > MAX_AVATAR_BYTES) {
    throw new ValidationError('头像图片过大，仅支持 512 KB 以内的 PNG / JPEG / WebP 图片', 400, 'avatar_too_large');
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    if (!validatePngStructure(buf)) {
      throw new ValidationError('PNG 图像结构损坏或被截断，已拒绝保存', 400, 'invalid_avatar_image');
    }
    return { ext: 'png', mime: 'image/png' };
  }
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    if (!validateJpegStructure(buf)) {
      throw new ValidationError('JPEG 图像结构损坏或被截断，已拒绝保存', 400, 'invalid_avatar_image');
    }
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (
    buf.length >= 16 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    if (!validateWebpStructure(buf)) {
      throw new ValidationError('WebP 图像结构损坏或被截断，已拒绝保存', 400, 'invalid_avatar_image');
    }
    return { ext: 'webp', mime: 'image/webp' };
  }
  throw new ValidationError('仅支持完整合法的 PNG / JPEG / WebP 本地图片（最大 512 KB）', 400, 'invalid_avatar_image');
}

function safeAvatarFileBase(agentId: string): string {
  const hash = crypto.createHash('sha256').update(String(agentId || ''), 'utf8').digest('hex').slice(0, 32);
  return `av_${hash}`;
}

function removeAgentAvatarFiles(dataDir: string, agentId: string, existingAvatarFile?: string): void {
  const dir = path.join(dataDir, 'avatars');
  const base = safeAvatarFileBase(agentId);
  const candidates = new Set<string>([`${base}.png`, `${base}.jpg`, `${base}.webp`]);
  if (existingAvatarFile) {
    candidates.add(path.basename(existingAvatarFile));
  }
  for (const name of candidates) {
    const p = path.join(dir, name);
    try {
      if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch {
      // Ignore cleanup race
    }
  }
}

function readJsonBody<T = Record<string, unknown>>(req: IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new ValidationError('Request body too large', 413, 'payload_too_large'));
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
        reject(
          new ValidationError(
            `Invalid JSON body: ${err instanceof Error ? err.message : String(err)}`,
            400,
            'invalid_json_body'
          )
        );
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
  const copy = structuredClone(agent);
  const rawKey = copy.config?.apiKey?.trim() || '';
  if (copy.config) {
    copy.config.hasApiKey = Boolean(rawKey);
    copy.config.apiKeyMasked = maskApiKey(rawKey);
    copy.config.apiKey = '';
  }
  return copy;
}

function sanitizeRunForClient<T extends { handoffs?: unknown[] }>(run: T): T {
  if (!run || !Array.isArray(run.handoffs) || run.handoffs.length === 0) return run;
  return {
    ...run,
    handoffs: run.handoffs.map((h) =>
      h && typeof h === 'object' ? stripHandoffInternalFields(h as any) : h
    ),
  };
}

function resolveProtectedAgentConfig(
  hub: Hub,
  incoming: AgentConfig['config'] | undefined,
  existing?: AgentConfig
): AgentConfig['config'] {
  const next: AgentConfig['config'] = {
    ...(existing?.config ?? {}),
    ...(incoming ?? {}),
  };
  delete next.hasApiKey;
  delete next.apiKeyMasked;
  if (incoming && Object.prototype.hasOwnProperty.call(incoming, 'allowWorkspaceWrite')) {
    next.allowWorkspaceWrite = Boolean(incoming.allowWorkspaceWrite);
  } else if (existing?.config?.allowWorkspaceWrite !== undefined) {
    next.allowWorkspaceWrite = Boolean(existing.config.allowWorkspaceWrite);
  }

  const submittedKey = incoming?.apiKey?.trim() || '';
  if (submittedKey) {
    next.apiKey = submittedKey;
    return next;
  }

  // No new key entered: check if reusing existing agent key (ONLY when Base URL origin did not change)
  if (existing?.config.apiKey?.trim()) {
    const oldOrigin = safeUrlOrigin(existing.config.apiBaseUrl);
    const newOrigin = safeUrlOrigin(next.apiBaseUrl);
    if (!oldOrigin || !newOrigin || oldOrigin === newOrigin) {
      next.apiKey = existing.config.apiKey;
      return next;
    }
    // Base URL origin changed: NEVER forward old key to new host!
    next.apiKey = '';
    return next;
  }

  // Or reuse saved provider key if apiProviderId matches same Base URL origin
  if (next.apiProviderId?.trim()) {
    const prov = hub.modelDiscovery.registry.getProviderRaw(next.apiProviderId.trim());
    if (prov?.apiKey?.trim()) {
      const provOrigin = safeUrlOrigin(prov.apiBaseUrl);
      const newOrigin = safeUrlOrigin(next.apiBaseUrl);
      if (!newOrigin || provOrigin === newOrigin) {
        next.apiKey = prov.apiKey;
        return next;
      }
    }
  }

  next.apiKey = '';
  return next;
}

const PREVIEW_MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
};

const PREVIEW_BLOCKED_EXTS = new Set([
  '.exe',
  '.dll',
  '.blob',
  '.cjs',
  '.bat',
  '.cmd',
  '.ps1',
  '.sh',
  '.env',
  '.key',
  '.pem',
  '.msi',
  '.com',
]);

function listWorkspaceTree(
  rootDir: string,
  maxEntries = 200
): Array<{ path: string; size: number; isDir: boolean }> {
  const out: Array<{ path: string; size: number; isDir: boolean }> = [];
  const skip = new Set(['.git', 'node_modules', 'backups', '.npm-cache']);
  const walk = (dir: string, depth: number) => {
    if (depth > 4 || out.length >= maxEntries) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const entry of entries) {
      if (out.length >= maxEntries) break;
      if (skip.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        out.push({ path: rel, size: 0, isDir: true });
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        let size = 0;
        try {
          size = fs.statSync(full).size;
        } catch {
          // ignore
        }
        out.push({ path: rel, size, isDir: false });
      }
    }
  };
  walk(rootDir, 0);
  return out;
}

function detectPreviewEntry(rootDir: string): string | undefined {
  const candidates = ['index.html', 'public/index.html', 'src/index.html', 'dist/index.html'];
  for (const rel of candidates) {
    if (fs.existsSync(path.join(rootDir, rel))) {
      return rel;
    }
  }
  return undefined;
}

function openLocalFolder(dirPath: string): void {
  if (process.platform === 'win32') {
    const child = spawn('explorer.exe', [dirPath], { detached: true, stdio: 'ignore' });
    child.unref();
  } else if (process.platform === 'darwin') {
    const child = spawn('open', [dirPath], { detached: true, stdio: 'ignore' });
    child.unref();
  } else {
    const child = spawn('xdg-open', [dirPath], { detached: true, stdio: 'ignore' });
    child.unref();
  }
}

function openInLocalEditor(dirPath: string): Promise<{ ok: boolean; editor: string; message: string }> {
  return new Promise((resolve) => {
    const candidates: Array<{ label: string; cmd: string; args: string[] }> =
      process.platform === 'win32'
        ? [
            { label: 'VS Code', cmd: 'code.cmd', args: [dirPath] },
            ...(process.env.LOCALAPPDATA
              ? [
                  {
                    label: 'Antigravity',
                    cmd: path.join(process.env.LOCALAPPDATA, 'Programs', 'antigravity', 'Antigravity.exe'),
                    args: [dirPath],
                  },
                ]
              : []),
          ]
        : [
            { label: 'VS Code', cmd: 'code', args: [dirPath] },
            { label: 'Antigravity', cmd: 'antigravity', args: [dirPath] },
          ];

    const tryNext = (idx: number) => {
      if (idx >= candidates.length) {
        openLocalFolder(dirPath);
        resolve({
          ok: true,
          editor: '系统文件管理器',
          message: '未检测到 VS Code / Antigravity 命令，已改为在文件管理器中打开目录。',
        });
        return;
      }
      const c = candidates[idx];
      if (path.isAbsolute(c.cmd) && !fs.existsSync(c.cmd)) {
        tryNext(idx + 1);
        return;
      }
      try {
        const child = spawn(c.cmd, c.args, {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
          shell: process.platform === 'win32' && c.cmd.endsWith('.cmd'),
        });
        let errored = false;
        child.once('error', () => {
          errored = true;
          tryNext(idx + 1);
        });
        setTimeout(() => {
          if (!errored) {
            child.unref();
            resolve({ ok: true, editor: c.label, message: `已使用 ${c.label} 打开项目目录。` });
          }
        }, 250);
      } catch {
        tryNext(idx + 1);
      }
    };

    tryNext(0);
  });
}

export async function startServer(
  hub: Hub,
  options: { host: string; port: number }
): Promise<ServerInstance> {
  const uiClients = new Set<WebSocket>();
  const nativeFolderPicker = createNativeFolderPicker();
  let groupChat: GroupChatManager;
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
  const onRunProgress = (progress: unknown) => broadcastUi('run:progress', progress);
  const onMessageCreated = (data: unknown) => broadcastUi('message:created', data);
  const onTaskCreated = (task: unknown) => broadcastUi('task:created', task);
  const onTaskUpdated = (task: unknown) => broadcastUi('task:updated', task);
  const onTaskResolved = (data: unknown) => broadcastUi('task:resolved', data);
  const onAgentsStatus = (statuses: unknown) => broadcastUi('agents:status', statuses);
  const onClientsDetected = (clients: unknown) => broadcastUi('clients:detected', clients);
  const onClipboardCaptured = (data: unknown) => broadcastUi('clipboard:captured', data);
  const onRunAttention = (data: unknown) => broadcastUi('run:attention', data);
  const onWorkspaceLocks = (locks: unknown) => broadcastUi('workspace:locks', locks);

  hub.on('run:updated', onRunUpdated);
  hub.on('run:log', onRunLog);
  hub.on('run:progress', onRunProgress);
  hub.on('message:created', onMessageCreated);
  hub.on('task:created', onTaskCreated);
  hub.on('task:updated', onTaskUpdated);
  hub.on('task:resolved', onTaskResolved);
  hub.on('agents:status', onAgentsStatus);
  hub.on('clients:detected', onClientsDetected);
  hub.on('clipboard:captured', onClipboardCaptured);
  hub.on('run:attention', onRunAttention);
  hub.on('workspace:locks', onWorkspaceLocks);

  groupChat = new GroupChatManager(hub, (event, payload) => {
    broadcastUi(event, payload);
  });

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
      projects: hub.store.listProjects(),
      settings: hub.store.getSettings(),
      pendingTasks: hub.listPendingTasks(),
      workspaceLocks: hub.getWorkspaceLocks(),
      runs: hub.store.listRuns(50),
      trashedRuns: hub.store.listRuns(100, { onlyDeleted: true }),
      liveProgressMap: hub.getAllRunLiveProgress(),
      chatRooms: groupChat.listRooms(),
      chatVibePresets: CHAT_VIBE_PRESETS,
      clipboardCandidate: hub.getLatestClipboardCandidate(),
      serverInfo: {
        url: baseUrl,
        wsBridgeUrl: `${baseUrl.replace(/^http/, 'ws')}/ws/bridge`,
        mcpHttpUrl: `${baseUrl}/mcp`,
        dataDir: hub.store.dataDir,
        executablePath: command,
        isSea,
        mcpStdioCommand: command,
        mcpStdioArgs: [...baseArgs, '--mcp-stdio', '--hub', baseUrl, '--agent', 'mcp-caller'],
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
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = reqUrl.pathname;
    const method = req.method || 'GET';

    const isNativePickerPath =
      pathname === '/api/system/pick-folder' || pathname === '/api/system/pick-files';
    if (!isNativePickerPath) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }

    if (method === 'OPTIONS') {
      if (isNativePickerPath) {
        res.writeHead(403);
        res.end();
        return;
      }
      res.writeHead(204);
      res.end();
      return;
    }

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
      if (method === 'GET' && pathname === '/ai-avatars-manifest.js') {
        return sendText(res, 200, getEmbeddedAiGirlsManifestScript(), 'application/javascript; charset=utf-8');
      }
      if (method === 'GET' && pathname === '/ai-avatars.js') {
        const js = getAssetText('web/ai-avatars.js');
        if (!js) return sendText(res, 404, 'web/ai-avatars.js not found');
        return sendText(res, 200, js, 'application/javascript; charset=utf-8');
      }
      if (method === 'GET' && pathname === '/api/avatar-pack') {
        return sendJson(res, 200, getEmbeddedAiGirlsManifest());
      }
      if (method === 'GET' && pathname === '/api/personas') {
        return sendJson(res, 200, getEmbeddedAiGirlsPersonasManifest());
      }
      if (method === 'GET' && pathname.startsWith('/assets/ai-girls/')) {
        const key = decodeURIComponent(pathname.slice('/assets/ai-girls/'.length)).replace(/\.(jpg|jpeg|webp|png)$/i, '');
        const asset = getEmbeddedAiGirlAsset(key);
        if (!asset) return sendText(res, 404, 'Artwork asset not embedded in this build');
        res.writeHead(200, {
          'Content-Type': asset.mime,
          'Content-Length': asset.buffer.length,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          ETag: `"${asset.sha256}"`,
        });
        res.end(asset.buffer);
        return;
      }
      if (method === 'GET' && pathname === '/workflow-canvas.js') {
        const js = getAssetText('web/workflow-canvas.js');
        if (!js) return sendText(res, 404, 'web/workflow-canvas.js not found');
        return sendText(res, 200, js, 'application/javascript; charset=utf-8');
      }
      if (method === 'GET' && pathname === '/group-chat.js') {
        const js = getAssetText('web/group-chat.js');
        if (!js) return sendText(res, 404, 'web/group-chat.js not found');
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

      // Safe local static web preview: /preview/:runId/*
      if (method === 'GET' && pathname.startsWith('/preview/')) {
        const rawUrlPath = (req.url || '').split('?')[0];
        if (
          rawUrlPath.includes('..') ||
          /%2e%2e/i.test(rawUrlPath) ||
          rawUrlPath.includes('\0') ||
          /%00/i.test(rawUrlPath)
        ) {
          return sendText(res, 403, 'Forbidden: invalid preview path');
        }
        const match = pathname.match(/^\/preview\/([^/]+)(?:\/(.*))?$/);
        if (!match) return sendText(res, 404, 'Preview not found');
        const runId = decodeURIComponent(match[1]);
        const subPathRaw = match[2];
        if (subPathRaw === undefined) {
          res.writeHead(302, { Location: `/preview/${encodeURIComponent(runId)}/` });
          res.end();
          return;
        }
        const run = hub.store.getRun(runId);
        if (!run || !run.workspaceDir || !fs.existsSync(run.workspaceDir)) {
          return sendText(res, 404, '该任务没有可预览的本地项目目录');
        }
        const resolvedRoot = path.resolve(run.workspaceDir);
        const relPath = decodeURIComponent(subPathRaw || '').replace(/^\/+/, '') || 'index.html';
        if (relPath.includes('..') || path.isAbsolute(relPath)) {
          return sendText(res, 403, 'Forbidden: path traversal denied');
        }
        let resolvedFile = path.resolve(resolvedRoot, relPath);
        if (
          resolvedFile !== resolvedRoot &&
          !resolvedFile.startsWith(resolvedRoot + path.sep)
        ) {
          return sendText(res, 403, 'Forbidden: path outside project directory');
        }
        if (fs.existsSync(resolvedFile) && fs.statSync(resolvedFile).isDirectory()) {
          resolvedFile = path.join(resolvedFile, 'index.html');
        }
        if (!resolvedFile.startsWith(resolvedRoot + path.sep)) {
          return sendText(res, 403, 'Forbidden');
        }
        const ext = path.extname(resolvedFile).toLowerCase();
        if (PREVIEW_BLOCKED_EXTS.has(ext)) {
          return sendText(res, 403, `Forbidden: blocked file type "${ext}"`);
        }
        if (!fs.existsSync(resolvedFile) || !fs.statSync(resolvedFile).isFile()) {
          return sendText(res, 404, 'Preview file not found');
        }
        const mime = PREVIEW_MIME_MAP[ext] || 'application/octet-stream';
        const data = fs.readFileSync(resolvedFile);
        res.writeHead(200, {
          'Content-Type': mime,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "frame-ancestors 'self'",
        });
        res.end(data);
        return;
      }

      // Health & State
      if (method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          app: 'ai-combazation',
          version: '2.0.0-p0',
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

      if (method === 'GET' && pathname === '/api/clients/claude_desktop/mcp-config') {
        const agentId = (reqUrl.searchParams.get('agentId') || 'claude-code-local').trim() || 'claude-code-local';
        const hostHeader = req.headers.host || `${options.host}:${options.port}`;
        const hubUrl = `http://${hostHeader}`;
        const info = inspectClaudeDesktopMcpConfig();
        const entry = buildClaudeMcpEntry(hubUrl, agentId);
        return sendJson(res, 200, {
          ...info,
          agentId,
          entry,
          snippet: JSON.stringify({ mcpServers: { 'ai-combazation': entry } }, null, 2),
        });
      }

      if (method === 'POST' && pathname === '/api/clients/claude_desktop/mcp-config') {
        const body = await readJsonBody<{
          agentId?: string;
          target?: 'desktop_global' | 'project_mcp';
          projectDir?: string;
          overrideConfigPath?: string;
        }>(req);
        const target = body.target === 'project_mcp' ? 'project_mcp' : 'desktop_global';
        const agentId = (body.agentId || 'claude-code-local').trim() || 'claude-code-local';
        const hostHeader = req.headers.host || `${options.host}:${options.port}`;
        const hubUrl = `http://${hostHeader}`;
        const result = writeClaudeDesktopMcpConfig({
          hubUrl,
          agentId,
          target,
          projectDir: body.projectDir,
          overrideConfigPath: body.overrideConfigPath,
        });
        await hub.refreshDetectedClients();
        broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
        return sendJson(res, 200, result);
      }

      if (method === 'POST' && pathname === '/api/clients/antigravity/mcp-config') {
        const body = await readJsonBody<{
          agentId?: string;
          overrideConfigPath?: string;
        }>(req);
        const agentId = (body.agentId || 'gemini-hydrogen').trim() || 'gemini-hydrogen';
        const hostHeader = req.headers.host || `${options.host}:${options.port}`;
        const hubUrl = `http://${hostHeader}`;
        const result = writeAntigravityMcpConfig({
          hubUrl,
          agentId,
          overrideConfigPath: body.overrideConfigPath,
        });
        await hub.refreshDetectedClients();
        broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
        return sendJson(res, 200, result);
      }

      const clientApplyMatch = pathname.match(/^\/api\/clients\/([^/]+)\/apply$/);
      if (clientApplyMatch && method === 'POST') {
        const clientId = decodeURIComponent(clientApplyMatch[1]) as DetectedClientId;
        const body = await readJsonBody<{ writeAntigravityMcpFile?: boolean; writeClaudeMcpFile?: boolean }>(req);
        const hostHeader = req.headers.host || `${options.host}:${options.port}`;
        const result = await applyOneClickClientConfig(hub, clientId, {
          hubUrl: `http://${hostHeader}`,
          writeAntigravityMcpFile: Boolean(body.writeAntigravityMcpFile),
          writeClaudeMcpFile: Boolean(body.writeClaudeMcpFile),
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
              hub.markAgentVerified(agent.id, '实时连接测试通过');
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
              hub.markAgentVerified(agent.id, '实时连接测试通过');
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

      // Agents CRUD (API keys strictly protected on backend!)
      if (method === 'GET' && pathname === '/api/agents') {
        return sendJson(res, 200, {
          agents: hub.store.listAgents().map(sanitizeAgentForClient),
          statuses: hub.getAgentStatuses(),
        });
      }

      if (method === 'POST' && pathname === '/api/agents') {
        const body = await readJsonBody<AgentConfig>(req);
        if (!body.id || !body.name || !body.adapter) {
          return sendJson(res, 400, { error: 'id, name, and adapter are required' });
        }
        const existing = hub.store.getAgent(body.id.trim());
        const hasPersonaMode = Object.prototype.hasOwnProperty.call(body, 'personaMode');
        const hasPersonaId = Object.prototype.hasOwnProperty.call(body, 'personaId');
        const personaMode = hasPersonaMode
          ? normalizePersonaMode(body.personaMode, existing?.personaMode || 'auto')
          : normalizePersonaMode(existing?.personaMode, 'auto');
        const personaId =
          personaMode === 'manual'
            ? hasPersonaId
              ? normalizePersonaId(body.personaId)
              : normalizePersonaId(existing?.personaId)
            : undefined;
        const saved = hub.store.upsertAgent({
          id: body.id.trim(),
          name: body.name.trim(),
          role: body.role?.trim() || '',
          color: body.color || '#38bdf8',
          avatar: body.avatar || body.name.slice(0, 2).toUpperCase(),
          avatarFile: existing?.avatarFile,
          avatarUpdatedAt: existing?.avatarUpdatedAt,
          personaMode,
          personaId,
          adapter: body.adapter,
          systemPrompt: body.systemPrompt || '',
          config: resolveProtectedAgentConfig(hub, body.config || {}, existing),
        });
        broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
        return sendJson(res, 200, { agent: sanitizeAgentForClient(saved) });
      }

      const agentAvatarMatch = pathname.match(/^\/api\/agents\/([^/]+)\/avatar$/);
      if (agentAvatarMatch) {
        const agentId = decodeURIComponent(agentAvatarMatch[1]);
        const existing = hub.store.getAgent(agentId);
        if (!existing) return sendJson(res, 404, { error: 'Agent not found' });

        if (method === 'GET') {
          if (!existing.avatarFile) {
            return sendJson(res, 404, { error: 'No custom avatar' });
          }
          const safeName = path.basename(existing.avatarFile);
          const avatarPath = path.join(hub.store.dataDir, 'avatars', safeName);
          if (!fs.existsSync(avatarPath) || fs.lstatSync(avatarPath).isSymbolicLink()) {
            return sendJson(res, 404, { error: 'Avatar file not found' });
          }
          const buf = fs.readFileSync(avatarPath);
          const info = validateAvatarImageBuffer(buf);
          res.writeHead(200, {
            'Content-Type': info.mime,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          });
          res.end(buf);
          return;
        }

        if (method === 'POST') {
          const contentType = String(req.headers['content-type'] || '').toLowerCase();
          let imgBuf: Buffer;
          if (contentType.includes('application/json')) {
            const body = await readJsonBody<{ dataBase64?: unknown }>(req);
            if (typeof body.dataBase64 !== 'string' || !body.dataBase64.trim()) {
              throw new ValidationError('缺少 dataBase64 图像数据', 400, 'invalid_avatar_image');
            }
            const cleaned = body.dataBase64.trim().replace(/^data:[^;]+;base64,/i, '');
            if (cleaned.length > Math.ceil((MAX_AVATAR_BYTES * 4) / 3) + 64) {
              throw new ValidationError('头像图片过大，仅支持 512 KB 以内的 PNG / JPEG / WebP 图片', 400, 'avatar_too_large');
            }
            imgBuf = Buffer.from(cleaned, 'base64');
          } else {
            imgBuf = await readRawBody(req, MAX_AVATAR_BYTES);
          }
          const info = validateAvatarImageBuffer(imgBuf);
          const avatarsDir = path.join(hub.store.dataDir, 'avatars');
          fs.mkdirSync(avatarsDir, { recursive: true });
          const fileName = `${safeAvatarFileBase(agentId)}.${info.ext}`;
          const finalPath = path.join(avatarsDir, fileName);
          const tmpPath = path.join(avatarsDir, `${fileName}.${crypto.randomBytes(4).toString('hex')}.tmp`);
          fs.writeFileSync(tmpPath, imgBuf);
          // Remove old extension only AFTER new valid tmp file is written cleanly
          for (const oldExt of ['png', 'jpg', 'webp']) {
            if (oldExt !== info.ext) {
              const oldP = path.join(avatarsDir, `${safeAvatarFileBase(agentId)}.${oldExt}`);
              try { if (fs.existsSync(oldP)) fs.unlinkSync(oldP); } catch {}
            }
          }
          if (existing.avatarFile && path.basename(existing.avatarFile) !== fileName) {
            const legacyP = path.join(avatarsDir, path.basename(existing.avatarFile));
            try { if (fs.existsSync(legacyP)) fs.unlinkSync(legacyP); } catch {}
          }
          fs.renameSync(tmpPath, finalPath);
          const updatedAt = String(Date.now());
          const updated = hub.store.upsertAgent({
            ...existing,
            id: agentId,
            avatarFile: fileName,
            avatarUpdatedAt: updatedAt,
          });
          broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
          return sendJson(res, 200, {
            ok: true,
            agent: sanitizeAgentForClient(updated),
            avatarUrl: `/api/agents/${encodeURIComponent(agentId)}/avatar?v=${updatedAt}`,
          });
        }

        if (method === 'DELETE') {
          removeAgentAvatarFiles(hub.store.dataDir, agentId, existing.avatarFile);
          const copy = structuredClone(existing);
          delete copy.avatarFile;
          delete copy.avatarUpdatedAt;
          const updated = hub.store.upsertAgent(copy);
          broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
          return sendJson(res, 200, { ok: true, agent: sanitizeAgentForClient(updated) });
        }
      }

      const agentMatch = pathname.match(/^\/api\/agents\/([^/]+)$/);
      if (agentMatch) {
        const agentId = decodeURIComponent(agentMatch[1]);
        if (method === 'PUT') {
          const body = await readJsonBody<Partial<AgentConfig>>(req);
          const existing = hub.store.getAgent(agentId);
          if (!existing) return sendJson(res, 404, { error: 'Agent not found' });
          const hasPersonaMode = Object.prototype.hasOwnProperty.call(body, 'personaMode');
          const hasPersonaId = Object.prototype.hasOwnProperty.call(body, 'personaId');
          const personaMode = hasPersonaMode
            ? normalizePersonaMode(body.personaMode, existing.personaMode || 'auto')
            : normalizePersonaMode(existing.personaMode, 'auto');
          const personaId =
            personaMode === 'manual'
              ? hasPersonaId
                ? normalizePersonaId(body.personaId)
                : normalizePersonaId(existing.personaId)
              : undefined;
          const updated = hub.store.upsertAgent({
            ...existing,
            ...body,
            id: agentId,
            avatarFile: existing.avatarFile,
            avatarUpdatedAt: existing.avatarUpdatedAt,
            personaMode,
            personaId,
            config: resolveProtectedAgentConfig(hub, body.config ?? {}, existing),
          });
          broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
          return sendJson(res, 200, { agent: sanitizeAgentForClient(updated) });
        }
        if (method === 'DELETE') {
          const existingToDelete = hub.store.getAgent(agentId);
          const deleted = hub.store.deleteAgent(agentId);
          if (deleted) {
            removeAgentAvatarFiles(hub.store.dataDir, agentId, existingToDelete?.avatarFile);
          }
          broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
          return sendJson(res, deleted ? 200 : 404, { ok: deleted });
        }
      }

      // Unified Model Discovery & Management APIs
      if (method === 'GET' && pathname === '/api/models') {
        const overview = hub.modelDiscovery.getOverview(hub);
        const dshProviders = await listDshProviders();
        return sendJson(res, 200, { ...overview, dshProviders });
      }

      if (method === 'POST' && pathname === '/api/models/discover') {
        const body = await readJsonBody<ModelDiscoveryRequest>(req);
        if (!body.adapter) {
          return sendJson(res, 400, { error: 'adapter is required' });
        }
        const result = await hub.modelDiscovery.discover(hub, body);
        return sendJson(res, 200, result);
      }

      if (method === 'POST' && pathname === '/api/models/refresh') {
        const body = await readJsonBody<Partial<ModelDiscoveryRequest> & { all?: boolean }>(req);
        if (body.all || !body.adapter) {
          const refreshed = await hub.modelDiscovery.refreshAll(hub);
          return sendJson(res, 200, refreshed);
        }
        const result = await hub.modelDiscovery.discover(hub, {
          ...(body as ModelDiscoveryRequest),
          forceRefresh: true,
        });
        return sendJson(res, 200, {
          result,
          overview: hub.modelDiscovery.getOverview(hub),
        });
      }

      if (method === 'POST' && pathname === '/api/models/test') {
        const body = await readJsonBody<{
          adapter?: 'cli' | 'api';
          cliPreset?: 'codex' | 'dsh' | 'generic';
          provider?: string;
          providerId?: string;
          modelId?: string;
          reasoningEffort?: string;
          apiFormat?: 'openai' | 'gemini' | 'ollama';
          apiBaseUrl?: string;
          apiKey?: string;
          agentId?: string;
          cliCommand?: string;
          dshBinPath?: string;
        }>(req);
        if (!body.adapter || !body.modelId?.trim()) {
          return sendJson(res, 400, { error: 'adapter and modelId are required' });
        }
        const testResult = await hub.modelDiscovery.testModel(hub, {
          adapter: body.adapter,
          cliPreset: body.cliPreset,
          provider: body.provider,
          providerId: body.providerId,
          modelId: body.modelId.trim(),
          reasoningEffort: body.reasoningEffort,
          apiFormat: body.apiFormat,
          apiBaseUrl: body.apiBaseUrl,
          apiKey: body.apiKey,
          agentId: body.agentId,
          cliCommand: body.cliCommand,
          dshBinPath: body.dshBinPath,
        });
        return sendJson(res, testResult.ok ? 200 : 500, testResult);
      }

      if (method === 'GET' && pathname === '/api/models/capabilities') {
        const provider = reqUrl.searchParams.get('provider')?.trim() || '';
        const modelId = reqUrl.searchParams.get('modelId')?.trim() || '';
        if (!provider || !modelId) {
          return sendJson(res, 400, { error: 'provider and modelId query params are required' });
        }
        const model = hub.modelDiscovery.getModelCapabilities(provider, modelId);
        return sendJson(res, 200, { model });
      }

      if (method === 'PUT' && pathname === '/api/models/prefs') {
        const body = await readJsonBody<{
          provider?: string;
          modelId?: string;
          customDisplayName?: string;
          favorite?: boolean;
          isUserDefault?: boolean;
        }>(req);
        if (!body.provider?.trim() || !body.modelId?.trim()) {
          return sendJson(res, 400, { error: 'provider and modelId are required' });
        }
        const pref = hub.modelDiscovery.registry.upsertPref({
          provider: body.provider.trim(),
          modelId: body.modelId.trim(),
          customDisplayName: body.customDisplayName,
          favorite: body.favorite,
          isUserDefault: body.isUserDefault,
        });
        return sendJson(res, 200, { pref, overview: hub.modelDiscovery.getOverview(hub) });
      }

      if (method === 'POST' && pathname === '/api/models/manual') {
        const body = await readJsonBody<{
          provider?: string;
          providerLabel?: string;
          adapter?: AgentConfig['adapter'];
          cliPreset?: AgentConfig['config']['cliPreset'];
          id?: string;
          displayName?: string;
          description?: string;
          defaultReasoningEffort?: string | null;
          contextWindow?: number | null;
        }>(req);
        if (!body.provider?.trim() || !body.id?.trim()) {
          return sendJson(res, 400, { error: 'provider and id are required' });
        }
        const saved = hub.modelDiscovery.registry.addManualModel({
          provider: body.provider.trim(),
          providerLabel: body.providerLabel?.trim() || body.provider.trim(),
          adapter: body.adapter || 'api',
          cliPreset: body.cliPreset,
          id: body.id.trim(),
          displayName: body.displayName?.trim() || body.id.trim(),
          description: body.description?.trim() || undefined,
          defaultReasoningEffort: body.defaultReasoningEffort ?? null,
          contextWindow: typeof body.contextWindow === 'number' ? body.contextWindow : null,
        });
        return sendJson(res, 201, { model: saved, overview: hub.modelDiscovery.getOverview(hub) });
      }

      if (method === 'DELETE' && pathname === '/api/models/manual') {
        const provider = reqUrl.searchParams.get('provider')?.trim() || '';
        const modelId = reqUrl.searchParams.get('modelId')?.trim() || '';
        if (!provider || !modelId) {
          return sendJson(res, 400, { error: 'provider and modelId are required' });
        }
        const ok = hub.modelDiscovery.registry.deleteManualModel(provider, modelId);
        return sendJson(res, ok ? 200 : 404, { ok, overview: hub.modelDiscovery.getOverview(hub) });
      }

      // Saved API Providers CRUD (backend-only key storage)
      if (method === 'GET' && pathname === '/api/providers') {
        return sendJson(res, 200, { providers: hub.modelDiscovery.registry.listProviders(true) });
      }

      if (method === 'POST' && pathname === '/api/providers') {
        const body = await readJsonBody<{
          id?: string;
          name?: string;
          apiFormat?: 'openai' | 'gemini' | 'ollama';
          apiBaseUrl?: string;
          apiKey?: string;
        }>(req);
        if (!body.name?.trim() || !body.apiBaseUrl?.trim()) {
          return sendJson(res, 400, { error: '服务商名称与 Base URL 不能为空' });
        }
        const saved = hub.modelDiscovery.registry.upsertProvider({
          id: body.id,
          name: body.name.trim(),
          apiFormat: body.apiFormat || 'openai',
          apiBaseUrl: body.apiBaseUrl.trim(),
          apiKey: body.apiKey,
        });
        return sendJson(res, 200, {
          provider: saved,
          providers: hub.modelDiscovery.registry.listProviders(true),
        });
      }

      const providerDelMatch = pathname.match(/^\/api\/providers\/([^/]+)$/);
      if (providerDelMatch && method === 'DELETE') {
        const provId = decodeURIComponent(providerDelMatch[1]);
        const ok = hub.modelDiscovery.registry.deleteProvider(provId);
        return sendJson(res, ok ? 200 : 404, {
          ok,
          providers: hub.modelDiscovery.registry.listProviders(true),
        });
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
          try {
            const result = await dispatchToAgent(hub, agent, testPrompt, {
              runId: 'test',
              stepId: 'test',
              fromAgentId: 'human',
              timeoutMs: 60_000,
              signal: ac.signal,
              stepType: agent.config.codexSandbox === 'read-only' ? 'audit' : 'work',
            });
            hub.markAgentVerified(agent.id, '实时连接测试通过');
            return sendJson(res, 200, { ok: true, reply: result.content, metadata: result.metadata });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            hub.markAgentError(agent.id, msg);
            return sendJson(res, 500, { ok: false, error: msg });
          }
        }

        if (agent.adapter === 'web_bridge') {
          const bridge = hub.getBridgeClient(agent.id);
          if (bridge) hub.markAgentVerified(agent.id, '浏览器桥接在线');
          return sendJson(res, 200, {
            ok: Boolean(bridge),
            message: bridge
              ? `浏览器桥接已在线 (${String(bridge.meta.url || '已连接')})`
              : '未检测到在线的浏览器桥接标签页，请先在对应 AI 网页打开 Bridge。',
          });
        }

        if (agent.adapter === 'clipboard_relay') {
          await writeClipboard(testPrompt);
          hub.markAgentVerified(agent.id, '剪贴板写入验证通过');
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
          hub.markAgentVerified(agent.id, '文件夹桥接目录就绪');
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

      // Projects CRUD
      if (method === 'GET' && pathname === '/api/projects') {
        return sendJson(res, 200, { projects: hub.store.listProjects() });
      }

      if (method === 'POST' && pathname === '/api/projects') {
        const body = await readJsonBody<{
          id?: string;
          name?: string;
          path?: string;
          description?: string;
          requirements?: string;
          techStack?: string;
          conventions?: string;
          decisions?: string;
          knownIssues?: string;
          preferences?: string;
          defaultRoles?: Record<string, string>;
          createDir?: boolean;
          autoCreate?: boolean;
          pinned?: boolean;
        }>(req);

        let targetPath = body.path?.trim() || '';
        const name = body.name?.trim() || (targetPath ? path.basename(targetPath) : '新项目');
        if (!targetPath && body.autoCreate) {
          const slug = name
            .toLowerCase()
            .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 32) || 'workspace';
          targetPath = path.join(
            hub.store.dataDir,
            'workspaces',
            `${slug}-${Date.now().toString(36)}`
          );
        }
        if (!targetPath) {
          return sendJson(res, 400, { error: '项目目录路径不能为空' });
        }
        const resolvedPath = path.resolve(targetPath);
        if (body.createDir || body.autoCreate) {
          fs.mkdirSync(resolvedPath, { recursive: true });
        } else if (!fs.existsSync(resolvedPath)) {
          return sendJson(res, 400, { error: `目录不存在：${resolvedPath}（可勾选自动创建目录）` });
        }

        const now = new Date().toISOString();
        const existing = hub.store
          .listProjects()
          .find((p) => path.resolve(p.path).toLowerCase() === resolvedPath.toLowerCase());
        const project: ProjectRecord = existing
          ? {
              ...existing,
              name: body.name?.trim() || existing.name,
              description: body.description ?? existing.description,
              requirements: body.requirements ?? existing.requirements,
              techStack: body.techStack ?? existing.techStack,
              conventions: body.conventions ?? existing.conventions,
              decisions: body.decisions ?? existing.decisions,
              knownIssues: body.knownIssues ?? existing.knownIssues,
              preferences: body.preferences ?? existing.preferences,
              defaultRoles: body.defaultRoles ?? existing.defaultRoles,
              pinned: body.pinned ?? existing.pinned,
              lastUsedAt: now,
            }
          : {
              id: body.id?.trim() || `proj_${crypto.randomBytes(5).toString('hex')}`,
              name,
              path: resolvedPath,
              description: body.description?.trim() || '',
              requirements: body.requirements?.trim() || '',
              techStack: body.techStack?.trim() || '',
              conventions: body.conventions?.trim() || '',
              decisions: body.decisions?.trim() || '',
              knownIssues: body.knownIssues?.trim() || '',
              preferences: body.preferences?.trim() || '',
              defaultRoles: body.defaultRoles,
              pinned: Boolean(body.pinned),
              archived: false,
              createdAt: now,
              lastUsedAt: now,
            };

        const saved = hub.store.upsertProject(project);
        broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
        return sendJson(res, 200, { project: saved });
      }

      const projectClearCtxMatch = pathname.match(/^\/api\/projects\/([^/]+)\/clear-context$/);
      if (projectClearCtxMatch && method === 'POST') {
        const projectId = decodeURIComponent(projectClearCtxMatch[1]);
        const updated = hub.store.clearProjectContext(projectId);
        if (!updated) return sendJson(res, 404, { error: 'Project not found' });
        broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
        return sendJson(res, 200, { project: updated });
      }

      const projectMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
      if (projectMatch) {
        const projectId = decodeURIComponent(projectMatch[1]);
        if (method === 'PUT') {
          const body = await readJsonBody<Partial<ProjectRecord>>(req);
          const existing = hub.store.getProject(projectId);
          if (!existing) return sendJson(res, 404, { error: 'Project not found' });
          const updated = hub.store.upsertProject({
            ...existing,
            ...body,
            id: projectId,
            lastUsedAt: body.lastUsedAt || new Date().toISOString(),
          });
          broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
          return sendJson(res, 200, { project: updated });
        }
        if (method === 'DELETE') {
          const deleted = hub.store.deleteProject(projectId);
          broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
          return sendJson(res, deleted ? 200 : 404, { ok: deleted });
        }
      }

      // Pipelines CRUD & Validation / Preview / Clone
      if (method === 'GET' && pathname === '/api/pipelines') {
        return sendJson(res, 200, { pipelines: hub.store.listPipelines() });
      }

      if (method === 'POST' && pathname === '/api/pipelines/compile-graph') {
        const body = await readJsonBody<Partial<PipelineConfig> & { validateAgents?: boolean }>(req);
        if (!body.graph) {
          return sendJson(res, 400, {
            valid: false,
            error: '缺少 graph 工作流图结构',
            errors: ['缺少 graph 工作流图结构'],
            warnings: [],
          });
        }
        const rawErrs = validateRawPipelineInput(body);
        if (rawErrs.length > 0) {
          return sendJson(res, 400, {
            valid: false,
            error: rawErrs[0],
            errors: rawErrs,
            warnings: [],
          });
        }
        const compiled = compileWorkflowGraphToSteps(body.graph, {
          defaultMaxRounds: body.defaultMaxRounds,
        });
        if (!compiled.valid) {
          return sendJson(res, 400, {
            valid: false,
            error: compiled.errors[0],
            errors: compiled.errors,
            warnings: compiled.warnings,
          });
        }
        if (body.steps !== undefined) {
          const eq = arePipelineStepsSemanticallyEqual(compiled.steps, body.steps, {
            defaultMaxRounds: body.defaultMaxRounds ?? compiled.rejectBudget,
          });
          if (!eq.equal) {
            const diffs = eq.diffs.map((d) => `graph 与 steps 语义冲突：${d}`);
            return sendJson(res, 400, {
              valid: false,
              error: diffs[0],
              errors: diffs,
              warnings: compiled.warnings,
            });
          }
        }
        const normalized = normalizePipelineConfig({
          ...body,
          id: body.id?.trim() || 'graph-compile-preview',
          name: body.name?.trim() || 'graph-compile-preview',
          description: body.description || '',
          steps: compiled.steps,
          graph: compiled.graph,
          defaultMaxRounds: body.defaultMaxRounds ?? compiled.rejectBudget,
        });
        const check = validatePipelineDefinition(normalized, hub.store.listAgents(), {
          allowMissingAgents: body.validateAgents === false,
        });
        if (!check.valid) {
          return sendJson(res, 400, {
            valid: false,
            error: check.errors[0],
            errors: check.errors,
            warnings: check.warnings,
            capabilities: check.capabilities,
          });
        }
        return sendJson(res, 200, {
          valid: true,
          steps: normalized.steps,
          graph: compiled.graph,
          capabilities: check.capabilities,
          warnings: check.warnings,
        });
      }

      if (method === 'POST' && pathname === '/api/pipelines/decompile-graph') {
        const body = await readJsonBody<{
          pipelineId?: string;
          steps?: PipelineStep[];
          defaultMaxRounds?: number;
          graph?: WorkflowGraph;
        }>(req);
        const sourcePipeline = body.pipelineId?.trim()
          ? hub.store.getPipeline(body.pipelineId.trim())
          : undefined;
        if (body.pipelineId?.trim() && !sourcePipeline) {
          return sendJson(res, 404, { valid: false, error: `未找到工作流「${body.pipelineId.trim()}」` });
        }
        if (!sourcePipeline) {
          const rawErrs = validateRawPipelineInput(body);
          if (rawErrs.length > 0) {
            return sendJson(res, 400, {
              valid: false,
              error: rawErrs[0],
              errors: rawErrs,
              warnings: [],
            });
          }
        }
        const targetSteps = sourcePipeline ? sourcePipeline.steps : body.steps || [];
        const targetMax = sourcePipeline ? sourcePipeline.defaultMaxRounds : body.defaultMaxRounds;
        const targetGraph = sourcePipeline?.graph || body.graph;
        const dec = decompileStepsToWorkflowGraph({
          steps: targetSteps,
          defaultMaxRounds: targetMax,
          graph: targetGraph,
        });
        if (!dec.valid || !dec.graph) {
          return sendJson(res, 400, {
            valid: false,
            error: dec.errors[0] || '反编译工作流图失败',
            errors: dec.errors,
            warnings: dec.warnings,
          });
        }
        return sendJson(res, 200, {
          valid: true,
          graph: dec.graph,
          steps: dec.steps,
          warnings: dec.warnings,
        });
      }

      if (method === 'POST' && pathname === '/api/pipelines/validate') {
        const body = await readJsonBody<PipelineConfig>(req);
        let candidateBody: PipelineConfig = {
          ...body,
          id: body.id?.trim() || 'draft-preview',
          name: body.name?.trim() || '未命名草稿',
        };
        const rawErrs = validateRawPipelineInput(body);
        if (rawErrs.length > 0) {
          return sendJson(res, 200, {
            valid: false,
            errors: rawErrs,
            warnings: [],
            capabilities: computePipelineCapabilities(candidateBody),
          });
        }
        if (body.graph !== undefined) {
          const compiled = compileWorkflowGraphToSteps(body.graph, {
            defaultMaxRounds: body.defaultMaxRounds,
          });
          if (!compiled.valid) {
            return sendJson(res, 200, {
              valid: false,
              errors: compiled.errors,
              warnings: compiled.warnings,
              capabilities: computePipelineCapabilities(candidateBody),
            });
          }
          if (Array.isArray(body.steps)) {
            const eq = arePipelineStepsSemanticallyEqual(compiled.steps, body.steps, {
              defaultMaxRounds: body.defaultMaxRounds ?? compiled.rejectBudget,
            });
            if (!eq.equal) {
              const diffs = eq.diffs.map((d) => `graph 与 steps 语义冲突：${d}`);
              return sendJson(res, 200, {
                valid: false,
                errors: diffs,
                warnings: compiled.warnings,
                capabilities: computePipelineCapabilities(candidateBody),
              });
            }
          } else {
            candidateBody = {
              ...candidateBody,
              steps: compiled.steps,
              graph: compiled.graph,
              defaultMaxRounds: body.defaultMaxRounds ?? compiled.rejectBudget,
            };
          }
        }
        const normalized = normalizePipelineConfig(candidateBody);
        const check = validatePipelineDefinition(normalized, hub.store.listAgents());
        return sendJson(res, 200, {
          valid: check.valid,
          errors: check.errors,
          warnings: check.warnings,
          capabilities: check.capabilities,
        });
      }

      if (method === 'POST' && pathname === '/api/pipelines/resolve-bindings') {
        const body = await readJsonBody<{
          pipelineId?: string;
          pipeline?: PipelineConfig;
          projectId?: string;
          workspaceDir?: string;
          collabMode?: CollabMode;
          roleAssignments?: Record<string, string>;
          stepOverrides?: Record<string, StepRunOverride>;
          targetAgentOverride?: string;
        }>(req);
        const targetPipeline =
          body.pipeline ||
          (body.pipelineId ? hub.store.getPipeline(body.pipelineId) : undefined);
        if (!targetPipeline) {
          return sendJson(res, 404, { error: '未找到指定工作流模板' });
        }
        const settings = hub.store.getSettings();
        const project = body.projectId?.trim()
          ? hub.store.getProject(body.projectId.trim())
          : body.workspaceDir?.trim()
            ? hub.store.findProjectByPath(body.workspaceDir.trim())
            : undefined;
        const bindings = previewPipelineStepBindings({
          pipeline: targetPipeline,
          agents: hub.store.listAgents(),
          project,
          settings,
          roleAssignments: body.roleAssignments,
          stepOverrides: body.stepOverrides,
          targetAgentOverride: body.targetAgentOverride,
          collabMode: body.collabMode,
          caps: computePipelineCapabilities(targetPipeline),
        });
        return sendJson(res, 200, { bindings });
      }

      if (method === 'POST' && pathname === '/api/pipelines/preview-prompt') {
        const body = await readJsonBody<{
          promptTemplate?: string;
          sampleVars?: Record<string, string>;
          validStepIds?: string[];
        }>(req);
        const preview = previewPromptTemplate(
          body.promptTemplate || '',
          body.sampleVars || {},
          Array.isArray(body.validStepIds) ? body.validStepIds : []
        );
        return sendJson(res, 200, preview);
      }

      const pipelineCloneMatch = pathname.match(/^\/api\/pipelines\/([^/]+)\/clone$/);
      if (pipelineCloneMatch && method === 'POST') {
        const sourceId = decodeURIComponent(pipelineCloneMatch[1]);
        const source = hub.store.getPipeline(sourceId);
        if (!source) {
          return sendJson(res, 404, { error: `未找到要复制的工作流模板「${sourceId}」` });
        }
        const body = await readJsonBody<{
          id?: string;
          name?: string;
          description?: string;
          preserveRoleBindings?: boolean;
          projectId?: string;
        }>(req);
        const targetId =
          body.id?.trim() ||
          `custom-${source.id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 28)}-${crypto.randomBytes(3).toString('hex')}`;
        if (isBuiltinPipelineId(targetId)) {
          return sendJson(res, 400, { error: `工作流 ID「${targetId}」为内置保留标识，请换一个 ID` });
        }
        if (hub.store.getPipeline(targetId)) {
          return sendJson(res, 409, { error: `工作流 ID「${targetId}」已存在` });
        }
        const now = new Date().toISOString();
        const rawClone = structuredClone(source);
        // When cloning a built-in role-mode template for P2.0 compatibility, materialize concrete agentIds as legacy steps
        // unless caller explicitly asks to preserve role-inheriting bindings. Fail fast if any binding is missing/stale/invalid.
        if (isBuiltinPipeline(source) && body.preserveRoleBindings !== true) {
          const allAgents = hub.store.listAgents();
          const project = body.projectId?.trim() ? hub.store.getProject(body.projectId.trim()) : undefined;
          let resolvedMap: Map<string, string>;
          try {
            const bindings = resolvePipelineStepBindings({
              pipeline: source,
              agents: allAgents,
              project,
              settings: hub.store.getSettings(),
              caps: computePipelineCapabilities(source),
            });
            resolvedMap = new Map(bindings.map((b) => [b.stepId, b.agentId]));
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            const code = err instanceof ValidationError ? err.statusCode : 400;
            return sendJson(res, code, {
              error: `无法复制内置工作流「${source.name}」：${msg}`,
              errors: [msg],
              warnings: [],
            });
          }
          rawClone.steps = rawClone.steps.map((s) => ({
            ...s,
            bindingMode: undefined,
            agentId: resolvedMap.get(s.id) || '',
          }));
        } else if (isBuiltinPipeline(source) && body.preserveRoleBindings === true) {
          rawClone.steps = rawClone.steps.map((s) =>
            s.bindingMode === 'role' ? { ...s, agentId: '' } : s
          );
        }
        if (rawClone.graph) {
          const dec = decompileStepsToWorkflowGraph({
            steps: rawClone.steps,
            defaultMaxRounds: rawClone.defaultMaxRounds,
            graph: rawClone.graph,
          });
          if (dec.valid && dec.graph) {
            rawClone.graph = dec.graph;
          } else {
            delete rawClone.graph;
          }
        }
        const cloned = normalizePipelineConfig({
          ...rawClone,
          id: targetId,
          name: body.name?.trim() || `${source.name}（自定义副本）`,
          description: body.description?.trim() ?? source.description,
          isBuiltin: false,
          basedOnPipelineId: source.id,
          version: 1,
          revision: 1,
          createdAt: now,
          updatedAt: now,
        });
        const check = validatePipelineDefinition(cloned, hub.store.listAgents());
        if (!check.valid) {
          return sendJson(res, 400, {
            error: check.errors[0],
            errors: check.errors,
            warnings: check.warnings,
          });
        }
        const saved = hub.store.upsertPipeline(cloned);
        broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
        return sendJson(res, 201, { pipeline: saved });
      }

      if (method === 'POST' && pathname === '/api/pipelines') {
        const body = await readJsonBody<PipelineConfig>(req);
        const rawErrs = validateRawPipelineInput(body);
        if (rawErrs.length > 0) {
          return sendJson(res, 400, {
            error: rawErrs[0],
            errors: rawErrs,
            warnings: [],
          });
        }
        const targetId =
          body.id?.trim() || `custom-wf-${crypto.randomBytes(4).toString('hex')}`;
        if (!body.name?.trim() || (!Array.isArray(body.steps) && !body.graph)) {
          return sendJson(res, 400, { error: '工作流名称与步骤列表（或工作流图）不能为空' });
        }
        if (isBuiltinPipelineId(targetId)) {
          return sendJson(res, 400, { error: '不允许覆盖内置受保护模板 ID，请改用复制功能' });
        }
        if (hub.store.getPipeline(targetId)) {
          return sendJson(res, 409, { error: `工作流 ID「${targetId}」已存在` });
        }
        let resolvedBody: PipelineConfig = body;
        if (body.graph !== undefined) {
          const compiled = compileWorkflowGraphToSteps(body.graph, {
            defaultMaxRounds: body.defaultMaxRounds,
          });
          if (!compiled.valid) {
            return sendJson(res, 400, {
              error: compiled.errors[0],
              errors: compiled.errors,
              warnings: compiled.warnings,
            });
          }
          if (Array.isArray(body.steps)) {
            const eq = arePipelineStepsSemanticallyEqual(compiled.steps, body.steps, {
              defaultMaxRounds: body.defaultMaxRounds ?? compiled.rejectBudget,
            });
            if (!eq.equal) {
              const errs = eq.diffs.map((d) => `graph 与 steps 语义冲突：${d}`);
              return sendJson(res, 400, { error: errs[0], errors: errs, warnings: compiled.warnings });
            }
          }
          resolvedBody = {
            ...body,
            steps: Array.isArray(body.steps) ? body.steps : compiled.steps,
            graph: compiled.graph,
            defaultMaxRounds: body.defaultMaxRounds ?? compiled.rejectBudget,
          };
        }
        const now = new Date().toISOString();
        const normalized = normalizePipelineConfig({
          ...resolvedBody,
          id: targetId,
          isBuiltin: false,
          version: 1,
          revision: 1,
          createdAt: now,
          updatedAt: now,
        });
        const check = validatePipelineDefinition(normalized, hub.store.listAgents());
        if (!check.valid) {
          return sendJson(res, 400, {
            error: check.errors[0],
            errors: check.errors,
            warnings: check.warnings,
          });
        }
        const saved = hub.store.upsertPipeline(normalized);
        broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
        return sendJson(res, 201, { pipeline: saved, warnings: check.warnings });
      }

      const pipelineGraphMatch = pathname.match(/^\/api\/pipelines\/([^/]+)\/graph$/);
      if (pipelineGraphMatch && method === 'GET') {
        const pipelineId = decodeURIComponent(pipelineGraphMatch[1]);
        const existing = hub.store.getPipeline(pipelineId);
        if (!existing) return sendJson(res, 404, { error: '未找到指定工作流' });
        if (existing.graph) {
          return sendJson(res, 200, {
            pipelineId: existing.id,
            version: existing.version ?? 1,
            revision: existing.revision ?? 1,
            source: 'stored',
            graph: existing.graph,
            steps: existing.steps,
          });
        }
        const dec = decompileStepsToWorkflowGraph(existing);
        if (!dec.valid || !dec.graph) {
          return sendJson(res, 400, {
            error: dec.errors[0] || '工作流无法无损反编译为图',
            errors: dec.errors,
            warnings: dec.warnings,
          });
        }
        return sendJson(res, 200, {
          pipelineId: existing.id,
          version: existing.version ?? 1,
          revision: existing.revision ?? 1,
          source: 'decompiled',
          graph: dec.graph,
          steps: dec.steps,
        });
      }

      const pipelineMatch = pathname.match(/^\/api\/pipelines\/([^/]+)$/);
      if (pipelineMatch) {
        const pipelineId = decodeURIComponent(pipelineMatch[1]);
        if (method === 'GET') {
          const existing = hub.store.getPipeline(pipelineId);
          if (!existing) return sendJson(res, 404, { error: '未找到指定工作流' });
          return sendJson(res, 200, { pipeline: existing });
        }
        if (method === 'PUT') {
          const body = await readJsonBody<Partial<PipelineConfig> & { expectedRevision?: number }>(req);
          const existing = hub.store.getPipeline(pipelineId);
          if (!existing) return sendJson(res, 404, { error: '未找到指定工作流' });
          if (isBuiltinPipeline(existing)) {
            return sendJson(res, 400, {
              error: '内置受保护模板不允许直接修改或覆盖，请先“复制为自定义工作流”后再编辑。',
            });
          }
          const hasExplicitGraph = body.graph !== undefined;
          const hasExplicitSteps = body.steps !== undefined;
          const hasExplicitDefaultMax = body.defaultMaxRounds !== undefined;

          if (hasExplicitGraph && typeof body.expectedRevision !== 'number') {
            return sendJson(res, 400, {
              error: '通过工作流图（graph）更新时必须提供 expectedRevision 进行并发控制。',
            });
          }
          if (
            typeof body.expectedRevision === 'number' &&
            (existing.revision ?? 1) !== body.expectedRevision
          ) {
            return sendJson(res, 409, {
              error: `工作流「${existing.name}」已被其他操作更新（当前修订 r${existing.revision ?? 1}，提交基于 r${body.expectedRevision}），请刷新后重试。`,
            });
          }

          const rawErrs = validateRawPipelineInput(body);
          if (rawErrs.length > 0) {
            return sendJson(res, 400, {
              error: rawErrs[0],
              errors: rawErrs,
              warnings: [],
            });
          }

          let nextSteps = body.steps;
          let nextGraph = body.graph;
          let nextDefaultMaxRounds = body.defaultMaxRounds;

          if (hasExplicitGraph) {
            const compiled = compileWorkflowGraphToSteps(body.graph as WorkflowGraph, {
              defaultMaxRounds: body.defaultMaxRounds,
            });
            if (!compiled.valid) {
              return sendJson(res, 400, {
                error: compiled.errors[0],
                errors: compiled.errors,
                warnings: compiled.warnings,
              });
            }
            if (Array.isArray(body.steps)) {
              const eq = arePipelineStepsSemanticallyEqual(compiled.steps, body.steps, {
                defaultMaxRounds:
                  body.defaultMaxRounds ?? compiled.rejectBudget ?? existing.defaultMaxRounds,
              });
              if (!eq.equal) {
                const errs = eq.diffs.map((d) => `graph 与 steps 语义冲突：${d}`);
                return sendJson(res, 400, {
                  error: errs[0],
                  errors: errs,
                  warnings: compiled.warnings,
                });
              }
              nextSteps = body.steps;
            } else {
              nextSteps = compiled.steps;
            }
            nextGraph = compiled.graph;
            if (!hasExplicitDefaultMax && compiled.rejectBudget !== undefined) {
              nextDefaultMaxRounds = compiled.rejectBudget;
            }
          } else if (hasExplicitDefaultMax && !hasExplicitSteps) {
            // Budget-only PUT: derive & synchronize template defaultMaxRounds, loop step maxRounds, and stored graph reject edge/node
            const newBudget = body.defaultMaxRounds as number;
            if (
              typeof newBudget !== 'number' ||
              !Number.isInteger(newBudget) ||
              newBudget < 1 ||
              newBudget > 10
            ) {
              return sendJson(res, 400, {
                error: '工作流默认最大轮次必须为 1–10 的整数',
                errors: ['工作流默认最大轮次必须为 1–10 的整数'],
                warnings: [],
              });
            }
            nextDefaultMaxRounds = newBudget;
            nextSteps = existing.steps.map((s) =>
              (s.stepType === 'audit' || s.stepType === 'human_gate') && s.loopTargetStepId?.trim()
                ? { ...s, maxRounds: newBudget }
                : { ...s }
            );
            if (existing.graph) {
              const gSync = syncWorkflowGraphBudget(existing.graph, newBudget);
              if (!gSync.valid || !gSync.graph) {
                return sendJson(res, 400, {
                  error: gSync.errors[0] || '无法同步工作流图轮次预算',
                  errors: gSync.errors,
                  warnings: [],
                });
              }
              nextGraph = gSync.graph;
            }
          } else if (hasExplicitSteps && !hasExplicitDefaultMax && Array.isArray(body.steps)) {
            // Steps-only PUT without explicit defaultMaxRounds: derive defaultMaxRounds from updated loop step when unique
            const incomingLoops = body.steps.filter(
              (s) =>
                (s.stepType === 'audit' || s.stepType === 'human_gate') &&
                typeof s.loopTargetStepId === 'string' &&
                s.loopTargetStepId.trim()
            );
            const explicitLoopVals = incomingLoops
              .map((ls) => ls.maxRounds)
              .filter((v): v is number => typeof v === 'number');
            if (explicitLoopVals.length > 0) {
              if (!explicitLoopVals.every((v) => v === explicitLoopVals[0])) {
                const msg = `多条退回回路的 maxRounds 冲突（${explicitLoopVals.join(' vs ')}），当前仅支持单一总轮次预算（1–10）。`;
                return sendJson(res, 400, { error: msg, errors: [msg], warnings: [] });
              }
              nextDefaultMaxRounds = explicitLoopVals[0];
            }
          }

          // Check explicit contradiction between body.defaultMaxRounds and body.steps loop steps maxRounds
          if (hasExplicitDefaultMax && Array.isArray(body.steps) && !hasExplicitGraph) {
            const incomingLoops = body.steps.filter(
              (s) =>
                (s.stepType === 'audit' || s.stepType === 'human_gate') &&
                typeof s.loopTargetStepId === 'string' &&
                s.loopTargetStepId.trim()
            );
            for (const incomingLoop of incomingLoops) {
              if (
                typeof incomingLoop.maxRounds === 'number' &&
                incomingLoop.maxRounds !== body.defaultMaxRounds
              ) {
                const msg = `工作流默认最大轮次（${body.defaultMaxRounds}）与步骤「${incomingLoop.name || incomingLoop.id}」的 maxRounds（${incomingLoop.maxRounds}）冲突，当前仅支持单一总轮次预算（1–10）。`;
                return sendJson(res, 400, { error: msg, errors: [msg], warnings: [] });
              }
            }
          }

          const candidatePre = normalizePipelineConfig(
            {
              ...existing,
              ...body,
              ...(nextSteps !== undefined ? { steps: nextSteps } : {}),
              ...(nextGraph !== undefined ? { graph: nextGraph } : {}),
              ...(nextDefaultMaxRounds !== undefined ? { defaultMaxRounds: nextDefaultMaxRounds } : {}),
              id: pipelineId,
              isBuiltin: false,
              version: existing.version ?? 1,
              revision: existing.revision ?? 1,
              createdAt: existing.createdAt,
              updatedAt: new Date().toISOString(),
            },
            existing
          );

          // If legacy PUT sent steps (without graph) on a graph-backed pipeline:
          // - Exact semantic no-op -> preserve existing.graph byte-for-byte (node coords, custom start/end IDs, edge IDs, labels, viewport)
          // - Steps changed -> sync graph preserving matching node positions & edge IDs/labels strictly by (source, sourcePort, target, targetPort)
          if (!hasExplicitGraph && existing.graph && hasExplicitSteps) {
            const stepEq = arePipelineStepsSemanticallyEqual(existing.steps, candidatePre.steps, {
              defaultMaxRounds: existing.defaultMaxRounds,
            });
            const sameBudget = (existing.defaultMaxRounds ?? null) === (candidatePre.defaultMaxRounds ?? null);
            if (stepEq.equal && sameBudget) {
              candidatePre.graph = structuredClone(existing.graph);
            } else {
              const synced = syncWorkflowGraphFromSteps(
                candidatePre.steps,
                existing.graph,
                candidatePre.defaultMaxRounds
              );
              if (!synced.valid || !synced.graph) {
                return sendJson(res, 400, {
                  error: synced.errors[0] || '更新后的步骤无法无损同步回工作流图',
                  errors: synced.errors,
                  warnings: synced.warnings,
                });
              }
              candidatePre.graph = synced.graph;
            }
          }

          const check = validatePipelineDefinition(candidatePre, hub.store.listAgents());
          if (!check.valid) {
            return sendJson(res, 400, {
              error: check.errors[0],
              errors: check.errors,
              warnings: check.warnings,
            });
          }

          const layoutOnly = isLayoutOnlyPipelineUpdate(existing, candidatePre);
          const candidate: PipelineConfig = {
            ...candidatePre,
            version: layoutOnly ? (existing.version ?? 1) : (existing.version ?? 1) + 1,
            revision: (existing.revision ?? 1) + 1,
          };

          const updated = hub.store.upsertPipeline(candidate, { replace: true });
          broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
          return sendJson(res, 200, { pipeline: updated, warnings: check.warnings, layoutOnly });
        }
        if (method === 'DELETE') {
          const existing = hub.store.getPipeline(pipelineId);
          if (!existing) return sendJson(res, 404, { error: '未找到指定工作流' });
          if (isBuiltinPipeline(existing)) {
            return sendJson(res, 400, { error: '内置受保护模板不允许删除' });
          }
          const deleted = hub.store.deletePipeline(pipelineId);
          broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
          return sendJson(res, deleted ? 200 : 404, { ok: deleted });
        }
      }

      // Runs
      if (method === 'GET' && pathname === '/api/runs') {
        const onlyDeleted = reqUrl.searchParams.get('onlyDeleted') === '1';
        const includeDeleted = reqUrl.searchParams.get('includeDeleted') === '1';
        return sendJson(res, 200, {
          runs: hub.store.listRuns(100, { onlyDeleted, includeDeleted }).map(sanitizeRunForClient),
        });
      }

      if (method === 'POST' && pathname === '/api/runs/batch') {
        const body = await readJsonBody<{
          runIds?: string[];
          action?: 'archive' | 'unarchive' | 'delete' | 'restore' | 'permanent_delete';
          confirmed?: boolean;
        }>(req);
        const ids = Array.isArray(body.runIds) ? body.runIds.map((x) => String(x).trim()).filter(Boolean) : [];
        if (ids.length === 0 || !body.action) {
          return sendJson(res, 400, { error: '请先选择至少一个任务并指定批量操作' });
        }
        if (body.action === 'permanent_delete' && body.confirmed !== true) {
          return sendJson(res, 400, { error: '永久删除任务需要二次确认（confirmed: true）' });
        }
        const processed: string[] = [];
        const skipped: Array<{ id: string; reason: string }> = [];
        for (const id of ids) {
          try {
            if (body.action === 'archive') {
              const r = hub.store.updateRunMeta(id, { archived: true });
              if (r) processed.push(id);
              else skipped.push({ id, reason: '未找到任务' });
            } else if (body.action === 'unarchive') {
              const r = hub.store.updateRunMeta(id, { archived: false });
              if (r) processed.push(id);
              else skipped.push({ id, reason: '未找到任务' });
            } else if (body.action === 'delete') {
              const r = hub.store.softDeleteRun(id);
              if (r) processed.push(id);
              else skipped.push({ id, reason: '未找到任务' });
            } else if (body.action === 'restore') {
              const r = hub.store.restoreRun(id);
              if (r) processed.push(id);
              else skipped.push({ id, reason: '未找到任务' });
            } else if (body.action === 'permanent_delete') {
              const ok = hub.store.permanentDeleteRun(id);
              if (ok) processed.push(id);
              else skipped.push({ id, reason: '未找到任务' });
            }
          } catch (err) {
            skipped.push({ id, reason: err instanceof Error ? err.message : String(err) });
          }
        }
        broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
        return sendJson(res, 200, { ok: true, processed, skipped });
      }

      if (method === 'POST' && pathname === '/api/runs') {
        const body = await readJsonBody<{
          pipelineId?: string;
          expectedPipelineVersion?: number;
          input?: string;
          initiatorAgentId?: string;
          projectId?: string;
          attachProjectContext?: boolean;
          workspaceDir?: string;
          workspaceFiles?: string[];
          includeGitDiff?: boolean;
          testCommand?: string;
          maxRoundsOverride?: number;
          targetAgentOverride?: string;
          timeoutSec?: number;
          collabMode?: CollabMode;
          reviewScope?: ReviewScope;
          reviewTargetFiles?: string[];
          roleAssignments?: Record<string, string>;
          stepOverrides?: Record<string, StepRunOverride>;
          customTitle?: string;
          sourceRunId?: string;
          autoCreateWorkspace?: boolean;
          finalFixByAuditor?: boolean;
          maxFinalFixRoundsOverride?: number;
          finalReviewerAgentId?: string;
        }>(req);

        if (!body.pipelineId || !body.input?.trim()) {
          return sendJson(res, 400, { error: 'pipelineId and input are required' });
        }

        let resolvedWorkspace = body.workspaceDir?.trim() || undefined;
        if (!resolvedWorkspace && body.autoCreateWorkspace) {
          const autoDir = path.join(
            hub.store.dataDir,
            'workspaces',
            `task-${Date.now().toString(36)}`
          );
          fs.mkdirSync(autoDir, { recursive: true });
          resolvedWorkspace = autoDir;
        }

        const { run } = startPipelineRun(hub, {
          pipelineId: body.pipelineId,
          expectedPipelineVersion: body.expectedPipelineVersion,
          input: body.input,
          initiatorAgentId: body.initiatorAgentId || 'human',
          callerIdentity: 'rest-api',
          projectId: body.projectId,
          attachProjectContext: body.attachProjectContext,
          workspaceDir: resolvedWorkspace,
          workspaceFiles: body.workspaceFiles,
          includeGitDiff: body.includeGitDiff,
          testCommand: body.testCommand,
          maxRoundsOverride: body.maxRoundsOverride,
          targetAgentOverride: body.targetAgentOverride,
          timeoutSec: body.timeoutSec,
          collabMode: body.collabMode,
          reviewScope: body.reviewScope,
          reviewTargetFiles: body.reviewTargetFiles,
          roleAssignments: body.roleAssignments,
          stepOverrides: body.stepOverrides,
          customTitle: body.customTitle,
          sourceRunId: body.sourceRunId,
          finalFixByAuditor: body.finalFixByAuditor,
          maxFinalFixRoundsOverride: body.maxFinalFixRoundsOverride,
          finalReviewerAgentId: body.finalReviewerAgentId,
        });

        return sendJson(res, 201, { run });
      }

      const runMatch = pathname.match(/^\/api\/runs\/([^/]+)$/);
      if (runMatch && method === 'GET') {
        const runId = decodeURIComponent(runMatch[1]);
        const run = hub.store.getRun(runId);
        if (!run) return sendJson(res, 404, { error: 'Run not found' });
        return sendJson(res, 200, {
          run: sanitizeRunForClient(run),
          liveProgress: hub.getRunLiveProgress(runId) || null,
        });
      }

      if (runMatch && method === 'PATCH') {
        const runId = decodeURIComponent(runMatch[1]);
        const body = await readJsonBody<{
          title?: string;
          pinned?: boolean;
          archived?: boolean;
        }>(req);
        const updated = hub.store.updateRunMeta(runId, body);
        if (!updated) return sendJson(res, 404, { error: 'Run not found' });
        broadcastUi('run:updated', updated);
        return sendJson(res, 200, { run: updated });
      }

      if (runMatch && method === 'DELETE') {
        const runId = decodeURIComponent(runMatch[1]);
        const permanent = reqUrl.searchParams.get('permanent') === 'true';
        const confirmed = reqUrl.searchParams.get('confirmed') === 'true';
        if (permanent) {
          if (!confirmed) {
            return sendJson(res, 400, { error: '永久删除任务需要二次确认（confirmed=true）' });
          }
          try {
            const ok = hub.store.permanentDeleteRun(runId);
            if (!ok) return sendJson(res, 404, { error: 'Run not found' });
            broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
            return sendJson(res, 200, { ok: true, permanent: true });
          } catch (err) {
            return sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
          }
        }
        try {
          const deleted = hub.store.softDeleteRun(runId);
          if (!deleted) return sendJson(res, 404, { error: 'Run not found' });
          broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
          return sendJson(res, 200, { ok: true, run: deleted });
        } catch (err) {
          return sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
      }

      const runRestoreMatch = pathname.match(/^\/api\/runs\/([^/]+)\/restore$/);
      if (runRestoreMatch && method === 'POST') {
        const runId = decodeURIComponent(runRestoreMatch[1]);
        const restored = hub.store.restoreRun(runId);
        if (!restored) return sendJson(res, 404, { error: 'Run not found' });
        broadcastUi('state:snapshot', buildStateSnapshot(req.headers.host));
        return sendJson(res, 200, { ok: true, run: restored });
      }

      const runRetryMatch = pathname.match(/^\/api\/runs\/([^/]+)\/retry$/);
      if (runRetryMatch && method === 'POST') {
        const runId = decodeURIComponent(runRetryMatch[1]);
        const body = await readJsonBody<{
          mode?: 'extend_timeout' | 'continue_stage' | 'keep_changes';
          timeoutSec?: number;
          overrideAgentId?: string;
          editedInput?: string;
          workspaceDir?: string;
        }>(req);
        const { run } = retryRun(hub, runId, {
          mode: body.mode || 'keep_changes',
          timeoutSec: body.timeoutSec,
          overrideAgentId: body.overrideAgentId,
          editedInput: body.editedInput,
          workspaceDir: body.workspaceDir,
        });
        return sendJson(res, 201, { run });
      }

      const runWorkspaceMatch = pathname.match(/^\/api\/runs\/([^/]+)\/workspace$/);
      if (runWorkspaceMatch && method === 'GET') {
        const runId = decodeURIComponent(runWorkspaceMatch[1]);
        const run = hub.store.getRun(runId);
        if (!run) return sendJson(res, 404, { error: 'Run not found' });
        const dir = run.workspaceDir?.trim() ? path.resolve(run.workspaceDir.trim()) : '';
        const exists = Boolean(dir && fs.existsSync(dir));
        let files: Array<{ path: string; size: number; isDir: boolean }> = [];
        let changedFiles: string[] = run.delivery?.changedFiles || [];
        let fileChanges = run.delivery?.fileChanges || run.fileChanges || null;
        let gitDiff =
          [...(run.roundSnapshots || [])].reverse().find((s) => s.gitDiff)?.gitDiff || '';
        let previewEntry: string | undefined;

        if (exists) {
          files = listWorkspaceTree(dir, 200);
          previewEntry = detectPreviewEntry(dir);
          try {
            const ac = new AbortController();
            const liveEv = await collectRoundEvidence({
              workspaceDir: dir,
              includeGitDiff: true,
              signal: ac.signal,
            });
            if (changedFiles.length === 0 && liveEv.changedFiles.length > 0) {
              changedFiles = liveEv.changedFiles;
            }
            if (!fileChanges && liveEv.fileChanges) {
              fileChanges = liveEv.fileChanges;
            }
            if (!gitDiff && liveEv.gitDiff) gitDiff = liveEv.gitDiff;
          } catch {
            // Keep snapshot fallback
          }
        }

        return sendJson(res, 200, {
          workspaceDir: dir || null,
          exists,
          files,
          changedFiles,
          fileChanges,
          gitDiff,
          previewEntry: previewEntry || null,
          previewUrl: previewEntry
            ? `/preview/${encodeURIComponent(runId)}/${previewEntry}`
            : null,
        });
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

      // P2.1-C: Shared-file relay board REST API (unified handoff protocol)
      if (method === 'GET' && pathname === '/api/relays') {
        const agentFilter = (reqUrl.searchParams.get('agentId') || '').trim();
        const runs = hub.store.listRuns(Number.MAX_SAFE_INTEGER, { includeDeleted: false });
        const items: Array<{ runId: string; runTitle: string; runStatus: string; relayBoardPath?: string; handoff: unknown }> = [];
        for (const r of runs) {
          for (const h of r.handoffs || []) {
            if (agentFilter && h.toAgentId !== agentFilter) continue;
            if (['waiting_client', 'ready', 'working', 'returned'].includes(h.status)) {
              items.push({
                runId: r.id,
                runTitle: r.title || r.pipelineName,
                runStatus: r.status,
                relayBoardPath: r.relayBoardPath,
                handoff: stripHandoffInternalFields(h),
              });
            }
          }
        }
        return sendJson(res, 200, { items });
      }

      const relayRunMatch = pathname.match(/^\/api\/relays\/([^/]+)$/);
      if (relayRunMatch && method === 'GET') {
        const runId = decodeURIComponent(relayRunMatch[1]);
        const run = hub.store.getRun(runId);
        if (!run) return sendJson(res, 404, { error: 'Run not found' });
        const knownSecrets = hub.store.listAgents().map((a) => a.config.apiKey).filter((k): k is string => Boolean(k && k.trim()));
        return sendJson(res, 200, {
          runId: run.id,
          relayBoardPath: run.relayBoardPath,
          handoffs: (run.handoffs || []).map(stripHandoffInternalFields),
          markdown: renderRelayBoardMarkdown(run, knownSecrets),
        });
      }

      const relayOpMatch = pathname.match(/^\/api\/relays\/([^/]+)\/handoffs\/([^/]+)\/(heartbeat|claim|submit)$/);
      if (relayOpMatch && method === 'POST') {
        const runId = decodeURIComponent(relayOpMatch[1]);
        const handoffId = decodeURIComponent(relayOpMatch[2]);
        const op = relayOpMatch[3];
        const rawBody = await readJsonBody<unknown>(req);
        if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
          return sendJson(res, 400, { error: '请求体必须是 JSON 对象', code: 'invalid_json_body' });
        }
        const body = rawBody as Record<string, unknown>;
        const expectedRev = Object.hasOwn(body, 'expectedRev') ? body.expectedRev : body.rev;
        if (op === 'heartbeat') {
          const handoff = heartbeatRelayAgent(hub, runId, handoffId, { agentId: body.agentId });
          return sendJson(res, 200, { ok: true, handoff: stripHandoffInternalFields(handoff) });
        }
        if (op === 'claim') {
          const { handoff, run } = claimRelayHandoff(hub, runId, handoffId, {
            agentId: body.agentId,
            expectedRev,
          });
          return sendJson(res, 200, { ok: true, handoff: stripHandoffInternalFields(handoff), run: sanitizeRunForClient(run) });
        }
        const sub = submitRelayHandoff(hub, runId, handoffId, {
          agentId: body.agentId,
          expectedRev,
          content: body.content,
          verdict: body.verdict,
          status: body.status,
          deliverablePaths: body.deliverablePaths,
          deliverableDigest: body.deliverableDigest,
          source: 'file_relay_api',
        });
        return sendJson(res, sub.httpStatus, {
          ok: true,
          idempotent: sub.idempotent || false,
          handoff: stripHandoffInternalFields(sub.handoff),
          run: sanitizeRunForClient(sub.run),
        });
      }

      const agentRelayGuideMatch = pathname.match(/^\/api\/agents\/([^/]+)\/relay-guide$/);
      if (agentRelayGuideMatch && method === 'GET') {
        const agentId = decodeURIComponent(agentRelayGuideMatch[1]);
        const agent = hub.store.getAgent(agentId);
        if (!agent) return sendJson(res, 404, { error: 'Agent not found' });
        const hubUrl = `http://${req.headers.host || `${options.host}:${options.port}`}`;
        const latestHandoff = hub.store
          .listRuns(Number.MAX_SAFE_INTEGER, { includeDeleted: false })
          .flatMap((r) => r.handoffs || [])
          .filter((h) => h.toAgentId === agentId && ['waiting_client', 'ready', 'returned'].includes(h.status))
          .pop();
        return sendJson(
          res,
          200,
          buildRelayConnectGuide(hubUrl, agent, process.execPath, latestHandoff)
        );
      }

      const gateDecideMatch = pathname.match(/^\/api\/runs\/([^/]+)\/gates\/([^/]+)\/decide$/);
      if (gateDecideMatch && method === 'POST') {
        const runId = decodeURIComponent(gateDecideMatch[1]);
        const gateId = decodeURIComponent(gateDecideMatch[2]);
        const body = await readJsonBody<{ action?: unknown; note?: unknown; decidedBy?: unknown }>(req);
        const { result } = decideHumanGate(hub, runId, gateId, body);
        return sendJson(res, result.httpStatus, {
          ok: true,
          idempotent: result.idempotent || false,
          gateStatus: result.gateStatus,
          run: result.run,
        });
      }

      const gateRevokeMatch = pathname.match(/^\/api\/runs\/([^/]+)\/gates\/([^/]+)\/revoke$/);
      if (gateRevokeMatch && method === 'POST') {
        const runId = decodeURIComponent(gateRevokeMatch[1]);
        const gateId = decodeURIComponent(gateRevokeMatch[2]);
        const body = await readJsonBody<{ revokedBy?: unknown }>(req);
        const updated = revokeHumanGate(hub, runId, gateId, body);
        return sendJson(res, 200, { ok: true, gateStatus: 'revoked', run: updated });
      }

      const runActionMatch = pathname.match(
        /^\/api\/runs\/([^/]+)\/(pause|resume|abort|inject|takeover|chat|forward|summarize|duplicate|round-control)$/
      );
      if (runActionMatch && method === 'POST') {
        const runId = decodeURIComponent(runActionMatch[1]);
        const action = runActionMatch[2];
        if (action === 'pause') {
          return sendJson(res, 200, { ok: hub.pauseRun(runId) });
        }
        if (action === 'resume') {
          const ok = hub.resumeRun(runId);
          const resumed = hub.store.getRun(runId);
          if (ok && resumed?.humanGate?.status === 'decision_recorded' && !hub.getGateWorker(runId)) {
            void processRecordedGateDecision(hub, runId, resumed.humanGate.gateId).catch(() => {});
          }
          return sendJson(res, 200, { ok });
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
        if (action === 'chat') {
          const body = await readJsonBody<{
            content?: string;
            mode?: 'group' | 'private' | 'guidance';
            mentions?: string[];
            targetAgentId?: string;
            quoteMessageId?: string;
            waitForReply?: boolean;
          }>(req);
          const result = await postRunChatMessage(hub, runId, {
            content: body.content || '',
            mode: body.mode,
            mentions: body.mentions,
            targetAgentId: body.targetAgentId,
            quoteMessageId: body.quoteMessageId,
            waitForReply: body.waitForReply,
          });
          return sendJson(res, 200, result);
        }
        if (action === 'forward') {
          const body = await readJsonBody<{
            messageId?: string;
            toAgentId?: string;
            note?: string;
            waitForReply?: boolean;
          }>(req);
          if (!body.messageId || !body.toAgentId) {
            return sendJson(res, 400, { error: 'messageId and toAgentId are required' });
          }
          const result = await forwardRunMessage(hub, runId, {
            messageId: body.messageId,
            toAgentId: body.toAgentId,
            note: body.note,
            waitForReply: body.waitForReply,
          });
          return sendJson(res, 200, result);
        }
        if (action === 'summarize') {
          const body = await readJsonBody<{
            summarizerAgentId?: string;
            waitForReply?: boolean;
          }>(req);
          const result = await summarizeRunCollaboration(hub, runId, {
            summarizerAgentId: body.summarizerAgentId,
            waitForReply: body.waitForReply,
          });
          return sendJson(res, 200, result);
        }
        if (action === 'duplicate') {
          const { run } = duplicateRun(hub, runId);
          return sendJson(res, 201, { run });
        }
        if (action === 'round-control') {
          const body = await readJsonBody<{
            action?: 'add_round' | 'set_rounds' | 'stop_after_round' | 'skip_to_manual' | 'trigger_auditor_fix';
            maxRounds?: number;
            finalFixByAuditor?: boolean;
            finalFixMaxRounds?: number;
            note?: string;
          }>(req);
          if (!body.action) {
            return sendJson(res, 400, { error: 'action is required' });
          }
          const result = controlRunRounds(hub, runId, {
            action: body.action,
            maxRounds: body.maxRounds,
            finalFixByAuditor: body.finalFixByAuditor,
            finalFixMaxRounds: body.finalFixMaxRounds,
            note: body.note,
          });
          if (!result) return sendJson(res, 404, { error: 'Run not found' });
          return sendJson(res, 200, {
            run: result.run,
            alreadyApplied: Boolean(result.alreadyApplied),
          });
        }
        if (action === 'takeover') {
          const body = await readJsonBody<{
            action?: 'approve' | 'extra_round' | 'auditor_fix';
            note?: string;
            auditorAgentId?: string;
          }>(req);
          const resolvedAction =
            body.action === 'auditor_fix'
              ? 'auditor_fix'
              : body.action === 'extra_round'
                ? 'extra_round'
                : 'approve';
          const updated = takeoverRun(hub, runId, {
            action: resolvedAction,
            note: body.note,
            auditorAgentId: body.auditorAgentId,
          });
          if (!updated) return sendJson(res, 404, { error: 'Run not found' });
          return sendJson(res, 200, { run: updated });
        }
      }

      // Code checkpoints & safe version rollback
      const runCheckpointsMatch = pathname.match(/^\/api\/runs\/([^/]+)\/checkpoints$/);
      if (runCheckpointsMatch) {
        const runId = decodeURIComponent(runCheckpointsMatch[1]);
        const run = hub.store.getRun(runId);
        if (!run) return sendJson(res, 404, { error: 'Run not found' });
        if (method === 'GET') {
          return sendJson(res, 200, { checkpoints: run.checkpoints || [] });
        }
        if (method === 'POST') {
          if (!run.workspaceDir) {
            return sendJson(res, 400, { error: '当前任务没有关联工作目录，无法创建代码检查点' });
          }
          const body = await readJsonBody<{ label?: string; summary?: string }>(req);
          const cp = await createWorkspaceCheckpoint({
            dataDir: hub.store.dataDir,
            runId: run.id,
            workspaceDir: run.workspaceDir,
            label: body.label?.trim() || `手动检查点（${new Date().toLocaleTimeString('zh-CN')}）`,
            stage: 'manual',
            round: run.round,
            summary: body.summary?.trim() || '用户手动保存的代码检查点',
          });
          if (!cp) return sendJson(res, 400, { error: '工作目录不存在，无法创建检查点' });
          run.checkpoints = [...(run.checkpoints || []), cp];
          run.updatedAt = new Date().toISOString();
          hub.store.saveRun(run);
          broadcastUi('run:updated', run);
          return sendJson(res, 201, { checkpoint: cp, run });
        }
      }

      const cpActionMatch = pathname.match(
        /^\/api\/runs\/([^/]+)\/checkpoints\/([^/]+)\/(preview|diff|restore)$/
      );
      if (cpActionMatch) {
        const runId = decodeURIComponent(cpActionMatch[1]);
        const cpId = decodeURIComponent(cpActionMatch[2]);
        const cpAction = cpActionMatch[3];
        const run = hub.store.getRun(runId);
        if (!run) return sendJson(res, 404, { error: 'Run not found' });
        if (!run.workspaceDir) {
          return sendJson(res, 400, { error: '当前任务没有关联工作目录' });
        }
        if (cpAction === 'preview' && method === 'GET') {
          const preview = await previewCheckpointRestore({
            dataDir: hub.store.dataDir,
            runId,
            cpId,
            workspaceDir: run.workspaceDir,
            runChangedFiles: run.delivery?.changedFiles || [],
          });
          if (!preview) return sendJson(res, 404, { error: 'Checkpoint not found' });
          return sendJson(res, 200, { preview });
        }
        if (cpAction === 'diff' && method === 'GET') {
          const diff = await diffCheckpointWithCurrent({
            dataDir: hub.store.dataDir,
            runId,
            cpId,
            workspaceDir: run.workspaceDir,
          });
          if (!diff) return sendJson(res, 404, { error: 'Checkpoint not found' });
          return sendJson(res, 200, diff);
        }
        if (cpAction === 'restore' && method === 'POST') {
          const body = await readJsonBody<{
            confirmed?: boolean;
            preserveNewFiles?: boolean;
            preservePreExisting?: boolean;
          }>(req);
          if (body.confirmed !== true) {
            return sendJson(res, 400, {
              error: '版本回退必须先预览影响范围并传入 confirmed: true 确认执行',
            });
          }
          const result = await restoreWorkspaceCheckpoint({
            dataDir: hub.store.dataDir,
            runId,
            cpId,
            workspaceDir: run.workspaceDir,
            preserveNewFiles: body.preserveNewFiles,
            preservePreExisting: body.preservePreExisting,
          });
          if (result.safetyCheckpoint) {
            run.checkpoints = [...(run.checkpoints || []), result.safetyCheckpoint];
          }
          run.updatedAt = new Date().toISOString();
          hub.store.saveRun(run);
          broadcastUi('run:updated', run);
          return sendJson(res, 200, { ok: true, ...result, run });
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

      // System local folder / editor / directory browser
      if (method === 'POST' && pathname === '/api/system/open-folder') {
        const body = await readJsonBody<{ path?: string }>(req);
        const dir = body.path?.trim() ? path.resolve(body.path.trim()) : '';
        if (!dir || !fs.existsSync(dir)) {
          return sendJson(res, 400, { error: `目录不存在：${dir || '(空路径)'}` });
        }
        openLocalFolder(dir);
        return sendJson(res, 200, { ok: true, path: dir });
      }

      if (method === 'POST' && pathname === '/api/system/open-editor') {
        const body = await readJsonBody<{ path?: string }>(req);
        const dir = body.path?.trim() ? path.resolve(body.path.trim()) : '';
        if (!dir || !fs.existsSync(dir)) {
          return sendJson(res, 400, { error: `目录不存在：${dir || '(空路径)'}` });
        }
        const info = await openInLocalEditor(dir);
        return sendJson(res, 200, info);
      }

      if (method === 'POST' && pathname === '/api/system/check-path') {
        const body = await readJsonBody<{ path?: string }>(req);
        const raw = body.path?.trim() || '';
        if (!raw) {
          return sendJson(res, 200, {
            ok: false,
            resolvedPath: '',
            exists: false,
            isDir: false,
            writable: false,
            message: '未输入目录路径',
          });
        }
        const resolved = path.resolve(raw);
        const exists = fs.existsSync(resolved);
        let isDir = false;
        let writable = false;
        if (exists) {
          try {
            const st = fs.statSync(resolved);
            isDir = st.isDirectory();
            if (isDir) {
              const probe = path.join(resolved, `.comb-write-check-${process.pid}-${Date.now()}.tmp`);
              fs.writeFileSync(probe, '', 'utf8');
              fs.unlinkSync(probe);
              writable = true;
            }
          } catch {
            writable = false;
          }
        } else {
          // Check whether nearest existing ancestor directory is writable for auto-creation
          let anc = path.dirname(resolved);
          while (anc && anc !== path.dirname(anc) && !fs.existsSync(anc)) {
            anc = path.dirname(anc);
          }
          try {
            if (anc && fs.existsSync(anc)) {
              fs.accessSync(anc, fs.constants.W_OK);
              writable = true;
            }
          } catch {
            writable = false;
          }
        }
        return sendJson(res, 200, {
          ok: exists && isDir && writable,
          resolvedPath: resolved,
          exists,
          isDir,
          writable,
          message: !exists
            ? writable
              ? '目录尚不存在（启动时或新建时可自动创建）'
              : '目录不存在且上级路径不可写'
            : !isDir
              ? '目标路径不是文件夹'
              : writable
                ? '目录存在且可正常读写'
                : '目录存在但缺少写入权限',
        });
      }

      if (method === 'POST' && pathname === '/api/system/pick-folder') {
        const guard = verifyLocalInteractiveRequest(req);
        if (!guard.allowed) {
          return sendJson(res, guard.statusCode, {
            error: guard.error || '禁止触发原生目录选择窗口',
            code: guard.code || 'forbidden',
          });
        }
        const xrw = String(req.headers['x-requested-with'] || '').trim();
        const ctype = String(req.headers['content-type'] || '').toLowerCase();
        if (xrw !== 'ai-combazation-ui' || !ctype.includes('application/json')) {
          return sendJson(res, 403, {
            error: '缺少本机界面交互请求头，已拒绝触发原生目录窗口',
            code: 'invalid_interactive_header',
          });
        }
        const body = await readJsonBody<{ initialDir?: string; purpose?: string }>(req);
        const result = await nativeFolderPicker.pickFolder({
          initialDir: typeof body.initialDir === 'string' ? body.initialDir : '',
          purpose: body.purpose === 'bind' ? 'bind' : 'select',
        });
        if (result.status === 'busy') {
          return sendJson(res, 409, result);
        }
        return sendJson(res, 200, result);
      }

      if (method === 'POST' && pathname === '/api/system/pick-files') {
        const guard = verifyLocalInteractiveRequest(req);
        if (!guard.allowed) {
          return sendJson(res, guard.statusCode, {
            error: guard.error || '禁止触发原生文件选择窗口',
            code: guard.code || 'forbidden',
          });
        }
        const xrw = String(req.headers['x-requested-with'] || '').trim();
        const ctype = String(req.headers['content-type'] || '').toLowerCase();
        if (xrw !== 'ai-combazation-ui' || !ctype.includes('application/json')) {
          return sendJson(res, 403, {
            error: '缺少本机界面交互请求头，已拒绝触发原生文件窗口',
            code: 'invalid_interactive_header',
          });
        }
        const body = await readJsonBody<{ initialDir?: string; purpose?: string; multiple?: boolean }>(req);
        const result = await nativeFolderPicker.pickFiles({
          initialDir: typeof body.initialDir === 'string' ? body.initialDir : '',
          purpose: body.purpose === 'review' ? 'review' : 'context',
          multiple: body.multiple !== false,
        });
        if (result.status === 'busy') {
          return sendJson(res, 409, result);
        }
        return sendJson(res, 200, result);
      }

      if (method === 'GET' && pathname === '/api/system/browse-dirs') {
        const rawDir = reqUrl.searchParams.get('path')?.trim() || os.homedir();
        const dir = path.resolve(rawDir);
        if (!fs.existsSync(dir)) {
          return sendJson(res, 400, { error: `目录不存在：${dir}` });
        }
        const entries = fs
          .readdirSync(dir, { withFileTypes: true })
          .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
          .slice(0, 80)
          .map((e) => ({ name: e.name, path: path.join(dir, e.name) }));
        const parent = path.dirname(dir);
        return sendJson(res, 200, {
          path: dir,
          parent: parent !== dir ? parent : null,
          directories: entries,
        });
      }

      // AI Group Chat Rooms & Per-AI Memory Folders
      if (method === 'GET' && pathname === '/api/chat/rooms') {
        return sendJson(res, 200, {
          rooms: groupChat.listRooms(),
          vibePresets: CHAT_VIBE_PRESETS,
        });
      }

      if (method === 'POST' && pathname === '/api/chat/rooms') {
        const body = await readJsonBody<{
          name?: string;
          topic?: string;
          vibe?: ChatVibeId;
          customVibePrompt?: string;
          userNickname?: string;
          memberIds?: string[];
          burstLimit?: number;
        }>(req);
        const room = groupChat.createRoom(body);
        return sendJson(res, 201, { room });
      }

      const chatRoomActionMatch = pathname.match(/^\/api\/chat\/rooms\/([^/]+)\/(messages|start|stop|clear)$/);
      if (chatRoomActionMatch && method === 'POST') {
        const roomId = decodeURIComponent(chatRoomActionMatch[1]);
        const action = chatRoomActionMatch[2];
        if (action === 'messages') {
          const body = await readJsonBody<{
            content?: string;
            mentions?: string[];
            autoContinue?: boolean;
            replyCount?: number;
          }>(req);
          const result = groupChat.postUserMessage(roomId, {
            content: body.content || '',
            mentions: body.mentions,
            autoContinue: body.autoContinue,
            replyCount: body.replyCount,
          });
          return sendJson(res, 201, result);
        }
        if (action === 'start') {
          const body = await readJsonBody<{
            count?: number;
            topic?: string;
            priorityAgentIds?: string[];
          }>(req);
          const status = groupChat.startBurst(roomId, body);
          return sendJson(res, 200, { status });
        }
        if (action === 'stop') {
          const status = groupChat.stopBurst(roomId);
          return sendJson(res, 200, { status });
        }
        if (action === 'clear') {
          const room = groupChat.clearRoomMessages(roomId);
          return sendJson(res, 200, { room });
        }
      }

      const chatRoomIdMatch = pathname.match(/^\/api\/chat\/rooms\/([^/]+)$/);
      if (chatRoomIdMatch) {
        const roomId = decodeURIComponent(chatRoomIdMatch[1]);
        if (method === 'GET') {
          const room = groupChat.getRoom(roomId);
          if (!room) return sendJson(res, 404, { error: `群聊房间「${roomId}」不存在` });
          return sendJson(res, 200, { room });
        }
        if (method === 'PUT') {
          const body = await readJsonBody<{
            name?: string;
            topic?: string;
            vibe?: ChatVibeId;
            customVibePrompt?: string;
            userNickname?: string;
            memberIds?: string[];
            burstLimit?: number;
          }>(req);
          const room = groupChat.updateRoom(roomId, body);
          return sendJson(res, 200, { room });
        }
        if (method === 'DELETE') {
          groupChat.deleteRoom(roomId);
          return sendJson(res, 200, { ok: true, roomId });
        }
      }

      const chatMemMatch = pathname.match(/^\/api\/chat\/memories\/([^/]+)$/);
      if (chatMemMatch) {
        const agentId = decodeURIComponent(chatMemMatch[1]);
        if (method === 'GET') {
          const memory = groupChat.getAgentMemorySnapshot(agentId);
          return sendJson(res, 200, { memory });
        }
        if (method === 'PUT') {
          const body = await readJsonBody<{ target?: string; relPath?: string; content?: string }>(req);
          const memory = groupChat.saveAgentMemoryFile(
            agentId,
            body.relPath || body.target || 'general.txt',
            typeof body.content === 'string' ? body.content : ''
          );
          return sendJson(res, 200, { memory });
        }
        if (method === 'DELETE') {
          const target = reqUrl.searchParams.get('relPath') || reqUrl.searchParams.get('target') || 'general.txt';
          const deleteFile = reqUrl.searchParams.get('delete') === '1';
          const memory = groupChat.clearAgentMemoryFile(agentId, target, deleteFile);
          return sendJson(res, 200, { memory });
        }
      }

      // Settings
      if (method === 'PUT' && pathname === '/api/settings') {
        const body = await readJsonBody<Partial<AppSettings>>(req);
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
      const knownKeys = hub.store.listAgents().map((a) => a.config.apiKey);
      const msg = redactSecrets(err instanceof Error ? err.message : String(err), knownKeys);
      const statusCode = err instanceof ValidationError ? err.statusCode : 500;
      const errCode = err instanceof ValidationError ? err.code : undefined;
      sendJson(res, statusCode, { error: msg, ...(errCode ? { code: errCode } : {}) });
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
      nativeFolderPicker.dispose();
      groupChat.dispose();
      hub.off('run:updated', onRunUpdated);
      hub.off('run:log', onRunLog);
      hub.off('run:progress', onRunProgress);
      hub.off('message:created', onMessageCreated);
      hub.off('task:created', onTaskCreated);
      hub.off('task:updated', onTaskUpdated);
      hub.off('task:resolved', onTaskResolved);
      hub.off('agents:status', onAgentsStatus);
      hub.off('clients:detected', onClientsDetected);
      hub.off('clipboard:captured', onClipboardCaptured);
      hub.off('run:attention', onRunAttention);
      hub.off('workspace:locks', onWorkspaceLocks);
      for (const ws of uiClients) ws.close();
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
    },
  };
}
