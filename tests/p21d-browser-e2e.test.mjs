/**
 * P2.1-D End-to-End Headless Browser + Offline Standalone EXE + Graceful Shutdown Suite
 *
 * Covers P2_ROADMAP.md (lines 62–95) & Codex P2.1-D acceptance criteria:
 *  1. Standalone EXE offline static assets (0 external network requests, 0 console/page errors, 0 unexpected 4xx/5xx)
 *  2. From-zero visual canvas creation in headless browser:
 *       统筹拆解(role=coordinator) → 开发(dev, fixed) → 审计(audit, reject→dev maxRounds=2) → 人工确认(human_gate) → 交付(notify)
 *     verifying toolbar (version badge, zoom 50%-200%, fit, auto-layout, undo/redo, save, save-as, use-in-workbench),
 *     advanced node settings (modelOverride, reasoningEffortOverride, systemPromptOverride, placeholder insert & preview),
 *     edge handoff mechanism inspection, page reload persistence, workbench launch, actual executed member/role/model/
 *     reasoning/systemPrompt/prompt/feedback/round trace, Hub restart during human_gate wait, browser approval, and completion.
 *  3. Static graph validation interception: disconnected node, unbounded loop, missing/deleted member (0 console errors via HTTP 200 validate; strict HTTP 400 on save).
 *  4. Legacy steps-only template reverse-compilation into canvas & save round-trip.
 *  5. 4-layer role precedence (global → project → template → task/step) & cross-vendor coordinator/architect swap & dual-role.
 *  6. Legacy 4 built-in modes preserved cleanly in Workbench UI.
 *  7. Graceful Hub shutdown (hub.shutdown() / SIGTERM semantics) vs crash vs explicit abortRun():
 *     - unclaimed file_relay preserved & resumed cleanly
 *     - claimed working file_relay preserved -> failed (interrupted_unknown_outcome), never auto-resent
 *     - pending human_gate preserved & approvable after restart
 *     - explicit abortRun() still marks aborted & blocks late calls with 409
 *
 * Uses isolated temp --data-dir, ephemeral --port 0, mock CLI/API agents, zero foreground windows, zero paid calls.
 * Never touches ~/.ai-combazation, 18765, 18800, or --mcp-stdio.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const defaultExe =
  process.platform === 'win32'
    ? path.join(rootDir, 'dist', 'ai-combazation-v2.exe')
    : path.join(rootDir, 'dist', 'ai-combazation-v2');
const exePath = process.argv[2] ? path.resolve(process.argv[2]) : defaultExe;
const useBundleFallback = !fs.existsSync(exePath);

let passed = 0;
let failed = 0;

async function test(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    passed += 1;
    console.log(`PASS [${Date.now() - t0}ms] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL [${Date.now() - t0}ms] ${name}: ${err && err.stack ? err.stack : err}`);
  }
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rmDirSafe(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Ignore Windows cleanup locks
  }
}

async function apiJson(baseUrl, urlPath, init = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

function waitForUrl(proc, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for Hub URL:\n${out}`)), timeoutMs);
    const onData = (chunk) => {
      out += chunk.toString('utf8');
      const m = out.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Hub exited early (code=${code}):\n${out}`));
    });
  });
}

function spawnHub(dataDir, extraEnv = null) {
  const env = extraEnv ? { ...process.env, ...extraEnv } : process.env;
  if (!useBundleFallback) {
    return spawn(exePath, ['--port', '0', '--data-dir', dataDir, '--no-open'], {
      cwd: rootDir,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    });
  }
  return spawn(
    process.execPath,
    [path.join(rootDir, 'dist', 'bundle.cjs'), '--port', '0', '--data-dir', dataDir, '--no-open'],
    { cwd: rootDir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env }
  );
}

async function stopHub(proc, signal) {
  if (!proc || proc.exitCode !== null) return;
  try {
    if (signal) proc.kill(signal);
    else proc.kill();
  } catch {
    return;
  }
  await new Promise((resolve) => {
    const t = setTimeout(resolve, 4500);
    proc.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
  });
}

async function waitUntil(fn, label, timeoutMs = 15000, intervalMs = 120) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting for ${label}${lastErr ? `: ${lastErr.message}` : ''}`);
}

function findHeadlessBrowser() {
  const envBin = process.env.CHROME_BIN || process.env.EDGE_BIN;
  if (envBin && fs.existsSync(envBin)) return envBin;
  const candidates =
    process.platform === 'win32'
      ? [
          'C:/Program Files/Google/Chrome/Application/chrome.exe',
          'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
          'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
          'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
        ]
      : ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/microsoft-edge'];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

class HeadlessBrowser {
  constructor(binPath) {
    this.binPath = binPath;
    this.profileDir = makeTempDir('comb-p21d-chrome-');
    this.proc = null;
    this.ws = null;
    this.seq = 0;
    this.pending = new Map();
    this.consoleErrors = [];
    this.pageErrors = [];
    this.externalRequests = [];
    this.httpErrors = [];
    this.loadedAssets = new Map();
    this.allowedOrigin = '';
  }

  async launch(allowedOrigin) {
    this.allowedOrigin = allowedOrigin;
    this.proc = spawn(
      this.binPath,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--disable-extensions',
        '--disable-background-networking',
        '--disable-component-update',
        '--no-first-run',
        '--no-default-browser-check',
        '--window-size=1440,900',
        '--remote-debugging-port=0',
        `--user-data-dir=${this.profileDir}`,
        'about:blank',
      ],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
    );

    const browserWsUrl = await new Promise((resolve, reject) => {
      let errOut = '';
      const timer = setTimeout(() => reject(new Error(`Browser debug URL timeout:\n${errOut}`)), 15000);
      const onData = (chunk) => {
        errOut += chunk.toString('utf8');
        const m = errOut.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      };
      this.proc.stderr.on('data', onData);
      this.proc.stdout.on('data', onData);
      this.proc.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Browser exited early (code=${code}):\n${errOut}`));
      });
    });

    const debugPort = new URL(browserWsUrl).port;
    const targets = await waitUntil(async () => {
      const r = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      const list = await r.json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      return page || null;
    }, 'CDP page target');

    this.ws = new WebSocket(targets.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', (e) => reject(new Error(`CDP WS error: ${e.message || e}`)), { once: true });
    });

    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`CDP error ${msg.error.code}: ${msg.error.message}`));
        else resolve(msg.result);
        return;
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        this.consoleErrors.push(text);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const desc = msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || 'exception';
        this.pageErrors.push(desc);
      } else if (msg.method === 'Log.entryAdded' && msg.params?.entry?.level === 'error') {
        this.consoleErrors.push(`[Log] ${msg.params.entry.text} (${msg.params.entry.url || ''})`);
      } else if (msg.method === 'Network.requestWillBeSent') {
        const u = String(msg.params?.request?.url || '');
        if (
          u &&
          !u.startsWith('data:') &&
          !u.startsWith('about:') &&
          !u.startsWith('blob:') &&
          !u.startsWith('http://127.0.0.1:') &&
          !u.startsWith('ws://127.0.0.1:')
        ) {
          this.externalRequests.push(u);
        }
      } else if (msg.method === 'Network.responseReceived') {
        const r = msg.params?.response;
        if (r && typeof r.url === 'string') {
          this.loadedAssets.set(r.url, r.status);
          if (r.status >= 400) {
            this.httpErrors.push(`${r.status} ${r.url}`);
          }
        }
      }
    });

    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Network.enable');
    await this.send('Log.enable');
  }

  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout on ${method}`));
      }, 15000);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async goto(url) {
    await this.send('Page.navigate', { url });
    await waitUntil(
      () =>
        this.eval(
          `document.readyState === 'complete' && typeof window.appUI === 'object' && typeof window.createWorkflowCanvasController === 'function' && typeof window.aiAvatars === 'object'`
        ),
      'app scripts ready',
      15000,
      120
    );
  }

  async setViewport(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
  }

  async mouseMove(x, y, buttons = 0) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons });
  }

  async mouseDown(x, y, button = 'left') {
    const buttons = button === 'right' ? 2 : button === 'middle' ? 4 : 1;
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons, clickCount: 1 });
  }

  async mouseUp(x, y, button = 'left') {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1 });
  }

  async rightClick(x, y) {
    await this.mouseMove(x, y, 0);
    await this.mouseDown(x, y, 'right');
    await this.mouseUp(x, y, 'right');
  }

  async wheel(x, y, deltaY) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY });
  }

  async keyDown(key, code, windowsVirtualKeyCode, modifiers = 0) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, modifiers });
  }

  async keyUp(key, code, windowsVirtualKeyCode, modifiers = 0) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode, modifiers });
  }

  async pressKey(key, code, windowsVirtualKeyCode, modifiers = 0) {
    await this.keyDown(key, code, windowsVirtualKeyCode, modifiers);
    await this.keyUp(key, code, windowsVirtualKeyCode, modifiers);
  }

  async pressEscape() {
    await this.pressKey('Escape', 'Escape', 27);
  }

  async screenshot(outPath) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
  }

  async reload() {
    await this.send('Page.reload', { ignoreCache: true });
    await new Promise((r) => setTimeout(r, 300));
    await waitUntil(
      () => this.eval(`document.readyState === 'complete' && typeof window.appUI === 'object' && typeof window.createWorkflowCanvasController === 'function'`),
      'app scripts ready after reload',
      15000,
      120
    );
  }

  async eval(expr) {
    const res = await this.send('Runtime.evaluate', {
      expression: `(async () => { return (${expr}); })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'JS eval failed');
    }
    return res.result?.value;
  }

  async waitForSelector(selector, timeoutMs = 10000) {
    return waitUntil(
      () => this.eval(`Boolean(document.querySelector(${JSON.stringify(selector)}))`),
      `selector ${selector}`,
      timeoutMs,
      100
    );
  }

  async waitForText(text, timeoutMs = 10000) {
    return waitUntil(
      () => this.eval(`document.body.innerText.includes(${JSON.stringify(text)})`),
      `text "${text}"`,
      timeoutMs,
      120
    );
  }

  async close() {
    try {
      this.ws?.close();
    } catch {}
    if (this.proc && this.proc.exitCode === null) {
      try {
        this.proc.kill();
      } catch {}
      await new Promise((r) => {
        const t = setTimeout(r, 3000);
        this.proc.once('exit', () => {
          clearTimeout(t);
          r();
        });
      });
    }
    rmDirSafe(this.profileDir);
  }
}

function createMockOpenAiServer(traceLog) {
  let auditCalls = 0;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (req.url?.includes('/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'mock-coord-m1' }, { id: 'mock-aud-m3' }, { id: 'mock-vendor-m' }] }));
        return;
      }
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {}
      const msgs = Array.isArray(body.messages) ? body.messages : [];
      const sysMsg = msgs.find((m) => m.role === 'system')?.content || '';
      const userMsg = msgs.find((m) => m.role === 'user')?.content || '';
      const auth = String(req.headers.authorization || '');
      traceLog.push({
        kind: 'api',
        auth,
        model: body.model || '',
        reasoningEffort: body.reasoning_effort || '',
        systemPrompt: sysMsg,
        prompt: userMsg,
      });

      let reply = `API_REPLY model=${body.model} sys=${sysMsg.slice(0, 40)}`;
      if (userMsg.includes('汇总交付') || userMsg.includes('最终汇报')) {
        reply = `FINAL_DELIVERY_SUMMARY: 已收到上游结论 -> ${userMsg.slice(0, 260)}`;
      } else if (sysMsg.includes('SYS_COORD_STRICT') || userMsg.includes('请拆解需求')) {
        reply = 'COORD_PLAN_READY: 步骤1实现核心逻辑，步骤2完善错误处理。';
      } else if (sysMsg.includes('SYS_AUD_STRICT') || userMsg.includes('[VERDICT:')) {
        auditCalls += 1;
        if (auditCalls === 1) {
          reply = '[VERDICT: REJECT]\nFIX_TOKEN_R1: 首轮缺少边界错误处理，请退回开发补齐。';
        } else {
          reply = '[VERDICT: APPROVE]\n第二轮复验通过，代码与错误处理完整。';
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'chatcmpl-mock',
          choices: [{ message: { role: 'assistant', content: reply } }],
          usage: { prompt_tokens: 10, completion_tokens: 12, total_tokens: 22 },
        })
      );
    });
  });
  return {
    server,
    resetAudit: () => {
      auditCalls = 0;
    },
    listen: () =>
      new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          resolve(`http://127.0.0.1:${addr.port}/v1`);
        });
      }),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

function writeMockDshScript(dir, traceFile) {
  const scriptPath = path.join(dir, 'mock-dsh.cjs');
  fs.writeFileSync(
    scriptPath,
    `
const fs = require('fs');
const path = require('path');
const args = process.argv.slice(2);
let patchFile = '';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--patch') patchFile = args[i + 1] || '';
}
let model = '';
let reasoningEffort = '';
if (patchFile && fs.existsSync(patchFile)) {
  const txt = fs.readFileSync(patchFile, 'utf8');
  const mm = txt.match(/model:\\s*"([^"]+)"/);
  const rm = txt.match(/reasoningEffort:\\s*"([^"]+)"/);
  if (mm) model = mm[1];
  if (rm) reasoningEffort = rm[1];
}
let stdin = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (stdin += c));
process.stdin.on('end', () => {
  const hasFeedback = stdin.includes('FIX_TOKEN_R1');
  const revTag = hasFeedback ? 'DEV_R2_WITH_FIX_TOKEN_R1' : 'DEV_R1_INITIAL';
  fs.writeFileSync(path.join(process.cwd(), 'deliverable.txt'), revTag + '\\n', 'utf8');
  fs.appendFileSync(
    ${JSON.stringify(traceFile)},
    JSON.stringify({ kind: 'cli_dsh', model, reasoningEffort, prompt: stdin, cwd: process.cwd(), revTag }) + '\\n',
    'utf8'
  );
  const outText = revTag + ' model=' + model + ' effort=' + reasoningEffort;
  process.stdout.write(JSON.stringify({ type: 'text', text: outText }) + '\\n');
});
`,
    'utf8'
  );
  return scriptPath;
}

async function main() {
  const browserBin = findHeadlessBrowser();
  if (!browserBin) {
    throw new Error('No headless Chrome/Edge binary found (set CHROME_BIN or install Chrome/Edge)');
  }
  console.log(`[P2.1-D] Target binary: ${useBundleFallback ? 'dist/bundle.cjs (fallback)' : exePath}`);
  console.log(`[P2.1-D] Headless browser: ${browserBin}`);

  // --------------------------------------------------------------------------
  // Test 1: Headless browser full P2.1-D flow on standalone EXE
  //   - Offline asset check (0 external requests, 0 console/page/HTTP errors)
  //   - Blank canvas from-zero 5-node workflow build (coord -> dev -> audit[reject<=2] -> human_gate -> notify)
  //   - Toolbar checks (version badge, zoom 50%-200%, fit, autoLayout, undo/redo, save, save-as, use-in-workbench)
  //   - Advanced inspector checks (model, reasoningEffort, systemPrompt, placeholder insert & preview, edge mechanism)
  //   - Page reload persistence + workbench run + full trace verification
  //   - Hub restart during human_gate wait + UI approve + final delivery completion
  //   - Static graph error interception (disconnected, unbounded loop, missing member)
  //   - Legacy steps-only template reverse-compile round-trip in canvas
  //   - Legacy 4 built-in modes preserved in Workbench
  // --------------------------------------------------------------------------
  await test('Headless browser standalone EXE offline from-zero canvas -> save -> reload -> run -> reject/rework -> restart at human_gate -> approve -> complete', async () => {
    const dataDir = makeTempDir('comb-p21d-data-');
    const wsDir = makeTempDir('comb-p21d-ws-');
    const mockDir = makeTempDir('comb-p21d-mock-');
    const cliTraceFile = path.join(mockDir, 'cli-trace.jsonl');
    const apiTrace = [];
    const mockApi = createMockOpenAiServer(apiTrace);
    const mockApiBase = await mockApi.listen();
    const mockDshScript = writeMockDshScript(mockDir, cliTraceFile);

    let hubProc = spawnHub(dataDir);
    const browser = new HeadlessBrowser(browserBin);
    try {
      let baseUrl = await waitForUrl(hubProc);

      // Seed isolated mock members (non-Gemini cross-vendor API + mock CLI)
      const seedAgents = [
        {
          id: 'mock-coord',
          name: '模拟统筹师(VendorA)',
          role: '统筹师',
          adapter: 'api',
          systemPrompt: 'DEFAULT_COORD_SYS',
          config: { apiFormat: 'openai', apiBaseUrl: mockApiBase, apiKey: 'test-token-coord', model: 'coord-default', reasoningEffort: 'low' },
        },
        {
          id: 'mock-dev',
          name: '模拟开发(CLI)',
          role: '开发工程师',
          adapter: 'cli',
          systemPrompt: 'DEFAULT_DEV_SYS',
          config: { cliPreset: 'dsh', nodePath: process.execPath, dshBinPath: mockDshScript, cliModel: 'dev-default', dshReasoningEffort: 'low', cliTimeoutSec: 60 },
        },
        {
          id: 'mock-aud',
          name: '模拟审计(VendorB)',
          role: '代码审计员',
          adapter: 'api',
          systemPrompt: 'DEFAULT_AUD_SYS',
          config: { apiFormat: 'openai', apiBaseUrl: mockApiBase, apiKey: 'test-token-aud', model: 'aud-default', reasoningEffort: 'low' },
        },
      ];
      for (const ag of seedAgents) {
        const r = await apiJson(baseUrl, '/api/agents', { method: 'POST', body: JSON.stringify(ag) });
        assert.ok(r.status === 200 || r.status === 201, `seed agent ${ag.id}: ${JSON.stringify(r.data)}`);
      }

      // Bind global default coordinator role to mock-coord (non-Gemini!)
      const setRes = await apiJson(baseUrl, '/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          defaultRoles: {
            coordinator: 'mock-coord',
            architect: 'mock-aud',
            developer: 'mock-dev',
            auditor: 'mock-aud',
            reviewer: 'mock-aud',
          },
        }),
      });
      assert.equal(setRes.status, 200, `update defaultRoles: ${JSON.stringify(setRes.data)}`);

      // Verify honest credential storage wording (no false "加密")
      const stateRes = await apiJson(baseUrl, '/api/state');
      const coordStatus = (stateRes.data.statuses || []).find((s) => s.agentId === 'mock-coord');
      assert.ok(
        coordStatus &&
          !String(coordStatus.authSummary || '').includes('已加密') &&
          !String(coordStatus.authSummary || '').includes('后端加密'),
        `authSummary must not falsely claim encrypted: ${coordStatus?.authSummary}`
      );

      // Launch headless browser and load standalone EXE UI offline
      await browser.launch(baseUrl);
      await browser.goto(baseUrl);

      // Verify embedded assets loaded 200 & 0 external requests
      assert.equal(browser.externalRequests.length, 0, `External requests detected: ${browser.externalRequests.join(', ')}`);
      const assetUrls = Array.from(browser.loadedAssets.keys());
      assert.ok(assetUrls.some((u) => new URL(u).pathname === '/app.js' && browser.loadedAssets.get(u) === 200), `app.js must load 200 (got ${assetUrls.join(', ')})`);
      assert.ok(assetUrls.some((u) => new URL(u).pathname === '/ai-avatars.js' && browser.loadedAssets.get(u) === 200), 'ai-avatars.js must load 200');
      assert.ok(assetUrls.some((u) => new URL(u).pathname === '/workflow-canvas.js' && browser.loadedAssets.get(u) === 200), 'workflow-canvas.js must load 200');
      assert.ok(assetUrls.some((u) => new URL(u).pathname === '/styles.css' && browser.loadedAssets.get(u) === 200), 'styles.css must load 200');

      // Check legacy 4 built-in modes exist on Home workbench
      const modeCheck = await browser.eval(`(() => {
        const text = document.body.innerText;
        return {
          hasDevAudit: text.includes('自动开发') || text.includes('开发'),
          hasRoundtable: text.includes('AI 群聊') || text.includes('圆桌'),
          hasReview: text.includes('审查'),
          hasSingle: text.includes('单 AI'),
        };
      })()`);
      assert.ok(modeCheck.hasDevAudit && modeCheck.hasRoundtable && modeCheck.hasReview && modeCheck.hasSingle, `Legacy 4 modes missing: ${JSON.stringify(modeCheck)}`);

      // Navigate to Workflows view and click "空白画布自己拼" (blank canvas)
      await browser.eval(`window.location.hash = '#/workflows'`);
      await browser.waitForSelector('#createCanvasWorkflowBtn');
      await browser.eval(`Array.from(document.querySelectorAll('.wf-quickstart-card')).find(b => b.innerText.includes('空白画布')).click()`);
      await browser.waitForSelector('#wfcOverlayRoot');
      // Wait for live /api/pipelines/validate (must be HTTP 200 — ZERO 400 console errors!)
      await new Promise((r) => setTimeout(r, 450));
      assert.equal(browser.httpErrors.length, 0, `Blank canvas must NOT trigger HTTP 400 errors: ${browser.httpErrors.join('; ')}`);

      // Build 5-node workflow from scratch in canvas UI:
      // 1) 统筹拆解 (work, role=coordinator, modelOverride=mock-coord-m1, reasoning=high, sysPrompt=SYS_COORD_STRICT)
      // 2) 开发实现 (work, fixed=mock-dev, modelOverride=mock-dev-m2, reasoning=medium, sysPrompt=SYS_DEV_STRICT)
      // 3) 复验审计 (audit, fixed=mock-aud, modelOverride=mock-aud-m3, reasoning=xhigh, sysPrompt=SYS_AUD_STRICT, reject->开发实现, maxRounds=2)
      // 4) 人工确认 (human_gate, reject->开发实现, maxRounds=2)
      // 5) 最终交付 (notify, fixed=mock-coord)
      await browser.eval(`(() => {
        const setVal = (sel, val, evName = 'input') => {
          const el = document.querySelector(sel);
          if (!el) throw new Error('Missing element ' + sel);
          el.value = val;
          el.dispatchEvent(new Event(evName, { bubbles: true }));
        };
        setVal('#wfcNameInput', 'P2.1-D 全链路画布流程');

        // 1. Add work node: 统筹拆解 (role=coordinator)
        window.workflowCanvas.addNode('work');
        let nodes = Array.from(document.querySelectorAll('.wfc-node')).map(el => el.dataset.nodeId);
        const coordId = nodes.find(id => id.startsWith('work'));
        setVal('#wfcInspector input[placeholder*="写代码"]', '统筹拆解');
        setVal('#wfcInspector select[onchange*="bindingMode"]', 'role', 'change');
        setVal('#wfcInspector select[data-field="roleSlot"]', 'coordinator', 'change');
        setVal('#wfcInspector textarea[data-field="promptTemplate"]', '请拆解需求：');
        window.workflowCanvas.insertPlaceholder(coordId, '{{input}}');
        setVal('#wfcInspector input[data-field="modelOverride"]', 'mock-coord-m1');
        setVal('#wfcInspector select[data-field="reasoningEffortOverride"]', 'high', 'change');
        setVal('#wfcInspector textarea[data-field="systemPromptOverride"]', 'SYS_COORD_STRICT');

        // 2. Add work node: 开发实现 (fixed=mock-dev)
        window.workflowCanvas.addNode('work');
        nodes = Array.from(document.querySelectorAll('.wfc-node')).map(el => el.dataset.nodeId);
        const devId = nodes.filter(id => id.startsWith('work'))[1];
        setVal('#wfcInspector input[placeholder*="写代码"]', '开发实现');
        setVal('#wfcInspector select[onchange*="bindingMode"]', 'fixed', 'change');
        setVal('#wfcInspector select[data-field="agentId"]', 'mock-dev', 'change');
        setVal('#wfcInspector textarea[data-field="promptTemplate"]', '按方案实现：\\n{{prev_output}}\\n{{#if last_audit}}\\n审计反馈：{{last_audit}}\\n{{/if}}');
        setVal('#wfcInspector input[data-field="modelOverride"]', 'mock-dev-m2');
        setVal('#wfcInspector select[data-field="reasoningEffortOverride"]', 'medium', 'change');
        setVal('#wfcInspector textarea[data-field="systemPromptOverride"]', 'SYS_DEV_STRICT');

        // 3. Add audit node: 复验审计 (fixed=mock-aud, reject -> devId, maxRounds=2)
        window.workflowCanvas.addNode('audit');
        setVal('#wfcInspector input[placeholder*="写代码"]', '复验审计');
        setVal('#wfcInspector select[onchange*="bindingMode"]', 'fixed', 'change');
        setVal('#wfcInspector select[data-field="agentId"]', 'mock-aud', 'change');
        setVal('#wfcInspector select[data-field="rejectTarget"]', devId, 'change');
        setVal('#wfcInspector input[data-field="maxRounds"]', '2', 'change');
        setVal('#wfcInspector input[data-field="modelOverride"]', 'mock-aud-m3');
        setVal('#wfcInspector select[data-field="reasoningEffortOverride"]', 'xhigh', 'change');
        setVal('#wfcInspector textarea[data-field="systemPromptOverride"]', 'SYS_AUD_STRICT');

        // 4. Add human_gate: 人工确认 (reject -> devId, maxRounds=2)
        window.workflowCanvas.addNode('human_gate');
        setVal('#wfcInspector input[placeholder*="写代码"]', '人工确认');
        setVal('#wfcInspector textarea[data-field="promptTemplate"]', '确认两轮开发与审计成果');
        setVal('#wfcInspector select[data-field="rejectTarget"]', devId, 'change');

        // 5. Add notify node: 最终交付 (fixed=mock-coord)
        window.workflowCanvas.addNode('notify');
        setVal('#wfcInspector input[placeholder*="写代码"]', '最终交付');
        setVal('#wfcInspector select[onchange*="bindingMode"]', 'fixed', 'change');
        setVal('#wfcInspector select[data-field="agentId"]', 'mock-coord', 'change');
        setVal('#wfcInspector textarea[data-field="promptTemplate"]', '汇总交付：\\n{{prev_output}}');
      })()`);

      // Test prompt live preview, zoom (up to 200%), fitView, autoLayout, undo/redo, and edge click mechanism
      await browser.eval(`window.workflowCanvas.previewPrompt(Array.from(document.querySelectorAll('.wfc-node')).find(n => n.dataset.nodeId.startsWith('notify')).dataset.nodeId)`);
      await waitUntil(() => browser.eval(`document.getElementById('wfcPromptPreviewBox')?.innerText?.includes('示例上一步产出摘要')`), 'prompt preview rendered');

      await browser.eval(`(() => {
        window.workflowCanvas.zoomBy(1.0); // 200%
        if (!document.querySelector('.wfc-float-bar').innerText.includes('200%')) throw new Error('Zoom 200% failed');
        window.workflowCanvas.fitView();
        window.workflowCanvas.autoLayout();
        window.workflowCanvas.undo();
        window.workflowCanvas.redo();
        const firstEdge = document.querySelector('.wfc-edge');
        if (!firstEdge) throw new Error('No SVG edge rendered');
        window.workflowCanvas.selectEdge(firstEdge.dataset.edgeId);
      })()`);
      const edgeText = await browser.eval(`document.getElementById('wfcInspector')?.innerText || ''`);
      assert.ok(edgeText.includes('共享文件协作协议'), 'Clicking edge must display shared-file handoff mechanism');

      // Wait for validation badge -> 校验通过（5 步）
      await waitUntil(
        () => browser.eval(`document.getElementById('wfcValidateBadge')?.innerText?.includes('校验通过（5 步）')`),
        'canvas validation pass 5 steps'
      );

      // Verify UI live validation catches disconnected node without HTTP 400 console errors, then undo restores valid
      await browser.eval(`(() => {
        const edge = document.querySelector('.wfc-edge.forward');
        if (!edge) throw new Error('Missing forward edge');
        window.workflowCanvas.deleteEdge(edge.dataset.edgeId);
      })()`);
      await waitUntil(
        () => browser.eval(`document.getElementById('wfcValidateBadge')?.innerText?.includes('待修正') && !document.getElementById('wfcValidationBox')?.classList.contains('hidden')`),
        'canvas live validation flags disconnected node'
      );
      assert.equal(browser.httpErrors.length, 0, `Live disconnected-node validation must not emit HTTP 400: ${browser.httpErrors.join('; ')}`);
      await browser.eval(`window.workflowCanvas.undo()`);
      await waitUntil(
        () => browser.eval(`document.getElementById('wfcValidateBadge')?.innerText?.includes('校验通过（5 步）')`),
        'undo restores valid 5-step canvas'
      );

      // Save workflow from canvas toolbar
      await browser.eval(`document.getElementById('wfcSaveBtn').click()`);
      await waitUntil(() => browser.eval(`!document.getElementById('wfcOverlayRoot')`), 'canvas overlay closed after save');

      // Reload page to verify disk persistence
      await browser.reload();
      await browser.eval(`window.location.hash = '#/workflows'`);
      await browser.waitForText('P2.1-D 全链路画布流程');

      // Re-open saved workflow in canvas to verify v1 badge & round-trip of advanced fields + "在工作台使用"
      const savedPlId = await browser.eval(`(() => {
        const pl = window.__testGetPipelines ? null : null;
        return fetch('/api/pipelines').then(r => r.json()).then(d => d.pipelines.find(p => p.name === 'P2.1-D 全链路画布流程')?.id);
      })()`);
      assert.ok(savedPlId, 'Saved workflow must exist via /api/pipelines after reload');

      await browser.eval(`window.appUI.openCanvasEditor(${JSON.stringify(savedPlId)})`);
      await browser.waitForSelector('#wfcVersionBadge');
      const vBadge = await browser.eval(`document.getElementById('wfcVersionBadge')?.innerText`);
      assert.equal(vBadge, 'v1', 'Version badge must show v1');
      assert.ok(await browser.eval(`Boolean(document.getElementById('wfcSaveAsBtn'))`), 'Save-as button must appear when editing');

      // Verify advanced fields survived reload on node 1 (coord)
      await browser.eval(`window.workflowCanvas.selectNode(Array.from(document.querySelectorAll('.wfc-node')).find(n => n.dataset.nodeId.startsWith('work')).dataset.nodeId)`);
      const coordRoundTrip = await browser.eval(`({
        model: document.querySelector('#wfcInspector input[data-field="modelOverride"]')?.value,
        effort: document.querySelector('#wfcInspector select[data-field="reasoningEffortOverride"]')?.value,
        sys: document.querySelector('#wfcInspector textarea[data-field="systemPromptOverride"]')?.value,
        role: document.querySelector('#wfcInspector select[data-field="roleSlot"]')?.value,
      })`);
      assert.deepEqual(coordRoundTrip, {
        model: 'mock-coord-m1',
        effort: 'high',
        sys: 'SYS_COORD_STRICT',
        role: 'coordinator',
      });

      // Click "保存并在工作台使用"
      await browser.eval(`document.getElementById('wfcSaveAndUseBtn').click()`);
      await waitUntil(() => browser.eval(`!document.getElementById('wfcOverlayRoot')`), 'overlay closed on save-and-use');
      await waitUntil(() => browser.eval(`document.body.innerText.includes('P2.1-D 全链路画布流程')`), 'workbench shows selected workflow');

      // Start the run from the real Workbench UI (#homePrompt + workspace path + #startTaskBtn)
      await browser.eval(`(() => {
        const ta = document.getElementById('homePrompt');
        if (!ta) throw new Error('Missing #homePrompt');
        ta.value = '实现 P2.1-D 五步闭环验证任务';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        window.appUI.toggleDirectPathInput();
      })()`);
      await browser.waitForSelector('#directWorkspaceInput');
      await browser.eval(`(async () => {
        const inp = document.getElementById('directWorkspaceInput');
        inp.value = ${JSON.stringify(wsDir)};
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        await window.appUI.applyDirectWorkspacePath();
      })()`);
      await waitUntil(
        () => browser.eval(`Boolean(document.getElementById('startTaskBtn') && !document.getElementById('startTaskBtn').disabled)`),
        'startTaskBtn enabled'
      );
      await browser.eval(`document.getElementById('startTaskBtn').click()`);
      const startedRunId = await waitUntil(async () => {
        const hash = await browser.eval(`window.location.hash`);
        const m = String(hash || '').match(/^#\/run\/([^/?]+)/);
        return m ? decodeURIComponent(m[1]) : null;
      }, 'workbench navigated to #/run/<runId>');

      // Wait until run reaches human_gate (waiting_input) after 1 reject + rework round 2 + approve
      const gateRun = await waitUntil(async () => {
        const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(startedRunId)}`);
        const run = r.data.run;
        return run && run.status === 'waiting_input' && run.waitingSource === 'human_gate' ? run : null;
      }, 'run reaches human_gate waiting_input', 20000);

      assert.equal(gateRun.round, 2, `Expected round 2 after 1 reject+rework, got ${gateRun.round}`);
      assert.ok(fs.existsSync(path.join(wsDir, 'deliverable.txt')), 'deliverable.txt must be written by mock-dev');
      assert.ok(fs.readFileSync(path.join(wsDir, 'deliverable.txt'), 'utf8').includes('DEV_R2_WITH_FIX_TOKEN_R1'), 'round 2 dev must have received FIX_TOKEN_R1');

      // Verify full executed trace (member, role, model, reasoningEffort, systemPrompt, prompt, feedback)
      const cliTrace = fs
        .readFileSync(cliTraceFile, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l));
      assert.equal(cliTrace.length, 2, `Expected 2 dev executions (R1 + R2), got ${cliTrace.length}`);
      assert.equal(cliTrace[0].model, 'mock-dev-m2');
      assert.equal(cliTrace[0].reasoningEffort, 'medium');
      assert.ok(cliTrace[0].prompt.includes('SYS_DEV_STRICT'));
      assert.ok(cliTrace[0].prompt.includes('COORD_PLAN_READY'));
      assert.ok(cliTrace[1].prompt.includes('FIX_TOKEN_R1'));

      const coordCall = apiTrace.find((t) => t.systemPrompt.includes('SYS_COORD_STRICT'));
      assert.ok(coordCall, 'coordinator step must have executed with SYS_COORD_STRICT');
      assert.equal(coordCall.model, 'mock-coord-m1');
      assert.equal(coordCall.reasoningEffort, 'high');

      const audCalls = apiTrace.filter((t) => t.systemPrompt.includes('SYS_AUD_STRICT'));
      assert.equal(audCalls.length, 2, `Expected 2 audit executions, got ${audCalls.length}`);
      assert.equal(audCalls[0].model, 'mock-aud-m3');
      assert.equal(audCalls[0].reasoningEffort, 'xhigh');

      // Restart Hub while paused at human_gate -> reload browser -> approve from UI!
      await stopHub(hubProc);
      hubProc = spawnHub(dataDir);
      baseUrl = await waitForUrl(hubProc);
      await browser.goto(`${baseUrl}/#/run/${encodeURIComponent(startedRunId)}`);
      await browser.waitForText('人工确认');

      // Approve gate in browser with human note
      await browser.eval(`(async () => {
        const noteEl = document.querySelector('#humanGateNoteInput, textarea[id*="GateNote"], textarea[placeholder*="批注"]');
        if (noteEl) {
          noteEl.value = 'HUMAN_OK_NOTE';
          noteEl.dispatchEvent(new Event('input', { bubbles: true }));
        }
        const approveBtn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('批准') && !b.disabled);
        if (!approveBtn) throw new Error('Approve button not found on human_gate card');
        approveBtn.click();
      })()`);

      // Wait for notify step to complete the run
      const doneRun = await waitUntil(async () => {
        const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(startedRunId)}`);
        const run = r.data.run;
        return run && run.status === 'completed' ? run : null;
      }, 'run completed after human_gate approve', 15000);

      assert.equal(doneRun.round, 2);
      assert.ok(String(doneRun.finalOutput || '').includes('FINAL_DELIVERY_SUMMARY'), 'notify finalOutput must be recorded');
      const notifyCall = apiTrace[apiTrace.length - 1];
      assert.ok(notifyCall.prompt.includes('HUMAN_OK_NOTE'), 'notify step must receive human approval note');

      // Static error interception checks: disconnected node, unbounded loop, missing member
      const badDisconnected = await apiJson(baseUrl, '/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          name: '断线图',
          purpose: 'custom',
          graph: {
            schemaVersion: 1,
            nodes: [
              { id: '__start__', kind: 'start', name: '开始', position: { x: 0, y: 0 } },
              { id: 'w1', kind: 'work', name: '孤立步', position: { x: 200, y: 0 }, agentId: 'mock-dev', bindingMode: 'fixed', promptTemplate: '{{input}}' },
              { id: '__end__', kind: 'end', name: '结束', position: { x: 400, y: 0 } },
            ],
            edges: [{ id: 'e0', source: '__start__', sourcePort: 'out', target: '__end__', targetPort: 'in' }],
          },
        }),
      });
      assert.equal(badDisconnected.status, 400, 'Disconnected node must be rejected 400');

      const badUnboundedLoop = await apiJson(baseUrl, '/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          name: '无上限回路图',
          purpose: 'custom',
          graph: {
            schemaVersion: 1,
            nodes: [
              { id: '__start__', kind: 'start', name: '开始', position: { x: 0, y: 0 } },
              { id: 'w1', kind: 'work', name: 'A', position: { x: 200, y: 0 }, agentId: 'mock-dev', bindingMode: 'fixed', promptTemplate: '{{input}}' },
              { id: 'w2', kind: 'work', name: 'B', position: { x: 400, y: 0 }, agentId: 'mock-coord', bindingMode: 'fixed', promptTemplate: '{{prev_output}}' },
              { id: '__end__', kind: 'end', name: '结束', position: { x: 600, y: 0 } },
            ],
            edges: [
              { id: 'e0', source: '__start__', sourcePort: 'out', target: 'w1', targetPort: 'in' },
              { id: 'e1', source: 'w1', sourcePort: 'out', target: 'w2', targetPort: 'in' },
              { id: 'e2', source: 'w2', sourcePort: 'out', target: 'w1', targetPort: 'in' },
            ],
          },
        }),
      });
      assert.equal(badUnboundedLoop.status, 400, 'Unbounded cycle must be rejected 400');

      const badMissingAgent = await apiJson(baseUrl, '/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          name: '缺成员图',
          purpose: 'custom',
          graph: {
            schemaVersion: 1,
            nodes: [
              { id: '__start__', kind: 'start', name: '开始', position: { x: 0, y: 0 } },
              { id: 'w1', kind: 'work', name: '缺失步', position: { x: 200, y: 0 }, agentId: 'non-existent-agent', bindingMode: 'fixed', promptTemplate: '{{input}}' },
              { id: '__end__', kind: 'end', name: '结束', position: { x: 400, y: 0 } },
            ],
            edges: [
              { id: 'e0', source: '__start__', sourcePort: 'out', target: 'w1', targetPort: 'in' },
              { id: 'e1', source: 'w1', sourcePort: 'out', target: '__end__', targetPort: 'in' },
            ],
          },
        }),
      });
      assert.equal(badMissingAgent.status, 400, 'Missing member must be rejected 400');

      // Legacy steps-only template reverse-compilation into canvas & save round-trip
      const legacyCreate = await apiJson(baseUrl, '/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          name: '历史线性模板',
          purpose: 'custom',
          defaultMaxRounds: 2,
          steps: [
            { id: 'plan', name: '方案', stepType: 'work', agentId: 'mock-coord', promptTemplate: '方案: {{input}}' },
            { id: 'impl', name: '开发', stepType: 'work', agentId: 'mock-dev', promptTemplate: '开发: {{prev_output}}' },
          ],
        }),
      });
      assert.ok(legacyCreate.status === 200 || legacyCreate.status === 201);
      const legacyId = legacyCreate.data.pipeline.id;

      await browser.goto(`${baseUrl}/#/workflows`);
      await browser.waitForText('历史线性模板');
      await browser.eval(`window.appUI.openCanvasEditor(${JSON.stringify(legacyId)})`);
      await browser.waitForSelector('#wfcOverlayRoot');
      await waitUntil(
        () => browser.eval(`document.getElementById('wfcValidateBadge')?.innerText?.includes('校验通过（2 步）')`),
        'legacy template decompiled into 2-step canvas'
      );
      await browser.eval(`document.getElementById('wfcSaveBtn').click()`);
      await waitUntil(() => browser.eval(`!document.getElementById('wfcOverlayRoot')`), 'legacy canvas saved');

      // Final check: ZERO browser console errors, ZERO page errors, ZERO external requests, ZERO unexpected HTTP errors
      assert.equal(browser.consoleErrors.length, 0, `Browser console errors: ${browser.consoleErrors.join('; ')}`);
      assert.equal(browser.pageErrors.length, 0, `Browser page errors: ${browser.pageErrors.join('; ')}`);
      assert.equal(browser.externalRequests.length, 0, `External requests: ${browser.externalRequests.join('; ')}`);
      assert.equal(browser.httpErrors.length, 0, `Unexpected browser HTTP >=400 errors: ${browser.httpErrors.join('; ')}`);
    } finally {
      await browser.close();
      await stopHub(hubProc);
      await mockApi.close();
      rmDirSafe(dataDir);
      rmDirSafe(wsDir);
      rmDirSafe(mockDir);
    }
  });

  // --------------------------------------------------------------------------
  // Test 2: 4-layer role override precedence + cross-vendor coordinator/architect swap & dual-role
  // --------------------------------------------------------------------------
  await test('4-layer role override precedence (global -> project -> template -> task/step) and cross-vendor swap/dual-role', async () => {
    const dataDir = makeTempDir('comb-p21d-roles-');
    const wsDir = makeTempDir('comb-p21d-rws-');
    const apiTrace = [];
    const mockApi = createMockOpenAiServer(apiTrace);
    const mockApiBase = await mockApi.listen();
    const hubProc = spawnHub(dataDir);
    try {
      const baseUrl = await waitForUrl(hubProc);
      const makeVendor = (id, name) =>
        apiJson(baseUrl, '/api/agents', {
          method: 'POST',
          body: JSON.stringify({
            id,
            name,
            role: '通用专家',
            adapter: 'api',
            config: { apiFormat: 'openai', apiBaseUrl: mockApiBase, apiKey: `tok-${id}`, model: `m-${id}` },
          }),
        });
      for (const [id, name] of [
        ['vendor-a', '厂商A'],
        ['vendor-b', '厂商B'],
        ['vendor-c', '厂商C'],
        ['vendor-d', '厂商D'],
      ]) {
        const r = await makeVendor(id, name);
        assert.ok(r.status === 200 || r.status === 201);
      }

      // Layer 1: Global default -> vendor-a (coord), vendor-b (arch)
      await apiJson(baseUrl, '/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ defaultRoles: { coordinator: 'vendor-a', architect: 'vendor-b' } }),
      });

      // Layer 2: Project default -> vendor-b (coord), vendor-c (arch)
      const proj = await apiJson(baseUrl, '/api/projects', {
        method: 'POST',
        body: JSON.stringify({ name: '角色测试项目', path: wsDir, defaultRoles: { coordinator: 'vendor-b', architect: 'vendor-c' } }),
      });
      assert.ok(proj.status === 200 || proj.status === 201);
      const projectId = proj.data.project.id;

      // Role-bound pipeline (coordinator -> architect)
      const pl = await apiJson(baseUrl, '/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          name: '角色四级覆盖测试',
          purpose: 'custom',
          steps: [
            { id: 'coord', name: '统筹', stepType: 'work', agentId: '', bindingMode: 'role', roleSlot: 'coordinator', promptTemplate: '统筹: {{input}}' },
            { id: 'arch', name: '架构', stepType: 'work', agentId: '', bindingMode: 'role', roleSlot: 'architect', promptTemplate: '架构: {{prev_output}}' },
          ],
        }),
      });
      assert.ok(pl.status === 200 || pl.status === 201, `create role pipeline: ${JSON.stringify(pl.data)}`);
      const plId = pl.data.pipeline.id;

      // Check 1: Global only (no project) -> vendor-a, vendor-b
      let prev = await apiJson(baseUrl, '/api/pipelines/resolve-bindings', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: plId }),
      });
      assert.equal(prev.data.bindings.find((b) => b.stepId === 'coord').agentId, 'vendor-a');
      assert.equal(prev.data.bindings.find((b) => b.stepId === 'arch').agentId, 'vendor-b');

      // Check 2: Project overrides global -> vendor-b, vendor-c
      prev = await apiJson(baseUrl, '/api/pipelines/resolve-bindings', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: plId, projectId }),
      });
      assert.equal(prev.data.bindings.find((b) => b.stepId === 'coord').agentId, 'vendor-b');
      assert.equal(prev.data.bindings.find((b) => b.stepId === 'arch').agentId, 'vendor-c');

      // Check 3: Template defaultRoles overrides project -> vendor-c, vendor-a
      await apiJson(baseUrl, `/api/pipelines/${encodeURIComponent(plId)}`, {
        method: 'PUT',
        body: JSON.stringify({
          ...pl.data.pipeline,
          defaultRoles: { coordinator: 'vendor-c', architect: 'vendor-a' },
        }),
      });
      prev = await apiJson(baseUrl, '/api/pipelines/resolve-bindings', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: plId, projectId }),
      });
      assert.equal(prev.data.bindings.find((b) => b.stepId === 'coord').agentId, 'vendor-c');
      assert.equal(prev.data.bindings.find((b) => b.stepId === 'arch').agentId, 'vendor-a');

      // Check 4: Task roleAssignments + stepOverrides override template (incl. single member dual-role!)
      const runRes = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: plId,
          projectId,
          input: '验证单成员兼任统筹与架构',
          roleAssignments: { coordinator: 'vendor-d', architect: 'vendor-d' },
        }),
      });
      assert.ok(runRes.status === 200 || runRes.status === 201);
      const done = await waitUntil(async () => {
        const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(runRes.data.run.id)}`);
        return r.data.run?.status === 'completed' ? r.data.run : null;
      }, 'dual-role run completed');
      assert.deepEqual(
        done.nodeExecutions.map((e) => [e.stepId, e.agentId]),
        [
          ['coord', 'vendor-d'],
          ['arch', 'vendor-d'],
        ]
      );
    } finally {
      await stopHub(hubProc);
      await mockApi.close();
      rmDirSafe(dataDir);
      rmDirSafe(wsDir);
    }
  });

  // --------------------------------------------------------------------------
  // Test 3: Graceful Hub shutdown (hub.shutdown() / SIGTERM) vs explicit abortRun()
  //   Verifies Linux SIGTERM fix directly on both Windows and Linux:
  //   (a) Unclaimed file_relay + hub.shutdown() -> stays waiting_input (NOT aborted!), next boot resumes & advances once
  //   (b) Claimed working file_relay + hub.shutdown() -> stays working (NOT aborted!), next boot marks failed (interrupted_unknown_outcome)
  //   (c) Pending human_gate + hub.shutdown() -> stays pending (NOT aborted!), next boot approves cleanly
  //   (d) Explicit hub.abortRun() -> marks aborted & blocks late claim/submit with 409
  // --------------------------------------------------------------------------
  await test('Graceful shutdown (hub.shutdown / SIGTERM semantics) preserves unclaimed/claimed/human_gate vs explicit abortRun()', async () => {
    const tmpCompileDir = makeTempDir('comb-p21d-shut-mod-');
    const dataDir = makeTempDir('comb-p21d-shut-data-');
    const wsDir = makeTempDir('comb-p21d-shut-ws-');
    const outCjs = path.join(tmpCompileDir, 'runtime.cjs');
    try {
      // Bundle Store + Hub + orchestrator + handoff-relay in isolation so we can invoke exact hub.shutdown()
      const entryTs = path.join(tmpCompileDir, 'entry.ts');
      fs.writeFileSync(
        entryTs,
        `
export { Store } from ${JSON.stringify(path.join(rootDir, 'src', 'store.ts'))};
export { Hub } from ${JSON.stringify(path.join(rootDir, 'src', 'hub.ts'))};
export { startPipelineRun, recoverHumanGateRunsOnStartup, decideHumanGate } from ${JSON.stringify(path.join(rootDir, 'src', 'orchestrator.ts'))};
export { claimRelayHandoff, submitRelayHandoff } from ${JSON.stringify(path.join(rootDir, 'src', 'handoff-relay.ts'))};
`,
        'utf8'
      );
      const esbuild = require('esbuild');
      esbuild.buildSync({
        entryPoints: [entryTs],
        bundle: true,
        platform: 'node',
        format: 'cjs',
        outfile: outCjs,
      });

      const rt = require(outCjs);
      const bootHub = () => {
        const store = new rt.Store(dataDir);
        const hub = new rt.Hub(store);
        rt.recoverHumanGateRunsOnStartup(hub);
        return { store, hub };
      };

      // Boot #1: seed agents & pipelines
      let { store, hub } = bootHub();
      store.upsertAgent({ id: 'fr-dev', name: 'FR开发', role: '开发', adapter: 'file_relay', enabled: true, config: { cliTimeoutSec: 60 } });
      store.upsertAgent({ id: 'fr-aud', name: 'FR审计', role: '审计', adapter: 'file_relay', enabled: true, config: { cliTimeoutSec: 60 } });
      const plRelay = {
        id: 'pl-fr-shut',
        name: 'FR关闭语义测试',
        purpose: 'custom',
        defaultMaxRounds: 2,
        steps: [
          { id: 'dev', name: '开发', stepType: 'work', agentId: 'fr-dev', bindingMode: 'fixed', promptTemplate: '{{input}}' },
          { id: 'audit', name: '审计', stepType: 'audit', agentId: 'fr-aud', bindingMode: 'fixed', maxRounds: 2, loopTargetStepId: 'dev', promptTemplate: '{{prev_output}}' },
        ],
      };
      store.upsertPipeline(plRelay);

      const plGate = {
        id: 'pl-gate-shut',
        name: 'Gate关闭语义测试',
        purpose: 'custom',
        defaultMaxRounds: 2,
        steps: [
          { id: 'gate', name: '人工确认', stepType: 'human_gate', agentId: '', promptTemplate: '确认继续' },
        ],
      };
      store.upsertPipeline(plGate);

      // Start 4 runs: (1) unclaimed file_relay, (2) claimed file_relay, (3) pending human_gate, (4) explicit abort file_relay
      const ws2 = makeTempDir('comb-ws2-');
      const ws3 = makeTempDir('comb-ws3-');
      const ws4 = makeTempDir('comb-ws4-');
      fs.writeFileSync(path.join(ws3, 'README.md'), 'gate baseline\n', 'utf8');
      const { run: runUnclaimed } = await rt.startPipelineRun(hub, { pipelineId: 'pl-fr-shut', input: 'unclaimed', workspaceDir: wsDir });
      const { run: runClaimed } = await rt.startPipelineRun(hub, { pipelineId: 'pl-fr-shut', input: 'claimed', workspaceDir: ws2 });
      const { run: runGate } = await rt.startPipelineRun(hub, { pipelineId: 'pl-gate-shut', input: 'gate', workspaceDir: ws3 });
      const { run: runAborted } = await rt.startPipelineRun(hub, { pipelineId: 'pl-fr-shut', input: 'abort', workspaceDir: ws4 });

      await waitUntil(() => {
        const a = store.getRun(runUnclaimed.id);
        const b = store.getRun(runClaimed.id);
        const c = store.getRun(runGate.id);
        const d = store.getRun(runAborted.id);
        const ok =
          a?.waitingSource === 'file_relay' && a.handoffs?.length &&
          b?.waitingSource === 'file_relay' && b.handoffs?.length &&
          c?.waitingSource === 'human_gate' && c.humanGate?.status === 'pending' &&
          d?.waitingSource === 'file_relay' && d.handoffs?.length;
        if (!ok && [a, b, c, d].some((x) => x && ['failed', 'aborted', 'review_failed'].includes(x.status))) {
          throw new Error(
            'Unexpected terminal run: ' +
              JSON.stringify([a, b, c, d].map((x) => ({ id: x?.id, status: x?.status, ws: x?.waitingSource, err: x?.error })))
          );
        }
        return ok;
      }, 'all 4 runs reach waiting state');

      // Claim runClaimed before graceful shutdown
      const claimedHo = store.getRun(runClaimed.id).handoffs[0];
      rt.claimRelayHandoff(hub, runClaimed.id, claimedHo.handoffId, { agentId: 'fr-dev', expectedRev: claimedHo.rev });

      // Explicitly abort runAborted BEFORE shutdown
      hub.abortRun(runAborted.id);
      await new Promise((r) => setTimeout(r, 150));
      assert.equal(store.getRun(runAborted.id).status, 'aborted', 'Explicit abortRun must mark aborted');
      const abortedHo = store.getRun(runAborted.id).handoffs[0];
      assert.throws(
        () => rt.claimRelayHandoff(hub, runAborted.id, abortedHo.handoffId, { agentId: 'fr-dev', expectedRev: abortedHo.rev }),
        (err) => err && err.statusCode === 409,
        'Claim on explicitly aborted run must fail 409'
      );

      // Now trigger EXACT graceful shutdown (same path as Linux SIGTERM -> hub.shutdown())
      hub.shutdown();
      await new Promise((r) => setTimeout(r, 250));

      // Verify on-disk states immediately after graceful shutdown (MUST NOT be aborted!)
      const diskStore = new rt.Store(dataDir);
      assert.equal(diskStore.getRun(runUnclaimed.id).status, 'waiting_input', 'Unclaimed file_relay must stay waiting_input on graceful shutdown');
      assert.equal(diskStore.getRun(runUnclaimed.id).handoffs[0].status, 'waiting_client', 'Unclaimed handoff must stay waiting_client on graceful shutdown');
      assert.equal(diskStore.getRun(runClaimed.id).status, 'waiting_input', 'Claimed file_relay must stay waiting_input until startup recovery');
      assert.equal(diskStore.getRun(runClaimed.id).handoffs[0].status, 'working', 'Claimed handoff must stay working on graceful shutdown');
      assert.equal(diskStore.getRun(runGate.id).status, 'waiting_input', 'Pending human_gate must stay waiting_input on graceful shutdown');
      assert.equal(diskStore.getRun(runGate.id).humanGate.status, 'pending', 'Pending human_gate must stay pending on graceful shutdown');

      // Boot #2: startup recovery runs
      ({ store, hub } = bootHub());
      await new Promise((r) => setTimeout(r, 400));

      // (b) Claimed run must now be failed (interrupted_unknown_outcome), NEVER aborted and NEVER auto-resent
      const recClaimed = store.getRun(runClaimed.id);
      assert.equal(recClaimed.status, 'failed', `Claimed run after graceful shutdown restart must be failed, got ${recClaimed.status}`);
      assert.ok(String(recClaimed.error || '').includes('interrupted_unknown_outcome'));

      // (a) Unclaimed run must still accept claim + submit and advance to audit ONCE
      const uncHo = store.getRun(runUnclaimed.id).handoffs[0];
      const clRes = rt.claimRelayHandoff(hub, runUnclaimed.id, uncHo.handoffId, { agentId: 'fr-dev', expectedRev: uncHo.rev });
      rt.submitRelayHandoff(hub, runUnclaimed.id, uncHo.handoffId, {
        agentId: 'fr-dev',
        expectedRev: clRes.handoff.rev,
        content: 'SUBMIT_AFTER_GRACEFUL_SHUTDOWN',
        status: 'submitted',
      });
      await waitUntil(() => {
        const r = store.getRun(runUnclaimed.id);
        return (r?.handoffs || []).some((h) => h.toAgentId === 'fr-aud');
      }, 'unclaimed run advances to audit after graceful shutdown restart');

      // (c) Pending human_gate must still approve cleanly
      const gRun = store.getRun(runGate.id);
      const dec = await rt.decideHumanGate(hub, runGate.id, gRun.humanGate.gateId, { action: 'approve', note: 'OK_AFTER_SIGTERM', decidedBy: 'qa' });
      const decStatus = dec?.result?.httpStatus ?? dec?.httpStatus;
      assert.ok(decStatus === 200 || decStatus === 202, `decideHumanGate failed: ${JSON.stringify(dec)}`);
      if (dec?.backgroundWork) await dec.backgroundWork;
      await waitUntil(() => store.getRun(runGate.id)?.status === 'completed', 'human_gate run completed after graceful shutdown');

      hub.shutdown();
    } finally {
      rmDirSafe(tmpCompileDir);
      rmDirSafe(dataDir);
      rmDirSafe(wsDir);
    }
  });

  // --------------------------------------------------------------------------
  // Test 4: Real pointer drag & drop, anime avatars, custom local PNG/JPG/WebP upload/reset,
  //         pointer-accurate drop, alignment helper lines, pan/wheel zoom, Escape cancel,
  //         reduced-motion, 1366x768 layout non-overlap, & temp screenshots (outside repo)
  // --------------------------------------------------------------------------
  await test('Headless real pointer drag, anime & custom local avatars, snap/guides, pan/zoom, Escape cancel, reduced motion (1366x768)', async () => {
    const dataDir = makeTempDir('comb-p21d-drag-data-');
    const shotsDir = makeTempDir('comb-p21d-shots-');
    const hubProc = spawnHub(dataDir);
    const browser = new HeadlessBrowser(browserBin);
    try {
      const baseUrl = await waitForUrl(hubProc);
      const allSeedMembers = [
        ['qa-codex', 'Codex'],
        ['qa-gemini', 'Gemini'],
        ['qa-claude', 'Claude'],
        ['qa-deepseek', 'DeepSeek'],
        ['qa-glm', 'GLM-4.5'],
        ['qa-grok', 'Grok-3'],
        ['qa-kimi', 'Kimi-K2'],
        ['qa-llama', 'Llama-4'],
        ['qa-minimax', 'MiniMax-M1'],
        ['qa-qwen', 'Qwen-3'],
        ['qa-seed', 'Seed豆包'],
        ['qa-custom', 'MyBot'],
      ];
      for (const [id, name] of allSeedMembers) {
        const r = await apiJson(baseUrl, '/api/agents', {
          method: 'POST',
          body: JSON.stringify({ id, name, role: '开发工程师', adapter: 'file_relay', config: { cliTimeoutSec: 60 } }),
        });
        assert.ok(r.status === 200 || r.status === 201);
      }

      // Inspect /api/avatar-pack (local artwork-pack deliveries FAIL by default if pack is missing; plain builds opt out with ALLOW_NO_ARTWORK_PACK=1)
      const packRes = await apiJson(baseUrl, '/api/avatar-pack');
      assert.equal(packRes.status, 200);
      const avatarPack = packRes.data;
      if (process.env.ALLOW_NO_ARTWORK_PACK !== '1') {
        assert.equal(avatarPack.enabled, true, 'Missing embedded artwork pack! Build with --ai-girls-dir or set ALLOW_NO_ARTWORK_PACK=1 for plain builds.');
        assert.equal(avatarPack.count, 11, `Expected 11 embedded artworks, got ${avatarPack.count}`);
      }
      const expectedKeys = ['gpt', 'gemini', 'claude', 'deepseek', 'glm', 'grok', 'kimi', 'llama', 'minimax', 'qwen', 'seed'];
      if (avatarPack.enabled) {
        assert.equal(avatarPack.count, 11, `Expected 11 embedded artworks, got ${avatarPack.count}`);
        for (const k of expectedKeys) {
          const item = avatarPack.items.find((it) => it.key === k);
          assert.ok(item, `Missing manifest entry for ${k}`);
          const imgRes = await fetch(`${baseUrl}${item.url}`);
          assert.equal(imgRes.status, 200, `Embedded asset ${item.url} must return 200`);
          assert.equal(imgRes.headers.get('x-content-type-options'), 'nosniff');
          const rawBuf = Buffer.from(await imgRes.arrayBuffer());
          const actualSha = crypto.createHash('sha256').update(rawBuf).digest('hex');
          assert.equal(actualSha, item.sha256, `SHA-256 mismatch for served ${item.url}`);
        }
        const dsItem = avatarPack.items.find((it) => it.key === 'deepseek');
        assert.ok(
          (dsItem.creators || []).some((c) => c.includes('上善无形')) &&
            (dsItem.creators || []).some((c) => c.includes('ZipZipPipe')),
          `DeepSeek dual attribution missing: ${JSON.stringify(dsItem.creators)}`
        );
      } else {
        assert.equal(avatarPack.count, 0);
        const missRes = await fetch(`${baseUrl}/assets/ai-girls/gpt`);
        assert.equal(missRes.status, 404, 'Ordinary build without pack must return 404 for /assets/ai-girls/gpt');
      }

      // Custom local avatar API validation: reject SVG/text/oversized/truncated (400), accept valid PNG/JPEG/WebP (200),
      // distinct SHA-256 filenames for Chinese & case-variant IDs, preserve across POST /api/agents, & cleanup on DELETE agent
      const tinyPng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64'
      );
      const tinyJpg = Buffer.from(
        '/9j/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=',
        'base64'
      );
      const tinyWebp = Buffer.from(
        'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
        'base64'
      );

      const badSvg = await apiJson(baseUrl, '/api/agents/qa-codex/avatar', {
        method: 'POST',
        body: JSON.stringify({ dataBase64: Buffer.from('<svg><script>alert(1)</script></svg>').toString('base64') }),
      });
      assert.equal(badSvg.status, 400, 'SVG/script payload must be rejected 400');

      const tooBig = await apiJson(baseUrl, '/api/agents/qa-codex/avatar', {
        method: 'POST',
        body: JSON.stringify({ dataBase64: Buffer.concat([tinyPng, Buffer.alloc(520 * 1024)]).toString('base64') }),
      });
      assert.equal(tooBig.status, 400, 'Oversized >512KB image must be rejected 400');

      for (const [label, buf, mime] of [
        ['png', tinyPng, 'image/png'],
        ['jpg', tinyJpg, 'image/jpeg'],
        ['webp', tinyWebp, 'image/webp'],
      ]) {
        const up = await apiJson(baseUrl, '/api/agents/qa-custom/avatar', {
          method: 'POST',
          body: JSON.stringify({ dataBase64: buf.toString('base64') }),
        });
        assert.equal(up.status, 200, `upload ${label}: ${JSON.stringify(up.data)}`);
        const getRes = await fetch(`${baseUrl}/api/agents/qa-custom/avatar`);
        assert.equal(getRes.status, 200);
        assert.equal(getRes.headers.get('content-type'), mime);
        assert.equal(getRes.headers.get('x-content-type-options'), 'nosniff');
      }

      // Truncated PNG (24 bytes), truncated JPEG, and truncated WebP must be rejected 400 and NEVER overwrite existing valid avatar
      const upKeep = await apiJson(baseUrl, '/api/agents/qa-custom/avatar', {
        method: 'POST',
        body: JSON.stringify({ dataBase64: tinyPng.toString('base64') }),
      });
      assert.equal(upKeep.status, 200);
      for (const [label, badBuf] of [
        ['truncated-png-24b', tinyPng.subarray(0, 24)],
        ['truncated-jpg', tinyJpg.subarray(0, 14)],
        ['truncated-webp', tinyWebp.subarray(0, 18)],
      ]) {
        const badRes = await apiJson(baseUrl, '/api/agents/qa-custom/avatar', {
          method: 'POST',
          body: JSON.stringify({ dataBase64: badBuf.toString('base64') }),
        });
        assert.equal(badRes.status, 400, `${label} must be rejected 400`);
      }
      const retainedBuf = Buffer.from(await (await fetch(`${baseUrl}/api/agents/qa-custom/avatar`)).arrayBuffer());
      assert.ok(retainedBuf.equals(tinyPng), 'Original valid PNG must be preserved byte-for-byte after rejected uploads');

      // Reset custom avatar cleanly
      const delRes = await apiJson(baseUrl, '/api/agents/qa-custom/avatar', { method: 'DELETE' });
      assert.equal(delRes.status, 200);
      const afterDel = await fetch(`${baseUrl}/api/agents/qa-custom/avatar`);
      assert.equal(afterDel.status, 404, 'Deleted avatar must return 404');

      // Collision isolation: Chinese IDs (开发甲/开发乙) & case-variant IDs (Alpha/alpha) + POST /api/agents preserve + DELETE cleanup
      const collisionIds = ['开发甲', '开发乙', 'Alpha', 'alpha'];
      const avatarFiles = new Map();
      for (const cid of collisionIds) {
        const cr = await apiJson(baseUrl, '/api/agents', {
          method: 'POST',
          body: JSON.stringify({ id: cid, name: cid, role: '开发', adapter: 'file_relay', config: { cliTimeoutSec: 60 } }),
        });
        assert.ok(cr.status === 200 || cr.status === 201);
        const up = await fetch(`${baseUrl}/api/agents/${encodeURIComponent(cid)}/avatar`, { method: 'POST', body: tinyPng });
        assert.equal(up.status, 200);
        const upData = await up.json();
        avatarFiles.set(cid, upData.agent.avatarFile);
      }
      assert.equal(new Set(avatarFiles.values()).size, 4, `All 4 IDs must have distinct hashed avatar filenames: ${JSON.stringify(Object.fromEntries(avatarFiles))}`);

      // Reset 开发甲 & Alpha -> 开发乙 & alpha stay 200!
      await fetch(`${baseUrl}/api/agents/${encodeURIComponent('开发甲')}/avatar`, { method: 'DELETE' });
      assert.equal((await fetch(`${baseUrl}/api/agents/${encodeURIComponent('开发乙')}/avatar`)).status, 200, '开发乙 avatar must survive 开发甲 reset');
      await fetch(`${baseUrl}/api/agents/Alpha/avatar`, { method: 'DELETE' });
      assert.equal((await fetch(`${baseUrl}/api/agents/alpha/avatar`)).status, 200, 'alpha avatar must survive Alpha reset');

      // POST /api/agents updating existing member's role must preserve custom avatar
      const updPost = await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({ id: 'alpha', name: 'alpha', role: '测试', adapter: 'file_relay', config: { cliTimeoutSec: 60 } }),
      });
      assert.equal(updPost.status, 200);
      assert.equal((await fetch(`${baseUrl}/api/agents/alpha/avatar`)).status, 200, 'POST /api/agents update must preserve avatar');

      // DELETE /api/agents/:id must delete its avatar file on disk
      const alphaFile = path.join(dataDir, 'avatars', avatarFiles.get('alpha'));
      assert.ok(fs.existsSync(alphaFile), 'alpha avatar file must exist before delete');
      for (const cid of collisionIds) {
        const delAg = await apiJson(baseUrl, `/api/agents/${encodeURIComponent(cid)}`, { method: 'DELETE' });
        assert.equal(delAg.status, 200);
      }
      assert.equal(fs.existsSync(alphaFile), false, 'DELETE /api/agents/:id must remove avatar file from disk');

      // Upload real PNG for qa-claude to verify browser display + reload + reset
      const upClaude = await apiJson(baseUrl, '/api/agents/qa-claude/avatar', {
        method: 'POST',
        body: JSON.stringify({ dataBase64: tinyPng.toString('base64') }),
      });
      assert.equal(upClaude.status, 200);

      await browser.launch(baseUrl);
      await browser.setViewport(1366, 768);
      await browser.goto(`${baseUrl}/#/workflows`);
      await browser.waitForSelector('#createCanvasWorkflowBtn');
      await browser.eval(`Array.from(document.querySelectorAll('.wf-quickstart-card')).find(b => b.innerText.includes('空白画布')).click()`);
      await browser.waitForSelector('#wfcOverlayRoot');
      await new Promise((r) => setTimeout(r, 450));
      await browser.screenshot(path.join(shotsDir, '01-blank-1366x768.png'));

      // Blank canvas must show neutral Chinese guidance (NOT red technical jargon like sourcePort / work / audit / notify)
      const blankBanner = await browser.eval(`(() => {
        const badge = document.getElementById('wfcValidateBadge');
        const errBox = document.getElementById('wfcValidationBox');
        const hint = document.getElementById('wfcEmptyHint');
        const allText = document.getElementById('wfcOverlayRoot')?.innerText || '';
        return {
          badgeText: badge?.innerText?.trim() || '',
          badgeIsError: Boolean(badge?.classList?.contains('badge-error')),
          errHidden: Boolean(errBox?.classList?.contains('hidden')),
          hintVisible: Boolean(hint && !hint.classList.contains('hidden')),
          hintText: hint?.innerText?.trim() || '',
          hasRawTerms: allText.includes('sourcePort') || allText.includes('work / audit / notify'),
        };
      })()`);
      assert.equal(blankBanner.badgeIsError, false, `Blank canvas badge must be neutral, got ${JSON.stringify(blankBanner)}`);
      assert.equal(blankBanner.badgeText, '待添加成员', `Unexpected blank badge text: ${blankBanner.badgeText}`);
      assert.equal(blankBanner.errHidden, true, 'Blank canvas must NOT show red validation error banner');
      assert.equal(blankBanner.hintVisible, true, 'Blank canvas must show neutral Chinese guidance hint');
      assert.ok(blankBanner.hintText.includes('从左侧拖入一位 AI 成员开始'), `Unexpected blank hint text: ${blankBanner.hintText}`);
      assert.equal(blankBanner.hasRawTerms, false, 'Blank canvas must NOT expose raw technical fields (sourcePort / work / audit / notify)');

      // Check all 11 matched vendors + custom local PNG override + unknown vendor neutral placeholder (NO default cartoon SVG!)
      const personas = await browser.eval(`Array.from(document.querySelectorAll('.wfc-member-btn')).map(b => {
        const wrap = b.querySelector('.ai-avatar-wrap');
        const img = b.querySelector('.ai-avatar-img');
        const ph = b.querySelector('.ai-avatar-placeholder');
        return {
          id: b.dataset.agentId,
          persona: wrap?.dataset.persona,
          source: wrap?.dataset.avatarSource,
          custom: wrap?.dataset.customAvatar,
          packKey: wrap?.dataset.packKey || '',
          src: img?.getAttribute('src') || '',
          hasPlaceholder: Boolean(ph),
          complete: Boolean(img?.complete),
          naturalW: img?.naturalWidth || 0,
          hasPackClass: Boolean(img?.classList?.contains('ai-avatar-pack-img')),
        };
      })`);
      const byId = Object.fromEntries(personas.map((x) => [x.id, x]));
      assert.equal(byId['qa-codex'].persona, 'gpt');
      assert.equal(byId['qa-gemini'].persona, 'gemini');
      assert.equal(byId['qa-claude'].persona, 'claude');
      assert.equal(byId['qa-claude'].custom, '1');
      assert.equal(byId['qa-claude'].source, 'custom');
      assert.ok(byId['qa-claude'].src.startsWith('/api/agents/qa-claude/avatar'));
      assert.equal(byId['qa-deepseek'].persona, 'deepseek');
      assert.equal(byId['qa-glm'].persona, 'glm');
      assert.equal(byId['qa-grok'].persona, 'grok');
      assert.equal(byId['qa-kimi'].persona, 'kimi');
      assert.equal(byId['qa-llama'].persona, 'llama');
      assert.equal(byId['qa-minimax'].persona, 'minimax');
      assert.equal(byId['qa-qwen'].persona, 'qwen');
      assert.equal(byId['qa-seed'].persona, 'seed');
      assert.equal(byId['qa-custom'].persona, 'generic');
      assert.equal(byId['qa-custom'].source, 'placeholder');
      assert.equal(byId['qa-custom'].hasPlaceholder, true, 'Unknown member must render neutral text placeholder');
      assert.equal(byId['qa-custom'].src, '', 'Unknown member must NOT use default cartoon SVG');
      if (avatarPack.enabled) {
        for (const [id, key] of [
          ['qa-codex', 'gpt'],
          ['qa-gemini', 'gemini'],
          ['qa-deepseek', 'deepseek'],
          ['qa-glm', 'glm'],
          ['qa-grok', 'grok'],
          ['qa-kimi', 'kimi'],
          ['qa-llama', 'llama'],
          ['qa-minimax', 'minimax'],
          ['qa-qwen', 'qwen'],
          ['qa-seed', 'seed'],
        ]) {
          assert.equal(byId[id].source, 'pack', `${id} must use local embedded artwork pack`);
          assert.equal(byId[id].packKey, key);
          assert.ok(
            byId[id].src === `/assets/ai-girls/${key}` || byId[id].src.startsWith(`/assets/ai-girls/${key}?v=`),
            `Unexpected artwork URL for ${id}: ${byId[id].src}`
          );
          assert.equal(byId[id].hasPackClass, true, `${id} must apply per-character face-framing class`);
          assert.ok(byId[id].complete && byId[id].naturalW > 0, `${id} image must load offline cleanly`);
        }
      } else {
        assert.equal(byId['qa-codex'].source, 'placeholder');
        assert.equal(byId['qa-codex'].hasPlaceholder, true, 'Without pack, must render neutral text placeholder instead of SVG');
        assert.equal(byId['qa-codex'].src, '');
        assert.equal(byId['qa-gemini'].source, 'placeholder');
        assert.equal(byId['qa-deepseek'].source, 'placeholder');
      }

      // Verify right inspector starts collapsed for concise 1366x768 workspace
      assert.equal(await browser.eval(`Boolean(document.getElementById('wfcInspector'))`), false, 'Inspector should start collapsed on blank canvas');

      const scrollIntoSidebar = async (sel) => {
        await browser.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (el) el.scrollIntoView({ block: 'center', inline: 'nearest' }); })()`);
        await new Promise((r) => setTimeout(r, 60));
      };

      const getRect = (sel) =>
        browser.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width/2, cy: r.y + r.height/2 }; })()`);

      async function realDragSelector(sel, tx, ty, opts = {}) {
        await scrollIntoSidebar(sel);
        const m = await getRect(sel);
        assert.ok(m, `Draggable card ${sel} must exist`);
        const sx = opts.startOffsetX !== undefined ? Math.round(m.x + opts.startOffsetX) : Math.round(m.cx);
        const sy = opts.startOffsetY !== undefined ? Math.round(m.y + opts.startOffsetY) : Math.round(m.cy);
        await browser.mouseMove(sx, sy, 0);
        await browser.mouseDown(sx, sy);
        const steps = 16;
        for (let i = 1; i <= steps; i++) {
          const px = Math.round(sx + ((tx - sx) * i) / steps);
          const py = Math.round(sy + ((ty - sy) * i) / steps);
          await browser.mouseMove(px, py, 1);
        }
        await browser.mouseMove(tx + 1, ty + 1, 1);
        await new Promise((r) => setTimeout(r, 120));
        const midInfo = await browser.eval(`({
          hasGhost: Boolean(document.getElementById('wfcDragGhost')),
          hasPreview: Boolean(document.getElementById('wfcDropPreview')),
          hasDropTarget: Boolean(document.querySelector('#wfcStage .wfc-node.drop-target')),
          hasDropInvalid: Boolean(document.querySelector('#wfcStage .wfc-node.drop-invalid')),
          hasHelper: Boolean(document.querySelector('#wfcStage .wfc-helper-line')),
        })`);
        if (opts.shot) await browser.screenshot(path.join(shotsDir, opts.shot));
        if (opts.escape) await browser.pressEscape();
        await browser.mouseUp(tx, ty);
        await new Promise((r) => setTimeout(r, 250));
        return midInfo;
      }

      async function realDragMember(agentId, tx, ty, opts = {}) {
        return realDragSelector(`.wfc-member-btn[data-agent-id="${agentId}"]`, tx, ty, opts);
      }

      const realClick = async (cx, cy) => {
        await browser.mouseMove(cx, cy, 0);
        await browser.mouseDown(cx, cy);
        await browser.mouseUp(cx, cy);
        await new Promise((r) => setTimeout(r, 160));
      };

      // 0) Click DeepSeek avatar directly (no drag) -> opens full portrait & dual-attribution modal WITHOUT adding a node!
      await scrollIntoSidebar('.wfc-member-btn[data-agent-id="qa-deepseek"]');
      const dsAvatarRect = await getRect('.wfc-member-btn[data-agent-id="qa-deepseek"] .ai-avatar-wrap');
      assert.ok(dsAvatarRect, 'DeepSeek avatar element must exist');
      await realClick(dsAvatarRect.cx, dsAvatarRect.cy);
      await browser.waitForSelector('#aiPortraitModal');
      const portraitInfo = await browser.eval(`(() => {
        const m = document.getElementById('aiPortraitModal');
        const img = m?.querySelector('.ai-portrait-full-img');
        const ph = m?.querySelector('.ai-portrait-placeholder');
        return {
          text: m?.innerText || '',
          imgLoaded: Boolean(img && img.complete && img.naturalWidth > 0),
          hasPlaceholder: Boolean(ph),
          nodeCount: document.querySelectorAll('#wfcStage .wfc-node').length,
        };
      })()`);
      if (avatarPack.enabled) {
        assert.equal(portraitInfo.imgLoaded, true, 'Full portrait image must load inside modal');
      } else {
        assert.equal(portraitInfo.hasPlaceholder, true, 'Without pack, portrait modal must show neutral placeholder');
      }
      assert.equal(portraitInfo.nodeCount, 2, 'Clicking avatar for portrait must NOT add a canvas node');
      if (avatarPack.enabled) {
        assert.ok(
          portraitInfo.text.includes('上善无形') && portraitInfo.text.includes('ZipZipPipe'),
          `DeepSeek portrait modal must display dual attribution: ${portraitInfo.text}`
        );
      }
      await browser.screenshot(path.join(shotsDir, '07-portrait-modal-deepseek.png'));
      await browser.pressEscape();
      await new Promise((r) => setTimeout(r, 120));
      assert.equal(await browser.eval(`Boolean(document.getElementById('aiPortraitModal'))`), false, 'Esc must close portrait modal');

      // Open full third-party notices modal via visible topbar button
      await browser.eval(`document.getElementById('wfcNoticesBtn').click()`);
      await browser.waitForSelector('#aiNoticesModal');
      const noticesInfo = await browser.eval(`({
        text: document.getElementById('aiNoticesModal')?.innerText || '',
        itemCount: document.querySelectorAll('#aiNoticesModal .ai-notice-item').length,
      })`);
      if (avatarPack.enabled) {
        assert.equal(noticesInfo.itemCount, 11, 'Notices modal must list all 11 embedded artworks');
        assert.ok(noticesInfo.text.includes('不按本项目 MIT 许可处理') && noticesInfo.text.includes('上善无形'));
      }
      await browser.screenshot(path.join(shotsDir, '08-notices-modal.png'));
      await browser.pressEscape();
      await new Promise((r) => setTimeout(r, 120));

      // 1) Drag Codex starting FROM THE AVATAR itself (proving avatar both opens portrait on click AND drags whole card on move!)
      const wrap = await getRect('#wfcStageWrap');
      const targetX = Math.round(wrap.x + wrap.w * 0.47);
      const targetY = Math.round(wrap.y + wrap.h * 0.65);
      const dragMid = await realDragMember('qa-codex', targetX, targetY, {
        startOffsetX: 22,
        shot: '02-drag-moving-ghost.png',
      });
      assert.equal(dragMid.hasGhost, true, 'Floating drag ghost must appear when dragging from avatar');
      assert.equal(dragMid.hasPreview, true, 'Blank-area drop preview must appear while dragging');
      await browser.screenshot(path.join(shotsDir, '03-dropped-codex.png'));

      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 3, 'Should have start + end + 1 dropped node');
      const placed = await browser.eval(`(() => {
        const el = Array.from(document.querySelectorAll('#wfcStage .wfc-node')).find(n => !n.classList.contains('start') && !n.classList.contains('end'));
        const r = el.getBoundingClientRect();
        return {
          id: el.dataset.nodeId,
          bindingMode: el.dataset.bindingMode,
          agentId: el.dataset.agentId,
          text: el.innerText.trim(),
          cx: r.x + r.width/2,
          cy: r.y + r.height/2,
          left: parseInt(el.style.left, 10),
          top: parseInt(el.style.top, 10),
        };
      })()`);
      assert.equal(placed.bindingMode, 'fixed', 'Member card drop must bind fixed member');
      assert.equal(placed.agentId, 'qa-codex');
      assert.match(placed.text, /Codex/i);
      assert.ok(Math.abs(placed.cx - targetX) < 35 && Math.abs(placed.cy - targetY) < 35, `Pointer-accurate drop failed: offset dx=${Math.round(placed.cx - targetX)}, dy=${Math.round(placed.cy - targetY)}`);
      assert.equal(placed.left % 20, 0, `Dropped x=${placed.left} must snap to 20px grid`);

      // Auto-connect & wait for live validation banner to collapse so layout coords are settled
      await browser.eval(`window.workflowCanvas.autoConnect()`);
      await waitUntil(
        () => browser.eval(`document.getElementById('wfcValidateBadge')?.innerText?.includes('校验通过（1 步）') && document.getElementById('wfcValidationBox')?.classList.contains('hidden')`),
        'validation pass 1 step after autoConnect'
      );
      const edgesBefore = await browser.eval(`document.querySelectorAll('#wfcStage .wfc-edge').length`);
      assert.equal(edgesBefore, 2);

      // 2) Drag Gemini starting from the RIGHT EDGE/BLANK AREA of the card onto existing Codex node -> highlight + replace, preserve edges
      const nodeRect = await getRect(`.wfc-node[data-node-id="${placed.id}"]`);
      const gemCardRect = await getRect(`.wfc-member-btn[data-agent-id="qa-gemini"]`);
      const repMid = await realDragMember('qa-gemini', nodeRect.cx, nodeRect.cy, {
        startOffsetX: Math.max(10, Math.round(gemCardRect.w - 8)),
        shot: '04-drag-replace-hover.png',
      });
      assert.equal(repMid.hasDropTarget, true, 'Hovering replaceable node must highlight drop-target');
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 3);
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-edge').length`), edgesBefore, 'Replacement must preserve all edges');
      const afterRepText = await browser.eval(`document.querySelector('.wfc-node[data-node-id="${placed.id}"]').innerText`);
      assert.match(afterRepText, /Gemini/i);
      assert.ok(!/Codex/i.test(afterRepText), `Replaced node must NOT keep old member name: ${afterRepText}`);

      // Undo restores Codex cleanly
      await browser.eval(`window.workflowCanvas.undo()`);
      const afterUndoText = await browser.eval(`document.querySelector('.wfc-node[data-node-id="${placed.id}"]').innerText`);
      assert.match(afterUndoText, /Codex/i);

      // 2b) Whole-card drag of ROLE big card「开发工程师」from role subtitle area -> creates role-bound work node at pointer!
      const devRoleSel = '.wfc-role-btn[data-role-slot="developer"]';
      await scrollIntoSidebar(devRoleSel);
      const devRoleCard = await getRect(devRoleSel);
      assert.ok(devRoleCard, '开发工程师 role big card must exist in left sidebar');
      const roleDropX = Math.round(wrap.x + wrap.w * 0.72);
      const roleDropY = Math.round(wrap.y + wrap.h * 0.65);
      const roleMid = await realDragSelector(devRoleSel, roleDropX, roleDropY, {
        startOffsetX: Math.round(devRoleCard.w * 0.65),
        startOffsetY: Math.round(devRoleCard.h * 0.74),
      });
      assert.equal(roleMid.hasGhost, true, 'Role card drag must show ghost');
      assert.equal(roleMid.hasPreview, true, 'Role card drag must show drop preview');
      const roleNode = await browser.eval(`(() => {
        const els = Array.from(document.querySelectorAll('#wfcStage .wfc-node')).filter(n => n.dataset.roleSlot === 'developer' && n.dataset.bindingMode === 'role');
        const el = els[els.length - 1];
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { id: el.dataset.nodeId, kind: el.className, text: el.innerText.trim(), cx: r.x + r.width/2, cy: r.y + r.height/2 };
      })()`);
      assert.ok(roleNode, 'Dragging 开发工程师 card must create role-bound developer node');
      assert.ok(roleNode.text.includes('开发工程师'), `Role node must show 开发工程师: ${roleNode.text}`);
      assert.ok(Math.abs(roleNode.cx - roleDropX) < 35 && Math.abs(roleNode.cy - roleDropY) < 35, 'Role card drop must be pointer-accurate');

      // Drag ROLE card「代码审计员」onto existing wired node -> semantic replace to bindingMode="role", preserves edges, then Undo
      const audRoleSel = '.wfc-role-btn[data-role-slot="auditor"]';
      const wiredRect = await getRect(`.wfc-node[data-node-id="${placed.id}"]`);
      const roleRepMid = await realDragSelector(audRoleSel, wiredRect.cx, wiredRect.cy);
      assert.equal(roleRepMid.hasDropTarget, true, 'Dragging role card onto work node must highlight drop-target');
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-edge').length`), edgesBefore, 'Role replace must preserve all edges');
      const afterRoleRep = await browser.eval(`(() => {
        const el = document.querySelector('.wfc-node[data-node-id="${placed.id}"]');
        return { mode: el.dataset.bindingMode, slot: el.dataset.roleSlot, text: el.innerText };
      })()`);
      assert.equal(afterRoleRep.mode, 'role');
      assert.equal(afterRoleRep.slot, 'auditor');
      await browser.eval(`window.workflowCanvas.undo()`); // undo auditor replace
      await browser.eval(`window.workflowCanvas.undo()`); // undo developer role drop (back to 3 nodes)
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 3);

      // 2c) Single real click on 开发工程师 role card text body must add EXACTLY 1 node (never duplicate!), then undo
      await scrollIntoSidebar(devRoleSel);
      const devRoleClickRect = await getRect(devRoleSel);
      await realClick(Math.round(devRoleClickRect.x + devRoleClickRect.w * 0.65), Math.round(devRoleClickRect.cy));
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 4, 'Single click on role card must add exactly 1 node (no duplicate)');
      await browser.eval(`window.workflowCanvas.undo()`);
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 3);

      // 2d) Whole-card drag of ADD-STEP big cards (human_gate & notify) at 120% ZOOM!
      await browser.eval(`(() => { window.workflowCanvas.zoomBy(0.2); window.workflowCanvas.toggleInspector(false); })()`); // zoom to 120%
      const gateCardSel = '.wfc-palette-btn[data-step-kind="human_gate"]';
      const gateDropX = Math.round(wrap.x + wrap.w * 0.62);
      const gateDropY = Math.round(wrap.y + wrap.h * 0.68);
      await realDragSelector(gateCardSel, gateDropX, gateDropY, { startOffsetX: 28, startOffsetY: 16 });
      const gatePlaced = await browser.eval(`(() => {
        const el = document.querySelector('#wfcStage .wfc-node.human_gate');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { id: el.dataset.nodeId, cx: r.x + r.width/2, cy: r.y + r.height/2 };
      })()`);
      assert.ok(gatePlaced, 'Dragging 等我点头确认 big card must create human_gate node');
      assert.ok(
        Math.abs(gatePlaced.cx - gateDropX) < 40 && Math.abs(gatePlaced.cy - gateDropY) < 40,
        `Zoomed (120%) step-card drop must remain pointer-accurate: dx=${Math.round(gatePlaced.cx - gateDropX)}, dy=${Math.round(gatePlaced.cy - gateDropY)}`
      );

      // Drag notify step card onto an existing node (invalid target) -> drop-invalid, 0 nodes added
      const notifyCardSel = '.wfc-palette-btn[data-step-kind="notify"]';
      const invalidDropRect = await getRect(`.wfc-node[data-node-id="${placed.id}"]`);
      const invMid = await realDragSelector(notifyCardSel, invalidDropRect.cx, invalidDropRect.cy);
      assert.equal(invMid.hasDropInvalid, true, 'Dragging step card onto existing node must mark drop-invalid');
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 4, 'Invalid step drop must not add node');
      await browser.screenshot(path.join(shotsDir, '05-role-and-step-drag.png'));

      // Undo human_gate & restore zoom back to 100% (document undo preserves viewport zoom!)
      await browser.eval(`window.workflowCanvas.undo()`);
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 3);
      assert.ok((await browser.eval(`document.querySelector('.wfc-float-bar').innerText`)).includes('120%'), 'Document undo should preserve current viewport zoom');
      await browser.eval(`window.workflowCanvas.zoomBy(-0.2)`);
      assert.ok((await browser.eval(`document.querySelector('.wfc-float-bar').innerText`)).includes('100%'), 'Zoom back to 100%');

      // 3) Drag Claude & cancel with Escape -> 0 ghost, 0 added nodes
      await realDragMember('qa-claude', targetX, targetY - 90, { escape: true, shot: '05b-drag-escape-cancel.png' });
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 3, 'Escape cancel must not add node');
      assert.equal(await browser.eval(`Boolean(document.getElementById('wfcDragGhost') || document.getElementById('wfcDropPreview'))`), false, 'No residual ghost after Escape');

      // 4) Drag DeepSeek under prefers-reduced-motion: reduce -> replaces cleanly with animations disabled
      await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      const nodeRect2 = await getRect(`.wfc-node[data-node-id="${placed.id}"]`);
      await realDragMember('qa-deepseek', nodeRect2.cx, nodeRect2.cy);
      const afterDsText = await browser.eval(`document.querySelector('.wfc-node[data-node-id="${placed.id}"]').innerText`);
      assert.match(afterDsText, /DeepSeek/i);
      const animName = await browser.eval(`getComputedStyle(document.querySelector('.wfc-node[data-node-id="${placed.id}"]')).animationName`);
      assert.equal(animName, 'none', 'prefers-reduced-motion must disable drop animation');

      // 5) Wheel zoom + blank-area pan + drag node alignment helper lines
      await browser.wheel(wrap.cx, wrap.cy, -120); // zoom in to 110%
      const zoomText = await browser.eval(`document.querySelector('.wfc-float-bar').innerText`);
      assert.ok(zoomText.includes('110%'), `Wheel zoom should change to 110%, got ${zoomText}`);

      // Pan blank canvas with restored ordinary left-drag (per #35) AND verify middle-button drag pan!
      const panStartX = Math.round(wrap.x + wrap.w - 140);
      const panStartY = Math.round(wrap.y + 80);
      await browser.eval(`(() => { const w = document.getElementById('wfcStageWrap'); w.scrollLeft = 0; w.scrollTop = 0; })()`);
      await browser.mouseMove(panStartX, panStartY, 0);
      await browser.mouseDown(panStartX, panStartY, 'left');
      await browser.mouseMove(panStartX - 70, panStartY - 40, 1);
      const panMarqueeCheck = await browser.eval(`Boolean(document.getElementById('wfcMarqueeBox'))`);
      await browser.mouseUp(panStartX - 70, panStartY - 40, 'left');
      const scrollAfterLeftPan = await browser.eval(`(() => { const w = document.getElementById('wfcStageWrap'); return { l: w.scrollLeft, t: w.scrollTop }; })()`);
      assert.equal(panMarqueeCheck, false, 'Ordinary left-drag pan must NOT draw marquee box');
      assert.ok(scrollAfterLeftPan.l >= 50 && scrollAfterLeftPan.t >= 20, `Ordinary left-drag pan must scroll stageWrap, got ${JSON.stringify(scrollAfterLeftPan)}`);

      // Middle-button pan back toward origin
      await browser.mouseMove(panStartX - 70, panStartY - 40, 0);
      await browser.mouseDown(panStartX - 70, panStartY - 40, 'middle');
      await browser.mouseMove(panStartX - 20, panStartY - 10, 4);
      await browser.mouseUp(panStartX - 20, panStartY - 10, 'middle');
      const scrollAfterMidPan = await browser.eval(`(() => { const w = document.getElementById('wfcStageWrap'); return { l: w.scrollLeft, t: w.scrollTop }; })()`);
      assert.ok(scrollAfterMidPan.l < scrollAfterLeftPan.l, `Middle-button drag must pan stageWrap back: before=${scrollAfterLeftPan.l}, after=${scrollAfterMidPan.l}`);
      await browser.eval(`(() => { const w = document.getElementById('wfcStageWrap'); w.scrollLeft = 0; w.scrollTop = 0; })()`);

      // Drag existing node to align horizontally with __start__ (y=180) and verify helper line appears
      const startRect = await getRect(`.wfc-node[data-node-id="__start__"]`);
      const moveNodeRect = await getRect(`.wfc-node[data-node-id="${placed.id}"]`);
      await browser.mouseMove(moveNodeRect.cx, moveNodeRect.cy);
      await browser.mouseDown(moveNodeRect.cx, moveNodeRect.cy);
      await browser.mouseMove(moveNodeRect.cx, startRect.cy, 1);
      const helperShown = await browser.eval(`Boolean(document.querySelector('#wfcStage .wfc-helper-line'))`);
      assert.equal(helperShown, true, 'Alignment helper line must appear when aligning with sibling node');
      await browser.mouseUp(moveNodeRect.cx, startRect.cy);
      assert.equal(await browser.eval(`Boolean(document.querySelector('#wfcStage .wfc-helper-line'))`), false, 'Helper lines must clear on mouseup');

      // 6) Regression: scroll horizontally by 400px (and vertically 120px) with inspector expanded & collapsed;
      //    verify every .wfc-float-bar button stays strictly inside visible canvas viewport and is genuinely clickable
      const assertFloatBarPinned = async (label) => {
        const info = await browser.eval(`(() => {
          const wrap = document.getElementById('wfcStageWrap');
          const bar = document.querySelector('.wfc-float-bar');
          if (!wrap || !bar) return { ok: false, reason: 'missing wrap or bar' };
          wrap.scrollLeft = 400;
          wrap.scrollTop = 120;
          const wr = wrap.getBoundingClientRect();
          const visLeft = wr.left;
          const visTop = wr.top;
          const visRight = wr.left + wrap.clientWidth;
          const visBottom = wr.top + wrap.clientHeight;
          const btns = Array.from(bar.querySelectorAll('button')).map((b) => {
            const r = b.getBoundingClientRect();
            const cx = r.left + r.width / 2;
            const cy = r.top + r.height / 2;
            const hit = document.elementFromPoint(cx, cy);
            const inBounds = r.width > 0 && r.height > 0 && r.left >= visLeft && r.right <= visRight && r.top >= visTop && r.bottom <= visBottom;
            const clickable = Boolean(hit && (hit === b || b.contains(hit)));
            return { action: b.dataset.floatAction || b.innerText.trim(), text: b.innerText.trim(), cx, cy, inBounds, clickable, r: { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) } };
          });
          return {
            ok: btns.length === 4 && btns.every((x) => x.inBounds && x.clickable),
            scrollLeft: wrap.scrollLeft,
            scrollTop: wrap.scrollTop,
            vis: { l: Math.round(visLeft), t: Math.round(visTop), r: Math.round(visRight), b: Math.round(visBottom) },
            btns,
          };
        })()`);
        assert.ok(info.scrollLeft >= 390, `${label}: expected scrollLeft >= 390, got ${info.scrollLeft}`);
        assert.ok(info.ok, `${label}: float bar buttons must stay visible & clickable after horizontal scroll: ${JSON.stringify(info)}`);
        return info;
      };

      // Ensure inspector is expanded, scroll 400px, assert & click zoomIn / zoomOut / autoConnect / fitView
      await browser.eval(`window.workflowCanvas.toggleInspector(true)`);
      const expandedFloat = await assertFloatBarPinned('inspector-expanded-scroll-400');
      await browser.screenshot(path.join(shotsDir, '06-scrolled-400-inspector-open.png'));

      const zoomInBtn = expandedFloat.btns.find((b) => b.action === 'zoomIn');
      await realClick(zoomInBtn.cx, zoomInBtn.cy);
      const afterZoomIn = await browser.eval(`document.querySelector('.wfc-float-bar').innerText`);
      assert.ok(afterZoomIn.includes('120%'), `Clicking pinned '+' after 400px horizontal scroll must zoom to 120%, got ${afterZoomIn}`);

      const zoomOutBtn = (await assertFloatBarPinned('after-zoomIn-scroll-400')).btns.find((b) => b.action === 'zoomOut');
      await realClick(zoomOutBtn.cx, zoomOutBtn.cy);
      const afterZoomOut = await browser.eval(`document.querySelector('.wfc-float-bar').innerText`);
      assert.ok(afterZoomOut.includes('110%'), `Clicking pinned '−' after 400px horizontal scroll must zoom back to 110%, got ${afterZoomOut}`);

      // Collapse inspector, scroll 400px again, assert & click autoConnect + fitView
      await browser.eval(`window.workflowCanvas.toggleInspector(false)`);
      const collapsedFloat = await assertFloatBarPinned('inspector-collapsed-scroll-400');
      const autoBtn = collapsedFloat.btns.find((b) => b.action === 'autoConnect');
      await realClick(autoBtn.cx, autoBtn.cy);
      const fitBtn = (await assertFloatBarPinned('before-fitView-scroll-400')).btns.find((b) => b.action === 'fitView');
      await realClick(fitBtn.cx, fitBtn.cy);
      const scrollAfterFit = await browser.eval(`document.getElementById('wfcStageWrap')?.scrollLeft ?? -1`);
      assert.equal(scrollAfterFit, 0, `Clicking pinned '适应' must reset scrollLeft to 0, got ${scrollAfterFit}`);

      // Reset Claude avatar in UI via inspector/API, test unsaved close confirm -> discard, & verify Team view avatars + notices entry
      await browser.eval(`window.workflowCanvas.resetAvatar('qa-claude')`);
      await waitUntil(() => browser.eval(`document.querySelector('.wfc-member-btn[data-agent-id="qa-claude"] .ai-avatar-wrap')?.dataset.customAvatar === '0'`), 'qa-claude avatar reset to default');
      await browser.eval(`document.getElementById('wfcBackBtn').click()`);
      await browser.waitForSelector('#wfcConfirmModal');
      await browser.eval(`document.getElementById('wfcConfirmCancelBtn').click()`);
      assert.equal(await browser.eval(`Boolean(document.getElementById('wfcOverlayRoot'))`), true, 'Cancel on close confirm must keep canvas open');
      await browser.eval(`document.getElementById('wfcBackBtn').click()`);
      await browser.waitForSelector('#wfcConfirmModal');
      await browser.eval(`document.getElementById('wfcConfirmDiscardBtn').click()`);
      await waitUntil(() => browser.eval(`!document.getElementById('wfcOverlayRoot')`), 'Discard on close confirm must close canvas');
      await browser.eval(`window.location.hash = '#/team'`);
      await browser.waitForSelector('#teamAvatarNoticesBtn');
      await new Promise((r) => setTimeout(r, 300));
      await browser.screenshot(path.join(shotsDir, '09-team-avatars-1366x768.png'));

      assert.equal(browser.consoleErrors.length, 0, `Console errors: ${browser.consoleErrors.join('; ')}`);
      assert.equal(browser.pageErrors.length, 0, `Page errors: ${browser.pageErrors.join('; ')}`);
      assert.equal(browser.externalRequests.length, 0, `External requests: ${browser.externalRequests.join('; ')}`);
      assert.equal(browser.httpErrors.length, 0, `Unexpected HTTP errors: ${browser.httpErrors.join('; ')}`);
      console.log(`[P2.1-D] Temp screenshots saved to: ${shotsDir}`);
    } finally {
      await browser.close();
      await stopHub(hubProc);
      rmDirSafe(dataDir);
      // Keep temp screenshots directory outside repo for optional inspection unless KEEP_P21D_SHOTS=0
      if (process.env.KEEP_P21D_SHOTS === '0') {
        rmDirSafe(shotsDir);
      }
    }
  });

  // --------------------------------------------------------------------------
  // Test 5: Canvas Editing Safeguards, Full Undo/Redo, Safe saveAsNew, Shortcuts,
  //         and Multi-Member (16+) Left Sidebar Scroll / Search / Group Collapse
  // --------------------------------------------------------------------------
  await test('Canvas unsaved guard (cancel/discard/beforeunload/no-storage), safe saveAsNew + 409 + double-submit lock, full undo/redo, shortcuts, & 16-member sidebar scroll/search/collapse', async () => {
    const dataDir = makeTempDir('comb-p21d-opt-data-');
    const shotsDir = makeTempDir('comb-p21d-opt-shots-');
    const hubProc = spawnHub(dataDir);
    const browser = new HeadlessBrowser(browserBin);
    try {
      const baseUrl = await waitForUrl(hubProc);
      // Seed 16 members to match multi-member sidebar overflow scenario
      const members16 = [
        ['m-gpt', 'GPT', '开发工程师'],
        ['m-gemini', 'Gemini', '统筹师'],
        ['m-claude', 'Claude', '代码审计员'],
        ['m-deepseek', 'DeepSeek', '开发工程师'],
        ['m-glm', 'GLM', '开发工程师'],
        ['m-grok', 'Grok', '代码审计员'],
        ['m-kimi', 'Kimi', '架构师'],
        ['m-llama', 'Llama', '开发工程师'],
        ['m-minimax', 'MiniMax', '开发工程师'],
        ['m-qwen', 'Qwen', '开发工程师'],
        ['m-seed', 'Seed', '开发工程师'],
        ['m-codex', 'Codex', '开发工程师'],
        ['m-unknown', 'UnknownBot', '复审员'],
        ['m-qa1', 'QA-Alpha', '测试工程师'],
        ['m-qa2', 'QA-Beta', '测试工程师'],
        ['m-pm1', 'PM-Gamma', '产品经理'],
      ];
      for (const [id, name, role] of members16) {
        const r = await apiJson(baseUrl, '/api/agents', {
          method: 'POST',
          body: JSON.stringify({ id, name, role, adapter: 'file_relay', config: { cliTimeoutSec: 60 } }),
        });
        assert.ok(r.status === 200 || r.status === 201);
      }

      await browser.launch(baseUrl);
      await browser.setViewport(1366, 768);
      await browser.goto(`${baseUrl}/#/workflows`);
      await browser.waitForSelector('#createCanvasWorkflowBtn');

      // Record browser storage keys before entering canvas (must NOT persist drafts/prompts/keys)
      const storageBefore = await browser.eval(`({
        local: Object.keys(localStorage).sort(),
        session: Object.keys(sessionStorage).sort(),
      })`);

      // Open blank canvas
      await browser.eval(`Array.from(document.querySelectorAll('.wf-quickstart-card')).find(b => b.innerText.includes('空白画布')).click()`);
      await browser.waitForSelector('#wfcOverlayRoot');
      await new Promise((r) => setTimeout(r, 400));

      // 1) Pure view operations (select node, open/close inspector, zoom, pan) must NEVER mark dirty or trigger beforeunload
      assert.equal(await browser.eval(`window.workflowCanvas.isDirty()`), false, 'Fresh blank canvas must not be dirty');
      assert.equal(await browser.eval(`document.getElementById('wfcDirtyBadge')?.classList.contains('hidden')`), true);
      await browser.eval(`(() => {
        window.workflowCanvas.selectNode('__start__');
        window.workflowCanvas.toggleInspector(false);
        window.workflowCanvas.zoomBy(0.1);
        window.workflowCanvas.fitView();
        const wrap = document.getElementById('wfcStageWrap');
        if (wrap) { wrap.scrollLeft = 180; wrap.scrollTop = 60; }
      })()`);
      assert.equal(await browser.eval(`window.workflowCanvas.isDirty()`), false, 'Pure select/inspector/zoom/pan must NOT falsely mark dirty');
      const cleanUnloadPrevented = await browser.eval(`(() => {
        const ev = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(ev);
        return ev.defaultPrevented;
      })()`);
      assert.equal(cleanUnloadPrevented, false, 'Clean canvas must not block beforeunload');

      // Clean close via ← 返回 must close immediately with 0 confirmation modals
      await browser.eval(`document.getElementById('wfcBackBtn').click()`);
      await waitUntil(() => browser.eval(`!document.getElementById('wfcOverlayRoot')`), 'clean canvas closes immediately without modal');

      // Re-open blank canvas for Priority 3 + Priority 2 + Priority 1 tests
      await browser.eval(`Array.from(document.querySelectorAll('.wf-quickstart-card')).find(b => b.innerText.includes('空白画布')).click()`);
      await browser.waitForSelector('#wfcOverlayRoot');
      await new Promise((r) => setTimeout(r, 350));

      // 2) Priority 3: 16+ members lower scroll container (#wfcLeftScroll) preserves scrollTop while 2x2 quick cards stay fixed at top!
      const scrollCheck = await browser.eval(`(() => {
        const scrollEl = document.getElementById('wfcLeftScroll');
        const bottomRole = document.querySelector('.wfc-role-btn[data-role-slot="reviewer"]');
        bottomRole.scrollIntoView({ block: 'end' });
        const before = scrollEl.scrollTop;
        const notify = document.querySelector('[data-step-kind="notify"]');
        notify.click();
        const after = scrollEl.scrollTop;
        const quickCount = document.querySelectorAll('#wfcQuickStepsPin .wfc-quick-card').length;
        return { before, after, quickCount, nodes: document.querySelectorAll('#wfcStage .wfc-node').length };
      })()`);
      assert.ok(scrollCheck.before > 400, `Expected 16+ member #wfcLeftScroll scrollTop > 400, got ${scrollCheck.before}`);
      assert.ok(Math.abs(scrollCheck.after - scrollCheck.before) <= 2, `Lower sidebar scrollTop jumped after clicking notify: before=${scrollCheck.before}, after=${scrollCheck.after}`);
      assert.equal(scrollCheck.quickCount, 4, 'Fixed 2x2 quick step cards must remain pinned at top');
      assert.equal(scrollCheck.nodes, 3, 'Clicking notify must add 1 node (total 3)');
      await browser.screenshot(path.join(shotsDir, '01-sidebar-scroll-preserved.png'));

      // Group collapse preserves #wfcLeftScroll.scrollTop, search never hides the 4 fixed quick cards, and clearing search restores exact scrollTop!
      const collapseCheck = await browser.eval(`(() => {
        const scrollEl = document.getElementById('wfcLeftScroll');
        scrollEl.scrollTop = 360;
        const pre = scrollEl.scrollTop;
        window.workflowCanvas.toggleSidebarGroup('members');
        const collapsedCount = document.querySelectorAll('.wfc-member-btn').length;
        const rolesVisible = document.querySelectorAll('.wfc-role-btn').length;
        // Filter while members group is collapsed still matches Grok AND keeps all 4 fixed quick cards visible!
        const inp = document.getElementById('wfcSidebarSearch');
        inp.value = 'Grok';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        const grokMatched = document.querySelectorAll('.wfc-member-btn').length;
        const quickDuringSearch = document.querySelectorAll('#wfcQuickStepsPin .wfc-quick-card').length;
        // Clear filter restores collapsed state & scrollTop
        document.getElementById('wfcSidebarSearchClear').click();
        const afterClearCollapsed = document.querySelectorAll('.wfc-member-btn').length;
        // Re-expand members and test search by role name -> clear restores exact scrollTop!
        window.workflowCanvas.toggleSidebarGroup('members');
        scrollEl.scrollTop = 420;
        inp.value = '开发工程师';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        const roleMatches = document.querySelectorAll('.wfc-role-btn').length;
        document.getElementById('wfcSidebarSearchClear').click();
        const restoredScroll = scrollEl.scrollTop;
        return { pre, collapsedCount, rolesVisible, grokMatched, quickDuringSearch, afterClearCollapsed, roleMatches, restoredScroll };
      })()`);
      assert.equal(collapseCheck.collapsedCount, 0, 'Collapsing members group must hide member cards');
      assert.ok(collapseCheck.rolesVisible >= 5, 'Roles group must stay visible when members collapsed');
      assert.equal(collapseCheck.grokMatched, 1, 'Search must still surface matching member from collapsed group');
      assert.equal(collapseCheck.quickDuringSearch, 4, 'Search must NEVER hide the 4 fixed quick step cards');
      assert.equal(collapseCheck.afterClearCollapsed, 0, 'Clearing search must preserve collapsed group state');
      assert.ok(collapseCheck.roleMatches >= 1, 'Search by role name (开发工程师) must match developer role');
      assert.ok(Math.abs(collapseCheck.restoredScroll - 420) <= 4, `Clearing search must restore prior scrollTop=420, got ${collapseCheck.restoredScroll}`);

      // 3) Priority 1 + 2: Unsaved indicator, beforeunload, preset switch CANCEL & CONFIRM, FULL Undo/Redo (graph + name + budget)
      assert.equal(await browser.eval(`window.workflowCanvas.isDirty()`), true, 'Canvas with added notify node must be dirty');
      assert.equal(await browser.eval(`document.getElementById('wfcDirtyBadge')?.classList.contains('hidden')`), false, 'Dirty badge must be visible');
      const dirtyUnloadPrevented = await browser.eval(`(() => {
        const ev = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(ev);
        return ev.defaultPrevented;
      })()`);
      assert.equal(dirtyUnloadPrevented, true, 'Dirty canvas must trigger beforeunload protection');

      // Preset switch -> CANCEL branch keeps original 3 nodes & title
      await browser.eval(`(() => {
        const sel = document.getElementById('wfcPresetSelect');
        sel.value = 'dev_audit_gate';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await browser.waitForSelector('#wfcConfirmModal');
      await browser.screenshot(path.join(shotsDir, '02-preset-confirm-modal.png'));
      await browser.eval(`document.getElementById('wfcConfirmCancelBtn').click()`);
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 3, 'Cancelling preset switch must keep 3 nodes');
      assert.equal(await browser.eval(`document.getElementById('wfcNameInput').value`), '空白画布工作流', 'Cancelling preset switch must keep original title');

      // Preset switch -> CONFIRM branch switches to dev_audit_gate (5 nodes + new title), then budget change to 6, then Undo/Redo verifies FULL recovery!
      await browser.eval(`(() => {
        const sel = document.getElementById('wfcPresetSelect');
        sel.value = 'dev_audit_gate';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await browser.waitForSelector('#wfcConfirmModal');
      await browser.eval(`document.getElementById('wfcConfirmDiscardBtn').click()`);
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 5);
      assert.equal(await browser.eval(`document.getElementById('wfcNameInput').value`), '开发 → 复验 → 人工确认 → 交付');

      // Change round budget to 6 -> verify display & reject edges updated -> Undo restores budget=3 -> Undo again restores 3 nodes AND original title '空白画布工作流'!
      await browser.eval(`window.workflowCanvas.updateBudget(6)`);
      assert.equal(await browser.eval(`window.workflowCanvas.getDebugState().defaultMaxRounds`), 6);

      await browser.eval(`window.workflowCanvas.undo()`); // undo budget 6 -> 3
      assert.equal(await browser.eval(`window.workflowCanvas.getDebugState().defaultMaxRounds`), 3, 'Undo must restore defaultMaxRounds to 3');

      await browser.eval(`window.workflowCanvas.undo()`); // undo preset switch -> 3 nodes + '空白画布工作流'!
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 3, 'Undo after preset switch must restore 3 nodes');
      assert.equal(await browser.eval(`document.getElementById('wfcNameInput').value`), '空白画布工作流', 'Undo after preset switch must restore original title');

      // Redo brings back preset (5 nodes + title) and budget=6!
      await browser.eval(`window.workflowCanvas.redo()`);
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 5);
      assert.equal(await browser.eval(`document.getElementById('wfcNameInput').value`), '开发 → 复验 → 人工确认 → 交付');
      await browser.eval(`window.workflowCanvas.redo()`);
      assert.equal(await browser.eval(`window.workflowCanvas.getDebugState().defaultMaxRounds`), 6, 'Redo must restore budget=6');

      // 4) Text input coalescing + native input Ctrl+Z vs canvas focus Ctrl+Z / Ctrl+Shift+Z / Ctrl+S
      const histBeforeTyping = await browser.eval(`window.workflowCanvas.getDebugState().historyLen`);
      await browser.eval(`(() => {
        const inp = document.getElementById('wfcNameInput');
        inp.focus();
        for (const ch of ['手', '打', '草', '稿', '名']) {
          inp.value = (inp.value === '开发 → 复验 → 人工确认 → 交付' ? '' : inp.value) + ch;
          inp.dispatchEvent(new Event('input', { bubbles: true }));
        }
        // Ctrl+Z while focused inside text input must NOT trigger canvas graph undo!
        const ev = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true });
        inp.dispatchEvent(ev);
      })()`);
      assert.equal(await browser.eval(`document.getElementById('wfcNameInput').value`), '手打草稿名', 'Ctrl+Z inside input must NOT hijack to canvas undo');
      // Blur commits coalesced single history entry (NOT 5 per-char entries!)
      await browser.eval(`(() => { const inp = document.getElementById('wfcNameInput'); inp.blur(); inp.dispatchEvent(new FocusEvent('blur')); })()`);
      const histAfterTyping = await browser.eval(`window.workflowCanvas.getDebugState().historyLen`);
      assert.equal(histAfterTyping, histBeforeTyping + 1, `Multi-char typing must coalesce to 1 history entry (before=${histBeforeTyping}, after=${histAfterTyping})`);

      // Canvas-focused Ctrl+Z undoes the coalesced rename; Ctrl+Shift+Z redoes it!
      await browser.eval(`(() => {
        document.getElementById('wfcStageWrap').dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
      })()`);
      assert.equal(await browser.eval(`document.getElementById('wfcNameInput').value`), '开发 → 复验 → 人工确认 → 交付', 'Canvas Ctrl+Z must undo coalesced rename');
      await browser.eval(`(() => {
        document.getElementById('wfcStageWrap').dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
      })()`);
      assert.equal(await browser.eval(`document.getElementById('wfcNameInput').value`), '手打草稿名', 'Canvas Ctrl+Shift+Z must redo coalesced rename');

      // Return button CANCEL & ESC & DISCARD verification
      await browser.eval(`document.getElementById('wfcBackBtn').click()`);
      await browser.waitForSelector('#wfcConfirmModal');
      await browser.pressEscape();
      assert.equal(await browser.eval(`Boolean(document.getElementById('wfcConfirmModal'))`), false, 'Escape must dismiss confirm modal');
      assert.equal(await browser.eval(`Boolean(document.getElementById('wfcOverlayRoot'))`), true, 'Escape on confirm modal must keep canvas open');

      // Save via Ctrl+S shortcut!
      await browser.eval(`(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }));
      })()`);
      await waitUntil(() => browser.eval(`!document.getElementById('wfcOverlayRoot')`), 'Ctrl+S saves and closes cleanly without confirm modal');

      // 5) Safe saveAsNew (never mutates id/version/name before HTTP success) + double-submit lock + 409 conflict draft preservation
      const savedList = (await apiJson(baseUrl, '/api/pipelines')).data.pipelines;
      const origPl = savedList.find((p) => p.name === '手打草稿名');
      assert.ok(origPl, 'Ctrl+S must have persisted 手打草稿名');
      assert.equal(origPl.defaultMaxRounds, 6, 'Saved pipeline must persist restored budget=6 consistently');
      const rejectEdgesSaved = (origPl.graph?.edges || []).filter((e) => e.sourcePort === 'reject');
      assert.ok(rejectEdgesSaved.length >= 1 && rejectEdgesSaved.every((e) => e.maxRounds === 6), 'Reject edges execution rules must match displayed budget=6');

      // Re-open original saved pipeline in edit mode
      await browser.eval(`window.appUI.openCanvasEditor(${JSON.stringify(origPl.id)})`);
      await browser.waitForSelector('#wfcSaveAsBtn');
      const origStateBeforeFail = await browser.eval(`window.workflowCanvas.getDebugState()`);
      assert.equal(origStateBeforeFail.id, origPl.id);
      assert.equal(origStateBeforeFail.isEdit, true);
      assert.equal(origStateBeforeFail.version, 1);

      // Disconnect a forward edge so saveAsNew fails with HTTP 400 -> MUST keep original id/isEdit/version/name intact!
      await browser.eval(`(() => {
        const edge = document.querySelector('.wfc-edge.forward');
        window.workflowCanvas.deleteEdge(edge.dataset.edgeId);
      })()`);
      const httpErrCountBeforeExpected = browser.httpErrors.length;
      const saveAsFailedRes = await browser.eval(`window.workflowCanvas.saveAsNew()`);
      assert.equal(saveAsFailedRes, false, 'Invalid graph saveAsNew must fail');
      const origStateAfterFail = await browser.eval(`window.workflowCanvas.getDebugState()`);
      assert.equal(origStateAfterFail.id, origPl.id, 'Failed saveAsNew MUST preserve original id');
      assert.equal(origStateAfterFail.isEdit, true, 'Failed saveAsNew MUST preserve isEdit=true');
      assert.equal(origStateAfterFail.version, 1, 'Failed saveAsNew MUST preserve version=1');
      assert.equal(origStateAfterFail.name, '手打草稿名', 'Failed saveAsNew MUST preserve original name');
      assert.equal(origStateAfterFail.expectedRevision, origPl.revision, 'Failed saveAsNew MUST preserve expectedRevision');
      assert.equal(origStateAfterFail.dirty, true, 'Draft must remain dirty & open after failed saveAsNew');

      // Undo edge deletion, rename to '原模板已更新v2', and invoke concurrent save + saveAsNew (shared lock -> ONLY 1 wins, original updated to v2!)
      await browser.eval(`(() => {
        window.workflowCanvas.undo();
        const inp = document.getElementById('wfcNameInput');
        inp.value = '原模板已更新v2';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.blur();
      })()`);
      const concurrentRes = await browser.eval(`Promise.all([window.workflowCanvas.save(false), window.workflowCanvas.saveAsNew()])`);
      assert.deepEqual(concurrentRes, [true, false], 'Shared submit lock must allow first save and block overlapping saveAsNew');
      await waitUntil(() => browser.eval(`!document.getElementById('wfcOverlayRoot')`), 'Original template saved cleanly after failed saveAsNew');

      const afterUpdateList = (await apiJson(baseUrl, '/api/pipelines')).data.pipelines;
      const updatedOrig = afterUpdateList.find((p) => p.id === origPl.id);
      assert.ok(updatedOrig && updatedOrig.name === '原模板已更新v2' && updatedOrig.version === 2, `Original pipeline must update to v2: ${JSON.stringify(updatedOrig)}`);

      // Re-open v2, edit name, externally bump revision on server to trigger 409 conflict -> draft MUST be preserved!
      await browser.eval(`window.appUI.openCanvasEditor(${JSON.stringify(origPl.id)})`);
      await browser.waitForSelector('#wfcSaveAsBtn');
      await browser.eval(`(() => {
        const inp = document.getElementById('wfcNameInput');
        inp.value = '冲突保留草稿';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.blur();
      })()`);
      const bumpRes = await apiJson(baseUrl, `/api/pipelines/${encodeURIComponent(origPl.id)}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: '外部并发修改',
          description: updatedOrig.description,
          purpose: updatedOrig.purpose,
          defaultMaxRounds: updatedOrig.defaultMaxRounds,
          expectedRevision: updatedOrig.revision,
          graph: updatedOrig.graph,
        }),
      });
      assert.equal(bumpRes.status, 200, 'External revision bump must succeed');

      const conflictSaveRes = await browser.eval(`window.workflowCanvas.save(false)`);
      assert.equal(conflictSaveRes, false, 'Stale expectedRevision save must fail 409');
      const afterConflictState = await browser.eval(`window.workflowCanvas.getDebugState()`);
      assert.equal(afterConflictState.name, '冲突保留草稿', '409 conflict must preserve edited draft name');
      assert.equal(afterConflictState.dirty, true, '409 conflict must keep dirty state');
      assert.equal(await browser.eval(`Boolean(document.getElementById('wfcOverlayRoot'))`), true, '409 conflict must keep editor open');

      // Now saveAsNew succeeds cleanly as a new copy without losing the conflicted draft!
      const saveAsOk = await browser.eval(`window.workflowCanvas.saveAsNew()`);
      assert.equal(saveAsOk, true, 'saveAsNew must succeed cleanly after 409 conflict');
      await waitUntil(() => browser.eval(`!document.getElementById('wfcOverlayRoot')`), 'overlay closed after saveAsNew');
      const finalList = (await apiJson(baseUrl, '/api/pipelines')).data.pipelines;
      const copyPl = finalList.find((p) => p.name === '冲突保留草稿（副本）');
      assert.ok(copyPl && copyPl.id !== origPl.id && copyPl.version === 1, 'Successful saveAsNew must create distinct v1 copy');

      // Verify ZERO draft/prompt/key leaked into localStorage or sessionStorage!
      const storageAfter = await browser.eval(`({
        local: Object.keys(localStorage).sort(),
        session: Object.keys(sessionStorage).sort(),
      })`);
      assert.deepEqual(storageAfter, storageBefore, `Canvas must NEVER persist drafts/prompts/keys to browser storage: before=${JSON.stringify(storageBefore)}, after=${JSON.stringify(storageAfter)}`);

      // Only the 2 intentional server error tests (400 saveAsNew invalid graph + 409 conflict) should have produced >=400 responses
      const unexpectedHttp = browser.httpErrors.slice(0, httpErrCountBeforeExpected).concat(
        browser.httpErrors.slice(httpErrCountBeforeExpected).filter((e) => !/^(400|409)\s+.*\/api\/pipelines/.test(e))
      );
      assert.equal(unexpectedHttp.length, 0, `Unexpected HTTP errors: ${unexpectedHttp.join('; ')}`);
      assert.equal(browser.pageErrors.length, 0, `Page errors: ${browser.pageErrors.join('; ')}`);
      assert.equal(browser.externalRequests.length, 0, `External requests: ${browser.externalRequests.join('; ')}`);
      console.log(`[P2.1-D] Test 5 screenshots saved to: ${shotsDir}`);
    } finally {
      await browser.close();
      await stopHub(hubProc);
      rmDirSafe(dataDir);
      if (process.env.KEEP_P21D_SHOTS === '0') {
        rmDirSafe(shotsDir);
      }
    }
  });

  // --------------------------------------------------------------------------
  // Test 6: Fixed 2x2 Quick-Step Cards (1366x768 & 1024x640), Real-Pointer Edge
  //         Split-Insert on Forward & Approve Edges (under Zoom + Pan), Local Shift
  //         Anti-Overlap, Reject-Edge Block, Escape Cancel, 1-Undo / 1-Redo, Audit
  //         "不通过时退回开发" Toggle (Nearest Upstream / Multi-Candidate / No-Upstream),
  //         Save + Reload + Real Simulated Run (开发 -> 复验拒绝 -> 开发重交 -> 复验通过 -> 汇总交付)
  // --------------------------------------------------------------------------
  await test('Fixed 2x2 quick cards, real-pointer edge split-insert (forward/approve/zoom/pan/reject-block/undo/redo), audit reject toggle, & full simulated run', async () => {
    const dataDir = makeTempDir('comb-p21d-edgeins-data-');
    const wsDir = makeTempDir('comb-p21d-edgeins-ws-');
    const mockDir = makeTempDir('comb-p21d-edgeins-mock-');
    const shotsDir = makeTempDir('comb-p21d-edgeins-shots-');
    const cliTraceFile = path.join(mockDir, 'cli-trace.jsonl');
    const apiTrace = [];
    const mockApi = createMockOpenAiServer(apiTrace);
    const mockApiBase = await mockApi.listen();
    const mockDshScript = writeMockDshScript(mockDir, cliTraceFile);
    const hubProc = spawnHub(dataDir);
    const browser = new HeadlessBrowser(browserBin);
    try {
      const baseUrl = await waitForUrl(hubProc);
      for (const ag of [
        {
          id: 'ins-dev',
          name: '模拟开发(CLI)',
          role: '开发工程师',
          adapter: 'cli',
          config: { cliPreset: 'dsh', nodePath: process.execPath, dshBinPath: mockDshScript, cliModel: 'dev-m', cliTimeoutSec: 60 },
        },
        {
          id: 'ins-aud',
          name: '模拟复验(API)',
          role: '代码审计员',
          adapter: 'api',
          config: { apiFormat: 'openai', apiBaseUrl: mockApiBase, apiKey: 'tok-aud', model: 'aud-m' },
        },
        {
          id: 'ins-coord',
          name: '模拟汇总(API)',
          role: '统筹师',
          adapter: 'api',
          config: { apiFormat: 'openai', apiBaseUrl: mockApiBase, apiKey: 'tok-coord', model: 'coord-m' },
        },
      ]) {
        const r = await apiJson(baseUrl, '/api/agents', { method: 'POST', body: JSON.stringify(ag) });
        assert.ok(r.status === 200 || r.status === 201);
      }
      await apiJson(baseUrl, '/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          defaultRoles: {
            developer: 'ins-dev',
            auditor: 'ins-aud',
            coordinator: 'ins-coord',
            architect: 'ins-coord',
            reviewer: 'ins-aud',
          },
        }),
      });

      await browser.launch(baseUrl);
      await browser.setViewport(1366, 768);
      await browser.goto(`${baseUrl}/#/workflows`);
      await browser.waitForSelector('#createCanvasWorkflowBtn');
      await browser.eval(`Array.from(document.querySelectorAll('.wf-quickstart-card')).find(b => b.innerText.includes('空白画布')).click()`);
      await browser.waitForSelector('#wfcOverlayRoot');
      await new Promise((r) => setTimeout(r, 350));

      // 1) Verify fixed 2x2 quick cards order, labels, non-duplication, and unclipped geometry at 1366x768 AND smaller 1024x640
      const checkQuickCards = async (vpLabel) => {
        const info = await browser.eval(`(() => {
          const left = document.querySelector('.wfc-left').getBoundingClientRect();
          const cards = Array.from(document.querySelectorAll('#wfcQuickStepsPin .wfc-quick-card')).map((el) => {
            const r = el.getBoundingClientRect();
            return {
              kind: el.dataset.stepKind,
              title: el.querySelector('strong')?.innerText?.trim() || '',
              l: Math.round(r.left),
              t: Math.round(r.top),
              r: Math.round(r.right),
              b: Math.round(r.bottom),
              w: Math.round(r.width),
              h: Math.round(r.height),
              unclipped: r.width > 60 && r.height > 32 && r.left >= left.left && r.right <= left.right + 1 && r.top >= left.top && r.bottom <= left.bottom,
            };
          });
          const dupInGroups = document.querySelectorAll('#wfcLeftGroups [data-step-kind]').length;
          const scrollBox = document.getElementById('wfcLeftScroll')?.getBoundingClientRect();
          return { cards, dupInGroups, scrollH: scrollBox ? Math.round(scrollBox.height) : 0 };
        })()`);
        assert.equal(info.dupInGroups, 0, `${vpLabel}: step cards must NOT be duplicated in lower groups`);
        assert.deepEqual(
          info.cards.map((c) => [c.kind, c.title]),
          [
            ['work', '开发'],
            ['audit', '复验'],
            ['human_gate', '人工确认'],
            ['notify', '汇总交付'],
          ],
          `${vpLabel}: fixed 2x2 cards must match exact order & Chinese labels`
        );
        assert.ok(info.cards.every((c) => c.unclipped), `${vpLabel}: all 4 quick cards must be unclipped: ${JSON.stringify(info.cards)}`);
        // Verify 2x2 layout (row 0 = cards 0,1; row 1 = cards 2,3; col 0 = cards 0,2; col 1 = cards 1,3)
        assert.ok(Math.abs(info.cards[0].t - info.cards[1].t) <= 2 && info.cards[2].t > info.cards[0].t + 30 && Math.abs(info.cards[2].t - info.cards[3].t) <= 2, `${vpLabel}: must be 2 rows`);
        assert.ok(Math.abs(info.cards[0].l - info.cards[2].l) <= 2 && info.cards[1].l > info.cards[0].l + 60 && Math.abs(info.cards[1].l - info.cards[3].l) <= 2, `${vpLabel}: must be 2 cols`);
        assert.ok(info.scrollH > 220, `${vpLabel}: lower scroll area must retain ample height for members & roles, got ${info.scrollH}`);
      };
      await checkQuickCards('1366x768');

      // Test smaller window 1024x640 -> 4 quick cards stay unclipped AND below can still drag member & 开发工程师!
      await browser.setViewport(1024, 640);
      await new Promise((r) => setTimeout(r, 150));
      await checkQuickCards('1024x640');
      await browser.screenshot(path.join(shotsDir, '00-compact-1024x640.png'));
      // Verify search in lower box never hides the 4 quick cards
      await browser.eval(`(() => { const inp = document.getElementById('wfcSidebarSearch'); inp.value = '开发工程师'; inp.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcQuickStepsPin .wfc-quick-card').length`), 4, 'Search must not hide 4 fixed quick cards');
      assert.ok((await browser.eval(`document.querySelectorAll('#wfcLeftGroups .wfc-role-btn[data-role-slot="developer"]').length`)) === 1, '开发工程师 must be reachable below');
      await browser.eval(`window.workflowCanvas.clearSidebarSearch()`);
      await browser.setViewport(1366, 768);
      await new Promise((r) => setTimeout(r, 150));

      // Helper for real pointer drag from any card selector to exact viewport (tx, ty)
      const getRect = (sel) =>
        browser.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width/2, cy: r.y + r.height/2 }; })()`);

      async function dragCardToPoint(sel, tx, ty, opts = {}) {
        const m = await getRect(sel);
        assert.ok(m, `Missing card ${sel}`);
        await browser.mouseMove(m.cx, m.cy, 0);
        await browser.mouseDown(m.cx, m.cy);
        const steps = 16;
        for (let i = 1; i <= steps; i++) {
          await browser.mouseMove(Math.round(m.cx + ((tx - m.cx) * i) / steps), Math.round(m.cy + ((ty - m.cy) * i) / steps), 1);
        }
        await browser.mouseMove(tx + 1, ty + 1, 1);
        await new Promise((r) => setTimeout(r, 120));
        const mid = await browser.eval(`({
          targetEdges: document.querySelectorAll('#wfcStage .wfc-edge.edge-insert-target').length,
          invalidEdges: document.querySelectorAll('#wfcStage .wfc-edge.edge-insert-invalid').length,
          previewText: document.getElementById('wfcEdgeInsertPreview')?.innerText?.trim() || '',
          previewInvalid: Boolean(document.getElementById('wfcEdgeInsertPreview')?.classList?.contains('invalid')),
          hasGhost: Boolean(document.getElementById('wfcDragGhost')),
        })`);
        if (opts.shot) await browser.screenshot(path.join(shotsDir, opts.shot));
        if (opts.escape) await browser.pressEscape();
        await browser.mouseUp(tx, ty);
        await new Promise((r) => setTimeout(r, 220));
        return mid;
      }

      const getEdgeMidViewport = (predicateJs) =>
        browser.eval(`(() => {
          const stage = document.getElementById('wfcStage');
          const sr = stage.getBoundingClientRect();
          const zoom = sr.width / parseFloat(stage.style.width || '1600');
          const edges = Array.from(document.querySelectorAll('#wfcStage .wfc-edge')).map(el => ({
            id: el.dataset.edgeId,
            port: el.dataset.sourcePort,
            isReject: el.classList.contains('reject'),
          }));
          const found = edges.find(${predicateJs});
          if (!found) return null;
          const geom = window.workflowCanvas.getEdgeGeometry({ id: found.id, source: found.source, target: found.target, sourcePort: found.port });
          return found;
        })()`);

      // Build initial 2-step chain: 开始 -> 开发(ins-dev) -> 汇总交付(ins-coord) -> 结束
      await browser.eval(`(() => {
        const inp = document.getElementById('wfcNameInput');
        inp.value = '连线插入闭环实跑流程';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new FocusEvent('blur'));
        // Click 开发 & 汇总交付 from the pinned 2x2 grid
        document.querySelector('#wfcQuickStepsPin [data-step-kind="work"]').click();
        const devNode = Array.from(document.querySelectorAll('#wfcStage .wfc-node.work'))[0];
        window.workflowCanvas.updateNode(devNode.dataset.nodeId, 'bindingMode', 'fixed', true);
        window.workflowCanvas.updateNode(devNode.dataset.nodeId, 'agentId', 'ins-dev', true);
        window.workflowCanvas.updateNode(devNode.dataset.nodeId, 'promptTemplate', '请完成开发：\\n{{input}}\\n{{#if last_audit}}\\n返工意见：{{last_audit}}\\n{{/if}}');
        document.querySelector('#wfcQuickStepsPin [data-step-kind="notify"]').click();
        const notifyNode = Array.from(document.querySelectorAll('#wfcStage .wfc-node.notify'))[0];
        window.workflowCanvas.updateNode(notifyNode.dataset.nodeId, 'bindingMode', 'fixed', true);
        window.workflowCanvas.updateNode(notifyNode.dataset.nodeId, 'agentId', 'ins-coord', true);
        window.workflowCanvas.updateNode(notifyNode.dataset.nodeId, 'promptTemplate', '请汇总交付：\\n{{prev_output}}');
        window.workflowCanvas.toggleInspector(false);
      })()`);
      await waitUntil(() => browser.eval(`document.getElementById('wfcValidateBadge')?.innerText?.includes('校验通过（2 步）')`), '2-step base chain valid');

      // Helper to read exact viewport center of any edge matching sourceKind -> targetKind (or reject)
      const findEdgeViewportPoint = async (mode) =>
        browser.eval(`(() => {
          const stage = document.getElementById('wfcStage');
          const sr = stage.getBoundingClientRect();
          const zoom = sr.width / parseFloat(stage.style.width || '1600');
          const mode = ${JSON.stringify(mode)};
          const svgEdges = Array.from(document.querySelectorAll('#wfcStage .wfc-edge'));
          for (const g of svgEdges) {
            const line = g.querySelector('.wfc-edge-line');
            const len = line.getTotalLength();
            const pt = line.getPointAtLength(len * 0.5);
            const vx = Math.round(sr.left + pt.x * zoom);
            const vy = Math.round(sr.top + pt.y * zoom);
            const isRej = g.classList.contains('reject');
            const port = g.dataset.sourcePort || '';
            if (mode === 'reject' && isRej) return { id: g.dataset.edgeId, vx, vy, port };
            if (mode === 'approve' && !isRej && port === 'approve') return { id: g.dataset.edgeId, vx, vy, port };
            if (mode === 'dev_to_notify' && !isRej) {
              // Middle forward edge in 3-edge chain (index 1: dev -> notify)
              if (svgEdges.filter(x => !x.classList.contains('reject'))[1] === g) {
                return { id: g.dataset.edgeId, vx, vy, port };
              }
            }
          }
          return null;
        })()`);

      // 2) Test ZOOM (120%) + PAN (scrollLeft=120, scrollTop=30) + Real-Pointer Edge Split-Insert of 「复验」 onto 开发 -> 汇总交付!
      await browser.eval(`(() => {
        window.workflowCanvas.zoomBy(0.2);
        const wrap = document.getElementById('wfcStageWrap');
        wrap.scrollLeft = 120;
        wrap.scrollTop = 30;
      })()`);
      const preInsertSnap = await browser.eval(`({
        nodes: Array.from(document.querySelectorAll('#wfcStage .wfc-node')).map(n => ({ id: n.dataset.nodeId, l: n.style.left, t: n.style.top })),
        edges: document.querySelectorAll('#wfcStage .wfc-edge').length,
      })`);
      const fwdEdgePt = await findEdgeViewportPoint('dev_to_notify');
      assert.ok(fwdEdgePt, 'Must locate forward edge 开发 -> 汇总交付 under zoom+pan');

      // First test Escape cancel over that forward edge -> 0 nodes added, 0 residual DOM!
      const escMid = await dragCardToPoint('#wfcQuickStepsPin [data-step-kind="audit"]', fwdEdgePt.vx, fwdEdgePt.vy, { escape: true });
      assert.equal(escMid.targetEdges, 1, 'Hovering forward edge must highlight exactly 1 target edge');
      assert.ok(escMid.previewText.includes('开发') && escMid.previewText.includes('汇总交付'), `Preview must show between which 2 steps: ${escMid.previewText}`);
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), preInsertSnap.nodes.length, 'Escape over edge must not insert node');
      assert.equal(await browser.eval(`Boolean(document.getElementById('wfcEdgeInsertPreview') || document.getElementById('wfcDragGhost'))`), false, 'Zero residual preview after Escape');

      // Now perform actual real-pointer drop of 「复验」 onto 开发 -> 汇总交付 under zoom 120% + pan!
      const insMid = await dragCardToPoint('#wfcQuickStepsPin [data-step-kind="audit"]', fwdEdgePt.vx, fwdEdgePt.vy, {
        shot: '01-edge-insert-hover-preview.png',
      });
      assert.equal(insMid.targetEdges, 1);
      assert.equal(insMid.invalidEdges, 0);
      assert.ok(insMid.previewText.includes('开发') && insMid.previewText.includes('汇总交付'));
      await browser.screenshot(path.join(shotsDir, '02-edge-inserted-audit.png'));

      const postInsert = await browser.eval(`(() => {
        const nodes = Array.from(document.querySelectorAll('#wfcStage .wfc-node')).map(n => {
          const r = n.getBoundingClientRect();
          return { id: n.dataset.nodeId, kind: n.className, l: parseInt(n.style.left, 10), t: parseInt(n.style.top, 10), r };
        });
        // Check zero bounding-box overlap between any two nodes!
        let overlap = false;
        for (let i = 0; i < nodes.length; i++) {
          for (let j = i + 1; j < nodes.length; j++) {
            const a = nodes[i].r, b = nodes[j].r;
            if (a.left < b.right - 2 && a.right > b.left + 2 && a.top < b.bottom - 2 && a.bottom > b.top + 2) overlap = true;
          }
        }
        return {
          nodeCount: nodes.length,
          edgeCount: document.querySelectorAll('#wfcStage .wfc-edge').length,
          approveEdges: document.querySelectorAll('#wfcStage .wfc-edge[data-source-port="approve"]').length,
          overlap,
          hasRejectToggle: Boolean(document.getElementById('wfcAuditRejectToggle')),
          rejectChecked: Boolean(document.getElementById('wfcAuditRejectToggle')?.checked),
        };
      })()`);
      assert.equal(postInsert.nodeCount, preInsertSnap.nodes.length + 1, 'Split-insert must add exactly 1 node');
      assert.equal(postInsert.edgeCount, preInsertSnap.edges + 1, 'Split-insert must split ONLY target edge into 2 (+1 net edge)');
      assert.equal(postInsert.approveEdges, 1, 'Inserted audit node outgoing edge must use approve port');
      assert.equal(postInsert.overlap, false, 'Local spacing shift must prevent any node overlap');
      assert.equal(postInsert.hasRejectToggle, true, 'Audit inspector must show 「不通过时退回开发」 checkbox');

      // 3) Single Undo restores 100% EXACT original graph & positions; Single Redo restores split-insert!
      await browser.eval(`window.workflowCanvas.undo()`);
      const afterUndo = await browser.eval(`({
        nodes: Array.from(document.querySelectorAll('#wfcStage .wfc-node')).map(n => ({ id: n.dataset.nodeId, l: n.style.left, t: n.style.top })),
        edges: document.querySelectorAll('#wfcStage .wfc-edge').length,
      })`);
      assert.deepEqual(afterUndo, preInsertSnap, 'Single Undo must restore exact original graph and pre-shift positions');
      await browser.eval(`window.workflowCanvas.redo()`);
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), preInsertSnap.nodes.length + 1, 'Single Redo must restore split-inserted node');
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-edge').length`), preInsertSnap.edges + 1, 'Single Redo must restore split edges');

      // 4) Split-insert 「人工确认」 onto the APPROVE edge (复验 --[approve]--> 汇总交付), verify sourcePort="approve" preserved, then undo!
      await browser.eval(`(() => { window.workflowCanvas.toggleInspector(false); window.workflowCanvas.fitView(); })()`);
      const approveEdgePt = await findEdgeViewportPoint('approve');
      assert.ok(approveEdgePt, 'Must locate approve edge from 复验 -> 汇总交付');
      const appMid = await dragCardToPoint('#wfcQuickStepsPin [data-step-kind="human_gate"]', approveEdgePt.vx, approveEdgePt.vy);
      assert.equal(appMid.targetEdges, 1, 'Approve edge must be highlighted as valid insert target');
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-edge[data-source-port="approve"]').length`), 2, 'Splitting approve edge with human_gate must preserve source approve port AND create approve out port (2 approve edges)');
      await browser.eval(`window.workflowCanvas.undo()`);
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node.human_gate').length`), 0);

      // 5) Audit 「不通过时退回开发」 toggle: bind ins-aud, check toggle -> defaults to nearest upstream 开发, set maxRounds=2, then test REJECT DASHED EDGE block!
      await browser.eval(`(() => {
        const audEl = document.querySelector('#wfcStage .wfc-node.audit');
        window.workflowCanvas.selectNode(audEl.dataset.nodeId);
        window.workflowCanvas.updateNode(audEl.dataset.nodeId, 'bindingMode', 'fixed', true);
        window.workflowCanvas.updateNode(audEl.dataset.nodeId, 'agentId', 'ins-aud', true);
        const cb = document.getElementById('wfcAuditRejectToggle');
        cb.checked = true;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
        const maxInp = document.querySelector('#wfcInspector input[data-field="maxRounds"]');
        maxInp.value = '2';
        maxInp.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-edge.reject').length`), 1, 'Checking 不通过时退回开发 must create reject edge to nearest upstream dev');

      // Multi-candidate upstream check & switch-does-not-break-other-reject-edge check:
      // Insert a 2nd work node upstream of 开发 -> audit inspector must offer BOTH candidates and keep nearest 开发 as default!
      await browser.eval(`(() => {
        const firstEdge = Array.from(document.querySelectorAll('#wfcStage .wfc-edge.forward'))[0];
        window.workflowCanvas.insertNodeOnEdge(firstEdge.dataset.edgeId, { kind: 'step', stepKind: 'work' });
        const audEl = document.querySelector('#wfcStage .wfc-node.audit');
        window.workflowCanvas.selectNode(audEl.dataset.nodeId);
      })()`);
      const multiCand = await browser.eval(`(() => {
        const sel = document.querySelector('#wfcInspector select[data-field="rejectTarget"]');
        const opts = sel ? Array.from(sel.options).map(o => ({ v: o.value, t: o.textContent.trim() })).filter(x => x.v) : [];
        return { count: opts.length, currentVal: sel?.value || '' };
      })()`);
      assert.equal(multiCand.count, 2, `Audit node with 2 upstream work nodes must list 2 candidates, got ${JSON.stringify(multiCand)}`);
      await browser.eval(`window.workflowCanvas.undo()`); // remove extra upstream work node (back to clean 3-step graph)

      // Verify toggling reject OFF and back ON does not break any other reject edge, and check no-upstream audit explanation
      await browser.eval(`(() => {
        // Drop an isolated audit node on blank canvas to verify no-upstream explanation
        window.workflowCanvas.addNode('audit', { position: { x: 100, y: 420 }, openInspector: true });
      })()`);
      const noUpInfo = await browser.eval(`({
        disabled: Boolean(document.getElementById('wfcAuditRejectToggle')?.disabled),
        noteText: document.getElementById('wfcAuditNoUpstreamNote')?.innerText || '',
      })`);
      assert.equal(noUpInfo.disabled, true, 'Audit node with no upstream dev must disable reject checkbox');
      assert.ok(noUpInfo.noteText.includes('上游暂无开发环节'), `No-upstream audit must explain reason: ${noUpInfo.noteText}`);
      await browser.eval(`window.workflowCanvas.undo()`); // remove isolated audit node

      // Codex #32 pre-check supplement regression: blank canvas -> click 人工确认 -> click 复验 ->
      // 「不通过时退回开发」MUST be disabled & NEVER auto-connect to human_gate/notify/audit, while explicit manual reject edge stays preserved!
      await browser.eval(`(() => {
        window.workflowCanvas.applyPreset('blank');
        document.querySelector('#wfcQuickStepsPin [data-step-kind="human_gate"]').click();
        document.querySelector('#wfcQuickStepsPin [data-step-kind="audit"]').click();
      })()`);
      const nonWorkUpInfo = await browser.eval(`(() => {
        const audEl = document.querySelector('#wfcStage .wfc-node.audit');
        window.workflowCanvas.selectNode(audEl.dataset.nodeId);
        const cb = document.getElementById('wfcAuditRejectToggle');
        const note = document.getElementById('wfcAuditNoUpstreamNote')?.innerText || '';
        const rejBefore = document.querySelectorAll('#wfcStage .wfc-edge.reject').length;
        // Defensive toggle call must NOT create reject edge to human_gate!
        window.workflowCanvas.toggleAuditReject(audEl.dataset.nodeId, true);
        const rejAfter = document.querySelectorAll('#wfcStage .wfc-edge.reject').length;
        return { disabled: Boolean(cb?.disabled), checked: Boolean(cb?.checked), note, rejBefore, rejAfter, audId: audEl.dataset.nodeId };
      })()`);
      assert.equal(nonWorkUpInfo.disabled, true, 'Audit preceded ONLY by human_gate must disable quick reject toggle');
      assert.equal(nonWorkUpInfo.checked, false, 'Audit preceded ONLY by human_gate must stay unchecked');
      assert.equal(nonWorkUpInfo.rejBefore, 0, 'Clicking 复验 after 人工确认 must create 0 reject edges');
      assert.equal(nonWorkUpInfo.rejAfter, 0, 'Quick toggle must NEVER auto-connect reject edge to human_gate');
      assert.ok(nonWorkUpInfo.note.includes('非开发') || nonWorkUpInfo.note.includes('开发'), `Must explain non-dev upstream: ${nonWorkUpInfo.note}`);

      // Verify explicit manual reject edge from 复验 -> 人工确认 (dragged via port) is preserved without breaking!
      const rejPortRect = await getRect(`.wfc-node[data-node-id="${nonWorkUpInfo.audId}"] .wfc-port-rej`);
      const gateInRect = await getRect(`#wfcStage .wfc-node.human_gate .wfc-port-in`);
      assert.ok(rejPortRect && gateInRect, 'Must locate audit reject port and gate in port');
      await browser.mouseMove(rejPortRect.cx, rejPortRect.cy, 0);
      await browser.mouseDown(rejPortRect.cx, rejPortRect.cy, 'left');
      await browser.mouseMove(gateInRect.cx, gateInRect.cy, 1);
      await browser.mouseUp(gateInRect.cx, gateInRect.cy, 'left');
      await new Promise((r) => setTimeout(r, 150));
      const manualRejPreserved = await browser.eval(`(() => {
        window.workflowCanvas.selectNode(${JSON.stringify(nonWorkUpInfo.audId)});
        const cb = document.getElementById('wfcAuditRejectToggle');
        const sel = document.querySelector('#wfcInspector select[data-field="rejectTarget"]');
        return {
          rejCount: document.querySelectorAll('#wfcStage .wfc-edge.reject').length,
          checked: Boolean(cb?.checked),
          selValue: sel?.value || '',
          selText: sel?.options?.[sel.selectedIndex]?.textContent || '',
        };
      })()`);
      assert.equal(manualRejPreserved.rejCount, 1, 'Explicit manual reject edge must be created and preserved');
      assert.equal(manualRejPreserved.checked, true, 'Existing explicit manual reject edge stays reflected in inspector');
      assert.ok(manualRejPreserved.selValue.startsWith('gate'), `Manual reject target must remain intact: ${JSON.stringify(manualRejPreserved)}`);

      // Undo back 4 steps (manual port edge, audit click, gate click, applyPreset('blank')) -> restores 3-step graph!
      await browser.eval(`(() => {
        window.workflowCanvas.undo();
        window.workflowCanvas.undo();
        window.workflowCanvas.undo();
        window.workflowCanvas.undo();
      })()`);
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 5, 'Undo must cleanly restore 3-step (+start/end=5) workflow');

      // Drag 「人工确认」 onto the REJECT dashed edge -> must highlight invalid, show notice, and NOT add orphan node!
      await browser.eval(`window.workflowCanvas.toggleInspector(false)`);
      const rejEdgePt = await findEdgeViewportPoint('reject');
      assert.ok(rejEdgePt, 'Must locate dashed reject edge');
      const preRejNodes = await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`);
      const preRejEdges = await browser.eval(`document.querySelectorAll('#wfcStage .wfc-edge').length`);
      const rejMid = await dragCardToPoint('#wfcQuickStepsPin [data-step-kind="human_gate"]', rejEdgePt.vx, rejEdgePt.vy, {
        shot: '03-reject-edge-blocked.png',
      });
      assert.equal(rejMid.invalidEdges, 1, 'Hovering reject dashed edge must mark edge-insert-invalid');
      assert.equal(rejMid.previewInvalid, true, 'Hovering reject dashed edge must show invalid preview pill');
      assert.ok(rejMid.previewText.includes('退回虚线不可拆分插入'), `Reject preview text: ${rejMid.previewText}`);
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), preRejNodes, 'Releasing on reject edge must NOT create orphan node');
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-edge').length`), preRejEdges, 'Releasing on reject edge must NOT modify edges');
      assert.equal(await browser.eval(`Boolean(document.getElementById('wfcEdgeInsertPreview') || document.getElementById('wfcDragGhost'))`), false);

      // 6) Save, Reload page, and actually RUN simulated workflow: 开发 -> 复验拒绝带意见 -> 开发重交 -> 复验通过 -> 汇总交付!
      await waitUntil(() => browser.eval(`document.getElementById('wfcValidateBadge')?.innerText?.includes('校验通过（3 步）')`), '3-step inserted workflow valid');
      await browser.eval(`document.getElementById('wfcSaveBtn').click()`);
      await waitUntil(() => browser.eval(`!document.getElementById('wfcOverlayRoot')`), 'saved inserted workflow cleanly');

      await browser.reload();
      await browser.eval(`window.location.hash = '#/workflows'`);
      await browser.waitForText('连线插入闭环实跑流程');

      const savedPl = (await apiJson(baseUrl, '/api/pipelines')).data.pipelines.find((p) => p.name === '连线插入闭环实跑流程');
      assert.ok(savedPl, 'Reloaded pipeline must exist on server');
      assert.equal(savedPl.steps.length, 3, 'Must compile to 3 ordered steps: 开发 -> 复验 -> 汇总交付');
      assert.deepEqual(savedPl.steps.map((s) => s.stepType), ['work', 'audit', 'notify']);
      assert.equal(savedPl.defaultMaxRounds, 2);

      // Execute real run on standalone EXE with mock dev/aud/coord!
      const runStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: savedPl.id,
          input: '实现连线插入功能并验证复验打回重交闭环',
          workspaceDir: wsDir,
        }),
      });
      assert.ok(runStart.status === 200 || runStart.status === 201, `Start run failed: ${JSON.stringify(runStart.data)}`);
      const runId = runStart.data.run.id;

      const finalRun = await waitUntil(async () => {
        const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(runId)}`);
        const st = r.data?.run?.status;
        if (['failed', 'aborted', 'review_failed'].includes(st)) {
          throw new Error(`Unexpected terminal run status: ${st} (${r.data?.run?.error || ''})`);
        }
        return st === 'completed' ? r.data.run : null;
      }, 'simulated run completes after reject->rework->approve->notify', 30000);

      const cliLines = fs
        .readFileSync(cliTraceFile, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l));
      assert.equal(cliLines.length, 2, `Expected 2 dev executions (initial + rework), got ${cliLines.length}`);
      assert.equal(cliLines[0].revTag, 'DEV_R1_INITIAL');
      assert.equal(cliLines[1].revTag, 'DEV_R2_WITH_FIX_TOKEN_R1', 'Round 2 dev must receive audit rejection feedback FIX_TOKEN_R1');
      assert.ok(apiTrace.some((t) => t.prompt.includes('汇总交付')), 'Final notify step must execute after audit approval');
      assert.ok(String(finalRun.finalOutput || '').includes('FINAL_DELIVERY_SUMMARY'), `Final delivery output missing summary: ${finalRun.finalOutput}`);
      assert.equal(finalRun.round, 2, `Expected 2 rounds total, got ${finalRun.round}`);

      assert.equal(browser.consoleErrors.length, 0, `Console errors: ${browser.consoleErrors.join('; ')}`);
      assert.equal(browser.pageErrors.length, 0, `Page errors: ${browser.pageErrors.join('; ')}`);
      assert.equal(browser.externalRequests.length, 0, `External requests: ${browser.externalRequests.join('; ')}`);
      assert.equal(browser.httpErrors.length, 0, `Unexpected HTTP errors: ${browser.httpErrors.join('; ')}`);
      console.log(`[P2.1-D] Test 6 screenshots saved to: ${shotsDir}`);
    } finally {
      await browser.close();
      await stopHub(hubProc);
      await mockApi.close();
      rmDirSafe(dataDir);
      rmDirSafe(wsDir);
      rmDirSafe(mockDir);
      if (process.env.KEEP_P21D_SHOTS === '0') {
        rmDirSafe(shotsDir);
      }
    }
  });

  // --------------------------------------------------------------------------
  // Test 7: Right-Click Context Menu Delete, Locked-Gesture Marquee Multi-Select
  //         (Exact Curve Hit-Testing at 50%/100%/130%+Pan, Single-Edge & Mixed
  //         Batch Delete, Endpoint Protection, Zero Node Drift), Space+Left/Middle
  //         Pan, and Scoped Ctrl+D Quick Delete + Atomic Undo/Redo + Save/Reload
  // --------------------------------------------------------------------------
  await test('Right-click delete menu, locked-gesture marquee multi-select (exact curve hit at 50%/100%/130%+pan), Space/Middle pan, and scoped Ctrl+D quick delete', async () => {
    const dataDir = makeTempDir('comb-p21d-del-data-');
    const shotsDir = makeTempDir('comb-p21d-del-shots-');
    const hubProc = spawnHub(dataDir);
    const browser = new HeadlessBrowser(browserBin);
    try {
      const baseUrl = await waitForUrl(hubProc);
      for (const ag of [
        { id: 'del-dev', name: 'Codex开发', role: '开发工程师', adapter: 'file_relay', config: { cliTimeoutSec: 60 } },
        { id: 'del-aud', name: 'Gemini复验', role: '代码审计员', adapter: 'file_relay', config: { cliTimeoutSec: 60 } },
      ]) {
        const r = await apiJson(baseUrl, '/api/agents', { method: 'POST', body: JSON.stringify(ag) });
        assert.ok(r.status === 200 || r.status === 201);
      }
      await apiJson(baseUrl, '/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ defaultRoles: { developer: 'del-dev', auditor: 'del-aud', coordinator: 'del-dev' } }),
      });

      await browser.launch(baseUrl);
      await browser.setViewport(1366, 768);
      await browser.goto(`${baseUrl}/#/workflows`);
      await browser.waitForSelector('#createCanvasWorkflowBtn');
      // Open dev_audit_gate preset (5 nodes: __start__, dev, audit, gate, __end__; 6 edges incl. 2 reject curves)
      await browser.eval(`Array.from(document.querySelectorAll('.wf-quickstart-card')).find(b => b.innerText.includes('我点头')).click()`);
      await browser.waitForSelector('#wfcOverlayRoot');
      await waitUntil(() => browser.eval(`document.getElementById('wfcValidateBadge')?.innerText?.includes('校验通过（3 步）')`), 'dev_audit_gate valid');

      const getRect = (sel) =>
        browser.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width/2, cy: r.y + r.height/2 }; })()`);

      const snapshotGraph = () =>
        browser.eval(`({
          nodes: Array.from(document.querySelectorAll('#wfcStage .wfc-node')).map(n => ({ id: n.dataset.nodeId, l: parseInt(n.style.left, 10), t: parseInt(n.style.top, 10) })),
          edges: Array.from(document.querySelectorAll('#wfcStage .wfc-edge')).map(e => ({ id: e.dataset.edgeId, port: e.dataset.sourcePort || '' })),
          dirty: window.workflowCanvas.isDirty(),
        })`);

      const dragReal = async (x1, y1, x2, y2, button = 'left', opts = {}) => {
        const buttons = button === 'middle' ? 4 : button === 'right' ? 2 : 1;
        await browser.mouseMove(Math.round(x1), Math.round(y1), 0);
        await browser.mouseDown(Math.round(x1), Math.round(y1), button);
        const steps = opts.steps || 12;
        for (let i = 1; i <= steps; i++) {
          const px = Math.round(x1 + ((x2 - x1) * i) / steps);
          const py = Math.round(y1 + ((y2 - y1) * i) / steps);
          await browser.mouseMove(px, py, buttons);
        }
        await new Promise((r) => setTimeout(r, 80));
        let mid = null;
        if (opts.inspectMid) {
          mid = await browser.eval(opts.inspectMid);
        }
        if (opts.shot) await browser.screenshot(path.join(shotsDir, opts.shot));
        if (opts.escapeBeforeUp) await browser.pressEscape();
        await browser.mouseUp(Math.round(x2), Math.round(y2), button);
        await new Promise((r) => setTimeout(r, 140));
        return mid;
      };

      const dragMarqueeWithSpace = async (x1, y1, x2, y2, opts = {}) => {
        await browser.keyDown(' ', 'Space', 32);
        await browser.mouseMove(Math.round(x1), Math.round(y1), 0);
        await browser.mouseDown(Math.round(x1), Math.round(y1), 'left');
        const steps = opts.steps || 12;
        const releaseAt = opts.releaseSpaceMidDrag ? Math.floor(steps / 2) : -1;
        let releasedMid = false;
        for (let i = 1; i <= steps; i++) {
          const px = Math.round(x1 + ((x2 - x1) * i) / steps);
          const py = Math.round(y1 + ((y2 - y1) * i) / steps);
          await browser.mouseMove(px, py, 1);
          if (i === releaseAt && !releasedMid) {
            await browser.keyUp(' ', 'Space', 32);
            releasedMid = true;
          }
        }
        await new Promise((r) => setTimeout(r, 80));
        let mid = null;
        if (opts.inspectMid) {
          mid = await browser.eval(opts.inspectMid);
        }
        if (opts.shot) await browser.screenshot(path.join(shotsDir, opts.shot));
        if (opts.escapeBeforeUp) await browser.pressEscape();
        await browser.mouseUp(Math.round(x2), Math.round(y2), 'left');
        if (!releasedMid) {
          await browser.keyUp(' ', 'Space', 32);
        }
        await new Promise((r) => setTimeout(r, 140));
        return mid;
      };

      const stageToClient = (sx, sy) =>
        browser.eval(`(() => {
          const stage = document.getElementById('wfcStage');
          const sr = stage.getBoundingClientRect();
          const zoom = sr.width / parseFloat(stage.style.width || '1600');
          return { x: Math.round(sr.left + ${sx} * zoom), y: Math.round(sr.top + ${sy} * zoom) };
        })()`);

      const initialSnap = await snapshotGraph();
      assert.equal(initialSnap.nodes.length, 5);
      assert.equal(initialSnap.edges.length, 6);
      assert.equal(initialSnap.dirty, false);

      // Verify gesture hint matches #35 wording (ordinary left-drag pans, Space+drag marquees)
      const hintText = await browser.eval(`document.getElementById('wfcGestureHint')?.innerText || ''`);
      assert.ok(hintText.includes('拖动空白处平移') && hintText.includes('空格 + 拖动框选') && hintText.includes('Ctrl+D'), `Gesture hint missing #35 wording: ${hintText}`);

      // --- 1) RIGHT-CLICK CONTEXT MENU DELETE & PROTECTION ---
      // 1a) Right-click left sidebar cards & members must NEVER open delete menu or delete sidebar data
      const sidebarMemCountBefore = await browser.eval(`document.querySelectorAll('.wfc-member-btn').length`);
      const sidebarMemRect = await getRect('.wfc-member-btn[data-agent-id="del-dev"]');
      const sidebarQuickRect = await getRect('#wfcQuickStepsPin [data-step-kind="work"]');
      await browser.rightClick(sidebarMemRect.cx, sidebarMemRect.cy);
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(await browser.eval(`Boolean(document.getElementById('wfcContextMenu'))`), false, 'Right-click on sidebar member must NOT open delete menu');
      await browser.rightClick(sidebarQuickRect.cx, sidebarQuickRect.cy);
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(await browser.eval(`Boolean(document.getElementById('wfcContextMenu'))`), false, 'Right-click on quick-step card must NOT open delete menu');
      assert.equal(await browser.eval(`document.querySelectorAll('.wfc-member-btn').length`), sidebarMemCountBefore, 'Sidebar member data must be untouched');

      // 1b) Right-click start & end nodes -> protected notice, ZERO delete button, Esc closes
      for (const epId of ['__start__', '__end__']) {
        const epRect = await getRect(`.wfc-node[data-node-id="${epId}"]`);
        await browser.rightClick(epRect.cx, epRect.cy);
        await new Promise((r) => setTimeout(r, 100));
        const epMenu = await browser.eval(`({
          exists: Boolean(document.getElementById('wfcContextMenu')),
          hasDelBtn: Boolean(document.querySelector('#wfcContextMenu [data-ctx-action]')),
          text: document.getElementById('wfcContextMenu')?.innerText || '',
        })`);
        assert.equal(epMenu.exists, true, `Right-click ${epId} should show protected menu`);
        assert.equal(epMenu.hasDelBtn, false, `Protected ${epId} must NOT offer delete button`);
        assert.ok(epMenu.text.includes('受保护'), `Protected ${epId} menu text: ${epMenu.text}`);
        await browser.pressEscape();
        await new Promise((r) => setTimeout(r, 80));
        assert.equal(await browser.eval(`Boolean(document.getElementById('wfcContextMenu'))`), false, 'Esc must close context menu');
      }

      // 1c) Right-click gate node -> opens compact 「删除节点」 menu WITHOUT immediate delete; click blank dismisses; Esc dismisses; clicking menu item deletes node + incident edges cleanly; 1 Undo restores!
      const gateRect = await getRect('.wfc-node[data-node-id="gate"]');
      await browser.rightClick(gateRect.cx, gateRect.cy);
      await new Promise((r) => setTimeout(r, 100));
      const nodeMenu = await browser.eval(`({
        text: document.getElementById('wfcContextMenu')?.innerText || '',
        hasDel: Boolean(document.querySelector('#wfcContextMenu [data-ctx-action="delete-node"]')),
        nodeCount: document.querySelectorAll('#wfcStage .wfc-node').length,
      })`);
      assert.equal(nodeMenu.hasDel, true, 'Node right-click must show 删除节点 button');
      assert.ok(nodeMenu.text.includes('删除节点'));
      assert.equal(nodeMenu.nodeCount, 5, 'Opening right-click menu must NOT immediately delete node');
      await browser.screenshot(path.join(shotsDir, '01-context-menu-node.png'));

      // Click blank area dismisses context menu without deleting anything
      const blankPt = await stageToClient(500, 60);
      await browser.mouseMove(blankPt.x, blankPt.y, 0);
      await browser.mouseDown(blankPt.x, blankPt.y, 'left');
      await browser.mouseUp(blankPt.x, blankPt.y, 'left');
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(await browser.eval(`Boolean(document.getElementById('wfcContextMenu'))`), false, 'Blank click must close context menu');
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 5, 'Blank click after context menu must not delete node');

      // Right-click gate again -> click 删除节点 -> deletes gate + its 3 incident edges (6 -> 3 edges), preserves rest!
      await browser.rightClick(gateRect.cx, gateRect.cy);
      await new Promise((r) => setTimeout(r, 80));
      await browser.eval(`document.querySelector('#wfcContextMenu [data-ctx-action="delete-node"]').click()`);
      await new Promise((r) => setTimeout(r, 260));
      const afterCtxNodeDel = await snapshotGraph();
      assert.equal(afterCtxNodeDel.nodes.length, 4, 'Deleting gate must leave 4 nodes');
      assert.equal(afterCtxNodeDel.nodes.some((n) => n.id === 'gate'), false);
      assert.equal(afterCtxNodeDel.edges.length, 3, 'Deleting gate must remove its 3 incident edges and keep remaining 3');
      assert.equal(afterCtxNodeDel.dirty, true);
      await waitUntil(() => browser.eval(`document.getElementById('wfcValidateBadge')?.innerText?.includes('待修正')`), 'Disconnected graph promptly flagged after node delete');
      await browser.eval(`window.workflowCanvas.undo()`);
      assert.deepEqual((await snapshotGraph()).nodes, initialSnap.nodes, 'Single Undo must restore right-click deleted node');
      assert.equal((await snapshotGraph()).edges.length, 6, 'Single Undo must restore all incident edges');

      // 1d) Right-click forward edge -> 「删除连线」 -> deletes ONLY that edge & preserves both endpoints!
      const edgeMid = await browser.eval(`(() => {
        const g = document.querySelector('#wfcStage .wfc-edge[data-edge-id="e1"]');
        const line = g.querySelector('.wfc-edge-line');
        const pt = line.getPointAtLength(line.getTotalLength() * 0.5);
        const stage = document.getElementById('wfcStage');
        const sr = stage.getBoundingClientRect();
        const zoom = sr.width / parseFloat(stage.style.width || '1600');
        return { x: Math.round(sr.left + pt.x * zoom), y: Math.round(sr.top + pt.y * zoom) };
      })()`);
      await browser.rightClick(edgeMid.x, edgeMid.y);
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(await browser.eval(`Boolean(document.querySelector('#wfcContextMenu [data-ctx-action="delete-edge"]'))`), true, 'Right-click edge must show 删除连线');
      await browser.eval(`document.querySelector('#wfcContextMenu [data-ctx-action="delete-edge"]').click()`);
      await new Promise((r) => setTimeout(r, 120));
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 5, 'Deleting edge must preserve all 5 nodes');
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-edge').length`), 5, 'Deleting single edge leaves 5 edges');
      await browser.eval(`window.workflowCanvas.undo()`);
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-edge').length`), 6);

      // --- 2) STRICT GESTURE LOCKING ON MOUSEDOWN (#35: ORDINARY LEFT-DRAG PANS, SPACE+LEFT-DRAG MARQUEES) ---
      const preGestureSnap = await snapshotGraph();
      // 2a) Space + Blank left-drag passing through dev & audit, RELEASING SPACE MID-DRAG ->
      //     stays locked in marquee (NEVER switches to pan!), highlights both nodes live, ZERO node drift!
      const scrollBeforeMarq = await browser.eval(`(() => { const w = document.getElementById('wfcStageWrap'); return { l: w.scrollLeft, t: w.scrollTop }; })()`);
      const blankTopLeft = await stageToClient(180, 90);
      const blankBotRight = await stageToClient(650, 260);
      const marqMid = await dragMarqueeWithSpace(blankTopLeft.x, blankTopLeft.y, blankBotRight.x, blankBotRight.y, {
        releaseSpaceMidDrag: true,
        inspectMid: `({ hasBox: Boolean(document.getElementById('wfcMarqueeBox')), marqNodes: document.querySelectorAll('#wfcStage .wfc-node.marquee-selected').length })`,
        shot: '02-marquee-dragging-locked.png',
      });
      const scrollAfterMarq = await browser.eval(`(() => { const w = document.getElementById('wfcStageWrap'); return { l: w.scrollLeft, t: w.scrollTop }; })()`);
      assert.equal(marqMid.hasBox, true, 'Space + blank drag (even after releasing Space mid-drag!) must stay locked in marquee');
      assert.equal(marqMid.marqNodes, 2, 'Dragging Space+blank marquee across dev & audit must highlight both nodes live');
      assert.deepEqual(scrollAfterMarq, scrollBeforeMarq, 'Releasing Space mid-marquee MUST NOT switch to canvas panning');
      const postMarqSnap = await snapshotGraph();
      assert.deepEqual(postMarqSnap.nodes, preGestureSnap.nodes, 'Space+blank marquee passing over nodes MUST NOT move any node (0px drift!)');
      assert.equal(postMarqSnap.dirty, false, 'Marquee selection itself must NOT modify graph or mark dirty');
      // Esc clears marquee cleanly
      await browser.pressEscape();
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(await browser.eval(`document.getElementById('wfcMarqueeBar')?.classList?.contains('hidden')`), true, 'Esc must dismiss marquee bar');
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .marquee-selected').length`), 0);

      // 2b) Node body left-drag out into blank area -> ALWAYS moves node, NEVER draws marquee box!
      const devBefore = await getRect('.wfc-node[data-node-id="dev"]');
      const nodeDragTarget = await stageToClient(260, 320);
      const nodeDragMid = await dragReal(devBefore.cx, devBefore.cy, nodeDragTarget.x, nodeDragTarget.y, 'left', {
        inspectMid: `({ hasBox: Boolean(document.getElementById('wfcMarqueeBox')) })`,
      });
      assert.equal(nodeDragMid.hasBox, false, 'Node body drag moving over blank area must NEVER draw marquee box');
      const devAfterMove = await browser.eval(`(() => { const el = document.querySelector('.wfc-node[data-node-id="dev"]'); return { l: parseInt(el.style.left, 10), t: parseInt(el.style.top, 10) }; })()`);
      assert.ok(devAfterMove.t > 240, `Node body drag must move dev downward to blank area, got ${JSON.stringify(devAfterMove)}`);
      await browser.eval(`window.workflowCanvas.undo()`);
      assert.deepEqual((await snapshotGraph()).nodes, preGestureSnap.nodes, 'Undo restores exact node coordinates after move');

      // 2c) Port left-drag -> ALWAYS connects, NEVER draws marquee, ZERO node drift!
      const devOutPort = await getRect('.wfc-node[data-node-id="dev"] .wfc-port-out');
      const portDragMid = await dragReal(devOutPort.cx, devOutPort.cy, blankBotRight.x, blankBotRight.y, 'left', {
        inspectMid: `({ hasBox: Boolean(document.getElementById('wfcMarqueeBox')), hasTemp: Boolean(document.querySelector('#wfcStage .wfc-edge-temp')) })`,
      });
      assert.equal(portDragMid.hasBox, false, 'Port drag must NEVER draw marquee box');
      assert.equal(portDragMid.hasTemp, true, 'Port drag must render temp connection line');
      assert.deepEqual((await snapshotGraph()).nodes, preGestureSnap.nodes, 'Port drag must cause 0px node drift');

      // 2d) UI controls mousedown-drag (float bar, even with Space held) must NOT start marquee!
      const floatBarRect = await getRect('.wfc-float-bar');
      const uiDragMid = await dragMarqueeWithSpace(floatBarRect.cx, floatBarRect.cy, floatBarRect.cx - 80, floatBarRect.cy - 60, {
        inspectMid: `({ hasBox: Boolean(document.getElementById('wfcMarqueeBox')) })`,
      });
      assert.equal(uiDragMid.hasBox, false, 'Dragging from UI float bar must NEVER start marquee');

      // 2e) Ordinary blank left-drag (WITHOUT Space) pans cleanly AND pressing Space mid-pan NEVER switches to marquee!
      //     Middle-button drag also pans back cleanly with 0px node drift!
      const panP1 = await stageToClient(700, 70);
      await browser.mouseMove(panP1.x, panP1.y, 0);
      await browser.mouseDown(panP1.x, panP1.y, 'left');
      await browser.mouseMove(panP1.x - 50, panP1.y - 15, 1);
      await browser.keyDown(' ', 'Space', 32);
      await browser.mouseMove(panP1.x - 100, panP1.y - 30, 1);
      const panMidBox = await browser.eval(`Boolean(document.getElementById('wfcMarqueeBox'))`);
      await browser.mouseUp(panP1.x - 100, panP1.y - 30, 'left');
      await browser.keyUp(' ', 'Space', 32);
      assert.equal(panMidBox, false, 'Ordinary left-drag pan (even if Space pressed mid-drag) must stay locked in pan and NEVER draw marquee');
      assert.ok((await browser.eval(`document.getElementById('wfcStageWrap').scrollLeft`)) >= 70, 'Ordinary blank left-drag must increase scrollLeft');
      await dragReal(panP1.x - 100, panP1.y - 30, panP1.x, panP1.y, 'middle');
      assert.ok((await browser.eval(`document.getElementById('wfcStageWrap').scrollLeft`)) <= 15, 'Middle-button pan must scroll back near 0');
      assert.deepEqual((await snapshotGraph()).nodes, preGestureSnap.nodes, 'Panning must cause 0px node drift');

      // 2f) Space key safety: focused button does NOT activate on Space, text input DOES accept Space, blur/Esc clear Space state!
      const inspOpenBeforeSpace = await browser.eval(`(() => {
        window.workflowCanvas.toggleInspector(false);
        const btn = document.getElementById('wfcToggleInspBtn');
        btn.focus();
        return Boolean(document.getElementById('wfcInspector'));
      })()`);
      assert.equal(inspOpenBeforeSpace, false);
      await browser.pressKey(' ', 'Space', 32);
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(await browser.eval(`Boolean(document.getElementById('wfcInspector'))`), false, 'Space with focused toolbar button must NOT trigger button click');

      // Input accepts real Space character normally without entering space-marquee cursor mode
      const spaceInInput = await browser.eval(`(() => {
        const inp = document.getElementById('wfcNameInput');
        inp.focus();
        const ev = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
        inp.dispatchEvent(ev);
        const hasSpaceCls = document.getElementById('wfcStageWrap')?.classList?.contains('is-space-marquee');
        inp.blur();
        return { prevented: ev.defaultPrevented, hasSpaceCls };
      })()`);
      assert.equal(spaceInInput.prevented, false, 'Space inside text input must NOT be prevented');
      assert.equal(spaceInInput.hasSpaceCls, false, 'Space inside text input must NOT activate space-marquee mode');

      // Window blur clears stuck Space state -> subsequent ordinary left-drag pans instead of drawing marquee!
      await browser.keyDown(' ', 'Space', 32);
      assert.equal(await browser.eval(`document.getElementById('wfcStageWrap')?.classList?.contains('is-space-marquee')`), true);
      await browser.eval(`window.dispatchEvent(new Event('blur'))`);
      await browser.keyUp(' ', 'Space', 32);
      assert.equal(await browser.eval(`document.getElementById('wfcStageWrap')?.classList?.contains('is-space-marquee')`), false, 'Window blur must clear stuck Space state');

      // --- 3) EXACT CURVE HIT-TESTING (NOT COARSE BBOX!) + SINGLE-EDGE & MIXED BATCH DELETE AT 100%, 50%, AND 130%+PAN ---
      // 3a) Reject curve e3 (audit -> dev) drops below y=242 down to drop~316.
      //     Box INSIDE the empty pocket of the U-curve (x: 290..410, y: 248..260) is inside curve bbox,
      //     yet does NOT touch the actual curve stroke -> MUST select 0 edges!
      const pocket1 = await stageToClient(290, 248);
      const pocket2 = await stageToClient(410, 260);
      await dragMarqueeWithSpace(pocket1.x, pocket1.y, pocket2.x, pocket2.y);
      const pocketSel = await browser.eval(`window.workflowCanvas.getDebugState()`);
      assert.equal(pocketSel.marqueeEdgeIds.length, 0, `Empty pocket inside U-curve bbox MUST NOT select reject curve! Got ${JSON.stringify(pocketSel.marqueeEdgeIds)}`);
      assert.equal(pocketSel.marqueeNodeIds.length, 0);

      // 3b) Drag Space+marquee tightly across ACTUAL right-side arc of reject edge e5 (gate -> dev) ONLY
      //     (right of audit, so e3 does NOT pass there -> MUST hit ONLY e5, 0 nodes!)
      const e5ArcStage = await browser.eval(`(() => {
        const line = document.querySelector('#wfcStage .wfc-edge[data-edge-id="e5"] .wfc-edge-line');
        const pt = line.getPointAtLength(line.getTotalLength() * 0.22);
        return { x: pt.x, y: pt.y };
      })()`);
      const arc1 = await stageToClient(e5ArcStage.x - 22, e5ArcStage.y - 12);
      const arc2 = await stageToClient(e5ArcStage.x + 22, e5ArcStage.y + 12);
      await dragMarqueeWithSpace(arc1.x, arc1.y, arc2.x, arc2.y);
      const arcSel = await browser.eval(`({
        st: window.workflowCanvas.getDebugState(),
        barText: document.getElementById('wfcMarqueeCount')?.innerText || '',
        delBtnText: document.getElementById('wfcMarqueeDeleteBtn')?.innerText || '',
      })`);
      assert.equal(arcSel.st.marqueeNodeIds.length, 0, 'Arc-only marquee must select 0 nodes');
      assert.deepEqual(arcSel.st.marqueeEdgeIds, ['e5'], `Arc-only marquee must hit ONLY reject edge e5, got ${JSON.stringify(arcSel.st.marqueeEdgeIds)}`);
      assert.ok(arcSel.barText.includes('1 条连线') && arcSel.delBtnText.includes('删除所选 (1)'), `Unexpected marquee bar: ${JSON.stringify(arcSel)}`);
      await browser.screenshot(path.join(shotsDir, '03-marquee-single-reject-edge.png'));

      // Click 「删除所选」 -> deletes ONLY e5, preserves all 5 nodes! Single Undo restores e5!
      await browser.eval(`document.getElementById('wfcMarqueeDeleteBtn').click()`);
      await new Promise((r) => setTimeout(r, 120));
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 5, 'Edge-only marquee delete must preserve all nodes');
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-edge').length`), 5);
      assert.equal(await browser.eval(`Boolean(document.querySelector('#wfcStage .wfc-edge[data-edge-id="e5"]'))`), false);
      await browser.eval(`window.workflowCanvas.undo()`);
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-edge').length`), 6, 'Single Undo must restore deleted reject curve');

      // 3c) 50% ZOOM mixed Space+marquee covering audit, gate, AND protected __end__ -> __end__ MUST stay protected; Delete key removes audit+gate+incident edges atomically; 1 Undo restores ALL!
      await browser.eval(`window.workflowCanvas.zoomBy(-0.5)`); // 100% -> 50%
      assert.ok((await browser.eval(`document.getElementById('wfcZoomPct').innerText`)).includes('50%'));
      const z50a = await stageToClient(420, 120);
      const z50b = await stageToClient(1060, 270);
      await dragMarqueeWithSpace(z50a.x, z50a.y, z50b.x, z50b.y);
      const z50Sel = await browser.eval(`window.workflowCanvas.getDebugState()`);
      assert.deepEqual(z50Sel.marqueeNodeIds.sort(), ['audit', 'gate'], `50% zoom marquee must select audit+gate and EXCLUDE __end__: ${JSON.stringify(z50Sel.marqueeNodeIds)}`);
      assert.ok(z50Sel.marqueeEdgeIds.length >= 4, `50% zoom marquee must also highlight crossed edges: ${JSON.stringify(z50Sel.marqueeEdgeIds)}`);
      await browser.screenshot(path.join(shotsDir, '04-marquee-50pct-mixed.png'));

      // Press real Delete key -> atomic batch delete!
      await browser.pressKey('Delete', 'Delete', 46);
      await new Promise((r) => setTimeout(r, 150));
      const after50Del = await snapshotGraph();
      assert.deepEqual(after50Del.nodes.map((n) => n.id).sort(), ['__end__', '__start__', 'dev'], 'Delete must keep __start__, dev, and protected __end__');
      assert.equal(after50Del.edges.length, 1, 'Only __start__->dev edge should remain after deleting audit+gate');
      assert.equal(after50Del.dirty, true);

      // 1 single Undo restores BOTH audit & gate + ALL 6 edges + exact positions! 1 Redo re-deletes; Undo back!
      await browser.eval(`window.workflowCanvas.undo()`);
      assert.deepEqual((await snapshotGraph()).nodes, preGestureSnap.nodes, 'Single Undo after batch delete must restore ALL nodes & exact positions');
      assert.equal((await snapshotGraph()).edges.length, 6, 'Single Undo after batch delete must restore ALL 6 edges');
      await browser.eval(`window.workflowCanvas.redo()`);
      assert.equal((await snapshotGraph()).nodes.length, 3, 'Single Redo must re-apply batch delete');
      await browser.eval(`window.workflowCanvas.undo()`);
      assert.equal((await snapshotGraph()).nodes.length, 5);

      // 3d) 130% ZOOM + PAN (scrollLeft=180, scrollTop=40): protected-only marquee over __end__ + valid marquee over gate + Esc cancel!
      await browser.eval(`(() => {
        window.workflowCanvas.zoomBy(0.8); // 50% -> 130%
        const wrap = document.getElementById('wfcStageWrap');
        wrap.scrollLeft = 180;
        wrap.scrollTop = 40;
      })()`);
      assert.ok((await browser.eval(`document.getElementById('wfcZoomPct').innerText`)).includes('130%'));

      // Space+marquee ONLY around __end__ -> protected, 0 deletable items
      const endOnly1 = await stageToClient(910, 145);
      const endOnly2 = await stageToClient(1045, 225);
      await dragMarqueeWithSpace(endOnly1.x, endOnly1.y, endOnly2.x, endOnly2.y);
      const endOnlySel = await browser.eval(`window.workflowCanvas.getDebugState()`);
      assert.equal(endOnlySel.marqueeNodeIds.length, 0, 'Protected __end__ must never be added to deletable marquee selection');
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node[data-node-id="__end__"]').length`), 1);

      // Space+marquee around gate under 130% zoom + pan -> highlights gate cleanly -> Esc cancels without deleting
      const z130a = await stageToClient(665, 140);
      const z130b = await stageToClient(895, 265);
      await dragMarqueeWithSpace(z130a.x, z130a.y, z130b.x, z130b.y);
      assert.deepEqual((await browser.eval(`window.workflowCanvas.getDebugState()`)).marqueeNodeIds, ['gate'], '130% zoom + pan marquee must accurately hit gate');
      await browser.pressEscape();
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 5);

      // Reset zoom to 100% cleanly
      await browser.eval(`(() => {
        window.workflowCanvas.fitView();
        const wrap = document.getElementById('wfcStageWrap');
        wrap.scrollLeft = 0;
        wrap.scrollTop = 0;
      })()`);

      // --- 4) CTRL+D SINGLE-NODE QUICK DELETE + FOCUS/SCOPE/MODAL/HOVER/RIGHT-CLICK ISOLATION ---
      // Clear selection first
      const clrBlank = await stageToClient(500, 60);
      await browser.mouseMove(clrBlank.x, clrBlank.y, 0);
      await browser.mouseDown(clrBlank.x, clrBlank.y, 'left');
      await browser.mouseUp(clrBlank.x, clrBlank.y, 'left');
      await new Promise((r) => setTimeout(r, 80));

      // 4a) Hovering a node WITHOUT clicking it + Ctrl+D must NOT delete it
      const devHoverRect = await getRect('.wfc-node[data-node-id="dev"]');
      await browser.mouseMove(devHoverRect.cx, devHoverRect.cy, 0);
      await browser.pressKey('d', 'KeyD', 68, 2); // Ctrl+D
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 5, 'Ctrl+D on merely hovered node must NOT delete');

      // 4b) Right-clicking gate WITHOUT left-clicking it + Ctrl+D must NOT delete gate
      const gateR2 = await getRect('.wfc-node[data-node-id="gate"]');
      await browser.rightClick(gateR2.cx, gateR2.cy);
      await new Promise((r) => setTimeout(r, 80));
      await browser.pressKey('d', 'KeyD', 68, 2);
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 5, 'Ctrl+D must NOT delete merely right-clicked node when nothing is selected');

      // 4c) Click __start__ (protected endpoint) + Ctrl+D -> defaultPrevented=true AND __start__ NOT deleted
      const startR = await getRect('.wfc-node[data-node-id="__start__"]');
      await browser.mouseMove(startR.cx, startR.cy, 0);
      await browser.mouseDown(startR.cx, startR.cy, 'left');
      await browser.mouseUp(startR.cx, startR.cy, 'left');
      await new Promise((r) => setTimeout(r, 100));
      const startCtrlDPrev = await browser.eval(`(() => {
        const ev = new KeyboardEvent('keydown', { key: 'd', code: 'KeyD', ctrlKey: true, bubbles: true, cancelable: true });
        window.dispatchEvent(ev);
        return ev.defaultPrevented;
      })()`);
      assert.equal(startCtrlDPrev, true, 'Ctrl+D on selected endpoint should still intercept browser bookmark');
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 5, 'Ctrl+D must NOT delete protected __start__');

      // 4d) Click gate (valid node), then focus input & textarea -> Ctrl+D must NOT delete gate!
      await browser.mouseMove(gateR2.cx, gateR2.cy, 0);
      await browser.mouseDown(gateR2.cx, gateR2.cy, 'left');
      await browser.mouseUp(gateR2.cx, gateR2.cy, 'left');
      await new Promise((r) => setTimeout(r, 120));
      assert.equal((await browser.eval(`window.workflowCanvas.getDebugState()`)).selectedNodeId, 'gate');

      await browser.eval(`document.getElementById('wfcNameInput').focus()`);
      await browser.pressKey('d', 'KeyD', 68, 2);
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 5, 'Ctrl+D while focused in name input must NOT delete gate');

      await browser.eval(`document.querySelector('#wfcInspector textarea[data-field="promptTemplate"]').focus()`);
      await browser.pressKey('d', 'KeyD', 68, 2);
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 5, 'Ctrl+D while focused in prompt textarea must NOT delete gate');

      // 4e) Open modal (#aiNoticesModal) while gate is selected -> Ctrl+D must NOT delete gate!
      await browser.eval(`(() => { document.activeElement?.blur?.(); document.getElementById('wfcNoticesBtn').click(); })()`);
      await browser.waitForSelector('#aiNoticesModal');
      await browser.pressKey('d', 'KeyD', 68, 2);
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 5, 'Ctrl+D while modal is open must NOT delete gate');
      await browser.pressEscape();
      await new Promise((r) => setTimeout(r, 100));

      // 4f) Now on canvas scope with gate selected -> Ctrl+D intercepts browser bookmark AND immediately deletes gate!
      await browser.eval(`document.activeElement?.blur?.()`);
      const gateCtrlDPrevented = await browser.eval(`(() => {
        const ev = new KeyboardEvent('keydown', { key: 'd', code: 'KeyD', ctrlKey: true, bubbles: true, cancelable: true });
        window.dispatchEvent(ev);
        return ev.defaultPrevented;
      })()`);
      assert.equal(gateCtrlDPrevented, true, 'Ctrl+D on clicked canvas node must preventDefault (intercept browser bookmark)');
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 4, 'Ctrl+D must immediately delete clicked gate node');
      assert.equal(await browser.eval(`Boolean(document.querySelector('#wfcStage .wfc-node[data-node-id="gate"]'))`), false);
      assert.equal(await browser.eval(`window.workflowCanvas.isDirty()`), true);

      // Single Undo restores gate + edges; real CDP Ctrl+D deletes gate again!
      await browser.eval(`window.workflowCanvas.undo()`);
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 5);
      // Re-click gate and test real CDP keyDown/keyUp Ctrl+D!
      const gateR3 = await getRect('.wfc-node[data-node-id="gate"]');
      await browser.mouseMove(gateR3.cx, gateR3.cy, 0);
      await browser.mouseDown(gateR3.cx, gateR3.cy, 'left');
      await browser.mouseUp(gateR3.cx, gateR3.cy, 'left');
      await new Promise((r) => setTimeout(r, 100));
      await browser.pressKey('d', 'KeyD', 68, 2);
      await new Promise((r) => setTimeout(r, 140));
      assert.equal(await browser.eval(`document.querySelectorAll('#wfcStage .wfc-node').length`), 4, 'Real CDP Ctrl+D must immediately delete clicked node');

      // Reconnect audit -> __end__ via real port drag after deletion, save, reload page, and verify persisted 2-step workflow!
      await browser.eval(`(() => { window.workflowCanvas.toggleInspector(false); window.workflowCanvas.fitView(); })()`);
      await new Promise((r) => setTimeout(r, 80));
      const audOut = await getRect('.wfc-node[data-node-id="audit"] .wfc-port-out');
      const endIn = await getRect('.wfc-node[data-node-id="__end__"] .wfc-port-in');
      await dragReal(audOut.cx, audOut.cy, endIn.x + endIn.w / 2, endIn.y + endIn.h / 2, 'left');
      await browser.eval(`(() => {
        const inp = document.getElementById('wfcNameInput');
        inp.value = '删除重连保存验证流程';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new FocusEvent('blur'));
      })()`);
      await waitUntil(() => browser.eval(`document.getElementById('wfcValidateBadge')?.innerText?.includes('校验通过（2 步）')`), 'Reconnected 2-step workflow valid');
      await browser.eval(`document.getElementById('wfcSaveBtn').click()`);
      await waitUntil(() => browser.eval(`!document.getElementById('wfcOverlayRoot')`), 'Saved workflow closes canvas');

      // After closing canvas, Ctrl+D must NOT throw or delete anything
      await browser.pressKey('d', 'KeyD', 68, 2);
      await new Promise((r) => setTimeout(r, 100));

      // Reload & confirm persisted 2-step graph (gate stays deleted!)
      await browser.reload();
      await browser.eval(`window.location.hash = '#/workflows'`);
      await browser.waitForText('删除重连保存验证流程');
      const persisted = (await apiJson(baseUrl, '/api/pipelines')).data.pipelines.find((p) => p.name === '删除重连保存验证流程');
      assert.ok(persisted, 'Saved workflow must persist after reload');
      assert.equal(persisted.steps.length, 2, 'Deleted gate must stay gone after save & reload');
      assert.deepEqual(persisted.steps.map((s) => s.stepType), ['work', 'audit']);

      assert.equal(browser.consoleErrors.length, 0, `Console errors: ${browser.consoleErrors.join('; ')}`);
      assert.equal(browser.pageErrors.length, 0, `Page errors: ${browser.pageErrors.join('; ')}`);
      assert.equal(browser.externalRequests.length, 0, `External requests: ${browser.externalRequests.join('; ')}`);
      assert.equal(browser.httpErrors.length, 0, `Unexpected HTTP errors: ${browser.httpErrors.join('; ')}`);
      console.log(`[P2.1-D] Test 7 screenshots saved to: ${shotsDir}`);
    } finally {
      await browser.close();
      await stopHub(hubProc);
      rmDirSafe(dataDir);
      if (process.env.KEEP_P21D_SHOTS === '0') {
        rmDirSafe(shotsDir);
      }
    }
  });

  // --------------------------------------------------------------------------
  // Test 8: Native Windows Folder Picker Unified Flow & Security (Entry #36)
  //   - Zero desktop popups / foreground touches (isolated mock dialog env hook)
  //   - Strict local-only & anti-CSRF checks (OPTIONS 403, cross-origin 403, Sec-Fetch-Site 403, proxy 403, missing header 403)
  //   - Cancel keeps original path/mode/draft & zero second popup
  //   - Select returns full absolute path incl. Chinese / space / ' / & chars; reuses existing flow; non-blocking Hub; single-flight 409 lock
  //   - Unavailable/error clearly falls back to built-in folder modal & recovers for next click
  //   - Unified across Workbench, Projects Management, and Read-Only Review missing-directory entry (never auto-creates dirs or launches runs)
  // --------------------------------------------------------------------------
  await test('Unified native folder picker (mocked headless): security guards, cancel/draft preservation, Unicode/special-char path, concurrency lock, fallback & all 3 UI entries', async () => {
    const dataDir = makeTempDir('comb-p21d-pick-data-');
    const tmpWorkRoot = makeTempDir('comb-p21d-pick-dirs-');
    const shotsDir = makeTempDir('comb-p21d-pick-shots-');
    const mockCfgPath = path.join(tmpWorkRoot, 'mock-picker.json');
    const mockLogPath = path.join(tmpWorkRoot, 'mock-picker.jsonl');
    const mockFileCfgPath = path.join(tmpWorkRoot, 'mock-file-picker.json');
    const mockFileLogPath = path.join(tmpWorkRoot, 'mock-file-picker.jsonl');
    const trickyDir = path.join(tmpWorkRoot, "中文 项目 O'Brien & Co");
    const projDir2 = path.join(tmpWorkRoot, "项目B & '测试 目录'");
    fs.mkdirSync(trickyDir, { recursive: true });
    fs.mkdirSync(projDir2, { recursive: true });
    fs.mkdirSync(path.join(trickyDir, 'docs'), { recursive: true });
    const sampleDoc1 = path.join(trickyDir, 'docs', 'spec.md');
    const sampleDoc2 = path.join(trickyDir, 'notes.txt');
    fs.writeFileSync(sampleDoc1, '# spec\n', 'utf8');
    fs.writeFileSync(sampleDoc2, 'notes\n', 'utf8');

    const setMock = (obj) => fs.writeFileSync(mockCfgPath, JSON.stringify(obj), 'utf8');
    const setFileMock = (obj) => fs.writeFileSync(mockFileCfgPath, JSON.stringify(obj), 'utf8');
    const readMockLog = () =>
      fs.existsSync(mockLogPath)
        ? fs
            .readFileSync(mockLogPath, 'utf8')
            .trim()
            .split('\n')
            .filter(Boolean)
            .map((l) => JSON.parse(l))
        : [];
    const readFileMockLog = () =>
      fs.existsSync(mockFileLogPath)
        ? fs
            .readFileSync(mockFileLogPath, 'utf8')
            .trim()
            .split('\n')
            .filter(Boolean)
            .map((l) => JSON.parse(l))
        : [];

    setMock({ action: 'cancel' });
    setFileMock({ action: 'cancel' });
    const hubProc = spawnHub(dataDir, {
      AI_COMBAZATION_MOCK_FOLDER_PICKER: mockCfgPath,
      AI_COMBAZATION_MOCK_FOLDER_PICKER_LOG: mockLogPath,
      AI_COMBAZATION_MOCK_FILE_PICKER: mockFileCfgPath,
      AI_COMBAZATION_MOCK_FILE_PICKER_LOG: mockFileLogPath,
    });
    const browser = new HeadlessBrowser(browserBin);
    try {
      const baseUrl = await waitForUrl(hubProc);

      // 1) Security & Anti-CSRF direct HTTP checks (must NEVER reach picker!)
      const optRes = await fetch(`${baseUrl}/api/system/pick-folder`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' },
      });
      assert.equal(optRes.status, 403, `Cross-site OPTIONS preflight must be rejected 403, got ${optRes.status}`);
      assert.equal(optRes.headers.get('access-control-allow-origin'), null, 'pick-folder must NOT expose wildcard CORS');

      const badOriginRes = await fetch(`${baseUrl}/api/system/pick-folder`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ai-combazation-ui',
          Origin: 'https://evil.example',
        },
        body: JSON.stringify({ purpose: 'select' }),
      });
      assert.equal(badOriginRes.status, 403, 'Cross-origin POST must be rejected 403');

      const badFetchSiteRes = await fetch(`${baseUrl}/api/system/pick-folder`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ai-combazation-ui',
          'Sec-Fetch-Site': 'cross-site',
        },
        body: JSON.stringify({ purpose: 'select' }),
      });
      assert.equal(badFetchSiteRes.status, 403, 'Sec-Fetch-Site: cross-site must be rejected 403');

      const proxyRes = await fetch(`${baseUrl}/api/system/pick-folder`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ai-combazation-ui',
          'X-Forwarded-For': '203.0.113.9',
        },
        body: JSON.stringify({ purpose: 'select' }),
      });
      assert.equal(proxyRes.status, 403, 'Proxied/forwarded request must be rejected 403');

      const missingHeaderRes = await fetch(`${baseUrl}/api/system/pick-folder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purpose: 'select' }),
      });
      assert.equal(missingHeaderRes.status, 403, 'Missing X-Requested-With header must be rejected 403');

      assert.equal(readMockLog().length, 0, 'Blocked security requests must NEVER invoke native folder picker');

      // 2) Launch headless browser on Workbench
      await browser.launch(baseUrl);
      await browser.setViewport(1366, 768);
      await browser.goto(`${baseUrl}/#/`);
      await browser.waitForSelector('#pickDirBtn');

      // 2a) Cancel branch: preserves auto mode, empty path, prompt draft, 0 bound projects, and opens NO second modal!
      await browser.eval(`(() => {
        const ta = document.getElementById('homePrompt');
        ta.value = '保持原草稿不被清空';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      setMock({ action: 'cancel' });
      await browser.eval(`document.getElementById('pickDirBtn').click()`);
      await waitUntil(() => readMockLog().length === 1, 'mock picker called once for cancel');
      await new Promise((r) => setTimeout(r, 150));
      const afterCancel = await browser.eval(`({
        prompt: document.getElementById('homePrompt')?.value || '',
        selectVal: document.getElementById('workspaceSelect')?.value || '',
        modalHidden: document.getElementById('modalRoot')?.classList?.contains('hidden'),
        pickBtnDisabled: Boolean(document.getElementById('pickDirBtn')?.disabled),
      })`);
      assert.equal(afterCancel.prompt, '保持原草稿不被清空', 'Cancel must preserve home prompt draft');
      assert.equal(afterCancel.selectVal, 'auto', 'Cancel must preserve workspaceMode=auto');
      assert.equal(afterCancel.modalHidden, true, 'Cancel must NEVER auto-open a second built-in modal');
      assert.equal(afterCancel.pickBtnDisabled, false, 'Pick button must re-enable after cancel');
      assert.equal((await apiJson(baseUrl, '/api/projects')).data.projects.length, 0, 'Cancel must NOT prematurely bind any project');

      // 2b) Select Chinese + space + single quote + & directory with concurrency lock + non-blocking Hub check!
      setMock({ action: 'select', path: trickyDir, delayMs: 350 });
      await browser.eval(`(() => {
        document.getElementById('pickDirBtn').click();
        // Rapid duplicate click must be blocked by busy lock (no stacked dialogs!)
        document.getElementById('pickDirBtn').click();
      })()`);
      await new Promise((r) => setTimeout(r, 80));
      // Direct concurrent API call while native picker is open must return 409 busy AND /api/health must respond immediately!
      const tHealth = Date.now();
      const [healthRes, busyRes] = await Promise.all([
        apiJson(baseUrl, '/api/health'),
        fetch(`${baseUrl}/api/system/pick-folder`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'ai-combazation-ui',
            Origin: baseUrl,
          },
          body: JSON.stringify({ purpose: 'select' }),
        }),
      ]);
      assert.equal(healthRes.status, 200, 'Hub /api/health must stay responsive while native picker is open');
      assert.ok(Date.now() - tHealth < 1500, 'Native picker must NOT block Hub event loop');
      assert.equal(busyRes.status, 409, `Concurrent native picker request must return 409 busy, got ${busyRes.status}`);

      await waitUntil(
        () => browser.eval(`(document.querySelector('.workspace-path-text')?.innerText || '').includes("O'Brien & Co")`),
        'selected tricky Unicode/special-char absolute path reflected in Workbench'
      );
      const afterSelect = await browser.eval(`({
        pathText: document.querySelector('.workspace-path-text')?.innerText || '',
        prompt: document.getElementById('homePrompt')?.value || '',
        modalHidden: document.getElementById('modalRoot')?.classList?.contains('hidden'),
      })`);
      assert.equal(afterSelect.pathText, trickyDir, `Workbench must store full absolute path, got ${afterSelect.pathText}`);
      assert.equal(afterSelect.prompt, '保持原草稿不被清空', 'Selecting folder must preserve prompt draft');
      assert.equal(afterSelect.modalHidden, true, 'Successful native pick must not open fallback modal');
      assert.equal((await apiJson(baseUrl, '/api/runs')).data.runs.length, 0, 'Selecting folder must NEVER auto-start a run');
      assert.equal(readMockLog().length, 2, 'Rapid double-click must only invoke native picker once (total=2 incl. prior cancel)');
      await browser.screenshot(path.join(shotsDir, '01-workbench-selected-tricky-dir.png'));

      // 2c) Next click starts from current valid directory (initialDir === trickyDir) AND unavailable triggers clean fallback to built-in modal!
      setMock({ action: 'unavailable', reason: '当前为无桌面会话，已切换到内置目录浏览' });
      await browser.eval(`document.getElementById('pickDirBtn').click()`);
      await browser.waitForSelector('#pickerDirectPath');
      const fallbackLog = readMockLog();
      assert.equal(fallbackLog.length, 3);
      assert.equal(fallbackLog[2].initialDir, trickyDir, `Picker must start from current valid directory, got ${fallbackLog[2].initialDir}`);
      await browser.screenshot(path.join(shotsDir, '02-unavailable-builtin-fallback.png'));
      await browser.eval(`window.appUI.closeModal()`);
      await waitUntil(() => browser.eval(`document.getElementById('modalRoot')?.classList?.contains('hidden')`), 'fallback modal closed');

      // Backup built-in browse button (#browseDirBtn) works directly without calling native picker
      await browser.eval(`document.getElementById('browseDirBtn').click()`);
      await browser.waitForSelector('#pickerDirectPath');
      assert.equal(readMockLog().length, 3, 'Clicking 内置浏览 must open built-in modal directly without invoking native picker');
      await browser.eval(`window.appUI.closeModal()`);

      // 2d) Projects Management unified entry (#projPickDirBtn) binds existing directory cleanly
      await browser.eval(`window.location.hash = '#/projects'`);
      await browser.waitForSelector('#projPickDirBtn');
      setMock({ action: 'select', path: projDir2 });
      await browser.eval(`document.getElementById('projPickDirBtn').click()`);
      await waitUntil(() => browser.eval(`document.body.innerText.includes("项目B & '测试 目录'")`), 'Projects view shows newly bound directory');
      const logAfterProj = readMockLog();
      assert.equal(logAfterProj[logAfterProj.length - 1].purpose, 'bind', 'Projects picker must pass purpose=bind');
      assert.equal((await browser.eval(`window.location.hash`)).startsWith('#/projects'), true, 'Binding in Projects view must stay on Projects page');

      // 2e) Read-Only Code Review missing directory entry (#reviewPickDirBtn & launchTask missing dir) uses same unified picker and NEVER auto-starts!
      await browser.eval(`window.location.hash = '#/'`);
      await browser.waitForSelector('#workspaceSelect');
      await browser.eval(`(() => {
        window.appUI.handleWorkspaceModeSelect('auto');
        window.appUI.setCollabMode('code_review');
      })()`);
      await browser.waitForSelector('#reviewPickDirBtn');
      setMock({ action: 'select', path: trickyDir });
      await browser.eval(`document.getElementById('reviewPickDirBtn').click()`);
      await waitUntil(
        () => browser.eval(`(document.querySelector('.workspace-path-text')?.innerText || '') === ${JSON.stringify(trickyDir)}`),
        'Read-only review picker fills exact directory'
      );
      assert.equal((await apiJson(baseUrl, '/api/runs')).data.runs.length, 0, 'Picking dir from Read-Only Review must NEVER auto-start run');

      // Reset to auto and click Start Read-Only Review while missing dir -> opens unified picker; cancelling keeps auto & 0 runs!
      setMock({ action: 'cancel' });
      const logBeforeLaunch = readMockLog().length;
      await browser.eval(`(() => {
        window.appUI.handleWorkspaceModeSelect('auto');
        const ta = document.getElementById('homePrompt');
        ta.value = '只读审查测试草稿';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        const btn = document.getElementById('startTaskBtn');
        if (btn && !btn.disabled) btn.click();
        else window.appUI.launchTask();
      })()`);
      await waitUntil(() => readMockLog().length === logBeforeLaunch + 1, 'Launch missing-dir read-only review invokes unified picker');
      await new Promise((r) => setTimeout(r, 150));
      assert.equal((await apiJson(baseUrl, '/api/runs')).data.runs.length, 0, 'Cancelling missing-dir picker must NOT launch run');
      assert.equal(await browser.eval(`document.getElementById('modalRoot')?.classList?.contains('hidden')`), true, 'Cancelling missing-dir picker must NOT open second modal');

      // 3) Native File Explorer Document Picker (/api/system/pick-files) security + UI flow
      const optFilesRes = await fetch(`${baseUrl}/api/system/pick-files`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' },
      });
      assert.equal(optFilesRes.status, 403, `pick-files OPTIONS must be 403, got ${optFilesRes.status}`);
      assert.equal(optFilesRes.headers.get('access-control-allow-origin'), null, 'pick-files must NOT expose wildcard CORS');

      const noHdrFilesRes = await fetch(`${baseUrl}/api/system/pick-files`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purpose: 'context' }),
      });
      assert.equal(noHdrFilesRes.status, 403, 'pick-files without X-Requested-With must be 403');

      // Switch to auto_dev_audit with trickyDir selected, click 「添加文件」 (#pickContextFilesBtn) -> relative paths normalized!
      await browser.eval(`(async () => {
        window.appUI.setCollabMode('auto_dev_audit');
        await window.appUI.confirmFolderPick('select', ${JSON.stringify(trickyDir)});
      })()`);
      await waitUntil(
        () => browser.eval(`(document.querySelector('.workspace-path-text')?.innerText || '') === ${JSON.stringify(trickyDir)}`),
        'Workspace dir switched to trickyDir before picking files'
      );
      await browser.waitForSelector('#pickContextFilesBtn');
      setFileMock({ action: 'select', paths: [sampleDoc1, sampleDoc2] });
      await browser.eval(`document.getElementById('pickContextFilesBtn').click()`);
      await waitUntil(
        () => browser.eval(`document.body.innerText.includes('docs/spec.md') && document.body.innerText.includes('notes.txt')`),
        'Selected files appear as normalized relative context chips'
      );
      assert.equal(readFileMockLog().length, 1, 'pick-files mock should be invoked once');

      // Cancel preserves existing selected context chips
      setFileMock({ action: 'cancel' });
      await browser.eval(`document.getElementById('pickContextFilesBtn').click()`);
      await waitUntil(() => readFileMockLog().length === 2, 'cancel call logged');
      assert.equal(
        await browser.eval(`document.body.innerText.includes('docs/spec.md') && document.body.innerText.includes('notes.txt')`),
        true,
        'Cancelling file picker must preserve existing chips'
      );

      // Read-Only Code Review -> 指定文件 -> #reviewPickFilesBtn fills reviewFilesText
      await browser.eval(`(() => {
        window.appUI.setCollabMode('code_review');
        window.appUI.setDraft('reviewScope', 'files', true);
      })()`);
      await browser.waitForSelector('#reviewPickFilesBtn');
      setFileMock({ action: 'select', paths: [sampleDoc1] });
      await browser.eval(`document.getElementById('reviewPickFilesBtn').click()`);
      await waitUntil(
        () => browser.eval(`Array.from(document.querySelectorAll('input')).some(i => (i.value || '').includes('docs/spec.md'))`),
        'Review file picker fills normalized path'
      );

      assert.equal(browser.consoleErrors.length, 0, `Console errors: ${browser.consoleErrors.join('; ')}`);
      assert.equal(browser.pageErrors.length, 0, `Page errors: ${browser.pageErrors.join('; ')}`);
      assert.equal(browser.externalRequests.length, 0, `External requests: ${browser.externalRequests.join('; ')}`);
      assert.equal(browser.httpErrors.length, 0, `Unexpected HTTP errors: ${browser.httpErrors.join('; ')}`);
      console.log(`[P2.1-D] Test 8 screenshots saved to: ${shotsDir}`);
    } finally {
      await browser.close();
      await stopHub(hubProc);
      rmDirSafe(dataDir);
      rmDirSafe(tmpWorkRoot);
      if (process.env.KEEP_P21D_SHOTS === '0') {
        rmDirSafe(shotsDir);
      }
    }
  });

  console.log(`\nP2.1-D suite finished: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
