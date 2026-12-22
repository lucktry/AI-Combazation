/**
 * P2.1-B2 Comprehensive Verification Suite: B2-01..B2-26
 * Zero production backdoors, zero paid models, isolated temp data dirs & high random ports.
 * Does NOT touch default 18765 Hub, trial 18800 Hub, MCP stdio, or ~/.ai-combazation.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const bundlePath = path.join(rootDir, 'dist', 'bundle.cjs');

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
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for Hub URL. Output:\n${out}`));
    }, timeoutMs);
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
      reject(new Error(`Hub exited early (code=${code}). Output:\n${out}`));
    });
  });
}

function spawnHub(dataDir) {
  const proc = spawn(process.execPath, [bundlePath, '--port', '0', '--data-dir', dataDir, '--no-open'], {
    cwd: rootDir,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return proc;
}

async function stopHub(proc) {
  if (!proc || proc.exitCode !== null) return;
  try {
    proc.kill();
  } catch {
    return;
  }
  await new Promise((resolve) => {
    const t = setTimeout(resolve, 4000);
    proc.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
  });
}

async function waitForStatus(baseUrl, runId, targetStatuses, timeoutMs = 20000) {
  const set = new Set(Array.isArray(targetStatuses) ? targetStatuses : [targetStatuses]);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const r = await apiJson(baseUrl, `/api/runs/${runId}`);
    const run = r.data?.run;
    if (run && set.has(run.status)) return run;
    await new Promise((res) => setTimeout(res, 120));
  }
  const last = (await apiJson(baseUrl, `/api/runs/${runId}`)).data?.run;
  throw new Error(`Timed out waiting for ${runId} in [${[...set].join(',')}], last=${last?.status}: ${last?.error || ''}`);
}

async function setMockCliAgent(baseUrl, id, name, role, jsBody, extraConfig = {}) {
  const res = await apiJson(baseUrl, '/api/agents', {
    method: 'POST',
    body: JSON.stringify({
      id,
      name,
      role,
      adapter: 'cli',
      systemPrompt: '',
      config: {
        cliPreset: 'custom',
        cliCommand: process.execPath,
        cliArgs: ['-e', jsBody],
        cliPromptMode: 'stdin',
        ...extraConfig,
      },
    }),
  });
  assert.ok(res.status === 200 || res.status === 201, `Failed creating mock agent ${id}: ${res.status} ${JSON.stringify(res.data)}`);
}

async function createPipeline(baseUrl, body) {
  const res = await apiJson(baseUrl, '/api/pipelines', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  assert.equal(res.status, 201, `Failed creating pipeline ${body.id}: ${res.status} ${JSON.stringify(res.data)}`);
  return res.data.pipeline;
}

const results = [];
async function runCase(id, name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ id, name, ok: true, ms: Date.now() - t0 });
    console.log(`[B2] PASS ${id}: ${name} (${Date.now() - t0}ms)`);
  } catch (err) {
    results.push({ id, name, ok: false, ms: Date.now() - t0, error: err?.message || String(err) });
    console.error(`[B2] FAIL ${id}: ${name}\n`, err);
    throw err;
  }
}

async function ensureBundle() {
  if (!fs.existsSync(bundlePath)) {
    throw new Error(`Missing ${bundlePath}; run npm.cmd run build:bundle first.`);
  }
}

async function main() {
  await ensureBundle();

  // Direct module test bundle directory (for B2-20, B2-21, B2-25 lock unit test)
  const modDir = makeTempDir('comb-b2-mods-');
  try {
    const gaBundle = path.join(modDir, 'gate-artifact.cjs');
    const storeBundle = path.join(modDir, 'store.cjs');
    const hubBundle = path.join(modDir, 'hub.cjs');
    esbuild.buildSync({ entryPoints: [path.join(rootDir, 'src', 'gate-artifact.ts')], platform: 'node', format: 'cjs', bundle: true, outfile: gaBundle });
    esbuild.buildSync({ entryPoints: [path.join(rootDir, 'src', 'store.ts')], platform: 'node', format: 'cjs', bundle: true, outfile: storeBundle });
    esbuild.buildSync({ entryPoints: [path.join(rootDir, 'src', 'hub.ts')], platform: 'node', format: 'cjs', bundle: true, outfile: hubBundle });
    const ga = require(gaBundle);
    const { Store } = require(storeBundle);
    const { Hub } = require(hubBundle);

    // ---------------------------------------------------------------------
    // B2-20: saveRun disk failure leaves runsCache and disk identical, zero events
    // ---------------------------------------------------------------------
    await runCase('B2-20', 'saveRun EIO failure keeps runsCache and disk consistent', async () => {
      const d = makeTempDir('comb-b2-20-');
      try {
        const store = new Store(d);
        const run = {
          id: 'run_b220',
          pipelineId: 'dev-audit-loop',
          pipelineName: 'Dev',
          initiatorAgentId: 'human',
          input: 'hi',
          contextText: '',
          status: 'waiting_input',
          waitingSource: 'human_gate',
          currentStepId: 'gate',
          round: 1,
          maxRounds: 2,
          messages: [],
          logs: [],
          roundSnapshots: [],
          sessions: {},
          finalOutput: '',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        store.saveRun(run);
        const origRename = fs.renameSync;
        fs.renameSync = () => {
          const e = new Error('EIO: simulated disk error');
          e.code = 'EIO';
          throw e;
        };
        try {
          const bad = structuredClone(run);
          bad.status = 'completed';
          bad.finalOutput = 'MUST_NOT_STICK';
          assert.throws(() => store.saveRun(bad), /EIO/);
        } finally {
          fs.renameSync = origRename;
        }
        assert.equal(store.getRun('run_b220').status, 'waiting_input', 'runsCache must NOT mutate on rename failure');
        const disk = JSON.parse(fs.readFileSync(path.join(d, 'runs', 'run_b220.json'), 'utf8'));
        assert.equal(disk.status, 'waiting_input', 'disk file must remain untouched on rename failure');
      } finally {
        rmDirSafe(d);
      }
    });

    // ---------------------------------------------------------------------
    // B2-21: Same-size same-mtime overwrite, dist/ change, symlink outside, missing baseline
    // ---------------------------------------------------------------------
    await runCase('B2-21', 'gate-artifact full SHA-256, dist/, symlink-outside, baseline_missing', async () => {
      const dataDir = makeTempDir('comb-b2-21-data-');
      const ws = makeTempDir('comb-b2-21-ws-');
      const outside = makeTempDir('comb-b2-21-out-');
      try {
        fs.mkdirSync(path.join(ws, 'dist'), { recursive: true });
        const fMain = path.join(ws, 'app.txt');
        const fDist = path.join(ws, 'dist', 'out.js');
        const fOut = path.join(outside, 'secret.txt');
        fs.writeFileSync(fMain, 'AAAA', 'utf8');
        fs.writeFileSync(fDist, 'console.log(1);', 'utf8');
        fs.writeFileSync(fOut, 'OUTSIDE_SECRET', 'utf8');

        const baseRes = ga.saveGateBaseline(dataDir, 'run_b221', ws);
        assert.equal(baseRes.ok, true);
        const runStub = {
          id: 'run_b221',
          workspaceDir: ws,
          baselineSnapshotId: baseRes.manifest.baselineId,
          baselineDigest: baseRes.manifest.fileDigest,
        };
        const basisRes = ga.captureGateArtifactBasis({ dataDir, run: runStub });
        assert.equal(basisRes.ok, true);

        // 1) Same size + same mtime overwrite
        const stBefore = fs.statSync(fMain);
        fs.writeFileSync(fMain, 'BBBB', 'utf8');
        fs.utimesSync(fMain, stBefore.atime, stBefore.mtime);
        const v1 = ga.verifyGateArtifactBasis({
          dataDir,
          workspaceDir: ws,
          expectedFileDigest: basisRes.basis.fileDigest,
          baselineSnapshotId: basisRes.basis.baselineSnapshotId,
          baselineDigest: basisRes.basis.baselineDigest,
        });
        assert.equal(v1.ok, false);
        assert.equal(v1.code, 'artifact_changed');
        fs.writeFileSync(fMain, 'AAAA', 'utf8');
        fs.utimesSync(fMain, stBefore.atime, stBefore.mtime);

        // 2) dist/ file modification MUST be detected
        fs.writeFileSync(fDist, 'console.log(2);', 'utf8');
        const v2 = ga.verifyGateArtifactBasis({
          dataDir,
          workspaceDir: ws,
          expectedFileDigest: basisRes.basis.fileDigest,
          baselineSnapshotId: basisRes.basis.baselineSnapshotId,
          baselineDigest: basisRes.basis.baselineDigest,
        });
        assert.equal(v2.ok, false);
        assert.equal(v2.code, 'artifact_changed');
        fs.writeFileSync(fDist, 'console.log(1);', 'utf8');

        // 3) Symlink pointing outside workspace MUST fail with symlink_violation (skip if OS disallows symlink creation)
        const symPath = path.join(ws, 'escape-link');
        let symCreated = false;
        try {
          fs.symlinkSync(outside, symPath, process.platform === 'win32' ? 'junction' : 'dir');
          symCreated = true;
        } catch {
          try {
            fs.symlinkSync(fOut, symPath, 'file');
            symCreated = true;
          } catch {
            // Windows without dev mode may disallow file symlinks, junction above handles dirs
          }
        }
        assert.equal(symCreated, true, 'Expected symlink/junction creation to succeed in temp test dir');
        const v3 = ga.verifyGateArtifactBasis({
          dataDir,
          workspaceDir: ws,
          expectedFileDigest: basisRes.basis.fileDigest,
          baselineSnapshotId: basisRes.basis.baselineSnapshotId,
          baselineDigest: basisRes.basis.baselineDigest,
        });
        assert.equal(v3.ok, false);
        assert.equal(v3.code, 'symlink_violation');
        fs.unlinkSync(symPath);

        // 4) Deleted baseline MUST fail closed with baseline_missing
        fs.unlinkSync(ga.getGateBaselinePath(dataDir, 'run_b221'));
        const v4 = ga.verifyGateArtifactBasis({
          dataDir,
          workspaceDir: ws,
          expectedFileDigest: basisRes.basis.fileDigest,
          baselineSnapshotId: basisRes.basis.baselineSnapshotId,
          baselineDigest: basisRes.basis.baselineDigest,
        });
        assert.equal(v4.ok, false);
        assert.equal(v4.code, 'baseline_missing');
      } finally {
        rmDirSafe(dataDir);
        rmDirSafe(ws);
        rmDirSafe(outside);
      }
    });

    // ---------------------------------------------------------------------
    // B2-25 (unit): Stale ownerToken MUST NOT release newer holder's lock
    // ---------------------------------------------------------------------
    await runCase('B2-25-lock', 'stale ownerToken cannot release newer workspace lock holder', async () => {
      const d = makeTempDir('comb-b2-25lock-');
      const ws = makeTempDir('comb-b2-25lock-ws-');
      try {
        const hub = new Hub(new Store(d));
        const ac = new AbortController();
        await hub.acquireWorkspaceSlot('run_same', ws, ac.signal, 'token_new');
        hub.releaseWorkspaceSlot('run_same', 'token_stale');
        assert.equal(hub.getWorkspaceLocks().length, 1, 'Stale ownerToken must NOT release active lock');
        hub.releaseWorkspaceSlot('run_same', undefined);
        // Missing token doesn't match 'token_new' -> WAIT: check lock still held?
        // Only matching token releases!
        await assert.rejects(
          () => hub.acquireWorkspaceSlot('run_same', ws, ac.signal, 'token_other', 150),
          /占用|busy/i
        );
        hub.releaseWorkspaceSlot('run_same', 'token_new');
        assert.equal(hub.getWorkspaceLocks().length, 0);
      } finally {
        rmDirSafe(d);
        rmDirSafe(ws);
      }
    });

    // ---------------------------------------------------------------------
    // Full Hub Integration Suite for B2-01..B2-19, B2-22..B2-26
    // ---------------------------------------------------------------------
    const mainData = makeTempDir('comb-b2-main-data-');
    const mainWs = makeTempDir('comb-b2-main-ws-');
    let mainHub = spawnHub(mainData);
    try {
      let baseUrl = await waitForUrl(mainHub);
      const callsLog = path.join(mainWs, 'calls.log');
      const readLog = () => (fs.existsSync(callsLog) ? fs.readFileSync(callsLog, 'utf8').trim().split(/\r?\n/).filter(Boolean) : []);
      const clearLog = () => { if (fs.existsSync(callsLog)) fs.unlinkSync(callsLog); };

      await setMockCliAgent(
        baseUrl,
        'b2-work',
        'B2Work',
        '开发者',
        `const fs=require('fs'),p=require('path'); let s=''; process.stdin.on('data',c=>s+=c); process.stdin.on('end',()=>{ fs.appendFileSync(${JSON.stringify(callsLog)}, 'WORK:'+(s.includes('REJ_NOTE')?'REJ':'INIT')+':'+JSON.stringify(s.slice(0,180))+'\\n'); fs.writeFileSync(p.join(process.cwd(),'out.txt'), s.includes('REJ_NOTE')?'v2':'v1'); console.log('WORK_PAYLOAD_'+(s.includes('REJ_NOTE')?'V2':'V1')); });`
      );
      await setMockCliAgent(
        baseUrl,
        'b2-aud-ok',
        'B2AudOk',
        '审计官',
        `const fs=require('fs'); let s=''; process.stdin.on('data',c=>s+=c); process.stdin.on('end',()=>{ fs.appendFileSync(${JSON.stringify(callsLog)}, 'AUD_OK\\n'); console.log('[VERDICT: APPROVE] AI_AUDIT_GOOD'); });`
      );
      await setMockCliAgent(
        baseUrl,
        'b2-aud-rej-then-ok',
        'B2AudMix',
        '审计官',
        `const fs=require('fs'),p=require('path'); const flag=p.join(process.cwd(),'aud-fixed.flag'); let s=''; process.stdin.on('data',c=>s+=c); process.stdin.on('end',()=>{ const isFinal=s.includes('独立最终复审')||s.includes('最终复审'); if(isFinal||fs.existsSync(flag)){ fs.appendFileSync(${JSON.stringify(callsLog)}, 'AUD_FINAL_OK\\n'); console.log('[VERDICT: APPROVE] FINAL_AUDIT_OK'); } else if(s.includes('审计官接管修复')||s.includes('直接修复')){ fs.appendFileSync(${JSON.stringify(callsLog)}, 'AUD_FIX\\n'); fs.writeFileSync(flag,'1'); fs.writeFileSync(p.join(process.cwd(),'fixed.txt'),'ok'); console.log('FIXED_BY_AUDITOR'); } else { fs.appendFileSync(${JSON.stringify(callsLog)}, 'AUD_REJ\\n'); console.log('[VERDICT: REJECT] NEED_FIX'); } });`
      );
      await setMockCliAgent(
        baseUrl,
        'b2-ntf',
        'B2Notify',
        '通知',
        `const fs=require('fs'); let s=''; process.stdin.on('data',c=>s+=c); process.stdin.on('end',()=>{ fs.appendFileSync(${JSON.stringify(callsLog)}, 'NTF:'+JSON.stringify(s)+'\\n'); console.log('NTF_DONE'); });`
      );

      // B2-01: Sequential approve without note
      await runCase('B2-01', 'work -> human_gate -> notify approve without note', async () => {
        clearLog();
        const ws = makeTempDir('comb-b2-01-');
        try {
          await createPipeline(baseUrl, {
            id: 'b2-seq',
            name: 'B2 Seq',
            purpose: 'custom',
            defaultAutoFinalFix: false,
            requiresDeliverableFiles: false,
            steps: [
              { id: 'w', name: 'Work', stepType: 'work', agentId: 'b2-work', bindingMode: 'fixed', promptTemplate: '{{input}}' },
              { id: 'g', name: 'Gate', stepType: 'human_gate', promptTemplate: '' },
              { id: 'n', name: 'Notify', stepType: 'notify', agentId: 'b2-ntf', bindingMode: 'fixed', promptTemplate: 'PREV={{prev_output}} STEP={{step.g.output}}' },
            ],
          });
          const s = await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'b2-seq', input: 'hi', workspaceDir: ws }) });
          assert.equal(s.status, 201);
          const w = await waitForStatus(baseUrl, s.data.run.id, 'waiting_input');
          assert.equal(w.waitingSource, 'human_gate');
          assert.equal((await apiJson(baseUrl, '/api/state')).data.workspaceLocks.length, 0, 'Lock must be released while waiting at human_gate');
          const d = await apiJson(baseUrl, `/api/runs/${w.id}/gates/${w.humanGate.gateId}/decide`, { method: 'POST', body: JSON.stringify({ action: 'approve' }) });
          assert.equal(d.status, 202);
          const done = await waitForStatus(baseUrl, w.id, 'completed');
          assert.equal(done.status, 'completed');
          const ntfLine = readLog().find((l) => l.startsWith('NTF:'));
          assert.ok(ntfLine && ntfLine.includes('WORK_PAYLOAD_V1'), `prev_output must pass through on empty-note approve: ${ntfLine}`);
        } finally {
          rmDirSafe(ws);
        }
      });

      // B2-02: Approve with note preserves human attribution and AI last_audit
      await runCase('B2-02', 'approve with note preserves human source and AI last_audit', async () => {
        clearLog();
        const ws = makeTempDir('comb-b2-02-');
        try {
          await createPipeline(baseUrl, {
            id: 'b2-note',
            name: 'B2 Note',
            purpose: 'custom',
            defaultAutoFinalFix: false,
            requiresDeliverableFiles: false,
            steps: [
              { id: 'w', name: 'Work', stepType: 'work', agentId: 'b2-work', bindingMode: 'fixed', promptTemplate: '{{input}}' },
              { id: 'a', name: 'Audit', stepType: 'audit', agentId: 'b2-aud-ok', bindingMode: 'fixed', promptTemplate: '{{prev_output}}' },
              { id: 'g', name: 'Gate', stepType: 'human_gate', promptTemplate: '' },
              { id: 'n', name: 'Notify', stepType: 'notify', agentId: 'b2-ntf', bindingMode: 'fixed', promptTemplate: 'PREV={{prev_output}} | AUDIT={{last_audit}} | GOUT={{step.g.output}}' },
            ],
          });
          const s = await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'b2-note', input: 'hi', workspaceDir: ws }) });
          const w = await waitForStatus(baseUrl, s.data.run.id, 'waiting_input');
          await apiJson(baseUrl, `/api/runs/${w.id}/gates/${w.humanGate.gateId}/decide`, {
            method: 'POST',
            body: JSON.stringify({ action: 'approve', note: 'HUMAN_LGTM', decidedBy: 'alice' }),
          });
          const done = await waitForStatus(baseUrl, w.id, 'completed');
          const ntfLine = readLog().find((l) => l.startsWith('NTF:'));
          assert.ok(ntfLine.includes('【人工批注（alice）】HUMAN_LGTM'), `Missing human attribution: ${ntfLine}`);
          assert.ok(ntfLine.includes('AI_AUDIT_GOOD'), `AI last_audit must be preserved: ${ntfLine}`);
          assert.ok(ntfLine.includes('GOUT=HUMAN_LGTM'), `step.<gate>.output must equal raw note: ${ntfLine}`);
          assert.ok(done.messages.some((m) => m.metadata?.kind === 'human_gate_approve' && m.fromAgentId === 'human' && !m.content.includes('[VERDICT:')));
        } finally {
          rmDirSafe(ws);
        }
      });

      // B2-03: runFinalizationLoop (auto AND manual takeover) MUST continue to downstream human_gate & notify
      await runCase('B2-03', 'auto & manual finalization continue to downstream human_gate and notify', async () => {
        // 1) Auto finalization
        clearLog();
        const wsAuto = makeTempDir('comb-b2-03a-');
        try {
          await createPipeline(baseUrl, {
            id: 'b2-fin-auto',
            name: 'B2 Fin Auto',
            purpose: 'code_dev',
            defaultMaxRounds: 1,
            defaultAutoFinalFix: true,
            requiresDeliverableFiles: true,
            steps: [
              { id: 'w', name: 'Work', stepType: 'work', agentId: 'b2-work', bindingMode: 'fixed', promptTemplate: '{{input}}' },
              { id: 'a', name: 'Audit', stepType: 'audit', agentId: 'b2-aud-rej-then-ok', bindingMode: 'fixed', promptTemplate: '{{prev_output}}', loopTargetStepId: 'w', maxRounds: 1 },
              { id: 'g', name: 'Gate', stepType: 'human_gate', promptTemplate: '' },
              { id: 'n', name: 'Notify', stepType: 'notify', agentId: 'b2-ntf', bindingMode: 'fixed', promptTemplate: 'DONE {{prev_output}}' },
            ],
          });
          const sa = await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'b2-fin-auto', input: 'auto', workspaceDir: wsAuto, finalFixByAuditor: true, finalFixMaxRounds: 2 }) });
          const wa = await waitForStatus(baseUrl, sa.data.run.id, 'waiting_input');
          assert.equal(wa.waitingSource, 'human_gate', 'Auto finalization MUST NOT bypass downstream human_gate');
          await apiJson(baseUrl, `/api/runs/${wa.id}/gates/${wa.humanGate.gateId}/decide`, { method: 'POST', body: JSON.stringify({ action: 'approve' }) });
          const da = await waitForStatus(baseUrl, wa.id, 'completed');
          assert.equal(da.status, 'completed');
          assert.ok(readLog().some((l) => l.startsWith('NTF:')), 'Notify must run after gate approval');
        } finally {
          rmDirSafe(wsAuto);
        }

        // 2) Manual takeover
        clearLog();
        const wsMan = makeTempDir('comb-b2-03m-');
        try {
          await createPipeline(baseUrl, {
            id: 'b2-fin-man',
            name: 'B2 Fin Man',
            purpose: 'code_dev',
            defaultMaxRounds: 1,
            defaultAutoFinalFix: false,
            requiresDeliverableFiles: true,
            steps: [
              { id: 'w', name: 'Work', stepType: 'work', agentId: 'b2-work', bindingMode: 'fixed', promptTemplate: '{{input}}' },
              { id: 'a', name: 'Audit', stepType: 'audit', agentId: 'b2-aud-rej-then-ok', bindingMode: 'fixed', promptTemplate: '{{prev_output}}', loopTargetStepId: 'w', maxRounds: 1 },
              { id: 'g', name: 'Gate', stepType: 'human_gate', promptTemplate: '' },
              { id: 'n', name: 'Notify', stepType: 'notify', agentId: 'b2-ntf', bindingMode: 'fixed', promptTemplate: 'DONE {{prev_output}}' },
            ],
          });
          const sm = await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'b2-fin-man', input: 'man', workspaceDir: wsMan, finalFixByAuditor: false }) });
          const rm = await waitForStatus(baseUrl, sm.data.run.id, 'review_failed');
          const tk = await apiJson(baseUrl, `/api/runs/${rm.id}/takeover`, { method: 'POST', body: JSON.stringify({ action: 'auditor_fix' }) });
          assert.equal(tk.status, 200);
          const wm = await waitForStatus(baseUrl, rm.id, 'waiting_input');
          assert.equal(wm.waitingSource, 'human_gate', 'Manual takeover MUST NOT bypass downstream human_gate');
          await apiJson(baseUrl, `/api/runs/${wm.id}/gates/${wm.humanGate.gateId}/decide`, { method: 'POST', body: JSON.stringify({ action: 'approve' }) });
          const dm = await waitForStatus(baseUrl, wm.id, 'completed');
          assert.equal(dm.status, 'completed');
          assert.ok(readLog().some((l) => l.startsWith('NTF:')), 'Notify must run after manual takeover + gate approval');
        } finally {
          rmDirSafe(wsMan);
        }
      });

      // B2-04, B2-05, B2-10: reject within budget, exhaust budget (no auditor-fix), stale gateId
      await runCase('B2-04-05-10', 'reject budget, exhaustion without auditor-fix, stale gateId 409', async () => {
        clearLog();
        const ws = makeTempDir('comb-b2-04-');
        try {
          await createPipeline(baseUrl, {
            id: 'b2-rej-loop',
            name: 'B2 Rej Loop',
            purpose: 'custom',
            defaultMaxRounds: 2,
            defaultAutoFinalFix: true,
            requiresDeliverableFiles: false,
            steps: [
              { id: 'w', name: 'Work', stepType: 'work', agentId: 'b2-work', bindingMode: 'fixed', promptTemplate: '{{input}} {{prev_output}}' },
              { id: 'g', name: 'Gate', stepType: 'human_gate', promptTemplate: '', loopTargetStepId: 'w', maxRounds: 2 },
            ],
          });
          const s = await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'b2-rej-loop', input: 'x', workspaceDir: ws }) });
          const w1 = await waitForStatus(baseUrl, s.data.run.id, 'waiting_input');
          const g1 = w1.humanGate.gateId;
          await apiJson(baseUrl, `/api/runs/${w1.id}/gates/${g1}/decide`, { method: 'POST', body: JSON.stringify({ action: 'reject', note: 'REJ_NOTE_1' }) });
          const w2 = await waitForStatus(baseUrl, w1.id, 'waiting_input');
          const g2 = w2.humanGate.gateId;
          assert.notEqual(g2, g1);
          assert.equal(w2.round, 2);
          // B2-10: stale gateId replay regardless of payload
          const stale = await apiJson(baseUrl, `/api/runs/${w1.id}/gates/${g1}/decide`, { method: 'POST', body: JSON.stringify({ action: 'reject', note: 'REJ_NOTE_1' }) });
          assert.equal(stale.status, 409);
          assert.equal(stale.data.code, 'stale_gate_id');
          // B2-05: reject exhausts total budget -> review_failed, NO auditor-fix
          await apiJson(baseUrl, `/api/runs/${w1.id}/gates/${g2}/decide`, { method: 'POST', body: JSON.stringify({ action: 'reject', note: 'REJ_NOTE_2' }) });
          const end = await waitForStatus(baseUrl, w1.id, 'review_failed');
          assert.equal(end.round, 2);
          assert.ok(!readLog().some((l) => l.includes('AUD_FIX')), 'Pure human_gate exhaustion must NOT trigger auditor-fix');
        } finally {
          rmDirSafe(ws);
        }
      });

      // B2-06: Shared audit + human_gate budget & conflict rejection
      await runCase('B2-06', 'audit and human_gate share budget; conflicting budgets rejected 400', async () => {
        clearLog();
        const ws = makeTempDir('comb-b2-06-');
        try {
          const bad = await apiJson(baseUrl, '/api/pipelines', {
            method: 'POST',
            body: JSON.stringify({
              id: 'b2-budget-conflict',
              name: 'Conflict',
              purpose: 'custom',
              steps: [
                { id: 'w', name: 'Work', stepType: 'work', agentId: 'b2-work', bindingMode: 'fixed', promptTemplate: '{{input}}' },
                { id: 'a', name: 'Aud', stepType: 'audit', agentId: 'b2-aud-ok', bindingMode: 'fixed', promptTemplate: '{{prev_output}}', loopTargetStepId: 'w', maxRounds: 2 },
                { id: 'g', name: 'Gate', stepType: 'human_gate', promptTemplate: '', loopTargetStepId: 'w', maxRounds: 3 },
              ],
            }),
          });
          assert.equal(bad.status, 400);

          await createPipeline(baseUrl, {
            id: 'b2-shared-budget',
            name: 'Shared Budget',
            purpose: 'custom',
            defaultMaxRounds: 2,
            defaultAutoFinalFix: false,
            requiresDeliverableFiles: false,
            steps: [
              { id: 'w', name: 'Work', stepType: 'work', agentId: 'b2-work', bindingMode: 'fixed', promptTemplate: '{{input}}' },
              { id: 'a', name: 'Aud', stepType: 'audit', agentId: 'b2-aud-rej-then-ok', bindingMode: 'fixed', promptTemplate: '{{prev_output}}', loopTargetStepId: 'w', maxRounds: 2 },
              { id: 'g', name: 'Gate', stepType: 'human_gate', promptTemplate: '', loopTargetStepId: 'w', maxRounds: 2 },
            ],
          });
          // Mark flag after round 1 audit rejects so round 2 audit approves and enters human_gate
          await setMockCliAgent(
            baseUrl,
            'b2-aud-once-rej',
            'AudOnceRej',
            '审计官',
            `const fs=require('fs'),p=require('path'); const f=p.join(process.cwd(),'once.flag'); if(!fs.existsSync(f)){fs.writeFileSync(f,'1'); console.log('[VERDICT: REJECT] FIX1');} else { console.log('[VERDICT: APPROVE] OK2'); }`
          );
          await createPipeline(baseUrl, {
            id: 'b2-shared-budget-2',
            name: 'Shared Budget 2',
            purpose: 'custom',
            defaultMaxRounds: 2,
            defaultAutoFinalFix: false,
            requiresDeliverableFiles: false,
            steps: [
              { id: 'w', name: 'Work', stepType: 'work', agentId: 'b2-work', bindingMode: 'fixed', promptTemplate: '{{input}}' },
              { id: 'a', name: 'Aud', stepType: 'audit', agentId: 'b2-aud-once-rej', bindingMode: 'fixed', promptTemplate: '{{prev_output}}', loopTargetStepId: 'w', maxRounds: 2 },
              { id: 'g', name: 'Gate', stepType: 'human_gate', promptTemplate: '', loopTargetStepId: 'w', maxRounds: 2 },
            ],
          });
          const s = await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'b2-shared-budget-2', input: 'x', workspaceDir: ws }) });
          const w = await waitForStatus(baseUrl, s.data.run.id, 'waiting_input');
          assert.equal(w.round, 2, 'Audit reject must have consumed round 1 -> now round 2');
          await apiJson(baseUrl, `/api/runs/${w.id}/gates/${w.humanGate.gateId}/decide`, { method: 'POST', body: JSON.stringify({ action: 'reject', note: 'NO_MORE' }) });
          const end = await waitForStatus(baseUrl, w.id, 'review_failed');
          assert.equal(end.round, 2, 'Human reject at budget limit must stop at review_failed');
        } finally {
          rmDirSafe(ws);
        }
      });

      // B2-07: Multi-gate same round
      await runCase('B2-07', 'two sequential human_gate nodes in same round keep distinct gateIds & outputs', async () => {
        clearLog();
        const ws = makeTempDir('comb-b2-07-');
        try {
          await createPipeline(baseUrl, {
            id: 'b2-multi-gate',
            name: 'Multi Gate',
            purpose: 'custom',
            defaultAutoFinalFix: false,
            requiresDeliverableFiles: false,
            steps: [
              { id: 'w1', name: 'W1', stepType: 'work', agentId: 'b2-work', bindingMode: 'fixed', promptTemplate: '{{input}}' },
              { id: 'g1', name: 'G1', stepType: 'human_gate', promptTemplate: '' },
              { id: 'w2', name: 'W2', stepType: 'work', agentId: 'b2-work', bindingMode: 'fixed', promptTemplate: '{{prev_output}}' },
              { id: 'g2', name: 'G2', stepType: 'human_gate', promptTemplate: '' },
              { id: 'n', name: 'N', stepType: 'notify', agentId: 'b2-ntf', bindingMode: 'fixed', promptTemplate: 'G1={{step.g1.output}}|G2={{step.g2.output}}' },
            ],
          });
          const s = await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'b2-multi-gate', input: 'x', workspaceDir: ws }) });
          const w1 = await waitForStatus(baseUrl, s.data.run.id, 'waiting_input');
          const id1 = w1.humanGate.gateId;
          await apiJson(baseUrl, `/api/runs/${w1.id}/gates/${id1}/decide`, { method: 'POST', body: JSON.stringify({ action: 'approve', note: 'NOTE_ONE' }) });
          const deadline = Date.now() + 20000;
          let w2 = null;
          while (Date.now() < deadline) {
            const cur = (await apiJson(baseUrl, `/api/runs/${w1.id}`)).data.run;
            if (cur.status === 'waiting_input' && cur.humanGate?.gateId !== id1) { w2 = cur; break; }
            await new Promise((r) => setTimeout(r, 120));
          }
          assert.ok(w2, 'Second gate must be reached');
          assert.notEqual(w2.humanGate.gateId, id1);
          await apiJson(baseUrl, `/api/runs/${w1.id}/gates/${w2.humanGate.gateId}/decide`, { method: 'POST', body: JSON.stringify({ action: 'approve', note: 'NOTE_TWO' }) });
          const done = await waitForStatus(baseUrl, w1.id, 'completed');
          assert.equal(done.humanGateHistory.length, 2);
          const ntfLine = readLog().find((l) => l.startsWith('NTF:'));
          assert.ok(ntfLine.includes('G1=NOTE_ONE|G2=NOTE_TWO'), `Expected independent gate outputs: ${ntfLine}`);
        } finally {
          rmDirSafe(ws);
        }
      });

      // B2-08 & B2-09: Concurrent duplicate decide (single-flight) + conflict 409
      await runCase('B2-08-09', 'concurrent duplicate decide dispatches once; conflict returns 409', async () => {
        clearLog();
        const ws = makeTempDir('comb-b2-08-');
        try {
          const s = await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'b2-seq', input: 'dup', workspaceDir: ws }) });
          const w = await waitForStatus(baseUrl, s.data.run.id, 'waiting_input');
          const gid = w.humanGate.gateId;
          const [r1, r2, r3] = await Promise.all([
            apiJson(baseUrl, `/api/runs/${w.id}/gates/${gid}/decide`, { method: 'POST', body: JSON.stringify({ action: 'approve', note: 'SAME' }) }),
            apiJson(baseUrl, `/api/runs/${w.id}/gates/${gid}/decide`, { method: 'POST', body: JSON.stringify({ action: 'approve', note: 'SAME' }) }),
            apiJson(baseUrl, `/api/runs/${w.id}/gates/${gid}/decide`, { method: 'POST', body: JSON.stringify({ action: 'approve', note: 'DIFF' }) }),
          ]);
          const statuses = [r1.status, r2.status, r3.status];
          assert.ok(statuses.filter((x) => x === 202 || x === 200).length === 2, `Expected 2 accepted identical requests, got ${statuses}`);
          assert.ok(r3.status === 409 && r3.data.code === 'decision_conflict', `Conflict must return 409 decision_conflict, got ${r3.status} ${JSON.stringify(r3.data)}`);
          await waitForStatus(baseUrl, w.id, 'completed');
          assert.equal(readLog().filter((l) => l.startsWith('NTF:')).length, 1, 'Downstream notify must execute EXACTLY once');
        } finally {
          rmDirSafe(ws);
        }
      });

      // B2-11 & B2-18: Lock released -> Task B mutates file -> A invalidated -> replay returns 409 gate_invalidated
      await runCase('B2-11-18', 'lock release allows Task B; mutation invalidates A; replay returns 409 gate_invalidated', async () => {
        clearLog();
        const ws = makeTempDir('comb-b2-11-');
        try {
          await createPipeline(baseUrl, {
            id: 'b2-mutator',
            name: 'Mutator',
            purpose: 'custom',
            defaultAutoFinalFix: false,
            requiresDeliverableFiles: false,
            steps: [{ id: 'w', name: 'W', stepType: 'work', agentId: 'b2-work', bindingMode: 'fixed', promptTemplate: '{{input}}' }],
          });
          const sa = await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'b2-seq', input: 'A', workspaceDir: ws }) });
          const wa = await waitForStatus(baseUrl, sa.data.run.id, 'waiting_input');
          // Task B uses same workspaceDir while A waits at human_gate
          const sb = await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'b2-mutator', input: 'B', workspaceDir: ws }) });
          const db = await waitForStatus(baseUrl, sb.data.run.id, 'completed');
          assert.equal(db.status, 'completed');
          fs.writeFileSync(path.join(ws, 'out.txt'), 'MUTATED_BY_B', 'utf8');
          await apiJson(baseUrl, `/api/runs/${wa.id}/gates/${wa.humanGate.gateId}/decide`, { method: 'POST', body: JSON.stringify({ action: 'approve', note: 'OK' }) });
          const endA = await waitForStatus(baseUrl, wa.id, 'review_failed');
          assert.equal(endA.humanGate.status, 'invalidated');
          assert.equal(readLog().filter((l) => l.startsWith('NTF:')).length, 0, 'Notify must NOT run on invalidated gate');
          const replay = await apiJson(baseUrl, `/api/runs/${wa.id}/gates/${wa.humanGate.gateId}/decide`, { method: 'POST', body: JSON.stringify({ action: 'approve', note: 'OK' }) });
          assert.equal(replay.status, 409);
          assert.equal(replay.data.code, 'gate_invalidated');
        } finally {
          rmDirSafe(ws);
        }
      });

      // B2-13 & B2-25 (pause/abort precedence): pause blocks approve/reject, abort beats pause, committed blocks abort, terminal blocks approve
      await runCase('B2-13-25', 'pause/resume, abort precedence over pause/decision_recorded, terminal & committed 409s', async () => {
        const ws = makeTempDir('comb-b2-13-');
        try {
          const s = await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'b2-seq', input: 'p', workspaceDir: ws }) });
          const w = await waitForStatus(baseUrl, s.data.run.id, 'waiting_input');
          const gid = w.humanGate.gateId;
          const pRes = await apiJson(baseUrl, `/api/runs/${w.id}/pause`, { method: 'POST' });
          assert.equal(pRes.status, 200);
          assert.equal((await apiJson(baseUrl, `/api/runs/${w.id}`)).data.run.status, 'paused');
          const blocked = await apiJson(baseUrl, `/api/runs/${w.id}/gates/${gid}/decide`, { method: 'POST', body: JSON.stringify({ action: 'approve' }) });
          assert.equal(blocked.status, 409);
          assert.equal(blocked.data.code, 'run_paused');
          const rRes = await apiJson(baseUrl, `/api/runs/${w.id}/resume`, { method: 'POST' });
          assert.equal(rRes.status, 200);
          const back = await waitForStatus(baseUrl, w.id, 'waiting_input');
          assert.equal(back.humanGate.gateId, gid);

          // Pause again -> decide(abort) MUST succeed (200) and beat run_paused!
          await apiJson(baseUrl, `/api/runs/${w.id}/pause`, { method: 'POST' });
          const abRes = await apiJson(baseUrl, `/api/runs/${w.id}/gates/${gid}/decide`, { method: 'POST', body: JSON.stringify({ action: 'abort', note: 'STOP' }) });
          assert.equal(abRes.status, 200);
          assert.equal(abRes.data.gateStatus, 'aborted');
          const termRes = await apiJson(baseUrl, `/api/runs/${w.id}/gates/${gid}/decide`, { method: 'POST', body: JSON.stringify({ action: 'approve' }) });
          assert.equal(termRes.status, 409);
          assert.equal(termRes.data.code, 'run_terminal');

          // Committed gate rejects post-commit decide(abort) with 409 gate_already_committed
          const s2 = await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'b2-seq', input: 'c', workspaceDir: ws }) });
          const w2 = await waitForStatus(baseUrl, s2.data.run.id, 'waiting_input');
          await apiJson(baseUrl, `/api/runs/${w2.id}/gates/${w2.humanGate.gateId}/decide`, { method: 'POST', body: JSON.stringify({ action: 'approve' }) });
          await waitForStatus(baseUrl, w2.id, 'completed');
          const postAb = await apiJson(baseUrl, `/api/runs/${w2.id}/gates/${w2.humanGate.gateId}/decide`, { method: 'POST', body: JSON.stringify({ action: 'abort' }) });
          assert.equal(postAb.status, 409);
          assert.ok(['run_terminal', 'gate_already_committed'].includes(postAb.data.code));
        } finally {
          rmDirSafe(ws);
        }
      });

      // B2-15 & B2-16: force_approve strictly on review_failed; clipboard waiting_input has waitingSource !== human_gate
      await runCase('B2-15-16', 'force_approve metadata distinct from human_gate; non-gate waiting_input isolated', async () => {
        const ws = makeTempDir('comb-b2-15-');
        try {
          await createPipeline(baseUrl, {
            id: 'b2-fa',
            name: 'B2 FA',
            purpose: 'custom',
            defaultMaxRounds: 1,
            defaultAutoFinalFix: false,
            requiresDeliverableFiles: false,
            steps: [
              { id: 'w', name: 'W', stepType: 'work', agentId: 'b2-work', bindingMode: 'fixed', promptTemplate: '{{input}}' },
              { id: 'a', name: 'A', stepType: 'audit', agentId: 'b2-aud-rej-then-ok', bindingMode: 'fixed', promptTemplate: '{{prev_output}}' },
            ],
          });
          const s = await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'b2-fa', input: 'x', workspaceDir: ws }) });
          const rf = await waitForStatus(baseUrl, s.data.run.id, 'review_failed');
          const fa = await apiJson(baseUrl, `/api/runs/${rf.id}/takeover`, { method: 'POST', body: JSON.stringify({ action: 'approve', note: 'OVERRIDE_OK' }) });
          assert.equal(fa.status, 200);
          const done = (await apiJson(baseUrl, `/api/runs/${rf.id}`)).data.run;
          assert.equal(done.forceApproved, true);
          assert.ok(done.forceApprovedAt);
          assert.equal(done.forceApprovedBy, 'local-user');

          // Non-gate waiting_input (clipboard_relay)
          await apiJson(baseUrl, '/api/agents', {
            method: 'POST',
            body: JSON.stringify({ id: 'b2-clip', name: 'Clip', role: '开发者', adapter: 'clipboard_relay', systemPrompt: '', config: {} }),
          });
          await createPipeline(baseUrl, {
            id: 'b2-clip-wf',
            name: 'Clip WF',
            purpose: 'custom',
            defaultAutoFinalFix: false,
            steps: [{ id: 'w', name: 'W', stepType: 'work', agentId: 'b2-clip', bindingMode: 'fixed', promptTemplate: '{{input}}' }],
          });
          const sc = await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'b2-clip-wf', input: 'clip' }) });
          const clipRunId = sc.data.run.id;
          let pendingTask = null;
          const clipDeadline = Date.now() + 10000;
          while (Date.now() < clipDeadline) {
            const st = (await apiJson(baseUrl, '/api/state')).data;
            pendingTask = (st.pendingTasks || []).find((t) => t.runId === clipRunId);
            if (pendingTask) break;
            await new Promise((r) => setTimeout(r, 120));
          }
          assert.ok(pendingTask, 'clipboard_relay must create a pending manual task');
          const wc = (await apiJson(baseUrl, `/api/runs/${clipRunId}`)).data.run;
          assert.notEqual(wc.waitingSource, 'human_gate', 'clipboard_relay must NOT set waitingSource=human_gate');
          assert.equal(wc.humanGate, undefined, 'clipboard_relay must NOT create a humanGate record');
          await apiJson(baseUrl, `/api/runs/${wc.id}/abort`, { method: 'POST' });
        } finally {
          rmDirSafe(ws);
        }
      });

      // B2-24 (no reject edge 400)
      await runCase('B2-24-no-edge', 'reject without reject edge returns 400 without mutating pending gate', async () => {
        const ws = makeTempDir('comb-b2-24ne-');
        try {
          const s = await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'b2-seq', input: 'x', workspaceDir: ws }) });
          const w = await waitForStatus(baseUrl, s.data.run.id, 'waiting_input');
          const r = await apiJson(baseUrl, `/api/runs/${w.id}/gates/${w.humanGate.gateId}/decide`, { method: 'POST', body: JSON.stringify({ action: 'reject', note: 'NO' }) });
          assert.equal(r.status, 400);
          assert.equal(r.data.code, 'gate_reject_not_supported');
          const after = (await apiJson(baseUrl, `/api/runs/${w.id}`)).data.run;
          assert.equal(after.humanGate.status, 'pending');
          assert.equal(after.stateRevision, w.stateRevision);
          await apiJson(baseUrl, `/api/runs/${w.id}/gates/${w.humanGate.gateId}/decide`, { method: 'POST', body: JSON.stringify({ action: 'abort' }) });
        } finally {
          rmDirSafe(ws);
        }
      });

      // B2-12, B2-14, B2-17, B2-19, B2-24 (decision_recorded reject), B2-25 (revoke)
      await runCase('B2-12-14-17-19-24', 'real Hub kill/restart recovery for pending, decision_recorded approve/reject, revoke, and in-flight abort', async () => {
        const rData = makeTempDir('comb-b2-crash-data-');
        const rWs = makeTempDir('comb-b2-crash-ws-');
        const rCtrl = makeTempDir('comb-b2-crash-ctrl-');
        const lockFlag = path.join(rCtrl, 'hold.flag');
        const crashLog = path.join(rCtrl, 'crash.log');
        let h = spawnHub(rData);
        try {
          let u = await waitForUrl(h);
          await setMockCliAgent(u, 'c-work', 'CWork', '开发者', `const fs=require('fs'),p=require('path'); fs.appendFileSync(${JSON.stringify(crashLog)}, 'WORK\\n'); fs.writeFileSync(p.join(process.cwd(),'file.txt'),'BASE_V1'); console.log('WORK_OK');`);
          await setMockCliAgent(u, 'c-hold', 'CHold', '开发者', `const fs=require('fs'); fs.appendFileSync(${JSON.stringify(crashLog)}, 'HOLD_START\\n'); const t=setInterval(()=>{ if(!fs.existsSync(${JSON.stringify(lockFlag)})){ clearInterval(t); console.log('HOLD_DONE'); } }, 100);`);
          await setMockCliAgent(u, 'c-ntf', 'CNtf', '通知', `const fs=require('fs'); fs.appendFileSync(${JSON.stringify(crashLog)}, 'NTF\\n'); console.log('NTF_OK');`);
          await createPipeline(u, {
            id: 'c-hold-wf', name: 'Hold', purpose: 'custom', defaultAutoFinalFix: false, requiresDeliverableFiles: false,
            steps: [{ id: 'h', name: 'Hold', stepType: 'work', agentId: 'c-hold', bindingMode: 'fixed', promptTemplate: 'hold' }],
          });
          await createPipeline(u, {
            id: 'c-gate-wf', name: 'CGate', purpose: 'custom', defaultMaxRounds: 3, defaultAutoFinalFix: false, requiresDeliverableFiles: false,
            steps: [
              { id: 'w', name: 'W', stepType: 'work', agentId: 'c-work', bindingMode: 'fixed', promptTemplate: '{{input}}' },
              { id: 'g', name: 'G', stepType: 'human_gate', promptTemplate: '', loopTargetStepId: 'w', maxRounds: 3 },
              { id: 'n', name: 'N', stepType: 'notify', agentId: 'c-ntf', bindingMode: 'fixed', promptTemplate: '{{prev_output}}' },
            ],
          });

          // B2-12: restart while pending preserves baselineSnapshotId & gateId
          const s12 = await apiJson(u, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'c-gate-wf', input: '12', workspaceDir: rWs }) });
          const w12 = await waitForStatus(u, s12.data.run.id, 'waiting_input');
          const origGate12 = w12.humanGate.gateId;
          const origBase12 = w12.baselineSnapshotId;
          await stopHub(h);
          h = spawnHub(rData);
          u = await waitForUrl(h);
          const after12 = (await apiJson(u, `/api/runs/${w12.id}`)).data.run;
          assert.equal(after12.status, 'waiting_input');
          assert.equal(after12.humanGate.gateId, origGate12);
          assert.equal(after12.baselineSnapshotId, origBase12);

          // B2-14: lock held by c-hold -> decide(approve) stays decision_recorded -> decide(abort) beats it (200)
          fs.writeFileSync(lockFlag, '1', 'utf8');
          await apiJson(u, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'c-hold-wf', input: 'hold', workspaceDir: rWs }) });
          await new Promise((r) => setTimeout(r, 500));
          const dec14 = await apiJson(u, `/api/runs/${w12.id}/gates/${origGate12}/decide`, { method: 'POST', body: JSON.stringify({ action: 'approve', note: 'WAIT_LOCK' }) });
          assert.equal(dec14.status, 202);
          const ab14 = await apiJson(u, `/api/runs/${w12.id}/gates/${origGate12}/decide`, { method: 'POST', body: JSON.stringify({ action: 'abort' }) });
          assert.equal(ab14.status, 200);
          assert.equal(ab14.data.gateStatus, 'aborted');
          fs.unlinkSync(lockFlag);
          await new Promise((r) => setTimeout(r, 600));

          // B2-25 revoke: lock held -> decide(approve) stays decision_recorded -> revoke -> subsequent approve 409 gate_revoked
          const sRev = await apiJson(u, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'c-gate-wf', input: 'rev', workspaceDir: rWs }) });
          const wRev = await waitForStatus(u, sRev.data.run.id, 'waiting_input');
          fs.writeFileSync(lockFlag, '1', 'utf8');
          await apiJson(u, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'c-hold-wf', input: 'hold2', workspaceDir: rWs }) });
          await new Promise((r) => setTimeout(r, 500));
          await apiJson(u, `/api/runs/${wRev.id}/gates/${wRev.humanGate.gateId}/decide`, { method: 'POST', body: JSON.stringify({ action: 'approve', note: 'R' }) });
          const revOk = await apiJson(u, `/api/runs/${wRev.id}/gates/${wRev.humanGate.gateId}/revoke`, { method: 'POST', body: JSON.stringify({ revokedBy: 'admin' }) });
          assert.equal(revOk.status, 200);
          const afterRev = await apiJson(u, `/api/runs/${wRev.id}/gates/${wRev.humanGate.gateId}/decide`, { method: 'POST', body: JSON.stringify({ action: 'approve', note: 'R' }) });
          assert.equal(afterRev.status, 409);
          assert.equal(afterRev.data.code, 'gate_revoked');
          fs.unlinkSync(lockFlag);
          await new Promise((r) => setTimeout(r, 600));

          // B2-17: decision_recorded(approve) crash & restart with unchanged files -> dispatches NTF once
          fs.writeFileSync(crashLog, '', 'utf8');
          const s17 = await apiJson(u, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'c-gate-wf', input: '17', workspaceDir: rWs }) });
          const w17 = await waitForStatus(u, s17.data.run.id, 'waiting_input');
          fs.writeFileSync(lockFlag, '1', 'utf8');
          await apiJson(u, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'c-hold-wf', input: 'hold3', workspaceDir: rWs }) });
          await new Promise((r) => setTimeout(r, 500));
          await apiJson(u, `/api/runs/${w17.id}/gates/${w17.humanGate.gateId}/decide`, { method: 'POST', body: JSON.stringify({ action: 'approve', note: 'GO17' }) });
          await stopHub(h);
          if (fs.existsSync(lockFlag)) fs.unlinkSync(lockFlag);
          h = spawnHub(rData);
          u = await waitForUrl(h);
          const d17 = await waitForStatus(u, w17.id, 'completed');
          assert.equal(d17.status, 'completed');
          assert.equal(fs.readFileSync(crashLog, 'utf8').split(/\r?\n/).filter((l) => l === 'NTF').length, 1);

          // B2-19: decision_recorded(approve) crash -> mutate file while down -> restart invalidates!
          fs.writeFileSync(crashLog, '', 'utf8');
          const s19 = await apiJson(u, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'c-gate-wf', input: '19', workspaceDir: rWs }) });
          const w19 = await waitForStatus(u, s19.data.run.id, 'waiting_input');
          fs.writeFileSync(lockFlag, '1', 'utf8');
          await apiJson(u, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'c-hold-wf', input: 'hold4', workspaceDir: rWs }) });
          await new Promise((r) => setTimeout(r, 500));
          await apiJson(u, `/api/runs/${w19.id}/gates/${w19.humanGate.gateId}/decide`, { method: 'POST', body: JSON.stringify({ action: 'approve', note: 'GO19' }) });
          await stopHub(h);
          if (fs.existsSync(lockFlag)) fs.unlinkSync(lockFlag);
          fs.writeFileSync(path.join(rWs, 'file.txt'), 'DOWNTIME_TAMPER', 'utf8');
          h = spawnHub(rData);
          u = await waitForUrl(h);
          const d19 = await waitForStatus(u, w19.id, 'review_failed');
          assert.equal(d19.humanGate.status, 'invalidated');
          assert.equal(fs.readFileSync(crashLog, 'utf8').split(/\r?\n/).filter((l) => l === 'NTF').length, 0);

          // B2-24: decision_recorded(reject) blocks concurrent approve (409 decision_conflict) & survives restart consuming round ONCE
          const s24 = await apiJson(u, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'c-gate-wf', input: '24', workspaceDir: rWs }) });
          const w24 = await waitForStatus(u, s24.data.run.id, 'waiting_input');
          fs.writeFileSync(lockFlag, '1', 'utf8');
          await apiJson(u, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'c-hold-wf', input: 'hold5', workspaceDir: rWs }) });
          await new Promise((r) => setTimeout(r, 500));
          const rej24 = await apiJson(u, `/api/runs/${w24.id}/gates/${w24.humanGate.gateId}/decide`, { method: 'POST', body: JSON.stringify({ action: 'reject', note: 'FIX24' }) });
          assert.equal(rej24.status, 202);
          const appRace = await apiJson(u, `/api/runs/${w24.id}/gates/${w24.humanGate.gateId}/decide`, { method: 'POST', body: JSON.stringify({ action: 'approve', note: 'RACE' }) });
          assert.equal(appRace.status, 409);
          assert.equal(appRace.data.code, 'decision_conflict');
          await stopHub(h);
          if (fs.existsSync(lockFlag)) fs.unlinkSync(lockFlag);
          h = spawnHub(rData);
          u = await waitForUrl(h);
          const w24b = await waitForStatus(u, w24.id, 'waiting_input');
          assert.equal(w24b.round, 2, 'Reject must deduct round budget EXACTLY once across crash/restart');
          assert.notEqual(w24b.humanGate.gateId, w24.humanGate.gateId);
        } finally {
          await stopHub(h);
          rmDirSafe(rData);
          rmDirSafe(rWs);
          rmDirSafe(rCtrl);
        }
      });

      // B2-22: Window #7 dispatched crash -> interrupted_unknown_outcome, NEVER auto-resent
      await runCase('B2-22', 'dispatched external CLI killed -> restart marks failed interrupted_unknown_outcome, no auto-resend', async () => {
        const d = makeTempDir('comb-b2-22-data-');
        const ws = makeTempDir('comb-b2-22-ws-');
        const marker = path.join(ws, 'dispatched.log');
        let h = spawnHub(d);
        try {
          let u = await waitForUrl(h);
          await setMockCliAgent(u, 'd-hang', 'DHang', '开发者', `const fs=require('fs'); fs.appendFileSync(${JSON.stringify(marker)}, 'SENT\\n'); setInterval(()=>{}, 1000);`);
          await createPipeline(u, {
            id: 'd-hang-wf', name: 'Hang', purpose: 'custom', defaultAutoFinalFix: false,
            steps: [{ id: 's', name: 'S', stepType: 'work', agentId: 'd-hang', bindingMode: 'fixed', promptTemplate: 'go' }],
          });
          const s = await apiJson(u, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'd-hang-wf', input: 'x', workspaceDir: ws }) });
          const deadline = Date.now() + 10000;
          while (Date.now() < deadline && !fs.existsSync(marker)) {
            await new Promise((r) => setTimeout(r, 100));
          }
          assert.ok(fs.existsSync(marker), 'Mock CLI must have started and written marker');
          await stopHub(h);
          h = spawnHub(d);
          u = await waitForUrl(h);
          const after = (await apiJson(u, `/api/runs/${s.data.run.id}`)).data.run;
          assert.equal(after.status, 'failed');
          assert.ok((after.error || '').includes('interrupted_unknown_outcome'), `Expected interrupted_unknown_outcome, got: ${after.error}`);
          await new Promise((r) => setTimeout(r, 600));
          assert.equal(fs.readFileSync(marker, 'utf8').trim().split(/\r?\n/).length, 1, 'MUST NEVER auto-resend after Window #7 crash');
        } finally {
          await stopHub(h);
          rmDirSafe(d);
          rmDirSafe(ws);
        }
      });

      // B2-23a & B2-23b: Window #6 committed + preparing (verifiedBeforeDispatch=false) restart & continue_stage
      await runCase('B2-23a-23b', 'Window #6 re-verifies before first downstream dispatch (pass unchanged, block mutated/missing baseline)', async () => {
        const d = makeTempDir('comb-b2-23-data-');
        const ws = makeTempDir('comb-b2-23-ws-');
        const log23 = path.join(ws, 'l23.log');
        let h = spawnHub(d);
        try {
          let u = await waitForUrl(h);
          await setMockCliAgent(u, 'w23', 'W23', '开发者', `const fs=require('fs'),p=require('path'); fs.writeFileSync(p.join(process.cwd(),'art23.txt'),'GOOD_23'); console.log('W23_OK');`);
          await setMockCliAgent(u, 'n23', 'N23', '通知', `const fs=require('fs'); fs.appendFileSync(${JSON.stringify(log23)}, 'N23\\n'); console.log('N23_OK');`);
          await createPipeline(u, {
            id: 'p23-wf', name: 'P23', purpose: 'custom', defaultAutoFinalFix: false, requiresDeliverableFiles: false,
            steps: [
              { id: 'w', name: 'W', stepType: 'work', agentId: 'w23', bindingMode: 'fixed', promptTemplate: '{{input}}' },
              { id: 'g', name: 'G', stepType: 'human_gate', promptTemplate: '' },
              { id: 'n', name: 'N', stepType: 'notify', agentId: 'n23', bindingMode: 'fixed', promptTemplate: '{{prev_output}}' },
            ],
          });

          // 23a: Create run -> enter gate -> simulate crash right at committed+preparing (verifiedBeforeDispatch=false) -> restart with UNCHANGED files -> runs N23 once!
          const sA = await apiJson(u, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p23-wf', input: 'a', workspaceDir: ws }) });
          const wA = await waitForStatus(u, sA.data.run.id, 'waiting_input');
          await stopHub(h);
          const runPathA = path.join(d, 'runs', `${wA.id}.json`);
          const recA = JSON.parse(fs.readFileSync(runPathA, 'utf8'));
          recA.humanGate.status = 'committed';
          recA.humanGate.nextStepId = 'n';
          recA.humanGate.decision = { gateId: recA.humanGate.gateId, action: 'approve', note: 'OK', decidedBy: 'local-user', decidedAt: new Date().toISOString() };
          recA.waitingSource = undefined;
          recA.status = 'running';
          recA.currentStepId = 'n';
          recA.continuationState.currentStepId = 'n';
          recA.continuationState.stepPhase = 'preparing';
          recA.continuationState.approvedGateBasisRef = {
            gateId: recA.humanGate.gateId,
            stepId: 'g',
            fileDigest: recA.humanGate.artifactBasis.fileDigest,
            baselineSnapshotId: recA.humanGate.artifactBasis.baselineSnapshotId,
            baselineDigest: recA.humanGate.artifactBasis.baselineDigest,
            verifiedBeforeDispatch: false,
          };
          fs.writeFileSync(runPathA, JSON.stringify(recA, null, 2));
          h = spawnHub(d);
          u = await waitForUrl(h);
          const dA = await waitForStatus(u, wA.id, 'completed');
          assert.equal(dA.status, 'completed');
          assert.equal(fs.readFileSync(log23, 'utf8').trim().split(/\r?\n/).filter((x) => x === 'N23').length, 1);

          // 23b: Same Window #6 state, but file mutated while stopped -> restart BLOCKS dispatch & continue_stage CANNOT bypass!
          fs.writeFileSync(log23, '', 'utf8');
          const sB = await apiJson(u, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p23-wf', input: 'b', workspaceDir: ws }) });
          const wB = await waitForStatus(u, sB.data.run.id, 'waiting_input');
          await stopHub(h);
          const runPathB = path.join(d, 'runs', `${wB.id}.json`);
          const recB = JSON.parse(fs.readFileSync(runPathB, 'utf8'));
          recB.humanGate.status = 'committed';
          recB.humanGate.nextStepId = 'n';
          recB.humanGate.decision = { gateId: recB.humanGate.gateId, action: 'approve', note: 'OK', decidedBy: 'local-user', decidedAt: new Date().toISOString() };
          recB.waitingSource = undefined;
          recB.status = 'running';
          recB.currentStepId = 'n';
          recB.continuationState.currentStepId = 'n';
          recB.continuationState.stepPhase = 'preparing';
          recB.continuationState.approvedGateBasisRef = {
            gateId: recB.humanGate.gateId,
            stepId: 'g',
            fileDigest: recB.humanGate.artifactBasis.fileDigest,
            baselineSnapshotId: recB.humanGate.artifactBasis.baselineSnapshotId,
            baselineDigest: recB.humanGate.artifactBasis.baselineDigest,
            verifiedBeforeDispatch: false,
          };
          fs.writeFileSync(runPathB, JSON.stringify(recB, null, 2));
          fs.writeFileSync(path.join(ws, 'art23.txt'), 'MUTATED_WINDOW6', 'utf8');
          h = spawnHub(d);
          u = await waitForUrl(h);
          const dB = await waitForStatus(u, wB.id, 'review_failed');
          assert.ok(dB.humanGate.postCommitVerificationFailed, 'Window #6 mutation must set postCommitVerificationFailed');
          assert.equal(fs.readFileSync(log23, 'utf8').trim(), '', 'Downstream N23 MUST NOT dispatch on Window #6 mutation');
          // Attempt continue_stage on a failed Window #6 run -> must remain blocked!
          const contB = await apiJson(u, `/api/runs/${wB.id}/retry`, { method: 'POST', body: JSON.stringify({ mode: 'continue_stage' }) });
          assert.equal(contB.status, 201);
          const contEnd = await waitForStatus(u, contB.data.run.id, ['completed', 'review_failed', 'failed', 'waiting_input']);
          assert.equal(fs.readFileSync(log23, 'utf8').trim(), '', 'continue_stage must NOT bypass Window #6 check');
          assert.ok(contEnd.status === 'review_failed' || contEnd.status === 'waiting_input');
        } finally {
          await stopHub(h);
          rmDirSafe(d);
          rmDirSafe(ws);
        }
      });

      // B2-26: baselines/ produces zero fake tasks; soft-delete keeps baseline; permanent delete removes unreferenced baseline
      await runCase('B2-26', 'baselines/ isolated from runs/, soft-delete retains baseline, permanent delete cleans up', async () => {
        const d = makeTempDir('comb-b2-26-data-');
        const ws = makeTempDir('comb-b2-26-ws-');
        let h = spawnHub(d);
        try {
          let u = await waitForUrl(h);
          await setMockCliAgent(u, 'w26', 'W26', '开发者', `console.log('W26_OK')`);
          await createPipeline(u, {
            id: 'p26-wf', name: 'P26', purpose: 'custom', defaultAutoFinalFix: false, requiresDeliverableFiles: false,
            steps: [
              { id: 'w', name: 'W', stepType: 'work', agentId: 'w26', bindingMode: 'fixed', promptTemplate: '{{input}}' },
              { id: 'g', name: 'G', stepType: 'human_gate', promptTemplate: '' },
            ],
          });
          const s = await apiJson(u, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p26-wf', input: 'x', workspaceDir: ws }) });
          const w = await waitForStatus(u, s.data.run.id, 'waiting_input');
          const basePath = path.join(d, 'baselines', `${w.baselineSnapshotId}.json`);
          assert.ok(fs.existsSync(basePath), 'Baseline manifest must exist in <dataDir>/baselines/');
          assert.ok(!fs.existsSync(path.join(d, 'runs', `${w.baselineSnapshotId}.baseline.json`)), 'Baseline must NOT be stored under runs/');

          // Restart -> zero fake runs
          await stopHub(h);
          h = spawnHub(d);
          u = await waitForUrl(h);
          const runsAfter = (await apiJson(u, '/api/runs')).data.runs;
          assert.equal(runsAfter.length, 1, 'Restart must NOT fabricate fake runs from baselines/');

          // Abort -> soft-delete retains baseline -> permanent delete removes baseline
          await apiJson(u, `/api/runs/${w.id}/gates/${w.humanGate.gateId}/decide`, { method: 'POST', body: JSON.stringify({ action: 'abort' }) });
          await waitForStatus(u, w.id, 'aborted');
          await apiJson(u, `/api/runs/${w.id}`, { method: 'DELETE' });
          assert.ok(fs.existsSync(basePath), 'Soft delete must preserve baseline manifest');
          const pDel = await apiJson(u, `/api/runs/${w.id}?permanent=true&confirmed=true`, { method: 'DELETE' });
          assert.equal(pDel.status, 200);
          assert.ok(!fs.existsSync(basePath), 'Permanent delete must clean up unreferenced baseline manifest');
        } finally {
          await stopHub(h);
          rmDirSafe(d);
          rmDirSafe(ws);
        }
      });

      // B2-27: Window #8 tail completed, intermediate dev completed -> human_gate, reject committed+preparing rework, and >500 runs decision_recorded scan
      await runCase('B2-27', 'Window #8 tail completed, intermediate completed, reject rework resume, and >500 runs recovery', async () => {
        const d = makeTempDir('comb-b2-27-data-');
        const ws = makeTempDir('comb-b2-27-ws-');
        const log27 = path.join(ws, 'calls27.log');
        const ctrlDir = makeTempDir('comb-b2-27-ctrl-');
        const ctrlLog = path.join(ctrlDir, 'calls.log');
        let h = spawnHub(d);
        try {
          let u = await waitForUrl(h);
          await setMockCliAgent(
            u,
            'r27-dev',
            'R27Dev',
            '开发者',
            `const fs=require('fs'),p=require('path'); let s=''; process.stdin.on('data',c=>s+=c); process.stdin.on('end',()=>{ fs.appendFileSync(${JSON.stringify(ctrlLog)}, 'DEV:'+(s.includes('REJ27')?'R2':'R1')+'\\n'); fs.writeFileSync(p.join(process.cwd(),'art27.txt'),'V1'); console.log('DEV27_OUT'); });`
          );
          await setMockCliAgent(
            u,
            'r27-tail',
            'R27Tail',
            '通知',
            `const fs=require('fs'); let s=''; process.stdin.on('data',c=>s+=c); process.stdin.on('end',()=>{ fs.appendFileSync(${JSON.stringify(ctrlLog)}, 'TAIL:'+(s.includes('APP27')?'OK':'NO')+'\\n'); console.log('TAIL27_OUT'); });`
          );
          await createPipeline(u, {
            id: 'r27-wf',
            name: 'R27',
            purpose: 'custom',
            defaultMaxRounds: 2,
            defaultAutoFinalFix: false,
            requiresDeliverableFiles: false,
            steps: [
              { id: 'dev', name: 'Dev', stepType: 'work', agentId: 'r27-dev', bindingMode: 'fixed', promptTemplate: '{{input}} {{prev_output}}' },
              { id: 'gate', name: 'Gate', stepType: 'human_gate', promptTemplate: '', loopTargetStepId: 'dev', maxRounds: 2 },
              { id: 'tail', name: 'Tail', stepType: 'notify', agentId: 'r27-tail', bindingMode: 'fixed', promptTemplate: '{{prev_output}}' },
            ],
          });

          // 1) Window #8: tail step persisted completed before run.status='completed' -> restart completes WITHOUT re-running any step
          const sW8 = await apiJson(u, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'r27-wf', input: 'w8', workspaceDir: ws }) });
          const wW8 = await waitForStatus(u, sW8.data.run.id, 'waiting_input');
          await apiJson(u, `/api/runs/${wW8.id}/gates/${wW8.humanGate.gateId}/decide`, { method: 'POST', body: JSON.stringify({ action: 'approve', note: 'APP27' }) });
          await waitForStatus(u, wW8.id, 'completed');
          await stopHub(h);
          const pW8 = path.join(d, 'runs', `${wW8.id}.json`);
          const recW8 = JSON.parse(fs.readFileSync(pW8, 'utf8'));
          recW8.status = 'running';
          recW8.currentStepId = 'tail';
          recW8.continuationState.currentStepId = 'tail';
          recW8.continuationState.stepPhase = 'completed';
          fs.writeFileSync(pW8, JSON.stringify(recW8, null, 2));
          fs.writeFileSync(ctrlLog, '', 'utf8');

          // 2) Intermediate dev completed -> restart advances to gate WITHOUT re-running dev
          const recUp = structuredClone(recW8);
          recUp.id = 'run_b227_upstream';
          recUp.status = 'running';
          recUp.currentStepId = 'dev';
          recUp.humanGate = undefined;
          recUp.humanGateHistory = undefined;
          recUp.waitingSource = undefined;
          recUp.continuationState.currentStepId = 'dev';
          recUp.continuationState.stepPhase = 'completed';
          recUp.continuationState.approvedGateBasisRef = undefined;
          fs.writeFileSync(path.join(d, 'runs', `${recUp.id}.json`), JSON.stringify(recUp, null, 2));

          // 3) Reject committed + preparing (round=2, loop_back) -> restart runs dev round 2 with reject note and re-enters gate
          const recRew = structuredClone(recW8);
          recRew.id = 'run_b227_rework';
          recRew.status = 'running';
          recRew.round = 2;
          recRew.currentStepId = 'dev';
          recRew.waitingSource = undefined;
          recRew.humanGate = { ...recW8.humanGate, gateId: 'gate_old_rej', status: 'committed', decision: { gateId: 'gate_old_rej', action: 'reject', note: 'REJ27', decidedBy: 'local-user', decidedAt: new Date().toISOString(), roundConsumed: true } };
          recRew.continuationState.currentRound = 2;
          recRew.continuationState.currentStepId = 'dev';
          recRew.continuationState.entryTransition = 'loop_back';
          recRew.continuationState.actualPrevStepId = 'gate';
          recRew.continuationState.stepPhase = 'preparing';
          recRew.continuationState.approvedGateBasisRef = undefined;
          recRew.continuationState.prevOutput = { stepId: 'gate', round: 1, content: '【人工确认退回（local-user）】REJ27', sourceRunId: recRew.id, recordedAt: new Date().toISOString() };
          fs.writeFileSync(path.join(d, 'runs', `${recRew.id}.json`), JSON.stringify(recRew, null, 2));

          // 4) >500 newer completed runs hiding an older decision_recorded run
          const sRec = structuredClone(wW8);
          sRec.id = 'run_b227_old_rec';
          sRec.status = 'waiting_input';
          sRec.waitingSource = 'human_gate';
          sRec.updatedAt = new Date(Date.now() - 60_000).toISOString();
          sRec.humanGate = {
            ...wW8.humanGate,
            gateId: 'gate_old_rec',
            status: 'decision_recorded',
            decision: { gateId: 'gate_old_rec', action: 'approve', note: 'APP27', decidedBy: 'local-user', decidedAt: new Date().toISOString(), roundConsumed: false },
          };
          fs.writeFileSync(path.join(d, 'runs', `${sRec.id}.json`), JSON.stringify(sRec, null, 2));
          for (let i = 0; i < 502; i++) {
            const uid = `run_pad_${String(i).padStart(4, '0')}`;
            const ts = new Date(Date.now() + 5000 + i).toISOString();
            fs.writeFileSync(path.join(d, 'runs', `${uid}.json`), JSON.stringify({
              id: uid, title: 'pad', input: 'pad', pipelineId: 'r27-wf', pipelineName: 'R27',
              status: 'completed', updatedAt: ts, createdAt: ts, round: 1, maxRounds: 2,
              logs: [], messages: [], sessions: {}, nodeExecutions: [], roundSnapshots: [],
            }));
          }

          h = spawnHub(d);
          u = await waitForUrl(h);
          assert.equal((await waitForStatus(u, wW8.id, 'completed')).status, 'completed', 'Window #8 tail completed must finalize completed');
          const upDone = await waitForStatus(u, recUp.id, 'waiting_input');
          assert.equal(upDone.humanGate.status, 'pending', 'Intermediate dev completed must advance to human_gate');
          const rewDone = await waitForStatus(u, recRew.id, 'waiting_input');
          assert.equal(rewDone.round, 2, 'Reject rework must resume round 2');
          assert.notEqual(rewDone.humanGate.gateId, 'gate_old_rej');
          const oldRecDone = await waitForStatus(u, sRec.id, 'completed');
          assert.equal(oldRecDone.status, 'completed', 'Older decision_recorded hidden behind 502 runs must still recover');
          const lines = fs.readFileSync(ctrlLog, 'utf8').trim().split(/\r?\n/).filter(Boolean);
          assert.deepEqual(lines.sort(), ['DEV:R2', 'TAIL:OK'], `Expected only rework DEV:R2 and old_rec TAIL:OK, got ${lines}`);
        } finally {
          await stopHub(h);
          rmDirSafe(d);
          rmDirSafe(ws);
          rmDirSafe(ctrlDir);
          void log27;
        }
      });
      // B2-28: Lossless legacy editor round-trip (preserve human_gate promptTemplate, valid optional fields, graph edges & retained defaultMaxFinalFixRounds)
      await runCase('B2-28', 'legacy editor lossless save preserves human_gate promptTemplate, graph edges, and retained final-fix budget', async () => {
        const vm = require('node:vm');
        const { isDeepStrictEqual } = require('node:util');
        const d = makeTempDir('comb-b2-28-data-');
        let h = spawnHub(d);
        try {
          const u = await waitForUrl(h);
          await setMockCliAgent(u, 'e28-dev', 'E28Dev', '开发者', 'console.log("ok")');
          const appSrc = fs.readFileSync(path.join(rootDir, 'web', 'app.js'), 'utf8');
          const start = appSrc.indexOf('state.pipelineEditor = existing', appSrc.indexOf('openPipelineEditorModal(pipelineId = null)'));
          const end = appSrc.indexOf('error:', start);
          const save = appSrc.indexOf('const rawTimeout =', appSrc.indexOf('async savePipelineEditor()'));
          const done = appSrc.indexOf('ed.saving = true;', save);
          assert.ok(start > 0 && end > start && save > end && done > save, 'Legacy editor source anchors must exist');
          const makePayload = new vm.Script(
            'const state={};' + appSrc.slice(start, end) + 'error:""}:null; const ed=state.pipelineEditor;' + appSrc.slice(save, done) + 'JSON.stringify(payload)'
          );
          const gBase = {
            schemaVersion: 1,
            viewport: { x: 12, y: 24, zoom: 1.1 },
            nodes: [
              { id: '__start__', kind: 'start', name: 'Start', position: { x: 0, y: 0 } },
              { id: 'dev', kind: 'work', name: 'Dev', position: { x: 200, y: 0 }, agentId: 'e28-dev', bindingMode: 'fixed', promptTemplate: '{{input}}' },
              { id: 'gate', kind: 'human_gate', name: 'Gate', position: { x: 400, y: 0 }, promptTemplate: '确认这次交付物' },
              { id: '__end__', kind: 'end', name: 'End', position: { x: 600, y: 0 } },
            ],
            edges: [
              { id: 'e0', source: '__start__', sourcePort: 'out', target: 'dev', targetPort: 'in' },
              { id: 'e1', source: 'dev', sourcePort: 'out', target: 'gate', targetPort: 'in' },
              { id: 'e2', source: 'gate', sourcePort: 'approve', target: '__end__', targetPort: 'in' },
              { id: 'e3', source: 'gate', sourcePort: 'reject', target: 'dev', targetPort: 'in', maxRounds: 2 },
            ],
          };
          const created = await createPipeline(u, {
            id: 'e28-wf',
            name: 'E28',
            purpose: 'custom',
            defaultMaxRounds: 2,
            defaultAutoFinalFix: false,
            defaultMaxFinalFixRounds: 2,
            graph: gBase,
          });
          const payload = JSON.parse(makePayload.runInNewContext({ existing: structuredClone(created) }, { timeout: 1000 }));
          const upd = await apiJson(u, `/api/pipelines/${created.id}`, { method: 'PUT', body: JSON.stringify(payload) });
          assert.equal(upd.status, 200);
          assert.equal(upd.data.layoutOnly, true, 'Unchanged legacy editor save must stay layoutOnly=true');
          assert.equal(upd.data.pipeline.version, created.version, 'Unchanged save must NOT bump execution version');
          assert.equal(upd.data.pipeline.steps[1].promptTemplate, '确认这次交付物');
          assert.equal(upd.data.pipeline.defaultMaxFinalFixRounds, 2);
          assert.ok(isDeepStrictEqual(upd.data.pipeline.graph, created.graph), 'Graph must stay identical on unchanged save');
        } finally {
          await stopHub(h);
          rmDirSafe(d);
        }
      });
    } finally {
      await stopHub(mainHub);
      rmDirSafe(mainData);
      rmDirSafe(mainWs);
    }

    console.log(`\n[B2] ALL ${results.length} HUMAN_GATE TEST GROUPS PASSED!`);
  } finally {
    rmDirSafe(modDir);
  }
}

main().catch((err) => {
  console.error('[B2] SUITE FAILED:', err);
  process.exit(1);
});
