import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';

const rootDir = process.cwd();
const bundlePath = path.join(rootDir, 'dist', 'bundle.cjs');
const cliTarget = process.argv[2];

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function startHub(dataDir) {
  const isExe = cliTarget && /\.(exe)$/i.test(cliTarget);
  const cmd = isExe ? cliTarget : process.execPath;
  const args = isExe
    ? ['--host', '127.0.0.1', '--port', '0', '--data-dir', dataDir, '--no-open']
    : [cliTarget || bundlePath, '--host', '127.0.0.1', '--port', '0', '--data-dir', dataDir, '--no-open'];
  return spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
}

function waitForHubUrl(proc, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`Hub timeout:\n${out}`)), timeoutMs);
    const onData = (c) => {
      out += c.toString('utf8');
      const m = out.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (m) {
        clearTimeout(timer);
        resolve(`http://127.0.0.1:${m[1]}`);
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Hub exited ${code}:\n${out}`));
    });
  });
}

async function stopProc(proc) {
  if (!proc || proc.exitCode !== null) return;
  try { proc.kill('SIGTERM'); } catch {}
  await new Promise((r) => {
    const t = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} r(); }, 3000);
    proc.once('exit', () => { clearTimeout(t); r(); });
  });
}

function startMockServer() {
  const receivedPrompts = [];
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        let parsed = {};
        try { parsed = JSON.parse(body); } catch {}
        const userText = (parsed.messages || []).map((m) => String(m.content || '')).join('\n');
        receivedPrompts.push(userText);

        let reply = 'GENERIC_OK';
        if (userText.includes('BRANCH_A_TAG')) reply = 'OUTPUT_FROM_BRANCH_A';
        else if (userText.includes('BRANCH_B_TAG')) reply = 'OUTPUT_FROM_BRANCH_B';
        else if (userText.includes('SUMMARY_TAG')) reply = `SUMMARY_GOT:${userText.includes('OUTPUT_FROM_BRANCH_A') && userText.includes('OUTPUT_FROM_BRANCH_B')}`;
        else if (userText.includes('COND_GEN_TRUE')) reply = 'GO_TRUE_PAYLOAD';
        else if (userText.includes('COND_GEN_FALSE')) reply = 'GO_FALSE_PAYLOAD';
        else if (userText.includes('PATH_YES_TAG')) reply = 'TOOK_YES_PATH';
        else if (userText.includes('PATH_NO_TAG')) reply = 'TOOK_NO_PATH';

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'chatcmpl-p23',
            model: 'gpt-4o-mini',
            choices: [{ message: { role: 'assistant', content: reply } }],
            usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
          })
        );
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({
        url: `http://127.0.0.1:${port}/v1`,
        receivedPrompts,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

async function waitForRunDone(url, runId, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const r = await fetch(`${url}/api/runs/${encodeURIComponent(runId)}`);
    const d = await r.json();
    const run = d.run || d;
    if (['completed', 'failed', 'review_failed', 'aborted'].includes(run.status)) {
      return run;
    }
    await new Promise((res) => setTimeout(res, 120));
  }
  throw new Error(`Run ${runId} did not finish in time`);
}

async function run() {
  const mock = await startMockServer();
  const dataDir = makeTempDir('comb-p22-p23-');
  let proc;
  let ws;
  try {
    proc = startHub(dataDir);
    const url = await waitForHubUrl(proc);
    const wsUrl = url.replace(/^http/, 'ws') + '/ws/ui';
    const nodeStatusEvents = [];
    ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.event === 'node:status') nodeStatusEvents.push(msg.payload);
      } catch {}
    });

    await fetch(`${url}/api/agents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'mock-api',
        name: 'Mock API',
        adapter: 'api',
        role: 'developer',
        config: { apiFormat: 'openai', apiBaseUrl: mock.url, apiKey: 'sk-fake-test-p23', model: 'gpt-4o-mini' },
      }),
    });

    // 1. Reject concurrent writable branches in compile-graph
    const badGraph = {
      schemaVersion: 1,
      nodes: [
        { id: 'start', kind: 'start', position: { x: 0, y: 0 } },
        { id: 'fork', kind: 'parallel_fork', name: 'Fork', position: { x: 100, y: 0 }, joinStrategy: 'all_settled' },
        { id: 'wa', kind: 'work', name: 'Write A', agentId: 'mock-api', position: { x: 250, y: -60 }, readOnly: false },
        { id: 'wb', kind: 'work', name: 'Write B', agentId: 'mock-api', position: { x: 250, y: 60 }, readOnly: false },
        { id: 'join', kind: 'parallel_join', name: 'Join', position: { x: 400, y: 0 } },
        { id: 'end', kind: 'end', position: { x: 520, y: 0 } },
      ],
      edges: [
        { id: 'e1', source: 'start', sourcePort: 'out', target: 'fork', targetPort: 'in' },
        { id: 'e2', source: 'fork', sourcePort: 'out', target: 'wa', targetPort: 'in' },
        { id: 'e3', source: 'fork', sourcePort: 'out', target: 'wb', targetPort: 'in' },
        { id: 'e4', source: 'wa', sourcePort: 'out', target: 'join', targetPort: 'in' },
        { id: 'e5', source: 'wb', sourcePort: 'out', target: 'join', targetPort: 'in' },
        { id: 'e6', source: 'join', sourcePort: 'out', target: 'end', targetPort: 'in' },
      ],
    };
    const badRes = await fetch(`${url}/api/pipelines/compile-graph`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ graph: badGraph }),
    });
    const badData = await badRes.json();
    assert.equal(badRes.status, 400);
    assert.ok((badData.errors || []).join(' ').includes('并行分支安全限制'), JSON.stringify(badData));
    console.log('  PASS  P2.3 compile-graph rejects concurrent writable parallel branches');

    // 2. Parallel fork/join read-only execution + P2.2 node:status + observability usage
    const parGraph = {
      schemaVersion: 1,
      nodes: [
        { id: 'start', kind: 'start', position: { x: 0, y: 0 } },
        { id: 'fork', kind: 'parallel_fork', name: 'Fork', position: { x: 100, y: 0 }, joinStrategy: 'all_settled', maxConcurrency: 2 },
        { id: 'branch_a', kind: 'work', name: 'Branch A', agentId: 'mock-api', promptTemplate: 'BRANCH_A_TAG {{input}}', position: { x: 250, y: -60 }, readOnly: true },
        { id: 'branch_b', kind: 'work', name: 'Branch B', agentId: 'mock-api', promptTemplate: 'BRANCH_B_TAG {{input}}', position: { x: 250, y: 60 }, readOnly: true },
        { id: 'join', kind: 'parallel_join', name: 'Join', position: { x: 400, y: 0 } },
        { id: 'summary', kind: 'notify', name: 'Summary', agentId: 'mock-api', promptTemplate: 'SUMMARY_TAG\n{{step.branch_a.output}}\n{{step.branch_b.output}}', position: { x: 540, y: 0 }, readOnly: true },
        { id: 'end', kind: 'end', position: { x: 680, y: 0 } },
      ],
      edges: [
        { id: 'e1', source: 'start', sourcePort: 'out', target: 'fork', targetPort: 'in' },
        { id: 'e2', source: 'fork', sourcePort: 'out', target: 'branch_a', targetPort: 'in' },
        { id: 'e3', source: 'fork', sourcePort: 'out', target: 'branch_b', targetPort: 'in' },
        { id: 'e4', source: 'branch_a', sourcePort: 'out', target: 'join', targetPort: 'in' },
        { id: 'e5', source: 'branch_b', sourcePort: 'out', target: 'join', targetPort: 'in' },
        { id: 'e6', source: 'join', sourcePort: 'out', target: 'summary', targetPort: 'in' },
        { id: 'e7', source: 'summary', sourcePort: 'out', target: 'end', targetPort: 'in' },
      ],
    };
    const savePar = await fetch(`${url}/api/pipelines`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'par-demo', name: 'Parallel Demo', description: 'P2.3', graph: parGraph }),
    });
    assert.ok(savePar.status === 200 || savePar.status === 201, await savePar.text());

    const startPar = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pipelineId: 'par-demo', input: 'hello parallel' }),
    });
    const parRunData = await startPar.json();
    const parRun = await waitForRunDone(url, parRunData.run?.id || parRunData.id);
    assert.equal(parRun.status, 'completed', JSON.stringify(parRun));
    assert.equal(parRun.finalOutput, 'SUMMARY_GOT:true');
    assert.ok(nodeStatusEvents.some((e) => e.stepId === 'branch_a' && e.status === 'completed'));
    assert.ok(nodeStatusEvents.some((e) => e.stepId === 'branch_b' && e.status === 'completed'));
    assert.ok(nodeStatusEvents.some((e) => e.stepId === 'summary' && e.status === 'completed'));
    console.log('  PASS  P2.3 parallel fork/join + {{step.<branch>.output}} + P2.2 node:status WS events');

    // 3. Condition branching true & false paths without fall-through
    const condGraph = {
      schemaVersion: 1,
      nodes: [
        { id: 'start', kind: 'start', position: { x: 0, y: 0 } },
        { id: 'gen', kind: 'work', name: 'Gen', agentId: 'mock-api', promptTemplate: '{{input}}', position: { x: 120, y: 0 }, readOnly: true },
        { id: 'cond', kind: 'condition', name: 'Check', position: { x: 260, y: 0 }, conditionField: 'prev_output_contains', conditionValue: 'GO_TRUE' },
        { id: 'path_yes', kind: 'notify', name: 'Yes', agentId: 'mock-api', promptTemplate: 'PATH_YES_TAG', position: { x: 420, y: -50 }, readOnly: true },
        { id: 'path_no', kind: 'notify', name: 'No', agentId: 'mock-api', promptTemplate: 'PATH_NO_TAG', position: { x: 420, y: 50 }, readOnly: true },
        { id: 'end', kind: 'end', position: { x: 560, y: 0 } },
      ],
      edges: [
        { id: 'c1', source: 'start', sourcePort: 'out', target: 'gen', targetPort: 'in' },
        { id: 'c2', source: 'gen', sourcePort: 'out', target: 'cond', targetPort: 'in' },
        { id: 'c3', source: 'cond', sourcePort: 'true', target: 'path_yes', targetPort: 'in' },
        { id: 'c4', source: 'cond', sourcePort: 'false', target: 'path_no', targetPort: 'in' },
        { id: 'c5', source: 'path_yes', sourcePort: 'out', target: 'end', targetPort: 'in' },
        { id: 'c6', source: 'path_no', sourcePort: 'out', target: 'end', targetPort: 'in' },
      ],
    };
    const saveCond = await fetch(`${url}/api/pipelines`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'cond-demo', name: 'Cond Demo', description: 'P2.3', graph: condGraph }),
    });
    assert.ok(saveCond.status === 200 || saveCond.status === 201, await saveCond.text());

    const rTrueStart = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pipelineId: 'cond-demo', input: 'COND_GEN_TRUE' }),
    });
    const rTrue = await waitForRunDone(url, (await rTrueStart.json()).run?.id);
    assert.equal(rTrue.status, 'completed');
    assert.equal(rTrue.finalOutput, 'TOOK_YES_PATH');
    assert.ok(!rTrue.messages.some((m) => m.stepId === 'path_no'), 'TRUE run must not fall through to path_no');

    const rFalseStart = await fetch(`${url}/api/runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pipelineId: 'cond-demo', input: 'COND_GEN_FALSE' }),
    });
    const rFalse = await waitForRunDone(url, (await rFalseStart.json()).run?.id);
    assert.equal(rFalse.status, 'completed');
    assert.equal(rFalse.finalOutput, 'TOOK_NO_PATH');
    assert.ok(!rFalse.messages.some((m) => m.stepId === 'path_yes'), 'FALSE run must not execute path_yes');
    console.log('  PASS  P2.3 condition branching routes cleanly without fall-through');

    // 4. Observability usage aggregation reflects real token counts
    const usageRes = await fetch(`${url}/api/observability/usage`);
    const usage = await usageRes.json();
    assert.equal(usageRes.status, 200);
    assert.ok(usage.totals.completedRuns >= 3);
    assert.ok(usage.totals.totalTokens >= 120, `Expected tokens >= 120, got ${usage.totals.totalTokens}`);
    assert.ok(usage.totals.estimatedCostUsd > 0);
    console.log(`  PASS  Observability aggregates runs=${usage.totals.completedRuns} tokens=${usage.totals.totalTokens} cost=$${usage.totals.estimatedCostUsd}`);

    console.log('\np22-p23-observability: 4/4 PASSED');
  } finally {
    try { ws?.close(); } catch {}
    await stopProc(proc);
    await mock.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('FAILED:', err);
  process.exit(1);
});
