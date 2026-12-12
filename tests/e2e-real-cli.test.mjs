import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const rootDir = process.cwd();
const exeName = process.platform === 'win32' ? 'ai-combazation.exe' : 'ai-combazation';
const exePath = path.join(rootDir, 'dist', exeName);

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function waitForUrl(proc, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for Hub URL. Output:\n${buffer}`));
    }, timeoutMs);

    const onData = (chunk) => {
      buffer += chunk.toString('utf8');
      const match = buffer.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) {
        clearTimeout(timer);
        proc.stdout.off('data', onData);
        resolve(match[0]);
      }
    };

    proc.stdout.on('data', onData);
    proc.stderr.on('data', (c) => {
      buffer += c.toString('utf8');
    });
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Process exited early with code ${code}. Output:\n${buffer}`));
    });
  });
}

async function apiJson(baseUrl, route, options = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function runRealE2E() {
  assert.ok(fs.existsSync(exePath), `Built binary not found: ${exePath}`);

  const dataDir = makeTempDir('combazation-e2e-data-');
  const workDir = makeTempDir('combazation-e2e-repo-');

  // Initialize isolated Git repository with a clean Node.js ESM/CJS module & test file
  execFileSync('git', ['init'], { cwd: workDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'e2e@combazation.local'], { cwd: workDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Combazation E2E'], { cwd: workDir, stdio: 'ignore' });

  fs.writeFileSync(
    path.join(workDir, 'math.js'),
    [
      'function add(a, b) {',
      '  return a + b;',
      '}',
      '',
      'module.exports = { add };',
      '',
    ].join('\n'),
    'utf8'
  );

  fs.writeFileSync(
    path.join(workDir, 'math.test.js'),
    [
      "const test = require('node:test');",
      "const assert = require('node:assert/strict');",
      "const { add } = require('./math');",
      '',
      "test('add works', () => {",
      '  assert.equal(add(2, 3), 5);',
      '});',
      '',
    ].join('\n'),
    'utf8'
  );

  execFileSync('git', ['add', '.'], { cwd: workDir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: workDir, stdio: 'ignore' });

  console.log(`[e2e] Isolated repo: ${workDir}`);
  console.log(`[e2e] Isolated dataDir: ${dataDir}`);

  const exeProc = spawn(
    exePath,
    ['--port', '0', '--data-dir', dataDir, '--no-open'],
    { cwd: rootDir, windowsHide: true }
  );

  try {
    const baseUrl = await waitForUrl(exeProc);
    console.log(`[e2e] Hub .exe running at ${baseUrl}`);

    // Verify auto-detected clients & default agents
    const clientsRes = await apiJson(baseUrl, '/api/clients');
    const dshClient = clientsRes.data.clients.find((c) => c.id === 'deepseek-harness');
    const codexClient = clientsRes.data.clients.find((c) => c.id === 'codex');
    assert.ok(dshClient?.installed, 'dsh must be detected');
    assert.ok(codexClient?.installed, 'codex must be detected');
    console.log('[e2e] Detected dsh:', dshClient.version, dshClient.defaultProvider, dshClient.defaultModel);
    console.log('[e2e] Detected codex:', codexClient.version, codexClient.authMethod, codexClient.defaultModel);

    // Explicitly apply one-click native CLI configs
    const applyDsh = await apiJson(baseUrl, '/api/clients/deepseek-harness/apply', {
      method: 'POST',
      body: '{}',
    });
    assert.equal(applyDsh.data.ok, true);
    const applyCodex = await apiJson(baseUrl, '/api/clients/codex/apply', {
      method: 'POST',
      body: '{}',
    });
    assert.equal(applyCodex.data.ok, true);

    // Configure an intentional Round 1 miss in the audit prompt (by creating a custom audit pipeline
    // where Round 1 DeepSeek only implements clamp(), while the Auditor requires clamp() AND slugify(),
    // so Round 1 genuinely gets [VERDICT: REJECT], then Round 2 DeepSeek adds slugify() + tests and gets [VERDICT: APPROVE]!)
    await apiJson(baseUrl, '/api/pipelines', {
      method: 'POST',
      body: JSON.stringify({
        id: 'e2e-real-loop',
        name: '真实 CLI 开发-审计-返工-通过闭环',
        description: 'E2E real CLI verification',
        steps: [
          {
            id: 'implement',
            name: 'DeepSeek 开发实现',
            agentId: 'deepseek-fish',
            stepType: 'work',
            promptTemplate: [
              '工作目录: ' + workDir,
              '当前是第 {{round}}/{{max_rounds}} 轮。',
              '## 任务要求',
              '{{input}}',
              '',
              '{{#if last_audit}}## 上一轮审计官反馈的阻断问题（请务必全部修复并更新测试！）',
              '{{last_audit}}',
              '{{/if}}',
              '',
              '请直接修改工作目录中的 math.js 和 math.test.js，确保 `node --test` 全部通过。注意：如果这是第 1 轮且没有审计反馈，请严格只完成上方任务要求，不要提前添加未要求的函数。',
            ].join('\n'),
          },
          {
            id: 'audit',
            name: 'Codex 只读沙箱审计',
            agentId: 'gpt-astra',
            stepType: 'audit',
            rejectPattern: '^\\s*\\[VERDICT:\\s*REJECT\\]',
            approvePattern: '^\\s*\\[VERDICT:\\s*APPROVE\\]',
            loopTargetStepId: 'implement',
            maxRounds: 3,
            auditFormatRetryLimit: 2,
            promptTemplate: [
              '你正在只读沙箱中审计工作目录 ' + workDir + '（第 {{round}}/{{max_rounds}} 轮）。',
              '',
              '## 验收标准（必须全部满足才能 APPROVE）',
              '1. math.js 必须导出并正确实现 `clamp(val, min, max)`。',
              '2. math.js 还必须导出并正确实现 `multiply(a, b)`。',
              '3. math.test.js 必须包含 `clamp` 和 `multiply` 的单元测试且最新测试结果 exitCode=0。',
              '',
              '## 本轮开发说明',
              '{{prev_output}}',
              '',
              '## 实时变更文件',
              '{{changed_files}}',
              '',
              '## 实时 Git Diff',
              '{{git_diff}}',
              '',
              '## 实时测试执行结果',
              '{{test_results}}',
              '',
              '请严格检查上述验收标准：',
              '- 如果缺少 `multiply` 或测试未覆盖或测试未通过，第一行必须输出 [VERDICT: REJECT] 并明确指出缺少 `multiply(a, b)` 及其测试。',
              '- 只有 3 条验收标准全部满足时，第一行才能输出 [VERDICT: APPROVE]。',
              '（注意：回复第一行只能是 `[VERDICT: APPROVE]` 或 `[VERDICT: REJECT]`，不要加反引号或星号）',
            ].join('\n'),
          },
        ],
      }),
    });

    const startRes = await apiJson(baseUrl, '/api/runs', {
      method: 'POST',
      body: JSON.stringify({
        pipelineId: 'e2e-real-loop',
        input: '在 math.js 中新增并导出 clamp(val, min, max) 函数（当 min > max 时抛错），并在 math.test.js 中补充对应单元测试。',
        workspaceDir: workDir,
        testCommand: 'node --test',
        includeGitDiff: true,
        maxRoundsOverride: 3,
        timeoutSec: 240,
      }),
    });
    assert.equal(startRes.status, 201);
    const runId = startRes.data.run.id;
    console.log(`[e2e] Started real CLI run: ${runId}`);

    let finalRun = null;
    const deadline = Date.now() + 300_000;
    let lastLogCount = 0;
    while (Date.now() < deadline) {
      const r = await apiJson(baseUrl, `/api/runs/${runId}`);
      const run = r.data.run;
      if (run.logs && run.logs.length > lastLogCount) {
        for (const entry of run.logs.slice(lastLogCount)) {
          console.log(`[e2e][log][R${entry.round}][${entry.agentId}] ${entry.text}`);
        }
        lastLogCount = run.logs.length;
      }
      if (
        run.status === 'completed' ||
        run.status === 'failed' ||
        run.status === 'review_failed' ||
        run.status === 'aborted'
      ) {
        finalRun = run;
        break;
      }
      await new Promise((res) => setTimeout(res, 1500));
    }

    assert.ok(finalRun, 'Real E2E run timed out');
    console.log('[e2e] Final status:', finalRun.status, 'round:', finalRun.round, 'error:', finalRun.error || 'none');
    assert.equal(finalRun.status, 'completed', `Expected completed, got ${finalRun.status}: ${finalRun.error}`);
    assert.ok(finalRun.round >= 2, `Expected at least 2 rounds (REJECT then APPROVE), got ${finalRun.round}`);

    // Verify delivery summary & provenance
    assert.ok(finalRun.delivery, 'Delivery summary should exist');
    assert.equal(finalRun.delivery.finalVerdict, 'APPROVE');
    assert.equal(finalRun.delivery.latestTestResult?.exitCode, 0, 'Latest real node --test should pass');
    assert.ok(finalRun.delivery.changedFiles.some((f) => f.includes('math.js')));
    assert.ok(finalRun.delivery.provenance.length >= 2);

    const dshProv = finalRun.delivery.provenance.find((p) => p.agentId === 'deepseek-fish');
    const codexProv = finalRun.delivery.provenance.find((p) => p.agentId === 'gpt-astra');
    console.log('[e2e] DeepSeek provenance:', JSON.stringify(dshProv));
    console.log('[e2e] Codex provenance:', JSON.stringify(codexProv));
    assert.equal(dshProv?.cliPreset, 'dsh');
    assert.ok(dshProv?.billingSource?.includes('deepseek-account'), 'Should use deepseek-account login, not API key');
    assert.equal(codexProv?.cliPreset, 'codex');
    assert.ok(codexProv?.billingSource?.includes('ChatGPT'), 'Should use ChatGPT subscription login');

    // Run `node --test` directly in workDir to double-verify generated code
    const directTestOut = execFileSync('node', ['--test'], { cwd: workDir, encoding: 'utf8' });
    console.log('[e2e] Direct node --test output:\n' + directTestOut.trim());

    console.log('\nREAL CLI END-TO-END TEST PASSED WITH ZERO MANUAL COPY-PASTE!');
  } finally {
    exeProc.kill();
    try {
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // Ignore Windows temp file lock
    }
  }
}

runRealE2E().catch((err) => {
  console.error('[e2e] FAILED:', err);
  process.exit(1);
});
