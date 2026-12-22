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
  hubUrl: string;
  agentId: string;
  autoStartHub: boolean;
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
      case '--no-open': {
        args.noOpen = true;
        break;
      }
      case '--mcp-stdio': {
        args.mcpStdio = true;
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
    server = await startServer(hub, { host: args.host, port: args.port });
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
      server = await startServer(hub, { host: args.host, port: 0 });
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

  const shutdown = async () => {
    console.log('\n[hub] Shutting down...');
    hub.shutdown();
    await server.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  process.stderr.write(`[fatal] ${err instanceof Error ? err.stack || err.message : String(err)}\n`);
  process.exit(1);
});
