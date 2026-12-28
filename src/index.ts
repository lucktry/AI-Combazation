import { spawn } from 'node:child_process';
import { detectAllClients } from './detector';
import { Hub } from './hub';
import { runMcpStdioProxy } from './mcp/stdio-proxy';
import { recoverHumanGateRunsOnStartup } from './orchestrator';
import { startServer } from './server';
import { resolveDataDir, Store } from './store';

interface CliArgs {
  port: number;
  host: string;
  dataDir?: string;
  noOpen: boolean;
  mcpStdio: boolean;
  relayCli?: string;
  runId?: string;
  handoffId?: string;
  rev?: number;
  note?: string;
  verdict?: string;
  relayStatus?: string;
  timeoutSec?: number;
  hubUrl: string;
  agentId: string;
  autoStartHub: boolean;
  authToken?: string;
  help: boolean;
  version: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    port: 18765,
    host: '127.0.0.1',
    noOpen: false,
    mcpStdio: false,
    hubUrl: 'http://127.0.0.1:18765',
    agentId: 'mcp-caller',
    autoStartHub: true,
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    switch (token) {
      case '--port':
      case '-p': {
        const val = Number(argv[++i]);
        if (!Number.isNaN(val) && val >= 0) args.port = val;
        break;
      }
      case '--host': {
        args.host = argv[++i] || args.host;
        break;
      }
      case '--data-dir': {
        args.dataDir = argv[++i];
        break;
      }
      case '--no-open':
      case '--no-browser': {
        args.noOpen = true;
        break;
      }
      case '--mcp-stdio': {
        args.mcpStdio = true;
        break;
      }
      case '--relay-cli': {
        args.relayCli = argv[++i] || 'status';
        break;
      }
      case '--run': {
        args.runId = argv[++i];
        break;
      }
      case '--handoff': {
        args.handoffId = argv[++i];
        break;
      }
      case '--rev': {
        const rv = Number(argv[++i]);
        if (!Number.isNaN(rv)) args.rev = rv;
        break;
      }
      case '--note': {
        args.note = argv[++i];
        break;
      }
      case '--verdict': {
        args.verdict = argv[++i];
        break;
      }
      case '--status': {
        args.relayStatus = argv[++i];
        break;
      }
      case '--timeout': {
        const ts = Number(argv[++i]);
        if (!Number.isNaN(ts) && ts > 0) args.timeoutSec = ts;
        break;
      }
      case '--hub': {
        args.hubUrl = argv[++i] || args.hubUrl;
        break;
      }
      case '--agent': {
        args.agentId = argv[++i] || args.agentId;
        break;
      }
      case '--no-auto-start-hub': {
        args.autoStartHub = false;
        break;
      }
      case '--auth-token': {
        args.authToken = argv[++i];
        break;
      }
      case '--help':
      case '-h': {
        args.help = true;
        break;
      }
      case '--version':
      case '-v': {
        args.version = true;
        break;
      }
    }
  }

  if (process.env.AI_COMBAZATION_PORT) {
    const envPort = Number(process.env.AI_COMBAZATION_PORT);
    if (!Number.isNaN(envPort) && envPort >= 0) args.port = envPort;
  }
  if (!args.authToken && process.env.AI_COMBAZATION_API_TOKEN) {
    args.authToken = process.env.AI_COMBAZATION_API_TOKEN.trim();
  }

  return args;
}

function openBrowserUrl(url: string): void {
  try {
    if (process.platform === 'win32') {
      const child = spawn('cmd', ['/c', 'start', '""', url], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.unref();
    } else if (process.platform === 'darwin') {
      const child = spawn('open', [url], { detached: true, stdio: 'ignore' });
      child.unref();
    } else {
      const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
      child.unref();
    }
  } catch {
    // Ignore browser launch errors
  }
}

async function isExistingHubRunning(host: string, port: number): Promise<boolean> {
  if (port <= 0) return false;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 1500);
  try {
    const res = await fetch(`http://${host}:${port}/api/health`, {
      signal: ac.signal,
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean; app?: string };
    return Boolean(data?.ok && data?.app === 'ai-combazation');
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function printHelp(): void {
  console.log(`AI Combazation v2.0.0-p0 - Multi-Agent Communication & Orchestration Hub

Usage:
  ai-combazation [options]

Options:
  --port, -p <port>       HTTP/WS server port (default: 18765)
  --host <host>           Bind host (default: 127.0.0.1)
  --data-dir <path>       Custom config & runs directory (default: ~/.ai-combazation)
  --no-open               Do not automatically open the Web Dashboard in browser
  --mcp-stdio             Run in MCP stdio proxy mode (for Antigravity / Cursor / Claude)
  --hub <url>             Hub URL for --mcp-stdio mode (default: http://127.0.0.1:18765)
  --agent <id>            Caller identity ID in --mcp-stdio mode (default: mcp-caller)
  --no-auto-start-hub     Do not auto-start Hub when running --mcp-stdio
  --version, -v           Show version
  --help, -h              Show this help
`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  if (args.version) {
    console.log('2.0.0-p0');
    return;
  }
  if (args.help) {
    printHelp();
    return;
  }

  if (args.relayCli) {
    await runRelayCli(args);
    return;
  }

  if (args.mcpStdio) {
    await runMcpStdioProxy({
      hubUrl: args.hubUrl,
      agentId: args.agentId,
      autoStartHub: args.autoStartHub,
      dataDir: args.dataDir,
    });
    return;
  }

  if (args.port > 0 && (await isExistingHubRunning(args.host, args.port))) {
    const existingUrl = `http://${args.host}:${args.port}`;
    console.log('');
    console.log('  ============================================================');
    console.log(`   AI Combazation Hub 已在运行: ${existingUrl}`);
    console.log('   无需重复启动，正在为您直接打开 Web 工作台...');
    console.log('  ============================================================');
    console.log('');
    if (!args.noOpen) {
      openBrowserUrl(existingUrl);
      await new Promise((r) => setTimeout(r, 600));
    }
    return;
  }

  const dataDir = resolveDataDir(args.dataDir);
  const initialDetected = await detectAllClients();
  const store = new Store(dataDir, initialDetected);
  const hub = new Hub(store, initialDetected);
  await hub.refreshDetectedClients();
  recoverHumanGateRunsOnStartup(hub);

  let server;
  try {
    server = await startServer(hub, { host: args.host, port: args.port, authToken: args.authToken });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EADDRINUSE' && args.port > 0) {
      if (await isExistingHubRunning(args.host, args.port)) {
        const existingUrl = `http://${args.host}:${args.port}`;
        console.log(`[hub] 检测到已有实例运行在 ${existingUrl}，正在直接打开工作台...`);
        hub.shutdown();
        if (!args.noOpen) {
          openBrowserUrl(existingUrl);
          await new Promise((r) => setTimeout(r, 600));
        }
        return;
      }
      console.warn(`[hub] 端口 ${args.port} 已被其他程序占用，自动切换到可用端口...`);
      server = await startServer(hub, { host: args.host, port: 0, authToken: args.authToken });
    } else {
      throw err;
    }
  }

  console.log('');
  console.log('  ============================================================');
  console.log('   AI Combazation Hub v2.0.0-p0 已启动');
  console.log(`   Web 仪表盘:    ${server.url}`);
  console.log(`   Browser Bridge: ${server.url.replace(/^http/, 'ws')}/ws/bridge`);
  console.log(`   MCP Streamable: ${server.url}/mcp`);
  console.log(`   数据目录:      ${dataDir}`);
  console.log('  ============================================================');
  console.log('');

  if (!args.noOpen) {
    openBrowserUrl(server.url);
  }

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('\n[hub] Shutting down...');
    hub.shutdown();
    try {
      await server.close();
    } catch {
      // Ignore close race
    }
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

async function runRelayCli(args: CliArgs): Promise<void> {
  const base = args.hubUrl.replace(/\/+$/, '');
  const cmd = args.relayCli || 'status';
  const reqJson = async (urlPath: string, method = 'GET', body?: unknown) => {
    const res = await fetch(`${base}${urlPath}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data: unknown = text;
    try {
      data = JSON.parse(text);
    } catch {
      // Keep raw text
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${typeof data === 'string' ? data : JSON.stringify(data)}`);
    }
    return data;
  };

  if (cmd === 'status') {
    const q = args.agentId ? `?agentId=${encodeURIComponent(args.agentId)}` : '';
    const data = await reqJson(`/api/relays${q}`);
    console.log(JSON.stringify(data, null, 2));
    return;
  }
  if (cmd === 'wait') {
    const limitMs = Math.min(600, Math.max(1, args.timeoutSec || 60)) * 1000;
    const deadline = Date.now() + limitMs;
    const q = args.agentId ? `?agentId=${encodeURIComponent(args.agentId)}` : '';
    while (Date.now() < deadline) {
      const data = (await reqJson(`/api/relays${q}`)) as { items?: Array<{ handoff?: { status?: string } }> };
      const ready = (data.items || []).filter((x) =>
        ['waiting_client', 'ready', 'returned'].includes(x.handoff?.status || '')
      );
      if (ready.length > 0) {
        console.log(JSON.stringify({ ok: true, items: ready }, null, 2));
        return;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    console.log(JSON.stringify({ ok: true, timeout: true, items: [] }));
    return;
  }
  if (!args.runId || !args.handoffId) {
    throw new Error(`--relay-cli ${cmd} requires --run <runId> and --handoff <handoffId>`);
  }
  if (cmd === 'heartbeat') {
    const data = await reqJson(
      `/api/relays/${encodeURIComponent(args.runId)}/handoffs/${encodeURIComponent(args.handoffId)}/heartbeat`,
      'POST',
      { agentId: args.agentId }
    );
    console.log(JSON.stringify(data, null, 2));
    return;
  }
  if (cmd === 'claim') {
    const data = await reqJson(
      `/api/relays/${encodeURIComponent(args.runId)}/handoffs/${encodeURIComponent(args.handoffId)}/claim`,
      'POST',
      { agentId: args.agentId, expectedRev: args.rev }
    );
    console.log(JSON.stringify(data, null, 2));
    return;
  }
  if (cmd === 'submit') {
    const data = await reqJson(
      `/api/relays/${encodeURIComponent(args.runId)}/handoffs/${encodeURIComponent(args.handoffId)}/submit`,
      'POST',
      {
        agentId: args.agentId,
        expectedRev: args.rev,
        content: args.note || '',
        verdict: args.verdict,
        status: args.relayStatus || 'submitted',
      }
    );
    console.log(JSON.stringify(data, null, 2));
    return;
  }
  throw new Error(`Unknown --relay-cli command: ${cmd}`);
}

main().catch((err) => {
  process.stderr.write(`[fatal] ${err instanceof Error ? err.stack || err.message : String(err)}\n`);
  process.exit(1);
});
