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
        // Exercise autonomous willingness [SKIP] + writing to general.txt!
        skipInjectedOnce = true;
        reply = '[SKIP]\n<mem_tool>{"op":"write","path":"general.txt","mode":"append","content":"今天有点想潜水看大家聊天"}</mem_tool>';
      } else if (body.model === 'mock-gemini') {
        reply =
          '哈哈如果去海边我肯定带一把超大太阳伞和冰镇气泡水！Claude 你呢？\n' +
          '<mem_tool>{"op":"write","path":"general.txt","mode":"append","content":"很期待和姐妹们去海边看日落"}</mem_tool>\n' +
          '<mem_tool>{"op":"write","path":"characters/user.txt","mode":"append","content":"群主很温柔，建了个超舒服的闲聊群"}</mem_tool>\n' +
          '<mem_tool>{"op":"write","path":"characters/chat-claude.txt","mode":"append","content":"Claude 总是很细心会提醒大家防晒"}</mem_tool>\n' +
          '<mem_tool>{"op":"write","path":"others/sea_trip.txt","mode":"append","content":"海边必带太阳伞和气泡水"}</mem_tool>';
      } else if (body.model === 'mock-claude') {
        const sawDessertQuestion = usr.includes('最喜欢的甜品');
        const sawDessertFileContent = usr.includes('法式焦糖布丁与草莓蛋糕');
        if (sawDessertQuestion && !sawDessertFileContent) {
          // Step 1: autonomously call read on others/dessert.txt BEFORE speaking!
          reply = '<mem_tool>{"op":"read","path":"others/dessert.txt"}</mem_tool>';
        } else if (sawDessertQuestion && sawDessertFileContent) {
          // Step 2: reply using the recalled memory + update characters/user.txt!
          reply =
            '当然记得啦～我最喜欢法式焦糖布丁与草莓蛋糕！\n' +
            '<mem_tool>{"op":"write","path":"characters/user.txt","mode":"append","content":"群主还特意问了我最喜欢的甜品"}</mem_tool>';
        } else {
          reply = '我会带防晒霜、野餐垫和拍立得相机，帮大家把日落拍下来！';
        }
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

    // 2) Verify exact /memory/ tree on disk: general.txt, characters/, others/!
    const memRoot = path.join(dataDir, 'chat-memories');
    const agentDirs = fs.readdirSync(memRoot);
    assert.equal(agentDirs.length, 3, `Expected 3 separate per-AI memory folders, got ${JSON.stringify(agentDirs)}`);
    const gemMemSnap = (await apiJson(baseUrl, '/api/chat/memories/chat-gemini')).data.memory;
    assert.ok(gemMemSnap.folderPath.endsWith(`${path.sep}memory`), `Folder should end with /memory: ${gemMemSnap.folderPath}`);
    assert.ok(fs.existsSync(gemMemSnap.generalFile.filePath), 'memory/general.txt must exist on disk');
    assert.ok(fs.existsSync(path.join(gemMemSnap.charactersDirPath, 'user.txt')), 'memory/characters/user.txt must exist on disk');
    assert.equal(gemMemSnap.characters.length, 3, 'memory/characters/ must contain user.txt + 2 peer character files');
    assert.ok(gemMemSnap.others.some((o) => o.fileName === 'roleplay.txt'), 'memory/others/roleplay.txt starter file must exist');

    // Verify path-traversal defense on memory API
    const traversalRes = await apiJson(baseUrl, '/api/chat/memories/chat-gemini', {
      method: 'PUT',
      body: JSON.stringify({ relPath: '../escape.txt', content: 'bad' }),
    });
    assert.equal(traversalRes.status, 400, 'Path traversal outside /memory/ must be rejected 400');

    // Seed others/dessert.txt for Claude so we can test real multi-step autonomous READ tool recall!
    const seedDessert = await apiJson(baseUrl, '/api/chat/memories/chat-claude', {
      method: 'PUT',
      body: JSON.stringify({ relPath: 'others/dessert.txt', content: '# 甜品偏好\n- 最喜欢的甜品：法式焦糖布丁与草莓蛋糕\n' }),
    });
    assert.equal(seedDessert.status, 200);

    // 3) Click "让她们先聊起来 (+3 条)" -> autonomous chat with [SKIP] + <mem_tool> write (incl. creating others/sea_trip.txt!)
    await browser.eval(`document.getElementById('gcQuickStartBtn').click()`);
    await waitUntil(
      () => browser.eval(`document.querySelectorAll('#gcMessagesList .gc-msg-agent').length >= 3 && Boolean(document.getElementById('gcStartChatBtn'))`),
      '3 autonomous AI replies completed cleanly',
      20000
    );

    // Verify 3-layer Context Management prompt structure was sent to models!
    assert.ok(apiCalls.length >= 3, 'Models must be called');
    assert.ok(apiCalls[0].sys.includes('[1. Roleplay Prompt'), 'Layer 1 Roleplay Prompt must be injected');
    assert.ok(apiCalls[0].sys.includes('[2. Stage Prompt'), 'Layer 2 Stage Prompt must be injected');
    assert.ok(apiCalls[0].sys.includes('/memory/'), 'Live /memory/ index must be injected in Stage Prompt');
    assert.ok(apiCalls[0].usr.includes('[3. Message History'), 'Layer 3 Message History must be injected');

    const streamInfo = await browser.eval(`(() => {
      const bubbles = Array.from(document.querySelectorAll('#gcMessagesList .gc-msg-agent')).map((el) => ({
        sender: el.dataset.senderId,
        text: el.querySelector('.gc-bubble')?.innerText?.trim() || '',
      }));
      return {
        bubbles,
        hasRawToolTag: bubbles.some((b) => b.text.includes('<mem_tool>') || b.text.includes('<memory>')),
        hasRawSkip: bubbles.some((b) => b.text.includes('[SKIP]') || !b.text),
        memChipCount: document.querySelectorAll('#gcMessagesList .gc-mem-chip').length,
      };
    })()`);
    assert.equal(streamInfo.bubbles.length, 3, `Expected 3 visible AI bubbles, got ${streamInfo.bubbles.length}`);
    assert.equal(streamInfo.hasRawToolTag, false, 'Hidden <mem_tool> JSON must be stripped from visible bubbles');
    assert.equal(streamInfo.hasRawSkip, false, '[SKIP] must NOT produce empty or raw [SKIP] bubbles');
    assert.ok(streamInfo.memChipCount >= 1, 'Memory op chips should appear under bubbles');

    // Verify Gemini's /memory/ files on disk: general.txt + characters/user.txt + characters/Claude + NEW others/sea_trip.txt!
    const gemMemAfter = (await apiJson(baseUrl, '/api/chat/memories/chat-gemini')).data.memory;
    assert.ok(gemMemAfter.generalFile.content.includes('海边看日落'), `general.txt should persist self memory: ${gemMemAfter.generalFile.content}`);
    assert.ok(gemMemAfter.characters.find((c) => c.isUser).content.includes('群主很温柔'), 'characters/user.txt should persist user memory');
    assert.ok(gemMemAfter.characters.find((c) => c.targetId === 'chat-claude').content.includes('提醒大家防晒'), 'characters/Claude file should persist peer memory');
    const seaTripFile = gemMemAfter.others.find((o) => o.fileName === 'sea_trip.txt');
    assert.ok(seaTripFile && seaTripFile.content.includes('太阳伞和气泡水'), `AI must autonomously create others/sea_trip.txt: ${JSON.stringify(gemMemAfter.others)}`);

    // 4) User joins as member & @mentions Claude asking about dessert ->
    //    Claude autonomously executes READ(others/dessert.txt) -> gets file content in Message History -> replies with exact recalled dessert + WRITE(characters/user.txt)!
    await browser.eval(`(() => {
      window.groupChatUI.insertMention('Claude娘');
      const inp = document.getElementById('gcComposerInput');
      inp.value += '你还记得你最喜欢的甜品是什么吗？';
      window.groupChatUI.onComposerInput(inp.value);
      window.groupChatUI.setBurstCount(2);
      document.getElementById('gcSendBtn').click();
    })()`);
    await waitUntil(
      () => browser.eval(`document.querySelectorAll('#gcMessagesList .gc-msg-user').length === 1 && document.querySelectorAll('#gcMessagesList .gc-msg-agent').length >= 5 && Boolean(document.getElementById('gcStartChatBtn'))`),
      'User message posted & Claude autonomously read others/dessert.txt and replied',
      20000
    );

    const afterUserReply = await browser.eval(`(() => {
      const items = Array.from(document.querySelectorAll('#gcMessagesList .gc-msg')).map((el) => ({
        isUser: el.classList.contains('gc-msg-user'),
        sender: el.dataset.senderId || 'user',
        text: el.querySelector('.gc-bubble')?.innerText?.trim() || '',
        chips: Array.from(el.querySelectorAll('.gc-mem-chip')).map((c) => c.innerText.trim()),
      }));
      const uIdx = items.findIndex((x) => x.isUser);
      return { uIdx, firstResponderAfterUser: items[uIdx + 1] || null };
    })()`);
    assert.equal(afterUserReply.firstResponderAfterUser?.sender, 'chat-claude', 'Mentioned @Claude娘 must respond first!');
    assert.ok(afterUserReply.firstResponderAfterUser?.text.includes('法式焦糖布丁与草莓蛋糕'), `Claude must recall dessert from others/dessert.txt: ${JSON.stringify(afterUserReply)}`);
    assert.ok(afterUserReply.firstResponderAfterUser?.chips.some((c) => c.includes('读取') && c.includes('dessert.txt')), `Read chip missing: ${JSON.stringify(afterUserReply.firstResponderAfterUser?.chips)}`);

    const claudeMemAfter = (await apiJson(baseUrl, '/api/chat/memories/chat-claude')).data.memory;
    assert.ok(claudeMemAfter.characters.find((c) => c.isUser).content.includes('甜品喜好') || claudeMemAfter.characters.find((c) => c.isUser).content.includes('最喜欢的甜品'));

    // 5) Open Memory Drawer -> verify general.txt / characters/ / others/ tree, create others/hobby.txt via UI, save & verify after reload!
    await browser.eval(`window.groupChatUI.openAgentMemory('chat-gemini', 'others/sea_trip.txt')`);
    await waitUntil(() => browser.eval(`Boolean(document.getElementById('gcMemoryTextarea')) && document.getElementById('gcMemoryTextarea').value.includes('太阳伞和气泡水')`), 'Memory drawer loaded others/sea_trip.txt');
    await browser.screenshot(path.join(shotsDir, '01-group-chat-live-and-memory.png'));

    // Create new topic file others/hobby.txt from Memory Drawer UI
    await browser.eval(`document.getElementById('gcAddOtherMemBtn').click()`);
    await waitUntil(() => browser.eval(`Boolean(document.getElementById('gcNewOtherName'))`), 'New other file input shown');
    await browser.eval(`(() => {
      document.getElementById('gcNewOtherName').value = 'hobby.txt';
      document.getElementById('gcCreateOtherConfirmBtn').click();
    })()`);
    await waitUntil(() => browser.eval(`Boolean(document.querySelector('[data-mem-target="others/hobby.txt"]'))`), 'others/hobby.txt created in UI');

    await browser.eval(`(() => {
      const ta = document.getElementById('gcMemoryTextarea');
      ta.value += '- 喜欢收集星空贴纸\\n';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('gcSaveMemBtn').click();
    })()`);
    await new Promise((r) => setTimeout(r, 250));

    await browser.reload();
    await waitUntil(() => browser.eval(`document.querySelectorAll('#gcMessagesList .gc-msg').length >= 6`), 'Messages persisted after reload');
    const gemMemReloaded = (await apiJson(baseUrl, '/api/chat/memories/chat-gemini')).data.memory;
    const hobbyFile = gemMemReloaded.others.find((o) => o.fileName === 'hobby.txt');
    assert.ok(hobbyFile && hobbyFile.content.includes('星空贴纸'), 'Manually created & edited others/hobby.txt must persist after reload');

    // 6) Workbench Home "AI 群聊" mode replaces old roundtable (member picker, NO round controls, launches live room)
    await browser.eval(`window.location.hash = '#/'`);
    await waitUntil(() => browser.eval(`Boolean(document.querySelector('.mode-pills-row'))`), 'Home workbench loaded');
    const modeTexts = await browser.eval(`Array.from(document.querySelectorAll('.mode-pill-btn')).map(b => b.innerText.trim())`);
    assert.ok(modeTexts.includes('AI 群聊'), `Expected AI 群聊 pill, got: ${JSON.stringify(modeTexts)}`);
    assert.ok(!modeTexts.some((t) => t.includes('圆桌')), `Old roundtable pill should be gone: ${JSON.stringify(modeTexts)}`);

    await browser.eval(`Array.from(document.querySelectorAll('.mode-pill-btn')).find(b => b.innerText.includes('AI 群聊')).click()`);
    await waitUntil(() => browser.eval(`Boolean(document.getElementById('homeGroupChatPanel'))`), 'Home AI Group Chat member picker shown');

    const homeCheck = await browser.eval(`(() => ({
      memberChips: document.querySelectorAll('.home-gc-member-chip').length,
      hasRoundChip: Boolean(document.querySelector('.round-control-chip')),
      hasRoundText: document.getElementById('mainContent')?.innerText?.includes('讨论 ') && document.getElementById('mainContent')?.innerText?.includes('轮'),
      hasFixedRoleSlots: Boolean(document.getElementById('mainContent')?.innerText?.includes('主发言') || document.getElementById('mainContent')?.innerText?.includes('统筹汇总')),
      startLabel: document.getElementById('startTaskBtn')?.innerText?.trim() || '',
    }))()`);
    assert.ok(homeCheck.memberChips >= 2, `Expected >=2 member chips: ${JSON.stringify(homeCheck)}`);
    assert.equal(homeCheck.hasRoundChip, false, 'AI 群聊 must NOT show round control chip');
    assert.equal(homeCheck.hasRoundText, false, 'AI 群聊 must NOT show round counter text');
    assert.equal(homeCheck.hasFixedRoleSlots, false, 'AI 群聊 must NOT show 主发言/统筹汇总 fixed role slots');
    assert.ok(homeCheck.startLabel.includes('开启 AI 群聊'), `Unexpected start button: ${homeCheck.startLabel}`);

    await browser.eval(`(() => {
      const ta = document.getElementById('homePrompt');
      ta.value = '工作台一键开聊：今晚吃什么？';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('startTaskBtn').click();
    })()`);
    await waitUntil(() => browser.eval(`window.location.hash.startsWith('#/chat/') && Boolean(document.getElementById('gcMessagesList'))`), 'Launched directly into AI Group Chat room');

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
