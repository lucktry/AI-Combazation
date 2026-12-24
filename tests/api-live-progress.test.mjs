/**
 * Live Progress & Explicit Reasoning Summary E2E Test Suite
 *
 * Tests standalone V2 EXE against a local mock OpenAI-compatible HTTP server
 * using an isolated temp --data-dir, ephemeral --port 0, and headless Chrome/CDP.
 * Zero paid calls, zero foreground windows, zero real user config touches.
 *
 * Optional env vars (keeps repo free of personal paths):
 *   LIVE_PROGRESS_SCREENSHOT=<path.png>  save mid-stream UI screenshot
 *   LIVE_PROGRESS_LOG=<path.log>         save sanitized test summary log
 *   CHROME_BIN / EDGE_BIN                custom Chromium executable path
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const EXE_PATH = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve('dist/ai-combazation-v2.exe');
const SCREENSHOT_PATH = process.env.LIVE_PROGRESS_SCREENSHOT || '';
const LOG_PATH = process.env.LIVE_PROGRESS_LOG || '';

const PRIVATE_COT_SENTINEL = 'PRIVATE_COT_SENTINEL_DO_NOT_EXPOSE';
const REASONING_SUMMARY_TEXT = '公开摘要：正在检查目标实现方案';
const STREAM_PREVIEW_TEXT = '正在生成第一段公开预览内容，请稍候...';
const TOOL_ARG_SECRET = 'TOOL_SECRET_ARG_987654';

const logLines = [];
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  logLines.push(line);
  console.log(line);
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rmDirSafe(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Ignore transient Windows file locks during cleanup
  }
}

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function apiJson(baseUrl, pathname, opts = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data, rawText: text };
}

async function waitUntil(fn, label, timeoutMs = 20000, intervalMs = 100) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (err) {
      lastErr = err;
    }
    await delay(intervalMs);
  }
  throw new Error(`Timed out waiting for ${label}${lastErr ? `: ${lastErr.message}` : ''}`);
}

async function waitForRunEnd(baseUrl, runId, timeoutMs = 30000) {
  return waitUntil(async () => {
    const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(runId)}`);
    const st = r.data?.run?.status;
    if (['completed', 'review_failed', 'failed', 'aborted'].includes(st)) {
      return r.data;
    }
    return null;
  }, `run ${runId} completion`, timeoutMs, 150);
}

function findHeadlessBrowser() {
  const envBin = process.env.CHROME_BIN || process.env.EDGE_BIN;
  if (envBin && fs.existsSync(envBin)) return envBin;
  const candidates =
    process.platform === 'win32'
      ? [
          'C:/Program Files/Google/Chrome/Application/chrome.exe',
          'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
          'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
          'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        ]
      : ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/microsoft-edge'];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

class HeadlessBrowser {
  constructor(binPath) {
    this.binPath = binPath;
    this.profileDir = makeTempDir('comb-live-chrome-');
    this.proc = null;
    this.ws = null;
    this.seq = 0;
    this.pending = new Map();
    this.consoleErrors = [];
    this.pageErrors = [];
  }

  async launch() {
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
        reject(new Error(`Browser exited early (${code}):\n${errOut}`));
      });
    });

    const debugPort = new URL(browserWsUrl).port;
    const target = await waitUntil(async () => {
      const r = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      const list = await r.json();
      return list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) || null;
    }, 'CDP page target');

    this.ws = new WebSocket(target.webSocketDebuggerUrl);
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
        const desc =
          msg.params?.exceptionDetails?.exception?.description ||
          msg.params?.exceptionDetails?.text ||
          'exception';
        this.pageErrors.push(desc);
      }
    });

    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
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

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Eval error: ${res.exceptionDetails.text}`);
    }
    return res.result?.value;
  }

  async goto(url) {
    await this.send('Page.navigate', { url });
    await waitUntil(
      () => this.eval(`document.readyState === 'complete' && typeof window.appUI === 'object'`),
      'app scripts ready'
    );
  }

  async reload() {
    await this.send('Page.reload', { ignoreCache: false });
    await delay(200);
    await waitUntil(
      () => this.eval(`document.readyState === 'complete' && typeof window.appUI === 'object'`),
      'app scripts ready after reload'
    );
  }

  async screenshot(outPath) {
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, Buffer.from(res.data, 'base64'));
  }

  async close() {
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
    if (this.proc && this.proc.exitCode === null) {
      try {
        this.proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      await new Promise((resolve) => {
        const t = setTimeout(resolve, 3000);
        this.proc.once('exit', () => {
          clearTimeout(t);
          resolve();
        });
      });
    }
    rmDirSafe(this.profileDir);
  }
}

function startHub(dataDir) {
  const proc = spawn(EXE_PATH, ['--data-dir', dataDir, '--port', '0', '--no-open'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`Hub start timeout:\n${out}`)), 15000);
    const onData = (chunk) => {
      out += chunk.toString('utf8');
      const m = out.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) {
        clearTimeout(timer);
        resolve({
          proc,
          baseUrl: m[0],
          stop: async () => {
            if (proc.exitCode === null) {
              try {
                proc.kill('SIGTERM');
              } catch {
                // ignore
              }
              await new Promise((r) => {
                const t = setTimeout(r, 4000);
                proc.once('exit', () => {
                  clearTimeout(t);
                  r();
                });
              });
            }
          },
        });
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Hub exited early (${code}):\n${out}`));
    });
  });
}

function writeSse(res, obj) {
  res.write(`data: ${JSON.stringify(obj)}\n\n`);
}

function createDeferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

async function startMockServer() {
  const stats = {
    sseRequests: 0,
    toolRequests: 0,
    jsonRequests: 0,
    abortRequests: 0,
    abortClosed: false,
    timeoutRequests: 0,
  };

  // Explicit gates controlled by test assertions so UI checks always happen BEFORE chunks finish!
  const sseSendFirstChunk = createDeferred();
  const sseFinishStream = createDeferred();
  const abortReqArrived = createDeferred();
  const abortResClosed = createDeferred();
  const timeoutReqArrived = createDeferred();

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    let body = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      body = {};
    }

    const model = String(body.model || '');

    // Scenario 1: Delayed first byte + SSE streaming + explicit reasoning_summary + private reasoning_content
    if (model === 'mock-sse-live') {
      stats.sseRequests += 1;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.flushHeaders?.();

      // Wait until test confirms UI showed "等待首个响应" + elapsed timer!
      await sseSendFirstChunk.promise;
      if (res.writableEnded) return;

      writeSse(res, {
        model: 'mock-sse-live',
        choices: [
          {
            delta: {
              reasoning_summary: REASONING_SUMMARY_TEXT,
              reasoning_content: PRIVATE_COT_SENTINEL,
            },
          },
        ],
      });
      writeSse(res, {
        model: 'mock-sse-live',
        choices: [{ delta: { content: STREAM_PREVIEW_TEXT } }],
      });

      // Hold stream open mid-response until test checks DOM, privacy, screenshot, and page reload!
      await sseFinishStream.promise;
      if (res.writableEnded) return;

      writeSse(res, {
        model: 'mock-sse-live',
        choices: [{ delta: { content: '\n最终交付结果：SSE 流式响应已完整结束。' } }],
        usage: { prompt_tokens: 12, completion_tokens: 24, total_tokens: 36 },
      });
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    // Scenario 2: Chunked SSE delta.tool_calls split across multiple chunks
    if (model === 'mock-sse-tools') {
      stats.toolRequests += 1;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.flushHeaders?.();

      if (stats.toolRequests === 1) {
        writeSse(res, {
          model: 'mock-sse-tools',
          choices: [
            {
              delta: {
                tool_calls: [
                  { index: 0, id: 'call_sse_01', type: 'function', function: { name: 'write_' } },
                ],
              },
            },
          ],
        });
        await delay(40);
        writeSse(res, {
          model: 'mock-sse-tools',
          choices: [
            {
              delta: {
                tool_calls: [{ index: 0, function: { name: 'file' } }],
              },
            },
          ],
        });
        await delay(40);
        writeSse(res, {
          model: 'mock-sse-tools',
          choices: [
            {
              delta: {
                tool_calls: [
                  { index: 0, function: { arguments: '{"path":"sse_out.txt","content":' } },
                ],
              },
            },
          ],
        });
        await delay(40);
        writeSse(res, {
          model: 'mock-sse-tools',
          choices: [
            {
              delta: {
                tool_calls: [{ index: 0, function: { arguments: `"${TOOL_ARG_SECRET}"}` } }],
              },
            },
          ],
        });
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      writeSse(res, {
        model: 'mock-sse-tools',
        choices: [{ delta: { content: '已完成 sse_out.txt 写入，所有流式工具分片已正确合并。' } }],
        usage: { prompt_tokens: 20, completion_tokens: 15, total_tokens: 35 },
      });
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    // Scenario 3: Non-streaming application/json response (ignores stream: true)
    if (model === 'mock-json-only') {
      stats.jsonRequests += 1;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          model: 'mock-json-only',
          choices: [
            {
              message: {
                role: 'assistant',
                content: '这是非流式 JSON 单次请求的完整返回。',
                reasoning_content: PRIVATE_COT_SENTINEL,
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 12, total_tokens: 22 },
        })
      );
      return;
    }

    // Scenario 4: Abort mid-stream
    if (model === 'mock-abort-hang') {
      stats.abortRequests += 1;
      abortReqArrived.resolve();
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      res.flushHeaders?.();
      req.once('close', () => {
        stats.abortClosed = true;
        abortResClosed.resolve();
      });
      res.once('close', () => {
        stats.abortClosed = true;
        abortResClosed.resolve();
      });
      // Keep hanging until aborted
      return;
    }

    // Scenario 5: Timeout (holds without headers/reply)
    if (model === 'mock-timeout-hang') {
      stats.timeoutRequests += 1;
      timeoutReqArrived.resolve();
      req.once('close', () => {
        // client aborted due to timeout
      });
      return;
    }

    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: `Unexpected model: ${model}` } }));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}/v1`,
    stats,
    sseSendFirstChunk,
    sseFinishStream,
    abortReqArrived,
    abortResClosed,
    timeoutReqArrived,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function createAgent(baseUrl, agent) {
  const res = await apiJson(baseUrl, '/api/agents', {
    method: 'POST',
    body: JSON.stringify(agent),
  });
  assert.ok([200, 201].includes(res.status), `Failed to create agent ${agent.id}: ${res.status} ${res.rawText}`);
  return res.data.agent;
}

async function main() {
  assert.ok(fs.existsSync(EXE_PATH), `EXE not found: ${EXE_PATH}`);
  const chromeBin = findHeadlessBrowser();
  assert.ok(chromeBin, 'No headless Chrome/Edge binary found for UI verification');

  const dataDir = makeTempDir('comb-live-data-');
  const wsDir = makeTempDir('comb-live-ws-');
  fs.writeFileSync(path.join(wsDir, 'seed.txt'), 'SEED\n', 'utf8');

  const mock = await startMockServer();
  const hub = await startHub(dataDir);
  const browser = new HeadlessBrowser(chromeBin);

  let passed = 0;
  try {
    await browser.launch();

    // ------------------------------------------------------------------
    // Scenario 1: Delayed first byte + SSE + reasoning_summary + privacy + reload + screenshot
    // ------------------------------------------------------------------
    await createAgent(hub.baseUrl, {
      id: 'mock-sse-agent',
      name: 'DeepSeek Mock SSE',
      role: '开发工程师',
      adapter: 'api',
      systemPrompt: '',
      config: {
        apiFormat: 'openai',
        apiBaseUrl: mock.baseUrl,
        apiKey: 'sk-mock-live-test-key',
        model: 'mock-sse-live',
        apiTimeoutSec: 30,
      },
    });

    const start1 = await apiJson(hub.baseUrl, '/api/runs', {
      method: 'POST',
      body: JSON.stringify({
        pipelineId: 'direct-relay',
        input: '执行流式进度测试',
        workspaceDir: wsDir,
        maxRounds: 1,
        roleAssignments: { developer: 'mock-sse-agent' },
      }),
    });
    assert.ok([200, 201].includes(start1.status), `start1 status=${start1.status}`);
    const run1Id = start1.data.run.id;

    // Open run page in default simple mode BEFORE first byte arrives
    await browser.goto(`${hub.baseUrl}/#/run/${encodeURIComponent(run1Id)}`);
    await waitUntil(async () => {
      const txt = await browser.eval(`document.getElementById('runLiveProgressPanel')?.innerText || ''`);
      return txt.includes('等待首个响应') && Boolean(await browser.eval(`document.getElementById('runLiveElapsed')?.innerText`));
    }, 'waiting_first_token UI before first chunk', 12000, 100);

    const waitPanelText = await browser.eval(`document.getElementById('runLiveProgressPanel')?.innerText || ''`);
    const waitElapsedBefore = await browser.eval(`document.getElementById('runLiveElapsed')?.innerText || ''`);
    assert.ok(!waitPanelText.includes('等待 AI 执行动态'), 'Should show live waiting panel instead of idle placeholder');
    // Wait ~1.5s to verify elapsed timer ticks upward while waiting
    await delay(1500);
    const waitElapsedAfter = await browser.eval(`document.getElementById('runLiveElapsed')?.innerText || ''`);
    assert.notEqual(waitElapsedBefore, waitElapsedAfter, `Elapsed timer should tick while waiting (${waitElapsedBefore} -> ${waitElapsedAfter})`);
    log(`PASS 1a: Pre-first-token UI shows 等待首个响应 and ticking timer (${waitElapsedBefore} -> ${waitElapsedAfter})`);

    // Now release the first SSE chunk (explicit reasoning_summary + private sentinel + public preview)
    mock.sseSendFirstChunk.resolve();
    await waitUntil(async () => {
      const txt = await browser.eval(`document.getElementById('runLiveProgressPanel')?.innerText || ''`);
      return txt.includes('正在接收') && txt.includes('流式 SSE') && txt.includes(STREAM_PREVIEW_TEXT);
    }, 'streaming preview UI before completion', 12000, 100);

    // Expand collapsible reasoning summary details
    const hasDetails = await browser.eval(`(() => {
      const d = document.getElementById('runReasoningSummaryDetails');
      if (!d) return false;
      d.open = true;
      d.dispatchEvent(new Event('toggle'));
      return true;
    })()`);
    assert.ok(hasDetails, 'Expected collapsible #runReasoningSummaryDetails for explicit reasoning_summary');
    const summaryDom = await browser.eval(`document.getElementById('runReasoningSummaryDetails')?.innerText || ''`);
    assert.ok(summaryDom.includes(REASONING_SUMMARY_TEXT), `Expected public reasoning summary in DOM, got: ${summaryDom}`);

    // Capture mid-stream screenshot BEFORE final reply finishes
    if (SCREENSHOT_PATH) {
      await browser.screenshot(SCREENSHOT_PATH);
      const stat = fs.statSync(SCREENSHOT_PATH);
      assert.ok(stat.size > 1000, `Mid-stream screenshot too small: ${stat.size}`);
      log(`Captured mid-stream screenshot (${stat.size} bytes)`);
    }

    // Privacy check: private reasoning_content sentinel must NOT appear anywhere in DOM, API, or state
    const bodyTextMid = await browser.eval(`document.body.innerText`);
    const run1MidApi = await apiJson(hub.baseUrl, `/api/runs/${encodeURIComponent(run1Id)}`);
    const stateMidApi = await apiJson(hub.baseUrl, '/api/state');
    assert.ok(!bodyTextMid.includes(PRIVATE_COT_SENTINEL), 'Private reasoning_content leaked into DOM!');
    assert.ok(!run1MidApi.rawText.includes(PRIVATE_COT_SENTINEL), 'Private reasoning_content leaked into GET /api/runs/:id!');
    assert.ok(!stateMidApi.rawText.includes(PRIVATE_COT_SENTINEL), 'Private reasoning_content leaked into GET /api/state!');
    log('PASS 1b: Streaming preview + explicit reasoning_summary visible before completion; private reasoning_content strictly excluded');

    // Mid-stream page reload recovery
    await browser.reload();
    await waitUntil(async () => {
      const txt = await browser.eval(`document.getElementById('runLiveProgressPanel')?.innerText || ''`);
      return txt.includes('正在接收') && txt.includes(STREAM_PREVIEW_TEXT);
    }, 'mid-stream UI recovery after reload', 12000, 100);
    const recoveredSummary = await browser.eval(`document.getElementById('runReasoningSummaryDetails')?.textContent || ''`);
    assert.ok(recoveredSummary.includes(REASONING_SUMMARY_TEXT), 'Reasoning summary should survive reload');
    log('PASS 1c: Mid-stream refresh/reload recovers phase, preview, and reasoning_summary');

    // Release final chunk & verify clean completion
    mock.sseFinishStream.resolve();
    const run1Done = await waitForRunEnd(hub.baseUrl, run1Id);
    assert.equal(run1Done.run.status, 'completed');
    assert.equal(mock.stats.sseRequests, 1, 'SSE scenario must use exactly 1 HTTP request');
    const finalText1 = (run1Done.run.messages || []).map((m) => m.content || '').join('\n');
    assert.ok(finalText1.includes('最终交付结果'), 'Expected final streamed reply in run messages');
    assert.equal(browser.consoleErrors.length, 0, `Console errors: ${browser.consoleErrors.join('; ')}`);
    assert.equal(browser.pageErrors.length, 0, `Page errors: ${browser.pageErrors.join('; ')}`);
    passed += 1;
    log('PASS [1] Delayed first byte + SSE streaming + reasoning_summary + privacy + reload + screenshot');

    // ------------------------------------------------------------------
    // Scenario 2: Chunked SSE delta.tool_calls merged by index
    // ------------------------------------------------------------------
    await createAgent(hub.baseUrl, {
      id: 'mock-sse-tool-agent',
      name: 'SSE Tool Writer',
      role: '开发工程师',
      adapter: 'api',
      systemPrompt: '',
      config: {
        apiFormat: 'openai',
        apiBaseUrl: mock.baseUrl,
        apiKey: 'sk-mock-tool-key',
        model: 'mock-sse-tools',
        allowWorkspaceWrite: true,
        apiTimeoutSec: 30,
      },
    });
    const start2 = await apiJson(hub.baseUrl, '/api/runs', {
      method: 'POST',
      body: JSON.stringify({
        pipelineId: 'direct-relay',
        input: '通过流式工具调用写入 sse_out.txt',
        workspaceDir: wsDir,
        maxRounds: 1,
        roleAssignments: { developer: 'mock-sse-tool-agent' },
      }),
    });
    assert.ok([200, 201].includes(start2.status));
    const run2Done = await waitForRunEnd(hub.baseUrl, start2.data.run.id);
    assert.equal(run2Done.run.status, 'completed');
    assert.equal(mock.stats.toolRequests, 2, 'Expected 2 requests (tool call round + final reply)');
    const writtenPath = path.join(wsDir, 'sse_out.txt');
    assert.ok(fs.existsSync(writtenPath), 'Expected sse_out.txt created by merged SSE tool_calls');
    assert.equal(fs.readFileSync(writtenPath, 'utf8'), TOOL_ARG_SECRET);
    const logs2Text = (run2Done.run.logs || []).map((l) => l.text || '').join('\n');
    const prog2Text = JSON.stringify(run2Done.liveProgress || {});
    assert.ok(logs2Text.includes('[API 文件工具'), 'Expected [API 文件工具] logs');
    assert.ok(!logs2Text.includes(TOOL_ARG_SECRET), 'Raw tool arguments must NOT leak into run logs');
    assert.ok(!prog2Text.includes(TOOL_ARG_SECRET), 'Raw tool arguments must NOT leak into liveProgress');
    passed += 1;
    log('PASS [2] Chunked SSE delta.tool_calls merged by index, executed once, raw args not leaked');

    // ------------------------------------------------------------------
    // Scenario 3: Non-streaming application/json fallback (single request)
    // ------------------------------------------------------------------
    await createAgent(hub.baseUrl, {
      id: 'mock-json-agent',
      name: 'JSON Only Mock',
      role: '开发工程师',
      adapter: 'api',
      systemPrompt: '',
      config: {
        apiFormat: 'openai',
        apiBaseUrl: mock.baseUrl,
        apiKey: 'sk-mock-json-key',
        model: 'mock-json-only',
        apiTimeoutSec: 30,
      },
    });
    const start3 = await apiJson(hub.baseUrl, '/api/runs', {
      method: 'POST',
      body: JSON.stringify({
        pipelineId: 'direct-relay',
        input: '测试非流式 JSON 兼容',
        workspaceDir: wsDir,
        maxRounds: 1,
        roleAssignments: { developer: 'mock-json-agent' },
      }),
    });
    assert.ok([200, 201].includes(start3.status));
    const run3Done = await waitForRunEnd(hub.baseUrl, start3.data.run.id);
    assert.equal(run3Done.run.status, 'completed');
    assert.equal(mock.stats.jsonRequests, 1, 'Non-streaming JSON fallback must send EXACTLY 1 request');
    const logs3Text = (run3Done.run.logs || []).map((l) => l.text || '').join('\n');
    assert.ok(logs3Text.includes('[API] 已收到非流式完整响应'), `Expected non-streaming log, got: ${logs3Text}`);
    assert.ok(!logs3Text.includes(PRIVATE_COT_SENTINEL), 'Private reasoning_content leaked into JSON logs');
    assert.ok(!JSON.stringify(run3Done.liveProgress || {}).includes(PRIVATE_COT_SENTINEL));
    passed += 1;
    log('PASS [3] Non-streaming application/json handled on single request with zero duplicates');

    // ------------------------------------------------------------------
    // Scenario 4: Cancel / Abort mid-stream
    // ------------------------------------------------------------------
    await createAgent(hub.baseUrl, {
      id: 'mock-abort-agent',
      name: 'Abort Test Mock',
      role: '开发工程师',
      adapter: 'api',
      systemPrompt: '',
      config: {
        apiFormat: 'openai',
        apiBaseUrl: mock.baseUrl,
        apiKey: 'sk-mock-abort-key',
        model: 'mock-abort-hang',
        apiTimeoutSec: 30,
      },
    });
    const start4 = await apiJson(hub.baseUrl, '/api/runs', {
      method: 'POST',
      body: JSON.stringify({
        pipelineId: 'direct-relay',
        input: '测试中途取消',
        workspaceDir: wsDir,
        maxRounds: 1,
        roleAssignments: { developer: 'mock-abort-agent' },
      }),
    });
    assert.ok([200, 201].includes(start4.status));
    const run4Id = start4.data.run.id;
    await mock.abortReqArrived.promise;
    await waitUntil(async () => {
      const r = await apiJson(hub.baseUrl, `/api/runs/${encodeURIComponent(run4Id)}`);
      return ['waiting_first_token', 'streaming'].includes(r.data?.liveProgress?.phase);
    }, 'run4 active progress phase', 8000, 80);

    const abortRes = await apiJson(hub.baseUrl, `/api/runs/${encodeURIComponent(run4Id)}/abort`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.ok([200, 201].includes(abortRes.status), `abort status=${abortRes.status}`);
    const run4Done = await waitForRunEnd(hub.baseUrl, run4Id);
    assert.equal(run4Done.run.status, 'aborted');
    assert.equal(run4Done.liveProgress?.phase, 'aborted');
    await Promise.race([mock.abortResClosed.promise, delay(3000)]);
    assert.equal(mock.stats.abortClosed, true, 'Mock HTTP connection should close on abort');
    passed += 1;
    log('PASS [4] Cancel/abort mid-stream sets aborted phase and closes upstream connection');

    // ------------------------------------------------------------------
    // Scenario 5: Timeout (must NOT be misclassified as aborted)
    // ------------------------------------------------------------------
    await createAgent(hub.baseUrl, {
      id: 'mock-timeout-agent',
      name: 'Timeout Test Mock',
      role: '开发工程师',
      adapter: 'api',
      systemPrompt: '',
      config: {
        apiFormat: 'openai',
        apiBaseUrl: mock.baseUrl,
        apiKey: 'sk-mock-timeout-key',
        model: 'mock-timeout-hang',
        apiTimeoutSec: 2,
      },
    });
    const start5 = await apiJson(hub.baseUrl, '/api/runs', {
      method: 'POST',
      body: JSON.stringify({
        pipelineId: 'direct-relay',
        input: '测试请求超时',
        workspaceDir: wsDir,
        maxRounds: 1,
        roleAssignments: { developer: 'mock-timeout-agent' },
      }),
    });
    assert.ok([200, 201].includes(start5.status));
    const run5Id = start5.data.run.id;
    await mock.timeoutReqArrived.promise;
    const run5Done = await waitForRunEnd(hub.baseUrl, run5Id, 15000);
    assert.equal(run5Done.run.status, 'failed');
    assert.equal(run5Done.liveProgress?.phase, 'failed', `Expected failed phase on timeout, got: ${run5Done.liveProgress?.phase}`);
    const logs5Text = (run5Done.run.logs || []).map((l) => l.text || '').join('\n');
    assert.ok(logs5Text.includes('[API] 请求超时'), `Expected timeout log, got: ${logs5Text}`);
    assert.ok(!logs5Text.includes('[API] 请求已取消'), 'Timeout must NOT be misclassified as aborted');
    passed += 1;
    log('PASS [5] Request timeout classified as failed with [API] 请求超时 log (not aborted)');

    log(`ALL ${passed}/5 LIVE PROGRESS E2E SCENARIOS PASSED`);
  } finally {
    await browser.close();
    await hub.stop();
    await mock.close();
    rmDirSafe(dataDir);
    rmDirSafe(wsDir);
    if (LOG_PATH) {
      fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
      fs.writeFileSync(LOG_PATH, logLines.join('\n') + '\n', 'utf8');
    }
  }
}

main().catch((err) => {
  const line = `FAIL: ${err && err.stack ? err.stack : err}`;
  logLines.push(line);
  console.error(line);
  if (LOG_PATH) {
    try {
      fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
      fs.writeFileSync(LOG_PATH, logLines.join('\n') + '\n', 'utf8');
    } catch {
      // ignore
    }
  }
  process.exit(1);
});
