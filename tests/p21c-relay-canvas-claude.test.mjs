/**
 * P2.1-C Integration Test Suite:
 *  - Shared-file relay protocol (file_relay + unified handoffs + REST + --relay-cli + atomic receipts)
 *  - Claude Code CLI adapter mock (cliPreset: 'claude', clean env, permission mode, JSON/text fallback, role swap)
 *  - Anthropic Claude API adapter mock HTTP (/v1/messages, x-api-key, anthropic-version, BYOK & secret redaction)
 *  - MCP non-Gemini neutral branding ("外部客户端控制")
 *  - All 4 workflow canvas presets compile-graph & save/reload round-trip
 *
 * Uses isolated temp AI_COMBAZATION_DATA_DIR & ephemeral ports. Zero paid models.
 * Does NOT touch 18765, 18800, --mcp-stdio, or ~/.ai-combazation.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const bundlePath = path.join(rootDir, 'dist', 'bundle.cjs');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL ${name}: ${err && err.stack ? err.stack : err}`);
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
  return spawn(process.execPath, [bundlePath, '--port', '0', '--data-dir', dataDir, '--no-open'], {
    cwd: rootDir,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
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

async function waitUntil(fn, label, timeoutMs = 12000, intervalMs = 120) {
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

async function runRelayCli(args) {
  const { stdout } = await execFileAsync(process.execPath, [bundlePath, '--relay-cli', ...args], {
    cwd: rootDir,
    windowsHide: true,
    timeout: 15000,
  });
  return JSON.parse(stdout.trim());
}

async function main() {
  if (!fs.existsSync(bundlePath)) {
    throw new Error(`Missing bundle at ${bundlePath}. Run npm.cmd run build:exe:v2 first.`);
  }

  // ------------------------------------------------------------------
  // 1. Shared-file relay protocol (REST + --relay-cli + reject/rework/approve + guards)
  // ------------------------------------------------------------------
  await test('file_relay end-to-end reject->rework->approve, guards, idempotency, secret block', async () => {
    const dataDir = makeTempDir('comb-p21c-relay-');
    const wsDir = makeTempDir('comb-p21c-ws-');
    const proc = spawnHub(dataDir);
    try {
      const baseUrl = await waitForUrl(proc);

      const devRes = await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'relay-dev',
          name: '接力开发',
          role: '开发工程师',
          adapter: 'file_relay',
          config: { cliTimeoutSec: 60 },
        }),
      });
      assert.ok(devRes.status === 200 || devRes.status === 201, `create relay-dev: ${JSON.stringify(devRes.data)}`);

      const audRes = await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'relay-aud',
          name: '接力审计',
          role: '代码审计员',
          adapter: 'file_relay',
          config: { cliTimeoutSec: 60 },
        }),
      });
      assert.ok(audRes.status === 200 || audRes.status === 201, `create relay-aud: ${JSON.stringify(audRes.data)}`);

      const guideRes = await apiJson(baseUrl, '/api/agents/relay-dev/relay-guide');
      assert.equal(guideRes.status, 200);
      assert.ok(String(guideRes.data.commands?.claim || '').includes('--relay-cli claim'));

      const plRes = await apiJson(baseUrl, '/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          name: 'P2.1-C 双接力闭环',
          purpose: 'code_dev',
          defaultMaxRounds: 3,
          steps: [
            {
              id: 'dev',
              name: '开发实现',
              stepType: 'work',
              agentId: 'relay-dev',
              bindingMode: 'fixed',
              promptTemplate: '需求: {{input}}',
            },
            {
              id: 'audit',
              name: '复验审计',
              stepType: 'audit',
              agentId: 'relay-aud',
              bindingMode: 'fixed',
              maxRounds: 3,
              loopTargetStepId: 'dev',
              promptTemplate: '审查: {{prev_output}}',
            },
          ],
        }),
      });
      assert.ok(plRes.status === 200 || plRes.status === 201, `create pipeline: ${JSON.stringify(plRes.data)}`);

      const runRes = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: plRes.data.pipeline.id,
          input: '实现共享文件接力示例',
          workspaceDir: wsDir,
          maxRounds: 3,
        }),
      });
      assert.ok(runRes.status === 201 || runRes.status === 200, `start run: ${JSON.stringify(runRes.data)}`);
      const runId = runRes.data.run.id;

      // Wait until dev handoff is waiting_client (and strictly waitingSource === 'file_relay')
      const devWait = await waitUntil(async () => {
        const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(runId)}`);
        const run = r.data.run || r.data;
        if (run.status === 'waiting_input' && run.waitingSource === 'file_relay') {
          const ho = (run.handoffs || []).find((h) => h.toAgentId === 'relay-dev' && ['waiting_client', 'ready'].includes(h.status));
          if (ho) return { run, ho };
        }
        return null;
      }, 'dev file_relay waiting');

      assert.equal(devWait.run.waitingSource, 'file_relay');
      assert.ok(!devWait.run.humanGate, 'must NOT populate humanGate when waiting on file_relay');
      assert.ok(devWait.run.relayBoardPath && fs.existsSync(devWait.run.relayBoardPath), '协作.md must exist on disk');

      // Secret check: reject payload containing fake API key (400)
      const secretRes = await apiJson(
        baseUrl,
        `/api/relays/${encodeURIComponent(runId)}/handoffs/${encodeURIComponent(devWait.ho.handoffId)}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({
            agentId: 'relay-dev',
            expectedRev: devWait.ho.rev,
            content: 'leak sk-1234567890abcdefghijklmnop',
            status: 'submitted',
          }),
        }
      );
      assert.equal(secretRes.status, 400, 'secret-like payload must be rejected with 400');

      // Forged agentId check (403)
      const forgedRes = await apiJson(
        baseUrl,
        `/api/relays/${encodeURIComponent(runId)}/handoffs/${encodeURIComponent(devWait.ho.handoffId)}/claim`,
        {
          method: 'POST',
          body: JSON.stringify({ agentId: 'evil-agent', expectedRev: devWait.ho.rev }),
        }
      );
      assert.equal(forgedRes.status, 403, 'forged agentId must be rejected with 403');

      // --relay-cli status + heartbeat + claim
      const cliStatus = await runRelayCli(['status', '--hub', baseUrl, '--agent', 'relay-dev']);
      assert.ok(Array.isArray(cliStatus.items) && cliStatus.items.some((x) => x.runId === runId));

      const cliHb = await runRelayCli([
        'heartbeat', '--hub', baseUrl, '--agent', 'relay-dev',
        '--run', runId, '--handoff', devWait.ho.handoffId,
      ]);
      assert.equal(cliHb.ok, true);

      const cliClaim = await runRelayCli([
        'claim', '--hub', baseUrl, '--agent', 'relay-dev',
        '--run', runId, '--handoff', devWait.ho.handoffId,
        '--rev', String(devWait.ho.rev),
      ]);
      assert.equal(cliClaim.ok, true);
      const claimedRev = cliClaim.handoff.rev;

      // Concurrent claim returns 409
      const dupClaim = await apiJson(
        baseUrl,
        `/api/relays/${encodeURIComponent(runId)}/handoffs/${encodeURIComponent(devWait.ho.handoffId)}/claim`,
        {
          method: 'POST',
          body: JSON.stringify({ agentId: 'relay-dev', expectedRev: devWait.ho.rev }),
        }
      );
      assert.equal(dupClaim.status, 409, 'concurrent/stale claim must return 409');

      // Stale rev submit returns 409
      const staleSub = await apiJson(
        baseUrl,
        `/api/relays/${encodeURIComponent(runId)}/handoffs/${encodeURIComponent(devWait.ho.handoffId)}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({
            agentId: 'relay-dev',
            expectedRev: devWait.ho.rev,
            content: 'stale submit',
            status: 'submitted',
          }),
        }
      );
      assert.equal(staleSub.status, 409, 'stale rev submit must return 409');

      // Legitimate submit via --relay-cli
      const devSubmit = await runRelayCli([
        'submit', '--hub', baseUrl, '--agent', 'relay-dev',
        '--run', runId, '--handoff', devWait.ho.handoffId,
        '--rev', String(claimedRev),
        '--note', 'DEV_V1_DONE',
      ]);
      assert.equal(devSubmit.ok, true);

      // Idempotent duplicate submit returns 200 idempotent:true
      const idemRes = await apiJson(
        baseUrl,
        `/api/relays/${encodeURIComponent(runId)}/handoffs/${encodeURIComponent(devWait.ho.handoffId)}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({
            agentId: 'relay-dev',
            expectedRev: devSubmit.handoff.rev,
            content: 'DEV_V1_DONE',
            status: 'submitted',
          }),
        }
      );
      assert.equal(idemRes.status, 200);
      assert.equal(idemRes.data.idempotent, true, 'identical duplicate submit must be idempotent');

      // Conflicting submit returns 409
      const conflictRes = await apiJson(
        baseUrl,
        `/api/relays/${encodeURIComponent(runId)}/handoffs/${encodeURIComponent(devWait.ho.handoffId)}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({
            agentId: 'relay-dev',
            expectedRev: devSubmit.handoff.rev,
            content: 'DIFFERENT_PAYLOAD_CONFLICT',
            status: 'submitted',
          }),
        }
      );
      assert.equal(conflictRes.status, 409, 'conflicting duplicate submit must return 409');

      // Wait for audit handoff round 1 -> REJECT
      const audWait1 = await waitUntil(async () => {
        const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(runId)}`);
        const run = r.data.run || r.data;
        const ho = (run.handoffs || []).find((h) => h.toAgentId === 'relay-aud' && ['waiting_client', 'ready'].includes(h.status));
        return ho ? { run, ho } : null;
      }, 'audit1 waiting');

      const audClaim1 = await apiJson(
        baseUrl,
        `/api/relays/${encodeURIComponent(runId)}/handoffs/${encodeURIComponent(audWait1.ho.handoffId)}/claim`,
        { method: 'POST', body: JSON.stringify({ agentId: 'relay-aud', expectedRev: audWait1.ho.rev }) }
      );
      assert.equal(audClaim1.status, 200);

      const audReject = await apiJson(
        baseUrl,
        `/api/relays/${encodeURIComponent(runId)}/handoffs/${encodeURIComponent(audWait1.ho.handoffId)}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({
            agentId: 'relay-aud',
            expectedRev: audClaim1.data.handoff.rev,
            content: '[VERDICT: REJECT] 请补充错误处理',
            verdict: 'REJECT',
            status: 'submitted',
          }),
        }
      );
      assert.equal(audReject.status, 200);

      // Wait for dev rework round 2 -> submit via atomic receipt drop (also verify .tmp ignored & bad json quarantined!)
      const devWait2 = await waitUntil(async () => {
        const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(runId)}`);
        const run = r.data.run || r.data;
        const ho = [...(run.handoffs || [])].reverse().find(
          (h) => h.toAgentId === 'relay-dev' && h.round === 2 && ['waiting_client', 'ready', 'returned'].includes(h.status)
        );
        return ho ? { run, ho } : null;
      }, 'dev2 rework waiting');

      const relayDir = path.dirname(devWait2.run.relayBoardPath);
      const receiptsDir = path.join(relayDir, 'receipts');
      const rejectedDir = path.join(relayDir, 'rejected');
      fs.mkdirSync(receiptsDir, { recursive: true });

      // 1) .tmp file must be ignored
      const tmpFile = path.join(receiptsDir, `receipt-${devWait2.ho.handoffId}.json.tmp`);
      fs.writeFileSync(tmpFile, '{not finished yet', 'utf8');
      await new Promise((r) => setTimeout(r, 600));
      assert.ok(fs.existsSync(tmpFile), '.tmp file must be ignored');

      // 2) malformed json receipt must be quarantined to rejected/
      const targetReceipt = path.join(receiptsDir, `receipt-${devWait2.ho.handoffId}.json`);
      fs.writeFileSync(targetReceipt, '{invalid-json', 'utf8');
      await waitUntil(() => {
        if (!fs.existsSync(rejectedDir)) return false;
        return fs.readdirSync(rejectedDir).some((f) => f.includes(devWait2.ho.handoffId));
      }, 'malformed receipt quarantined to rejected/');

      // 3) atomic rename of valid receipt completes round 2 dev
      const claim2 = await apiJson(
        baseUrl,
        `/api/relays/${encodeURIComponent(runId)}/handoffs/${encodeURIComponent(devWait2.ho.handoffId)}/claim`,
        { method: 'POST', body: JSON.stringify({ agentId: 'relay-dev', expectedRev: devWait2.ho.rev }) }
      );
      assert.equal(claim2.status, 200);
      const staged = path.join(receiptsDir, `receipt-${devWait2.ho.handoffId}.json.tmp`);
      fs.writeFileSync(
        staged,
        JSON.stringify({
          runId,
          handoffId: devWait2.ho.handoffId,
          agentId: 'relay-dev',
          rev: claim2.data.handoff.rev,
          content: 'DEV_V2_FIXED',
          status: 'submitted',
        }),
        'utf8'
      );
      fs.renameSync(staged, targetReceipt);

      // Simulate real file change in workspace before final APPROVE so gatekeeper passes
      fs.writeFileSync(path.join(wsDir, 'relay-demo.txt'), 'DEV_V2_FIXED\n', 'utf8');

      // Wait for audit round 2 -> APPROVE
      const audWait2 = await waitUntil(async () => {
        const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(runId)}`);
        const run = r.data.run || r.data;
        const ho = [...(run.handoffs || [])].reverse().find(
          (h) => h.toAgentId === 'relay-aud' && h.round === 2 && ['waiting_client', 'ready'].includes(h.status)
        );
        return ho ? { run, ho } : null;
      }, 'audit2 waiting');

      const audClaim2 = await apiJson(
        baseUrl,
        `/api/relays/${encodeURIComponent(runId)}/handoffs/${encodeURIComponent(audWait2.ho.handoffId)}/claim`,
        { method: 'POST', body: JSON.stringify({ agentId: 'relay-aud', expectedRev: audWait2.ho.rev }) }
      );
      assert.equal(audClaim2.status, 200);
      const audApprove = await apiJson(
        baseUrl,
        `/api/relays/${encodeURIComponent(runId)}/handoffs/${encodeURIComponent(audWait2.ho.handoffId)}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({
            agentId: 'relay-aud',
            expectedRev: audClaim2.data.handoff.rev,
            content: '[VERDICT: APPROVE] 全部复验通过',
            verdict: 'APPROVE',
            status: 'submitted',
          }),
        }
      );
      assert.equal(audApprove.status, 200);

      let lastSeenStatus = '';
      const finalRun = await waitUntil(async () => {
        const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(runId)}`);
        const run = r.data.run || r.data;
        lastSeenStatus = `${run.status} err=${run.error || ''} round=${run.round}`;
        return run.status === 'completed' ? run : null;
      }, `run completed (last=${lastSeenStatus})`);
      assert.equal(finalRun.status, 'completed');
      assert.equal(finalRun.round, 2);
      assert.ok(finalRun.handoffs.length >= 4);
    } finally {
      await stopHub(proc);
      rmDirSafe(dataDir);
      rmDirSafe(wsDir);
    }
  });

  // ------------------------------------------------------------------
  // 2. Crash recovery while working vs waiting_client + quota_exhausted + abort
  // ------------------------------------------------------------------
  await test('file_relay crash recovery, quota_exhausted stop, and abort', async () => {
    const dataDir = makeTempDir('comb-p21c-crash-');
    const wsDir = makeTempDir('comb-p21c-cws-');
    let proc = spawnHub(dataDir);
    try {
      let baseUrl = await waitForUrl(proc);
      await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({ id: 'relay-a', name: '接力A', adapter: 'file_relay', config: { cliTimeoutSec: 60 } }),
      });
      const plRes = await apiJson(baseUrl, '/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          name: '单步接力',
          purpose: 'custom',
          steps: [{ id: 's1', name: '接力步骤', stepType: 'work', agentId: 'relay-a', bindingMode: 'fixed', promptTemplate: '{{input}}' }],
        }),
      });
      const startRun = async (input) => {
        const res = await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({ pipelineId: plRes.data.pipeline.id, input, workspaceDir: wsDir }),
        });
        return res.data.run.id;
      };

      // A) quota_exhausted stops run honestly
      const qRunId = await startRun('quota test');
      const qWait = await waitUntil(async () => {
        const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(qRunId)}`);
        const run = r.data.run || r.data;
        const ho = (run.handoffs || [])[0];
        return run.status === 'waiting_input' && ho ? { run, ho } : null;
      }, 'quota wait');
      const qClaim = await apiJson(
        baseUrl,
        `/api/relays/${encodeURIComponent(qRunId)}/handoffs/${encodeURIComponent(qWait.ho.handoffId)}/claim`,
        { method: 'POST', body: JSON.stringify({ agentId: 'relay-a', expectedRev: qWait.ho.rev }) }
      );
      await apiJson(
        baseUrl,
        `/api/relays/${encodeURIComponent(qRunId)}/handoffs/${encodeURIComponent(qWait.ho.handoffId)}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({
            agentId: 'relay-a',
            expectedRev: qClaim.data.handoff.rev,
            content: '外部账号额度耗尽',
            status: 'quota_exhausted',
          }),
        }
      );
      const qDone = await waitUntil(async () => {
        const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(qRunId)}`);
        const run = r.data.run || r.data;
        return run.status === 'failed' || run.status === 'review_failed' ? run : null;
      }, 'quota run failed');
      assert.ok(qDone.status === 'failed' || qDone.status === 'review_failed');

      // B) abort while waiting_client
      const aRunId = await startRun('abort test');
      await waitUntil(async () => {
        const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(aRunId)}`);
        return (r.data.run || r.data).status === 'waiting_input';
      }, 'abort wait');
      await apiJson(baseUrl, `/api/runs/${encodeURIComponent(aRunId)}/abort`, {
        method: 'POST',
        body: '{}',
      });
      const aDone = await waitUntil(async () => {
        const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(aRunId)}`);
        const run = r.data.run || r.data;
        return run.status === 'aborted' ? run : null;
      }, 'run aborted');
      assert.equal(aDone.status, 'aborted');

      // C) Crash while working -> restart marks failed/interrupted_unknown_outcome; waiting_client survives
      const wRunId = await startRun('working crash test');
      const wWait = await waitUntil(async () => {
        const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(wRunId)}`);
        const run = r.data.run || r.data;
        const ho = (run.handoffs || [])[0];
        return run.status === 'waiting_input' && ho ? { run, ho } : null;
      }, 'working wait');
      await apiJson(
        baseUrl,
        `/api/relays/${encodeURIComponent(wRunId)}/handoffs/${encodeURIComponent(wWait.ho.handoffId)}/claim`,
        { method: 'POST', body: JSON.stringify({ agentId: 'relay-a', expectedRev: wWait.ho.rev }) }
      );

      await stopHub(proc);
      proc = spawnHub(dataDir);
      baseUrl = await waitForUrl(proc);

      const afterRestart = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(wRunId)}`);
      const wRunAfter = afterRestart.data.run || afterRestart.data;
      assert.equal(wRunAfter.status, 'failed', `expected working file_relay run failed after restart, got ${wRunAfter.status}`);
      assert.ok(String(wRunAfter.error || '').includes('interrupted_unknown_outcome'), `expected interrupted_unknown_outcome in error, got: ${wRunAfter.error}`);
    } finally {
      await stopHub(proc);
      rmDirSafe(dataDir);
      rmDirSafe(wsDir);
    }
  });

  // ------------------------------------------------------------------
  // 3. Claude Code CLI adapter mock (flags, clean env, permission mode, role swap)
  // ------------------------------------------------------------------
  await test('Claude Code CLI mock passes flags, strips AI_COMBAZATION_*, parses JSON & text fallback', async () => {
    const dataDir = makeTempDir('comb-p21c-claude-cli-');
    const wsDir = makeTempDir('comb-p21c-ccli-ws-');
    const mockDir = makeTempDir('comb-p21c-mock-');
    const captureJson = path.join(mockDir, 'capture.json');
    const mockScript = path.join(mockDir, 'mock-claude.cjs');
    const wrapperCmd = path.join(mockDir, process.platform === 'win32' ? 'mock-claude.cmd' : 'mock-claude.sh');

    fs.writeFileSync(
      mockScript,
      `const fs = require('node:fs');
const args = process.argv.slice(2);
let stdin = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (stdin += c));
process.stdin.on('end', () => {
  const leaked = Object.keys(process.env).filter((k) => /^AI_COMBAZATION_/i.test(k));
  const rec = { args, stdin, leaked };
  fs.appendFileSync(${JSON.stringify(captureJson)}, JSON.stringify(rec) + '\\n', 'utf8');
  if (stdin.includes('PLAIN_TEXT_FALLBACK')) {
    process.stdout.write('PLAIN_CLAUDE_OK\\n');
  } else {
    process.stdout.write(JSON.stringify({ type: 'result', result: 'CLAUDE_JSON_OK', session_id: 'sess-mock-1' }) + '\\n');
  }
});
`,
      'utf8'
    );
    if (process.platform === 'win32') {
      fs.writeFileSync(wrapperCmd, `@echo off\r\n"${process.execPath}" "${mockScript}" %*\r\n`, 'utf8');
    } else {
      fs.writeFileSync(wrapperCmd, `#!/bin/sh\nexec "${process.execPath}" "${mockScript}" "$@"\n`, 'utf8');
      fs.chmodSync(wrapperCmd, 0o755);
    }

    const proc = spawnHub(dataDir);
    try {
      const baseUrl = await waitForUrl(proc);
      const agRes = await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'claude-mock',
          name: 'Claude 模拟终端',
          role: '架构师',
          adapter: 'cli',
          config: {
            cliPreset: 'claude',
            cliCommand: wrapperCmd,
            cliModel: 'claude-sonnet-4-5',
            claudePermissionMode: 'plan',
            cliTimeoutSec: 30,
          },
        }),
      });
      assert.ok(agRes.status === 200 || agRes.status === 201);

      const plRes = await apiJson(baseUrl, '/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Claude CLI Test',
          purpose: 'custom',
          steps: [{ id: 's1', name: 'Claude 审查', stepType: 'work', agentId: 'claude-mock', bindingMode: 'fixed', promptTemplate: '{{input}}' }],
        }),
      });
      const run1 = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: plRes.data.pipeline.id, input: 'JSON_MODE_TEST', workspaceDir: wsDir }),
      });
      const done1 = await waitUntil(async () => {
        const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(run1.data.run.id)}`);
        const run = r.data.run || r.data;
        return run.status === 'completed' || run.status === 'failed' ? run : null;
      }, 'claude cli run1');
      assert.equal(done1.status, 'completed', `run1 error: ${JSON.stringify(done1.errorInfo)}`);
      assert.ok((done1.messages || []).some((m) => String(m.content).includes('CLAUDE_JSON_OK')));

      const run2 = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: plRes.data.pipeline.id, input: 'PLAIN_TEXT_FALLBACK', workspaceDir: wsDir }),
      });
      const done2 = await waitUntil(async () => {
        const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(run2.data.run.id)}`);
        const run = r.data.run || r.data;
        return run.status === 'completed' || run.status === 'failed' ? run : null;
      }, 'claude cli run2');
      assert.equal(done2.status, 'completed', `run2 error: ${JSON.stringify(done2.errorInfo)}`);
      assert.ok((done2.messages || []).some((m) => String(m.content).includes('PLAIN_CLAUDE_OK')));

      const captures = fs.readFileSync(captureJson, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      assert.ok(captures.length >= 2);
      const args1 = captures[0].args;
      assert.ok(args1.includes('-p'), 'missing -p flag');
      assert.ok(args1.includes('--output-format') && args1.includes('json'), 'missing --output-format json');
      assert.ok(args1.includes('--permission-mode') && args1.includes('plan'), 'missing --permission-mode plan');
      assert.ok(args1.includes('--model') && args1.includes('claude-sonnet-4-5'), 'missing --model');
      assert.equal(captures[0].leaked.length, 0, `AI_COMBAZATION_* leaked: ${captures[0].leaked.join(',')}`);
    } finally {
      await stopHub(proc);
      rmDirSafe(dataDir);
      rmDirSafe(wsDir);
      rmDirSafe(mockDir);
    }
  });

  // ------------------------------------------------------------------
  // 4. Anthropic Claude API mock HTTP (/v1/messages, headers, BYOK, secret redaction)
  // ------------------------------------------------------------------
  await test('Anthropic API adapter calls /v1/messages with x-api-key & anthropic-version and redacts key', async () => {
    const fakeKey = 'sk-ant-mocktest-999999999999999';
    const seen = [];
    const mockServer = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        seen.push({ url: req.url, headers: req.headers, body });
        if (body.includes('FORCE_ERROR_LEAK')) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: `Invalid key ${fakeKey}` } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          model: 'claude-sonnet-4-5',
          content: [{ type: 'text', text: 'ANTHROPIC_MOCK_OK' }],
          usage: { input_tokens: 10, output_tokens: 5 },
        }));
      });
    });
    await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
    const addr = mockServer.address();
    const mockBaseUrl = `http://127.0.0.1:${addr.port}`;

    const dataDir = makeTempDir('comb-p21c-anthropic-');
    const wsDir = makeTempDir('comb-p21c-anth-ws-');
    const proc = spawnHub(dataDir);
    try {
      const baseUrl = await waitForUrl(proc);
      const agRes = await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'claude-api-mock',
          name: 'Claude API 模拟',
          role: '开发工程师',
          adapter: 'api',
          config: {
            apiFormat: 'anthropic',
            apiBaseUrl: mockBaseUrl,
            apiKey: fakeKey,
            model: 'claude-sonnet-4-5',
            apiTimeoutSec: 30,
          },
        }),
      });
      assert.ok(agRes.status === 200 || agRes.status === 201);
      assert.ok(!JSON.stringify(agRes.data).includes(fakeKey), 'API response must NOT expose raw key');

      const plRes = await apiJson(baseUrl, '/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Anthropic API Test',
          purpose: 'custom',
          steps: [{ id: 's1', name: '调用 Claude API', stepType: 'work', agentId: 'claude-api-mock', bindingMode: 'fixed', promptTemplate: '{{input}}' }],
        }),
      });
      const rOk = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: plRes.data.pipeline.id, input: 'hello', workspaceDir: wsDir }),
      });
      const dOk = await waitUntil(async () => {
        const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(rOk.data.run.id)}`);
        const run = r.data.run || r.data;
        return run.status === 'completed' || run.status === 'failed' ? run : null;
      }, 'anthropic ok');
      assert.equal(dOk.status, 'completed', `err: ${JSON.stringify(dOk.errorInfo)}`);
      assert.ok((dOk.messages || []).some((m) => String(m.content).includes('ANTHROPIC_MOCK_OK')));
      assert.equal(seen[0].url, '/v1/messages');
      assert.equal(seen[0].headers['x-api-key'], fakeKey);
      assert.equal(seen[0].headers['anthropic-version'], '2023-06-01');

      const rErr = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: plRes.data.pipeline.id, input: 'FORCE_ERROR_LEAK', workspaceDir: wsDir }),
      });
      const dErr = await waitUntil(async () => {
        const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(rErr.data.run.id)}`);
        const run = r.data.run || r.data;
        return run.status === 'failed' ? run : null;
      }, 'anthropic error redacted');
      assert.ok(!JSON.stringify(dErr).includes(fakeKey), 'error output must redact API key');
    } finally {
      await stopHub(proc);
      mockServer.close();
      rmDirSafe(dataDir);
      rmDirSafe(wsDir);
    }
  });

  // ------------------------------------------------------------------
  // 5. MCP non-Gemini neutral branding + all 4 canvas presets compile-graph round-trip
  // ------------------------------------------------------------------
  await test('MCP non-Gemini neutral display & all 4 canvas presets compile-graph round-trip', async () => {
    const dataDir = makeTempDir('comb-p21c-mcp-canvas-');
    const proc = spawnHub(dataDir);
    try {
      const baseUrl = await waitForUrl(proc);

      // Neutral MCP branding
      const mcpRes = await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'claude-desktop-ext',
          name: 'Claude Desktop 外部',
          role: '架构师',
          adapter: 'mcp',
          config: {},
        }),
      });
      assert.ok(mcpRes.status === 200 || mcpRes.status === 201);
      const stateRes = await apiJson(baseUrl, '/api/state');
      const st = (stateRes.data.statuses || []).find((s) => s.agentId === 'claude-desktop-ext');
      assert.ok(st, 'status entry must exist for MCP agent');
      assert.equal(st.actualModel, '外部客户端控制', `expected neutral model display, got ${st.actualModel}`);

      // Dev member for preset compilation
      await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({ id: 'preset-dev', name: 'Preset Dev', adapter: 'file_relay' }),
      });
      await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({ id: 'preset-aud', name: 'Preset Aud', adapter: 'file_relay' }),
      });

      const presets = [
        {
          name: 'dev_audit',
          graph: {
            schemaVersion: 1,
            viewport: { x: 0, y: 0, zoom: 1 },
            nodes: [
              { id: '__start__', kind: 'start', name: '开始', position: { x: 40, y: 160 } },
              { id: 'dev', kind: 'work', name: '开发', position: { x: 220, y: 160 }, agentId: 'preset-dev', bindingMode: 'role', roleSlot: 'developer', promptTemplate: '{{input}}' },
              { id: 'audit', kind: 'audit', name: '复验', position: { x: 480, y: 160 }, agentId: 'preset-aud', bindingMode: 'role', roleSlot: 'auditor', maxRounds: 3, promptTemplate: '{{prev_output}}' },
              { id: '__end__', kind: 'end', name: '完成', position: { x: 740, y: 160 } },
            ],
            edges: [
              { id: 'e0', source: '__start__', sourcePort: 'out', target: 'dev', targetPort: 'in' },
              { id: 'e1', source: 'dev', sourcePort: 'out', target: 'audit', targetPort: 'in' },
              { id: 'e2', source: 'audit', sourcePort: 'approve', target: '__end__', targetPort: 'in' },
              { id: 'e3', source: 'audit', sourcePort: 'reject', target: 'dev', targetPort: 'in', maxRounds: 3 },
            ],
          },
        },
        {
          name: 'dev_audit_gate',
          graph: {
            schemaVersion: 1,
            viewport: { x: 0, y: 0, zoom: 1 },
            nodes: [
              { id: '__start__', kind: 'start', name: '开始', position: { x: 30, y: 160 } },
              { id: 'dev', kind: 'work', name: '开发', position: { x: 180, y: 160 }, agentId: 'preset-dev', bindingMode: 'role', roleSlot: 'developer', promptTemplate: '{{input}}' },
              { id: 'audit', kind: 'audit', name: '复验', position: { x: 420, y: 160 }, agentId: 'preset-aud', bindingMode: 'role', roleSlot: 'auditor', maxRounds: 3, promptTemplate: '{{prev_output}}' },
              { id: 'gate', kind: 'human_gate', name: '人工确认', position: { x: 660, y: 160 }, maxRounds: 3, promptTemplate: '核查' },
              { id: '__end__', kind: 'end', name: '完成', position: { x: 900, y: 160 } },
            ],
            edges: [
              { id: 'e0', source: '__start__', sourcePort: 'out', target: 'dev', targetPort: 'in' },
              { id: 'e1', source: 'dev', sourcePort: 'out', target: 'audit', targetPort: 'in' },
              { id: 'e2', source: 'audit', sourcePort: 'approve', target: 'gate', targetPort: 'in' },
              { id: 'e3', source: 'audit', sourcePort: 'reject', target: 'dev', targetPort: 'in', maxRounds: 3 },
              { id: 'e4', source: 'gate', sourcePort: 'approve', target: '__end__', targetPort: 'in' },
              { id: 'e5', source: 'gate', sourcePort: 'reject', target: 'dev', targetPort: 'in', maxRounds: 3 },
            ],
          },
        },
        {
          name: 'file_relay_pair',
          graph: {
            schemaVersion: 1,
            viewport: { x: 0, y: 0, zoom: 1 },
            nodes: [
              { id: '__start__', kind: 'start', name: '开始', position: { x: 40, y: 160 } },
              { id: 'dev', kind: 'work', name: '开发', position: { x: 210, y: 160 }, agentId: 'preset-dev', bindingMode: 'fixed', roleSlot: 'developer', promptTemplate: '{{input}}' },
              { id: 'review', kind: 'audit', name: '复验', position: { x: 460, y: 160 }, agentId: 'preset-aud', bindingMode: 'fixed', roleSlot: 'auditor', maxRounds: 3, promptTemplate: '{{prev_output}}' },
              { id: '__end__', kind: 'end', name: '通过', position: { x: 720, y: 160 } },
            ],
            edges: [
              { id: 'e0', source: '__start__', sourcePort: 'out', target: 'dev', targetPort: 'in' },
              { id: 'e1', source: 'dev', sourcePort: 'out', target: 'review', targetPort: 'in' },
              { id: 'e2', source: 'review', sourcePort: 'approve', target: '__end__', targetPort: 'in' },
              { id: 'e3', source: 'review', sourcePort: 'reject', target: 'dev', targetPort: 'in', maxRounds: 3 },
            ],
          },
        },
        {
          name: 'blank_plus_one',
          graph: {
            schemaVersion: 1,
            viewport: { x: 0, y: 0, zoom: 1 },
            nodes: [
              { id: '__start__', kind: 'start', name: '开始', position: { x: 60, y: 180 } },
              { id: 'step1', kind: 'work', name: '单步执行', position: { x: 300, y: 180 }, agentId: 'preset-dev', bindingMode: 'fixed', promptTemplate: '{{input}}' },
              { id: '__end__', kind: 'end', name: '完成', position: { x: 560, y: 180 } },
            ],
            edges: [
              { id: 'e0', source: '__start__', sourcePort: 'out', target: 'step1', targetPort: 'in' },
              { id: 'e1', source: 'step1', sourcePort: 'out', target: '__end__', targetPort: 'in' },
            ],
          },
        },
      ];

      for (const p of presets) {
        const comp = await apiJson(baseUrl, '/api/pipelines/compile-graph', {
          method: 'POST',
          body: JSON.stringify({ graph: p.graph, defaultMaxRounds: 3, validateAgents: true }),
        });
        assert.equal(comp.status, 200, `compile-graph failed for ${p.name}: ${JSON.stringify(comp.data)}`);
        assert.ok(Array.isArray(comp.data.steps) && comp.data.steps.length >= 1);

        const saved = await apiJson(baseUrl, '/api/pipelines', {
          method: 'POST',
          body: JSON.stringify({
            name: `Preset ${p.name}`,
            purpose: 'custom',
            defaultMaxRounds: 3,
            graph: p.graph,
          }),
        });
        assert.ok(saved.status === 200 || saved.status === 201, `save pipeline failed for ${p.name}: ${JSON.stringify(saved.data)}`);
        assert.ok(saved.data.pipeline.graph?.nodes?.length >= 3);
      }
    } finally {
      await stopHub(proc);
      rmDirSafe(dataDir);
    }
  });

  // ------------------------------------------------------------------
  // 6. Claude Desktop / Project .mcp.json auto-write (non-destructive merge, backup, invalid JSON 400)
  // ------------------------------------------------------------------
  await test('Claude Desktop MCP config API merges safely, creates backup, rejects invalid JSON, and supports project .mcp.json', async () => {
    const dataDir = makeTempDir('comb-p21c-claudemcp-');
    const cfgDir = makeTempDir('comb-p21c-cfg-');
    const projDir = makeTempDir('comb-p21c-proj-');
    const cfgPath = path.join(cfgDir, 'claude_desktop_config.json');
    const proc = spawnHub(dataDir);
    try {
      const baseUrl = await waitForUrl(proc);

      const getRes = await apiJson(baseUrl, '/api/clients/claude_desktop/mcp-config?agentId=claude-code-local');
      assert.equal(getRes.status, 200);
      assert.equal(getRes.data.agentId, 'claude-code-local');
      assert.ok(Array.isArray(getRes.data.entry?.args) && getRes.data.entry.args.includes('--no-auto-start'));
      assert.ok(getRes.data.entry.args.includes('--agent') && getRes.data.entry.args.includes('claude-code-local'));

      // Pre-seed existing global config with another server + custom key
      fs.writeFileSync(
        cfgPath,
        JSON.stringify({ theme: 'dark', mcpServers: { other: { command: 'node', args: ['other.js'] } } }, null, 2),
        'utf8'
      );

      const writeGlobal = await apiJson(baseUrl, '/api/clients/claude_desktop/mcp-config', {
        method: 'POST',
        body: JSON.stringify({
          agentId: 'claude-code-local',
          target: 'desktop_global',
          overrideConfigPath: cfgPath,
        }),
      });
      assert.equal(writeGlobal.status, 200, JSON.stringify(writeGlobal.data));
      assert.equal(writeGlobal.data.ok, true);
      assert.ok(writeGlobal.data.backupPath && fs.existsSync(writeGlobal.data.backupPath), 'must create .bak-* backup');

      const merged = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      assert.equal(merged.theme, 'dark', 'must preserve unrelated top-level keys');
      assert.ok(merged.mcpServers.other, 'must preserve other mcpServers');
      assert.ok(merged.mcpServers['ai-combazation'].args.includes('--no-auto-start'));
      assert.ok(merged.mcpServers['ai-combazation'].args.includes('claude-code-local'));

      // Invalid JSON must be rejected with 400 and NEVER overwritten
      fs.writeFileSync(cfgPath, '{broken-json', 'utf8');
      const badRes = await apiJson(baseUrl, '/api/clients/claude_desktop/mcp-config', {
        method: 'POST',
        body: JSON.stringify({
          agentId: 'claude-code-local',
          target: 'desktop_global',
          overrideConfigPath: cfgPath,
        }),
      });
      assert.equal(badRes.status, 400);
      assert.equal(fs.readFileSync(cfgPath, 'utf8'), '{broken-json', 'corrupt file must stay untouched');

      // Project .mcp.json write
      const writeProj = await apiJson(baseUrl, '/api/clients/claude_desktop/mcp-config', {
        method: 'POST',
        body: JSON.stringify({
          agentId: 'claude-code-local',
          target: 'project_mcp',
          projectDir: projDir,
        }),
      });
      assert.equal(writeProj.status, 200, JSON.stringify(writeProj.data));
      const projMcp = path.join(projDir, '.mcp.json');
      assert.ok(fs.existsSync(projMcp));
      const projJson = JSON.parse(fs.readFileSync(projMcp, 'utf8'));
      assert.ok(projJson.mcpServers['ai-combazation'].args.includes('--mcp-stdio'));
      assert.ok(projJson.mcpServers['ai-combazation'].args.includes('--no-auto-start'));

      // Antigravity mcp_config.json safe merge, backup, & invalid JSON rejection
      const agyCfgPath = path.join(path.dirname(cfgPath), 'agy_mcp_config.json');
      fs.writeFileSync(
        agyCfgPath,
        JSON.stringify({ mcpServers: { existingAgy: { command: 'node', args: ['a.js'] } } }, null, 2),
        'utf8'
      );
      const writeAgy = await apiJson(baseUrl, '/api/clients/antigravity/mcp-config', {
        method: 'POST',
        body: JSON.stringify({ agentId: 'gemini-custom-test', overrideConfigPath: agyCfgPath }),
      });
      assert.equal(writeAgy.status, 200, JSON.stringify(writeAgy.data));
      assert.equal(writeAgy.data.ok, true);
      assert.ok(writeAgy.data.backupPath && fs.existsSync(writeAgy.data.backupPath), 'must create .bak-* backup for Antigravity');
      const agyMerged = JSON.parse(fs.readFileSync(agyCfgPath, 'utf8'));
      assert.ok(agyMerged.mcpServers.existingAgy, 'must preserve existing Antigravity mcpServers');
      assert.ok(agyMerged.mcpServers['ai-combazation'].args.includes('--agent'));
      assert.ok(agyMerged.mcpServers['ai-combazation'].args.includes('gemini-custom-test'));

      fs.writeFileSync(agyCfgPath, '[invalid', 'utf8');
      const badAgy = await apiJson(baseUrl, '/api/clients/antigravity/mcp-config', {
        method: 'POST',
        body: JSON.stringify({ agentId: 'gemini-custom-test', overrideConfigPath: agyCfgPath }),
      });
      assert.equal(badAgy.status, 400);
      assert.equal(fs.readFileSync(agyCfgPath, 'utf8'), '[invalid', 'corrupt Antigravity config must stay untouched');
    } finally {
      await stopHub(proc);
      rmDirSafe(dataDir);
      rmDirSafe(cfgDir);
      rmDirSafe(projDir);
    }
  });

  // ------------------------------------------------------------------
  // 7. Regression tests for Codex P2.1-C QA findings:
  //    (a) Pre-claim Hub restart recovery (REST claim+submit & atomic receipt drop)
  //    (b) Already-claimed (working) Hub restart -> honest failed, NEVER auto-resend
  //    (c) Full-payload idempotency (>800 chars diff, verdict/paths/digest diff -> 409)
  //    (d) Strict claim, expectedRev, invalid JSON body/fields, & receipt ownership quarantine
  // ------------------------------------------------------------------
  await test('file_relay restart recovery, full-payload idempotency (>800 chars), strict claim/rev/JSON guards', async () => {
    const setupRelayRun = async () => {
      const dataDir = makeTempDir('comb-p21c-reg-');
      const wsDir = makeTempDir('comb-p21c-regws-');
      const proc = spawnHub(dataDir);
      const baseUrl = await waitForUrl(proc);

      const devRes = await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({ id: 'relay-dev', name: '接力开发', role: '开发工程师', adapter: 'file_relay', config: { cliTimeoutSec: 60 } }),
      });
      assert.ok(devRes.status === 200 || devRes.status === 201);
      const audRes = await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({ id: 'relay-aud', name: '接力审计', role: '代码审计员', adapter: 'file_relay', config: { cliTimeoutSec: 60 } }),
      });
      assert.ok(audRes.status === 200 || audRes.status === 201);

      const plRes = await apiJson(baseUrl, '/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          name: 'P2.1-C 回归流程',
          purpose: 'code_dev',
          defaultMaxRounds: 3,
          steps: [
            { id: 'dev', name: '开发实现', stepType: 'work', agentId: 'relay-dev', bindingMode: 'fixed', promptTemplate: '需求: {{input}}' },
            { id: 'audit', name: '复验审计', stepType: 'audit', agentId: 'relay-aud', bindingMode: 'fixed', maxRounds: 3, loopTargetStepId: 'dev', promptTemplate: '审查: {{prev_output}}' },
          ],
        }),
      });
      assert.ok(plRes.status === 200 || plRes.status === 201);

      const runRes = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: plRes.data.pipeline.id, input: '回归验证', workspaceDir: wsDir, maxRounds: 3 }),
      });
      assert.ok(runRes.status === 200 || runRes.status === 201);
      const runId = runRes.data.run.id;

      const devWait = await waitUntil(async () => {
        const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(runId)}`);
        const run = r.data.run || r.data;
        const ho = (run.handoffs || []).find((h) => h.toAgentId === 'relay-dev' && ['waiting_client', 'ready'].includes(h.status));
        return run.status === 'waiting_input' && run.waitingSource === 'file_relay' && ho ? { run, ho } : null;
      }, 'dev waiting');

      return { dataDir, wsDir, proc, baseUrl, runId, devHo: devWait.ho, boardPath: devWait.run.relayBoardPath };
    };

    // Case A: Pre-claim restart + strict guards + >800 char idempotency/conflict + REST advances once
    let ctx = await setupRelayRun();
    try {
      await stopHub(ctx.proc);
      ctx.proc = spawnHub(ctx.dataDir);
      ctx.baseUrl = await waitForUrl(ctx.proc);

      const urlBase = `/api/relays/${encodeURIComponent(ctx.runId)}/handoffs/${encodeURIComponent(ctx.devHo.handoffId)}`;

      // Invalid JSON body syntax -> 400 (not 500)
      const badJsonRes = await fetch(`${ctx.baseUrl}${urlBase}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{broken',
      });
      assert.equal(badJsonRes.status, 400, 'malformed JSON body must return 400');

      // Non-object JSON body (null / array) -> 400
      for (const literal of ['null', '[]', '"str"', '123']) {
        const nonObj = await fetch(`${ctx.baseUrl}${urlBase}/submit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: literal,
        });
        assert.equal(nonObj.status, 400, `non-object JSON body ${literal} must return 400`);
      }

      // Unclaimed submit without expectedRev -> 400
      const noRev = await apiJson(ctx.baseUrl, `${urlBase}/submit`, {
        method: 'POST',
        body: JSON.stringify({ agentId: 'relay-dev', content: 'premature', status: 'submitted' }),
      });
      assert.equal(noRev.status, 400, 'submit without expectedRev must return 400');

      // Unclaimed submit with valid rev -> 409 (must claim first!)
      const unclaimed = await apiJson(ctx.baseUrl, `${urlBase}/submit`, {
        method: 'POST',
        body: JSON.stringify({ agentId: 'relay-dev', expectedRev: ctx.devHo.rev, content: 'premature', status: 'submitted' }),
      });
      assert.equal(unclaimed.status, 409, 'unclaimed submit must return 409');

      // Invalid expectedRev values -> 400
      for (const badRev of [null, '', '0', false, -1, 1.5, {}]) {
        const badClaim = await apiJson(ctx.baseUrl, `${urlBase}/claim`, {
          method: 'POST',
          body: JSON.stringify({ agentId: 'relay-dev', expectedRev: badRev }),
        });
        assert.equal(badClaim.status, 400, `invalid claim expectedRev=${JSON.stringify(badRev)} must return 400`);
      }

      // Claim without expectedRev -> 400
      const claimNoRev = await apiJson(ctx.baseUrl, `${urlBase}/claim`, {
        method: 'POST',
        body: JSON.stringify({ agentId: 'relay-dev' }),
      });
      assert.equal(claimNoRev.status, 400, 'claim without expectedRev must return 400');

      // Concurrent claims -> exactly one 200, one 409
      const claimPair = await Promise.all([
        apiJson(ctx.baseUrl, `${urlBase}/claim`, { method: 'POST', body: JSON.stringify({ agentId: 'relay-dev', expectedRev: ctx.devHo.rev }) }),
        apiJson(ctx.baseUrl, `${urlBase}/claim`, { method: 'POST', body: JSON.stringify({ agentId: 'relay-dev', expectedRev: ctx.devHo.rev }) }),
      ]);
      const claimStatuses = claimPair.map((x) => x.status).sort();
      assert.deepEqual(claimStatuses, [200, 409], `expected [200,409] claims, got ${claimStatuses}`);
      const claimedRev = claimPair.find((x) => x.status === 200).data.handoff.rev;

      // Invalid field types on submit -> 400
      const badVerdict = await apiJson(ctx.baseUrl, `${urlBase}/submit`, {
        method: 'POST',
        body: JSON.stringify({ agentId: 'relay-dev', expectedRev: claimedRev, content: 'ok', verdict: 'MAYBE', status: 'submitted' }),
      });
      assert.equal(badVerdict.status, 400, 'invalid verdict must return 400');

      const badPaths = await apiJson(ctx.baseUrl, `${urlBase}/submit`, {
        method: 'POST',
        body: JSON.stringify({ agentId: 'relay-dev', expectedRev: claimedRev, content: 'ok', deliverablePaths: 'not-array', status: 'submitted' }),
      });
      assert.equal(badPaths.status, 400, 'non-array deliverablePaths must return 400');

      // Legitimate >800 char submit
      const payloadA = {
        agentId: 'relay-dev',
        expectedRev: claimedRev,
        content: 'a'.repeat(800) + '1',
        status: 'submitted',
        deliverablePaths: ['src/demo.ts'],
        deliverableDigest: 'sha256:aaa',
      };
      const subA = await apiJson(ctx.baseUrl, `${urlBase}/submit`, { method: 'POST', body: JSON.stringify(payloadA) });
      assert.equal(subA.status, 200);

      // Identical retry (with original pre-submit rev AND with post-submit rev) -> 200 idempotent: true
      const retryOrig = await apiJson(ctx.baseUrl, `${urlBase}/submit`, { method: 'POST', body: JSON.stringify(payloadA) });
      assert.equal(retryOrig.status, 200);
      assert.equal(retryOrig.data.idempotent, true, 'identical retry with original rev must be idempotent');

      const retryNewRev = await apiJson(ctx.baseUrl, `${urlBase}/submit`, {
        method: 'POST',
        body: JSON.stringify({ ...payloadA, expectedRev: subA.data.handoff.rev }),
      });
      assert.equal(retryNewRev.status, 200);
      assert.equal(retryNewRev.data.idempotent, true, 'identical retry with post-submit rev must be idempotent');

      // Diff at char 801 -> 409!
      const diff801 = await apiJson(ctx.baseUrl, `${urlBase}/submit`, {
        method: 'POST',
        body: JSON.stringify({ ...payloadA, content: 'a'.repeat(800) + '2' }),
      });
      assert.equal(diff801.status, 409, 'diff at char 801 MUST return 409, never idempotent');

      // Diff in deliverableDigest -> 409!
      const diffDigest = await apiJson(ctx.baseUrl, `${urlBase}/submit`, {
        method: 'POST',
        body: JSON.stringify({ ...payloadA, deliverableDigest: 'sha256:bbb' }),
      });
      assert.equal(diffDigest.status, 409, 'diff in deliverableDigest MUST return 409');

      // Diff in deliverablePaths -> 409!
      const diffPaths = await apiJson(ctx.baseUrl, `${urlBase}/submit`, {
        method: 'POST',
        body: JSON.stringify({ ...payloadA, deliverablePaths: ['src/other.ts'] }),
      });
      assert.equal(diffPaths.status, 409, 'diff in deliverablePaths MUST return 409');

      // Diff in verdict -> 409!
      const diffVerdict = await apiJson(ctx.baseUrl, `${urlBase}/submit`, {
        method: 'POST',
        body: JSON.stringify({ ...payloadA, verdict: 'APPROVE' }),
      });
      assert.equal(diffVerdict.status, 409, 'diff in verdict MUST return 409');

      // Wait until run advances to audit EXACTLY ONCE (same dev handoffId, no duplicate dev nodeExec)
      const audRun = await waitUntil(async () => {
        const r = await apiJson(ctx.baseUrl, `/api/runs/${encodeURIComponent(ctx.runId)}`);
        const run = r.data.run || r.data;
        const audHo = (run.handoffs || []).find((h) => h.toAgentId === 'relay-aud');
        return audHo ? run : null;
      }, 'advance to audit after restart');
      const devHandoffs = audRun.handoffs.filter((h) => h.toAgentId === 'relay-dev');
      assert.equal(devHandoffs.length, 1, 'must reuse original dev handoffId');
      assert.equal(devHandoffs[0].handoffId, ctx.devHo.handoffId);
      const devExecs = audRun.nodeExecutions.filter((e) => e.stepId === 'dev');
      assert.equal(devExecs.length, 1, 'must not duplicate dev nodeExec on restart');
      const dispatchMsgs = audRun.messages.filter((m) => m.metadata?.kind === 'dispatch' && m.stepId === 'dev');
      assert.equal(dispatchMsgs.length, 1, 'must not duplicate dispatch message on restart');

      // Confirm 协作.md / state.json do NOT leak internal submittedContent
      assert.equal(devHandoffs[0].submittedContent, undefined, 'REST must strip internal submittedContent');
      const relayDir = path.dirname(ctx.boardPath);
      const stateText = fs.readFileSync(path.join(relayDir, 'state.json'), 'utf8');
      assert.ok(!stateText.includes('submittedContent'), 'state.json must not contain internal submittedContent');
    } finally {
      await stopHub(ctx.proc);
      rmDirSafe(ctx.dataDir);
      rmDirSafe(ctx.wsDir);
    }

    // Case B: Pre-claim restart + invalid receipt quarantine + atomic valid receipt drop -> advances once
    ctx = await setupRelayRun();
    try {
      await stopHub(ctx.proc);
      ctx.proc = spawnHub(ctx.dataDir);
      ctx.baseUrl = await waitForUrl(ctx.proc);

      const relayDir = path.dirname(ctx.boardPath);
      const receiptsDir = path.join(relayDir, 'receipts');
      const rejectedDir = path.join(relayDir, 'rejected');
      const receiptFile = path.join(receiptsDir, `receipt-${ctx.devHo.handoffId}.json`);

      // JSON literal null must be quarantined without crashing Hub
      fs.writeFileSync(receiptFile, 'null', 'utf8');
      await waitUntil(
        () => fs.existsSync(rejectedDir) && fs.readdirSync(rejectedDir).some((f) => f.includes(ctx.devHo.handoffId)),
        'null receipt quarantined'
      );

      // Missing runId/handoffId receipt must be quarantined
      fs.writeFileSync(receiptFile, JSON.stringify({ agentId: 'relay-dev', rev: 0, content: 'bad' }), 'utf8');
      await waitUntil(
        () => fs.existsSync(rejectedDir) && fs.readdirSync(rejectedDir).filter((f) => f.includes(ctx.devHo.handoffId) && f.endsWith('.json')).length >= 2,
        'missing ids receipt quarantined'
      );

      // Claim then drop valid atomic receipt
      const cl = await apiJson(
        ctx.baseUrl,
        `/api/relays/${encodeURIComponent(ctx.runId)}/handoffs/${encodeURIComponent(ctx.devHo.handoffId)}/claim`,
        { method: 'POST', body: JSON.stringify({ agentId: 'relay-dev', expectedRev: ctx.devHo.rev }) }
      );
      assert.equal(cl.status, 200);
      const staged = `${receiptFile}.tmp`;
      fs.writeFileSync(
        staged,
        JSON.stringify({
          runId: ctx.runId,
          handoffId: ctx.devHo.handoffId,
          agentId: 'relay-dev',
          rev: cl.data.handoff.rev,
          content: 'RECOVERED_BY_RECEIPT_OK',
          status: 'submitted',
        }),
        'utf8'
      );
      fs.renameSync(staged, receiptFile);

      const audRun = await waitUntil(async () => {
        const r = await apiJson(ctx.baseUrl, `/api/runs/${encodeURIComponent(ctx.runId)}`);
        const run = r.data.run || r.data;
        return (run.handoffs || []).some((h) => h.toAgentId === 'relay-aud') ? run : null;
      }, 'advance via atomic receipt after restart');
      assert.equal(audRun.handoffs.filter((h) => h.toAgentId === 'relay-dev').length, 1);
    } finally {
      await stopHub(ctx.proc);
      rmDirSafe(ctx.dataDir);
      rmDirSafe(ctx.wsDir);
    }

    // Case C: Already-claimed (working) Hub restart -> honest failed, NEVER auto-resend
    ctx = await setupRelayRun();
    try {
      const cl = await apiJson(
        ctx.baseUrl,
        `/api/relays/${encodeURIComponent(ctx.runId)}/handoffs/${encodeURIComponent(ctx.devHo.handoffId)}/claim`,
        { method: 'POST', body: JSON.stringify({ agentId: 'relay-dev', expectedRev: ctx.devHo.rev }) }
      );
      assert.equal(cl.status, 200);
      await stopHub(ctx.proc);
      ctx.proc = spawnHub(ctx.dataDir);
      ctx.baseUrl = await waitForUrl(ctx.proc);

      const failedRun = await waitUntil(async () => {
        const r = await apiJson(ctx.baseUrl, `/api/runs/${encodeURIComponent(ctx.runId)}`);
        const run = r.data.run || r.data;
        return run.status === 'failed' ? run : null;
      }, 'working restart marked failed');
      assert.ok(String(failedRun.error || '').includes('interrupted_unknown_outcome'));
      assert.equal(failedRun.handoffs.filter((h) => h.toAgentId === 'relay-dev').length, 1);
    } finally {
      await stopHub(ctx.proc);
      rmDirSafe(ctx.dataDir);
      rmDirSafe(ctx.wsDir);
    }
  });

  console.log(`\nP2.1-C suite finished: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
