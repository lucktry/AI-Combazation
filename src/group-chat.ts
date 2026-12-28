import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dispatchToAgent } from './adapters';
import { writeFileAtomicFsync } from './gate-artifact';
import type { Hub } from './hub';
import { redactSecrets } from './model-discovery';
import { ValidationError } from './orchestrator';
import { buildGroupChatPersonaPromptBlock, resolveGroupChatIdentity } from './personas';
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
      '当前场景：轻松日常闲聊群。像好朋友在聊天群里自然对话一样，用简短口语（通常 1~4 句话），可以接梗、打趣、好奇追问或顺着上一位的话往下聊，不要写长篇报告或条目清单。',
  },
  {
    id: 'roleplay',
    label: '性格扮演',
    desc: '放大每位 AI 成员的个性与语气，像动漫/轻小说群聊一样生动',
    prompt:
      '当前场景：性格扮演群聊。充分展现你自己的独特个性、口癖、情绪状态与行为准则，记住你和群里每位伙伴的关系和之前的互动梗，自然互动、互相调侃或关心，保持简短生动（1~4 句话）。',
  },
  {
    id: 'debate',
    label: '脑洞辩论',
    desc: '围绕奇思妙想或有趣观点各抒己见、互相接招和反驳',
    prompt:
      '当前场景：脑洞辩论群。围绕当前话题亮出鲜明有趣的观点，可以温和反驳或脑洞延伸上一位的说法，节奏明快（2~4 句话），保持好玩和有观点。',
  },
  {
    id: 'teahouse',
    label: '摸鱼茶话会',
    desc: '开发者与 AI 们的茶水间闲聊，聊灵感、吐槽工具与日常摸鱼',
    prompt:
      '当前场景：摸鱼茶话会。像茶水间休息一样轻松吐槽日常、技术趣事、灵感或咖啡，幽默接地气，简短自然（1~4 句话），不用写代码或严肃文档。',
  },
];

export interface ChatMemoryUpdateNote {
  op: 'read' | 'write' | 'list';
  relPath: string; // e.g. 'general.txt', 'characters/user.txt', 'others/dessert.txt'
  target: string; // relPath (used by UI to jump straight to that file)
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

export interface AgentMemoryFileItem {
  relPath: string; // 'general.txt' | 'characters/xxx.txt' | 'others/xxx.txt'
  category: 'general' | 'characters' | 'others';
  fileName: string;
  displayName: string;
  targetId?: string;
  isUser?: boolean;
  filePath: string;
  content: string;
  bytes: number;
  updatedAt: string;
}

export interface AgentMemoryFolderSnapshot {
  agentId: string;
  agentName: string;
  folderPath: string; // <dataDir>/chat-memories/<agentKey>/memory
  generalFile: AgentMemoryFileItem;
  charactersDirPath: string;
  othersDirPath: string;
  characters: AgentMemoryFileItem[];
  others: AgentMemoryFileItem[];
  // Backward-compatible aliases for smooth UI/API usage
  selfFilePath: string;
  selfMemory: string;
  selfUpdatedAt: string;
  relationsDirPath: string;
  relations: Array<{
    key: string;
    relPath: string;
    targetId: string;
    targetName: string;
    isUser: boolean;
    filePath: string;
    content: string;
    updatedAt: string;
  }>;
}

export interface MemoryToolCall {
  op: 'list' | 'read' | 'write';
  path?: string;
  mode?: 'append' | 'replace';
  content?: string;
}

const MAX_ROOM_MESSAGES = 400;
const MAX_MEMORY_FILE_BYTES = 24 * 1024;
const MAX_MEMORY_FILES_PER_CATEGORY = 64;
const MAX_CORE_MEMORY_PROMPT_CHARS = 1500;
const MAX_TOOL_ROUNDS_PER_TURN = 2;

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

export function sanitizeMemoryFilename(rawName: string): string {
  const base = String(rawName || '')
    .trim()
    .replace(/\.txt$/i, '')
    .replace(/\.md$/i, '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 48);
  if (!base || base === '.' || base === '..') {
    throw new ValidationError('无效的记忆文件名', 400, 'invalid_memory_filename');
  }
  return `${base}.txt`;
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
    throw new ValidationError('禁止访问记忆文件夹之外的路径', 400, 'invalid_memory_path');
  }
  return absTarget;
}

function clampMemoryText(text: string): string {
  const normalized = String(text ?? '').replace(/\r\n/g, '\n');
  if (Buffer.byteLength(normalized, 'utf8') <= MAX_MEMORY_FILE_BYTES) {
    return normalized;
  }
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

function readTextSafe(filePath: string): { content: string; bytes: number; updatedAt: string } {
  try {
    if (!fs.existsSync(filePath)) return { content: '', bytes: 0, updatedAt: '' };
    const st = fs.statSync(filePath);
    const content = fs.readFileSync(filePath, 'utf8');
    return {
      content,
      bytes: st.size,
      updatedAt: st.mtime.toISOString(),
    };
  } catch {
    return { content: '', bytes: 0, updatedAt: '' };
  }
}

export function parseAgentChatOutput(rawOutput: string): {
  skip: boolean;
  visibleText: string;
  toolCalls: MemoryToolCall[];
  legacySelf?: string;
  legacyAbout: Record<string, string>;
} {
  let text = String(rawOutput ?? '').trim();
  const toolCalls: MemoryToolCall[] = [];
  let legacySelf: string | undefined;
  const legacyAbout: Record<string, string> = {};

  // 1) Parse structured autonomous memory tool calls: <mem_tool>{...}</mem_tool>
  const toolRegex = /<mem_tool>\s*([\s\S]*?)\s*<\/mem_tool>/gi;
  let tm: RegExpExecArray | null;
  while ((tm = toolRegex.exec(text)) !== null) {
    const inner = tm[1]?.trim() || '';
    if (!inner) continue;
    try {
      const rawParsed = JSON.parse(inner);
      const list = Array.isArray(rawParsed) ? rawParsed : [rawParsed];
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const op = String((item as Record<string, unknown>).op || '').trim().toLowerCase();
        if (op === 'list' || op === 'read' || op === 'write') {
          toolCalls.push({
            op,
            path: typeof (item as Record<string, unknown>).path === 'string'
              ? String((item as Record<string, unknown>).path).trim()
              : undefined,
            mode: (item as Record<string, unknown>).mode === 'replace' ? 'replace' : 'append',
            content: typeof (item as Record<string, unknown>).content === 'string'
              ? String((item as Record<string, unknown>).content).trim()
              : undefined,
          });
        }
      }
    } catch {
      // Ignore malformed optional tool JSON without breaking visible chat
    }
  }
  text = text.replace(toolRegex, '').trim();

  // 2) Backward-compatible <memory>{"self": "...", "about": {...}}</memory>
  const memRegex = /<memory>\s*([\s\S]*?)\s*<\/memory>/gi;
  let mm: RegExpExecArray | null;
  while ((mm = memRegex.exec(text)) !== null) {
    const inner = mm[1]?.trim() || '';
    if (!inner) continue;
    try {
      const parsed = JSON.parse(inner) as { self?: unknown; about?: Record<string, unknown> };
      if (typeof parsed.self === 'string' && parsed.self.trim()) {
        legacySelf = parsed.self.trim().slice(0, 320);
      }
      if (parsed.about && typeof parsed.about === 'object' && !Array.isArray(parsed.about)) {
        for (const [k, v] of Object.entries(parsed.about)) {
          if (typeof v === 'string' && v.trim() && k.trim()) {
            legacyAbout[k.trim()] = v.trim().slice(0, 320);
          }
        }
      }
    } catch {
      // Ignore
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
    toolCalls,
    legacySelf,
    legacyAbout,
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

interface AgentMemoryMeta {
  agentId: string;
  agentName: string;
  characters: Record<string, { targetId: string; targetName: string }>;
  updatedAt: string;
}

function stripMemToolForPreview(text: string): string {
  if (!text) return '';
  let cleaned = text.replace(/<mem_tool\b[\s\S]*?<\/mem_tool>/gi, '');
  const unclosedIdx = cleaned.search(/<mem_tool\b/i);
  if (unclosedIdx >= 0) {
    cleaned = cleaned.slice(0, unclosedIdx);
  }
  return cleaned.trim();
}

export class GroupChatManager {
  private readonly hub: Hub;
  private readonly roomsDir: string;
  private readonly legacyRoomsFile: string;
  private readonly memoriesRoot: string;
  private readonly sandboxDir: string;
  private rooms: ChatRoom[] = [];
  private activeBursts: Map<string, ActiveBurst> = new Map();
  private lastStatuses: Map<string, ChatRoomRuntimeStatus> = new Map();
  private onBroadcast?: (event: string, payload: unknown) => void;

  constructor(hub: Hub, onBroadcast?: (event: string, payload: unknown) => void) {
    this.hub = hub;
    this.onBroadcast = onBroadcast;
    this.roomsDir = path.join(hub.store.dataDir, 'chat-rooms');
    this.legacyRoomsFile = path.join(hub.store.dataDir, 'chat-rooms.json');
    this.memoriesRoot = path.join(hub.store.dataDir, 'chat-memories');
    this.sandboxDir = path.join(hub.store.dataDir, 'chat-sandbox');
    fs.mkdirSync(this.roomsDir, { recursive: true });
    fs.mkdirSync(this.memoriesRoot, { recursive: true });
    fs.mkdirSync(this.sandboxDir, { recursive: true });
    this.loadRooms();
  }

  private roomFilePath(roomId: string): string {
    const safeId = String(roomId || '').replace(/[^a-zA-Z0-9._-]/g, '_');
    return path.join(this.roomsDir, `${safeId}.json`);
  }

  private emitEvent(event: string, payload: unknown): void {
    if (this.onBroadcast) {
      this.onBroadcast(event, payload);
    }
  }

  private loadRooms(): void {
    fs.mkdirSync(this.roomsDir, { recursive: true });
    const loaded: ChatRoom[] = [];

    // Migrate legacy monolithic chat-rooms.json to per-room files safely
    if (fs.existsSync(this.legacyRoomsFile)) {
      try {
        const raw = fs.readFileSync(this.legacyRoomsFile, 'utf8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const ts = Date.now();
          const tmpBak = path.join(this.hub.store.dataDir, `chat-rooms.legacy.bak-${ts}.tmp.json`);
          const finalBak = path.join(this.hub.store.dataDir, `chat-rooms.legacy.bak-${ts}.json`);
          fs.writeFileSync(tmpBak, raw, 'utf8');
          if (fs.readFileSync(tmpBak, 'utf8') !== raw) {
            try { fs.unlinkSync(tmpBak); } catch { /* ignore */ }
            throw new Error('Legacy chat-rooms backup verification mismatch');
          }
          fs.renameSync(tmpBak, finalBak);
          for (const room of parsed) {
            if (room && typeof room.id === 'string' && room.id.trim()) {
              writeFileAtomicFsync(this.roomFilePath(room.id), JSON.stringify(room, null, 2));
            }
          }
          fs.unlinkSync(this.legacyRoomsFile);
        }
      } catch (err) {
        console.error('[group-chat] Failed to migrate legacy chat-rooms.json; keeping original:', err);
      }
    }

    try {
      const files = fs.readdirSync(this.roomsDir).filter((f) => f.endsWith('.json'));
      for (const file of files) {
        try {
          const room = JSON.parse(fs.readFileSync(path.join(this.roomsDir, file), 'utf8')) as ChatRoom;
          if (room && typeof room.id === 'string' && room.id.trim()) {
            room.messages = Array.isArray(room.messages) ? room.messages : [];
            loaded.push(room);
          }
        } catch {
          // Skip malformed room file
        }
      }
    } catch {
      // Fallback to empty rooms list
    }

    loaded.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    this.rooms = loaded;
  }

  private saveRoom(room: ChatRoom): void {
    fs.mkdirSync(this.roomsDir, { recursive: true });
    writeFileAtomicFsync(this.roomFilePath(room.id), JSON.stringify(room, null, 2));
  }

  private deleteRoomFile(roomId: string): void {
    const filePath = this.roomFilePath(roomId);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }

  private getAgent(agentId: string): AgentConfig | undefined {
    return this.hub.store.getAgent(agentId);
  }

  private redact(text: string): string {
    const keys = this.hub.store.listAgents().map((a) => a.config?.apiKey);
    return redactSecrets(text, keys);
  }

  // -------------------------------------------------------------------------
  // Role-playing Agent Memory File Architecture:
  //   <dataDir>/chat-memories/<agentKey>/memory/
  //     ├── general.txt
  //     ├── characters/
  //     │     ├── user.txt
  //     │     └── <peerFile>.txt
  //     └── others/
  //           └── <autonomous topic>.txt
  // -------------------------------------------------------------------------
  private getAgentBaseDir(agentId: string): string {
    return ensureInsideDir(this.memoriesRoot, path.join(this.memoriesRoot, safeMemoryKey(agentId)));
  }

  private getAgentMemoryDir(agentId: string): string {
    return ensureInsideDir(this.memoriesRoot, path.join(this.getAgentBaseDir(agentId), 'memory'));
  }

  private readMeta(agent: { id: string; name: string }): AgentMemoryMeta {
    const baseDir = this.getAgentBaseDir(agent.id);
    const metaPath = path.join(baseDir, 'meta.json');
    try {
      if (fs.existsSync(metaPath)) {
        const raw = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Partial<AgentMemoryMeta>;
        return {
          agentId: agent.id,
          agentName: agent.name,
          characters: raw.characters && typeof raw.characters === 'object' ? { ...raw.characters } : {},
          updatedAt: raw.updatedAt || new Date().toISOString(),
        };
      }
    } catch {
      // Ignore corrupt meta
    }
    return {
      agentId: agent.id,
      agentName: agent.name,
      characters: {},
      updatedAt: new Date().toISOString(),
    };
  }

  private writeMeta(agentId: string, meta: AgentMemoryMeta): void {
    const baseDir = this.getAgentBaseDir(agentId);
    fs.mkdirSync(baseDir, { recursive: true });
    meta.updatedAt = new Date().toISOString();
    writeFileAtomicFsync(path.join(baseDir, 'meta.json'), JSON.stringify(meta, null, 2));
  }

  private getCharacterFileName(
    meta: AgentMemoryMeta,
    targetId: string,
    targetName?: string
  ): string {
    if (targetId === 'user') return 'user.txt';
    // Reuse existing mapped filename if already assigned
    for (const [fname, info] of Object.entries(meta.characters)) {
      if (info.targetId === targetId) return fname;
    }
    // Prefer readable filename based on targetName/id; disambiguate if collision
    const baseSafe = sanitizeMemoryFilename(targetName || targetId);
    const existing = meta.characters[baseSafe];
    if (!existing || existing.targetId === targetId) {
      return baseSafe;
    }
    return `${safeMemoryKey(targetId)}.txt`;
  }

  ensureAgentMemoryFolder(
    agent: { id: string; name: string },
    peers: Array<{ id: string; name: string }> = []
  ): string {
    const baseDir = this.getAgentBaseDir(agent.id);
    const memDir = this.getAgentMemoryDir(agent.id);
    const charsDir = path.join(memDir, 'characters');
    const othersDir = path.join(memDir, 'others');
    fs.mkdirSync(charsDir, { recursive: true });
    fs.mkdirSync(othersDir, { recursive: true });

    const meta = this.readMeta(agent);
    meta.characters.user = { targetId: 'user', targetName: '用户' };

    const generalPath = path.join(memDir, 'general.txt');
    // One-time seamless migration if older self.md / relations/*.md existed
    const legacySelfPath = path.join(baseDir, 'self.md');
    if (!fs.existsSync(generalPath)) {
      if (fs.existsSync(legacySelfPath)) {
        fs.copyFileSync(legacySelfPath, generalPath);
      } else {
        fs.writeFileSync(
          generalPath,
          [
            `# ${agent.name} · Core & General Memory (general.txt)`,
            `# 角色近况、核心自我记忆、心情状态与常用原则`,
            '',
          ].join('\n'),
          'utf8'
        );
      }
    }

    const userCharPath = path.join(charsDir, 'user.txt');
    const legacyUserRelPath = path.join(baseDir, 'relations', 'user.md');
    if (!fs.existsSync(userCharPath)) {
      if (fs.existsSync(legacyUserRelPath)) {
        fs.copyFileSync(legacyUserRelPath, userCharPath);
      } else {
        fs.writeFileSync(
          userCharPath,
          [
            `# 对「用户」的角色记忆 (characters/user.txt)`,
            `# 记录对用户的称呼、喜好、相处印象与共同回忆`,
            '',
          ].join('\n'),
          'utf8'
        );
      }
    }

    for (const peer of peers) {
      if (!peer || peer.id === agent.id) continue;
      const fname = this.getCharacterFileName(meta, peer.id, peer.name);
      const peerPath = ensureInsideDir(charsDir, path.join(charsDir, fname));
      const legacyPeerRel = path.join(baseDir, 'relations', `${safeMemoryKey(peer.id)}.md`);
      if (!fs.existsSync(peerPath)) {
        if (fs.existsSync(legacyPeerRel)) {
          fs.copyFileSync(legacyPeerRel, peerPath);
        } else {
          fs.writeFileSync(
            peerPath,
            [
              `# 对「${peer.name}」的角色记忆 (characters/${fname})`,
              `# 记录对 ${peer.name}（${peer.id}）的性格印象、默契、吐槽与共同回忆`,
              '',
            ].join('\n'),
            'utf8'
          );
        }
      }
      meta.characters[fname] = { targetId: peer.id, targetName: peer.name };
    }

    // Seed a starter others/roleplay.txt only when others/ is completely empty
    const existingOthers = fs.readdirSync(othersDir).filter((f) => f.endsWith('.txt'));
    if (existingOthers.length === 0) {
      const rpFile = path.join(othersDir, 'roleplay.txt');
      fs.writeFileSync(
        rpFile,
        [
          `# 群聊约定与角色扮演备忘 (others/roleplay.txt)`,
          `# 可在这里沉淀群里的共同梗、小设定，或在 others/ 下自主新建任意主题文件（如 dessert.txt）`,
          '',
        ].join('\n'),
        'utf8'
      );
    }

    this.writeMeta(agent.id, meta);
    return memDir;
  }

  /**
   * Resolve a relative memory path strictly inside <agent>/memory/:
   *  - 'general.txt' (or legacy alias 'self')
   *  - 'characters/<name>.txt' (or legacy alias 'user' / peerAgentId)
   *  - 'others/<topic>.txt'
   */
  private resolveSafeMemoryTarget(
    agent: AgentConfig,
    rawTarget: string,
    roomMembers: AgentConfig[] = []
  ): {
    relPath: string;
    category: 'general' | 'characters' | 'others';
    fileName: string;
    displayName: string;
    absPath: string;
    targetId?: string;
  } {
    const memDir = this.getAgentMemoryDir(agent.id);
    const meta = this.readMeta(agent);
    const cleaned = String(rawTarget || 'general.txt').trim().replace(/\\/g, '/').replace(/^\/+/, '');

    if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) {
      throw new ValidationError('禁止访问记忆文件夹之外的路径', 400, 'invalid_memory_path');
    }

    // Legacy & shorthand aliases
    if (cleaned === 'self' || cleaned === 'self.md' || cleaned === 'general' || cleaned === 'general.txt') {
      return {
        relPath: 'general.txt',
        category: 'general',
        fileName: 'general.txt',
        displayName: 'general.txt（个人核心记忆）',
        absPath: ensureInsideDir(memDir, path.join(memDir, 'general.txt')),
      };
    }

    if (cleaned === 'user' || cleaned === 'user.md' || cleaned === 'user.txt' || cleaned === 'characters/user.txt' || cleaned === 'characters/user') {
      return {
        relPath: 'characters/user.txt',
        category: 'characters',
        fileName: 'user.txt',
        displayName: 'characters/user.txt（对用户）',
        absPath: ensureInsideDir(path.join(memDir, 'characters'), path.join(memDir, 'characters', 'user.txt')),
        targetId: 'user',
      };
    }

    const parts = cleaned.split('/').filter(Boolean);
    if (parts.length === 2 && (parts[0] === 'characters' || parts[0] === 'others')) {
      const cat = parts[0] as 'characters' | 'others';
      let fname = sanitizeMemoryFilename(parts[1]);

      if (cat === 'characters') {
        // Match by agentId or agentName if model wrote characters/<agentId>.txt or characters/<agentName>.txt
        const stem = parts[1].replace(/\.(txt|md)$/i, '').toLowerCase();
        if (stem === 'user' || stem === '用户') {
          fname = 'user.txt';
          return {
            relPath: 'characters/user.txt',
            category: 'characters',
            fileName: 'user.txt',
            displayName: 'characters/user.txt（对用户）',
            absPath: ensureInsideDir(path.join(memDir, 'characters'), path.join(memDir, 'characters', 'user.txt')),
            targetId: 'user',
          };
        }
        const matchedMember = roomMembers.find(
          (m) => m.id !== agent.id && (m.id.toLowerCase() === stem || m.name.toLowerCase() === stem)
        );
        if (matchedMember) {
          fname = this.getCharacterFileName(meta, matchedMember.id, matchedMember.name);
          meta.characters[fname] = { targetId: matchedMember.id, targetName: matchedMember.name };
          this.writeMeta(agent.id, meta);
          return {
            relPath: `characters/${fname}`,
            category: 'characters',
            fileName: fname,
            displayName: `characters/${fname}（对 ${matchedMember.name}）`,
            absPath: ensureInsideDir(path.join(memDir, 'characters'), path.join(memDir, 'characters', fname)),
            targetId: matchedMember.id,
          };
        }
        const mapped = meta.characters[fname];
        return {
          relPath: `characters/${fname}`,
          category: 'characters',
          fileName: fname,
          displayName: mapped ? `characters/${fname}（对 ${mapped.targetName}）` : `characters/${fname}`,
          absPath: ensureInsideDir(path.join(memDir, 'characters'), path.join(memDir, 'characters', fname)),
          targetId: mapped?.targetId,
        };
      }

      // cat === 'others'
      return {
        relPath: `others/${fname}`,
        category: 'others',
        fileName: fname,
        displayName: `others/${fname}`,
        absPath: ensureInsideDir(path.join(memDir, 'others'), path.join(memDir, 'others', fname)),
      };
    }

    // Check if rawTarget is a peer agentId (legacy compatibility)
    const matchedPeer =
      roomMembers.find((m) => m.id === cleaned || m.name === cleaned) ||
      this.hub.store.listAgents().find((m) => m.id === cleaned || m.name === cleaned);
    if (matchedPeer && matchedPeer.id !== agent.id) {
      const fname = this.getCharacterFileName(meta, matchedPeer.id, matchedPeer.name);
      meta.characters[fname] = { targetId: matchedPeer.id, targetName: matchedPeer.name };
      this.writeMeta(agent.id, meta);
      return {
        relPath: `characters/${fname}`,
        category: 'characters',
        fileName: fname,
        displayName: `characters/${fname}（对 ${matchedPeer.name}）`,
        absPath: ensureInsideDir(path.join(memDir, 'characters'), path.join(memDir, 'characters', fname)),
        targetId: matchedPeer.id,
      };
    }

    throw new ValidationError(
      `记忆路径必须在 general.txt、characters/*.txt 或 others/*.txt 内（收到：${cleaned}）`,
      400,
      'invalid_memory_path'
    );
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
    const memDir = this.ensureAgentMemoryFolder(agent, Array.from(roomPeers.values()));
    const charsDir = path.join(memDir, 'characters');
    const othersDir = path.join(memDir, 'others');
    const generalPath = path.join(memDir, 'general.txt');
    const generalRead = readTextSafe(generalPath);
    const meta = this.readMeta(agent);

    const generalFile: AgentMemoryFileItem = {
      relPath: 'general.txt',
      category: 'general',
      fileName: 'general.txt',
      displayName: 'general.txt',
      filePath: generalPath,
      content: generalRead.content,
      bytes: generalRead.bytes,
      updatedAt: generalRead.updatedAt,
    };

    const characters: AgentMemoryFileItem[] = [];
    const charEntries = fs.existsSync(charsDir) ? fs.readdirSync(charsDir, { withFileTypes: true }) : [];
    for (const entry of charEntries) {
      if (!entry.isFile() || !entry.name.endsWith('.txt')) continue;
      const absPath = path.join(charsDir, entry.name);
      const rd = readTextSafe(absPath);
      const isUser = entry.name === 'user.txt';
      const mapped = meta.characters[entry.name];
      const liveAgent = !isUser
        ? allAgents.find(
            (a) =>
              (mapped?.targetId && a.id === mapped.targetId) ||
              safeMemoryKey(a.id) === entry.name.slice(0, -4)
          )
        : undefined;
      const targetId = isUser ? 'user' : liveAgent?.id || mapped?.targetId || entry.name.slice(0, -4);
      const displayName = isUser
        ? '用户 (user.txt)'
        : liveAgent?.name || mapped?.targetName || entry.name.slice(0, -4);
      characters.push({
        relPath: `characters/${entry.name}`,
        category: 'characters',
        fileName: entry.name,
        displayName,
        targetId,
        isUser,
        filePath: absPath,
        content: rd.content,
        bytes: rd.bytes,
        updatedAt: rd.updatedAt,
      });
    }
    characters.sort((a, b) => {
      if (Boolean(a.isUser) !== Boolean(b.isUser)) return a.isUser ? -1 : 1;
      return a.displayName.localeCompare(b.displayName, 'zh-CN');
    });

    const others: AgentMemoryFileItem[] = [];
    const otherEntries = fs.existsSync(othersDir) ? fs.readdirSync(othersDir, { withFileTypes: true }) : [];
    for (const entry of otherEntries) {
      if (!entry.isFile() || !entry.name.endsWith('.txt')) continue;
      const absPath = path.join(othersDir, entry.name);
      const rd = readTextSafe(absPath);
      others.push({
        relPath: `others/${entry.name}`,
        category: 'others',
        fileName: entry.name,
        displayName: entry.name,
        filePath: absPath,
        content: rd.content,
        bytes: rd.bytes,
        updatedAt: rd.updatedAt,
      });
    }
    others.sort((a, b) => a.fileName.localeCompare(b.fileName, 'zh-CN'));

    return {
      agentId: agent.id,
      agentName: agent.name,
      folderPath: memDir,
      generalFile,
      charactersDirPath: charsDir,
      othersDirPath: othersDir,
      characters,
      others,
      selfFilePath: generalPath,
      selfMemory: generalRead.content,
      selfUpdatedAt: generalRead.updatedAt,
      relationsDirPath: charsDir,
      relations: characters.map((c) => ({
        key: c.fileName.replace(/\.txt$/i, ''),
        relPath: c.relPath,
        targetId: c.targetId || c.fileName,
        targetName: c.isUser ? '用户' : c.displayName,
        isUser: Boolean(c.isUser),
        filePath: c.filePath,
        content: c.content,
        updatedAt: c.updatedAt,
      })),
    };
  }

  saveAgentMemoryFile(agentId: string, target: string, content: string): AgentMemoryFolderSnapshot {
    const agent = this.getAgent(agentId);
    if (!agent) {
      throw new ValidationError(`AI 成员「${agentId}」不存在`, 404, 'agent_not_found');
    }
    this.ensureAgentMemoryFolder(agent, []);
    const resolved = this.resolveSafeMemoryTarget(agent, target, this.hub.store.listAgents());
    if (resolved.category === 'others' && !fs.existsSync(resolved.absPath)) {
      const existingCount = fs.readdirSync(path.dirname(resolved.absPath)).filter((f) => f.endsWith('.txt')).length;
      if (existingCount >= MAX_MEMORY_FILES_PER_CATEGORY) {
        throw new ValidationError(`others/ 目录下最多保存 ${MAX_MEMORY_FILES_PER_CATEGORY} 个主题记忆文件`, 400);
      }
    }
    const safeText = clampMemoryText(this.redact(content));
    fs.mkdirSync(path.dirname(resolved.absPath), { recursive: true });
    writeFileAtomicFsync(resolved.absPath, safeText);
    const snap = this.getAgentMemorySnapshot(agent.id);
    this.emitEvent('chat:memory_updated', { agentId: agent.id, target: resolved.relPath });
    return snap;
  }

  clearAgentMemoryFile(agentId: string, target: string, deleteIfOther = false): AgentMemoryFolderSnapshot {
    const agent = this.getAgent(agentId);
    if (!agent) {
      throw new ValidationError(`AI 成员「${agentId}」不存在`, 404, 'agent_not_found');
    }
    this.ensureAgentMemoryFolder(agent, []);
    const resolved = this.resolveSafeMemoryTarget(agent, target, this.hub.store.listAgents());

    if (deleteIfOther && resolved.category === 'others' && fs.existsSync(resolved.absPath)) {
      fs.unlinkSync(resolved.absPath);
      const snap = this.getAgentMemorySnapshot(agent.id);
      this.emitEvent('chat:memory_updated', { agentId: agent.id, target: resolved.relPath });
      return snap;
    }

    let defaultContent = '';
    if (resolved.category === 'general') {
      defaultContent = `# ${agent.name} · Core & General Memory (general.txt)\n# 角色近况、核心自我记忆、心情状态与常用原则\n\n`;
    } else if (resolved.relPath === 'characters/user.txt') {
      defaultContent = `# 对「用户」的角色记忆 (characters/user.txt)\n# 记录对用户的称呼、喜好、相处印象与共同回忆\n\n`;
    } else if (resolved.category === 'characters') {
      defaultContent = `# 对「${resolved.displayName}」的角色记忆\n# 记录性格印象、默契、吐槽与共同回忆\n\n`;
    } else {
      defaultContent = `# 主题记忆 (${resolved.relPath})\n\n`;
    }
    return this.saveAgentMemoryFile(agent.id, resolved.relPath, defaultContent);
  }

  private formatMemoryList(snap: AgentMemoryFolderSnapshot): string {
    const lines = [
      `/memory/`,
      `  general.txt (${snap.generalFile.bytes}B)`,
      `  characters/`,
      ...snap.characters.map((c) => `    ${c.fileName} — ${c.displayName} (${c.bytes}B)`),
      `  others/`,
      ...snap.others.map((o) => `    ${o.fileName} (${o.bytes}B)`),
    ];
    return lines.join('\n');
  }

  private executeMemoryToolCall(
    agent: AgentConfig,
    roomMembers: AgentConfig[],
    call: MemoryToolCall
  ): { resultText: string; note: ChatMemoryUpdateNote | null } {
    const snap = this.getAgentMemorySnapshot(agent.id);

    if (call.op === 'list') {
      return {
        resultText: `[list /memory/]\n${this.formatMemoryList(snap)}`,
        note: {
          op: 'list',
          relPath: 'general.txt',
          target: 'general.txt',
          targetName: '浏览记忆目录',
          summary: `查看了 /memory/ 文件树`,
        },
      };
    }

    if (call.op === 'read') {
      try {
        const resolved = this.resolveSafeMemoryTarget(agent, call.path || '', roomMembers);
        if (!fs.existsSync(resolved.absPath)) {
          return {
            resultText: `[read ${resolved.relPath}] 文件尚不存在（你可以用 write 创建）`,
            note: null,
          };
        }
        const rd = readTextSafe(resolved.absPath);
        const body = rd.content.slice(-2400) || '（空文件）';
        return {
          resultText: `[read ${resolved.relPath}]\n${body}`,
          note: {
            op: 'read',
            relPath: resolved.relPath,
            target: resolved.relPath,
            targetName: resolved.relPath,
            summary: `读取了 ${resolved.relPath}`,
          },
        };
      } catch (err) {
        return {
          resultText: `[read error] ${err instanceof Error ? err.message : String(err)}`,
          note: null,
        };
      }
    }

    if (call.op === 'write') {
      const content = this.redact(String(call.content || '').trim());
      if (!content) {
        return { resultText: '[write ignored] 空内容未写入', note: null };
      }
      try {
        const resolved = this.resolveSafeMemoryTarget(agent, call.path || '', roomMembers);
        const isNewFile = !fs.existsSync(resolved.absPath);
        if (resolved.category === 'others' && isNewFile) {
          const count = fs.readdirSync(path.dirname(resolved.absPath)).filter((f) => f.endsWith('.txt')).length;
          if (count >= MAX_MEMORY_FILES_PER_CATEGORY) {
            return {
              resultText: `[write error] others/ 文件数已达上限 (${MAX_MEMORY_FILES_PER_CATEGORY})`,
              note: null,
            };
          }
        }
        fs.mkdirSync(path.dirname(resolved.absPath), { recursive: true });
        if (call.mode === 'replace') {
          writeFileAtomicFsync(resolved.absPath, clampMemoryText(content));
        } else {
          const prev = readTextSafe(resolved.absPath).content;
          const header = !prev && resolved.category === 'others' ? `# 主题记忆 (${resolved.relPath})\n\n` : prev;
          const line = `- [${formatClockStamp()}] ${content.replace(/\s+/g, ' ').slice(0, 320)}\n`;
          const next = clampMemoryText(
            header ? (header.endsWith('\n') ? header + line : `${header}\n${line}`) : line
          );
          writeFileAtomicFsync(resolved.absPath, next);
        }
        const summary = content.replace(/\s+/g, ' ').slice(0, 120);
        return {
          resultText: `[write ok] 已${call.mode === 'replace' ? '更新' : isNewFile ? '新建并写入' : '追加写入'} ${resolved.relPath}`,
          note: {
            op: 'write',
            relPath: resolved.relPath,
            target: resolved.relPath,
            targetName: resolved.relPath,
            summary: `${isNewFile ? '新建 ' : ''}${summary}`,
          },
        };
      } catch (err) {
        return {
          resultText: `[write error] ${err instanceof Error ? err.message : String(err)}`,
          note: null,
        };
      }
    }

    return { resultText: '[tool error] 未知操作', note: null };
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
    this.saveRoom(room);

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
    this.saveRoom(room);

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
    this.deleteRoomFile(roomId);
    this.emitEvent('chat:room_deleted', { roomId });
  }

  clearRoomMessages(roomId: string): ChatRoom & { status: ChatRoomRuntimeStatus } {
    this.stopBurst(roomId);
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) throw new ValidationError(`群聊房间「${roomId}」不存在`, 404, 'room_not_found');
    room.messages = [];
    room.updatedAt = new Date().toISOString();
    this.saveRoom(room);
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
    this.saveRoom(room);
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
      this.saveRoom(room);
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

    const nonRepeat =
      candidates.length > 1 && lastSpeakerId
        ? candidates.filter((m) => m.id !== lastSpeakerId)
        : candidates;

    const latestMsg = room.messages[room.messages.length - 1];
    const latestLower = String(latestMsg?.content || '').toLowerCase();

    const scored = nonRepeat.map((ag) => {
      let score = Math.random() * 1.6;
      const nameLower = ag.name.toLowerCase();
      if (latestMsg && latestMsg.senderId !== ag.id) {
        if (latestLower.includes(`@${nameLower}`) || latestLower.includes(nameLower)) {
          score += 3.0;
        }
      }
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

  /**
   * 3-Layer Context Management Architecture:
   *  1) Roleplay Prompt (profile / core memory / state / principles)
   *  2) Stage Prompt (stage-specific instructions, scene context, live /memory/ index)
   *  3) Message History (dialogues + autonomous memory tool calls & results)
   */
  private buildThreeLayerContext(
    room: ChatRoom,
    speaker: AgentConfig,
    members: AgentConfig[],
    toolHistory: Array<{ call: string; result: string }>
  ): { systemPrompt: string; userPrompt: string } {
    const peerList = members.filter((m) => m.id !== speaker.id);
    this.ensureAgentMemoryFolder(
      speaker,
      peerList.map((p) => ({ id: p.id, name: p.name }))
    );
    const snap = this.getAgentMemorySnapshot(speaker.id);
    const preset = CHAT_VIBE_PRESETS.find((v) => v.id === room.vibe) || CHAT_VIBE_PRESETS[0];

    // Layer 1: Roleplay Prompt (profile / core memory / state / principles)
    // In AI Group Chat, every recognizable member ALWAYS speaks as their own AI girl identity,
    // strictly independent of work role, work systemPrompt, personaMode, or manual mismatch.
    const chatIdentity = resolveGroupChatIdentity(speaker);
    const personaBlock = buildGroupChatPersonaPromptBlock(speaker);
    const roleplayPrompt = [
      '=== [1. Roleplay Prompt: Profile / Core Memory / State / Principles] ===',
      `群聊昵称：${speaker.name}（id: ${speaker.id}）`,
      `群聊身份：${chatIdentity.identityLabel}（群聊固定以自身模型/厂商对应的 AI 娘身份参与，独立于工作职责；未知模型保持中性群成员身份）`,
      personaBlock,
      `核心与个人记忆 (general.txt)：\n${snap.generalFile.content.slice(-MAX_CORE_MEMORY_PROMPT_CHARS).trim() || '（暂无记录）'}`,
      [
        '行为准则 (Principles)：',
        '- 保持自然真人群聊口吻，1~4 句话为佳，不要带自己名字前缀，不写长报告，不读写任何用户代码项目。',
        '- 按自己真实意愿决定是否发言：此刻只想潜水围观就直接只回复 `[SKIP]`。',
        '- 你自主管理自己的 `/memory/` 文件夹（`general.txt`、`characters/*.txt`、`others/*.txt`），可随时用 `<mem_tool>` 执行 `read` / `write` / `list`。',
      ].join('\n'),
    ]
      .filter(Boolean)
      .join('\n\n');

    // Layer 2: Stage Prompt (stage-specific instructions & context + /memory/ directory tree)
    const stagePrompt = [
      '=== [2. Stage Prompt: Stage-Specific Instructions & Context] ===',
      `群聊房间：「${room.name}」`,
      `当前话题：${room.topic || '自由闲聊'}`,
      room.customVibePrompt?.trim()
        ? `${preset.prompt}\n补充群规：${room.customVibePrompt.trim()}`
        : preset.prompt,
      `在场成员：用户「${room.userNickname || '我'}」(characters/user.txt)，以及 AI 伙伴：${peerList
        .map((p) => {
          const item = snap.characters.find((c) => c.targetId === p.id);
          const pIdent = resolveGroupChatIdentity(p).identityLabel;
          return `${p.name}（${pIdent}，${item ? item.relPath : `characters/${p.id}.txt`}）`;
        })
        .join('、')}。`,
      `你的记忆文件夹索引 (Autonomous Memory Files)：\n${this.formatMemoryList(snap)}`,
      [
        '自主记忆工具协议（`<mem_tool>`，会被系统自动隐藏不展示在群聊气泡中）：',
        '- 查看目录：`<mem_tool>{"op":"list"}</mem_tool>`',
        '- 读取记忆（先回忆再回答时，可仅发 read 工具，系统会把文件内容交给你后再请你发言）：`<mem_tool>{"op":"read","path":"others/dessert.txt"}</mem_tool>` 或 `characters/user.txt`',
        '- 写入/新建记忆（可随聊天回复末尾附带，支持 append 追加或 replace 覆盖，可在 `others/` 自主新建任意主题 `.txt`）：`<mem_tool>{"op":"write","path":"characters/user.txt","mode":"append","content":"..."}</mem_tool>`',
      ].join('\n'),
    ].join('\n\n');

    const systemPrompt = `${roleplayPrompt}\n\n${stagePrompt}`;

    // Layer 3: Message History (dialogues / reasoning / function calls & res)
    const recentMsgs = room.messages.slice(-24);
    const dialogueLines =
      recentMsgs.length > 0
        ? recentMsgs
            .map((m) => {
              const who = m.senderType === 'user' ? `${m.senderName}（用户）` : m.senderName;
              return `${who}: ${m.content}`;
            })
            .join('\n')
        : '（群里刚刚建好，还没有人开口，你可以按话题自然开个头，也可以先打个招呼。）';

    const toolTraceSection =
      toolHistory.length > 0
        ? [
            '',
            '--- 本轮自主记忆工具调用与返回 (Function Calls & Results) ---',
            ...toolHistory.map((h, i) => `#${i + 1} 调用: ${h.call}\n返回:\n${h.result}`),
            '--- 请结合以上回忆内容，现在直接输出你在群里要说的话（如需顺手写入新记忆可在末尾附带 write 工具；不想插嘴可回复 [SKIP]）---',
          ].join('\n')
        : '';

    const userPrompt = [
      '=== [3. Message History: Dialogues / Function Calls & Results] ===',
      dialogueLines,
      toolTraceSection,
      '',
      toolHistory.length > 0
        ? `现在请作为「${speaker.name}」发表你的群聊回复：`
        : `轮到你（${speaker.name}）看看群消息了：如需先查阅 characters/ 或 others/ 中的旧记忆可先发 <mem_tool> read；否则直接自然回复（或回复 [SKIP] 潜水）。`,
    ]
      .filter(Boolean)
      .join('\n');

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
        const toolHistory: Array<{ call: string; result: string }> = [];
        const turnMemNotes: ChatMemoryUpdateNote[] = [];
        let finalVisibleText = '';
        let finalSkip = false;
        let failedTurn = false;

        for (let toolRound = 0; toolRound <= MAX_TOOL_ROUNDS_PER_TURN; toolRound++) {
          if (burst.abortController.signal.aborted || !burst.running) break;

          this.setStatus(roomId, {
            running: true,
            typingAgentId: speaker.id,
            typingAgentName: speaker.name,
            remaining,
            note:
              toolRound === 0
                ? `${speaker.name} 正在思考要不要接话...`
                : `${speaker.name} 正在翻看记忆并组织回复...`,
          });

          const { systemPrompt, userPrompt } = this.buildThreeLayerContext(room, speaker, members, toolHistory);
          const chatAgent: AgentConfig = {
            ...structuredClone(speaker),
            systemPrompt,
          };

          let rawContent = '';
          let lastStreamEmitMs = 0;
          try {
            const res = await dispatchToAgent(this.hub, chatAgent, userPrompt, {
              runId: `chat:${room.id}`,
              stepId: `chat_turn_${Date.now().toString(36)}_r${toolRound}`,
              fromAgentId: 'group-chat',
              timeoutMs: 90_000,
              signal: burst.abortController.signal,
              workspaceDir: this.sandboxDir,
              stepType: 'notify',
              forceReadOnly: true,
              freshSession: true,
              onProgress: (update) => {
                if (burst.abortController.signal.aborted || !burst.running) return;
                const nowMs = Date.now();
                if (update.phase !== 'completed' && nowMs - lastStreamEmitMs < 150) return;
                lastStreamEmitMs = nowMs;
                const safePreview = stripMemToolForPreview(
                  this.redact(update.answerPreview || '')
                );
                if (!safePreview && update.phase !== 'waiting_first_token') return;
                this.emitEvent('chat:stream', {
                  roomId: room.id,
                  agentId: speaker.id,
                  agentName: speaker.name,
                  phase: update.phase,
                  streaming: Boolean(update.streaming),
                  preview: safePreview.slice(-1200),
                  done: false,
                  updatedAt: new Date().toISOString(),
                });
              },
            });
            rawContent = res.content || '';
            consecutiveErrors = 0;
          } catch (err) {
            if (burst.abortController.signal.aborted || !burst.running) break;
            failedTurn = true;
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
              burst.running = false;
            }
            break;
          } finally {
            this.emitEvent('chat:stream', {
              roomId: room.id,
              agentId: speaker.id,
              agentName: speaker.name,
              done: true,
              updatedAt: new Date().toISOString(),
            });
          }

          if (burst.abortController.signal.aborted || !burst.running) break;

          const parsed = parseAgentChatOutput(rawContent);
          let hasReadOrListOnly = false;

          // Execute structured <mem_tool> calls
          for (const call of parsed.toolCalls) {
            const exec = this.executeMemoryToolCall(speaker, members, call);
            toolHistory.push({ call: JSON.stringify(call), result: exec.resultText });
            if (exec.note) {
              turnMemNotes.push(exec.note);
              if (call.op === 'write') {
                this.emitEvent('chat:memory_updated', { agentId: speaker.id, target: exec.note.relPath });
              }
            }
          }

          // Execute backward-compatible <memory> tags
          if (parsed.legacySelf) {
            const exec = this.executeMemoryToolCall(speaker, members, {
              op: 'write',
              path: 'general.txt',
              mode: 'append',
              content: parsed.legacySelf,
            });
            if (exec.note) {
              turnMemNotes.push(exec.note);
              this.emitEvent('chat:memory_updated', { agentId: speaker.id, target: exec.note.relPath });
            }
          }
          for (const [rawTgt, rawVal] of Object.entries(parsed.legacyAbout)) {
            const lower = rawTgt.toLowerCase();
            let targetPath = rawTgt;
            if (lower === 'user' || lower === '用户' || lower === (room.userNickname || '我').toLowerCase()) {
              targetPath = 'characters/user.txt';
            } else {
              const peer = members.find(
                (m) => m.id !== speaker.id && (m.id.toLowerCase() === lower || m.name.toLowerCase() === lower)
              );
              if (peer) targetPath = `characters/${peer.id}.txt`;
              else continue;
            }
            const exec = this.executeMemoryToolCall(speaker, members, {
              op: 'write',
              path: targetPath,
              mode: 'append',
              content: rawVal,
            });
            if (exec.note) {
              turnMemNotes.push(exec.note);
              this.emitEvent('chat:memory_updated', { agentId: speaker.id, target: exec.note.relPath });
            }
          }

          // If the AI issued read/list tool calls WITHOUT a visible reply yet, feed the tool results back into Message History!
          const didReadOrList = parsed.toolCalls.some((c) => c.op === 'read' || c.op === 'list');
          if (!parsed.visibleText && didReadOrList && toolRound < MAX_TOOL_ROUNDS_PER_TURN) {
            hasReadOrListOnly = true;
          }

          if (hasReadOrListOnly) {
            continue;
          }

          finalSkip = parsed.skip || !parsed.visibleText;
          finalVisibleText = parsed.visibleText;
          break;
        }

        if (failedTurn || burst.abortController.signal.aborted || !burst.running) {
          continue;
        }

        if (finalSkip || !finalVisibleText) {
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

        const cleanVisible = this.redact(finalVisibleText);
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
          memoryUpdates: turnMemNotes.length > 0 ? turnMemNotes : undefined,
        });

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
