import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const EXE_PATH = process.argv[2] || path.resolve('dist/ai-combazation-v2.exe');

const EXPECTED_KEYS = [
  'gpt',
  'gemini',
  'deepseek',
  'claude',
  'grok',
  'kimi',
  'glm',
  'qwen',
  'seed',
  'minimax',
  'llama',
];

const VENDOR_SAMPLES = [
  { key: 'gpt', name: 'GPT Helper', model: 'gpt-5' },
  { key: 'gemini', name: 'Gemini Scout', model: 'gemini-2.5-pro' },
  { key: 'deepseek', name: 'DeepSeek Fish', model: 'deepseek-chat' },
  { key: 'claude', name: 'Claude Editor', model: 'claude-sonnet-4' },
  { key: 'grok', name: 'Grok Partner', model: 'grok-3' },
  { key: 'kimi', name: 'Kimi Archivist', model: 'kimi-k2' },
  { key: 'glm', name: 'GLM Recorder', model: 'glm-5.4' },
  { key: 'qwen', name: 'Qwen Manager', model: 'qwen-max' },
  { key: 'seed', name: 'Doubao Creator', model: 'seed-1.6' },
  { key: 'minimax', name: 'MiniMax Host', model: 'minimax-m1' },
  { key: 'llama', name: 'Llama Forge', model: 'llama-3.3' },
];

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rmDirSafe(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Ignore Windows lock delay
  }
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
  return { status: res.status, data };
}

async function waitUntil(fn, label, timeoutMs = 20000, intervalMs = 150) {
  const end = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < end) {
    try {
      const ok = await fn();
      if (ok) return ok;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting for: ${label}${lastErr ? ` (${lastErr.message})` : ''}`);
}

async function waitForRunEnd(baseUrl, runId, timeoutMs = 30000) {
  return waitUntil(async () => {
    const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(runId)}`);
    const st = r.data?.run?.status;
    if (['completed', 'review_failed', 'failed', 'aborted'].includes(st)) return r.data.run;
    return null;
  }, `run ${runId} end`, timeoutMs, 150);
}

async function startMockOpenAiServer() {
  const captures = []; // sanitized metadata ONLY (no raw prompt dumps in test logs!)

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');
    let body = {};
    try {
      body = JSON.parse(raw);
    } catch {
      body = {};
    }
    const msgs = Array.isArray(body.messages) ? body.messages : [];
    const sys = String(msgs.find((m) => m.role === 'system')?.content || '');
    const usr = msgs
      .filter((m) => m.role === 'user')
      .map((m) => String(m.content || ''))
      .join('\n');

    const markers = sys.match(/\[AI_GIRLS_PERSONA:[^\]]+\]/g) || [];
    captures.push({
      model: String(body.model || ''),
      markers,
      markerCount: markers.length,
      isChat: sys.includes('=== [1. Roleplay Prompt:'),
      hasBoundary: sys.includes('专业任务边界：'),
      hasPriority: sys.includes('优先级声明：'),
      hasAttribution: sys.includes('HABAI182 / AI Girls Atlas'),
      hasCustomRule: sys.includes('USER_CUSTOM_RULE_ALPHA'),
      hasSecretMemGpt1: sys.includes('ONLY_GPT1_SECRET_MEM'),
      hasSecretMemGpt2: sys.includes('ONLY_GPT2_SECRET_MEM'),
      hasRoleCoord: sys.includes('协调者'),
      hasRoleObserver: sys.includes('观察者'),
      hasRoleWhale: sys.includes('鲸鱼研究员'),
      userTag: usr.includes('SAME_Q_TEST') ? 'SAME_Q_TEST' : usr.includes('AUDIT_TEST') ? 'AUDIT_TEST' : 'OTHER',
    });

    res.setHeader('Content-Type', 'application/json');
    let replyText = '收到，这是模拟回复。';
    if (sys.includes('=== [1. Roleplay Prompt:')) {
      if (sys.includes('id: p-gpt-1') && !sys.includes('ONLY_GPT1_SECRET_MEM')) {
        replyText = '我来先整理一下要点。<mem_tool>{"op":"write","path":"general.txt","mode":"append","content":"ONLY_GPT1_SECRET_MEM"}</mem_tool>';
      } else if (sys.includes('id: p-gpt-2')) {
        replyText = '收到，我是另一位 GPT 成员。';
      } else {
        replyText = '挺有意思的，我们继续聊。';
      }
    } else if (usr.includes('AUDIT_TEST') || body.model === 'audit-mock') {
      replyText = '[VERDICT: APPROVE]\n已核对证据，输出格式正常。';
    } else {
      replyText = '已完成模拟分析与回复。';
    }

    res.end(
      JSON.stringify({
        model: body.model || 'mock-model',
        choices: [{ message: { role: 'assistant', content: replyText } }],
        usage: { prompt_tokens: 10, completion_tokens: 8, total_tokens: 18 },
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

async function startHub(dataDir) {
  const child = spawn(EXE_PATH, ['--data-dir', dataDir, '--port', '0', '--no-open'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let baseUrl = '';
  let stdout = '';
  let stderr = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Hub start timeout\n${stdout}\n${stderr}`)), 15000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      const m = stdout.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) {
        clearTimeout(timer);
        baseUrl = m[0];
        resolve();
      }
    });
    child.stderr.on('data', (c) => (stderr += c.toString('utf8')));
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Hub exited early (${code})\n${stdout}\n${stderr}`));
    });
  });
  return {
    baseUrl,
    stop: async () => {
      if (child.exitCode === null) {
        child.kill('SIGTERM');
        await new Promise((r) => child.once('exit', r));
      }
    },
  };
}

function findBrowser() {
  const candidates = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ];
  return candidates.find((p) => fs.existsSync(p)) || '';
}

async function runHeadlessUiCheck(baseUrl) {
  const browserBin = findBrowser();
  if (!browserBin) {
    console.log('SKIP UI: no Chrome/Edge binary found');
    return;
  }
  const userDataDir = makeTempDir('comb-persona-cdp-');
  const proc = spawn(
    browserBin,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      `--user-data-dir=${userDataDir}`,
      '--remote-debugging-port=0',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
  );

  let wsUrl = '';
  let stderr = '';
  try {
    await waitUntil(async () => {
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        const port = new URL(m[1]).port;
        const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
        const page = targets.find((t) => t.type === 'page');
        if (page?.webSocketDebuggerUrl) {
          wsUrl = page.webSocketDebuggerUrl;
          return true;
        }
      }
      return false;
    }, 'CDP wsUrl', 10000, 100).catch(() => {});

    proc.stderr.on('data', (c) => (stderr += c.toString('utf8')));
    if (!wsUrl) {
      await waitUntil(async () => {
        const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          const port = new URL(m[1]).port;
          const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
          const page = targets.find((t) => t.type === 'page');
          if (page?.webSocketDebuggerUrl) {
            wsUrl = page.webSocketDebuggerUrl;
            return true;
          }
        }
        return false;
      }, 'CDP wsUrl retry', 10000, 100);
    }

    const ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true });
      ws.addEventListener('error', rej, { once: true });
    });

    let seq = 1;
    const pending = new Map();
    const consoleErrors = [];
    const pageErrors = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        pageErrors.push(msg.params?.exceptionDetails?.text || 'exception');
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        consoleErrors.push((msg.params.args || []).map((a) => a.value || a.description || '').join(' '));
      }
    });

    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = seq++;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    const evalJs = async (expression) => {
      const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (res.exceptionDetails) throw new Error(res.exceptionDetails.text);
      return res.result?.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `${baseUrl}/#/team` });

    await waitUntil(() => evalJs(`Boolean(window.appUI && window.aiAvatars && document.querySelector('.agent-card'))`), 'Team page ready');

    // #53/#54 anti-regression: verify NO default cartoon SVG avatars, exact member names load real artwork pack images with matching SHA-256, & error fallback is neutral placeholder!
    await waitUntil(
      () => evalJs(`Array.from(document.querySelectorAll('.agent-card .ai-avatar-img')).every(img => img.complete)`),
      'Team page avatar images finished loading',
      15000,
      150
    );
    const avatarAudit = await evalJs(`(() => {
      const cards = Array.from(document.querySelectorAll('.agent-card')).map(card => {
        const name = card.querySelector('.agent-card-head .truncate')?.innerText?.trim() || '';
        const wrap = card.querySelector('.ai-avatar-wrap');
        const img = card.querySelector('.ai-avatar-img');
        const ph = card.querySelector('.ai-avatar-placeholder');
        return {
          name,
          persona: wrap?.dataset.persona || '',
          source: wrap?.dataset.avatarSource || '',
          packKey: wrap?.dataset.packKey || '',
          src: img?.getAttribute('src') || '',
          complete: Boolean(img?.complete),
          naturalW: img?.naturalWidth || 0,
          hasPlaceholder: Boolean(ph),
        };
      });
      const anySvgDataUri = Array.from(document.querySelectorAll('img')).some(i => (i.getAttribute('src') || '').startsWith('data:image/svg+xml'));
      return { cards, anySvgDataUri };
    })()`);
    assert.equal(avatarAudit.anySvgDataUri, false, 'NO img on Team page may use data:image/svg+xml cartoon avatar!');
    for (const [exactName, expectedKey] of [
      ['Gemini 4 Neon', 'gemini'],
      ['DeepSeek-V4.1-Flash', 'deepseek'],
      ['GPT 6.3 Astra', 'gpt'],
      ['GLM 5.4', 'glm'],
      ['GLM5.4', 'glm'],
    ]) {
      const found = avatarAudit.cards.find((c) => c.name === exactName);
      assert.ok(found, `Missing team card for "${exactName}"`);
      assert.equal(found.persona, expectedKey, `${exactName} persona mismatch`);
      assert.equal(found.source, 'pack', `${exactName} must render artwork pack image`);
      assert.equal(found.packKey, expectedKey, `${exactName} packKey mismatch`);
      assert.ok(found.complete && found.naturalW > 0, `${exactName} image failed to load`);
      assert.ok(found.src.startsWith(`/assets/ai-girls/${expectedKey}`), `Unexpected src for ${exactName}: ${found.src}`);
    }
    const unkCard = avatarAudit.cards.find((c) => c.name === 'Mystery-Model-99');
    assert.ok(unkCard && unkCard.source === 'placeholder' && unkCard.hasPlaceholder && unkCard.src === '', `Unknown member must show neutral placeholder: ${JSON.stringify(unkCard)}`);

    // Verify SHA-256 of loaded artwork bytes against manifest
    const packMeta = (await apiJson(baseUrl, '/api/avatar-pack')).data;
    assert.equal(packMeta.enabled, true, 'Artwork pack must be enabled for local delivery');
    for (const k of ['gpt', 'gemini', 'deepseek', 'glm']) {
      const item = packMeta.items.find((x) => x.key === k);
      const buf = Buffer.from(await (await fetch(`${baseUrl}${item.url}`)).arrayBuffer());
      const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
      assert.equal(actualSha, item.sha256, `SHA-256 mismatch for /assets/ai-girls/${k}`);
    }

    // Save Team page screenshot outside repo
    const shotPath = process.env.PERSONA_SHOT_PATH || path.join(os.tmpdir(), 'comb-team-avatars-verified.png');
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));
    console.log(`PASS AVATARS: Verified real pack images, SHA-256 & 0 SVG on Team page (shot=${shotPath})`);

    // Verify image load failure switches to neutral text placeholder (NOT cartoon SVG!)
    const errTest = await evalJs(`(() => {
      const img = document.querySelector('.agent-card .ai-avatar-wrap[data-pack-key="glm"] img');
      if (!img) return { ok: false, reason: 'no_glm_img' };
      const wrap = img.closest('.ai-avatar-wrap');
      img.dispatchEvent(new Event('error'));
      const hasPh = Boolean(wrap.querySelector('.ai-avatar-placeholder-error'));
      const hasImg = Boolean(wrap.querySelector('img'));
      return {
        ok: hasPh && !hasImg && wrap.dataset.avatarError === '1' && wrap.dataset.avatarSource === 'error',
        source: wrap.dataset.avatarSource,
        title: wrap.title,
      };
    })()`);
    assert.equal(errTest.ok, true, `Image error must degrade to neutral text placeholder: ${JSON.stringify(errTest)}`);
    assert.ok(errTest.title.includes('头像加载失败'), `Error tooltip must inform user: ${errTest.title}`);
    await send('Page.reload', { ignoreCache: true });
    await waitUntil(() => evalJs(`Boolean(window.appUI && window.aiAvatars && document.querySelector('.agent-card'))`), 'Team page restored');
    console.log('PASS ERROR FALLBACK: Broken image degrades to neutral text placeholder with warning tooltip');

    // Open Notices modal -> verify HABAI182 / AI Girls Atlas & CC BY 4.0
    await evalJs(`window.aiAvatars.openNoticesModal()`);
    await waitUntil(() => evalJs(`Boolean(document.getElementById('aiNoticesModal'))`), 'Notices modal opened');
    const noticeLayout = await evalJs(`(() => {
      const modal = document.getElementById('aiNoticesModal');
      const scrollBody = modal.querySelector('.ai-notices-scroll-body');
      const items = Array.from(modal.querySelectorAll('.ai-notice-item'));
      const badThumbs = [];
      for (const item of items) {
        const thumb = item.querySelector('.ai-notice-thumb-wrap');
        const body = item.querySelector('.ai-notice-body');
        if (!thumb || !body) {
          badThumbs.push('missing-node');
          continue;
        }
        const tr = thumb.getBoundingClientRect();
        const br = body.getBoundingClientRect();
        const ov = getComputedStyle(thumb).overflow;
        if (tr.width > 76 || tr.height > 76 || ov !== 'hidden' || tr.right > br.left + 2) {
          badThumbs.push({ w: tr.width, h: tr.height, ov, trRight: tr.right, brLeft: br.left });
        }
      }
      return {
        text: modal.innerText,
        thumbCount: modal.querySelectorAll('.ai-notice-thumb-wrap').length,
        badThumbs,
        horizOverflow: scrollBody ? scrollBody.scrollWidth > scrollBody.clientWidth + 2 : true,
      };
    })()`);
    assert.ok(noticeLayout.text.includes('HABAI182 / AI Girls Atlas'), 'Notices modal missing attribution');
    assert.ok(noticeLayout.text.includes('CC BY 4.0'), 'Notices modal missing CC BY 4.0');
    assert.equal(noticeLayout.thumbCount, 11, `Expected 11 notice thumbs, got ${noticeLayout.thumbCount}`);
    assert.deepEqual(noticeLayout.badThumbs, [], `Notice thumbnails layout broken: ${JSON.stringify(noticeLayout.badThumbs)}`);
    assert.equal(noticeLayout.horizOverflow, false, 'Notices modal scroll body must not overflow horizontally');
    await evalJs(`window.aiAvatars.closeNoticesModal()`);

    // Open Member Edit modal for legacy custom agent -> switch auto -> manual (kimi) -> verify systemPrompt untouched -> save -> reload -> verify persisted!
    await evalJs(`window.appUI.openAgentModal('p-legacy')`);
    await waitUntil(() => evalJs(`Boolean(document.getElementById('agentPersonaMode'))`), 'Persona selector shown');
    const summaryBefore = await evalJs(`document.getElementById('agentPersonaSummary').innerText`);
    assert.ok(summaryBefore.includes('HABAI182 / AI Girls Atlas'));

    await evalJs(`(() => {
      const sel = document.getElementById('agentPersonaMode');
      sel.value = 'manual';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await waitUntil(() => evalJs(`Boolean(document.getElementById('agentPersonaId'))`), 'Manual persona dropdown shown');
    await evalJs(`(() => {
      const sel = document.getElementById('agentPersonaId');
      sel.value = 'kimi';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    const sysAfterSwitch = await evalJs(`document.querySelector('#modalRoot textarea')?.value || ''`);
    assert.ok(sysAfterSwitch.includes('USER_CUSTOM_RULE_ALPHA'), 'Switching persona MUST NOT overwrite user systemPrompt');
    await evalJs(`window.appUI.saveAgentModal()`);
    await waitUntil(() => evalJs(`document.getElementById('modalRoot')?.classList?.contains('hidden')`), 'Agent modal saved & closed');

    await send('Page.reload', { ignoreCache: true });
    await waitUntil(() => evalJs(`Boolean(window.appUI && document.querySelector('.agent-card'))`), 'Team page reloaded');
    await evalJs(`window.appUI.openAgentModal('p-legacy')`);
    await waitUntil(() => evalJs(`Boolean(document.getElementById('agentPersonaMode'))`), 'Persona selector reloaded');
    const persisted = await evalJs(`({
      mode: document.getElementById('agentPersonaMode')?.value,
      id: document.getElementById('agentPersonaId')?.value,
    })`);
    assert.equal(persisted.mode, 'manual');
    assert.equal(persisted.id, 'kimi');
    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);
    ws.close();
    console.log('PASS UI: Member editor persona auto/manual switch, non-overwrite, reload persistence & Notices CC BY 4.0');
  } finally {
    if (proc.exitCode === null) proc.kill();
    rmDirSafe(userDataDir);
  }
}

async function main() {
  assert.ok(fs.existsSync(EXE_PATH), `Missing EXE at ${EXE_PATH}`);
  const dataDir = makeTempDir('comb-persona-data-');
  const wsDir = makeTempDir('comb-persona-ws-');
  fs.writeFileSync(path.join(wsDir, 'result.txt'), 'ok\n', 'utf8');
  const mock = await startMockOpenAiServer();
  let hub = await startHub(dataDir);

  try {
    // 1) Manifest check: 11 aligned characters, attribution, CC BY 4.0
    const manifestRes = await apiJson(hub.baseUrl, '/api/personas');
    assert.equal(manifestRes.status, 200);
    const pm = manifestRes.data;
    assert.equal(pm.enabled, true);
    assert.equal(pm.count, 11);
    assert.equal(pm.attribution, 'HABAI182 / AI Girls Atlas');
    assert.equal(pm.license, 'CC BY 4.0');
    const gotKeys = pm.items.map((x) => x.key);
    for (const k of EXPECTED_KEYS) {
      const it = pm.items.find((x) => x.key === k);
      assert.ok(it, `Missing persona key ${k}`);
      for (const f of ['role', 'motivation', 'tension', 'speech', 'workflow', 'clarification', 'correction', 'care']) {
        assert.ok(typeof it.original?.[f] === 'string' && it.original[f].length > 0, `${k}.original.${f} empty`);
      }
      assert.ok(Array.isArray(it.dialogues) && it.dialogues.length > 0, `${k}.dialogues empty`);
    }
    console.log(`PASS 1: All ${gotKeys.length} aligned personas present with 8 original fields, dialogues, & CC BY 4.0`);

    // 2) Create 11 vendor members + unknown member + legacy member + 2 same-persona GPT members
    const addAgent = async (agent) => {
      const r = await apiJson(hub.baseUrl, '/api/agents', { method: 'POST', body: JSON.stringify(agent) });
      assert.ok([200, 201].includes(r.status), `addAgent ${agent.id} failed: ${r.status}`);
      return r.data.agent;
    };

    for (const s of VENDOR_SAMPLES) {
      await addAgent({
        id: `v-${s.key}`,
        name: s.name,
        role: '开发工程师',
        adapter: 'api',
        systemPrompt: '',
        config: { apiFormat: 'openai', apiBaseUrl: mock.baseUrl, apiKey: 'sk-mock', model: s.model },
      });
    }

    await addAgent({
      id: 'p-gpt-1',
      name: 'GPT 一号',
      role: '架构师',
      adapter: 'api',
      systemPrompt: 'USER_CUSTOM_RULE_ALPHA',
      config: { apiFormat: 'openai', apiBaseUrl: mock.baseUrl, apiKey: 'sk-mock', model: 'gpt-6-test-1' },
    });
    await addAgent({
      id: 'p-gpt-2',
      name: 'GPT 二号',
      role: '开发工程师',
      adapter: 'api',
      systemPrompt: '',
      config: { apiFormat: 'openai', apiBaseUrl: mock.baseUrl, apiKey: 'sk-mock', model: 'gpt-6-test-2' },
    });
    await addAgent({
      id: 'p-gemini',
      name: 'Gemini 观察员',
      role: '产品经理',
      adapter: 'api',
      systemPrompt: '',
      config: { apiFormat: 'openai', apiBaseUrl: mock.baseUrl, apiKey: 'sk-mock', model: 'gemini-test' },
    });
    await addAgent({
      id: 'p-deepseek',
      name: 'DeepSeek 研究员',
      role: '开发工程师',
      adapter: 'api',
      systemPrompt: 'USER_CUSTOM_RULE_ALPHA',
      config: { apiFormat: 'openai', apiBaseUrl: mock.baseUrl, apiKey: 'sk-mock', model: 'deepseek-test' },
    });
    await addAgent({
      id: 'p-glm-54-nospace',
      name: 'GLM5.4',
      role: '代码审计员',
      adapter: 'api',
      systemPrompt: '',
      config: { apiFormat: 'openai', apiBaseUrl: mock.baseUrl, apiKey: 'sk-mock', model: 'glm-5.4' },
    });
    await addAgent({
      id: 'p-glm-54-space',
      name: 'GLM 5.4',
      role: '开发工程师',
      adapter: 'api',
      systemPrompt: '',
      config: { apiFormat: 'openai', apiBaseUrl: mock.baseUrl, apiKey: 'sk-mock', model: 'glm-5.4' },
    });
    await addAgent({
      id: 'p-exact-neon',
      name: 'Gemini 4 Neon',
      role: '统筹师',
      adapter: 'api',
      systemPrompt: '',
      config: { apiFormat: 'gemini', apiBaseUrl: mock.baseUrl, apiKey: 'sk-mock', model: 'gemini-4' },
    });
    await addAgent({
      id: 'p-exact-ds',
      name: 'DeepSeek-V4.1-Flash',
      role: '开发工程师',
      adapter: 'api',
      systemPrompt: '',
      config: { apiFormat: 'openai', apiBaseUrl: mock.baseUrl, apiKey: 'sk-mock', model: 'deepseek-flash' },
    });
    await addAgent({
      id: 'p-exact-gpt',
      name: 'GPT 6.3 Astra',
      role: '代码审计员',
      adapter: 'api',
      systemPrompt: '',
      config: { apiFormat: 'openai', apiBaseUrl: mock.baseUrl, apiKey: 'sk-mock', model: 'gpt-6.3-astra' },
    });
    await addAgent({
      id: 'p-unknown',
      name: 'Mystery-Model-99',
      role: '自定义成员',
      adapter: 'api',
      systemPrompt: 'USER_CUSTOM_RULE_ALPHA',
      config: { apiFormat: 'openai', apiBaseUrl: mock.baseUrl, apiKey: 'sk-mock', model: 'mystery-99' },
    });
    await addAgent({
      id: 'p-legacy',
      name: 'Legacy Custom',
      role: '自定义架构师',
      adapter: 'api',
      systemPrompt: 'USER_CUSTOM_RULE_ALPHA',
      config: { apiFormat: 'openai', apiBaseUrl: mock.baseUrl, apiKey: 'sk-mock', model: 'legacy-1' },
    });

    // 3) Same-question workflow comparison: GPT vs Gemini vs DeepSeek + Unknown (not forced!)
    for (const s of VENDOR_SAMPLES) {
      const rr = await apiJson(hub.baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'direct-relay',
          input: `VENDOR_MAP_${s.key}`,
          workspaceDir: wsDir,
          targetAgentOverride: `v-${s.key}`,
        }),
      });
      assert.ok([200, 201].includes(rr.status));
      assert.equal((await waitForRunEnd(hub.baseUrl, rr.data.run.id)).status, 'completed');
      const cap = [...mock.captures].reverse().find((c) => c.model === s.model && !c.isChat);
      assert.equal(cap?.markerCount, 1, `Expected 1 persona marker for ${s.key}`);
      assert.equal(cap?.markers[0].includes(`:${s.key}:workflow]`), true, `Expected :${s.key}:workflow] for ${s.name}, got ${cap?.markers[0]}`);
    }
    console.log('PASS 1b: All 11 vendor members auto-mapped to their exact persona key');

    for (const targetId of ['p-gpt-1', 'p-gemini', 'p-deepseek', 'p-unknown']) {
      const rr = await apiJson(hub.baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'direct-relay',
          input: 'SAME_Q_TEST 明天就要交了，我还没开始，怎么办？',
          workspaceDir: wsDir,
          targetAgentOverride: targetId,
        }),
      });
      assert.ok([200, 201].includes(rr.status));
      const done = await waitForRunEnd(hub.baseUrl, rr.data.run.id);
      assert.equal(done.status, 'completed', `${targetId} run failed: ${done.error || ''}`);
    }

    const capGpt = mock.captures.find((c) => c.model === 'gpt-6-test-1' && !c.isChat);
    const capGem = mock.captures.find((c) => c.model === 'gemini-test' && !c.isChat);
    const capDs = mock.captures.find((c) => c.model === 'deepseek-test' && !c.isChat);
    const capUnk = mock.captures.find((c) => c.model === 'mystery-99' && !c.isChat);

    assert.equal(capGpt?.markerCount, 1);
    assert.equal(capGpt?.markers[0].includes(':gpt:workflow]'), true);
    assert.equal(capGpt?.hasRoleCoord && capGpt?.hasBoundary && capGpt?.hasPriority && capGpt?.hasCustomRule, true);

    assert.equal(capGem?.markerCount, 1);
    assert.equal(capGem?.markers[0].includes(':gemini:workflow]'), true);
    assert.equal(capGem?.hasRoleObserver && capGem?.hasBoundary, true);

    assert.equal(capDs?.markerCount, 1);
    assert.equal(capDs?.markers[0].includes(':deepseek:workflow]'), true);
    assert.equal(capDs?.hasRoleWhale && capDs?.hasBoundary && capDs?.hasCustomRule, true);

    assert.equal(capUnk?.markerCount, 0, 'Unknown member MUST NOT be force-matched a persona');
    assert.equal(capUnk?.hasCustomRule, true);
    console.log('PASS 2: Workflow same-question comparison GPT/Gemini/DeepSeek distinct, single marker, boundaries present, unknown unforced');

    // 4) Structured verdict output unaffected in dev-audit-loop with persona active
    await addAgent({
      id: 'p-auditor-glm',
      name: 'GLM 审计官',
      role: '代码审计员',
      adapter: 'api',
      systemPrompt: '',
      config: { apiFormat: 'openai', apiBaseUrl: mock.baseUrl, apiKey: 'sk-mock', model: 'audit-mock' },
    });
    const loopRes = await apiJson(hub.baseUrl, '/api/runs', {
      method: 'POST',
      body: JSON.stringify({
        pipelineId: 'dev-audit-loop',
        input: 'AUDIT_TEST',
        workspaceDir: wsDir,
        maxRounds: 1,
        roleAssignments: { developer: 'p-deepseek', auditor: 'p-auditor-glm' },
      }),
    });
    const loopDone = await waitForRunEnd(hub.baseUrl, loopRes.data.run.id);
    assert.equal(loopDone.status, 'completed', `Structured verdict loop failed: ${loopDone.error || ''}`);
    const capAud = mock.captures.find((c) => c.model === 'audit-mock');
    assert.equal(capAud?.markers[0]?.includes(':glm:workflow]'), true);
    assert.equal(capAud?.hasBoundary, true);
    console.log('PASS 3: Structured [VERDICT: APPROVE] workflow unaffected by active persona');

    // 5) Persona OFF removes persona block while keeping user custom prompt + restart persistence
    const offRes = await apiJson(hub.baseUrl, '/api/agents/p-deepseek', {
      method: 'PUT',
      body: JSON.stringify({ personaMode: 'off' }),
    });
    assert.equal(offRes.status, 200);
    assert.equal(offRes.data.agent.personaMode, 'off');
    assert.equal(offRes.data.agent.systemPrompt, 'USER_CUSTOM_RULE_ALPHA');

    // Restart EXE to prove persistence
    await hub.stop();
    hub = await startHub(dataDir);
    const agAfterRestart = (await apiJson(hub.baseUrl, '/api/agents')).data.agents.find((a) => a.id === 'p-deepseek');
    assert.equal(agAfterRestart?.personaMode, 'off', 'personaMode=off must persist across restart');

    mock.captures.length = 0;
    const offRun = await apiJson(hub.baseUrl, '/api/runs', {
      method: 'POST',
      body: JSON.stringify({
        pipelineId: 'direct-relay',
        input: 'SAME_Q_TEST 关闭人设验证',
        workspaceDir: wsDir,
        targetAgentOverride: 'p-deepseek',
      }),
    });
    assert.equal((await waitForRunEnd(hub.baseUrl, offRun.data.run.id)).status, 'completed');
    const capOff = mock.captures.find((c) => c.model === 'deepseek-test');
    assert.equal(capOff?.markerCount, 0, 'OFF mode must emit zero persona markers');
    assert.equal(capOff?.hasCustomRule, true, 'OFF mode must preserve user systemPrompt');
    console.log('PASS 4: personaMode=off persisted across restart and removed persona block cleanly');

    // 6) Group chat: spectator & participant modes + same-persona memory isolation (p-gpt-1 vs p-gpt-2)
    await apiJson(hub.baseUrl, '/api/agents/p-deepseek', { method: 'PUT', body: JSON.stringify({ personaMode: 'auto' }) });
    const roomRes = await apiJson(hub.baseUrl, '/api/chat/rooms', {
      method: 'POST',
      body: JSON.stringify({
        name: '人设隔离测试群',
        topic: '明天就要交了，我还没开始，怎么办？',
        vibe: 'roleplay',
        memberIds: ['p-gpt-1', 'p-gpt-2', 'p-gemini', 'p-deepseek'],
        burstLimit: 4,
      }),
    });
    assert.ok([200, 201].includes(roomRes.status));
    const roomId = roomRes.data.room.id;

    mock.captures.length = 0;
    await apiJson(hub.baseUrl, `/api/chat/rooms/${roomId}/start`, { method: 'POST', body: JSON.stringify({ count: 6 }) });
    await waitUntil(async () => {
      const r = await apiJson(hub.baseUrl, `/api/chat/rooms/${roomId}`);
      return !r.data?.room?.status?.running && (r.data?.room?.messages?.length || 0) >= 4;
    }, 'group chat spectator burst completed', 25000, 200);

    // Participant message targeting gpt-2
    await apiJson(hub.baseUrl, `/api/chat/rooms/${roomId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content: 'GPT 二号，你看看你的记忆里有没有一号的秘密？', mentions: ['p-gpt-2'], autoContinue: true, replyCount: 2 }),
    });
    await waitUntil(async () => {
      const r = await apiJson(hub.baseUrl, `/api/chat/rooms/${roomId}`);
      return !r.data?.room?.status?.running && (r.data?.room?.messages?.length || 0) >= 7;
    }, 'group chat participant reply completed', 20000, 200);

    const chatGpt1 = mock.captures.filter((c) => c.model === 'gpt-6-test-1' && c.isChat);
    const chatGpt2 = mock.captures.filter((c) => c.model === 'gpt-6-test-2' && c.isChat);
    const chatGem = mock.captures.filter((c) => c.model === 'gemini-test' && c.isChat);
    const chatDs = mock.captures.filter((c) => c.model === 'deepseek-test' && c.isChat);

    assert.ok(chatGpt1.length > 0 && chatGpt1.every((c) => c.markerCount === 1 && c.markers[0].includes(':gpt:chat]')));
    assert.ok(chatGpt2.length > 0 && chatGpt2.every((c) => c.markerCount === 1 && c.markers[0].includes(':gpt:chat]')));
    assert.ok(chatGem.length > 0 && chatGem.every((c) => c.markerCount === 1 && c.markers[0].includes(':gemini:chat]')));
    assert.ok(chatDs.length > 0 && chatDs.every((c) => c.markerCount === 1 && c.markers[0].includes(':deepseek:chat]')));
    assert.ok(chatGpt2.every((c) => !c.hasSecretMemGpt1), 'Same-persona p-gpt-2 MUST NOT receive p-gpt-1 private memory');

    const m1 = (await apiJson(hub.baseUrl, '/api/chat/memories/p-gpt-1')).data.memory;
    const m2 = (await apiJson(hub.baseUrl, '/api/chat/memories/p-gpt-2')).data.memory;
    assert.ok(m1.generalFile.content.includes('ONLY_GPT1_SECRET_MEM'), 'p-gpt-1 memory should contain its own note');
    assert.ok(!m2.generalFile.content.includes('ONLY_GPT1_SECRET_MEM'), 'p-gpt-2 memory MUST stay isolated');
    console.log('PASS 5: Group chat spectator/participant loaded distinct personas with strict per-agent memory isolation');

    // 7) Headless UI test (notices CC BY 4.0 + edit modal manual switch + non-overwrite + reload persistence)
    await runHeadlessUiCheck(hub.baseUrl);
  } finally {
    await hub.stop();
    await mock.close();
    rmDirSafe(dataDir);
    rmDirSafe(wsDir);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
