/**
 * E2E Regression Suite for Codex #59, #61, and #62:
 *  - #59: Group chat memory drawer preserves horizontal tabs scrollLeft & vertical
 *         tree scrollTop, keeps active tab/file visible & highlighted, guards async
 *         stale responses on rapid switches, preserves unsaved textarea edits across
 *         background WS refresh, and works cleanly on narrow viewports.
 *  - #61: Team member card & edit modal role dropdown offers that member's OWN AI girl
 *         identity as a flat mutually-exclusive option alongside the 6 job roles
 *         (no <optgroup>, no extra picker), replaces role & syncs personaMode/personaId,
 *         persists across restart, leaves unrelated fields/members untouched, rolls
 *         back on PUT failure.
 *  - #62: AI Group Chat ALWAYS uses each recognizable member's own AI girl identity
 *         (unknown => neutral '群成员') in Home picker, room modal, bubbles, and
 *         actual API system prompts — strictly independent of work role, personaMode,
 *         or manual mismatch — without mutating work configs.
 *
 * Uses isolated temp --data-dir, ephemeral --port 0, local mock OpenAI server,
 * and headless Chrome/CDP. Zero paid calls, zero foreground windows.
 *
 * Optional env vars (keeps repo free of personal paths):
 *   TEST_SHOT_DIR=<dir>   directory to save verification PNG screenshots
 *   TEST_LOG_PATH=<file>  path to save sanitized test log
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const EXE_PATH = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve('dist/ai-combazation-v2.exe');
const SHOT_DIR = process.env.TEST_SHOT_DIR || '';
const LOG_PATH = process.env.TEST_LOG_PATH || '';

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
    // ignore transient Windows locks
  }
}

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function apiJson(baseUrl, pathname, opts = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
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

async function waitForRunEnd(baseUrl, runId, timeoutMs = 25000) {
  return waitUntil(async () => {
    const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(runId)}`);
    const st = r.data?.run?.status;
    if (['completed', 'review_failed', 'failed', 'aborted'].includes(st)) return r.data.run;
    return null;
  }, `run ${runId} completion`, timeoutMs, 120);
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
    this.profileDir = makeTempDir('comb-memid-chrome-');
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
    await this.setViewport(1440, 900);
  }

  async setViewport(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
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
    if (res.exceptionDetails) throw new Error(`Eval error: ${res.exceptionDetails.text}`);
    return res.result?.value;
  }

  async goto(url) {
    await this.send('Page.navigate', { url });
    await waitUntil(() => this.eval(`document.readyState === 'complete' && typeof window.appUI === 'object'`), 'app ready');
  }

  async reload() {
    await this.send('Page.reload', { ignoreCache: false });
    await delay(200);
    await waitUntil(() => this.eval(`document.readyState === 'complete' && typeof window.appUI === 'object'`), 'app ready after reload');
  }

  async screenshot(name) {
    if (!SHOT_DIR) return;
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    const outPath = path.join(SHOT_DIR, name);
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(outPath, Buffer.from(res.data, 'base64'));
    log(`Saved screenshot: ${name} (${fs.statSync(outPath).size} bytes)`);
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

async function startMockServer() {
  const captures = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    let body = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      body = {};
    }
    const sys = (body.messages || []).find((m) => m.role === 'system')?.content || '';
    const usr = (body.messages || []).find((m) => m.role === 'user')?.content || '';
    const markers = sys.match(/\[AI_GIRLS_PERSONA:[^\]]+\]/g) || [];
    captures.push({
      model: String(body.model || ''),
      sys,
      usr,
      markers,
      isChat: sys.includes('[1. Roleplay Prompt'),
    });

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({
        model: body.model || 'mock',
        choices: [
          {
            message: {
              role: 'assistant',
              content: `收到来自 ${body.model} 的自然群聊回复！`,
            },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
      })
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}/v1`,
    captures,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function main() {
  assert.ok(fs.existsSync(EXE_PATH), `Missing EXE: ${EXE_PATH}`);
  const chromeBin = findHeadlessBrowser();
  assert.ok(chromeBin, 'No headless Chrome/Edge found');

  const dataDir = makeTempDir('comb-memid-data-');
  const wsDir = makeTempDir('comb-memid-ws-');
  fs.writeFileSync(path.join(wsDir, 'seed.txt'), 'SEED\n', 'utf8');

  const mock = await startMockServer();
  let hub = await startHub(dataDir);
  const browser = new HeadlessBrowser(chromeBin);

  const addAgent = async (a) => {
    const res = await apiJson(hub.baseUrl, '/api/agents', { method: 'POST', body: JSON.stringify(a) });
    assert.ok([200, 201].includes(res.status), `addAgent ${a.id} failed: ${res.status} ${res.rawText}`);
    return res.data.agent;
  };

  try {
    await browser.launch();

    // Seed 10 agents for #59, #61, #62
    await addAgent({
      id: 'qa-gpt-off',
      name: 'GPT一号',
      role: '架构师',
      personaMode: 'off',
      adapter: 'api',
      systemPrompt: 'WORK_PROMPT_GPT1',
      config: { apiFormat: 'openai', apiBaseUrl: mock.baseUrl, apiKey: 'sk-1', model: 'gpt-6-1', allowWorkspaceWrite: true },
    });
    await addAgent({
      id: 'qa-gpt-mismatch',
      name: 'GPT二号',
      role: '测试工程师',
      personaMode: 'manual',
      personaId: 'claude', // deliberate work-side mismatch!
      adapter: 'api',
      systemPrompt: 'WORK_PROMPT_GPT2',
      config: { apiFormat: 'openai', apiBaseUrl: mock.baseUrl, apiKey: 'sk-2', model: 'gpt-6-2' },
    });
    await addAgent({
      id: 'qa-gemini',
      name: 'Gemini星光',
      role: '开发工程师',
      personaMode: 'auto',
      adapter: 'api',
      systemPrompt: 'WORK_PROMPT_GEM',
      config: { apiFormat: 'openai', apiBaseUrl: mock.baseUrl, apiKey: 'sk-3', model: 'gemini-3-test' },
    });
    await addAgent({
      id: 'qa-deepseek',
      name: 'DeepSeek鲸鱼',
      role: '开发工程师',
      adapter: 'api',
      config: { apiFormat: 'openai', apiBaseUrl: mock.baseUrl, apiKey: 'sk-4', model: 'deepseek-v4-test' },
    });
    await addAgent({
      id: 'qa-glm',
      name: 'GLM5.4',
      role: '代码审计员',
      adapter: 'api',
      config: { apiFormat: 'openai', apiBaseUrl: mock.baseUrl, apiKey: 'sk-5', model: 'glm-5.4-test' },
    });
    await addAgent({
      id: 'qa-unknown',
      name: 'Mystery-99',
      role: '产品经理',
      adapter: 'api',
      config: { apiFormat: 'openai', apiBaseUrl: mock.baseUrl, apiKey: 'sk-6', model: 'mystery-99' },
    });
    for (let i = 6; i < 10; i++) {
      await addAgent({
        id: `qa-extra-${i}`,
        name: `伙伴${i}号超长昵称`,
        role: '开发工程师',
        adapter: 'api',
        config: { apiFormat: 'openai', apiBaseUrl: mock.baseUrl, apiKey: `sk-x-${i}`, model: `qwen-test-${i}` },
      });
    }

    const allTenIds = [
      'qa-gpt-off',
      'qa-gpt-mismatch',
      'qa-gemini',
      'qa-deepseek',
      'qa-glm',
      'qa-unknown',
      'qa-extra-6',
      'qa-extra-7',
      'qa-extra-8',
      'qa-extra-9',
    ];

    // Seed custom others/ memory files on qa-extra-9 so tree is taller & scrollable
    for (let k = 0; k < 8; k++) {
      await apiJson(hub.baseUrl, '/api/chat/memories/qa-extra-9', {
        method: 'PUT',
        body: JSON.stringify({ relPath: `others/topic_${k}.txt`, content: `QA9_TOPIC_${k}_CONTENT` }),
      });
    }
    await apiJson(hub.baseUrl, '/api/chat/memories/qa-extra-9', {
      method: 'PUT',
      body: JSON.stringify({ relPath: 'general.txt', content: 'QA9_GENERAL_CONTENT' }),
    });
    await apiJson(hub.baseUrl, '/api/chat/memories/qa-extra-8', {
      method: 'PUT',
      body: JSON.stringify({ relPath: 'general.txt', content: 'QA8_GENERAL_CONTENT' }),
    });
    await apiJson(hub.baseUrl, '/api/chat/memories/qa-gpt-off', {
      method: 'PUT',
      body: JSON.stringify({ relPath: 'general.txt', content: 'GPT1_PRIVATE_MEMORY_KEEP' }),
    });

    // =========================================================================
    // TEST 1 (#59): Memory drawer scroll preservation & async race guard
    // =========================================================================
    const roomRes = await apiJson(hub.baseUrl, '/api/chat/rooms', {
      method: 'POST',
      body: JSON.stringify({
        name: '身份与记忆测试群',
        topic: '今天吃什么好呢？',
        vibe: 'casual',
        memberIds: allTenIds,
        burstLimit: 4,
      }),
    });
    assert.ok([200, 201].includes(roomRes.status));
    const roomId = roomRes.data.room.id;

    await browser.goto(`${hub.baseUrl}/#/chat/${encodeURIComponent(roomId)}`);
    await waitUntil(() => browser.eval(`Boolean(document.getElementById('gcToggleMemBtn'))`), 'group chat loaded');
    await browser.eval(`document.getElementById('gcToggleMemBtn').click()`);
    await waitUntil(() => browser.eval(`Boolean(document.getElementById('gcMemoryDrawer'))`), 'memory drawer opened');

    // Scroll tabs all the way right and click the LAST member (qa-extra-9)
    const afterTabClick = await browser.eval(`(async () => {
      const tabs = document.querySelector('#gcMemoryDrawer .gc-mem-agent-tabs');
      tabs.scrollLeft = tabs.scrollWidth;
      const beforeLeft = tabs.scrollLeft;
      const btn = document.querySelector('[data-mem-agent-id="qa-extra-9"]');
      btn.click();
      await new Promise(r => setTimeout(r, 350));
      const tabsAfter = document.querySelector('#gcMemoryDrawer .gc-mem-agent-tabs');
      const btnAfter = document.querySelector('[data-mem-agent-id="qa-extra-9"]');
      const cRect = tabsAfter.getBoundingClientRect();
      const bRect = btnAfter.getBoundingClientRect();
      return {
        beforeLeft,
        afterLeft: tabsAfter.scrollLeft,
        active: btnAfter.classList.contains('active'),
        visible: bRect.left >= cRect.left - 2 && bRect.right <= cRect.right + 2,
        scrollWidth: tabsAfter.scrollWidth,
        clientWidth: tabsAfter.clientWidth,
      };
    })()`);
    assert.ok(afterTabClick.beforeLeft > 0, `Expected scrollable tabs bar, got beforeLeft=${afterTabClick.beforeLeft}`);
    assert.ok(afterTabClick.afterLeft > 0, `Tabs jumped back to 0! afterLeft=${afterTabClick.afterLeft}`);
    assert.ok(afterTabClick.active && afterTabClick.visible, `qa-extra-9 tab not active/visible: ${JSON.stringify(afterTabClick)}`);

    // Now scroll file tree DOWN and click a lower memory file (others/topic_7.txt)
    const afterFileClick = await browser.eval(`(async () => {
      const tabs = document.querySelector('#gcMemoryDrawer .gc-mem-agent-tabs');
      const tree = document.querySelector('#gcMemoryDrawer .gc-mem-tree');
      const beforeTabLeft = tabs.scrollLeft;
      tree.scrollTop = tree.scrollHeight;
      const beforeTreeTop = tree.scrollTop;
      const fileBtn = document.querySelector('[data-mem-target="others/topic_7.txt"]');
      fileBtn.click();
      await new Promise(r => setTimeout(r, 200));
      const tabsAfter = document.querySelector('#gcMemoryDrawer .gc-mem-agent-tabs');
      const treeAfter = document.querySelector('#gcMemoryDrawer .gc-mem-tree');
      const fileAfter = document.querySelector('[data-mem-target="others/topic_7.txt"]');
      const content = document.getElementById('gcMemoryTextarea')?.value || '';
      const tRect = treeAfter.getBoundingClientRect();
      const fRect = fileAfter.getBoundingClientRect();
      return {
        beforeTabLeft,
        afterTabLeft: tabsAfter.scrollLeft,
        beforeTreeTop,
        afterTreeTop: treeAfter.scrollTop,
        active: fileAfter.classList.contains('active'),
        visible: fRect.top >= tRect.top - 2 && fRect.bottom <= tRect.bottom + 2,
        content,
      };
    })()`);
    assert.equal(afterFileClick.afterTabLeft, afterFileClick.beforeTabLeft, `Tabs scrollLeft jumped after file click: ${afterFileClick.beforeTabLeft} -> ${afterFileClick.afterTabLeft}`);
    assert.ok(afterFileClick.afterTreeTop > 0, `Tree scrollTop jumped back to 0! before=${afterFileClick.beforeTreeTop} after=${afterFileClick.afterTreeTop}`);
    assert.ok(Math.abs(afterFileClick.afterTreeTop - afterFileClick.beforeTreeTop) <= 12, `Tree scrollTop drifted unexpectedly: ${afterFileClick.beforeTreeTop} -> ${afterFileClick.afterTreeTop}`);
    assert.ok(afterFileClick.active && afterFileClick.visible, `Lower file button not active/visible: ${JSON.stringify(afterFileClick)}`);
    assert.ok(afterFileClick.content.includes('QA9_TOPIC_7_CONTENT'), `Content mismatch: ${afterFileClick.content}`);
    await browser.screenshot('memory-drawer-scroll-fixed.png');

    // Test unsaved edit survives background WS refresh (chat:room_updated)
    await browser.eval(`(() => {
      const ta = document.getElementById('gcMemoryTextarea');
      ta.value = 'UNSAVED_DRAFT_KEEP_99';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await apiJson(hub.baseUrl, `/api/chat/rooms/${roomId}`, {
      method: 'PUT',
      body: JSON.stringify({ topic: '背景刷新话题变更' }),
    });
    await delay(300);
    const afterBgRefresh = await browser.eval(`({
      val: document.getElementById('gcMemoryTextarea')?.value || '',
      tabLeft: document.querySelector('#gcMemoryDrawer .gc-mem-agent-tabs')?.scrollLeft || 0,
      treeTop: document.querySelector('#gcMemoryDrawer .gc-mem-tree')?.scrollTop || 0,
    })`);
    assert.equal(afterBgRefresh.val, 'UNSAVED_DRAFT_KEEP_99', 'Unsaved draft wiped by background WS refresh!');
    assert.equal(afterBgRefresh.tabLeft, afterTabClick.afterLeft, 'Tab scroll jumped on background refresh!');
    assert.ok(afterBgRefresh.treeTop > 0, 'Tree scroll jumped on background refresh!');

    // Save the draft and verify it wrote to qa-extra-9's others/topic_7.txt
    await browser.eval(`document.getElementById('gcSaveMemBtn').click()`);
    await delay(250);
    const savedMem = (await apiJson(hub.baseUrl, '/api/chat/memories/qa-extra-9')).data.memory;
    const savedFile = savedMem.others.find((o) => o.relPath === 'others/topic_7.txt');
    assert.equal(savedFile?.content, 'UNSAVED_DRAFT_KEEP_99');

    // Rapid switch race test: qa-extra-9 -> qa-extra-8 -> qa-extra-9
    const raceResult = await browser.eval(`(async () => {
      document.querySelector('[data-mem-agent-id="qa-extra-8"]').click();
      document.querySelector('[data-mem-agent-id="qa-extra-9"]').click();
      await new Promise(r => setTimeout(r, 400));
      return {
        activeAgent: document.querySelector('.gc-mem-agent-tab.active')?.dataset.memAgentId || '',
        content: document.getElementById('gcMemoryTextarea')?.value || '',
      };
    })()`);
    assert.equal(raceResult.activeAgent, 'qa-extra-9');
    assert.ok(raceResult.content.includes('QA9_GENERAL_CONTENT'), `Stale race response overwrote qa-extra-9: ${raceResult.content}`);

    // Narrow viewport check
    await browser.setViewport(900, 760);
    await delay(200);
    const narrowCheck = await browser.eval(`Boolean(document.getElementById('gcMemoryDrawer'))`);
    assert.equal(narrowCheck, true);
    await browser.setViewport(1440, 900);
    log(`PASS [#59] Memory drawer scroll preserved (tabs: ${afterFileClick.beforeTabLeft} -> ${afterFileClick.afterTabLeft}, tree: ${afterFileClick.beforeTreeTop} -> ${afterFileClick.afterTreeTop}), race guarded, unsaved draft kept`);

    // =========================================================================
    // TEST 2 (#62): Universal AI Girl identity in Group Chat (UI + API + Exit)
    // =========================================================================
    // 2a) Home group chat picker must show AI girl identity, NOT work job roles
    await browser.goto(`${hub.baseUrl}/#/home`);
    await waitUntil(() => browser.eval(`typeof window.appUI.setCollabMode === 'function'`), 'home loaded');
    await browser.eval(`window.appUI.setCollabMode('roundtable')`);
    await waitUntil(() => browser.eval(`Boolean(document.getElementById('homeGroupChatPanel'))`), 'home group chat panel');
    const homePickTexts = await browser.eval(`(() => {
      const out = {};
      for (const el of document.querySelectorAll('#homeGroupChatPanel .home-gc-member-chip')) {
        out[el.dataset.gcMemberId] = el.innerText;
      }
      return out;
    })()`);
    assert.ok(homePickTexts['qa-gpt-off']?.includes('GPT 娘') && !homePickTexts['qa-gpt-off']?.includes('架构师'));
    assert.ok(homePickTexts['qa-gemini']?.includes('Gemini 娘') && !homePickTexts['qa-gemini']?.includes('开发工程师'));
    assert.ok(homePickTexts['qa-unknown']?.includes('群成员') && !homePickTexts['qa-unknown']?.includes('产品经理'));

    // 2b) Group chat room modal & message bubbles
    const chatRoom2Res = await apiJson(hub.baseUrl, '/api/chat/rooms', {
      method: 'POST',
      body: JSON.stringify({
        name: '全员AI娘测试群',
        topic: '聊聊各自的风格吧',
        vibe: 'roleplay',
        memberIds: ['qa-gpt-off', 'qa-gpt-mismatch', 'qa-gemini', 'qa-unknown'],
        burstLimit: 4,
      }),
    });
    const room2Id = chatRoom2Res.data.room.id;

    mock.captures.length = 0;
    await apiJson(hub.baseUrl, `/api/chat/rooms/${room2Id}/start`, {
      method: 'POST',
      body: JSON.stringify({ count: 4 }),
    });
    await waitUntil(async () => {
      const r = await apiJson(hub.baseUrl, `/api/chat/rooms/${room2Id}`);
      return !r.data?.room?.status?.running && (r.data?.room?.messages?.length || 0) >= 4;
    }, 'group chat spectator burst', 25000, 150);

    // Participant message
    await apiJson(hub.baseUrl, `/api/chat/rooms/${room2Id}/messages`, {
      method: 'POST',
      body: JSON.stringify({
        content: '大家各自自我介绍一下！',
        mentions: ['qa-gpt-off', 'qa-unknown'],
        autoContinue: true,
        replyCount: 2,
      }),
    });
    await waitUntil(async () => {
      const r = await apiJson(hub.baseUrl, `/api/chat/rooms/${room2Id}`);
      return !r.data?.room?.status?.running && (r.data?.room?.messages?.length || 0) >= 7;
    }, 'group chat participant reply', 20000, 150);

    const g1Caps = mock.captures.filter((c) => c.model === 'gpt-6-1' && c.isChat);
    const g2Caps = mock.captures.filter((c) => c.model === 'gpt-6-2' && c.isChat);
    const gemCaps = mock.captures.filter((c) => c.model === 'gemini-3-test' && c.isChat);
    const unkCaps = mock.captures.filter((c) => c.model === 'mystery-99' && c.isChat);
    assert.ok(g1Caps.length > 0 && g1Caps.every((c) => c.sys.includes('群聊身份：GPT 娘') && c.markers.length === 1 && c.markers[0] === '[AI_GIRLS_PERSONA:gpt:chat]' && !c.sys.includes('架构师') && !c.sys.includes('WORK_PROMPT_GPT1')));
    assert.ok(g2Caps.length > 0 && g2Caps.every((c) => c.sys.includes('群聊身份：GPT 娘') && c.markers.length === 1 && c.markers[0] === '[AI_GIRLS_PERSONA:gpt:chat]' && !c.sys.includes('测试工程师') && !c.sys.includes('claude:chat')));
    assert.ok(gemCaps.length > 0 && gemCaps.every((c) => c.sys.includes('群聊身份：Gemini 娘') && c.markers.length === 1 && c.markers[0] === '[AI_GIRLS_PERSONA:gemini:chat]' && !c.sys.includes('开发工程师')));
    assert.ok(unkCaps.length > 0 && unkCaps.every((c) => c.sys.includes('群聊身份：群成员') && c.markers.length === 0 && !c.sys.includes('产品经理')));

    await browser.goto(`${hub.baseUrl}/#/chat/${encodeURIComponent(room2Id)}`);
    await waitUntil(() => browser.eval(`document.querySelectorAll('.gc-msg-agent .gc-role-tag').length >= 4`), 'group chat bubbles');
    const tagCheck = await browser.eval(`Array.from(document.querySelectorAll('.gc-msg-agent')).map(el => ({
      sender: el.dataset.senderId,
      tag: el.querySelector('.gc-role-tag')?.innerText?.trim() || '',
    }))`);
    for (const row of tagCheck) {
      if (row.sender === 'qa-gpt-off' || row.sender === 'qa-gpt-mismatch') assert.equal(row.tag, 'GPT 娘');
      if (row.sender === 'qa-gemini') assert.equal(row.tag, 'Gemini 娘');
      if (row.sender === 'qa-unknown') assert.equal(row.tag, '群成员');
    }
    await browser.screenshot('group-chat-identity.png');

    // Verify work configs remained 100% untouched after group chat!
    const agentsAfterChat = (await apiJson(hub.baseUrl, '/api/agents')).data.agents;
    const g1After = agentsAfterChat.find((a) => a.id === 'qa-gpt-off');
    const g2After = agentsAfterChat.find((a) => a.id === 'qa-gpt-mismatch');
    assert.equal(g1After.role, '架构师');
    assert.equal(g1After.personaMode, 'off');
    assert.equal(g2After.role, '测试工程师');
    assert.equal(g2After.personaMode, 'manual');
    assert.equal(g2After.personaId, 'claude');
    log('PASS [#62] Universal group chat AI girl identity verified across Home, bubbles, spectator & participant API prompts; work configs untouched');

    // =========================================================================
    // TEST 3 (#61): Member card flat single-select AI girl identity dropdown
    // =========================================================================
    await browser.goto(`${hub.baseUrl}/#/team`);
    await waitUntil(() => browser.eval(`Boolean(document.querySelector('[data-agent-role-select="qa-gpt-off"]'))`), 'team page loaded');

    const dropdownAudit = await browser.eval(`(() => {
      const readOpts = (id) => {
        const sel = document.querySelector('[data-agent-role-select="' + id + '"]');
        return {
          hasOptgroup: sel.querySelectorAll('optgroup').length > 0,
          options: Array.from(sel.options).map(o => o.value),
          value: sel.value,
        };
      };
      return {
        gpt1: readOpts('qa-gpt-off'),
        gem: readOpts('qa-gemini'),
        ds: readOpts('qa-deepseek'),
        glm: readOpts('qa-glm'),
        unk: readOpts('qa-unknown'),
      };
    })()`);
    assert.equal(dropdownAudit.gpt1.hasOptgroup, false, 'NO <optgroup> allowed per #61');
    assert.deepEqual(dropdownAudit.gpt1.options, ['GPT 娘', '统筹师', '架构师', '开发工程师', '代码审计员', '测试工程师', '产品经理']);
    assert.equal(dropdownAudit.gem.options[0], 'Gemini 娘');
    assert.equal(dropdownAudit.ds.options[0], 'DeepSeek 娘');
    assert.equal(dropdownAudit.glm.options[0], 'GLM 娘');
    assert.equal(dropdownAudit.unk.options.some((v) => v.includes('娘')), false, 'Unknown member must NOT offer AI girl option');

    // Switch qa-gpt-off from '架构师' (personaMode: 'off') to 'GPT 娘'
    await browser.eval(`(() => {
      const sel = document.querySelector('[data-agent-role-select="qa-gpt-off"]');
      sel.value = 'GPT 娘';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await waitUntil(async () => {
      const a = (await apiJson(hub.baseUrl, '/api/agents')).data.agents.find((x) => x.id === 'qa-gpt-off');
      return a?.role === 'GPT 娘' && a?.personaMode === 'manual' && a?.personaId === 'gpt';
    }, 'qa-gpt-off switched to GPT 娘');
    await browser.screenshot('team-role-dropdown-identity.png');

    // Check edit modal reflects GPT 娘 + manual + gpt
    await browser.eval(`window.appUI.openAgentModal('qa-gpt-off')`);
    await waitUntil(() => browser.eval(`Boolean(document.getElementById('agentModalRoleSelect'))`), 'edit modal opened');
    const modalCheck = await browser.eval(`({
      role: document.getElementById('agentModalRoleSelect')?.value,
      mode: document.getElementById('agentPersonaMode')?.value,
      pid: document.getElementById('agentPersonaId')?.value,
    })`);
    assert.deepEqual(modalCheck, { role: 'GPT 娘', mode: 'manual', pid: 'gpt' });
    await browser.eval(`window.appUI.closeModal()`);

    // Verify workflow prompt applies :gpt:workflow] and keeps permissions/memory/other member intact
    mock.captures.length = 0;
    const wfRun = await apiJson(hub.baseUrl, '/api/runs', {
      method: 'POST',
      body: JSON.stringify({
        pipelineId: 'direct-relay',
        input: 'CHECK_WORKFLOW_IDENTITY',
        workspaceDir: wsDir,
        roleAssignments: { developer: 'qa-gpt-off' },
      }),
    });
    assert.equal((await waitForRunEnd(hub.baseUrl, wfRun.data.run.id)).status, 'completed');
    const wfCap = mock.captures.find((c) => c.model === 'gpt-6-1' && !c.isChat);
    assert.ok(wfCap?.markers.includes('[AI_GIRLS_PERSONA:gpt:workflow]'), 'Workflow prompt must apply :gpt:workflow]');
    assert.ok(!wfCap.sys.includes('架构师'), 'Old job role 架构师 must NOT appear in workflow prompt');

    // Verify restart persistence + unrelated member & memory untouched
    await hub.stop();
    hub = await startHub(dataDir);
    const afterRestart = (await apiJson(hub.baseUrl, '/api/agents')).data.agents;
    const g1R = afterRestart.find((a) => a.id === 'qa-gpt-off');
    const g2R = afterRestart.find((a) => a.id === 'qa-gpt-mismatch');
    assert.equal(g1R.role, 'GPT 娘');
    assert.equal(g1R.personaMode, 'manual');
    assert.equal(g1R.personaId, 'gpt');
    assert.equal(g1R.config.allowWorkspaceWrite, true, 'Permission must remain intact');
    assert.equal(g2R.role, '测试工程师', 'Other same-model member must remain untouched');
    const g1Mem = (await apiJson(hub.baseUrl, '/api/chat/memories/qa-gpt-off')).data.memory;
    assert.ok(g1Mem.generalFile.content.includes('GPT1_PRIVATE_MEMORY_KEEP'), 'Memory must remain intact');

    // Verify save failure rollback in UI
    await browser.goto(`${hub.baseUrl}/#/team`);
    await waitUntil(() => browser.eval(`Boolean(document.querySelector('[data-agent-role-select="qa-gpt-off"]'))`), 'team reloaded');
    const rollbackVal = await browser.eval(`(async () => {
      const origFetch = window.fetch;
      window.fetch = async (url, init) => {
        if (String(url).includes('/api/agents/qa-gpt-off') && init?.method === 'PUT') {
          return new Response(JSON.stringify({ error: '模拟保存失败' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
        }
        return origFetch(url, init);
      };
      const sel = document.querySelector('[data-agent-role-select="qa-gpt-off"]');
      sel.value = '测试工程师';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(r => setTimeout(r, 250));
      window.fetch = origFetch;
      return document.querySelector('[data-agent-role-select="qa-gpt-off"]')?.value;
    })()`);
    assert.equal(rollbackVal, 'GPT 娘', `Select must roll back to GPT 娘 on PUT failure, got: ${rollbackVal}`);

    assert.equal(browser.consoleErrors.length, 0, `Console errors: ${browser.consoleErrors.join('; ')}`);
    assert.equal(browser.pageErrors.length, 0, `Page errors: ${browser.pageErrors.join('; ')}`);
    log('PASS [#61] Flat single-select AI girl identity verified across card, edit modal, workflow prompt, restart, rollback');
    log('ALL #59 / #61 / #62 E2E SCENARIOS PASSED');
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
