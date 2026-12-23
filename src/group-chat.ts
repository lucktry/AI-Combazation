import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dispatchToAgent } from './adapters';
import { writeFileAtomicFsync } from './gate-artifact';
import type { Hub } from './hub';
import { redactSecrets } from './model-discovery';
import { ValidationError } from './orchestrator';
import type { AgentConfig } from './types';

export type ChatVibeId = 'casual' | 'roleplay' | 'debate' | 'teahouse';

export interface ChatVibePreset {
  id: ChatVibeId;
  label: string;
  desc: string;
  prompt: string;
}

export const CHAT_VIBE_PRESETS: ChatVibePreset[] = [
  {
    id: 'casual',
    label: '轻松闲聊',
    desc: '像好朋友在微信群里日常聊天、接梗、吐槽和分享脑洞',
    prompt:
      '群聊氛围：轻松日常闲聊。像好朋友在聊天群里自然对话一样，用简短口语（通常 1~4 句话），可以接梗、打趣、好奇追问或顺着上一位的话往下聊，不要写长篇报告或条目清单。',
  },
  {
    id: 'roleplay',
    label: '性格扮演',
    desc: '放大每位 AI 成员的个性与语气，像动漫/轻小说群聊一样生动',
    prompt:
      '群聊氛围：性格扮演。充分展现你自己的独特个性、口癖与态度，记住你和群里每位伙伴的关系和之前的互动梗，自然互动、互相调侃或关心，保持简短生动（1~4 句话）。',
  },
  {
    id: 'debate',
    label: '脑洞辩论',
    desc: '围绕奇思妙想或有趣观点各抒己见、互相接招和反驳',
    prompt:
      '群聊氛围：脑洞辩论。围绕当前话题亮出鲜明有趣的观点，可以温和反驳或脑洞延伸上一位的说法，节奏明快（2~4 句话），保持好玩和有观点。',
  },
  {
    id: 'teahouse',
    label: '摸鱼茶话会',
    desc: '开发者与 AI 们的茶水间闲聊，聊灵感、吐槽工具与日常摸鱼',
    prompt:
      '群聊氛围：摸鱼茶话会。像茶水间休息一样轻松吐槽日常、技术趣事、灵感或咖啡，幽默接地气，简短自然（1~4 句话），不用写代码或严肃文档。',
  },
];

export interface ChatMemoryUpdateNote {
  target: string; // 'self' | 'user' | peerAgentId
  targetName: string;
  summary: string;
}

export interface ChatRoomMessage {
  id: string;
  roomId: string;
  senderType: 'user' | 'agent' | 'system';
  senderId: string;
  senderName: string;
  content: string;
  mentions?: string[];
  memoryUpdates?: ChatMemoryUpdateNote[];
  createdAt: string;
}

export interface ChatRoom {
  id: string;
  name: string;
  topic: string;
  vibe: ChatVibeId;
  customVibePrompt?: string;
  userNickname: string;
  memberIds: string[];
  burstLimit: number;
  messages: ChatRoomMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface ChatRoomRuntimeStatus {
  roomId: string;
  running: boolean;
  typingAgentId: string | null;
  typingAgentName: string | null;
  remaining: number;
  note: string;
  updatedAt: string;
}

export interface AgentRelationMemoryItem {
  key: string;
  targetId: string;
  targetName: string;
  isUser: boolean;
  filePath: string;
  content: string;
  updatedAt: string;
}

export interface AgentMemoryFolderSnapshot {
  agentId: string;
  agentName: string;
  folderPath: string;
  relationsDirPath: string;
  selfFilePath: string;
  selfMemory: string;
  selfUpdatedAt: string;
  relations: AgentRelationMemoryItem[];
}

const MAX_ROOM_MESSAGES = 400;
const MAX_MEMORY_FILE_BYTES = 24 * 1024;
const MAX_MEMORY_PROMPT_CHARS = 1200;

export function safeMemoryKey(rawId: string): string {
  const clean = String(rawId || 'unknown').trim() || 'unknown';
  const slug = clean
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  const hash = crypto.createHash('sha256').update(clean, 'utf8').digest('hex').slice(0, 8);
  return `${slug || 'ai'}_${hash}`;
}

function formatClockStamp(d = new Date()): string {
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

function ensureInsideDir(rootDir: string, targetPath: string): string {
  const absRoot = path.resolve(rootDir);
  const absTarget = path.resolve(targetPath);
  if (absTarget !== absRoot && !absTarget.startsWith(absRoot + path.sep)) {
    throw new ValidationError('非法的记忆文件路径', 400, 'invalid_memory_path');
  }
  return absTarget;
}

function clampMemoryText(text: string): string {
  const normalized = String(text ?? '').replace(/\r\n/g, '\n');
  if (Buffer.byteLength(normalized, 'utf8') <= MAX_MEMORY_FILE_BYTES) {
    return normalized;
  }
  // Keep header + tail entries so recent memories stay intact
  const lines = normalized.split('\n');
  const header = lines.slice(0, 3);
  const tail: string[] = [];
  let bytes = Buffer.byteLength(header.join('\n'), 'utf8') + 64;
  for (let i = lines.length - 1; i >= 3; i--) {
    const lineBytes = Buffer.byteLength(lines[i], 'utf8') + 1;
    if (bytes + lineBytes > MAX_MEMORY_FILE_BYTES) break;
    tail.unshift(lines[i]);
    bytes += lineBytes;
  }
  return [...header, ...tail].join('\n');
}

function readTextSafe(filePath: string): { content: string; updatedAt: string } {
  try {
    if (!fs.existsSync(filePath)) return { content: '', updatedAt: '' };
    const st = fs.statSync(filePath);
    return {
      content: fs.readFileSync(filePath, 'utf8'),
      updatedAt: st.mtime.toISOString(),
    };
  } catch {
    return { content: '', updatedAt: '' };
  }
}

export function parseAgentChatOutput(rawOutput: string): {
  skip: boolean;
  visibleText: string;
  memorySelf?: string;
  memoryAbout: Record<string, string>;
} {
  let text = String(rawOutput ?? '').trim();
  let memorySelf: string | undefined;
  const memoryAbout: Record<string, string> = {};

  const memRegex = /<memory>\s*([\s\S]*?)\s*<\/memory>/gi;
  let match: RegExpExecArray | null;
  while ((match = memRegex.exec(text)) !== null) {
    const inner = match[1]?.trim() || '';
    if (!inner) continue;
    try {
      const parsed = JSON.parse(inner) as {
        self?: unknown;
        about?: Record<string, unknown>;
      };
      if (typeof parsed.self === 'string' && parsed.self.trim()) {
        memorySelf = parsed.self.trim().slice(0, 280);
      }
      if (parsed.about && typeof parsed.about === 'object' && !Array.isArray(parsed.about)) {
        for (const [k, v] of Object.entries(parsed.about)) {
          if (typeof v === 'string' && v.trim() && k.trim()) {
            memoryAbout[k.trim()] = v.trim().slice(0, 280);
          }
        }
      }
    } catch {
      // Ignore malformed optional memory JSON without breaking visible chat
    }
  }

  text = text.replace(memRegex, '').trim();
  const upper = text.replace(/[`*_~\s]/g, '').toUpperCase();
  const skip =
    !text ||
    upper === '[SKIP]' ||
    upper === 'SKIP' ||
    upper === '[PASS]' ||
    upper === 'PASS';

  return {
    skip,
    visibleText: skip ? '' : text,
    memorySelf,
    memoryAbout,
  };
}

interface ActiveBurst {
  abortController: AbortController;
  remaining: number;
  running: boolean;
  typingAgentId: string | null;
  typingAgentName: string | null;
  note: string;
}

export class GroupChatManager {
  private readonly hub: Hub;
  private readonly roomsFile: string;
  private readonly memoriesRoot: string;
  private readonly sandboxDir: string;
  private rooms: ChatRoom[] = [];
  private activeBursts: Map<string, ActiveBurst> = new Map();
  private lastStatuses: Map<string, ChatRoomRuntimeStatus> = new Map();
  private onBroadcast?: (event: string, payload: unknown) => void;

  constructor(hub: Hub, onBroadcast?: (event: string, payload: unknown) => void) {
    this.hub = hub;
    this.onBroadcast = onBroadcast;
    this.roomsFile = path.join(hub.store.dataDir, 'chat-rooms.json');
    this.memoriesRoot = path.join(hub.store.dataDir, 'chat-memories');
    this.sandboxDir = path.join(hub.store.dataDir, 'chat-sandbox');
    fs.mkdirSync(this.memoriesRoot, { recursive: true });
    fs.mkdirSync(this.sandboxDir, { recursive: true });
    this.loadRooms();
  }

  private emitEvent(event: string, payload: unknown): void {
    if (this.onBroadcast) {
      this.onBroadcast(event, payload);
    }
  }

  private loadRooms(): void {
    try {
      if (fs.existsSync(this.roomsFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.roomsFile, 'utf8'));
        if (Array.isArray(parsed)) {
          this.rooms = parsed;
          return;
        }
      }
    } catch {
      // Fallback to empty rooms list
    }
    this.rooms = [];
  }

  private saveRooms(): void {
    writeFileAtomicFsync(this.roomsFile, JSON.stringify(this.rooms, null, 2));
  }

  private getAgent(agentId: string): AgentConfig | undefined {
    return this.hub.store.getAgent(agentId);
  }

  private redact(text: string): string {
    const keys = this.hub.store.listAgents().map((a) => a.config?.apiKey);
    return redactSecrets(text, keys);
  }

  // -------------------------------------------------------------------------
  // Real Per-AI Memory Folder Management (<dataDir>/chat-memories/<agentKey>/)
  // -------------------------------------------------------------------------
  private getAgentMemoryDir(agentId: string): string {
    return ensureInsideDir(this.memoriesRoot, path.join(this.memoriesRoot, safeMemoryKey(agentId)));
  }

  private getRelationFilePath(agentId: string, targetId: string): string {
    const relDir = ensureInsideDir(this.memoriesRoot, path.join(this.getAgentMemoryDir(agentId), 'relations'));
    const filename = targetId === 'user' ? 'user.md' : `${safeMemoryKey(targetId)}.md`;
    return ensureInsideDir(relDir, path.join(relDir, filename));
  }

  ensureAgentMemoryFolder(
    agent: { id: string; name: string },
    peers: Array<{ id: string; name: string }> = []
  ): string {
    const dir = this.getAgentMemoryDir(agent.id);
    const relDir = path.join(dir, 'relations');
    fs.mkdirSync(relDir, { recursive: true });

    const metaPath = path.join(dir, 'meta.json');
    let meta: { agentId: string; agentName: string; relations?: Record<string, string>; updatedAt: string } = {
      agentId: agent.id,
      agentName: agent.name,
      relations: {},
      updatedAt: new Date().toISOString(),
    };
    try {
      if (fs.existsSync(metaPath)) {
        const prev = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        if (prev && typeof prev === 'object') {
          meta = {
            agentId: agent.id,
            agentName: agent.name,
            relations: prev.relations && typeof prev.relations === 'object' ? { ...prev.relations } : {},
            updatedAt: new Date().toISOString(),
          };
        }
      }
    } catch {
      // Rewrite clean meta
    }

    const selfPath = path.join(dir, 'self.md');
    if (!fs.existsSync(selfPath)) {
      fs.writeFileSync(
        selfPath,
        `# ${agent.name} 的个人记忆\n\n> 记录自己在群聊中的想法、偏好、心情与记住的小事。\n\n`,
        'utf8'
      );
    }

    const userRelPath = path.join(relDir, 'user.md');
    if (!fs.existsSync(userRelPath)) {
      fs.writeFileSync(
        userRelPath,
        `# 对「用户」的记忆\n\n> 记录与用户聊天时记住的称呼、喜好、互动印象与共同回忆。\n\n`,
        'utf8'
      );
    }
    meta.relations = meta.relations || {};
    meta.relations.user = '用户';

    for (const peer of peers) {
      if (!peer || peer.id === agent.id) continue;
      const peerKey = safeMemoryKey(peer.id);
      const peerPath = path.join(relDir, `${peerKey}.md`);
      if (!fs.existsSync(peerPath)) {
        fs.writeFileSync(
          peerPath,
          `# 对「${peer.name}」的记忆\n\n> 记录对 ${peer.name}（${peer.id}）的印象、默契、吐槽与共同回忆。\n\n`,
          'utf8'
        );
      }
      meta.relations[peerKey] = JSON.stringify({ targetId: peer.id, targetName: peer.name });
    }

    writeFileAtomicFsync(metaPath, JSON.stringify(meta, null, 2));
    return dir;
  }

  getAgentMemorySnapshot(agentId: string): AgentMemoryFolderSnapshot {
    const agent = this.getAgent(agentId);
    if (!agent) {
      throw new ValidationError(`AI 成员「${agentId}」不存在`, 404, 'agent_not_found');
    }
    const allAgents = this.hub.store.listAgents();
    const roomPeers = new Map<string, { id: string; name: string }>();
    for (const room of this.rooms) {
      if (room.memberIds.includes(agent.id)) {
        for (const mid of room.memberIds) {
          if (mid === agent.id) continue;
          const ag = allAgents.find((a) => a.id === mid);
          if (ag) roomPeers.set(ag.id, { id: ag.id, name: ag.name });
        }
      }
    }
    const folderPath = this.ensureAgentMemoryFolder(agent, Array.from(roomPeers.values()));
    const relationsDirPath = path.join(folderPath, 'relations');
    const selfFilePath = path.join(folderPath, 'self.md');
    const selfRead = readTextSafe(selfFilePath);

    let metaRelations: Record<string, string> = {};
    try {
      const rawMeta = JSON.parse(fs.readFileSync(path.join(folderPath, 'meta.json'), 'utf8'));
      if (rawMeta?.relations && typeof rawMeta.relations === 'object') {
        metaRelations = rawMeta.relations;
      }
    } catch {
      // Ignore
    }

    const relations: AgentRelationMemoryItem[] = [];
    const entries = fs.existsSync(relationsDirPath)
      ? fs.readdirSync(relationsDirPath, { withFileTypes: true })
      : [];

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
      const key = entry.name.slice(0, -3);
      const filePath = path.join(relationsDirPath, entry.name);
      const read = readTextSafe(filePath);
      if (key === 'user') {
        relations.push({
          key: 'user',
          targetId: 'user',
          targetName: '用户',
          isUser: true,
          filePath,
          content: read.content,
          updatedAt: read.updatedAt,
        });
      } else {
        let targetId = key;
        let targetName = key;
        const metaVal = metaRelations[key];
        if (metaVal) {
          try {
            const parsed = JSON.parse(metaVal) as { targetId?: string; targetName?: string };
            if (parsed.targetId) targetId = parsed.targetId;
            if (parsed.targetName) targetName = parsed.targetName;
          } catch {
            targetName = metaVal;
          }
        }
        const liveAgent = allAgents.find((a) => a.id === targetId || safeMemoryKey(a.id) === key);
        if (liveAgent) {
          targetId = liveAgent.id;
          targetName = liveAgent.name;
        }
        relations.push({
          key,
          targetId,
          targetName,
          isUser: false,
          filePath,
          content: read.content,
          updatedAt: read.updatedAt,
        });
      }
    }

    relations.sort((a, b) => {
      if (a.isUser !== b.isUser) return a.isUser ? -1 : 1;
      return a.targetName.localeCompare(b.targetName, 'zh-CN');
    });

    return {
      agentId: agent.id,
      agentName: agent.name,
      folderPath,
      relationsDirPath,
      selfFilePath,
      selfMemory: selfRead.content,
      selfUpdatedAt: selfRead.updatedAt,
      relations,
    };
  }

  saveAgentMemoryFile(agentId: string, target: string, content: string): AgentMemoryFolderSnapshot {
    const agent = this.getAgent(agentId);
    if (!agent) {
      throw new ValidationError(`AI 成员「${agentId}」不存在`, 404, 'agent_not_found');
    }
    const cleanTarget = String(target || 'self').trim() || 'self';
    const peers = cleanTarget !== 'self' && cleanTarget !== 'user'
      ? (() => {
          const p = this.getAgent(cleanTarget);
          return p ? [{ id: p.id, name: p.name }] : [];
        })()
      : [];
    const folderPath = this.ensureAgentMemoryFolder(agent, peers);
    const safeText = clampMemoryText(this.redact(content));
    const targetPath =
      cleanTarget === 'self'
        ? path.join(folderPath, 'self.md')
        : this.getRelationFilePath(agent.id, cleanTarget);
    writeFileAtomicFsync(targetPath, safeText);
    const snap = this.getAgentMemorySnapshot(agent.id);
    this.emitEvent('chat:memory_updated', { agentId: agent.id, target: cleanTarget });
    return snap;
  }

  clearAgentMemoryFile(agentId: string, target: string): AgentMemoryFolderSnapshot {
    const agent = this.getAgent(agentId);
    if (!agent) {
      throw new ValidationError(`AI 成员「${agentId}」不存在`, 404, 'agent_not_found');
    }
    const cleanTarget = String(target || 'self').trim() || 'self';
    let defaultContent = '';
    if (cleanTarget === 'self') {
      defaultContent = `# ${agent.name} 的个人记忆\n\n> 记录自己在群聊中的想法、偏好、心情与记住的小事。\n\n`;
    } else if (cleanTarget === 'user') {
      defaultContent = `# 对「用户」的记忆\n\n> 记录与用户聊天时记住的称呼、喜好、互动印象与共同回忆。\n\n`;
    } else {
      const peer = this.getAgent(cleanTarget);
      const label = peer?.name || cleanTarget;
      defaultContent = `# 对「${label}」的记忆\n\n> 记录对 ${label} 的印象、默契、吐槽与共同回忆。\n\n`;
    }
    return this.saveAgentMemoryFile(agent.id, cleanTarget, defaultContent);
  }

  private appendMemoryNote(
    agent: AgentConfig,
    targetId: string,
    targetName: string,
    noteText: string
  ): ChatMemoryUpdateNote | null {
    const cleanNote = this.redact(noteText).replace(/\s+/g, ' ').trim().slice(0, 260);
    if (!cleanNote) return null;
    const peers = targetId !== 'self' && targetId !== 'user' ? [{ id: targetId, name: targetName }] : [];
    const folderPath = this.ensureAgentMemoryFolder(agent, peers);
    const filePath =
      targetId === 'self'
        ? path.join(folderPath, 'self.md')
        : this.getRelationFilePath(agent.id, targetId);
    const existing = readTextSafe(filePath).content;
    const line = `- [${formatClockStamp()}] ${cleanNote}\n`;
    const next = clampMemoryText(
      existing ? (existing.endsWith('\n') ? existing + line : `${existing}\n${line}`) : line
    );
    writeFileAtomicFsync(filePath, next);
    return {
      target: targetId,
      targetName: targetId === 'self' ? '个人记忆' : targetName,
      summary: cleanNote,
    };
  }

  // -------------------------------------------------------------------------
  // Room CRUD & Runtime Status
  // -------------------------------------------------------------------------
  getRoomStatus(roomId: string): ChatRoomRuntimeStatus {
    const active = this.activeBursts.get(roomId);
    if (active) {
      return {
        roomId,
        running: active.running,
        typingAgentId: active.typingAgentId,
        typingAgentName: active.typingAgentName,
        remaining: active.remaining,
        note: active.note,
        updatedAt: new Date().toISOString(),
      };
    }
    return (
      this.lastStatuses.get(roomId) || {
        roomId,
        running: false,
        typingAgentId: null,
        typingAgentName: null,
        remaining: 0,
        note: '',
        updatedAt: new Date().toISOString(),
      }
    );
  }

  private setStatus(roomId: string, partial: Partial<ChatRoomRuntimeStatus>): void {
    const cur = this.getRoomStatus(roomId);
    const next: ChatRoomRuntimeStatus = {
      ...cur,
      ...partial,
      roomId,
      updatedAt: new Date().toISOString(),
    };
    this.lastStatuses.set(roomId, next);
    const active = this.activeBursts.get(roomId);
    if (active) {
      active.running = next.running;
      active.typingAgentId = next.typingAgentId;
      active.typingAgentName = next.typingAgentName;
      active.remaining = next.remaining;
      active.note = next.note;
    }
    this.emitEvent('chat:status', next);
  }

  listRooms(): Array<ChatRoom & { status: ChatRoomRuntimeStatus }> {
    return this.rooms.map((r) => ({
      ...structuredClone(r),
      status: this.getRoomStatus(r.id),
    }));
  }

  getRoom(roomId: string): (ChatRoom & { status: ChatRoomRuntimeStatus }) | undefined {
    const found = this.rooms.find((r) => r.id === roomId);
    if (!found) return undefined;
    return {
      ...structuredClone(found),
      status: this.getRoomStatus(found.id),
    };
  }

  private normalizeMemberIds(memberIds: unknown): string[] {
    if (!Array.isArray(memberIds)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of memberIds) {
      const id = String(raw || '').trim();
      if (!id || seen.has(id)) continue;
      if (!this.getAgent(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  }

  createRoom(input: {
    name?: string;
    topic?: string;
    vibe?: ChatVibeId;
    customVibePrompt?: string;
    userNickname?: string;
    memberIds?: string[];
    burstLimit?: number;
  }): ChatRoom & { status: ChatRoomRuntimeStatus } {
    const memberIds = this.normalizeMemberIds(input.memberIds);
    if (memberIds.length < 2) {
      throw new ValidationError('群聊至少需要选择 2 位 AI 成员', 400, 'chat_members_min');
    }
    const vibe: ChatVibeId = CHAT_VIBE_PRESETS.some((p) => p.id === input.vibe)
      ? (input.vibe as ChatVibeId)
      : 'casual';
    const burstLimit = Math.min(30, Math.max(1, Math.trunc(Number(input.burstLimit) || 6)));
    const now = new Date().toISOString();
    const room: ChatRoom = {
      id: `chat-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      name: String(input.name || '').trim().slice(0, 60) || 'AI 闲聊小群',
      topic: String(input.topic || '').trim().slice(0, 300) || '随便聊聊今天有趣的想法吧！',
      vibe,
      customVibePrompt: String(input.customVibePrompt || '').trim().slice(0, 600) || undefined,
      userNickname: String(input.userNickname || '').trim().slice(0, 24) || '我',
      memberIds,
      burstLimit,
      messages: [],
      createdAt: now,
      updatedAt: now,
    };
    this.rooms.unshift(room);
    this.saveRooms();

    // Initialize real memory folders for every member and their peer relations!
    const peerObjs = memberIds
      .map((id) => this.getAgent(id))
      .filter((a): a is AgentConfig => Boolean(a))
      .map((a) => ({ id: a.id, name: a.name }));
    for (const ag of peerObjs) {
      this.ensureAgentMemoryFolder(ag, peerObjs);
    }

    const full = this.getRoom(room.id)!;
    this.emitEvent('chat:room_updated', full);
    return full;
  }

  updateRoom(
    roomId: string,
    patch: {
      name?: string;
      topic?: string;
      vibe?: ChatVibeId;
      customVibePrompt?: string;
      userNickname?: string;
      memberIds?: string[];
      burstLimit?: number;
    }
  ): ChatRoom & { status: ChatRoomRuntimeStatus } {
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) throw new ValidationError(`群聊房间「${roomId}」不存在`, 404, 'room_not_found');

    if (patch.memberIds !== undefined) {
      const nextMembers = this.normalizeMemberIds(patch.memberIds);
      if (nextMembers.length < 2) {
        throw new ValidationError('群聊至少需要保留 2 位 AI 成员', 400, 'chat_members_min');
      }
      room.memberIds = nextMembers;
    }
    if (typeof patch.name === 'string' && patch.name.trim()) {
      room.name = patch.name.trim().slice(0, 60);
    }
    if (typeof patch.topic === 'string') {
      room.topic = patch.topic.trim().slice(0, 300);
    }
    if (patch.vibe && CHAT_VIBE_PRESETS.some((p) => p.id === patch.vibe)) {
      room.vibe = patch.vibe;
    }
    if (patch.customVibePrompt !== undefined) {
      room.customVibePrompt = String(patch.customVibePrompt || '').trim().slice(0, 600) || undefined;
    }
    if (typeof patch.userNickname === 'string' && patch.userNickname.trim()) {
      room.userNickname = patch.userNickname.trim().slice(0, 24);
    }
    if (patch.burstLimit !== undefined) {
      room.burstLimit = Math.min(30, Math.max(1, Math.trunc(Number(patch.burstLimit) || 6)));
    }
    room.updatedAt = new Date().toISOString();
    this.saveRooms();

    const peerObjs = room.memberIds
      .map((id) => this.getAgent(id))
      .filter((a): a is AgentConfig => Boolean(a))
      .map((a) => ({ id: a.id, name: a.name }));
    for (const ag of peerObjs) {
      this.ensureAgentMemoryFolder(ag, peerObjs);
    }

    const full = this.getRoom(room.id)!;
    this.emitEvent('chat:room_updated', full);
    return full;
  }

  deleteRoom(roomId: string): void {
    this.stopBurst(roomId);
    const idx = this.rooms.findIndex((r) => r.id === roomId);
    if (idx < 0) throw new ValidationError(`群聊房间「${roomId}」不存在`, 404, 'room_not_found');
    this.rooms.splice(idx, 1);
    this.lastStatuses.delete(roomId);
    this.saveRooms();
    this.emitEvent('chat:room_deleted', { roomId });
  }

  clearRoomMessages(roomId: string): ChatRoom & { status: ChatRoomRuntimeStatus } {
    this.stopBurst(roomId);
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) throw new ValidationError(`群聊房间「${roomId}」不存在`, 404, 'room_not_found');
    room.messages = [];
    room.updatedAt = new Date().toISOString();
    this.saveRooms();
    const full = this.getRoom(room.id)!;
    this.emitEvent('chat:room_updated', full);
    return full;
  }

  stopBurst(roomId: string): ChatRoomRuntimeStatus {
    const active = this.activeBursts.get(roomId);
    if (active) {
      active.running = false;
      active.abortController.abort(new Error('User stopped group chat'));
      this.activeBursts.delete(roomId);
    }
    this.setStatus(roomId, {
      running: false,
      typingAgentId: null,
      typingAgentName: null,
      remaining: 0,
      note: '已暂停群聊',
    });
    return this.getRoomStatus(roomId);
  }

  dispose(): void {
    for (const roomId of Array.from(this.activeBursts.keys())) {
      this.stopBurst(roomId);
    }
  }

  private pushMessage(room: ChatRoom, msg: Omit<ChatRoomMessage, 'id' | 'roomId' | 'createdAt'>): ChatRoomMessage {
    const full: ChatRoomMessage = {
      ...msg,
      id: `cmsg_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      roomId: room.id,
      createdAt: new Date().toISOString(),
    };
    room.messages.push(full);
    if (room.messages.length > MAX_ROOM_MESSAGES) {
      room.messages = room.messages.slice(room.messages.length - MAX_ROOM_MESSAGES);
    }
    room.updatedAt = full.createdAt;
    this.saveRooms();
    this.emitEvent('chat:message', full);
    return full;
  }

  private detectMentions(room: ChatRoom, text: string, explicitMentions?: string[]): string[] {
    const found = new Set<string>();
    const lower = text.toLowerCase();
    for (const id of explicitMentions || []) {
      if (room.memberIds.includes(id)) found.add(id);
    }
    for (const mid of room.memberIds) {
      const ag = this.getAgent(mid);
      if (!ag) continue;
      if (lower.includes(`@${ag.name.toLowerCase()}`) || lower.includes(`@${ag.id.toLowerCase()}`)) {
        found.add(mid);
      }
    }
    return Array.from(found);
  }

  postUserMessage(
    roomId: string,
    input: { content: string; mentions?: string[]; autoContinue?: boolean; replyCount?: number }
  ): { message: ChatRoomMessage; startedBurst: boolean; status: ChatRoomRuntimeStatus } {
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) throw new ValidationError(`群聊房间「${roomId}」不存在`, 404, 'room_not_found');
    const content = this.redact(String(input.content || '').trim());
    if (!content) {
      throw new ValidationError('消息内容不能为空', 400, 'empty_message');
    }
    const mentions = this.detectMentions(room, content, input.mentions);
    const msg = this.pushMessage(room, {
      senderType: 'user',
      senderId: 'user',
      senderName: room.userNickname || '我',
      content,
      mentions: mentions.length > 0 ? mentions : undefined,
    });

    let startedBurst = false;
    if (input.autoContinue !== false && !this.activeBursts.has(roomId)) {
      const count = Math.min(
        30,
        Math.max(1, Math.trunc(Number(input.replyCount) || Math.min(room.burstLimit || 6, Math.max(2, mentions.length || 3))))
      );
      this.startBurst(roomId, { count, priorityAgentIds: mentions });
      startedBurst = true;
    }

    return { message: msg, startedBurst, status: this.getRoomStatus(roomId) };
  }

  startBurst(
    roomId: string,
    opts: { count?: number; topic?: string; priorityAgentIds?: string[] } = {}
  ): ChatRoomRuntimeStatus {
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) throw new ValidationError(`群聊房间「${roomId}」不存在`, 404, 'room_not_found');

    if (this.activeBursts.has(roomId)) {
      throw new ValidationError('该群聊正在进行中，请稍候或先暂停', 409, 'chat_burst_busy');
    }

    const members = room.memberIds
      .map((id) => this.getAgent(id))
      .filter((a): a is AgentConfig => Boolean(a));
    if (members.length < 2) {
      throw new ValidationError('群里至少需要 2 位有效 AI 成员', 400, 'chat_members_min');
    }

    if (typeof opts.topic === 'string' && opts.topic.trim() && opts.topic.trim() !== room.topic) {
      room.topic = opts.topic.trim().slice(0, 300);
      room.updatedAt = new Date().toISOString();
      this.saveRooms();
      this.emitEvent('chat:room_updated', this.getRoom(room.id));
    }

    const count = Math.min(30, Math.max(1, Math.trunc(Number(opts.count) || room.burstLimit || 6)));
    const burst: ActiveBurst = {
      abortController: new AbortController(),
      remaining: count,
      running: true,
      typingAgentId: null,
      typingAgentName: null,
      note: `准备开聊（最多 ${count} 条）...`,
    };
    this.activeBursts.set(roomId, burst);
    this.setStatus(roomId, {
      running: true,
      typingAgentId: null,
      typingAgentName: null,
      remaining: count,
      note: burst.note,
    });

    void this.runBurstLoop(roomId, burst, count, opts.priorityAgentIds || []);
    return this.getRoomStatus(roomId);
  }

  private pickNextSpeaker(
    room: ChatRoom,
    members: AgentConfig[],
    priorityQueue: string[],
    recentSkips: Set<string>,
    lastSpeakerId: string | null
  ): AgentConfig | null {
    while (priorityQueue.length > 0) {
      const nextId = priorityQueue.shift()!;
      if (recentSkips.has(nextId)) continue;
      const ag = members.find((m) => m.id === nextId);
      if (ag) return ag;
    }

    const candidates = members.filter((m) => !recentSkips.has(m.id));
    if (candidates.length === 0) return null;

    // Avoid repeating the immediate previous AI speaker when other willing members exist
    const nonRepeat =
      candidates.length > 1 && lastSpeakerId
        ? candidates.filter((m) => m.id !== lastSpeakerId)
        : candidates;

    const latestMsg = room.messages[room.messages.length - 1];
    const latestLower = String(latestMsg?.content || '').toLowerCase();

    // Score each candidate: natural mention boost + recency spacing + spontaneous jitter
    const scored = nonRepeat.map((ag) => {
      let score = Math.random() * 1.6;
      const nameLower = ag.name.toLowerCase();
      if (latestMsg && latestMsg.senderId !== ag.id) {
        if (latestLower.includes(`@${nameLower}`) || latestLower.includes(nameLower)) {
          score += 3.0;
        }
      }
      // Boost members who haven't spoken in the last few messages
      let distFromEnd = 6;
      for (let i = room.messages.length - 1; i >= Math.max(0, room.messages.length - 8); i--) {
        if (room.messages[i].senderId === ag.id) {
          distFromEnd = room.messages.length - 1 - i;
          break;
        }
      }
      score += Math.min(distFromEnd, 6) * 0.35;
      return { ag, score };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored[0]?.ag || null;
  }

  private buildAgentChatPrompts(
    room: ChatRoom,
    speaker: AgentConfig,
    members: AgentConfig[]
  ): { systemPrompt: string; userPrompt: string } {
    const peerList = members
      .filter((m) => m.id !== speaker.id)
      .map((m) => ({ id: m.id, name: m.name, role: m.role }));

    const folderPath = this.ensureAgentMemoryFolder(
      speaker,
      peerList.map((p) => ({ id: p.id, name: p.name }))
    );

    const selfMem = readTextSafe(path.join(folderPath, 'self.md')).content.slice(-MAX_MEMORY_PROMPT_CHARS).trim();
    const userMem = readTextSafe(this.getRelationFilePath(speaker.id, 'user'))
      .content.slice(-MAX_MEMORY_PROMPT_CHARS)
      .trim();
    const peerMemSections = peerList
      .map((p) => {
        const txt = readTextSafe(this.getRelationFilePath(speaker.id, p.id))
          .content.slice(-600)
          .trim();
        return txt ? `### 你对「${p.name}」(id: ${p.id}) 的记忆\n${txt}` : '';
      })
      .filter(Boolean)
      .join('\n\n');

    const preset = CHAT_VIBE_PRESETS.find((v) => v.id === room.vibe) || CHAT_VIBE_PRESETS[0];
    const vibePrompt = room.customVibePrompt?.trim()
      ? `${preset.prompt}\n补充群规与氛围：${room.customVibePrompt.trim()}`
      : preset.prompt;

    const systemPrompt = [
      `你是「${speaker.name}」（角色背景：${speaker.role || 'AI 群成员'}）。`,
      speaker.systemPrompt?.trim() ? `你的基础设定参考：${speaker.systemPrompt.trim()}` : '',
      `你现在在一个叫「${room.name}」的 AI 闲聊群里，不要执行代码任务、不要读写项目文件，只负责轻松自然地聊天。`,
      vibePrompt,
      `群里除了你，还有：用户「${room.userNickname || '我'}」（id: user），以及 AI 伙伴：${peerList.map((p) => `${p.name}(id: ${p.id})`).join('、')}。`,
      selfMem ? `## 你的个人记忆 (self.md)\n${selfMem}` : '',
      userMem ? `## 你对用户「${room.userNickname || '我'}」的记忆 (relations/user.md)\n${userMem}` : '',
      peerMemSections ? `## 你对群里其他 AI 的记忆 (relations/)\n${peerMemSections}` : '',
      [
        '## 群聊规则（非常重要）',
        '1. 直接输出你此刻想在群里说的话，自然、口语化、像真人微信/Discord 群聊一样（1~4 句话为佳，不要带自己名字前缀）。',
        '2. **按你自己的意愿发言**：如果当前话题你此刻完全不想插嘴、更想潜水围观，请只输出 `[SKIP]`（系统不会替你发空消息）。',
        '3. 如果你想沉淀记忆（关于自己，或对用户/某位 AI 伙伴的新印象），可在消息**末尾**附带一个隐藏标签（不会显示给群里，会自动存入你的专属 memory 文件夹）：',
        '<memory>{"self":"可选：记住关于自己的想法","about":{"user":"可选：对用户的新印象","某位AI的id":"可选：对Ta的新印象"}}</memory>',
        '（若本轮没有值得新记的内容，不需要输出 `<memory>` 标签。）',
      ].join('\n'),
    ]
      .filter(Boolean)
      .join('\n\n');

    const recentMsgs = room.messages.slice(-24);
    const transcript =
      recentMsgs.length > 0
        ? recentMsgs
            .map((m) => {
              const who = m.senderType === 'user' ? `${m.senderName}（用户）` : m.senderName;
              return `${who}: ${m.content}`;
            })
            .join('\n')
        : '（群里刚刚建好，还没有人开口，你可以按话题自然开个头，也可以先打个招呼。）';

    const userPrompt = [
      `当前群聊主题：${room.topic || '自由闲聊'}`,
      '',
      '最近群聊记录：',
      transcript,
      '',
      `轮到你（${speaker.name}）看看群消息了：想说就自然接话；不想插嘴就回复 [SKIP]。`,
    ].join('\n');

    return { systemPrompt, userPrompt };
  }

  private async runBurstLoop(
    roomId: string,
    burst: ActiveBurst,
    targetReplies: number,
    initialPriority: string[]
  ): Promise<void> {
    let spoken = 0;
    let consecutiveSkips = 0;
    let consecutiveErrors = 0;
    const recentSkips = new Set<string>();
    const priorityQueue = [...initialPriority];

    try {
      while (burst.running && spoken < targetReplies && !burst.abortController.signal.aborted) {
        const room = this.rooms.find((r) => r.id === roomId);
        if (!room) break;
        const members = room.memberIds
          .map((id) => this.getAgent(id))
          .filter((a): a is AgentConfig => Boolean(a));
        if (members.length < 2) break;

        const lastAgentMsg = [...room.messages].reverse().find((m) => m.senderType === 'agent');
        const speaker = this.pickNextSpeaker(
          room,
          members,
          priorityQueue,
          recentSkips,
          lastAgentMsg?.senderId || null
        );
        if (!speaker) {
          this.setStatus(roomId, {
            running: false,
            typingAgentId: null,
            typingAgentName: null,
            remaining: 0,
            note: '大家聊累了，暂时都在潜水（可随时发句话或点「继续聊」）',
          });
          break;
        }

        const remaining = targetReplies - spoken;
        this.setStatus(roomId, {
          running: true,
          typingAgentId: speaker.id,
          typingAgentName: speaker.name,
          remaining,
          note: `${speaker.name} 正在思考要不要接话...`,
        });

        const { systemPrompt, userPrompt } = this.buildAgentChatPrompts(room, speaker, members);
        const chatAgent: AgentConfig = {
          ...structuredClone(speaker),
          systemPrompt,
        };

        let rawContent = '';
        try {
          const res = await dispatchToAgent(this.hub, chatAgent, userPrompt, {
            runId: `chat:${room.id}`,
            stepId: `chat_turn_${Date.now().toString(36)}`,
            fromAgentId: 'group-chat',
            timeoutMs: 90_000,
            signal: burst.abortController.signal,
            workspaceDir: this.sandboxDir,
            stepType: 'notify',
            forceReadOnly: true,
            freshSession: true,
          });
          rawContent = res.content || '';
          consecutiveErrors = 0;
        } catch (err) {
          if (burst.abortController.signal.aborted || !burst.running) break;
          consecutiveErrors += 1;
          recentSkips.add(speaker.id);
          const errMsg = this.redact(err instanceof Error ? err.message : String(err)).slice(0, 140);
          this.setStatus(roomId, {
            running: true,
            typingAgentId: null,
            typingAgentName: null,
            remaining,
            note: `${speaker.name} 暂时没连上（${errMsg}），换下一位看看...`,
          });
          if (consecutiveErrors >= members.length) {
            this.pushMessage(room, {
              senderType: 'system',
              senderId: 'system',
              senderName: '群助手',
              content: `当前群内成员均未能成功回复（最近错误：${errMsg}），已自动暂停群聊。请检查 AI 成员连接或稍后再试。`,
            });
            break;
          }
          continue;
        }

        if (burst.abortController.signal.aborted || !burst.running) break;

        const parsed = parseAgentChatOutput(rawContent);
        const memUpdates: ChatMemoryUpdateNote[] = [];

        if (parsed.memorySelf) {
          const note = this.appendMemoryNote(speaker, 'self', '个人记忆', parsed.memorySelf);
          if (note) memUpdates.push(note);
        }
        for (const [rawTarget, rawSummary] of Object.entries(parsed.memoryAbout)) {
          const lower = rawTarget.toLowerCase();
          if (lower === 'user' || lower === '用户' || lower === (room.userNickname || '我').toLowerCase()) {
            const note = this.appendMemoryNote(speaker, 'user', `用户(${room.userNickname || '我'})`, rawSummary);
            if (note) memUpdates.push(note);
            continue;
          }
          const matchedPeer = members.find(
            (m) =>
              m.id !== speaker.id &&
              (m.id.toLowerCase() === lower || m.name.toLowerCase() === lower)
          );
          if (matchedPeer) {
            const note = this.appendMemoryNote(speaker, matchedPeer.id, matchedPeer.name, rawSummary);
            if (note) memUpdates.push(note);
          }
        }
        if (memUpdates.length > 0) {
          this.emitEvent('chat:memory_updated', { agentId: speaker.id, updates: memUpdates });
        }

        if (parsed.skip || !parsed.visibleText) {
          consecutiveSkips += 1;
          recentSkips.add(speaker.id);
          this.setStatus(roomId, {
            running: true,
            typingAgentId: null,
            typingAgentName: null,
            remaining,
            note: `${speaker.name} 看了一眼群消息，决定先潜水...`,
          });
          if (consecutiveSkips >= members.length) {
            this.setStatus(roomId, {
              running: false,
              typingAgentId: null,
              typingAgentName: null,
              remaining: 0,
              note: '大家都决定先潜水啦（可以抛个新话题或 @某位成员继续聊）',
            });
            break;
          }
          continue;
        }

        consecutiveSkips = 0;
        recentSkips.clear();
        spoken += 1;

        const cleanVisible = this.redact(parsed.visibleText);
        const mentioned = this.detectMentions(room, cleanVisible);
        for (const mid of mentioned) {
          if (mid !== speaker.id && !priorityQueue.includes(mid)) {
            priorityQueue.push(mid);
          }
        }

        this.pushMessage(room, {
          senderType: 'agent',
          senderId: speaker.id,
          senderName: speaker.name,
          content: cleanVisible,
          mentions: mentioned.length > 0 ? mentioned : undefined,
          memoryUpdates: memUpdates.length > 0 ? memUpdates : undefined,
        });

        // Short natural breathing room between bubbles (cancellable via AbortSignal)
        if (spoken < targetReplies && burst.running && !burst.abortController.signal.aborted) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
              burst.abortController.signal.removeEventListener('abort', onAbort);
              resolve();
            }, 260);
            const onAbort = () => {
              clearTimeout(timer);
              resolve();
            };
            burst.abortController.signal.addEventListener('abort', onAbort, { once: true });
          });
        }
      }
    } finally {
      const current = this.activeBursts.get(roomId);
      if (current === burst) {
        this.activeBursts.delete(roomId);
      }
      const prevNote = this.getRoomStatus(roomId).note;
      this.setStatus(roomId, {
        running: false,
        typingAgentId: null,
        typingAgentName: null,
        remaining: 0,
        note:
          spoken >= targetReplies
            ? `本轮已聊完 ${spoken} 条消息（点「继续聊」可接着看她们聊）`
            : prevNote || '群聊已停止',
      });
    }
  }
}
