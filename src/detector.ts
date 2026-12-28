import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Hub } from './hub';
import { ValidationError } from './errors';
import type { AdapterType, AgentConfig, DetectedClientId, DetectedClientInfo } from './types';

function execCapture(
  file: string,
  args: string[],
  timeoutMs = 5000
): Promise<{ code: number; stdout: string; stderr: string; combined: string }> {
  return new Promise((resolve) => {
    try {
      execFile(
        file,
        args,
        { timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024, windowsHide: true },
        (err, stdout, stderr) => {
          const outStr = (stdout || '').trim();
          const errStr = (stderr || '').trim();
          const combined = [outStr, errStr].filter(Boolean).join('\n').trim();
          const code =
            err && typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number'
              ? Number((err as NodeJS.ErrnoException & { code?: unknown }).code)
              : err
                ? 1
                : 0;
          resolve({ code, stdout: outStr, stderr: errStr, combined });
        }
      );
    } catch {
      resolve({ code: 1, stdout: '', stderr: '', combined: '' });
    }
  });
}

async function whereCommand(binName: string): Promise<string[]> {
  const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
  const res = await execCapture(cmd, [binName], 3000);
  if (res.code !== 0 || !res.stdout) return [];
  return res.stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && fs.existsSync(s));
}

export async function detectNodeExecutable(): Promise<string | undefined> {
  const candidates: string[] = [];
  if (process.env.NODE_EXE && fs.existsSync(process.env.NODE_EXE)) {
    candidates.push(process.env.NODE_EXE);
  }
  if (process.env.AI_COMBAZATION_SEA !== '1') {
    candidates.push(process.execPath);
  }
  if (process.platform === 'win32') {
    candidates.push('C:\\Program Files\\nodejs\\node.exe');
    if (process.env.LOCALAPPDATA) {
      candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'nodejs', 'node.exe'));
    }
  } else {
    candidates.push('/usr/local/bin/node', '/usr/bin/node');
  }

  const fromPath = await whereCommand(process.platform === 'win32' ? 'node.exe' : 'node');
  candidates.push(...fromPath);

  const seen = new Set<string>();
  for (const cand of candidates) {
    const norm = path.resolve(cand);
    if (seen.has(norm) || !fs.existsSync(norm)) continue;
    seen.add(norm);
    const res = await execCapture(norm, ['--version'], 3000);
    if (res.code === 0 && res.stdout.startsWith('v')) {
      return norm;
    }
  }
  return undefined;
}

function parseDshDesktopConfig(): {
  provider?: string;
  model?: string;
  reasoningEffort?: string;
} {
  const patchPath = path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'cordis.patch.yml');
  if (!fs.existsSync(patchPath)) return {};
  try {
    const text = fs.readFileSync(patchPath, 'utf8');
    const blockMatch = text.match(
      /- id:\s*agent-default-model[\s\S]*?(?=\n-\s*id:|\n*$)/
    );
    if (!blockMatch) return {};
    const block = blockMatch[0];
    const provider = block.match(/^\s*provider:\s*([^\s#]+)/m)?.[1]?.replace(/['"]/g, '');
    const model = block.match(/^\s*model:\s*([^\s#]+)/m)?.[1]?.replace(/['"]/g, '');
    const reasoningEffort = block
      .match(/^\s*reasoningEffort:\s*([^\s#]+)/m)?.[1]
      ?.replace(/['"]/g, '');
    return { provider, model, reasoningEffort };
  } catch {
    return {};
  }
}

function inspectDshCredentials(): {
  hasAccountAuth: boolean;
  hasApiKeyRef: boolean;
} {
  const credPath = path.join(os.homedir(), '.dsh', '.credentials.yaml');
  if (!fs.existsSync(credPath)) {
    return { hasAccountAuth: false, hasApiKeyRef: false };
  }
  try {
    const text = fs.readFileSync(credPath, 'utf8');
    const hasAccountAuth =
      /issuer:/i.test(text) || /deepseek-account/i.test(text) || /kind:\s*['"]?token/i.test(text);
    const hasApiKeyRef = /DEEPSEEK_API_KEY/i.test(text) || Boolean(process.env.DEEPSEEK_API_KEY);
    return { hasAccountAuth, hasApiKeyRef };
  } catch {
    return { hasAccountAuth: false, hasApiKeyRef: false };
  }
}

export async function detectDeepSeekHarness(): Promise<DetectedClientInfo> {
  const checkedAt = new Date().toISOString();
  const nodePath = await detectNodeExecutable();

  const binCandidates: string[] = [];
  if (process.platform === 'win32') {
    if (process.env.APPDATA) {
      binCandidates.push(
        path.join(process.env.APPDATA, 'npm', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
      );
    }
  } else {
    binCandidates.push(
      '/usr/local/lib/node_modules/@deepseek-ai/dsh/lib/bin.js',
      '/usr/lib/node_modules/@deepseek-ai/dsh/lib/bin.js'
    );
  }

  const dshFromPath = await whereCommand('dsh');
  for (const dshPath of dshFromPath) {
    const dir = path.dirname(dshPath);
    binCandidates.push(path.join(dir, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'));
    binCandidates.push(path.join(dir, '..', 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'));
  }

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const npmRootRes = await execCapture(npmCmd, ['root', '-g'], 4000);
  if (npmRootRes.code === 0 && npmRootRes.stdout) {
    binCandidates.push(path.join(npmRootRes.stdout.trim(), '@deepseek-ai', 'dsh', 'lib', 'bin.js'));
  }

  let entryPath: string | undefined;
  for (const cand of binCandidates) {
    const resolved = path.resolve(cand);
    if (fs.existsSync(resolved)) {
      entryPath = resolved;
      break;
    }
  }

  let version: string | undefined;
  if (entryPath && nodePath) {
    const verRes = await execCapture(nodePath, [entryPath, '--version'], 5000);
    if (verRes.code === 0 && verRes.stdout) {
      version = verRes.stdout.split(/\r?\n/)[0].trim();
    }
  }

  const desktopCfg = parseDshDesktopConfig();
  const creds = inspectDshCredentials();

  const defaultProvider =
    desktopCfg.provider || (creds.hasAccountAuth ? 'deepseek-account' : 'deepseek-official');
  const defaultModel = desktopCfg.model || 'deepseek-flash';

  let authStatus: DetectedClientInfo['authStatus'] = 'unknown';
  let authMethod = '未检测到登录凭证';
  let billingSource = '未确认';

  if (creds.hasAccountAuth && defaultProvider === 'deepseek-account') {
    authStatus = 'authenticated';
    authMethod = 'DeepSeek 桌面账号登录授权 (复用 .dsh/.credentials.yaml，无需 API Key)';
    billingSource = 'DeepSeek 官方账号配额 (deepseek-account)';
  } else if (creds.hasApiKeyRef || defaultProvider === 'deepseek-official') {
    authStatus = creds.hasApiKeyRef ? 'authenticated' : 'unauthenticated';
    authMethod = creds.hasApiKeyRef ? 'DeepSeek API Key (.credentials / 环境变量)' : '缺少 API Key';
    billingSource = 'DeepSeek 官方 API 计费 (deepseek-official)';
  }

  const installed = Boolean(entryPath && nodePath);
  const availableChannels: AdapterType[] = installed
    ? ['cli', 'clipboard_relay', 'folder_bridge', 'web_bridge', 'api', 'desktop_ui']
    : ['clipboard_relay', 'folder_bridge', 'web_bridge', 'api', 'desktop_ui'];

  return {
    id: 'deepseek-harness',
    name: 'DeepSeek Harness (大肥鱼)',
    installed,
    executablePath: nodePath,
    entryPath,
    nodePath,
    version,
    authStatus,
    authMethod,
    billingSource,
    defaultModel,
    defaultProvider,
    availableChannels,
    recommendedChannel: installed ? 'cli' : 'clipboard_relay',
    connected: installed && authStatus === 'authenticated',
    detail: installed
      ? `原生 CLI 就绪 (${version || 'unknown'}) · 模型 ${defaultModel} · ${billingSource}`
      : '未检测到 dsh CLI 入口，可回退剪贴板中继或 API',
    checkedAt,
  };
}

function parseCodexConfigToml(): {
  cliPath?: string;
  model?: string;
  reasoningEffort?: string;
  customBaseUrl?: string;
} {
  const tomlPath = path.join(os.homedir(), '.codex', 'config.toml');
  if (!fs.existsSync(tomlPath)) return {};
  try {
    const text = fs.readFileSync(tomlPath, 'utf8');
    const cliPath = text.match(/CODEX_CLI_PATH\s*=\s*['"]([^'"]+)['"]/)?.[1];
    const model = text.match(/^\s*model\s*=\s*['"]([^'"]+)['"]/m)?.[1];
    const reasoningEffort = text.match(/^\s*model_reasoning_effort\s*=\s*['"]([^'"]+)['"]/m)?.[1];
    const customBaseUrl = text.match(/^\s*base_url\s*=\s*['"]([^'"]+)['"]/m)?.[1];
    return { cliPath, model, reasoningEffort, customBaseUrl };
  } catch {
    return {};
  }
}

function listCodexAppBinsByMtime(): string[] {
  if (process.platform !== 'win32' || !process.env.LOCALAPPDATA) return [];
  const binRoot = path.join(process.env.LOCALAPPDATA, 'OpenAI', 'Codex', 'bin');
  if (!fs.existsSync(binRoot)) return [];
  const found: Array<{ file: string; mtime: number }> = [];
  try {
    for (const entry of fs.readdirSync(binRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const candidate = path.join(binRoot, entry.name, 'codex.exe');
      if (fs.existsSync(candidate)) {
        const stat = fs.statSync(candidate);
        found.push({ file: candidate, mtime: stat.mtimeMs });
      }
    }
  } catch {
    return [];
  }
  return found.sort((a, b) => b.mtime - a.mtime).map((x) => x.file);
}

export async function detectCodex(explicitPath?: string): Promise<DetectedClientInfo> {
  const checkedAt = new Date().toISOString();
  const tomlCfg = parseCodexConfigToml();

  const candidates: string[] = [];
  if (explicitPath?.trim()) candidates.push(explicitPath.trim());
  if (process.env.CODEX_CLI_PATH) candidates.push(process.env.CODEX_CLI_PATH);
  if (tomlCfg.cliPath) candidates.push(tomlCfg.cliPath);
  candidates.push(...listCodexAppBinsByMtime());

  if (process.platform === 'win32') {
    candidates.push(path.join(os.homedir(), '.codex', '.sandbox-bin', 'codex.exe'));
  } else {
    candidates.push(
      path.join(os.homedir(), '.codex', '.sandbox-bin', 'codex'),
      '/usr/local/bin/codex',
      '/usr/bin/codex'
    );
  }

  const fromPath = await whereCommand(process.platform === 'win32' ? 'codex.exe' : 'codex');
  candidates.push(...fromPath);

  let executablePath: string | undefined;
  let version: string | undefined;
  const seen = new Set<string>();

  for (const raw of candidates) {
    const resolved = path.resolve(raw);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    // Explicitly skip UWP WindowsApps alias/protected folder which throws Access Denied
    if (/\\WindowsApps\\/i.test(resolved)) continue;
    if (!fs.existsSync(resolved)) continue;

    const verRes = await execCapture(resolved, ['--version'], 5000);
    if (verRes.code === 0 && verRes.stdout) {
      executablePath = resolved;
      version = verRes.stdout.split(/\r?\n/)[0].trim();
      break;
    }
  }

  let authStatus: DetectedClientInfo['authStatus'] = 'unknown';
  let authMethod = '未检测到登录状态';
  let billingSource = '未确认';

  if (executablePath) {
    const loginRes = await execCapture(executablePath, ['login', 'status'], 5000);
    const out = loginRes.combined;
    if (/Logged in using ChatGPT/i.test(out)) {
      authStatus = 'authenticated';
      authMethod = 'ChatGPT 官方订阅登录 (复用 Codex CLI 现有授权，无需 API Key)';
      billingSource = 'ChatGPT 订阅额度';
    } else if (/Logged in/i.test(out) || /API key/i.test(out)) {
      authStatus = 'authenticated';
      authMethod = out;
      billingSource = /API/i.test(out) ? 'OpenAI API Key 计费' : 'Codex 已登录授权';
    } else if (loginRes.code !== 0) {
      authStatus = 'unauthenticated';
      authMethod = out || '未登录，请运行 codex login';
    }
  }

  const installed = Boolean(executablePath);
  const defaultModel = tomlCfg.model || 'gpt-6.3-astra';
  const availableChannels: AdapterType[] = installed
    ? ['cli', 'clipboard_relay', 'folder_bridge', 'web_bridge', 'api', 'desktop_ui']
    : ['clipboard_relay', 'folder_bridge', 'web_bridge', 'api', 'desktop_ui'];

  return {
    id: 'codex',
    name: 'Codex (GPT 6.3 Astra 审计官)',
    installed,
    executablePath,
    version,
    authStatus,
    authMethod,
    billingSource,
    defaultModel,
    availableChannels,
    recommendedChannel: installed ? 'cli' : 'clipboard_relay',
    connected: installed && authStatus === 'authenticated',
    detail: installed
      ? `原生 CLI 就绪 (${version || 'unknown'}) · 默认模型 ${defaultModel} · ${billingSource}`
      : '未检测到可执行的 codex CLI，可回退剪贴板中继或 API',
    checkedAt,
  };
}

export async function detectAntigravity(hub?: Hub): Promise<DetectedClientInfo> {
  const checkedAt = new Date().toISOString();
  const exeCandidates =
    process.platform === 'win32' && process.env.LOCALAPPDATA
      ? [path.join(process.env.LOCALAPPDATA, 'Programs', 'antigravity', 'Antigravity.exe')]
      : ['/usr/bin/antigravity', '/usr/local/bin/antigravity', '/opt/Antigravity/antigravity'];

  let executablePath: string | undefined;
  for (const c of exeCandidates) {
    if (fs.existsSync(c)) {
      executablePath = path.resolve(c);
      break;
    }
  }

  const agyHome = path.join(os.homedir(), '.gemini', 'antigravity');
  const mcpConfigPath = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
  const installed = Boolean(executablePath || fs.existsSync(agyHome));

  let mcpConfigured = false;
  if (fs.existsSync(mcpConfigPath)) {
    try {
      const raw = fs.readFileSync(mcpConfigPath, 'utf8');
      if (raw.trim()) {
        const parsed = JSON.parse(raw) as { mcpServers?: Record<string, unknown> };
        mcpConfigured = Boolean(parsed?.mcpServers?.['ai-combazation']);
      }
    } catch {
      mcpConfigured = false;
    }
  }

  const statusList = hub ? hub.getAgentStatuses() : [];
  const mcpAgents = hub
    ? hub.store.listAgents().filter((a) => a.adapter === 'mcp')
    : [];
  const anyMcpOnline =
    Boolean(statusList.find((s) => s.agentId === 'gemini-hydrogen')?.online) ||
    mcpAgents.some((a) => statusList.find((s) => s.agentId === a.id)?.online);

  const authStatus: DetectedClientInfo['authStatus'] = installed ? 'authenticated' : 'unknown';
  const authMethod = installed
    ? 'Antigravity 原生登录会话 (通过 MCP 协议双向通信)'
    : '未检测到 Antigravity 安装目录';

  return {
    id: 'antigravity',
    name: 'Antigravity (Gemini 4 Neon)',
    installed,
    executablePath,
    entryPath: mcpConfigPath,
    version: installed ? 'Desktop' : undefined,
    authStatus,
    authMethod,
    billingSource: 'Antigravity 内置模型额度 (MCP 调度)',
    defaultModel: 'Gemini 4',
    availableChannels: ['mcp', 'clipboard_relay', 'folder_bridge'],
    recommendedChannel: 'mcp',
    connected: anyMcpOnline || mcpConfigured,
    detail: anyMcpOnline
      ? 'MCP 实时在线 · 客户端已接入'
      : mcpConfigured
        ? '已写入 mcp_config.json（等待 Antigravity 重载/调用 MCP）'
        : installed
          ? '已检测到 Antigravity，点击「一键写入 MCP 配置」即可接入'
          : '未检测到本地 Antigravity 目录',
    checkedAt,
  };
}

export async function detectClaudeCli(configuredPath?: string): Promise<DetectedClientInfo> {
  const checkedAt = new Date().toISOString();
  const candidates: string[] = [];
  if (configuredPath?.trim()) candidates.push(configuredPath.trim());
  const fromPath = await whereCommand(process.platform === 'win32' ? 'claude.exe' : 'claude');
  candidates.push(...fromPath);
  if (process.platform === 'win32') {
    const fromCmd = await whereCommand('claude.cmd');
    candidates.push(...fromCmd);
    const appData = process.env.APPDATA || '';
    const localAppData = process.env.LOCALAPPDATA || '';
    if (appData) {
      candidates.push(path.join(appData, 'npm', 'claude.cmd'));
    }
    if (localAppData) {
      candidates.push(path.join(localAppData, 'Programs', 'claude', 'claude.exe'));
      candidates.push(path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'claude.exe'));
    }
  } else {
    candidates.push('/usr/local/bin/claude', path.join(os.homedir(), '.local', 'bin', 'claude'));
  }

  let foundExe: string | undefined;
  let version: string | undefined;
  const seen = new Set<string>();
  for (const cand of candidates) {
    if (!cand || !fs.existsSync(cand)) continue;
    const norm = path.resolve(cand);
    if (seen.has(norm)) continue;
    seen.add(norm);
    const res = await execCapture(norm, ['--version'], 3500);
    if (res.code === 0 && res.stdout) {
      foundExe = norm;
      version = res.stdout.split(/\r?\n/)[0]?.trim().slice(0, 80);
      break;
    }
  }

  if (!foundExe) {
    return {
      id: 'claude_cli',
      name: 'Claude Code CLI',
      installed: false,
      authStatus: 'unknown',
      availableChannels: ['cli'],
      recommendedChannel: 'cli',
      connected: false,
      detail: '未检测到本机 claude CLI。安装命令：npm install -g @anthropic-ai/claude-code（完成后请用户自行登录）。',
      checkedAt,
    };
  }

  // Strictly NEVER inspect, read, copy, or forward Claude login tokens or cookies.
  return {
    id: 'claude_cli',
    name: 'Claude Code CLI',
    installed: true,
    executablePath: foundExe,
    version,
    authStatus: 'unknown',
    authMethod: '由本机 Claude Code CLI 独立管理官方授权',
    billingSource: 'Claude Code 官方客户端独立计费',
    availableChannels: ['cli'],
    recommendedChannel: 'cli',
    connected: false,
    detail: `已检测到 Claude Code CLI${version ? ` (${version})` : ''}。本平台不读取任何登录令牌，实际授权由终端 CLI 管理。`,
    checkedAt,
  };
}

export function resolveClaudeDesktopConfigPath(): {
  configPath: string;
  source: 'msix' | 'roaming' | 'macos' | 'linux';
} {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || '';
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    if (localAppData) {
      const pkgsDir = path.join(localAppData, 'Packages');
      if (fs.existsSync(pkgsDir)) {
        try {
          const entries = fs.readdirSync(pkgsDir, { withFileTypes: true });
          const claudePkg = entries.find((e) => e.isDirectory() && /^Claude_/i.test(e.name));
          if (claudePkg) {
            return {
              configPath: path.join(pkgsDir, claudePkg.name, 'LocalCache', 'Roaming', 'Claude', 'claude_desktop_config.json'),
              source: 'msix',
            };
          }
        } catch {
          // Fallback to standard roaming path
        }
      }
    }
    return {
      configPath: path.join(appData, 'Claude', 'claude_desktop_config.json'),
      source: 'roaming',
    };
  }
  if (process.platform === 'darwin') {
    return {
      configPath: path.join(os.homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'),
      source: 'macos',
    };
  }
  return {
    configPath: path.join(os.homedir(), '.config', 'Claude', 'claude_desktop_config.json'),
    source: 'linux',
  };
}

export function buildClaudeMcpEntry(hubUrl: string, agentId: string): { command: string; args: string[] } {
  const isSea = process.env.AI_COMBAZATION_SEA === '1';
  const command = process.execPath;
  const baseArgs = isSea ? [] : [path.resolve(process.argv[1] || 'dist/bundle.cjs')];
  return {
    command,
    args: [...baseArgs, '--mcp-stdio', '--hub', hubUrl, '--agent', agentId, '--no-auto-start'],
  };
}

export function inspectClaudeDesktopMcpConfig(configPath?: string): {
  detectedConfigPath: string;
  source: 'msix' | 'roaming' | 'macos' | 'linux';
  exists: boolean;
  configured: boolean;
} {
  const resolved = configPath
    ? { configPath, source: 'roaming' as const }
    : resolveClaudeDesktopConfigPath();
  if (!fs.existsSync(resolved.configPath)) {
    return { detectedConfigPath: resolved.configPath, source: resolved.source, exists: false, configured: false };
  }
  try {
    const raw = fs.readFileSync(resolved.configPath, 'utf8').trim();
    if (!raw) {
      return { detectedConfigPath: resolved.configPath, source: resolved.source, exists: true, configured: false };
    }
    const parsed = JSON.parse(raw) as { mcpServers?: Record<string, unknown> };
    return {
      detectedConfigPath: resolved.configPath,
      source: resolved.source,
      exists: true,
      configured: Boolean(parsed?.mcpServers && parsed.mcpServers['ai-combazation']),
    };
  } catch {
    return { detectedConfigPath: resolved.configPath, source: resolved.source, exists: true, configured: false };
  }
}

export function writeClaudeDesktopMcpConfig(options: {
  hubUrl: string;
  agentId: string;
  target: 'desktop_global' | 'project_mcp';
  projectDir?: string;
  overrideConfigPath?: string;
}): {
  ok: true;
  targetPath: string;
  backupPath?: string;
  entry: { command: string; args: string[] };
  snippet: string;
  message: string;
} {
  const safeAgentId = (options.agentId || 'claude-code-local').trim() || 'claude-code-local';
  const safeHubUrl = (options.hubUrl || 'http://127.0.0.1:18765').trim().replace(/\/+$/, '');
  let targetPath = '';

  if (options.target === 'project_mcp') {
    const dir = (options.projectDir || '').trim();
    if (!dir) {
      throw new ValidationError('请先指定有效的项目根目录路径再写入 .mcp.json', 400, 'invalid_project_dir');
    }
    const resolvedDir = path.resolve(dir);
    if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
      throw new ValidationError(`项目目录不存在或不是文件夹：${resolvedDir}`, 400, 'invalid_project_dir');
    }
    targetPath = path.join(resolvedDir, '.mcp.json');
  } else {
    targetPath = options.overrideConfigPath
      ? path.resolve(options.overrideConfigPath)
      : resolveClaudeDesktopConfigPath().configPath;
  }

  let currentObj: { mcpServers?: Record<string, unknown>; [k: string]: unknown } = {};
  let backupPath: string | undefined;

  if (fs.existsSync(targetPath)) {
    const raw = fs.readFileSync(targetPath, 'utf8').trim();
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('Root JSON must be an object');
        }
        currentObj = parsed as typeof currentObj;
      } catch {
        throw new ValidationError(
          `现有配置文件不是合法 JSON，已拒绝覆盖以保护原数据：${targetPath}`,
          400,
          'invalid_mcp_json'
        );
      }
      const ts = new Date().toISOString().replace(/[:.]/g, '-');
      backupPath = `${targetPath}.bak-${ts}.json`;
      fs.writeFileSync(backupPath, raw, 'utf8');
    }
  } else {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const entry = buildClaudeMcpEntry(safeHubUrl, safeAgentId);
  currentObj.mcpServers =
    currentObj.mcpServers && typeof currentObj.mcpServers === 'object' && !Array.isArray(currentObj.mcpServers)
      ? currentObj.mcpServers
      : {};
  currentObj.mcpServers['ai-combazation'] = entry;

  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(currentObj, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, targetPath);

  const snippet = JSON.stringify({ mcpServers: { 'ai-combazation': entry } }, null, 2);
  const message =
    options.target === 'project_mcp'
      ? `已写入项目级 ${targetPath}，在 Claude Code 标签页打开该目录并允许 MCP 连接即可。`
      : `已写入 Claude 桌面版全局配置 ${targetPath}，请完全退出并重启 Claude 桌面版使其生效。`;

  return { ok: true, targetPath, backupPath, entry, snippet, message };
}

export function writeAntigravityMcpConfig(options: {
  hubUrl: string;
  agentId: string;
  overrideConfigPath?: string;
}): {
  ok: true;
  targetPath: string;
  backupPath?: string;
  entry: { command: string; args: string[] };
  snippet: string;
  message: string;
} {
  const safeAgentId = (options.agentId || 'gemini-hydrogen').trim() || 'gemini-hydrogen';
  const safeHubUrl = (options.hubUrl || 'http://127.0.0.1:18765').trim().replace(/\/+$/, '');
  const targetPath = options.overrideConfigPath
    ? path.resolve(options.overrideConfigPath)
    : path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');

  let currentObj: { mcpServers?: Record<string, unknown>; [k: string]: unknown } = {};
  let backupPath: string | undefined;

  if (fs.existsSync(targetPath)) {
    const raw = fs.readFileSync(targetPath, 'utf8').trim();
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('Root JSON must be an object');
        }
        currentObj = parsed as typeof currentObj;
      } catch {
        throw new ValidationError(
          `现有配置文件不是合法 JSON，已拒绝覆盖以保护原数据：${targetPath}`,
          400,
          'invalid_mcp_json'
        );
      }
      const ts = new Date().toISOString().replace(/[:.]/g, '-');
      backupPath = `${targetPath}.bak-${ts}.json`;
      fs.writeFileSync(backupPath, raw, 'utf8');
    }
  } else {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const entry = buildClaudeMcpEntry(safeHubUrl, safeAgentId);
  currentObj.mcpServers =
    currentObj.mcpServers && typeof currentObj.mcpServers === 'object' && !Array.isArray(currentObj.mcpServers)
      ? currentObj.mcpServers
      : {};
  currentObj.mcpServers['ai-combazation'] = entry;

  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(currentObj, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, targetPath);

  const snippet = JSON.stringify({ mcpServers: { 'ai-combazation': entry } }, null, 2);
  const message = `已写入 Antigravity 全局配置 ${targetPath}（已自动备份原文件），请在 Antigravity 中重新加载 MCP 服务即可生效。`;

  return { ok: true, targetPath, backupPath, entry, snippet, message };
}

export async function detectClaudeDesktop(): Promise<DetectedClientInfo> {
  const checkedAt = new Date().toISOString();
  const candidates: string[] = [];
  let msixPkgPath: string | undefined;
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || '';
    if (localAppData) {
      candidates.push(
        path.join(localAppData, 'AnthropicClaude', 'claude.exe'),
        path.join(localAppData, 'Programs', 'claude-desktop', 'Claude.exe')
      );
      const pkgsDir = path.join(localAppData, 'Packages');
      if (fs.existsSync(pkgsDir)) {
        try {
          const hit = fs
            .readdirSync(pkgsDir, { withFileTypes: true })
            .find((e) => e.isDirectory() && /^Claude_/i.test(e.name));
          if (hit) msixPkgPath = path.join(pkgsDir, hit.name);
        } catch {
          // ignore
        }
      }
    }
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Claude.app');
  }
  const foundPath = candidates.find((p) => p && fs.existsSync(p)) || msixPkgPath;
  const mcpInfo = inspectClaudeDesktopMcpConfig();
  return {
    id: 'claude_desktop',
    name: 'Claude Desktop (MCP)',
    installed: Boolean(foundPath || mcpInfo.exists),
    executablePath: foundPath,
    authStatus: 'unknown',
    authMethod: '由 Claude 桌面版独立管理授权（通过 MCP 配置文件连接 Hub）',
    availableChannels: ['mcp'],
    recommendedChannel: 'mcp',
    connected: mcpInfo.configured,
    entryPath: mcpInfo.detectedConfigPath,
    detail: mcpInfo.configured
      ? `已写入 Claude MCP 配置（${mcpInfo.detectedConfigPath}），重启 Claude 桌面版即可使用。`
      : foundPath
        ? `已检测到 Claude 桌面版（${foundPath}），可点击「一键写入 Claude 桌面版 MCP 配置」接入。`
        : '未在默认路径检测到 Claude 桌面版；仍可点击写入全局配置或项目 .mcp.json 接入。',
    checkedAt,
  };
}

export async function detectAllClients(hub?: Hub): Promise<DetectedClientInfo[]> {
  const codexAgent = hub?.store.getAgent('gpt-astra');
  const explicitCodex =
    codexAgent?.adapter === 'cli' && codexAgent.config.cliPreset === 'codex'
      ? codexAgent.config.cliCommand
      : undefined;
  const claudeAgent = hub?.store
    .listAgents()
    .find((a) => a.adapter === 'cli' && a.config.cliPreset === 'claude');
  const explicitClaude = claudeAgent?.config.cliCommand;

  const [dsh, codex, agy, claudeCli, claudeDesktop] = await Promise.all([
    detectDeepSeekHarness(),
    detectCodex(explicitCodex),
    detectAntigravity(hub),
    detectClaudeCli(explicitClaude),
    detectClaudeDesktop(),
  ]);
  return [dsh, codex, agy, claudeCli, claudeDesktop];
}

export async function applyOneClickClientConfig(
  hub: Hub,
  clientId: DetectedClientId,
  options: { hubUrl?: string; writeAntigravityMcpFile?: boolean; writeClaudeMcpFile?: boolean } = {}
): Promise<{ ok: boolean; message: string; agent?: AgentConfig; client: DetectedClientInfo }> {
  const clients = await detectAllClients(hub);
  const client = clients.find((c) => c.id === clientId);
  if (!client) {
    throw new Error(`Unknown client id: ${clientId}`);
  }

  if (clientId === 'deepseek-harness') {
    if (!client.installed || !client.entryPath || !client.nodePath) {
      return {
        ok: false,
        message: '未检测到本机 DeepSeek Harness CLI (dsh/lib/bin.js)，无法切换为原生 CLI。',
        client,
      };
    }
    const existing = hub.store.getAgent('deepseek-fish');
    const updated = hub.store.upsertAgent({
      id: 'deepseek-fish',
      name: existing?.name || '大肥鱼 DeepSeek-V4.1-Flash',
      role: existing?.role || '执行开发 (DeepSeek Harness)',
      color: existing?.color || '#f59e0b',
      avatar: existing?.avatar || '🐟',
      adapter: 'cli',
      systemPrompt:
        existing?.systemPrompt ||
        '你是执行开发“大肥鱼 DeepSeek-V4.1-Flash”，请直接根据任务要求在当前工作目录中编写/修改代码并运行自检。',
      config: {
        ...(existing?.config ?? {}),
        cliPreset: 'dsh',
        nodePath: client.nodePath,
        dshBinPath: client.entryPath,
        dshProvider: client.defaultProvider || 'deepseek-account',
        cliModel: existing?.config.cliModel || client.defaultModel || 'deepseek-flash',
        dshReasoningEffort: existing?.config.dshReasoningEffort || 'high',
        cliUseJsonEvents: true,
        cliTimeoutSec: existing?.config.cliTimeoutSec || 900,
      },
    });
    return {
      ok: true,
      message: `已一键配置「${updated.name}」为原生 DeepSeek Harness CLI (${client.defaultProvider})`,
      agent: updated,
      client,
    };
  }

  if (clientId === 'codex') {
    if (!client.installed || !client.executablePath) {
      return {
        ok: false,
        message: '未检测到本机可执行的 Codex CLI，无法切换为原生 CLI。',
        client,
      };
    }
    const existing = hub.store.getAgent('gpt-astra');
    const updated = hub.store.upsertAgent({
      id: 'gpt-astra',
      name: existing?.name || 'GPT 6.3 Astra',
      role: existing?.role || '严肃审计官 (Codex)',
      color: existing?.color || '#a855f7',
      avatar: existing?.avatar || '🛡️',
      adapter: 'cli',
      systemPrompt:
        existing?.systemPrompt ||
        '你是严肃严谨的审计官 GPT 6.3 Astra，只读检查当前工作目录中的真实代码改动、Git Diff 与测试结果。回复第一行必须严格为 [VERDICT: APPROVE] 或 [VERDICT: REJECT]。',
      config: {
        ...(existing?.config ?? {}),
        cliPreset: 'codex',
        cliCommand: client.executablePath,
        codexSandbox: existing?.config.codexSandbox || 'read-only',
        cliModel: existing?.config.cliModel || client.defaultModel || '',
        cliUseJsonEvents: true,
        cliTimeoutSec: existing?.config.cliTimeoutSec || 900,
      },
    });
    return {
      ok: true,
      message: `已一键配置「${updated.name}」为原生 Codex CLI (只读沙箱: ${updated.config.codexSandbox})`,
      agent: updated,
      client,
    };
  }

  if (clientId === 'claude_desktop') {
    const existing =
      hub.store.getAgent('claude-code-local') ||
      hub.store.listAgents().find((a) => a.adapter === 'mcp' && /claude/i.test(`${a.id} ${a.name}`));
    const updated = hub.store.upsertAgent({
      id: existing?.id || 'claude-code-local',
      name: existing?.name || 'Claude 桌面版 (MCP)',
      role: existing?.role || '架构师',
      color: existing?.color || '#d97757',
      avatar: existing?.avatar || 'CL',
      adapter: 'mcp',
      systemPrompt: existing?.systemPrompt || '',
      config: existing?.config ?? {},
    });
    if (options.writeClaudeMcpFile) {
      const wrote = writeClaudeDesktopMcpConfig({
        hubUrl: options.hubUrl || 'http://127.0.0.1:18765',
        agentId: updated.id,
        target: 'desktop_global',
      });
      return {
        ok: true,
        message: wrote.message,
        agent: updated,
        client: await detectClaudeDesktop(),
      };
    }
    return {
      ok: true,
      message: '已创建/确认 Claude 桌面版 (MCP) 成员，可一键写入全局配置或项目 .mcp.json。',
      agent: updated,
      client,
    };
  }

  const existing =
    hub.store.getAgent('gemini-hydrogen') ||
    hub.store.listAgents().find((a) => a.adapter === 'mcp');
  const updated = hub.store.upsertAgent({
    id: existing?.id || 'gemini-hydrogen',
    name: existing?.name || 'Gemini 4 Neon',
    role: existing?.role || 'MCP 外部协同端 (Antigravity)',
    color: existing?.color || '#38bdf8',
    avatar: existing?.avatar || 'G4',
    adapter: 'mcp',
    systemPrompt:
      existing?.systemPrompt ||
      '你是接入 Antigravity 的 AI 协同成员 Gemini 4 Neon，可根据工作流或团队指派独立担任统筹师、架构师或其他协同角色，并审查最终交付。',
    config: existing?.config ?? {},
  });

  if (options.writeAntigravityMcpFile) {
    const wrote = writeAntigravityMcpConfig({
      hubUrl: options.hubUrl || 'http://127.0.0.1:18765',
      agentId: updated.id,
    });
    return {
      ok: true,
      message: wrote.message,
      agent: updated,
      client: await detectAntigravity(hub),
    };
  }

  return {
    ok: true,
    message: '已确认 Gemini 4 Neon 使用 MCP 通道，请打开「Antigravity MCP 配置」或点击写入配置文件。',
    agent: updated,
    client,
  };
}
