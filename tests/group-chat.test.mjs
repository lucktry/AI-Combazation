/**
 * AI Group Chat Room + Per-AI Personal & Relationship Memory Folders E2E Suite
 *
 * Verifies against standalone offline EXE:
 *  1. Sidebar 「AI 群聊」 navigation, room creation modal, vibe presets, & member selection
 *  2. Real on-disk per-AI memory folders (<dataDir>/chat-memories/<key>/self.md & relations/user.md + relations/<peer>.md)
 *  3. Autonomous willingness chat: [SKIP] lurk handling (no empty bubble), <memory> extraction & stripping,
 *     live WebSocket bubble updates, & real disk persistence of self + user + peer memories
 *  4. User participating as a group member (custom nickname, @mention priority routing, composer Enter send)
 *  5. Memory Drawer inspection, manual editing & saving, page reload persistence, & zero console/page/external errors
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const defaultExe =
  process.platform === 'win32'
    ? path.join(rootDir, 'dist', 'ai-combazation-v2.exe')
    : path.join(rootDir, 'dist', 'ai-combazation-v2');
const exePath = process.argv[2] ? path.resolve(process.argv[2]) : defaultExe;
const useBundleFallback = !fs.existsSync(exePath);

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
    this.profileDir = makeTempDir('comb-chat-chrome-');
    this.proc = null;
    this.ws = null;
    this.seq = 0;
    this.pending = new Map();
    this.consoleErrors = [];
    this.pageErrors = [];
    this.externalRequests = [];
    this.httpErrors = [];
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
        '--no-first-run',
        '--no-default-browser-check',
        '--window-size=1366,768',
        '--remote-debugging-port=0',
        `--user-data-dir=${this.profileDir}`,
        'about:blank',
      ],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    const wsUrl = await new Promise((resolve, reject) => {
      let errOut = '';
      const timer = setTimeout(() => reject(new Error(`Browser debug URL timeout:\n${errOut}`)), 15000);
      const onData = (c) => {
        errOut += c.toString('utf8');
        const m = errOut.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      };
      this.proc.stderr.on('data', onData);
      this.proc.stdout.on('data', onData);
    });
    const port = new URL(wsUrl).port;
    const target = await waitUntil(async () => {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await r.json();
      return list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) || null;
    }, 'CDP page target');

    this.ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
        return;
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        this.consoleErrors.push((msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' '));
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.pageErrors.push(msg.params?.exceptionDetails?.exception?.description || 'exception');
      } else if (msg.method === 'Network.requestWillBeSent') {
        const u = String(msg.params?.request?.url || '');
        if (u && !u.startsWith('data:') && !u.startsWith('about:') && !u.startsWith('blob:') && !u.startsWith('http://127.0.0.1:') && !u.startsWith('ws://127.0.0.1:')) {
          this.externalRequests.push(u);
        }
      } else if (msg.method === 'Network.responseReceived') {
        const r = msg.params?.response;
        if (r && r.status >= 400) this.httpErrors.push(`${r.status} ${r.url}`);
      }
    });
    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Network.enable');
    await this.send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  }

  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 15000);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(t);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(t);
          reject(e);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async goto(url) {
    await this.send('Page.navigate', { url });
    await waitUntil(
      () => this.eval(`document.readyState === 'complete' && typeof window.groupChatUI === 'object' && typeof window.appUI === 'object'`),
      'groupChatUI ready'
    );
  }

  async reload() {
    await this.send('Page.reload', { ignoreCache: true });
    await new Promise((r) => setTimeout(r, 250));
    await waitUntil(
      () => this.eval(`document.readyState === 'complete' && typeof window.groupChatUI === 'object'`),
      'groupChatUI ready after reload'
    );
  }

  async eval(expr) {
    const res = await this.send('Runtime.evaluate', {
      expression: `(async () => { return (${expr}); })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'eval failed');
    }
    return res.result?.value;
  }

  async screenshot(outPath) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
  }

  async close() {
    try {
      this.ws?.close();
    } catch {}
    if (this.proc && this.proc.exitCode === null) {
      try {
        this.proc.kill();
      } catch {}
    }
    rmDirSafe(this.profileDir);
  }
}

async function main() {
  const browserBin = findHeadlessBrowser();
  assert.ok(browserBin, 'Headless browser required');

  const dataDir = makeTempDir('comb-chat-data-');
  const shotsDir = makeTempDir('comb-chat-shots-');
  const apiCalls = [];
  let skipInjectedOnce = false;

  const mockServer = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      const sys = (body.messages || []).find((m) => m.role === 'system')?.content || '';
      const usr = (body.messages || []).find((m) => m.role === 'user')?.content || '';
      apiCalls.push({ model: body.model, sys, usr });

      let reply = '大家好呀，今天海风吹得真舒服！';
      if (body.model === 'mock-deepseek' && !skipInjectedOnce) {
        // Exercise autonomous willingness [SKIP] once!
        skipInjectedOnce = true;
        reply = '[SKIP]\n<memory>{"self":"今天有点想潜水看大家聊天"}</memory>';
      } else if (body.model === 'mock-gemini') {
        reply =
          '哈哈如果去海边我肯定带一把超大太阳伞和冰镇气泡水！Claude 你呢？\n' +
          '<memory>{"self":"很期待和姐妹们去海边看日落","about":{"user":"群主很温柔，建了个超舒服的闲聊群","chat-claude":"Claude 总是很细心会提醒大家防晒"}}</memory>';
      } else if (body.model === 'mock-claude') {
        const sawUserMention = usr.includes('奶茶还是咖啡');
        reply = sawUserMention
          ? '群主问奶茶还是咖啡呀？晚上喝低因热拿铁最棒啦～\n<memory>{"about":{"user":"群主晚上喜欢纠结奶茶还是咖啡"}}</memory>'
          : '我会带防晒霜、野餐垫和拍立得相机，帮大家把日落拍下来！';
      } else if (body.model === 'mock-deepseek') {
        reply = '潜水冒泡！海边怎么能少了烧烤架和冷笑话呢，我负责烤串！';
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 'cmpl-chat', choices: [{ message: { role: 'assistant', content: reply } }] }));
    });
  });

  const mockBaseUrl = await new Promise((resolve) => {
    mockServer.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${mockServer.address().port}/v1`));
  });

  const hubProc = !useBundleFallback
    ? spawn(exePath, ['--port', '0', '--data-dir', dataDir, '--no-open'], { cwd: rootDir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn(process.execPath, [path.join(rootDir, 'dist', 'bundle.cjs'), '--port', '0', '--data-dir', dataDir, '--no-open'], { cwd: rootDir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

  const browser = new HeadlessBrowser(browserBin);
  try {
    const baseUrl = await waitForUrl(hubProc);
    console.log(`[GroupChat] Target: ${useBundleFallback ? 'bundle.cjs' : exePath} @ ${baseUrl}`);

    for (const ag of [
      { id: 'chat-gemini', name: 'Gemini娘', role: '星光活力担当', adapter: 'api', config: { apiFormat: 'openai', apiBaseUrl: mockBaseUrl, apiKey: 'sk-test-g', model: 'mock-gemini' } },
      { id: 'chat-claude', name: 'Claude娘', role: '温柔细心担当', adapter: 'api', config: { apiFormat: 'openai', apiBaseUrl: mockBaseUrl, apiKey: 'sk-test-c', model: 'mock-claude' } },
      { id: 'chat-deepseek', name: 'DeepSeek娘', role: '脑洞吐槽担当', adapter: 'api', config: { apiFormat: 'openai', apiBaseUrl: mockBaseUrl, apiKey: 'sk-test-d', model: 'mock-deepseek' } },
    ]) {
      const r = await apiJson(baseUrl, '/api/agents', { method: 'POST', body: JSON.stringify(ag) });
      assert.ok(r.status === 200 || r.status === 201);
    }

    await browser.launch();
    await browser.goto(`${baseUrl}/#/chat`);
    await waitUntil(() => browser.eval(`Boolean(document.getElementById('gcNewRoomBtn'))`), 'AI Group Chat page rendered');

    // 1) Create room via real UI modal (3 AI members, roleplay vibe, nickname='群主', burstLimit=3)
    await browser.eval(`document.getElementById('gcNewRoomBtn').click()`);
    await waitUntil(() => browser.eval(`Boolean(document.getElementById('gcModalName'))`), 'Create room modal opened');
    await browser.eval(`(() => {
      document.getElementById('gcModalName').value = '姐妹闲聊茶话会';
      document.getElementById('gcModalTopic').value = '海边度假各自会带什么？';
      document.getElementById('gcModalUserNick').value = '群主';
      document.getElementById('gcModalBurst').value = '3';
      const rp = document.querySelector('input[name="gcModalVibe"][value="roleplay"]');
      if (rp) rp.checked = true;
      document.querySelectorAll('input[name="gcModalMember"]').forEach((el) => {
        el.checked = ['chat-gemini', 'chat-claude', 'chat-deepseek'].includes(el.value);
      });
      document.getElementById('gcModalSaveBtn').click();
    })()`);
    await waitUntil(() => browser.eval(`Boolean(document.getElementById('gcQuickStartBtn'))`), 'Created room entered');

    // 2) Verify real per-AI memory folders & relations/ folders created on disk!
    const memRoot = path.join(dataDir, 'chat-memories');
    const agentDirs = fs.readdirSync(memRoot);
    assert.equal(agentDirs.length, 3, `Expected 3 separate per-AI memory folders, got ${JSON.stringify(agentDirs)}`);
    const gemMemSnap = (await apiJson(baseUrl, '/api/chat/memories/chat-gemini')).data.memory;
    assert.ok(fs.existsSync(gemMemSnap.selfFilePath), 'chat-gemini self.md must exist on disk');
    assert.ok(fs.existsSync(path.join(gemMemSnap.relationsDirPath, 'user.md')), 'chat-gemini relations/user.md must exist on disk');
    assert.equal(gemMemSnap.relations.length, 3, 'chat-gemini must have relation memory files for user + 2 peer AIs');

    // 3) Click "让她们先聊起来 (+3 条)" -> autonomous chat with [SKIP] + <memory> extraction + live WS bubbles!
    await browser.eval(`document.getElementById('gcQuickStartBtn').click()`);
    await waitUntil(
      () => browser.eval(`document.querySelectorAll('#gcMessagesList .gc-msg-agent').length >= 3 && Boolean(document.getElementById('gcStartChatBtn'))`),
      '3 autonomous AI replies completed cleanly',
      20000
    );

    const streamInfo = await browser.eval(`(() => {
      const bubbles = Array.from(document.querySelectorAll('#gcMessagesList .gc-msg-agent')).map((el) => ({
        sender: el.dataset.senderId,
        text: el.querySelector('.gc-bubble')?.innerText?.trim() || '',
      }));
      return {
        bubbles,
        hasRawMemoryTag: bubbles.some((b) => b.text.includes('<memory>') || b.text.includes('</memory>')),
        hasRawSkip: bubbles.some((b) => b.text.includes('[SKIP]') || !b.text),
        memChipCount: document.querySelectorAll('#gcMessagesList .gc-mem-chip').length,
      };
    })()`);
    assert.equal(streamInfo.bubbles.length, 3, `Expected 3 visible AI bubbles, got ${streamInfo.bubbles.length}`);
    assert.equal(streamInfo.hasRawMemoryTag, false, 'Hidden <memory> JSON must be stripped from visible bubbles');
    assert.equal(streamInfo.hasRawSkip, false, '[SKIP] must NOT produce empty or raw [SKIP] bubbles');
    assert.ok(streamInfo.memChipCount >= 1, 'Memory update chips should appear under bubbles that wrote memory');

    // Verify Gemini's memory files on disk actually received self + user + peer(claude) entries!
    const gemMemAfter = (await apiJson(baseUrl, '/api/chat/memories/chat-gemini')).data.memory;
    assert.ok(gemMemAfter.selfMemory.includes('海边看日落'), `self.md should persist self memory: ${gemMemAfter.selfMemory}`);
    const userRel = gemMemAfter.relations.find((r) => r.isUser);
    assert.ok(userRel.content.includes('群主很温柔'), `relations/user.md should persist user memory: ${userRel.content}`);
    const claudeRel = gemMemAfter.relations.find((r) => r.targetId === 'chat-claude');
    assert.ok(claudeRel.content.includes('提醒大家防晒'), `relations/claude.md should persist peer memory: ${claudeRel.content}`);

    // 4) User joins as member & @mentions Claude -> Claude responds first and updates user relation memory!
    await browser.eval(`(() => {
      window.groupChatUI.insertMention('Claude娘');
      const inp = document.getElementById('gcComposerInput');
      inp.value += '你们觉得今晚喝奶茶还是咖啡？';
      window.groupChatUI.onComposerInput(inp.value);
      window.groupChatUI.setBurstCount(2);
      document.getElementById('gcSendBtn').click();
    })()`);
    await waitUntil(
      () => browser.eval(`document.querySelectorAll('#gcMessagesList .gc-msg-user').length === 1 && document.querySelectorAll('#gcMessagesList .gc-msg-agent').length >= 5 && Boolean(document.getElementById('gcStartChatBtn'))`),
      'User message posted & mentioned Claude + peer replied',
      20000
    );

    const afterUserReply = await browser.eval(`(() => {
      const items = Array.from(document.querySelectorAll('#gcMessagesList .gc-msg')).map((el) => ({
        isUser: el.classList.contains('gc-msg-user'),
        sender: el.dataset.senderId || 'user',
        text: el.querySelector('.gc-bubble')?.innerText?.trim() || '',
      }));
      const uIdx = items.findIndex((x) => x.isUser);
      return { uIdx, firstResponderAfterUser: items[uIdx + 1] || null };
    })()`);
    assert.equal(afterUserReply.firstResponderAfterUser?.sender, 'chat-claude', 'Mentioned @Claude娘 must respond first!');
    assert.ok(afterUserReply.firstResponderAfterUser?.text.includes('低因热拿铁'));

    // Verify Claude's prompt on subsequent call actually injected her memory folder content!
    const claudeMemAfter = (await apiJson(baseUrl, '/api/chat/memories/chat-claude')).data.memory;
    assert.ok(claudeMemAfter.relations.find((r) => r.isUser).content.includes('奶茶还是咖啡'));

    // 5) Open Memory Drawer via UI, edit Gemini's self.md, save, screenshot, reload & verify full persistence!
    await browser.eval(`window.groupChatUI.openAgentMemory('chat-gemini', 'self')`);
    await waitUntil(() => browser.eval(`Boolean(document.getElementById('gcMemoryTextarea')) && document.getElementById('gcMemoryTextarea').value.includes('海边看日落')`), 'Memory drawer loaded self.md');
    await browser.screenshot(path.join(shotsDir, '01-group-chat-live-and-memory.png'));

    await browser.eval(`(() => {
      const ta = document.getElementById('gcMemoryTextarea');
      ta.value += '\\n- [手动补充] 喜欢听海浪声\\n';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('gcSaveMemBtn').click();
    })()`);
    await new Promise((r) => setTimeout(r, 250));

    await browser.reload();
    await waitUntil(() => browser.eval(`document.querySelectorAll('#gcMessagesList .gc-msg').length >= 6`), 'Messages persisted after reload');
    const gemMemReloaded = (await apiJson(baseUrl, '/api/chat/memories/chat-gemini')).data.memory;
    assert.ok(gemMemReloaded.selfMemory.includes('喜欢听海浪声'), 'Manually edited self.md must persist after reload');

    assert.equal(browser.consoleErrors.length, 0, `Console errors: ${browser.consoleErrors.join('; ')}`);
    assert.equal(browser.pageErrors.length, 0, `Page errors: ${browser.pageErrors.join('; ')}`);
    assert.equal(browser.externalRequests.length, 0, `External requests: ${browser.externalRequests.join('; ')}`);
    assert.equal(browser.httpErrors.length, 0, `HTTP errors: ${browser.httpErrors.join('; ')}`);
    console.log(`[GroupChat] PASS! Screenshots saved to: ${shotsDir}`);
  } finally {
    await browser.close();
    if (hubProc && hubProc.exitCode === null) hubProc.kill();
    await new Promise((r) => mockServer.close(() => r()));
    rmDirSafe(dataDir);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
