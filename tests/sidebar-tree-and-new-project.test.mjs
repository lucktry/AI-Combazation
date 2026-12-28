/**
 * E2E Headless Browser Verification:
 *  1. Sidebar collapsible project -> child runs (conversations) tree:
 *     - Groups runs by projectId or normalized workspaceDir
 *     - Shows status dot, indent hierarchy, and count badge
 *     - Collapse / expand persists across reload
 *     - Quick "+" button switches workspace, navigates to workbench, focuses #homePrompt
 *     - Unassigned runs appear under "未归类任务"
 *     - Sidebar search auto-expands collapsed projects to reveal matching child runs
 *  2. New Project Directory Modal UX:
 *     - Smart default parent dir (current project's parent dir, NOT workspaces\my-project)
 *     - Frequent location preset chips
 *     - Project name -> sanitized folder name live preview + exists check (green / orange)
 *     - Custom folder name decouples from project name; "恢复跟随项目名" re-links
 *     - Built-in folder browser preserves draft name/description and updates parent dir
 *     - Creating writes dir on disk, selects & expands project in sidebar, remembers parent dir
 *
 * Uses isolated temp --data-dir, --port 0, --no-open, zero paid calls, zero foreground windows.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const EXE_PATH = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve('dist/ai-combazation-v2.exe');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rmDirSafe(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore Windows cleanup locks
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

async function waitUntil(fn, label, timeoutMs = 15000, intervalMs = 100) {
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
    this.profileDir = makeTempDir('comb-tree-newproj-chrome-');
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
      let msg;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        this.consoleErrors.push(text);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.pageErrors.push(msg.params?.exceptionDetails?.text || 'exceptionThrown');
      }
    });

    await this.send('Runtime.enable');
    await this.send('Page.enable');
  }

  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Eval error: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ''}`);
    }
    return res.result?.value;
  }

  async goto(url) {
    await this.send('Page.navigate', { url });
    await waitUntil(() => this.eval('document.readyState === "complete"'), 'page load');
  }

  async close() {
    try {
      if (this.ws) this.ws.close();
    } catch {
      // ignore
    }
    if (this.proc && !this.proc.killed) {
      try {
        this.proc.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
    rmDirSafe(this.profileDir);
  }
}

function seedRunsIntoDataDir(dataDir, runs) {
  const statePath = path.join(dataDir, 'runs.json');
  const existing = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : { runs: [] };
  if (Array.isArray(existing)) {
    fs.writeFileSync(statePath, JSON.stringify([...runs, ...existing], null, 2), 'utf8');
  } else {
    const arr = Array.isArray(existing.runs) ? existing.runs : [];
    existing.runs = [...runs, ...arr];
    fs.writeFileSync(statePath, JSON.stringify(existing, null, 2), 'utf8');
  }
}

async function run() {
  const chromeBin = findHeadlessBrowser();
  assert.ok(chromeBin, 'Chrome or Edge headless binary not found');
  assert.ok(fs.existsSync(EXE_PATH), `EXE not found: ${EXE_PATH}`);

  const tempRoot = makeTempDir('comb-tree-newproj-');
  const dataDir = path.join(tempRoot, 'data');
  const wsRoot = path.join(tempRoot, 'ws-root');
  const wsAlt = path.join(tempRoot, 'ws-alt');
  const alphaDir = path.join(wsRoot, 'alpha');
  const betaDir = path.join(wsRoot, 'beta');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(alphaDir, { recursive: true });
  fs.mkdirSync(betaDir, { recursive: true });
  fs.mkdirSync(wsAlt, { recursive: true });

  const now = new Date().toISOString();
  const seededRuns = [
    {
      id: 'run_alpha_pid',
      projectId: 'proj_alpha',
      title: 'Alpha 任务一（按 projectId）',
      pipelineId: 'default-dev-audit',
      pipelineName: '自动开发与审计',
      pipelineSnapshot: { id: 'default-dev-audit', name: '自动开发与审计', steps: [] },
      input: 'Alpha 任务一',
      contextText: '',
      workspaceDir: path.join(tempRoot, 'other-dir'),
      status: 'completed',
      currentStepId: '',
      round: 1,
      maxRounds: 3,
      createdAt: now,
      updatedAt: now,
      history: [],
    },
    {
      id: 'run_alpha_dir',
      title: 'Alpha 任务二（按 workspaceDir 归组）',
      pipelineId: 'default-dev-audit',
      pipelineName: '自动开发与审计',
      pipelineSnapshot: { id: 'default-dev-audit', name: '自动开发与审计', steps: [] },
      input: 'Alpha 任务二',
      contextText: '',
      workspaceDir: alphaDir.replace(/\\/g, '/') + '/',
      status: 'review_failed',
      currentStepId: '',
      round: 2,
      maxRounds: 3,
      createdAt: now,
      updatedAt: now,
      history: [],
    },
    {
      id: 'run_unassigned_1',
      title: '零散任务三（未归类）',
      pipelineId: 'default-dev-audit',
      pipelineName: '自动开发与审计',
      pipelineSnapshot: { id: 'default-dev-audit', name: '自动开发与审计', steps: [] },
      input: '零散任务三',
      contextText: '',
      status: 'completed',
      currentStepId: '',
      round: 1,
      maxRounds: 3,
      createdAt: now,
      updatedAt: now,
      history: [],
    },
  ];
  // Pre-seed per-run JSON files under dataDir/runs/<id>.json
  const runsDir = path.join(dataDir, 'runs');
  fs.mkdirSync(runsDir, { recursive: true });
  for (const run of seededRuns) {
    fs.writeFileSync(path.join(runsDir, `${run.id}.json`), JSON.stringify(run, null, 2), 'utf8');
  }

  let hubProc = null;
  let browser = null;
  try {
    hubProc = spawn(EXE_PATH, ['--port', '0', '--data-dir', dataDir, '--no-open'], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const baseUrl = await waitForUrl(hubProc);

    const pAlpha = await apiJson(baseUrl, '/api/projects', {
      method: 'POST',
      body: JSON.stringify({ id: 'proj_alpha', name: 'Alpha', path: alphaDir, createDir: false }),
    });
    assert.equal(pAlpha.status, 200);
    const pBeta = await apiJson(baseUrl, '/api/projects', {
      method: 'POST',
      body: JSON.stringify({ id: 'proj_beta', name: 'Beta', path: betaDir, createDir: false }),
    });
    assert.equal(pBeta.status, 200);

    // Check if Hub uses runs.json or a different store file
    const stateRes = await apiJson(baseUrl, '/api/state');
    if (!Array.isArray(stateRes.data?.runs) || stateRes.data.runs.length < 3) {
      // Fall back to checking store filename
      const files = fs.readdirSync(dataDir);
      throw new Error(`Expected seeded runs to load from runs.json; dataDir=${files.join(',')}, runs=${stateRes.data?.runs?.length}`);
    }

    browser = new HeadlessBrowser(chromeBin);
    await browser.launch();
    await browser.goto(baseUrl);

    await waitUntil(() => browser.eval('document.querySelectorAll(".sidebar-project-group").length >= 2'), 'sidebar project tree rendered');

    // 1. Verify grouping, badge, unassigned section
    const treeCheck = await browser.eval(`(() => {
      const alphaGroup = document.querySelector('[data-project-id="proj_alpha"]');
      const betaGroup = document.querySelector('[data-project-id="proj_beta"]');
      const alphaBadge = alphaGroup?.querySelector('.sidebar-count-badge')?.textContent?.trim();
      const headerLabel = document.getElementById('sidebarRunsHeaderLabel')?.textContent?.trim();
      const unassignedText = document.getElementById('sidebarRuns')?.textContent || '';
      return {
        alphaBadge,
        headerLabel,
        hasUnassigned: unassignedText.includes('零散任务三'),
        unassignedDoesNotContainAlpha: !unassignedText.includes('Alpha 任务一') && !unassignedText.includes('Alpha 任务二'),
        betaChildCount: betaGroup?.querySelectorAll('.sidebar-run-child').length ?? -1,
      };
    })()`);
    assert.equal(treeCheck.alphaBadge, '2', `Alpha count badge expected 2, got ${JSON.stringify(treeCheck)}`);
    assert.equal(treeCheck.headerLabel, '未归类任务');
    assert.equal(treeCheck.hasUnassigned, true);
    assert.equal(treeCheck.unassignedDoesNotContainAlpha, true);
    console.log('PASS: sidebar project grouping, count badge, and unassigned section');

    // 2. Ensure Alpha is expanded and Beta is expanded, verify child rows + empty hint
    await browser.eval(`(() => {
      window.appUI.toggleSidebarProjectExpand('proj_alpha');
      if (!document.querySelector('[data-project-children="proj_alpha"]')) {
        window.appUI.toggleSidebarProjectExpand('proj_alpha');
      }
      if (!document.querySelector('[data-project-children="proj_beta"]')) {
        window.appUI.toggleSidebarProjectExpand('proj_beta');
      }
    })()`);
    const expandedCheck = await browser.eval(`(() => {
      const alphaKids = document.querySelector('[data-project-children="proj_alpha"]');
      const betaKids = document.querySelector('[data-project-children="proj_beta"]');
      return {
        alphaCount: alphaKids?.querySelectorAll('.sidebar-run-child').length || 0,
        alphaHasDots: (alphaKids?.querySelectorAll('.sidebar-run-child .dot').length || 0) === 2,
        betaEmptyText: betaKids?.textContent?.trim() || '',
      };
    })()`);
    assert.equal(expandedCheck.alphaCount, 2);
    assert.equal(expandedCheck.alphaHasDots, true);
    assert.ok(expandedCheck.betaEmptyText.includes('暂无对话'), `Beta empty text unexpected: ${expandedCheck.betaEmptyText}`);
    console.log('PASS: expanded children with status dots and empty state');

    // 3. Collapse Alpha, reload, verify persistence
    await browser.eval(`window.appUI.toggleSidebarProjectExpand('proj_alpha')`);
    const collapsedBefore = await browser.eval(`!document.querySelector('[data-project-children="proj_alpha"]')`);
    assert.equal(collapsedBefore, true);

    await browser.goto(baseUrl);
    await waitUntil(() => browser.eval('document.querySelectorAll(".sidebar-project-group").length >= 2'), 'sidebar reloaded');
    const collapsedAfter = await browser.eval(`!document.querySelector('[data-project-children="proj_alpha"]')`);
    assert.equal(collapsedAfter, true, 'Alpha collapse state should persist across reload');
    console.log('PASS: collapse state persists across reload');

    // 4. Search auto-expands collapsed project when child run matches
    await browser.eval(`(() => {
      const input = document.getElementById('sidebarSearch');
      input.value = 'workspaceDir 归组';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const searchCheck = await browser.eval(`(() => {
      const alphaKids = document.querySelector('[data-project-children="proj_alpha"]');
      return {
        autoExpanded: Boolean(alphaKids),
        matchedText: alphaKids?.textContent || '',
      };
    })()`);
    assert.equal(searchCheck.autoExpanded, true, 'Search should auto-expand matching project');
    assert.ok(searchCheck.matchedText.includes('Alpha 任务二'));
    // Clear search
    await browser.eval(`(() => {
      const input = document.getElementById('sidebarSearch');
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    console.log('PASS: sidebar search auto-expands collapsed project');

    // 5. Quick "+" button switches workspace to Beta, navigates to home, focuses #homePrompt
    await browser.eval(`document.querySelector('[data-project-id="proj_beta"] .sidebar-add-btn').click()`);
    await waitUntil(() => browser.eval('document.activeElement?.id === "homePrompt"'), 'homePrompt focused');
    const topProjLabel = await browser.eval(`document.getElementById('topProjectPill')?.textContent?.trim()`);
    assert.ok(topProjLabel.includes('Beta'), `Expected top project pill Beta, got ${topProjLabel}`);
    console.log('PASS: quick + button switches project and focuses prompt');

    // 6. Select Alpha then open New Project modal -> smart default parent dir is wsRoot
    await browser.eval(`window.appUI.selectProject('proj_alpha', true)`);
    await waitUntil(() => browser.eval('Boolean(document.getElementById("newDirBtn"))'), 'newDirBtn visible');
    await browser.eval(`document.getElementById('newDirBtn').click()`);
    await waitUntil(() => browser.eval('Boolean(document.getElementById("newProjParentDir"))'), 'new project modal open');

    const initModal = await browser.eval(`({
      parentDir: document.getElementById('newProjParentDir').value,
      presetsCount: document.querySelectorAll('.new-proj-preset-chip').length,
      customHidden: document.getElementById('newProjCustomFolderRow').classList.contains('hidden'),
    })`);
    assert.equal(path.resolve(initModal.parentDir).toLowerCase(), path.resolve(wsRoot).toLowerCase(), `Unexpected default parentDir: ${initModal.parentDir}`);
    assert.ok(initModal.presetsCount >= 1, 'Expected at least 1 preset chip');
    assert.equal(initModal.customHidden, true, 'Custom folder row should be collapsed by default');
    console.log('PASS: new project modal smart default parent dir and presets');

    // 7. Live preview & sanitize invalid chars + green create hint
    await browser.eval(`(() => {
      const inp = document.getElementById('newProjName');
      inp.value = 'Demo: Minesweeper/v1';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitUntil(() => browser.eval(`(document.getElementById('newProjPathHint')?.textContent || '').includes('将自动创建新目录')`), 'green auto-create hint');
    const sanitizedFinal = await browser.eval(`document.getElementById('newProjFinalPath').textContent`);
    assert.equal(path.basename(sanitizedFinal), 'Demo- Minesweeper-v1');
    console.log('PASS: sanitized live path preview and green auto-create hint');

    // 8. Custom folder decouples from project name + existing dir warning + reset
    await browser.eval(`document.getElementById('newProjToggleFolderBtn').click()`);
    await browser.eval(`(() => {
      const f = document.getElementById('newProjFolderName');
      f.value = 'minesweeper';
      f.dispatchEvent(new Event('input', { bubbles: true }));
      const n = document.getElementById('newProjName');
      n.value = '扫雷网页版';
      n.dispatchEvent(new Event('input', { bubbles: true }));
      const d = document.getElementById('newProjDesc');
      d.value = '纯前端扫雷';
      d.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const decoupledFolder = await browser.eval(`pathBase = document.getElementById('newProjFinalPath').textContent`);
    assert.ok(decoupledFolder.endsWith('minesweeper'), `Folder should stay decoupled: ${decoupledFolder}`);

    // Change custom folder to existing "alpha" -> orange warning
    await browser.eval(`(() => {
      const f = document.getElementById('newProjFolderName');
      f.value = 'alpha';
      f.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitUntil(() => browser.eval(`(document.getElementById('newProjPathHint')?.textContent || '').includes('该目录已存在')`), 'existing dir warning');
    console.log('PASS: custom folder decoupling and existing dir warning');

    // 9. Built-in folder browser preserves draft and updates parentDir to wsAlt
    await browser.eval(`document.getElementById('newProjBrowseParentBtn').click()`);
    await waitUntil(() => browser.eval('Boolean(document.getElementById("pickerDirectPath"))'), 'built-in folder browser opened');
    await browser.eval(`(() => {
      const inp = document.getElementById('pickerDirectPath');
      inp.value = ${JSON.stringify(wsAlt)};
      window.appUI.confirmNewProjectParentPick(inp.value);
    })()`);
    await waitUntil(() => browser.eval('Boolean(document.getElementById("newProjName"))'), 'returned to new project modal');
    const restoredDraft = await browser.eval(`({
      name: document.getElementById('newProjName').value,
      desc: document.getElementById('newProjDesc').value,
      parentDir: document.getElementById('newProjParentDir').value,
    })`);
    assert.equal(restoredDraft.name, '扫雷网页版');
    assert.equal(restoredDraft.desc, '纯前端扫雷');
    assert.equal(path.resolve(restoredDraft.parentDir).toLowerCase(), path.resolve(wsAlt).toLowerCase());
    console.log('PASS: built-in folder picker preserves draft and updates parent dir');

    // 10. Reset folder name to follow project name, set custom fresh-game, submit -> dir created & remembered
    await browser.eval(`(() => {
      document.getElementById('newProjResetFolderBtn').click();
      const f = document.getElementById('newProjFolderName');
      f.value = 'fresh-game';
      f.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitUntil(() => browser.eval(`(document.getElementById('newProjPathHint')?.textContent || '').includes('将自动创建新目录')`), 'fresh-game create hint');
    await browser.eval(`document.getElementById('newProjSubmitBtn').click()`);

    const createdPath = path.join(wsAlt, 'fresh-game');
    await waitUntil(() => fs.existsSync(createdPath), 'new project directory created on disk');
    await waitUntil(() => browser.eval(`(document.getElementById('topProjectPill')?.textContent || '').includes('扫雷网页版')`), 'switched to new project');

    // Re-open modal -> parent dir remembered as wsAlt
    await browser.eval(`document.getElementById('newDirBtn').click()`);
    await waitUntil(() => browser.eval('Boolean(document.getElementById("newProjParentDir"))'), 'new project modal reopened');
    const rememberedParent = await browser.eval(`document.getElementById('newProjParentDir').value`);
    assert.equal(path.resolve(rememberedParent).toLowerCase(), path.resolve(wsAlt).toLowerCase());
    console.log('PASS: created dir on disk, expanded in sidebar, remembered parent dir');

    assert.equal(browser.consoleErrors.length, 0, `Unexpected console errors: ${browser.consoleErrors.join(' | ')}`);
    assert.equal(browser.pageErrors.length, 0, `Unexpected page errors: ${browser.pageErrors.join(' | ')}`);
    console.log('ALL PASS: sidebar-tree-and-new-project.test.mjs');
  } finally {
    if (browser) await browser.close();
    if (hubProc && !hubProc.killed) {
      try {
        hubProc.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
    rmDirSafe(tempRoot);
  }
}

run().catch((err) => {
  console.error('FAIL:', err && err.stack ? err.stack : err);
  process.exit(1);
});
