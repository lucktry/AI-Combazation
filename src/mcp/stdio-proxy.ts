import { spawn } from 'node:child_process';
import readline from 'node:readline';

export interface StdioProxyOptions {
  hubUrl: string;
  agentId: string;
  autoStartHub: boolean;
  dataDir?: string;
}

async function isHubHealthy(hubUrl: string): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(`${hubUrl}/api/health`, { signal: controller.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureHubRunning(options: StdioProxyOptions): Promise<void> {
  if (await isHubHealthy(options.hubUrl)) {
    return;
  }
  if (!options.autoStartHub) {
    throw new Error(`Hub at ${options.hubUrl} is unreachable and --no-auto-start-hub is set`);
  }

  let port = '18765';
  let host = '127.0.0.1';
  try {
    const parsed = new URL(options.hubUrl);
    host = parsed.hostname || '127.0.0.1';
    port = parsed.port || '18765';
  } catch {
    // Use defaults
  }

  const isSea = process.env.AI_COMBAZATION_SEA === '1';
  const args: string[] = [];
  if (!isSea && process.argv[1]) {
    args.push(process.argv[1]);
  }
  args.push('--host', host, '--port', port, '--no-open');
  if (options.dataDir) {
    args.push('--data-dir', options.dataDir);
  }

  process.stderr.write(`[mcp-stdio] Hub not detected at ${options.hubUrl}; starting background Hub...\n`);
  const child = spawn(process.execPath, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();

  for (let i = 0; i < 30; i += 1) {
    await new Promise((r) => setTimeout(r, 200));
    if (await isHubHealthy(options.hubUrl)) {
      process.stderr.write(`[mcp-stdio] Background Hub is ready at ${options.hubUrl}\n`);
      return;
    }
  }
  throw new Error(`Timed out waiting for background Hub at ${options.hubUrl}`);
}

export async function runMcpStdioProxy(options: StdioProxyOptions): Promise<void> {
  const hubBase = options.hubUrl.replace(/\/+$/, '');
  await ensureHubRunning({ ...options, hubUrl: hubBase });

  const mcpEndpoint = `${hubBase}/mcp?agent=${encodeURIComponent(options.agentId)}`;

  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  const handleLine = async (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    let reqId: string | number | null | undefined;
    try {
      const parsed = JSON.parse(trimmed) as { id?: string | number | null };
      reqId = parsed.id;
    } catch (err) {
      const errResp = {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32700,
          message: `Parse error: ${err instanceof Error ? err.message : String(err)}`,
        },
      };
      process.stdout.write(`${JSON.stringify(errResp)}\n`);
      return;
    }

    try {
      const res = await fetch(mcpEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: trimmed,
      });

      if (res.status === 202 || res.status === 204) {
        return;
      }

      const bodyText = await res.text();
      if (!bodyText.trim()) {
        return;
      }
      // Ensure single-line JSON-RPC response on stdout
      const normalized = JSON.stringify(JSON.parse(bodyText));
      process.stdout.write(`${normalized}\n`);
    } catch (err) {
      if (reqId !== undefined) {
        const errResp = {
          jsonrpc: '2.0',
          id: reqId ?? null,
          error: {
            code: -32000,
            message: `Hub forward error: ${err instanceof Error ? err.message : String(err)}`,
          },
        };
        process.stdout.write(`${JSON.stringify(errResp)}\n`);
      } else {
        process.stderr.write(`[mcp-stdio] Notification error: ${String(err)}\n`);
      }
    }
  };

  rl.on('line', (line) => {
    void handleLine(line);
  });

  await new Promise<void>((resolve) => {
    rl.on('close', () => resolve());
  });
}
