import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { WebSocket } from 'ws';

const rootDir = process.cwd();
const bundlePath = path.join(rootDir, 'dist', 'bundle.cjs');
const exeV1Name = process.platform === 'win32' ? 'ai-combazation.exe' : 'ai-combazation';
const exeV1Path = path.join(rootDir, 'dist', exeV1Name);
const exeName = process.platform === 'win32' ? 'ai-combazation-v2.exe' : 'ai-combazation-v2';
const exePath = path.join(rootDir, 'dist', exeName);

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function waitForUrl(proc, timeoutMs = 15000) {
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

async function waitForRunEnd(baseUrl, runId, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const r = await apiJson(baseUrl, `/api/runs/${runId}`);
    const st = r.data.run?.status;
    if (st === 'completed' || st === 'failed' || st === 'review_failed' || st === 'aborted') {
      return r.data.run;
    }
    await new Promise((res) => setTimeout(res, 120));
  }
  throw new Error(`Run ${runId} did not finish within ${timeoutMs}ms`);
}

async function setMockCliAgent(baseUrl, id, name, role, jsCode, extraConfig = {}) {
  await apiJson(baseUrl, '/api/agents', {
    method: 'POST',
    body: JSON.stringify({
      id,
      name,
      role,
      adapter: 'cli',
      systemPrompt: '',
      config: {
        cliPreset: 'generic',
        cliCommand: process.execPath,
        cliArgs: ['-e', jsCode],
        cliInputMode: 'stdin',
        ...extraConfig,
      },
    }),
  });
}

async function runTests() {
  const tempDataDir = makeTempDir('combazation-test-');
  console.log(`[test] Using temp dataDir: ${tempDataDir}`);

  // Seed historical V1 failed Minesweeper record matching real run_3a26ed1c3318.json
  const seededRunsDir = path.join(tempDataDir, 'runs');
  fs.mkdirSync(seededRunsDir, { recursive: true });
  fs.writeFileSync(
    path.join(seededRunsDir, 'run_3a26ed1c3318.json'),
    JSON.stringify(
      {
        id: 'run_3a26ed1c3318',
        pipelineId: 'dev-audit-loop',
        pipelineName: '开发 → 审计自动返工闭环',
        initiatorAgentId: 'human',
        input: '制作一个扫雷网页版',
        contextText: '',
        status: 'failed',
        currentStepId: 'implement',
        round: 1,
        maxRounds: 3,
        messages: [
          {
            id: 'msg_init_1',
            runId: 'run_3a26ed1c3318',
            stepId: 'init',
            round: 1,
            fromAgentId: 'human',
            toAgentId: 'hub',
            role: 'user',
            content: '制作一个扫雷网页版',
            timestamp: '2026-12-12T16:38:13.739Z',
          },
          {
            id: 'msg_disp_1',
            runId: 'run_3a26ed1c3318',
            stepId: 'implement',
            round: 1,
            fromAgentId: 'human',
            toAgentId: 'deepseek-fish',
            role: 'system',
            content: '【来自 human 的开发任务（第 1/3 轮）】\n\n## 原始需求\n制作一个扫雷网页版',
            metadata: { kind: 'dispatch', stepName: '开发实现 / 返工修复', adapter: 'cli' },
            timestamp: '2026-12-12T16:38:13.746Z',
          },
        ],
        logs: [],
        roundSnapshots: [],
        sessions: {},
        finalOutput: '',
        createdAt: '2026-12-12T16:38:13.735Z',
        updatedAt: '2026-12-12T16:43:14.076Z',
        error: 'CLI command "node.exe" timed out after 300s',
      },
      null,
      2
    ),
    'utf8'
  );

  const hubProc = spawn(
    process.execPath,
    [bundlePath, '--port', '0', '--data-dir', tempDataDir, '--no-open'],
    { cwd: rootDir, windowsHide: true }
  );

  let baseUrl = '';
  try {
    baseUrl = await waitForUrl(hubProc);
    console.log(`[test] Hub started at ${baseUrl}`);

    // 0. Health, Default Seeding, Historical Diagnostics, Strict 6-State & Read-Only Capability Metadata
    {
      const { status, data } = await apiJson(baseUrl, '/api/health');
      assert.equal(status, 200);
      assert.equal(data.ok, true);

      const stateRes = await apiJson(baseUrl, '/api/state');
      assert.equal(stateRes.status, 200);
      assert.equal(stateRes.data.agents.length, 3);
      assert.equal(stateRes.data.pipelines.length, 4);
      assert.equal(stateRes.data.settings.autoFinalFixByAuditor, true, 'autoFinalFixByAuditor must default to true');
      assert.equal(stateRes.data.settings.defaultMaxFinalFixRounds, 2);

      const codexStatus = stateRes.data.statuses.find((s) => s.agentId === 'gpt-astra');
      const dshStatus = stateRes.data.statuses.find((s) => s.agentId === 'deepseek-fish');
      assert.equal(codexStatus?.state, 'auth_detected');
      assert.equal(codexStatus?.readOnlyCapability, 'sandbox');
      assert.equal(dshStatus?.readOnlyCapability, 'unsupported');

      const histRun = (await apiJson(baseUrl, '/api/runs/run_3a26ed1c3318')).data.run;
      assert.equal(histRun.title, '制作一个扫雷网页版');
      assert.equal(histRun.errorInfo?.category, 'timeout');
      assert.ok(histRun.errorInfo?.title.includes('DeepSeek 执行超时，已等待 5 分钟'));
      assert.equal(histRun.errorInfo?.failedStageLabel, 'AI 开发（第 1 / 3 轮）');
      assert.equal(histRun.errorInfo?.elapsedText, '5 分 00 秒');

      const clientsRes = await apiJson(baseUrl, '/api/clients');
      const dsh = clientsRes.data.clients.find((c) => c.id === 'deepseek-harness');
      const codex = clientsRes.data.clients.find((c) => c.id === 'codex');
      assert.equal(dsh.installed, true);
      assert.equal(codex.installed, true);
      assert.ok(!/WindowsApps/i.test(codex.executablePath || ''));
      console.log('[test] PASS 0: Health, client detection, strict 6-state, read-only capabilities & historical diagnostics');
    }

    // Scenario 8 (before overwriting default agents): Read-Only Permission Validation
    {
      const roDir = makeTempDir('combazation-ro-');
      fs.writeFileSync(path.join(roDir, 'sample.js'), 'export const x = 1;\n', 'utf8');

      // 8a. Reject unsandboxed cli/dsh agent (deepseek-fish) for code-review-only
      const badRo = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'code-review-only',
          collabMode: 'code_review',
          reviewScope: 'project',
          input: '只读审查测试',
          workspaceDir: roDir,
          roleAssignments: { reviewer: 'deepseek-fish' },
        }),
      });
      assert.equal(badRo.status, 400, 'Unsandboxed dsh CLI must be rejected for read-only code review');
      assert.ok(badRo.data.error.includes('不支持强制只读保护'));

      // 8b. Allow text-only / sandbox-capable agent (web_bridge) for code-review-only & verify takeover blocked
      await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'ro-bridge-reviewer',
          name: 'RO Bridge Reviewer',
          role: '代码审计员',
          adapter: 'web_bridge',
          systemPrompt: '',
          config: {},
        }),
      });
      const wsUrl = `${baseUrl.replace(/^http/, 'ws')}/ws/bridge`;
      const roWs = new WebSocket(wsUrl);
      await new Promise((resolve, reject) => {
        roWs.once('open', resolve);
        roWs.once('error', reject);
      });
      roWs.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.type === 'dispatch') {
          roWs.send(
            JSON.stringify({
              type: 'result',
              taskId: msg.taskId,
              content:
                '## 总体评估\n发现问题。\n\n## 问题清单\n- [高危] sample.js:1 缺少类型定义\n  修复建议：补充类型校验\n- [建议] sample.js:1 增加注释\n  修复建议：补充说明',
            })
          );
        }
      });
      roWs.send(JSON.stringify({ type: 'register', agentId: 'ro-bridge-reviewer' }));
      await new Promise((r) => setTimeout(r, 120));

      const beforeMtime = fs.statSync(path.join(roDir, 'sample.js')).mtimeMs;
      const okRoStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'code-review-only',
          collabMode: 'code_review',
          reviewScope: 'project',
          input: '检查 sample.js',
          workspaceDir: roDir,
          roleAssignments: { reviewer: 'ro-bridge-reviewer' },
        }),
      });
      assert.equal(okRoStart.status, 201);
      const okRoRun = await waitForRunEnd(baseUrl, okRoStart.data.run.id);
      roWs.close();
      assert.equal(okRoRun.status, 'completed');
      assert.equal(okRoRun.finalFixByAuditor, false, 'Pure read-only review must never enable auto-fix');
      assert.ok(okRoRun.delivery?.reviewIssues?.length >= 2);
      assert.equal(fs.statSync(path.join(roDir, 'sample.js')).mtimeMs, beforeMtime);

      // Pure read-only review refuses auditor_fix takeover
      const refuseTakeover = await apiJson(baseUrl, `/api/runs/${okRoRun.id}/takeover`, {
        method: 'POST',
        body: JSON.stringify({ action: 'auditor_fix' }),
      });
      assert.ok(refuseTakeover.status >= 400);
      fs.rmSync(roDir, { recursive: true, force: true });
      console.log('[test] PASS Scenario 8: Read-only permission validation & anti-mutation guard');
    }

    // Scenario 1: Regular dev -> audit APPROVE (with passing tests AND unconfigured-test honesty check)
    {
      const ws1 = makeTempDir('combazation-s1-');
      await setMockCliAgent(
        baseUrl,
        'deepseek-fish',
        '大肥鱼 DeepSeek',
        '开发工程师',
        "require('fs').writeFileSync('index.html','<!doctype html><h1>OK</h1>');console.log('created index.html');"
      );
      await setMockCliAgent(
        baseUrl,
        'gpt-astra',
        'GPT 6.3 Astra',
        '代码审计员',
        "console.log('[VERDICT: APPROVE]\\nAll checks passed.');",
        { codexSandbox: 'read-only' }
      );

      const s1Start = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'dev-audit-loop',
          input: '制作基础网页',
          workspaceDir: ws1,
          testCommand: 'node -e "process.exit(0)"',
        }),
      });
      const s1Run = await waitForRunEnd(baseUrl, s1Start.data.run.id);
      assert.equal(s1Run.status, 'completed');
      assert.equal(s1Run.round, 1);
      assert.equal(s1Run.delivery?.approvalMode, 'auto_approved');
      assert.equal(s1Run.delivery?.testStatus, 'passed');
      assert.ok(s1Run.delivery?.changedFiles.includes('index.html'));

      // Unconfigured test command -> explicitly reports not_configured
      const ws1b = makeTempDir('combazation-s1b-');
      const s1bStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'dev-audit-loop',
          input: '无测试命令验收',
          workspaceDir: ws1b,
        }),
      });
      const s1bRun = await waitForRunEnd(baseUrl, s1bStart.data.run.id);
      assert.equal(s1bRun.status, 'completed');
      assert.equal(s1bRun.delivery?.testStatus, 'not_configured');
      const md1b = await (await fetch(`${baseUrl}/api/runs/${s1bRun.id}/export`)).text();
      assert.ok(md1b.includes('未执行自动化测试'));
      fs.rmSync(ws1, { recursive: true, force: true });
      fs.rmSync(ws1b, { recursive: true, force: true });
      console.log('[test] PASS Scenario 1: Regular dev+audit APPROVE & explicit not_configured test status');
    }

    // Scenario 2: Multiple Rework Rounds -> APPROVE (+ audit format retry check)
    {
      const ws2 = makeTempDir('combazation-s2-');
      const counterFile = path.join(tempDataDir, 's2-counter.txt');
      fs.writeFileSync(counterFile, '0', 'utf8');
      await setMockCliAgent(
        baseUrl,
        'deepseek-fish',
        '大肥鱼 DeepSeek',
        '开发工程师',
        "const fs=require('fs');const d=fs.readFileSync(0,'utf8');fs.writeFileSync('app.js', d.includes('MISSING_CHECK') ? 'export const ok = true;' : 'export const ok = false;');console.log('updated app.js');"
      );
      await setMockCliAgent(
        baseUrl,
        'gpt-astra',
        'GPT 6.3 Astra',
        '代码审计员',
        `const fs=require('fs');const f=${JSON.stringify(counterFile)};const n=Number(fs.readFileSync(f,'utf8'))+1;fs.writeFileSync(f,String(n));if(n===1){console.log('[VERDICT: REJECT]\\nMISSING_CHECK');}else if(n===2){console.log('looks good missing tag');}else{console.log('[VERDICT: APPROVE]\\nFixed in round 2');}`,
        { codexSandbox: 'read-only' }
      );
      const s2Start = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'dev-audit-loop',
          input: '多轮返工通过测试',
          workspaceDir: ws2,
          testCommand: 'node -e "const fs=require(\'fs\');process.exit(fs.readFileSync(\'app.js\',\'utf8\').includes(\'true\')?0:1)"',
        }),
      });
      const s2Run = await waitForRunEnd(baseUrl, s2Start.data.run.id);
      assert.equal(s2Run.status, 'completed');
      assert.equal(s2Run.round, 2);
      assert.ok(s2Run.messages.some((m) => m.content.includes('格式未识别，自动重试审计 1/2')));
      fs.rmSync(ws2, { recursive: true, force: true });
      console.log('[test] PASS Scenario 2: Multi-round rework + format retry -> APPROVE');
    }

    // Scenario 3: Auditor Takeover Fix -> Independent Final Re-Audit -> APPROVE (temp write only, config stays read-only)
    {
      const ws3 = makeTempDir('combazation-s3-');
      await setMockCliAgent(
        baseUrl,
        'deepseek-fish',
        '大肥鱼 DeepSeek',
        '开发工程师',
        "require('fs').writeFileSync('flag.txt','broken');console.log('still broken');"
      );
      await setMockCliAgent(
        baseUrl,
        'gpt-astra',
        'GPT 6.3 Astra',
        '代码审计员',
        "const fs=require('fs');const d=fs.readFileSync(0,'utf8');if(d.includes('审计官接管修复')){fs.writeFileSync('flag.txt','fixed');console.log('Auditor fixed flag.txt directly');}else if(d.includes('独立只读最终复审')){const ok=fs.readFileSync('flag.txt','utf8')==='fixed';console.log(ok?'[VERDICT: APPROVE]\\nVerified fixed':'[VERDICT: REJECT]\\nNot fixed');}else{console.log('[VERDICT: REJECT]\\nflag.txt is broken');}",
        { codexSandbox: 'read-only' }
      );
      const s3Start = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'dev-audit-loop',
          input: '测试审计官自动接管修复并独立复审通过',
          workspaceDir: ws3,
          maxRoundsOverride: 2,
          maxFinalFixRoundsOverride: 2,
          finalFixByAuditor: true,
          testCommand: 'node -e "const fs=require(\'fs\');process.exit(fs.readFileSync(\'flag.txt\',\'utf8\')===\'fixed\'?0:1)"',
        }),
      });
      const s3Run = await waitForRunEnd(baseUrl, s3Start.data.run.id);
      assert.equal(s3Run.status, 'completed');
      assert.equal(s3Run.round, 2);
      assert.equal(s3Run.finalFixRound, 1);
      assert.equal(s3Run.finalizationHistory?.length, 1);
      assert.equal(s3Run.finalizationHistory[0].gatePassed, true);
      assert.equal(s3Run.delivery?.testStatus, 'passed');

      // Verify gpt-astra stored permission was NOT permanently mutated
      const agentsAfter = (await apiJson(baseUrl, '/api/agents')).data.agents;
      const astraAfter = agentsAfter.find((a) => a.id === 'gpt-astra');
      assert.equal(astraAfter.config.codexSandbox, 'read-only', 'Auditor default sandbox must stay read-only');
      fs.rmSync(ws3, { recursive: true, force: true });
      console.log('[test] PASS Scenario 3: Auditor takeover fix -> re-test -> independent final audit APPROVE (stored config unchanged)');
    }

    // Scenario 4: Gatekeeper Blocks False Approval When Tests Fail (or Workspace Empty)
    {
      const ws4 = makeTempDir('combazation-s4-');
      await setMockCliAgent(
        baseUrl,
        'deepseek-fish',
        '大肥鱼 DeepSeek',
        '开发工程师',
        "require('fs').writeFileSync('broken.js','throw new Error(1);');console.log('done');"
      );
      // Auditor falsely outputs APPROVE even when test exits 1!
      await setMockCliAgent(
        baseUrl,
        'gpt-astra',
        'GPT 6.3 Astra',
        '代码审计员',
        "console.log('[VERDICT: APPROVE]\\nLooks fine to me');",
        { codexSandbox: 'read-only' }
      );
      const s4Start = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'dev-audit-loop',
          input: '测试失败但AI误报APPROVE必须被门禁拦截',
          workspaceDir: ws4,
          maxRoundsOverride: 1,
          maxFinalFixRoundsOverride: 1,
          finalFixByAuditor: true,
          testCommand: 'node -e "process.exit(1)"',
        }),
      });
      const s4Run = await waitForRunEnd(baseUrl, s4Start.data.run.id);
      assert.equal(
        s4Run.status,
        'review_failed',
        `Failing test with AI APPROVE MUST NOT complete! Got status=${s4Run.status}`
      );
      assert.equal(s4Run.delivery?.testStatus, 'failed');
      assert.equal(s4Run.delivery?.approvalMode, 'unapproved');
      assert.equal(s4Run.finalizationHistory?.length, 1);
      assert.equal(s4Run.finalizationHistory[0].gatePassed, false);
      assert.ok(s4Run.finalizationHistory[0].gateReason.includes('自动化测试未通过'));

      // 4b. Empty workspace gatekeeper block
      const ws4Empty = makeTempDir('combazation-s4-empty-');
      await setMockCliAgent(
        baseUrl,
        'deepseek-fish',
        '大肥鱼 DeepSeek',
        '开发工程师',
        "console.log('I claim I wrote index.html without writing anything');"
      );
      const s4EmptyStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'dev-audit-loop',
          input: '空目录禁止自动放行',
          workspaceDir: ws4Empty,
          maxRoundsOverride: 1,
          finalFixByAuditor: false,
        }),
      });
      const s4EmptyRun = await waitForRunEnd(baseUrl, s4EmptyStart.data.run.id);
      assert.equal(s4EmptyRun.status, 'review_failed', 'Empty directory must be blocked from auto-completion');
      fs.rmSync(ws4, { recursive: true, force: true });
      fs.rmSync(ws4Empty, { recursive: true, force: true });
      console.log('[test] PASS Scenario 4: Gatekeeper blocks false APPROVE on failing tests and empty workspace');
    }

    // Scenario 5 & Scenario 6 & Scenario 9: Auditor Fix Still REJECT -> Exhaust Max Final Fix Rounds -> Release Resources -> Human Force-Approve
    {
      const ws56 = makeTempDir('combazation-s56-');
      await setMockCliAgent(
        baseUrl,
        'deepseek-fish',
        '大肥鱼 DeepSeek',
        '开发工程师',
        "require('fs').writeFileSync('app.js','// v1');console.log('v1');"
      );
      // Both auditor-fix and final-audit output REJECT!
      await setMockCliAgent(
        baseUrl,
        'gpt-astra',
        'GPT 6.3 Astra',
        '代码审计员',
        "console.log('[VERDICT: REJECT]\\nRemaining critical issue');",
        { codexSandbox: 'read-only' }
      );

      // Scenario 5: 1 final fix round still returns REJECT -> review_failed (NEVER completed!)
      const s5Start = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'dev-audit-loop',
          input: '审计官收尾后仍返回REJECT',
          workspaceDir: ws56,
          maxRoundsOverride: 1,
          maxFinalFixRoundsOverride: 1,
          finalFixByAuditor: true,
        }),
      });
      const s5Run = await waitForRunEnd(baseUrl, s5Start.data.run.id);
      assert.equal(s5Run.status, 'review_failed');
      assert.equal(s5Run.finalizationHistory?.length, 1);
      assert.equal(s5Run.finalizationHistory[0].reviewVerdict, 'REJECT');

      // Scenario 6: Reach max final fix rounds (2) + preserve all artifacts + release resources for next run
      const s6Start = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'dev-audit-loop',
          input: '达到最终收尾上限并释放资源',
          workspaceDir: ws56,
          maxRoundsOverride: 2,
          maxFinalFixRoundsOverride: 2,
          finalFixByAuditor: true,
          testCommand: 'node -e "process.exit(1)"',
        }),
      });
      const s6Run = await waitForRunEnd(baseUrl, s6Start.data.run.id);
      assert.equal(s6Run.status, 'review_failed');
      assert.equal(s6Run.round, 2);
      assert.equal(s6Run.finalFixRound, 2);
      assert.equal(s6Run.finalizationHistory?.length, 2);
      assert.ok(s6Run.delivery?.remainingIssues?.includes('Remaining critical issue'));
      assert.equal(s6Run.delivery?.latestTestResult?.exitCode, 1);

      // Verify all agent resources released (none stuck in 'running')
      const stAfter6 = (await apiJson(baseUrl, '/api/agents')).data.statuses;
      assert.ok(stAfter6.every((s) => s.state !== 'running'), 'All agents must be released after review_failed');

      // Verify another task in the SAME workspace can immediately execute (workspace lock released!)
      const nextStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'direct-relay',
          input: '队列后续任务验证',
          workspaceDir: ws56,
          targetAgentOverride: 'deepseek-fish',
        }),
      });
      const nextRun = await waitForRunEnd(baseUrl, nextStart.data.run.id);
      assert.equal(nextRun.status, 'completed', 'Subsequent task must run freely after resources released');

      // Scenario 9: Human Force-Approve explicitly disclosed without faking finalVerdict='APPROVE'
      const forceRes = await apiJson(baseUrl, `/api/runs/${s6Run.id}/takeover`, {
        method: 'POST',
        body: JSON.stringify({ action: 'approve', note: '人工复核风险可控，确认放行' }),
      });
      assert.equal(forceRes.status, 200);
      assert.equal(forceRes.data.run.status, 'completed');
      assert.equal(forceRes.data.run.forceApproved, true);
      assert.equal(forceRes.data.run.delivery?.approvalMode, 'force_approved');
      assert.equal(forceRes.data.run.delivery?.finalVerdict, 'REJECT', 'Force-approve must NOT forge finalVerdict APPROVE');
      const exportMd = await (await fetch(`${baseUrl}/api/runs/${s6Run.id}/export`)).text();
      assert.ok(exportMd.includes('人工强制放行'));

      fs.rmSync(ws56, { recursive: true, force: true });
      console.log('[test] PASS Scenarios 5, 6 & 9: Finalization REJECT, max cap + resource release, and honest force-approve');
    }

    // Scenario 7: Non-Git File Snapshot Change Detection + Git Pre-existing vs New Change Separation
    {
      // 7a. Plain non-Git workspace
      const nonGitDir = makeTempDir('combazation-nongit-');
      fs.writeFileSync(path.join(nonGitDir, 'existing_untouched.txt'), 'keep me\n', 'utf8');
      fs.writeFileSync(path.join(nonGitDir, 'existing_to_edit.txt'), 'before edit\n', 'utf8');
      fs.writeFileSync(path.join(nonGitDir, 'existing_to_delete.txt'), 'delete me\n', 'utf8');

      await setMockCliAgent(
        baseUrl,
        'deepseek-fish',
        '大肥鱼 DeepSeek',
        '开发工程师',
        "const fs=require('fs');fs.writeFileSync('index.html','<!doctype html><h1>Minesweeper</h1>');fs.writeFileSync('existing_to_edit.txt','after edit\\n');fs.unlinkSync('existing_to_delete.txt');console.log('applied non-git changes');"
      );
      await setMockCliAgent(
        baseUrl,
        'gpt-astra',
        'GPT 6.3 Astra',
        '代码审计员',
        "console.log('[VERDICT: APPROVE]\\nVerified non-git changes');",
        { codexSandbox: 'read-only' }
      );

      const s7Start = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'dev-audit-loop',
          input: '非 Git 目录文件快照检测',
          workspaceDir: nonGitDir,
        }),
      });
      const s7Run = await waitForRunEnd(baseUrl, s7Start.data.run.id);
      assert.equal(s7Run.status, 'completed');
      const fc = s7Run.delivery?.fileChanges;
      assert.ok(fc, 'fileChanges summary must be populated for non-Git workspace');
      assert.equal(fc.isGitRepo, false);
      assert.deepEqual(fc.added, ['index.html']);
      assert.deepEqual(fc.modified, ['existing_to_edit.txt']);
      assert.deepEqual(fc.deleted, ['existing_to_delete.txt']);
      assert.ok(!s7Run.delivery.changedFiles.includes('existing_untouched.txt'));

      // Verify safe preview & traversal blocking on s7Run
      const prevOk = await fetch(`${baseUrl}/preview/${s7Run.id}/index.html`);
      assert.equal(prevOk.status, 200);
      assert.ok((await prevOk.text()).includes('Minesweeper'));
      const prevTrav = await fetch(`${baseUrl}/preview/${s7Run.id}/..%2f..%2fpackage.json`);
      assert.equal(prevTrav.status, 403);

      // 7b. Git workspace with pre-existing dirty file untouched during task
      const gitDir = makeTempDir('combazation-gitdiff-');
      execFileSync('git', ['init'], { cwd: gitDir, windowsHide: true });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: gitDir, windowsHide: true });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: gitDir, windowsHide: true });
      fs.writeFileSync(path.join(gitDir, 'dirty_before.txt'), 'v1\n', 'utf8');
      execFileSync('git', ['add', '.'], { cwd: gitDir, windowsHide: true });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: gitDir, windowsHide: true });
      // Modify dirty_before.txt BEFORE task starts
      fs.writeFileSync(path.join(gitDir, 'dirty_before.txt'), 'dirty before task\n', 'utf8');

      await setMockCliAgent(
        baseUrl,
        'deepseek-fish',
        '大肥鱼 DeepSeek',
        '开发工程师',
        "require('fs').writeFileSync('created_in_task.js','export const n = 1;');console.log('created');"
      );
      const s7GitStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'dev-audit-loop',
          input: '区分任务前已有修改与本次新增',
          workspaceDir: gitDir,
        }),
      });
      const s7GitRun = await waitForRunEnd(baseUrl, s7GitStart.data.run.id);
      assert.equal(s7GitRun.status, 'completed');
      assert.equal(s7GitRun.delivery?.fileChanges?.isGitRepo, true);
      assert.deepEqual(s7GitRun.delivery?.fileChanges?.added, ['created_in_task.js']);
      assert.ok(s7GitRun.delivery?.fileChanges?.preExisting?.includes('dirty_before.txt'));

      fs.rmSync(nonGitDir, { recursive: true, force: true });
      fs.rmSync(gitDir, { recursive: true, force: true });
      console.log('[test] PASS Scenario 7: Non-Git added/modified/deleted snapshot & Git pre-existing vs task-new separation');
    }

    // Scenario 10: Abort, Timeout, Non-Zero Crash, Connection Test Verification & Recovery Retry
    {
      await setMockCliAgent(
        baseUrl,
        'cli-worker',
        'CLI Worker',
        '测试脚本执行者',
        "const d=require('fs').readFileSync(0,'utf8');console.log('CLI_OK:'+d.trim().slice(0,20));"
      );
      const testRes = await apiJson(baseUrl, '/api/agents/cli-worker/test', {
        method: 'POST',
        body: JSON.stringify({ prompt: 'HELLO_WORLD' }),
      });
      assert.equal(testRes.status, 200);
      assert.ok(testRes.data.reply.includes('CLI_OK:HELLO_WORLD'));
      const workerSt = (await apiJson(baseUrl, '/api/agents')).data.statuses.find((s) => s.agentId === 'cli-worker');
      assert.equal(workerSt?.state, 'verified');

      // Crash (non-zero exit)
      await setMockCliAgent(
        baseUrl,
        'cli-fail',
        'CLI Fail',
        '异常退出测试',
        "console.error('boom');process.exit(2);"
      );
      const failStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: 'direct-relay', input: 'crash', targetAgentOverride: 'cli-fail' }),
      });
      const failRun = await waitForRunEnd(baseUrl, failStart.data.run.id);
      assert.equal(failRun.status, 'failed');
      assert.ok(failRun.error.includes('exited with code 2'));
      assert.ok(failRun.logs.length > 0);

      // Timeout
      await setMockCliAgent(
        baseUrl,
        'cli-slow',
        'CLI Slow',
        '超时测试',
        'setTimeout(() => console.log("late"), 10000);',
        { cliTimeoutSec: 1 }
      );
      const toStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: 'direct-relay', input: 'timeout', targetAgentOverride: 'cli-slow' }),
      });
      const toRun = await waitForRunEnd(baseUrl, toStart.data.run.id);
      assert.equal(toRun.status, 'failed');
      assert.equal(toRun.errorInfo?.category, 'timeout');

      // Retry recovery from timeout with replacement agent
      const retryRes = await apiJson(baseUrl, `/api/runs/${toRun.id}/retry`, {
        method: 'POST',
        body: JSON.stringify({ mode: 'extend_timeout', timeoutSec: 30, overrideAgentId: 'cli-worker' }),
      });
      assert.equal(retryRes.status, 201);
      const retryDone = await waitForRunEnd(baseUrl, retryRes.data.run.id);
      assert.equal(retryDone.status, 'completed');
      assert.equal(retryDone.sourceRunId, toRun.id);

      // Human Abort + resource release
      await apiJson(baseUrl, '/api/agents/cli-slow', {
        method: 'PUT',
        body: JSON.stringify({ config: { cliTimeoutSec: 30 } }),
      });
      const abStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: 'direct-relay', input: 'abort me', targetAgentOverride: 'cli-slow' }),
      });
      await new Promise((r) => setTimeout(r, 250));
      await apiJson(baseUrl, `/api/runs/${abStart.data.run.id}/abort`, { method: 'POST', body: '{}' });
      const abRun = await waitForRunEnd(baseUrl, abStart.data.run.id);
      assert.equal(abRun.status, 'aborted');
      const stAfterAbort = (await apiJson(baseUrl, '/api/agents')).data.statuses;
      assert.ok(stAfterAbort.every((s) => s.state !== 'running'));
      console.log('[test] PASS Scenario 10: Crash, timeout + retry recovery, human abort & resource release');
    }

    // Bonus Regression: Projects CRUD, Run PATCH, MCP HTTP & --mcp-stdio
    {
      const demoProjDir = path.join(tempDataDir, 'demo-proj');
      const createProj = await apiJson(baseUrl, '/api/projects', {
        method: 'POST',
        body: JSON.stringify({ name: '扫雷项目', path: demoProjDir, createDir: true }),
      });
      assert.equal(createProj.status, 200);
      assert.ok(fs.existsSync(demoProjDir));

      const patchRun = await apiJson(baseUrl, '/api/runs/run_3a26ed1c3318', {
        method: 'PATCH',
        body: JSON.stringify({ title: '扫雷网页版（已重命名）', pinned: true }),
      });
      assert.equal(patchRun.status, 200);
      assert.equal(patchRun.data.run.pinned, true);

      const toolsRes = await apiJson(baseUrl, '/mcp?agent=gemini-hydrogen', {
        method: 'POST',
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      });
      assert.equal(toolsRes.status, 200);
      assert.ok(toolsRes.data.result.tools.some((t) => t.name === 'combazation_detect_clients'));

      const stdioProc = spawn(
        process.execPath,
        [bundlePath, '--mcp-stdio', '--hub', baseUrl, '--agent', 'gemini-hydrogen', '--no-auto-start-hub'],
        { cwd: rootDir, windowsHide: true }
      );
      const lines = [];
      const rl = readline.createInterface({ input: stdioProc.stdout });
      rl.on('line', (line) => lines.push(line));
      stdioProc.stdin.write(
        JSON.stringify({ jsonrpc: '2.0', id: 101, method: 'initialize', params: { protocolVersion: '2024-11-05' } }) + '\n'
      );
      stdioProc.stdin.write(
        JSON.stringify({ jsonrpc: '2.0', id: 102, method: 'tools/call', params: { name: 'combazation_detect_clients', arguments: {} } }) + '\n'
      );
      for (let i = 0; i < 40; i += 1) {
        if (lines.length >= 2) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      stdioProc.stdin.end();
      stdioProc.kill();
      assert.equal(lines.length, 2);
      console.log('[test] PASS Bonus: Projects CRUD, Run PATCH, MCP HTTP & --mcp-stdio');
    }

    // P1 Scenario 11: Multi-AI Group Chat (@mention, Quote Reply, Private DM, Forward, Summarize)
    {
      const p1ChatDir = makeTempDir('combazation-p1-chat-');
      await setMockCliAgent(
        baseUrl,
        'deepseek-fish',
        '大肥鱼 DeepSeek',
        '开发工程师',
        "const d=require('fs').readFileSync(0,'utf8');console.log('DS_REPLY:' + (d.includes('引用') ? 'QUOTED' : 'PLAIN'));"
      );
      await setMockCliAgent(
        baseUrl,
        'gpt-astra',
        'GPT 6.3 Astra',
        '代码审计员',
        "const d=require('fs').readFileSync(0,'utf8');console.log(d.includes('自动总结') ? 'SUMMARY_OK: 共识已汇总' : d.includes('消息转交') ? 'FORWARD_OK: 已复核转交' : 'PRIVATE_OK: 已收到私聊');",
        { codexSandbox: 'read-only' }
      );

      const baseStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'direct-relay',
          input: '讨论架构设计',
          workspaceDir: p1ChatDir,
          targetAgentOverride: 'deepseek-fish',
        }),
      });
      const baseRun = await waitForRunEnd(baseUrl, baseStart.data.run.id);
      const firstReply = baseRun.messages.find((m) => m.role === 'assistant');
      assert.ok(firstReply, 'Initial assistant reply should exist');

      // 11a. @mention + quote reply
      const mentionRes = await apiJson(baseUrl, `/api/runs/${baseRun.id}/chat`, {
        method: 'POST',
        body: JSON.stringify({
          content: '@deepseek-fish 请细化这个模块接口',
          mode: 'group',
          quoteMessageId: firstReply.id,
          waitForReply: true,
        }),
      });
      assert.equal(mentionRes.status, 200);
      assert.deepEqual(mentionRes.data.dispatchedTo, ['deepseek-fish']);
      assert.ok(
        mentionRes.data.run.messages.some(
          (m) => m.fromAgentId === 'deepseek-fish' && m.content.includes('DS_REPLY:QUOTED')
        )
      );

      // 11b. 1v1 Private DM
      const dmRes = await apiJson(baseUrl, `/api/runs/${baseRun.id}/chat`, {
        method: 'POST',
        body: JSON.stringify({
          content: '私下帮我评估安全风险',
          mode: 'private',
          targetAgentId: 'gpt-astra',
          waitForReply: true,
        }),
      });
      assert.equal(dmRes.status, 200);
      assert.ok(
        dmRes.data.run.messages.some(
          (m) => m.metadata?.chatKind === 'private' && m.content.includes('PRIVATE_OK')
        )
      );

      // 11c. Forward message
      const fwdRes = await apiJson(baseUrl, `/api/runs/${baseRun.id}/forward`, {
        method: 'POST',
        body: JSON.stringify({
          messageId: firstReply.id,
          toAgentId: 'gpt-astra',
          note: '请复核此段方案',
          waitForReply: true,
        }),
      });
      assert.equal(fwdRes.status, 200);
      assert.ok(
        fwdRes.data.run.messages.some(
          (m) =>
            m.metadata?.chatKind === 'forward' &&
            m.metadata?.forwardedFromMessageId === firstReply.id &&
            m.content.includes('FORWARD_OK')
        )
      );

      // 11d. Auto-summarize collaboration
      const sumRes = await apiJson(baseUrl, `/api/runs/${baseRun.id}/summarize`, {
        method: 'POST',
        body: JSON.stringify({ summarizerAgentId: 'gpt-astra', waitForReply: true }),
      });
      assert.equal(sumRes.status, 200);
      assert.ok(
        sumRes.data.run.messages.some(
          (m) => m.metadata?.chatKind === 'summary' && m.content.includes('SUMMARY_OK')
        )
      );

      fs.rmSync(p1ChatDir, { recursive: true, force: true });
      console.log('[test] PASS Scenario 11: Multi-AI group chat (@mention, quote, private DM, forward, summarize)');
    }

    // P1 Scenario 12: Project-Level Context Isolation & Reuse
    {
      const projADir = makeTempDir('combazation-proj-a-');
      const projBDir = makeTempDir('combazation-proj-b-');
      const pA = (
        await apiJson(baseUrl, '/api/projects', {
          method: 'POST',
          body: JSON.stringify({
            name: '项目Alpha',
            path: projADir,
            techStack: 'Rust + WebAssembly',
            requirements: 'ALPHA_SECRET_REQ',
            conventions: '严格零 unsafe 代码',
          }),
        })
      ).data.project;
      const pB = (
        await apiJson(baseUrl, '/api/projects', {
          method: 'POST',
          body: JSON.stringify({
            name: '项目Beta',
            path: projBDir,
            techStack: 'Python FastAPI',
            requirements: 'BETA_ISOLATED_REQ',
          }),
        })
      ).data.project;

      const runAStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'direct-relay',
          input: '检查项目配置',
          projectId: pA.id,
          workspaceDir: projADir,
          targetAgentOverride: 'deepseek-fish',
        }),
      });
      const runA = await waitForRunEnd(baseUrl, runAStart.data.run.id);
      assert.equal(runA.projectId, pA.id);
      assert.ok(runA.contextText.includes('ALPHA_SECRET_REQ'), 'Project A context must be injected');
      assert.ok(!runA.contextText.includes('BETA_ISOLATED_REQ'), 'Project B context must NEVER leak into Project A');

      const cleared = await apiJson(baseUrl, `/api/projects/${pA.id}/clear-context`, {
        method: 'POST',
        body: '{}',
      });
      assert.equal(cleared.status, 200);
      assert.equal(cleared.data.project.requirements, '');
      assert.equal(cleared.data.project.techStack, '');

      fs.rmSync(projADir, { recursive: true, force: true });
      fs.rmSync(projBDir, { recursive: true, force: true });
      assert.ok(pB.id);
      console.log('[test] PASS Scenario 12: Project-level isolated context injection & clear');
    }

    // P1 Scenario 13 & 14: Code Checkpoints, Impact Preview, Safe Rollback & Task Center Duplicate
    {
      const cpDir = makeTempDir('combazation-cp-');
      fs.writeFileSync(path.join(cpDir, 'existing.txt'), 'ORIGINAL_CONTENT\n', 'utf8');

      await setMockCliAgent(
        baseUrl,
        'deepseek-fish',
        '大肥鱼 DeepSeek',
        '开发工程师',
        "const fs=require('fs');fs.writeFileSync('existing.txt','MODIFIED_BY_AI\\n');fs.writeFileSync('ai_new.txt','NEW_FILE\\n');console.log('edited files');"
      );
      await setMockCliAgent(
        baseUrl,
        'gpt-astra',
        'GPT 6.3 Astra',
        '代码审计员',
        "console.log('[VERDICT: APPROVE]\\nClean.');",
        { codexSandbox: 'read-only' }
      );

      const cpRunStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'dev-audit-loop',
          input: '验证代码检查点与回退',
          workspaceDir: cpDir,
        }),
      });
      const cpRun = await waitForRunEnd(baseUrl, cpRunStart.data.run.id);
      assert.equal(cpRun.status, 'completed');
      assert.ok(Array.isArray(cpRun.checkpoints) && cpRun.checkpoints.length >= 1, 'Auto pre_run checkpoint must exist');
      const preRunCp = cpRun.checkpoints.find((c) => c.stage === 'pre_run');
      assert.ok(preRunCp);
      assert.equal(fs.readFileSync(path.join(cpDir, 'existing.txt'), 'utf8'), 'MODIFIED_BY_AI\n');
      assert.ok(fs.existsSync(path.join(cpDir, 'ai_new.txt')));

      // Preview impact before restoring
      const prevRes = await apiJson(baseUrl, `/api/runs/${cpRun.id}/checkpoints/${preRunCp.id}/preview`);
      assert.equal(prevRes.status, 200);
      assert.deepEqual(prevRes.data.preview.willRestore, ['existing.txt']);
      assert.deepEqual(prevRes.data.preview.willDelete, ['ai_new.txt']);

      // Diff against current workspace
      const diffRes = await apiJson(baseUrl, `/api/runs/${cpRun.id}/checkpoints/${preRunCp.id}/diff`);
      assert.equal(diffRes.status, 200);
      assert.ok(diffRes.data.diffText.includes('ORIGINAL_CONTENT'));

      // Unconfirmed restore MUST be rejected (HTTP 400)
      const unconfirmed = await apiJson(baseUrl, `/api/runs/${cpRun.id}/checkpoints/${preRunCp.id}/restore`, {
        method: 'POST',
        body: JSON.stringify({ confirmed: false }),
      });
      assert.equal(unconfirmed.status, 400, 'Restore without explicit confirmation must fail');

      // Confirmed restore restores original file, deletes post-checkpoint file, and creates safety pre_restore backup
      const restored = await apiJson(baseUrl, `/api/runs/${cpRun.id}/checkpoints/${preRunCp.id}/restore`, {
        method: 'POST',
        body: JSON.stringify({ confirmed: true, preserveNewFiles: false }),
      });
      assert.equal(restored.status, 200);
      assert.equal(fs.readFileSync(path.join(cpDir, 'existing.txt'), 'utf8'), 'ORIGINAL_CONTENT\n');
      assert.equal(fs.existsSync(path.join(cpDir, 'ai_new.txt')), false);
      assert.equal(restored.data.safetyCheckpoint?.stage, 'pre_restore');

      // Scenario 14: Task Center duplicate run & workspaceLocks snapshot
      const dupRes = await apiJson(baseUrl, `/api/runs/${cpRun.id}/duplicate`, {
        method: 'POST',
        body: '{}',
      });
      assert.equal(dupRes.status, 201);
      const dupDone = await waitForRunEnd(baseUrl, dupRes.data.run.id);
      assert.equal(dupDone.status, 'completed');
      assert.equal(dupDone.sourceRunId, cpRun.id);

      const stSnap = await apiJson(baseUrl, '/api/state');
      assert.ok(Array.isArray(stSnap.data.workspaceLocks));

      fs.rmSync(cpDir, { recursive: true, force: true });
      console.log('[test] PASS Scenarios 13 & 14: Code checkpoints, impact preview, safe rollback & task duplicate');
    }

    // Scenario 15: Real Codex CLI Auto-Discovery (codex app-server model/list) & Per-Model Reasoning Effort Linkage
    {
      const runsBefore = (await apiJson(baseUrl, '/api/runs')).data.runs.length;
      const codexDisc = await apiJson(baseUrl, '/api/models/discover', {
        method: 'POST',
        body: JSON.stringify({ adapter: 'cli', cliPreset: 'codex', forceRefresh: true }),
      });
      assert.equal(codexDisc.status, 200);
      assert.equal(codexDisc.data.ok, true, `Codex discovery failed: ${codexDisc.data.error}`);
      assert.equal(codexDisc.data.source, 'account_catalog');
      assert.ok(codexDisc.data.models.length >= 5, `Expected >=5 real Codex models, got ${codexDisc.data.models.length}`);
      const astra = codexDisc.data.models.find((m) => m.id === 'gpt-6.3-astra');
      const luna = codexDisc.data.models.find((m) => m.id === 'gpt-6-luna');
      assert.ok(astra, 'Real Codex catalog should include gpt-6.3-astra');
      assert.ok(
        astra.supportedReasoningEfforts.some((e) => e.value === 'persistent'),
        'gpt-6.3-astra must include persistent effort'
      );
      if (luna) {
        assert.ok(
          !luna.supportedReasoningEfforts.some((e) => e.value === 'persistent'),
          'gpt-6-luna should NOT falsely claim persistent effort'
        );
      }
      // Discovery must NOT spawn any inference run
      const runsAfter = (await apiJson(baseUrl, '/api/runs')).data.runs.length;
      assert.equal(runsAfter, runsBefore, 'Model discovery must never trigger inference runs');
      console.log(`[test] PASS Scenario 15: Real Codex CLI auto-discovery (${codexDisc.data.models.length} models, distinct reasoning efforts, 0 inference runs)`);
    }

    // Scenario 16: Real DeepSeek Harness CLI Catalog Discovery & Capabilities Endpoint
    {
      const dshDisc = await apiJson(baseUrl, '/api/models/discover', {
        method: 'POST',
        body: JSON.stringify({
          adapter: 'cli',
          cliPreset: 'dsh',
          provider: 'deepseek-account',
          forceRefresh: true,
        }),
      });
      assert.equal(dshDisc.status, 200);
      assert.equal(dshDisc.data.ok, true, `DSH discovery failed: ${dshDisc.data.error}`);
      assert.ok(
        dshDisc.data.source === 'bundled_preset' || dshDisc.data.source === 'local_config',
        `DSH source must be honest (got ${dshDisc.data.source})`
      );
      const flash = dshDisc.data.models.find((m) => m.id === 'deepseek-flash');
      const pro = dshDisc.data.models.find((m) => m.id === 'deepseek-v4-pro');
      assert.ok(flash && pro, 'DSH package catalog should contain deepseek-flash and deepseek-v4-pro');
      assert.equal(flash.contextWindow, 1000000);
      assert.ok(flash.supportedReasoningEfforts.length >= 4);

      const capRes = await apiJson(baseUrl, '/api/models/capabilities?provider=deepseek-account&modelId=deepseek-flash');
      assert.equal(capRes.status, 200);
      assert.equal(capRes.data.model?.id, 'deepseek-flash');
      console.log(`[test] PASS Scenario 16: Real DeepSeek Harness catalog discovery (${dshDisc.data.models.length} models, source=${dshDisc.data.source})`);
    }

    // Scenario 17: OpenAI-Compatible API Auto-Discovery, Cache Fallback, Secret Redaction & Reasoning Param Forwarding
    {
      const secretKey = 'sk-super-secret-test-key-987654321';
      let lastChatReqBody = null;
      const mockApi = http.createServer((req, res) => {
        if (req.headers.authorization !== `Bearer ${secretKey}`) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: `Unauthorized token ${secretKey}` }));
          return;
        }
        if (req.url?.startsWith('/v1/models')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              data: [
                { id: 'text-embedding-3-small', owned_by: 'mock' },
                { id: 'mock-chat-pro', display_name: 'Mock Chat Pro', context_length: 128000 },
                { id: 'dall-e-3', owned_by: 'mock' },
              ],
            })
          );
          return;
        }
        if (req.url?.startsWith('/v1/chat/completions')) {
          let body = '';
          req.on('data', (c) => (body += c));
          req.on('end', () => {
            lastChatReqBody = JSON.parse(body || '{}');
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                model: lastChatReqBody.model,
                choices: [{ message: { content: 'API_EXEC_OK' } }],
                usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
              })
            );
          });
          return;
        }
        res.writeHead(404);
        res.end();
      });
      await new Promise((resolve) => mockApi.listen(0, '127.0.0.1', resolve));
      const mockPort = mockApi.address().port;
      const mockBase = `http://127.0.0.1:${mockPort}`;

      // 17a. Discover via bare URL (auto-normalizes to /v1/models, sorts chat models first)
      const apiDisc = await apiJson(baseUrl, '/api/models/discover', {
        method: 'POST',
        body: JSON.stringify({
          adapter: 'api',
          apiFormat: 'openai',
          apiBaseUrl: mockBase,
          apiKey: secretKey,
        }),
      });
      assert.equal(apiDisc.status, 200);
      assert.equal(apiDisc.data.ok, true);
      assert.equal(apiDisc.data.source, 'provider_live');
      assert.equal(apiDisc.data.models.length, 3);
      assert.equal(apiDisc.data.models[0].id, 'mock-chat-pro', 'Chat model must sort before embedding/image models');

      // 17b. Save API agent, verify key is NEVER leaked in /api/agents or /api/state
      const createApiAg = await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'custom-api-dev',
          name: '自定义 API 工程师',
          role: '前端工程师',
          adapter: 'api',
          config: {
            apiFormat: 'openai',
            apiBaseUrl: `${mockBase}/v1`,
            apiKey: secretKey,
            model: 'mock-chat-pro',
            reasoningEffort: 'high',
          },
        }),
      });
      assert.equal(createApiAg.status, 200);
      assert.equal(createApiAg.data.agent.config.apiKey, '', 'API key must NEVER be returned in POST /api/agents');
      assert.equal(createApiAg.data.agent.config.hasApiKey, true);
      assert.ok(createApiAg.data.agent.config.apiKeyMasked.includes('••••'));

      const stateText = JSON.stringify((await apiJson(baseUrl, '/api/state')).data);
      assert.ok(!stateText.includes(secretKey), 'API key must NEVER appear in /api/state');

      // 17c. Real execution forwards chosen model & reasoning_effort, and export report never leaks key
      const apiRunStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'direct-relay',
          input: '验证 API 模型和推理参数传递',
          targetAgentOverride: 'custom-api-dev',
        }),
      });
      const apiRun = await waitForRunEnd(baseUrl, apiRunStart.data.run.id);
      assert.equal(apiRun.status, 'completed');
      assert.equal(lastChatReqBody?.model, 'mock-chat-pro');
      assert.equal(lastChatReqBody?.reasoning_effort, 'high');
      const expMd = await (await fetch(`${baseUrl}/api/runs/${apiRun.id}/export`)).text();
      assert.ok(!expMd.includes(secretKey), 'Exported Markdown must NEVER leak API key');

      // 17d. Changing Base URL blocks forwarding saved API key to new host!
      const blockedDisc = await apiJson(baseUrl, '/api/models/discover', {
        method: 'POST',
        body: JSON.stringify({
          adapter: 'api',
          apiFormat: 'openai',
          agentId: 'custom-api-dev',
          apiBaseUrl: 'http://127.0.0.1:1/v1',
        }),
      });
      assert.equal(blockedDisc.data.ok, false);
      assert.equal(blockedDisc.data.errorCode, 'base_url_changed_key_blocked');

      // 17e. Stop mock server -> discovery gracefully falls back to cache!
      await new Promise((resolve) => mockApi.close(resolve));
      const cachedFallback = await apiJson(baseUrl, '/api/models/discover', {
        method: 'POST',
        body: JSON.stringify({
          adapter: 'api',
          apiFormat: 'openai',
          apiBaseUrl: mockBase,
          apiKey: secretKey,
        }),
      });
      assert.equal(cachedFallback.status, 200);
      assert.equal(cachedFallback.data.ok, true);
      assert.equal(cachedFallback.data.fromCache, true);
      assert.equal(cachedFallback.data.source, 'cached');
      assert.equal(cachedFallback.data.models.length, 3);
      console.log('[test] PASS Scenario 17: OpenAI-compatible API discovery, cache fallback, key protection & reasoning_effort forwarding');
    }

    // Scenario 18 & 19: Same-Client Multi-Members, Model Prefs/Manual/Providers & MCP Control Policy
    {
      // Create 2 additional Codex members with different models & roles
      await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'codex-architect',
          name: 'GPT-6.2 Sol 架构师',
          role: '系统架构师',
          adapter: 'cli',
          config: { cliPreset: 'codex', cliModel: 'gpt-6.2-sol', codexReasoningEffort: 'high', codexSandbox: 'read-only' },
        }),
      });
      await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'codex-senior-dev',
          name: 'GPT-6.3 Astra 高级开发',
          role: '高级开发工程师',
          adapter: 'cli',
          config: { cliPreset: 'codex', cliModel: 'gpt-6.3-astra', codexReasoningEffort: 'xhigh', codexSandbox: 'workspace-write' },
        }),
      });
      const ags = (await apiJson(baseUrl, '/api/agents')).data.agents;
      const arch = ags.find((a) => a.id === 'codex-architect');
      const sdev = ags.find((a) => a.id === 'codex-senior-dev');
      assert.equal(arch?.config.cliModel, 'gpt-6.2-sol');
      assert.equal(sdev?.config.cliModel, 'gpt-6.3-astra');
      assert.equal(sdev?.config.codexReasoningEffort, 'xhigh');

      // Prefs (favorite + custom display name) & manual model & saved provider
      const prefRes = await apiJson(baseUrl, '/api/models/prefs', {
        method: 'PUT',
        body: JSON.stringify({
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          favorite: true,
          customDisplayName: '主力审计模型 Astra',
        }),
      });
      assert.equal(prefRes.status, 200);
      assert.equal(prefRes.data.pref.favorite, true);

      const provRes = await apiJson(baseUrl, '/api/providers', {
        method: 'POST',
        body: JSON.stringify({
          name: '测试中转站',
          apiFormat: 'openai',
          apiBaseUrl: 'https://relay.example.com/v1',
          apiKey: 'sk-provider-secret-000111222',
        }),
      });
      assert.equal(provRes.status, 200);
      assert.equal(provRes.data.provider.apiKey, '');
      assert.equal(provRes.data.provider.hasApiKey, true);

      // Scenario 19: Antigravity MCP reports external_controlled (never misleading forced switch)
      const mcpDisc = await apiJson(baseUrl, '/api/models/discover', {
        method: 'POST',
        body: JSON.stringify({ adapter: 'mcp' }),
      });
      assert.equal(mcpDisc.status, 200);
      assert.equal(mcpDisc.data.controlMode, 'external_controlled');
      console.log('[test] PASS Scenarios 18 & 19: Multi-member same client, model prefs/providers & MCP external-control policy');
    }

    // P1.6 Scenario 20: API Account Cache Isolation & Non-Clobbering Prefs
    {
      const isoServer = http.createServer((req, res) => {
        res.setHeader('Content-Type', 'application/json');
        const auth = String(req.headers.authorization || '');
        if (req.method === 'GET' && req.url?.endsWith('/models')) {
          if (auth.includes('key-account-AAA')) {
            res.end(JSON.stringify({ data: [{ id: 'model-from-aaa' }] }));
            return;
          }
          if (auth.includes('key-account-BBB')) {
            res.end(JSON.stringify({ data: [{ id: 'model-from-bbb' }] }));
            return;
          }
          res.statusCode = 401;
          res.end(JSON.stringify({ error: { message: 'unauthorized' } }));
          return;
        }
        res.statusCode = 404;
        res.end('{}');
      });
      await new Promise((resolve) => isoServer.listen(0, '127.0.0.1', resolve));
      const isoPort = isoServer.address().port;
      const isoUrl = `http://127.0.0.1:${isoPort}/v1`;
      try {
        const discA = await apiJson(baseUrl, '/api/models/discover', {
          method: 'POST',
          body: JSON.stringify({ adapter: 'api', apiFormat: 'openai', apiBaseUrl: isoUrl, apiKey: 'key-account-AAA' }),
        });
        assert.equal(discA.status, 200);
        assert.equal(discA.data.models[0].id, 'model-from-aaa');

        // Different key on same Base URL MUST NOT hit account A's cache!
        const discB = await apiJson(baseUrl, '/api/models/discover', {
          method: 'POST',
          body: JSON.stringify({ adapter: 'api', apiFormat: 'openai', apiBaseUrl: isoUrl, apiKey: 'key-account-BBB' }),
        });
        assert.equal(discB.status, 200);
        assert.equal(discB.data.models[0].id, 'model-from-bbb');
      } finally {
        await new Promise((resolve) => isoServer.close(resolve));
      }

      // After server shutdown, cached fallback stays strictly isolated per API key!
      const cacheA = await apiJson(baseUrl, '/api/models/discover', {
        method: 'POST',
        body: JSON.stringify({ adapter: 'api', apiFormat: 'openai', apiBaseUrl: isoUrl, apiKey: 'key-account-AAA' }),
      });
      const cacheB = await apiJson(baseUrl, '/api/models/discover', {
        method: 'POST',
        body: JSON.stringify({ adapter: 'api', apiFormat: 'openai', apiBaseUrl: isoUrl, apiKey: 'key-account-BBB' }),
      });
      const cacheC = await apiJson(baseUrl, '/api/models/discover', {
        method: 'POST',
        body: JSON.stringify({ adapter: 'api', apiFormat: 'openai', apiBaseUrl: isoUrl, apiKey: 'key-account-CCC' }),
      });
      assert.equal(cacheA.data.fromCache, true);
      assert.equal(cacheA.data.models[0].id, 'model-from-aaa');
      assert.equal(cacheB.data.fromCache, true);
      assert.equal(cacheB.data.models[0].id, 'model-from-bbb');
      assert.equal(cacheC.data.ok, false, 'Uncached key C must NOT hit key A or key B cache');

      // Non-clobbering prefs: favorite -> customDisplayName -> isUserDefault preserve all earlier flags
      await apiJson(baseUrl, '/api/models/prefs', {
        method: 'PUT',
        body: JSON.stringify({ provider: 'codex', modelId: 'gpt-6.2-sol', favorite: true }),
      });
      await apiJson(baseUrl, '/api/models/prefs', {
        method: 'PUT',
        body: JSON.stringify({ provider: 'codex', modelId: 'gpt-6.2-sol', customDisplayName: 'Sol 架构师' }),
      });
      const defPref = await apiJson(baseUrl, '/api/models/prefs', {
        method: 'PUT',
        body: JSON.stringify({ provider: 'codex', modelId: 'gpt-6.2-sol', isUserDefault: true }),
      });
      assert.equal(defPref.data.pref.favorite, true, 'Setting isUserDefault must preserve favorite');
      assert.equal(defPref.data.pref.customDisplayName, 'Sol 架构师', 'Setting isUserDefault must preserve customDisplayName');
      assert.equal(defPref.data.pref.isUserDefault, true);
      console.log('[test] PASS Scenario 20: Per-account API model cache isolation & non-clobbering preferences');
    }

    // P1.6 Scenario 21: Round Bounds Validation, 1+1 / 3+2 / 5+3 Caps & Project Defaults Persistence
    {
      // Out-of-bounds / non-integer validation
      for (const badPayload of [
        { pipelineId: 'dev-audit-loop', input: 'bad rounds 0', maxRoundsOverride: 0 },
        { pipelineId: 'dev-audit-loop', input: 'bad rounds 11', maxRoundsOverride: 11 },
        { pipelineId: 'dev-audit-loop', input: 'bad rounds float', maxRoundsOverride: 2.5 },
        { pipelineId: 'dev-audit-loop', input: 'bad final 0', maxRoundsOverride: 3, maxFinalFixRoundsOverride: 0 },
        { pipelineId: 'dev-audit-loop', input: 'bad final 6', maxRoundsOverride: 3, maxFinalFixRoundsOverride: 6 },
      ]) {
        const badRes = await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify(badPayload) });
        assert.equal(badRes.status, 400, `Expected HTTP 400 for invalid round payload ${JSON.stringify(badPayload)}`);
      }

      // Test 1+1, 3+2, 5+3 exact round caps via simulated dev + auditor rejecting until exhausted
      const combos = [
        { dev: 1, fin: 1 },
        { dev: 3, fin: 2 },
        { dev: 5, fin: 3 },
      ];
      for (const c of combos) {
        const wsCombo = makeTempDir(`combazation-combo-${c.dev}-${c.fin}-`);
        await setMockCliAgent(
          baseUrl,
          'deepseek-fish',
          '大肥鱼 DeepSeek',
          '开发工程师',
          "const fs=require('fs');const cur=Number(fs.existsSync('cnt.txt')?fs.readFileSync('cnt.txt','utf8'):0)+1;fs.writeFileSync('cnt.txt',String(cur));console.log('dev round '+cur);"
        );
        await setMockCliAgent(
          baseUrl,
          'gpt-astra',
          'GPT 6.3 Astra',
          '代码审计员',
          "const fs=require('fs');if(fs.existsSync('cnt.txt')){const cur=fs.readFileSync('cnt.txt','utf8');fs.writeFileSync('fix_'+Date.now()+'.txt',cur);}console.log('[VERDICT: REJECT]\\nNeeds fix.');",
          { codexSandbox: 'read-only' }
        );
        const startC = await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({
            pipelineId: 'dev-audit-loop',
            input: `验证 ${c.dev}+${c.fin} 轮次组合`,
            workspaceDir: wsCombo,
            maxRoundsOverride: c.dev,
            finalFixByAuditor: true,
            maxFinalFixRoundsOverride: c.fin,
          }),
        });
        assert.equal(startC.status, 201);
        const doneC = await waitForRunEnd(baseUrl, startC.data.run.id);
        assert.equal(doneC.maxRounds, c.dev);
        assert.equal(doneC.round, c.dev, `Dev rounds should stop at ${c.dev}`);
        assert.equal(doneC.finalFixMaxRounds, c.fin);
        assert.equal(doneC.finalizationHistory?.length, c.fin, `Finalization rounds should stop at ${c.fin}`);
        assert.equal(doneC.status, 'review_failed');
        fs.rmSync(wsCombo, { recursive: true, force: true });
      }

      // Project default rounds persistence & inheritance
      const projRoundDir = makeTempDir('combazation-proj-rounds-');
      await setMockCliAgent(baseUrl, 'gpt-astra', 'GPT 6.3 Astra', '代码审计员', "console.log('[VERDICT: APPROVE]\\nOK');", {
        codexSandbox: 'read-only',
      });
      const prCreated = (
        await apiJson(baseUrl, '/api/projects', {
          method: 'POST',
          body: JSON.stringify({ name: '轮次默认项目', path: projRoundDir }),
        })
      ).data.project;
      const prUpdated = await apiJson(baseUrl, `/api/projects/${prCreated.id}`, {
        method: 'PUT',
        body: JSON.stringify({ defaultMaxRounds: 4, defaultAutoFinalFix: true, defaultMaxFinalFixRounds: 3 }),
      });
      assert.equal(prUpdated.status, 200);
      assert.equal(prUpdated.data.project.defaultMaxRounds, 4);

      const inheritedRunStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'dev-audit-loop',
          input: '继承项目默认轮次测试',
          projectId: prCreated.id,
          workspaceDir: projRoundDir,
        }),
      });
      const inheritedRun = await waitForRunEnd(baseUrl, inheritedRunStart.data.run.id);
      assert.equal(inheritedRun.maxRounds, 4);
      assert.equal(inheritedRun.finalFixMaxRounds, 3);
      fs.rmSync(projRoundDir, { recursive: true, force: true });
      console.log('[test] PASS Scenario 21: Round validation, 1+1 / 3+2 / 5+3 caps & project default round persistence');
    }

    // P1.6 Scenario 22: Soft Delete, Restore, Running-Task Guard, Batch Ops & Disk Source Safety
    {
      const safeWs = makeTempDir('combazation-safe-delete-');
      const sourceFile = path.join(safeWs, 'important_src.txt');
      fs.writeFileSync(sourceFile, 'KEEP_THIS_SOURCE_FILE', 'utf8');

      // Slow mock agent to test running-task delete rejection
      await setMockCliAgent(
        baseUrl,
        'deepseek-fish',
        '大肥鱼 DeepSeek',
        '开发工程师',
        'setTimeout(() => console.log("finished slowly"), 1500);'
      );
      const runSlowStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'direct-relay',
          input: '运行中禁删与安全软删除测试',
          workspaceDir: safeWs,
          targetAgentOverride: 'deepseek-fish',
        }),
      });
      const runSlowId = runSlowStart.data.run.id;

      // Attempting to delete while running MUST fail with 400
      const delRunning = await apiJson(baseUrl, `/api/runs/${runSlowId}`, { method: 'DELETE' });
      assert.equal(delRunning.status, 400, 'Running task must not be deletable before stopping');

      const slowDone = await waitForRunEnd(baseUrl, runSlowId);
      assert.equal(slowDone.status, 'completed');

      // Soft delete -> moves to trashedRuns; important_src.txt MUST remain untouched
      const softRes = await apiJson(baseUrl, `/api/runs/${runSlowId}`, { method: 'DELETE' });
      assert.equal(softRes.status, 200);
      assert.ok(softRes.data.run?.deletedAt, 'Soft deleted run must have deletedAt timestamp');
      const stateAfterSoft = (await apiJson(baseUrl, '/api/state')).data;
      assert.ok(!stateAfterSoft.runs.some((r) => r.id === runSlowId), 'Soft deleted run must leave active runs list');
      assert.ok(stateAfterSoft.trashedRuns.some((r) => r.id === runSlowId), 'Soft deleted run must appear in trashedRuns');
      assert.equal(fs.readFileSync(sourceFile, 'utf8'), 'KEEP_THIS_SOURCE_FILE', 'Source file must NEVER be touched by soft delete');

      // Undo / restore
      const restoreRes = await apiJson(baseUrl, `/api/runs/${runSlowId}/restore`, { method: 'POST', body: '{}' });
      assert.equal(restoreRes.status, 200);
      const stateAfterRestore = (await apiJson(baseUrl, '/api/state')).data;
      assert.ok(stateAfterRestore.runs.some((r) => r.id === runSlowId), 'Restored run must return to active runs list');

      // Create second run, test batch archive -> delete -> permanent_delete confirmation gate
      const run2Start = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'direct-relay',
          input: '批量归档删除测试二',
          workspaceDir: safeWs,
          targetAgentOverride: 'deepseek-fish',
        }),
      });
      const run2Done = await waitForRunEnd(baseUrl, run2Start.data.run.id);
      const batchArch = await apiJson(baseUrl, '/api/runs/batch', {
        method: 'POST',
        body: JSON.stringify({ runIds: [runSlowId, run2Done.id], action: 'archive' }),
      });
      assert.equal(batchArch.status, 200);
      assert.equal(batchArch.data.processed.length, 2);

      const batchDel = await apiJson(baseUrl, '/api/runs/batch', {
        method: 'POST',
        body: JSON.stringify({ runIds: [runSlowId, run2Done.id], action: 'delete' }),
      });
      assert.equal(batchDel.status, 200);
      assert.equal(batchDel.data.processed.length, 2);

      const permUnconfirmed = await apiJson(baseUrl, '/api/runs/batch', {
        method: 'POST',
        body: JSON.stringify({ runIds: [runSlowId, run2Done.id], action: 'permanent_delete', confirmed: false }),
      });
      assert.equal(permUnconfirmed.status, 400, 'Permanent delete must require confirmed=true');

      const permConfirmed = await apiJson(baseUrl, '/api/runs/batch', {
        method: 'POST',
        body: JSON.stringify({ runIds: [runSlowId, run2Done.id], action: 'permanent_delete', confirmed: true }),
      });
      assert.equal(permConfirmed.status, 200);
      assert.equal(permConfirmed.data.processed.length, 2);

      // Source file on disk STILL untouched after permanent delete!
      assert.equal(fs.readFileSync(sourceFile, 'utf8'), 'KEEP_THIS_SOURCE_FILE', 'Disk project source files must NEVER be deleted');
      fs.rmSync(safeWs, { recursive: true, force: true });
      console.log('[test] PASS Scenario 22: Soft delete, restore, running-task guard, batch ops & disk source safety');
    }

    // P1.6 Scenario 23 & 24: Runtime Round Control, Anti-Loop Alerts & Path Check API
    {
      const loopWs = makeTempDir('combazation-antiloop-');
      // Dev makes ZERO file changes; Auditor repeats identical rejection reason every round
      await setMockCliAgent(
        baseUrl,
        'deepseek-fish',
        '大肥鱼 DeepSeek',
        '开发工程师',
        "console.log('analyzed codebase with zero file modifications');"
      );
      await setMockCliAgent(
        baseUrl,
        'gpt-astra',
        'GPT 6.3 Astra',
        '代码审计员',
        "console.log('[VERDICT: REJECT]\\nNull reference bug remains in main entry function line 42');",
        { codexSandbox: 'read-only' }
      );

      const loopStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'dev-audit-loop',
          input: '防死循环检测与轮次控制验收',
          workspaceDir: loopWs,
          maxRoundsOverride: 3,
          finalFixByAuditor: false,
        }),
      });
      const loopRunId = loopStart.data.run.id;
      const loopDone = await waitForRunEnd(baseUrl, loopRunId);
      assert.equal(loopDone.status, 'review_failed');
      assert.ok(Array.isArray(loopDone.loopAlerts) && loopDone.loopAlerts.length >= 2, 'Expected anti-loop alerts');
      assert.ok(loopDone.loopAlerts.some((a) => a.type === 'no_file_change'), 'Must detect consecutive rounds with no file changes');
      assert.ok(loopDone.loopAlerts.some((a) => a.type === 'repeated_audit_issue'), 'Must detect repeated identical audit rejection issues');

      // Runtime round-control validation & history recording
      const invalidCtrl = await apiJson(baseUrl, `/api/runs/${loopRunId}/round-control`, {
        method: 'POST',
        body: JSON.stringify({ action: 'set_rounds', maxRounds: 99 }),
      });
      assert.equal(invalidCtrl.status, 400);

      const addCtrl = await apiJson(baseUrl, `/api/runs/${loopRunId}/round-control`, {
        method: 'POST',
        body: JSON.stringify({ action: 'add_round' }),
      });
      assert.equal(addCtrl.status, 200);
      assert.equal(addCtrl.data.run.maxRounds, 4);
      assert.ok(
        addCtrl.data.run.messages.some((m) => String(m.content).includes('追加 1 轮开发机会')),
        'Round control actions must be recorded into task history'
      );

      // Path check endpoint
      const okPath = await apiJson(baseUrl, '/api/system/check-path', {
        method: 'POST',
        body: JSON.stringify({ path: loopWs }),
      });
      assert.equal(okPath.status, 200);
      assert.equal(okPath.data.ok, true);
      assert.equal(okPath.data.exists, true);
      assert.equal(okPath.data.writable, true);

      const badPath = await apiJson(baseUrl, '/api/system/check-path', {
        method: 'POST',
        body: JSON.stringify({ path: path.join(loopWs, 'does-not-exist-subdir') }),
      });
      assert.equal(badPath.status, 200);
      assert.equal(badPath.data.ok, false);
      assert.equal(badPath.data.exists, false);

      fs.rmSync(loopWs, { recursive: true, force: true });
      console.log('[test] PASS Scenarios 23 & 24: Runtime round control history, anti-loop alerts & path check API');
    }

    // P1.6.1 Scenario 25: Live In-Flight Runtime Round Controls (Dev + Finalization + Persistence + Idempotency + Guards)
    {
      await setMockCliAgent(
        baseUrl,
        'deepseek-fish',
        '大肥鱼 DeepSeek',
        '开发工程师',
        "require('fs').appendFileSync('qa.txt','x');setTimeout(()=>console.log('dev step done'),400);"
      );
      await setMockCliAgent(
        baseUrl,
        'gpt-astra',
        'GPT 6.3 Astra',
        '代码审计员',
        "setTimeout(()=>console.log('[VERDICT: REJECT]\\nNeeds fix.'),350);",
        { codexSandbox: 'read-only' }
      );

      async function waitForRunPred(runId, pred, timeoutMs = 20000) {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          const r = (await apiJson(baseUrl, `/api/runs/${runId}`)).data.run;
          if (pred(r)) return r;
          await new Promise((res) => setTimeout(res, 40));
        }
        throw new Error(`Timed out waiting for run predicate on ${runId}`);
      }

      async function runLiveControlCase({ label, max, fix, when, ctrl, pause = false, expect, extraCtrl }) {
        const dir = makeTempDir(`combazation-live-${label}-`);
        const started = await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({
            pipelineId: 'dev-audit-loop',
            workspaceDir: dir,
            input: `Live control ${label}`,
            maxRoundsOverride: max,
            finalFixByAuditor: fix > 0,
            ...(fix > 0 ? { maxFinalFixRoundsOverride: fix } : {}),
          }),
        });
        assert.equal(started.status, 201);
        const rid = started.data.run.id;
        await waitForRunPred(rid, (r) => r.status === 'running' && r.currentStepId === when);
        if (pause) {
          const pRes = await apiJson(baseUrl, `/api/runs/${rid}/pause`, { method: 'POST', body: '{}' });
          assert.equal(pRes.status, 200);
        }
        const ctrlRes = await apiJson(baseUrl, `/api/runs/${rid}/round-control`, {
          method: 'POST',
          body: JSON.stringify(ctrl),
        });
        assert.equal(ctrlRes.status, 200, `${label}: ctrlRes failed: ${JSON.stringify(ctrlRes.data)}`);
        if (extraCtrl) {
          await extraCtrl(rid, ctrlRes.data.run);
        }
        if (pause) {
          const rRes = await apiJson(baseUrl, `/api/runs/${rid}/resume`, { method: 'POST', body: '{}' });
          assert.equal(rRes.status, 200);
        }
        const done = await waitForRunEnd(baseUrl, rid, 30000);
        const devCalls = fs.readFileSync(path.join(dir, 'qa.txt'), 'utf8').length;
        const ctrlMsgs = (done.messages || []).filter((m) => m.metadata?.kind === 'round_control');
        const ctrlAlerts = (done.loopAlerts || []).filter((a) => a.type === 'control_action');

        if (expect.round !== undefined) assert.equal(done.round, expect.round, `${label}: round mismatch`);
        if (expect.max !== undefined) assert.equal(done.maxRounds, expect.max, `${label}: maxRounds mismatch`);
        if (expect.auto !== undefined) assert.equal(Boolean(done.finalFixByAuditor), expect.auto, `${label}: auto mismatch`);
        if (expect.fixMax !== undefined) assert.equal(done.finalFixMaxRounds, expect.fixMax, `${label}: fixMax mismatch`);
        if (expect.fixCount !== undefined) assert.equal(done.finalizationHistory?.length || 0, expect.fixCount, `${label}: fixCount mismatch`);
        if (expect.devCalls !== undefined) assert.equal(devCalls, expect.devCalls, `${label}: devCalls mismatch`);
        if (expect.messages !== undefined) assert.equal(ctrlMsgs.length, expect.messages, `${label}: round_control messages must persist`);
        if (expect.alerts !== undefined) assert.equal(ctrlAlerts.length, expect.alerts, `${label}: control_action alerts mismatch`);

        // Verify persisted run JSON on disk matches API
        const persistedRaw = fs.readFileSync(path.join(tempDataDir, 'runs', `${rid}.json`), 'utf8');
        const persisted = JSON.parse(persistedRaw);
        assert.equal((persisted.messages || []).filter((m) => m.metadata?.kind === 'round_control').length, expect.messages ?? ctrlMsgs.length);

        fs.rmSync(dir, { recursive: true, force: true });
        return done;
      }

      // 1-9: Codex 8 cases + skip-final
      await runLiveControlCase({
        label: 'lower',
        max: 3,
        fix: 0,
        when: 'implement',
        pause: true,
        ctrl: { action: 'set_rounds', maxRounds: 1 },
        expect: { round: 1, max: 1, fixCount: 0, devCalls: 1, messages: 1, alerts: 1 },
      });
      await runLiveControlCase({
        label: 'add',
        max: 1,
        fix: 0,
        when: 'implement',
        ctrl: { action: 'add_round' },
        expect: { round: 2, max: 2, fixCount: 0, devCalls: 2, messages: 1, alerts: 1 },
      });
      await runLiveControlCase({
        label: 'stop',
        max: 3,
        fix: 2,
        when: 'implement',
        ctrl: { action: 'stop_after_round' },
        expect: { round: 1, fixCount: 0, devCalls: 1, messages: 1, alerts: 1 },
      });
      await runLiveControlCase({
        label: 'skip',
        max: 3,
        fix: 2,
        when: 'implement',
        ctrl: { action: 'skip_to_manual' },
        expect: { round: 1, fixCount: 0, devCalls: 1, messages: 1, alerts: 1 },
      });
      await runLiveControlCase({
        label: 'takeover',
        max: 3,
        fix: 1,
        when: 'implement',
        ctrl: { action: 'trigger_auditor_fix' },
        expect: { round: 1, fixCount: 1, devCalls: 1, messages: 1, alerts: 1 },
      });
      await runLiveControlCase({
        label: 'stop-final',
        max: 1,
        fix: 3,
        when: 'auditor-fix',
        ctrl: { action: 'stop_after_round' },
        expect: { round: 1, fixCount: 1, devCalls: 1, messages: 1, alerts: 1 },
      });
      await runLiveControlCase({
        label: 'skip-final',
        max: 1,
        fix: 3,
        when: 'auditor-fix',
        ctrl: { action: 'skip_to_manual' },
        expect: { round: 1, fixCount: 1, devCalls: 1, messages: 1, alerts: 1 },
      });
      await runLiveControlCase({
        label: 'lower-final',
        max: 1,
        fix: 3,
        when: 'auditor-fix',
        ctrl: { action: 'set_rounds', maxRounds: 1, finalFixMaxRounds: 1 },
        expect: { round: 1, fixMax: 1, fixCount: 1, devCalls: 1, messages: 1, alerts: 1 },
      });
      await runLiveControlCase({
        label: 'edit-like-ui',
        max: 2,
        fix: 0,
        when: 'implement',
        pause: true,
        ctrl: { action: 'set_rounds', maxRounds: 3, finalFixMaxRounds: 2 },
        expect: { round: 3, auto: false, fixCount: 0, devCalls: 3, messages: 1, alerts: 1 },
      });

      // 10: Double consecutive adjustment (3 -> 5 -> 2) retains both control records
      await runLiveControlCase({
        label: 'double-adjust',
        max: 3,
        fix: 0,
        when: 'implement',
        pause: true,
        ctrl: { action: 'set_rounds', maxRounds: 5 },
        extraCtrl: async (rid) => {
          const second = await apiJson(baseUrl, `/api/runs/${rid}/round-control`, {
            method: 'POST',
            body: JSON.stringify({ action: 'set_rounds', maxRounds: 2 }),
          });
          assert.equal(second.status, 200);
          assert.equal(second.data.run.maxRounds, 2);
        },
        expect: { round: 2, max: 2, fixCount: 0, devCalls: 2, messages: 2, alerts: 2 },
      });

      // 11 & 12: Duplicate submission idempotency & unsupported stage rejection in finalization phase
      await runLiveControlCase({
        label: 'dup-and-stage-guard',
        max: 1,
        fix: 3,
        when: 'auditor-fix',
        ctrl: { action: 'stop_after_round' },
        extraCtrl: async (rid) => {
          const dupStop = await apiJson(baseUrl, `/api/runs/${rid}/round-control`, {
            method: 'POST',
            body: JSON.stringify({ action: 'stop_after_round' }),
          });
          assert.equal(dupStop.status, 200);
          assert.equal(dupStop.data.alreadyApplied, true);

          const badAdd = await apiJson(baseUrl, `/api/runs/${rid}/round-control`, {
            method: 'POST',
            body: JSON.stringify({ action: 'add_round' }),
          });
          assert.equal(badAdd.status, 400);

          const badTakeover = await apiJson(baseUrl, `/api/runs/${rid}/round-control`, {
            method: 'POST',
            body: JSON.stringify({ action: 'trigger_auditor_fix' }),
          });
          assert.equal(badTakeover.status, 400);
        },
        expect: { round: 1, fixCount: 1, devCalls: 1, messages: 1, alerts: 1 },
      });

      // 12b: Unsupported mode rejection (direct-relay / single_ai & code-review-only)
      const singleStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: 'direct-relay', collabMode: 'single_ai', input: '单 AI 模式' }),
      });
      const singleCtrl = await apiJson(baseUrl, `/api/runs/${singleStart.data.run.id}/round-control`, {
        method: 'POST',
        body: JSON.stringify({ action: 'add_round' }),
      });
      assert.equal(singleCtrl.status, 400);
      await waitForRunEnd(baseUrl, singleStart.data.run.id);

      console.log('[test] PASS Scenario 25: All live in-flight runtime round controls, finalization stops, persistence & guards');
    }

    // P1.6.2 Scenario 26: Pause Persistence Across Active Subprocesses, Continue vs Add Semantics & Re-Takeover Batch Counting
    {
      await setMockCliAgent(
        baseUrl,
        'deepseek-fish',
        '大肥鱼 DeepSeek',
        '开发工程师',
        "require('fs').appendFileSync('qa.txt','x');setTimeout(()=>console.log('dev step'),380);"
      );
      await setMockCliAgent(
        baseUrl,
        'gpt-astra',
        'GPT 6.3 Astra',
        '代码审计员',
        "setTimeout(()=>console.log('[VERDICT: REJECT]\\nNeeds fix.'),350);",
        { codexSandbox: 'read-only' }
      );

      async function waitPred26(runId, pred, timeoutMs = 20000) {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          const r = (await apiJson(baseUrl, `/api/runs/${runId}`)).data.run;
          if (pred(r)) return r;
          await new Promise((res) => setTimeout(res, 40));
        }
        throw new Error(`Timed out waiting for predicate on ${runId}`);
      }

      // 26a: Pause during active implement, audit, and auditor-fix -> stays paused > 1.2s after subprocess ends, single resume continues
      for (const phase of ['implement', 'audit', 'auditor-fix']) {
        const wsP = makeTempDir(`combazation-pause-${phase}-`);
        const sP = await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({
            pipelineId: 'dev-audit-loop',
            workspaceDir: wsP,
            input: `Pause check ${phase}`,
            maxRoundsOverride: phase === 'audit' ? 2 : 1,
            finalFixByAuditor: phase === 'auditor-fix',
            ...(phase === 'auditor-fix' ? { maxFinalFixRoundsOverride: 1 } : {}),
          }),
        });
        const rid = sP.data.run.id;
        await waitPred26(rid, (r) => r.status === 'running' && r.currentStepId === phase);
        const pRes = await apiJson(baseUrl, `/api/runs/${rid}/pause`, { method: 'POST', body: '{}' });
        assert.equal(pRes.status, 200);
        await new Promise((res) => setTimeout(res, 1100));
        const held = (await apiJson(baseUrl, `/api/runs/${rid}`)).data.run;
        assert.equal(held.status, 'paused', `${phase}: must remain paused after child subprocess finishes`);
        assert.equal(held.currentStepId, phase, `${phase}: must not advance to next step while paused`);
        if (phase === 'implement') assert.equal(held.round, 1);

        const resRes = await apiJson(baseUrl, `/api/runs/${rid}/resume`, { method: 'POST', body: '{}' });
        assert.equal(resRes.status, 200);
        const doneP = await waitForRunEnd(baseUrl, rid, 25000);
        assert.equal(doneP.status, 'review_failed');
        fs.rmSync(wsP, { recursive: true, force: true });
      }

      // 26b: Stop early at 1/3 -> takeover extra_round keeps maxRounds === 3 and completes at 3/3
      const wsRes = makeTempDir('combazation-resume-1of3-');
      const rRes = (
        await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({ pipelineId: 'dev-audit-loop', workspaceDir: wsRes, input: 'Resume 1/3', maxRoundsOverride: 3, finalFixByAuditor: false }),
        })
      ).data.run;
      await waitPred26(rRes.id, (r) => r.status === 'running' && r.currentStepId === 'implement');
      await apiJson(baseUrl, `/api/runs/${rRes.id}/round-control`, { method: 'POST', body: JSON.stringify({ action: 'stop_after_round' }) });
      await waitForRunEnd(baseUrl, rRes.id);
      const contRes = await apiJson(baseUrl, `/api/runs/${rRes.id}/takeover`, { method: 'POST', body: JSON.stringify({ action: 'extra_round' }) });
      assert.equal(contRes.status, 200);
      assert.equal(contRes.data.run.maxRounds, 3, 'Continuing with remaining rounds must keep maxRounds at 3');
      const doneRes = await waitForRunEnd(baseUrl, rRes.id, 25000);
      assert.equal(doneRes.maxRounds, 3);
      assert.equal(doneRes.round, 3);
      assert.equal(fs.readFileSync(path.join(wsRes, 'qa.txt'), 'utf8').length, 3);
      fs.rmSync(wsRes, { recursive: true, force: true });

      // 26c: Exhausted 1/1 -> add_round (max=2) -> takeover extra_round runs ONLY 1 more round (total 2/2)
      const wsAdd = makeTempDir('combazation-add-then-cont-');
      const rAdd = (
        await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({ pipelineId: 'dev-audit-loop', workspaceDir: wsAdd, input: 'Add then continue', maxRoundsOverride: 1, finalFixByAuditor: false }),
        })
      ).data.run;
      await waitForRunEnd(baseUrl, rAdd.id);
      await apiJson(baseUrl, `/api/runs/${rAdd.id}/round-control`, { method: 'POST', body: JSON.stringify({ action: 'add_round' }) });
      const contAdd = await apiJson(baseUrl, `/api/runs/${rAdd.id}/takeover`, { method: 'POST', body: JSON.stringify({ action: 'extra_round' }) });
      assert.equal(contAdd.data.run.maxRounds, 2);
      const doneAdd = await waitForRunEnd(baseUrl, rAdd.id, 25000);
      assert.equal(doneAdd.maxRounds, 2);
      assert.equal(doneAdd.round, 2);
      assert.equal(fs.readFileSync(path.join(wsAdd, 'qa.txt'), 'utf8').length, 2);
      fs.rmSync(wsAdd, { recursive: true, force: true });

      // 26d: Cap 10 enforcement (1/10 keep max=10; exhausted 10/10 rejects extra_round with HTTP 400, never 11)
      const ws10 = makeTempDir('combazation-cap10-');
      const r10 = (
        await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({ pipelineId: 'dev-audit-loop', workspaceDir: ws10, input: 'Cap 10 test', maxRoundsOverride: 10, finalFixByAuditor: false }),
        })
      ).data.run;
      await waitPred26(r10.id, (r) => r.status === 'running' && r.currentStepId === 'implement');
      await apiJson(baseUrl, `/api/runs/${r10.id}/round-control`, { method: 'POST', body: JSON.stringify({ action: 'stop_after_round' }) });
      await waitForRunEnd(baseUrl, r10.id);
      const cont10 = await apiJson(baseUrl, `/api/runs/${r10.id}/takeover`, { method: 'POST', body: JSON.stringify({ action: 'extra_round' }) });
      assert.equal(cont10.status, 200);
      assert.equal(cont10.data.run.maxRounds, 10);
      await apiJson(baseUrl, `/api/runs/${r10.id}/round-control`, { method: 'POST', body: JSON.stringify({ action: 'stop_after_round' }) });
      await waitForRunEnd(baseUrl, r10.id);

      // Verify exhausted 10/10 rejects extra_round with HTTP 400 and never bumps to 11
      await setMockCliAgent(baseUrl, 'deepseek-fish', '大肥鱼 DeepSeek', '开发工程师', "console.log('fast dev');");
      await setMockCliAgent(baseUrl, 'gpt-astra', 'GPT 6.3 Astra', '代码审计员', "console.log('[VERDICT: REJECT]\\nNo');", { codexSandbox: 'read-only' });
      const r10Full = (
        await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({ pipelineId: 'dev-audit-loop', workspaceDir: ws10, input: 'Exhaust 10', maxRoundsOverride: 10, finalFixByAuditor: false }),
        })
      ).data.run;
      const done10Full = await waitForRunEnd(baseUrl, r10Full.id, 30000);
      assert.equal(done10Full.round, 10);
      assert.equal(done10Full.maxRounds, 10);
      const over10 = await apiJson(baseUrl, `/api/runs/${r10Full.id}/takeover`, { method: 'POST', body: JSON.stringify({ action: 'extra_round' }) });
      assert.equal(over10.status, 400, 'Exhausted 10/10 must reject extra_round instead of bumping to 11');
      await setMockCliAgent(baseUrl, 'deepseek-fish', '大肥鱼 DeepSeek', '开发工程师', "require('fs').appendFileSync('qa.txt','x');setTimeout(()=>console.log('dev step'),380);");
      await setMockCliAgent(baseUrl, 'gpt-astra', 'GPT 6.3 Astra', '代码审计员', "setTimeout(()=>console.log('[VERDICT: REJECT]\\nNeeds fix.'),350);", { codexSandbox: 'read-only' });

      fs.rmSync(ws10, { recursive: true, force: true });

      // 26e: Manual auditor re-takeover immediately leaves review_failed, preserves batch+cumulative history, never shows 2/1
      const wsRetake = makeTempDir('combazation-retakeover-');
      const rRetake = (
        await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({ pipelineId: 'dev-audit-loop', workspaceDir: wsRetake, input: 'Re-takeover counts', maxRoundsOverride: 1, finalFixByAuditor: true, maxFinalFixRoundsOverride: 1 }),
        })
      ).data.run;
      await waitForRunEnd(baseUrl, rRetake.id);
      const tRes = await apiJson(baseUrl, `/api/runs/${rRetake.id}/takeover`, { method: 'POST', body: JSON.stringify({ action: 'auditor_fix' }) });
      assert.equal(tRes.status, 200);
      const immediate = (await apiJson(baseUrl, `/api/runs/${rRetake.id}`)).data.run;
      assert.equal(immediate.status, 'running', 'Takeover must immediately leave review_failed into running');
      const doneRetake = await waitForRunEnd(baseUrl, rRetake.id, 25000);
      assert.equal(doneRetake.finalizationHistory.length, 2);
      assert.equal(doneRetake.finalFixBatchCount, 2);
      assert.equal(doneRetake.finalFixBatchExecuted, 1);
      assert.ok(!/2\s*\/\s*1/.test(doneRetake.error || ''), `Error summary must NEVER show 2/1: ${doneRetake.error}`);
      assert.ok(doneRetake.error.includes('本次审计官接管修复 1/1 轮（累计修复 2 轮）'));
      const mdRetake = await (await fetch(`${baseUrl}/api/runs/${rRetake.id}/export`)).text();
      assert.ok(mdRetake.includes('累计收尾') && mdRetake.includes('第 2 次接管'));
      fs.rmSync(wsRetake, { recursive: true, force: true });

      console.log('[test] PASS Scenario 26: Pause across phases, continue vs add semantics, cap 10 & re-takeover batch counts');
    }

    // =========================================================================
    // P2.0 Scenario 27: Custom Workflows, Parameter Precedence, Capabilities,
    //                   Prompt Validation/Preview, Secret-Free Snapshot Freeze,
    //                   MCP + REST Consistency & Read-Only/Roundtable Separation
    // =========================================================================
    {
      // 27.1: Cloned custom template vs stale Home defaults conflict
      await apiJson(baseUrl, '/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          defaultMaxRounds: 3,
          autoFinalFixByAuditor: true,
          defaultMaxFinalFixRounds: 2,
        }),
      });

      const markerLog = [];
      await setMockCliAgent(
        baseUrl,
        'p20-dev-c',
        'Mock Dev C',
        '开发工程师',
        [
          "const fs = require('fs');",
          "const inp = fs.readFileSync(0, 'utf8');",
          "fs.writeFileSync('p20_dev_trace.txt', inp + '\\nMODEL=' + (process.env.AI_COMBAZATION_MODEL || '') + '\\nEFFORT=' + (process.env.AI_COMBAZATION_REASONING_EFFORT || ''), 'utf8');",
          "fs.writeFileSync('deliverable.js', 'module.exports = { ok: true };\\n', 'utf8');",
          "console.log('DEV_C_DONE model=' + (process.env.AI_COMBAZATION_MODEL || 'default'));",
        ].join(' '),
        { cliModel: 'c-default-model', reasoningEffort: 'medium' }
      );
      await setMockCliAgent(
        baseUrl,
        'p20-aud-d',
        'Mock Auditor D',
        '代码审计员',
        [
          "const fs = require('fs');",
          "const inp = fs.readFileSync(0, 'utf8');",
          "fs.appendFileSync('p20_aud_trace.txt', '\\n---AUDIT---\\n' + inp);",
          "if (fs.existsSync('approve_flag.txt')) { console.log('[VERDICT: APPROVE]\\nLGTM from D'); }",
          "else { console.log('[VERDICT: REJECT]\\nNeeds fix from D'); }",
        ].join(' '),
        { codexSandbox: 'read-only', cliModel: 'd-default-model' }
      );
      // Poison built-in default agents to fail loudly if ever mistakenly invoked by cloned template!
      await setMockCliAgent(
        baseUrl,
        'deepseek-fish',
        'Built-in A Trap',
        '开发工程师',
        "console.error('STALE_AGENT_A_CALLED'); process.exit(2);"
      );
      await setMockCliAgent(
        baseUrl,
        'gpt-astra',
        'Built-in B Trap',
        '代码审计员',
        "console.error('STALE_AGENT_B_CALLED'); process.exit(2);",
        { codexSandbox: 'read-only' }
      );

      // Clone built-in dev-audit-loop
      const cloneRes = await apiJson(baseUrl, '/api/pipelines/dev-audit-loop/clone', {
        method: 'POST',
        body: JSON.stringify({
          id: 'p20-custom-dev',
          name: 'P2.0 定制开发审计流',
        }),
      });
      assert.equal(cloneRes.status, 201);
      const cloned = cloneRes.data.pipeline;
      assert.equal(cloned.isBuiltin, false);
      assert.equal(cloned.version, 1);
      assert.equal(cloned.revision, 1);

      // Edit clone -> assign C/D (keeping implement/audit step IDs!), unique double-brace prompt, 2 rounds, autoFinalFix OFF
      const updatedSteps = cloned.steps.map((s) =>
        s.id === 'implement'
          ? {
              ...s,
              agentId: 'p20-dev-c',
              promptTemplate: 'P20_CUSTOM_MARKER\n需求：{{input}}\n轮次：{{round}}/{{max_rounds}}\n{{#if last_audit}}意见：{{last_audit}}{{/if}}',
            }
          : {
              ...s,
              agentId: 'p20-aud-d',
              maxRounds: 2,
              promptTemplate: 'P20_AUD_MARKER\n需求：{{input}}\n开发说明：{{prev_output}}\n测试：{{test_results}}',
            }
      );
      const putClone = await apiJson(baseUrl, '/api/pipelines/p20-custom-dev', {
        method: 'PUT',
        body: JSON.stringify({
          expectedRevision: cloned.revision,
          defaultMaxRounds: 2,
          defaultAutoFinalFix: false,
          defaultMaxFinalFixRounds: 0,
          steps: updatedSteps,
        }),
      });
      assert.equal(putClone.status, 200);
      assert.equal(putClone.data.pipeline.version, 2);
      assert.equal(putClone.data.pipeline.revision, 2);

      // Preview double-brace prompt API check
      const prevRes = await apiJson(baseUrl, '/api/pipelines/preview-prompt', {
        method: 'POST',
        body: JSON.stringify({
          promptTemplate: updatedSteps[0].promptTemplate,
          validStepIds: ['implement', 'audit'],
        }),
      });
      assert.equal(prevRes.status, 200);
      assert.ok(prevRes.data.rendered.includes('P20_CUSTOM_MARKER'));
      assert.ok(!prevRes.data.rendered.includes('{{input}}'));
      assert.equal(prevRes.data.unknownVariables.length, 0);

      // Launch WITHOUT explicit overrides (must ignore stale Home roles/rounds=3/autoFinalFix=true!)
      const ws27_1 = makeTempDir('combazation-p20-1-');
      const run27_1Start = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'p20-custom-dev',
          collabMode: 'custom_workflow',
          input: '验证模板参数优先级',
          workspaceDir: ws27_1,
          // Even if a stale caller sent legacy roles, custom workflow must ignore developer/auditor alias
          roleAssignments: { developer: 'deepseek-fish', auditor: 'gpt-astra' },
        }),
      });
      assert.equal(run27_1Start.status, 201);
      const done27_1 = await waitForRunEnd(baseUrl, run27_1Start.data.run.id);
      assert.equal(done27_1.pipelineId, 'p20-custom-dev');
      assert.equal(done27_1.pipelineVersion, 2);
      assert.equal(done27_1.status, 'review_failed');
      assert.equal(done27_1.round, 2, 'Custom pipeline 2 rounds must override global default 3');
      assert.equal(done27_1.maxRounds, 2);
      assert.equal(done27_1.finalFixByAuditor, false, 'Custom autoFinalFix=false must override global true');
      assert.equal(done27_1.finalizationHistory.length, 0, 'Must NOT enter auditor finalization');
      assert.ok(done27_1.messages.some((m) => m.fromAgentId === 'p20-dev-c'));
      assert.ok(done27_1.messages.some((m) => m.fromAgentId === 'p20-aud-d'));
      assert.ok(!done27_1.messages.some((m) => m.fromAgentId === 'deepseek-fish' || m.fromAgentId === 'gpt-astra'));
      const traceC = fs.readFileSync(path.join(ws27_1, 'p20_dev_trace.txt'), 'utf8');
      assert.ok(traceC.includes('P20_CUSTOM_MARKER'));
      assert.ok(!traceC.includes('{{input}}'));
      const traceD = fs.readFileSync(path.join(ws27_1, 'p20_aud_trace.txt'), 'utf8');
      assert.ok(traceD.includes('P20_AUD_MARKER'));
      assert.ok(Array.isArray(done27_1.nodeExecutions) && done27_1.nodeExecutions.length >= 4);
      assert.ok(done27_1.nodeExecutions.every((ne) => ne.executionId && ne.status === 'completed'));

      // 27.2: One-time per-run overrides (stepOverrides + maxRoundsOverride=1), isolated from template & agent defaults
      const ws27_2a = makeTempDir('combazation-p20-2a-');
      const r27_2a = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'p20-custom-dev',
          input: '单次节点覆盖验证',
          workspaceDir: ws27_2a,
          maxRoundsOverride: 1,
          stepOverrides: {
            implement: { modelOverride: 'p20-once-model', reasoningEffortOverride: 'xhigh' },
          },
        }),
      });
      assert.equal(r27_2a.status, 201);
      const done27_2a = await waitForRunEnd(baseUrl, r27_2a.data.run.id);
      assert.equal(done27_2a.maxRounds, 1);
      assert.equal(done27_2a.round, 1);
      const trace2a = fs.readFileSync(path.join(ws27_2a, 'p20_dev_trace.txt'), 'utf8');
      assert.ok(trace2a.includes('MODEL=p20-once-model'), 'Child process must receive step modelOverride');
      assert.ok(trace2a.includes('EFFORT=xhigh'), 'Child process must receive step reasoningEffortOverride');
      // Verify stored agent C & template were NOT mutated
      const agentCAfter = (await apiJson(baseUrl, '/api/state')).data.agents.find((a) => a.id === 'p20-dev-c');
      assert.equal(agentCAfter.config.cliModel, 'c-default-model');
      // Run again WITHOUT overrides -> restores template 2 rounds & default model
      const ws27_2b = makeTempDir('combazation-p20-2b-');
      const r27_2b = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'p20-custom-dev',
          input: '恢复模板默认验证',
          workspaceDir: ws27_2b,
        }),
      });
      const done27_2b = await waitForRunEnd(baseUrl, r27_2b.data.run.id);
      assert.equal(done27_2b.maxRounds, 2);
      const trace2b = fs.readFileSync(path.join(ws27_2b, 'p20_dev_trace.txt'), 'utf8');
      assert.ok(trace2b.includes('MODEL=c-default-model'));
      fs.rmSync(ws27_1, { recursive: true, force: true });
      fs.rmSync(ws27_2a, { recursive: true, force: true });
      fs.rmSync(ws27_2b, { recursive: true, force: true });

      // 27.3: Custom code_dev 4 gate paths (reject->approve, cap->review_failed, test fail+approve, no deliverable+approve)
      const ws27_3 = makeTempDir('combazation-p20-3-');
      await setMockCliAgent(
        baseUrl,
        'p20-aud-d',
        'Mock Auditor D',
        '代码审计员',
        [
          "const fs = require('fs');",
          "fs.readFileSync(0, 'utf8');",
          "if (fs.existsSync('r2.ok')) { console.log('[VERDICT: APPROVE]\\nFixed on round 2'); }",
          "else { fs.writeFileSync('r2.ok', '1'); console.log('[VERDICT: REJECT]\\nFix on r2'); }",
        ].join(' '),
        { codexSandbox: 'read-only', cliModel: 'd-default-model' }
      );
      // Use clean directory for APPROVE path with passing test command
      fs.writeFileSync(path.join(ws27_3, 'unit.test.js'), 'console.log("ok"); process.exit(0);', 'utf8');
      const r3a = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'p20-custom-dev',
          input: '拒绝后通过测试',
          workspaceDir: ws27_3,
          testCommand: 'node unit.test.js',
        }),
      });
      const done3a = await waitForRunEnd(baseUrl, r3a.data.run.id);
      assert.equal(done3a.status, 'completed');
      assert.equal(done3a.round, 2);
      const md3a = await (await fetch(`${baseUrl}/api/runs/${done3a.id}/export`)).text();
      assert.ok(md3a.includes('P2.0 定制开发审计流') && md3a.includes('v2'));

      // Failing testCommand + APPROVE -> blocked by completion gate!
      const ws27_3b = makeTempDir('combazation-p20-3b-');
      fs.writeFileSync(path.join(ws27_3b, 'fail.test.js'), 'process.exit(1);', 'utf8');
      await setMockCliAgent(
        baseUrl,
        'p20-aud-d',
        'Mock Auditor D',
        '代码审计员',
        "require('fs').readFileSync(0,'utf8'); console.log('[VERDICT: APPROVE]\\nLooks ok');",
        { codexSandbox: 'read-only' }
      );
      const r3c = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'p20-custom-dev',
          input: '测试失败门禁拦截',
          workspaceDir: ws27_3b,
          maxRoundsOverride: 1,
          testCommand: 'node fail.test.js',
        }),
      });
      const done3c = await waitForRunEnd(baseUrl, r3c.data.run.id);
      assert.equal(done3c.status, 'review_failed', 'Failing test must block APPROVE even on custom pipeline');

      // No deliverable files + APPROVE -> blocked by gate!
      const ws27_3d = makeTempDir('combazation-p20-3d-');
      await setMockCliAgent(
        baseUrl,
        'p20-dev-nodisk',
        'Mock Dev NoDisk',
        '开发工程师',
        "require('fs').readFileSync(0,'utf8'); console.log('Only talked, created zero files');"
      );
      const r3d = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'p20-custom-dev',
          input: '无文件变更门禁拦截',
          workspaceDir: ws27_3d,
          maxRoundsOverride: 1,
          stepOverrides: { implement: { agentId: 'p20-dev-nodisk' } },
        }),
      });
      const done3d = await waitForRunEnd(baseUrl, r3d.data.run.id);
      assert.equal(done3d.status, 'review_failed', 'Missing deliverables must block APPROVE on code_dev custom pipeline');
      fs.rmSync(ws27_3, { recursive: true, force: true });
      fs.rmSync(ws27_3b, { recursive: true, force: true });
      fs.rmSync(ws27_3d, { recursive: true, force: true });

      // 27.4: Snapshot freeze across template edit & deletion + legacy run compatibility
      const ws27_4 = makeTempDir('combazation-p20-4-');
      await setMockCliAgent(
        baseUrl,
        'p20-slow-c',
        'Slow Dev C',
        '开发工程师',
        "const fs = require('fs'); fs.readFileSync(0,'utf8'); setTimeout(()=>{ fs.writeFileSync('frozen.js','1'); console.log('V2_SNAP_DEV'); }, 650);"
      );
      const freezeClone = (
        await apiJson(baseUrl, '/api/pipelines', {
          method: 'POST',
          body: JSON.stringify({
            id: 'p20-freeze-test',
            name: '快照冻结工作流',
            description: 'Test freeze',
            purpose: 'code_dev',
            defaultMaxRounds: 1,
            defaultAutoFinalFix: false,
            steps: [
              { id: 's1', name: '开发', agentId: 'p20-slow-c', stepType: 'work', promptTemplate: 'SNAP_V1 {{input}}' },
              { id: 's2', name: '审计', agentId: 'p20-aud-d', stepType: 'audit', loopTargetStepId: 's1', maxRounds: 1, promptTemplate: 'SNAP_AUD_V1 {{prev_output}}' },
            ],
          }),
        })
      ).data.pipeline;
      const runFreezeStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: 'p20-freeze-test', input: '快照冻结测试', workspaceDir: ws27_4 }),
      });
      assert.equal(runFreezeStart.status, 201);
      const freezeRunId = runFreezeStart.data.run.id;
      await apiJson(baseUrl, `/api/runs/${freezeRunId}/pause`, { method: 'POST', body: '{}' });
      // Edit template to v2 with completely different broken steps, THEN DELETE IT!
      const putV2 = await apiJson(baseUrl, '/api/pipelines/p20-freeze-test', {
        method: 'PUT',
        body: JSON.stringify({
          expectedRevision: freezeClone.revision,
          name: '快照冻结工作流-v2',
          steps: [
            { id: 's1', name: '开发V2', agentId: 'p20-dev-c', stepType: 'work', promptTemplate: 'BROKEN_V2 {{input}}' },
          ],
        }),
      });
      assert.equal(putV2.status, 200);
      assert.equal(putV2.data.pipeline.version, 2);
      const delFreeze = await apiJson(baseUrl, '/api/pipelines/p20-freeze-test', { method: 'DELETE' });
      assert.equal(delFreeze.status, 200);
      // Resume v1 run -> must complete cleanly using frozen v1 snapshot!
      await apiJson(baseUrl, `/api/runs/${freezeRunId}/resume`, { method: 'POST', body: '{}' });
      const doneFreeze = await waitForRunEnd(baseUrl, freezeRunId);
      assert.equal(doneFreeze.status, 'completed');
      assert.equal(doneFreeze.pipelineVersion, 1);
      assert.equal(doneFreeze.pipelineSnapshot.pipelineName, '快照冻结工作流');
      const mdFreeze = await (await fetch(`${baseUrl}/api/runs/${freezeRunId}/export`)).text();
      assert.ok(mdFreeze.includes('快照 v1'));
      // Launching a NEW run with deleted pipelineId must return 404 (NO fallback to dev-audit-loop!)
      const launchDeleted = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: 'p20-freeze-test', input: '已删工作流拦截测试' }),
      });
      assert.equal(launchDeleted.status, 404);
      // Legacy run without snapshot remains readable & exportable
      const legacyRun = (await apiJson(baseUrl, '/api/runs/run_3a26ed1c3318')).data.run;
      assert.equal(legacyRun.isLegacyCompat, true);
      const legacyMd = await fetch(`${baseUrl}/api/runs/run_3a26ed1c3318/export`);
      assert.equal(legacyMd.status, 200);
      fs.rmSync(ws27_4, { recursive: true, force: true });

      // 27.5: Roundtable clone & Read-only clone capabilities separation
      const rtClone = (
        await apiJson(baseUrl, '/api/pipelines/two-ai-dialogue/clone', {
          method: 'POST',
          body: JSON.stringify({ id: 'p20-rt-clone', name: 'P2.0 圆桌克隆' }),
        })
      ).data.pipeline;
      assert.equal(rtClone.purpose, 'roundtable');
      assert.equal(rtClone.capabilities.supportsAutoFinalFix, false);
      assert.equal(rtClone.capabilities.requiresDeliverableFiles, false);
      assert.equal(rtClone.capabilities.allowsTestCommand, false);
      const ws27_5 = makeTempDir('combazation-p20-5-');
      await setMockCliAgent(
        baseUrl,
        'p20-rt-aud',
        'RT Auditor',
        '讨论成员',
        "require('fs').readFileSync(0,'utf8'); console.log('[VERDICT: REJECT]\\nKeep discussing');"
      );
      const putRt = await apiJson(baseUrl, '/api/pipelines/p20-rt-clone', {
        method: 'PUT',
        body: JSON.stringify({
          expectedRevision: rtClone.revision,
          defaultMaxRounds: 1,
          steps: rtClone.steps.map((s) =>
            s.id === 'turn-a'
              ? { ...s, agentId: 'p20-dev-nodisk' }
              : s.id === 'turn-b'
                ? { ...s, agentId: 'p20-rt-aud', maxRounds: 1 }
                : { ...s, agentId: 'p20-dev-nodisk' }
          ),
        }),
      });
      assert.equal(putRt.status, 200);
      // Roundtable REJECT to cap stops at review_failed and refuses auditor_fix code takeover
      const rRtReject = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: 'p20-rt-clone', input: '圆桌分歧不触发写修复', workspaceDir: ws27_5 }),
      });
      const doneRtReject = await waitForRunEnd(baseUrl, rRtReject.data.run.id);
      assert.equal(doneRtReject.status, 'review_failed');
      assert.equal(doneRtReject.finalFixByAuditor, false);
      assert.equal(doneRtReject.finalizationHistory.length, 0);
      const rtTakeoverFix = await apiJson(baseUrl, `/api/runs/${doneRtReject.id}/takeover`, {
        method: 'POST',
        body: JSON.stringify({ action: 'auditor_fix' }),
      });
      assert.equal(rtTakeoverFix.status, 400, 'Roundtable must reject auditor_fix code takeover');

      // Roundtable APPROVE succeeds cleanly WITHOUT any file modifications!
      await setMockCliAgent(
        baseUrl,
        'p20-rt-aud',
        'RT Auditor',
        '讨论成员',
        "require('fs').readFileSync(0,'utf8'); console.log('[VERDICT: APPROVE]\\nConsensus reached');"
      );
      const rRtApprove = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: 'p20-rt-clone', input: '圆桌共识通过', workspaceDir: ws27_5 }),
      });
      const doneRtApprove = await waitForRunEnd(baseUrl, rRtApprove.data.run.id);
      assert.equal(doneRtApprove.status, 'completed', 'Roundtable APPROVE must succeed with zero changed files');

      // Restore gpt-astra to a read-only-capable adapter before cloning code-review-only
      await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'gpt-astra',
          name: 'GPT 6.3 Astra',
          role: '代码审计员',
          adapter: 'api',
          systemPrompt: '',
          config: { apiFormat: 'openai', apiBaseUrl: 'http://127.0.0.1:9/v1', model: 'gpt-6.3-astra' },
        }),
      });

      // Read-only review clone: rejects mutating testCommand & non-readonly agents, succeeds cleanly without disk writes
      const roCloneRes = await apiJson(baseUrl, '/api/pipelines/code-review-only/clone', {
        method: 'POST',
        body: JSON.stringify({ id: 'p20-ro-clone', name: 'P2.0 只读审查克隆' }),
      });
      assert.equal(roCloneRes.status, 201);
      const roClone = roCloneRes.data.pipeline;
      assert.equal(roClone.capabilities.readOnly, true);
      const roBadTest = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'p20-ro-clone',
          input: '试图传入测试命令',
          workspaceDir: ws27_5,
          testCommand: 'node -e "console.log(1)"',
        }),
      });
      assert.equal(roBadTest.status, 400, 'Strict read-only clone must reject testCommand');

      const roBadSaveAgent = await apiJson(baseUrl, `/api/pipelines/p20-ro-clone`, {
        method: 'PUT',
        body: JSON.stringify({
          expectedRevision: roClone.revision,
          steps: [{ ...roClone.steps[0], agentId: 'p20-dev-nodisk' }], // generic cli -> unsupported read-only!
        }),
      });
      assert.equal(roBadSaveAgent.status, 400, 'Read-only workflow must reject unsandboxed agent');

      // Assign verified read-only web_bridge reviewer & verify zero disk edits
      fs.writeFileSync(path.join(ws27_5, 'ro_guard.txt'), 'UNCHANGED', 'utf8');
      const mtimeBefore = fs.statSync(path.join(ws27_5, 'ro_guard.txt')).mtimeMs;
      const roUpd = await apiJson(baseUrl, '/api/pipelines/p20-ro-clone', {
        method: 'PUT',
        body: JSON.stringify({
          expectedRevision: roClone.revision,
          steps: [{ ...roClone.steps[0], agentId: 'ro-bridge-reviewer' }],
        }),
      });
      assert.equal(roUpd.status, 200);
      const roWsClient = new WebSocket(`${baseUrl.replace(/^http/, 'ws')}/ws/bridge`);
      await new Promise((res, rej) => { roWsClient.once('open', res); roWsClient.once('error', rej); });
      roWsClient.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.type === 'dispatch') {
          roWsClient.send(JSON.stringify({ type: 'result', taskId: msg.taskId, content: '## 总体评估\nOK' }));
        }
      });
      roWsClient.send(JSON.stringify({ type: 'register', agentId: 'ro-bridge-reviewer' }));
      await new Promise((r) => setTimeout(r, 100));
      const rRoOk = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: 'p20-ro-clone', input: '只读审查安全检查', workspaceDir: ws27_5 }),
      });
      assert.equal(rRoOk.status, 201);
      const doneRoOk = await waitForRunEnd(baseUrl, rRoOk.data.run.id);
      roWsClient.close();
      assert.equal(doneRoOk.status, 'completed');
      assert.equal(fs.statSync(path.join(ws27_5, 'ro_guard.txt')).mtimeMs, mtimeBefore);
      fs.rmSync(ws27_5, { recursive: true, force: true });

      // 27.6: MCP consistency, invalid topology/vars rejection, optimistic 409, builtin protection & zero secrets
      // MCP run custom pipeline + reject nonexistent ID
      const mcpGood = await apiJson(baseUrl, '/mcp', {
        method: 'POST',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 901,
          method: 'tools/call',
          params: {
            name: 'combazation_run_pipeline',
            arguments: { pipeline_id: 'p20-rt-clone', input: 'MCP 调用圆桌工作流', wait_for_completion: true },
          },
        }),
      });
      assert.equal(mcpGood.data.result.isError, false);
      const mcpGoodData = JSON.parse(mcpGood.data.result.content[0].text);
      assert.equal(mcpGoodData.pipelineId, 'p20-rt-clone');
      assert.equal(mcpGoodData.status, 'completed');

      const mcpMissing = await apiJson(baseUrl, '/mcp', {
        method: 'POST',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 902,
          method: 'tools/call',
          params: {
            name: 'combazation_run_pipeline',
            arguments: { pipeline_id: 'nonexistent-p20-wf', input: 'should fail cleanly' },
          },
        }),
      });
      assert.equal(mcpMissing.data.result.isError, true, 'MCP must reject unknown pipeline_id instead of fallback');

      // Built-in overwrite/delete protection
      const putBuiltin = await apiJson(baseUrl, '/api/pipelines/dev-audit-loop', {
        method: 'PUT',
        body: JSON.stringify({ name: 'hacked' }),
      });
      assert.equal(putBuiltin.status, 400);
      const delBuiltin = await apiJson(baseUrl, '/api/pipelines/dev-audit-loop', { method: 'DELETE' });
      assert.equal(delBuiltin.status, 400);

      // Optimistic revision 409 conflict
      const stalePut = await apiJson(baseUrl, '/api/pipelines/p20-custom-dev', {
        method: 'PUT',
        body: JSON.stringify({ expectedRevision: 1, name: 'Stale write' }),
      });
      assert.equal(stalePut.status, 409);

      // Reject unknown var, missing agent, undefined loop target, unknown_kind, audit onFailure: continue (and accept agentless human_gate!)
      for (const badBody of [
        { id: 'bad-agent', name: 'Bad', steps: [{ id: 's1', name: 'S1', agentId: 'no-such-agent', stepType: 'work', promptTemplate: '{{input}}' }] },
        { id: 'bad-loop', name: 'Bad', steps: [{ id: 's1', name: 'S1', agentId: 'p20-dev-c', stepType: 'audit', loopTargetStepId: 'missing', maxRounds: 2, promptTemplate: '{{input}}' }] },
        { id: 'bad-var', name: 'Bad', steps: [{ id: 's1', name: 'S1', agentId: 'p20-dev-c', stepType: 'work', promptTemplate: '{{unknown_var_xyz}}' }] },
        { id: 'bad-node', name: 'Bad', steps: [{ id: 's1', name: 'S1', agentId: 'p20-dev-c', stepType: 'unknown_kind', promptTemplate: '{{input}}' }] },
        { id: 'bad-cont', name: 'Bad', steps: [{ id: 's1', name: 'S1', agentId: 'p20-aud-d', stepType: 'audit', onFailure: 'continue', promptTemplate: '{{input}}' }] },
      ]) {
        const res = await apiJson(baseUrl, '/api/pipelines', { method: 'POST', body: JSON.stringify(badBody) });
        assert.equal(res.status, 400, `Expected 400 for invalid pipeline ${badBody.id}`);
      }
      const validHgSave = await apiJson(baseUrl, '/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          id: 'p20-valid-human-gate',
          name: 'Valid Human Gate',
          steps: [
            { id: 's1', name: 'Dev', agentId: 'p20-dev-c', stepType: 'work', promptTemplate: '{{input}}' },
            { id: 'hg1', name: 'Approve', stepType: 'human_gate', promptTemplate: '' },
          ],
        }),
      });
      assert.equal(validHgSave.status, 201, 'Agentless human_gate workflow must save cleanly in P2.1-B2');

      // Secret redaction check in frozen snapshot & run export using an API agent with secret key
      const secretKey = 'sk-p20-super-secret-999';
      await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'p20-secret-api',
          name: 'Secret API Check',
          role: '开发工程师',
          adapter: 'api',
          systemPrompt: 'sys',
          config: {
            apiFormat: 'openai',
            apiBaseUrl: 'http://127.0.0.1:9/v1',
            apiKey: secretKey,
            model: 'gpt-test',
          },
        }),
      });
      const rSec = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'p20-rt-clone',
          input: '脱敏校验',
          stepOverrides: { 'turn-a': { agentId: 'p20-secret-api' } },
        }),
      });
      assert.equal(rSec.status, 201);
      await waitForRunEnd(baseUrl, rSec.data.run.id);
      const secRun = (await apiJson(baseUrl, `/api/runs/${rSec.data.run.id}`)).data.run;
      const secRunStr = JSON.stringify(secRun);
      assert.ok(!secRunStr.includes(secretKey), 'Snapshot & run JSON must NEVER contain plain apiKey');
      const secMd = await (await fetch(`${baseUrl}/api/runs/${rSec.data.run.id}/export`)).text();
      assert.ok(!secMd.includes(secretKey), 'Markdown export must NEVER contain plain apiKey');

      console.log('[test] PASS Scenario 27: P2.0 Custom Workflows, Precedence, Capabilities, Snapshot Freeze & MCP Consistency');

      // =========================================================================
      // P2.0.1 Scenario 28: Node Test Gate, Frozen Snapshot Retry/Resume, Model Drift Lock & RO Guard
      // =========================================================================
      const ws28 = makeTempDir('combazation-s28-');
      const trace28Path = path.join(ws28, 'invocations.jsonl');
      const failOnce28Path = path.join(ws28, 'fail-once.flag');
      const mock28Script = path.join(ws28, 'mock28.cjs');
      fs.writeFileSync(
        mock28Script,
        `
const fs = require('fs');
const tracePath = ${JSON.stringify(trace28Path)};
const failOncePath = ${JSON.stringify(failOnce28Path)};
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { input += c; });
process.stdin.on('end', () => {
  const model = process.env.AI_COMBAZATION_MODEL || '';
  const effort = process.env.AI_COMBAZATION_REASONING_EFFORT || '';
  fs.appendFileSync(tracePath, JSON.stringify({ model, effort, inputHead: input.slice(0, 180) }) + '\\n', 'utf8');
  if (input.includes('PAUSE_WAIT')) {
    setTimeout(() => { console.log('SLOW_DONE model=' + model); process.exit(0); }, 1100);
    return;
  }
  if (input.includes('V1_STEP2_FAIL') && !fs.existsSync(failOncePath)) {
    fs.writeFileSync(failOncePath, '1', 'utf8');
    console.error('Simulated step-2 transient failure');
    process.exit(1);
    return;
  }
  if (process.argv.includes('--approve')) {
    console.log('[VERDICT: APPROVE]\\nLooks fine from auditor');
    process.exit(0);
    return;
  }
  console.log('OK model=' + model + ' effort=' + effort);
  process.exit(0);
});
`.trimStart(),
        'utf8'
      );

      await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'p28-worker-cli',
          name: 'P28 Worker',
          role: '开发工程师',
          adapter: 'cli',
          config: {
            cliPreset: 'custom',
            cliCommand: process.execPath,
            cliArgs: [mock28Script],
            cliInputMode: 'stdin',
            cliModel: 'model-A',
            model: 'model-A',
            reasoningEffort: 'medium',
            cliTimeoutSec: 30,
          },
          systemPrompt: 'ORIG_WORKER_SYS',
        }),
      });
      await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'p28-audit-cli',
          name: 'P28 Auditor',
          role: '代码审计员',
          adapter: 'cli',
          config: {
            cliPreset: 'custom',
            cliCommand: process.execPath,
            cliArgs: [mock28Script, '--approve'],
            cliInputMode: 'stdin',
            cliModel: 'audit-model-1',
            model: 'audit-model-1',
            reasoningEffort: 'high',
            cliTimeoutSec: 30,
          },
          systemPrompt: 'ORIG_AUDIT_SYS',
        }),
      });
      await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'p28-ro-codex',
          name: 'P28 RO Codex',
          role: '只读审计',
          adapter: 'cli',
          config: {
            cliPreset: 'codex',
            codexSandbox: 'read-only',
            codexBinPath: path.join(ws28, 'nonexistent-codex.exe'),
            cliModel: 'gpt-6.3-astra',
            cliTimeoutSec: 30,
          },
          systemPrompt: 'RO_CODEX_SYS',
        }),
      });

      // 28A: Step-level testCommand failure (exit=7) blocks APPROVE in both regular audit & final-audit
      await apiJson(baseUrl, '/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          id: 'p28-step-gate',
          name: 'P28 Step Test Gate',
          purpose: 'code_dev',
          requiresDeliverableFiles: false,
          defaultMaxRounds: 1,
          defaultAutoFinalFix: true,
          defaultMaxFinalFixRounds: 1,
          steps: [
            {
              id: 'work',
              name: '开发',
              stepType: 'work',
              agentId: 'p28-worker-cli',
              promptTemplate: 'STEP_GATE_WORK {{input}}',
            },
            {
              id: 'audit',
              name: '审计',
              stepType: 'audit',
              agentId: 'p28-audit-cli',
              testCommand: 'node -e "process.exit(7)"',
              loopTargetStepId: 'work',
              promptTemplate: 'STEP_GATE_AUDIT {{prev_output}}',
            },
          ],
        }),
      });
      const r28GateFail = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'p28-step-gate',
          workspaceDir: ws28,
          input: '门禁拦截测试',
        }),
      });
      assert.equal(r28GateFail.status, 201);
      const gateFailRun = await waitForRunEnd(baseUrl, r28GateFail.data.run.id);
      assert.equal(gateFailRun.status, 'review_failed', 'Failing step testCommand MUST block completion even when AI approves');
      assert.equal(gateFailRun.errorInfo?.category, 'test_failed', 'errorInfo.category must classify test failure clearly');
      assert.equal(gateFailRun.delivery?.latestTestResult?.exitCode, 7);
      assert.equal(gateFailRun.finalizationHistory?.length, 1, 'Auto-finalize should execute 1 round then stop when test remains failing');
      assert.equal(gateFailRun.finalizationHistory[0].testExitCode, 7);
      assert.equal(gateFailRun.finalizationHistory[0].reviewVerdict, 'APPROVE', 'Final audit saw APPROVE yet failing test blocked auto-completion');

      // Explicit run testCommand=0 overrides failing step testCommand -> completes
      const r28RunTestOverride = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'p28-step-gate',
          workspaceDir: ws28,
          input: '运行级测试覆盖节点级测试',
          testCommand: 'node -e "process.exit(0)"',
        }),
      });
      const gateOverrideRun = await waitForRunEnd(baseUrl, r28RunTestOverride.data.run.id);
      assert.equal(gateOverrideRun.status, 'completed');

      // Manual forceApproved takeover still works and sets forceApproved=true
      const r28Takeover = await apiJson(baseUrl, `/api/runs/${gateFailRun.id}/takeover`, {
        method: 'POST',
        body: JSON.stringify({ action: 'approve', note: 'S28 人工强行放行', confirmed: true }),
      });
      assert.equal(r28Takeover.status, 200);
      assert.equal(r28Takeover.data.run.status, 'completed');
      assert.equal(r28Takeover.data.run.forceApproved, true);

      // 28B: Recovery from frozen snapshot preserves single-run overrides, v1 prompts & deleted templates
      await apiJson(baseUrl, '/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          id: 'p28-snap-pipe',
          name: 'P28 Snapshot Pipe',
          purpose: 'custom',
          defaultMaxRounds: 1,
          steps: [
            { id: 'step-1', name: '步骤一', stepType: 'work', agentId: 'p28-worker-cli', promptTemplate: 'V1_STEP1 {{input}}' },
            { id: 'step-2', name: '步骤二', stepType: 'work', agentId: 'p28-worker-cli', promptTemplate: 'V1_STEP2_FAIL {{prev_output}}' },
          ],
        }),
      });
      const r28FailStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'p28-snap-pipe',
          workspaceDir: ws28,
          input: '快照恢复测试',
          stepOverrides: {
            'step-1': { modelOverride: 'model-only-this-run', reasoningEffortOverride: 'xhigh' },
          },
        }),
      });
      assert.equal(r28FailStart.status, 201);
      const r28Fail = await waitForRunEnd(baseUrl, r28FailStart.data.run.id);
      assert.equal(r28Fail.status, 'failed');

      // Mutate template to v2 AND mutate global worker model AFTER run failed
      const rPipeV2 = await apiJson(baseUrl, '/api/pipelines/p28-snap-pipe', {
        method: 'PUT',
        body: JSON.stringify({
          steps: [
            { id: 'step-1', name: 'V2-1', stepType: 'work', agentId: 'p28-worker-cli', promptTemplate: 'V2_EDITED_STEP1 {{input}}' },
            { id: 'step-2', name: 'V2-2', stepType: 'work', agentId: 'p28-worker-cli', promptTemplate: 'V2_EDITED_STEP2 {{prev_output}}' },
            { id: 'step-3', name: 'V2-3', stepType: 'work', agentId: 'p28-worker-cli', promptTemplate: 'V2_EDITED_STEP3' },
          ],
        }),
      });
      assert.equal(rPipeV2.status, 200);
      const rWorkerMut = await apiJson(baseUrl, '/api/agents/p28-worker-cli', {
        method: 'PUT',
        body: JSON.stringify({
          config: {
            cliPreset: 'custom',
            cliCommand: process.execPath,
            cliArgs: [mock28Script],
            cliInputMode: 'stdin',
            cliModel: 'model-MUTATED',
            model: 'model-MUTATED',
            reasoningEffort: 'medium',
            cliTimeoutSec: 30,
          },
        }),
      });
      assert.equal(rWorkerMut.status, 200);

      const traceOffsetBeforeCont = fs.readFileSync(trace28Path, 'utf8').split(/\r?\n/).filter(Boolean).length;
      const r28ContStart = await apiJson(baseUrl, `/api/runs/${r28Fail.id}/retry`, {
        method: 'POST',
        body: JSON.stringify({ mode: 'continue_stage' }),
      });
      assert.equal(r28ContStart.status, 201);
      const r28Cont = await waitForRunEnd(baseUrl, r28ContStart.data.run.id);
      assert.equal(r28Cont.status, 'completed');
      assert.equal(r28Cont.pipelineVersion, 1, 'continue_stage must keep original v1 pipelineVersion');
      const contTraces = fs.readFileSync(trace28Path, 'utf8').split(/\r?\n/).filter(Boolean).slice(traceOffsetBeforeCont).map((l) => JSON.parse(l));
      assert.equal(contTraces.length, 1, 'continue_stage at step-2 must only run step-2 and must NOT add v2 step-3');
      assert.ok(contTraces[0].inputHead.includes('V1_STEP2_FAIL'), 'Must use frozen V1 prompt');
      assert.ok(contTraces[0].inputHead.includes('model-only-this-run'), 'Must preserve step-1 prevOutput from snapshot');
      assert.equal(contTraces[0].model, 'model-A', 'step-2 must use frozen model-A instead of model-MUTATED');

      // Now DELETE the template entirely, then retry keep_changes and extend_timeout
      const rDelSnap = await apiJson(baseUrl, '/api/pipelines/p28-snap-pipe', { method: 'DELETE' });
      assert.equal(rDelSnap.status, 200);
      const rNewDeleted = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: 'p28-snap-pipe', workspaceDir: ws28, input: 'deleted template' }),
      });
      assert.equal(rNewDeleted.status, 404, 'New run against deleted pipeline must still reject with 404');

      const traceOffsetBeforeKeep = fs.readFileSync(trace28Path, 'utf8').split(/\r?\n/).filter(Boolean).length;
      const r28KeepStart = await apiJson(baseUrl, `/api/runs/${r28Fail.id}/retry`, {
        method: 'POST',
        body: JSON.stringify({ mode: 'keep_changes' }),
      });
      assert.equal(r28KeepStart.status, 201, 'keep_changes after template deletion must succeed via snapshot');
      const r28Keep = await waitForRunEnd(baseUrl, r28KeepStart.data.run.id);
      assert.equal(r28Keep.status, 'completed');
      const keepTraces = fs.readFileSync(trace28Path, 'utf8').split(/\r?\n/).filter(Boolean).slice(traceOffsetBeforeKeep).map((l) => JSON.parse(l));
      assert.equal(keepTraces.length, 2);
      assert.equal(keepTraces[0].model, 'model-only-this-run', 'Must keep single-run modelOverride after template deletion');
      assert.equal(keepTraces[0].effort, 'xhigh');
      assert.equal(keepTraces[1].model, 'model-A');

      const r28ExtStart = await apiJson(baseUrl, `/api/runs/${r28Fail.id}/retry`, {
        method: 'POST',
        body: JSON.stringify({ mode: 'extend_timeout', timeoutSec: 45 }),
      });
      assert.equal(r28ExtStart.status, 201, 'extend_timeout after template deletion must succeed via snapshot');
      const r28Ext = await waitForRunEnd(baseUrl, r28ExtStart.data.run.id);
      assert.equal(r28Ext.status, 'completed');
      assert.equal(r28Ext.pipelineSnapshot?.policy?.timeoutSec, 45);

      // 28C: Pause model drift lock, two steps sharing same agent, read-only downgrade guard & Markdown breakdown
      const rWorkerReset = await apiJson(baseUrl, '/api/agents/p28-worker-cli', {
        method: 'PUT',
        body: JSON.stringify({
          config: {
            cliPreset: 'custom',
            cliCommand: process.execPath,
            cliArgs: [mock28Script],
            cliInputMode: 'stdin',
            cliModel: 'model-A',
            model: 'model-A',
            reasoningEffort: 'medium',
            cliTimeoutSec: 30,
          },
        }),
      });
      assert.equal(rWorkerReset.status, 200);
      await apiJson(baseUrl, '/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          id: 'p28-pause-pipe',
          name: 'P28 Pause Lock Pipe',
          purpose: 'custom',
          defaultMaxRounds: 1,
          steps: [
            { id: 'step-slow', name: '慢节点', stepType: 'work', agentId: 'p28-worker-cli', modelOverride: 'model-alpha', promptTemplate: 'PAUSE_WAIT {{input}}' },
            { id: 'step-fast', name: '快节点', stepType: 'work', agentId: 'p28-worker-cli', modelOverride: 'model-beta', promptTemplate: 'FAST_FOLLOW {{prev_output}}' },
          ],
        }),
      });
      const traceOffsetBeforePause = fs.readFileSync(trace28Path, 'utf8').split(/\r?\n/).filter(Boolean).length;
      const r28PauseStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: 'p28-pause-pipe', workspaceDir: ws28, input: '暂停锁定' }),
      });
      assert.equal(r28PauseStart.status, 201);
      await new Promise((r) => setTimeout(r, 250));
      const pauseRes = await apiJson(baseUrl, `/api/runs/${r28PauseStart.data.run.id}/pause`, { method: 'POST' });
      assert.equal(pauseRes.status, 200);
      // Wait for paused state after in-flight step-slow settles
      const pDeadline = Date.now() + 8000;
      let pausedRun = null;
      while (Date.now() < pDeadline) {
        pausedRun = (await apiJson(baseUrl, `/api/runs/${r28PauseStart.data.run.id}`)).data.run;
        if (pausedRun.status === 'paused') break;
        await new Promise((r) => setTimeout(r, 150));
      }
      assert.equal(pausedRun?.status, 'paused', 'Run must pause cleanly between steps');
      assert.equal(pausedRun.pipelineSnapshot?.agentBindings?.length, 2, 'Two nodes sharing one agent must store 2 frozen bindings');

      // Mutate global agent default AND delete template while paused
      const rWorkerGamma = await apiJson(baseUrl, '/api/agents/p28-worker-cli', {
        method: 'PUT',
        body: JSON.stringify({
          config: {
            cliPreset: 'custom',
            cliCommand: process.execPath,
            cliArgs: [mock28Script],
            cliInputMode: 'stdin',
            cliModel: 'model-GAMMA',
            model: 'model-GAMMA',
            reasoningEffort: 'medium',
            cliTimeoutSec: 30,
          },
        }),
      });
      assert.equal(rWorkerGamma.status, 200);
      const rDelPause = await apiJson(baseUrl, '/api/pipelines/p28-pause-pipe', { method: 'DELETE' });
      assert.equal(rDelPause.status, 200);

      const resumeRes = await apiJson(baseUrl, `/api/runs/${r28PauseStart.data.run.id}/resume`, { method: 'POST' });
      assert.equal(resumeRes.status, 200);
      const r28PauseDone = await waitForRunEnd(baseUrl, r28PauseStart.data.run.id);
      assert.equal(r28PauseDone.status, 'completed');
      const pauseTraces = fs.readFileSync(trace28Path, 'utf8').split(/\r?\n/).filter(Boolean).slice(traceOffsetBeforePause).map((l) => JSON.parse(l));
      assert.equal(pauseTraces.length, 2);
      assert.equal(pauseTraces[0].model, 'model-alpha');
      assert.equal(pauseTraces[1].model, 'model-beta', 'step-fast after resume MUST stay locked to model-beta, NOT model-GAMMA');

      const md28 = await (await fetch(`${baseUrl}/api/runs/${r28PauseDone.id}/export`)).text();
      assert.ok(md28.includes('## 节点执行明细'), 'Markdown export must include node execution breakdown');
      assert.ok(md28.includes('model-alpha') && md28.includes('model-beta'));

      // Read-only capability downgrade guard during pause
      await apiJson(baseUrl, '/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          id: 'p28-ro-guard',
          name: 'P28 RO Guard',
          purpose: 'custom',
          defaultMaxRounds: 1,
          steps: [
            { id: 's1', name: '等待', stepType: 'work', agentId: 'p28-worker-cli', promptTemplate: 'PAUSE_WAIT {{input}}' },
            { id: 's2', name: '只读审计', stepType: 'audit', agentId: 'p28-ro-codex', promptTemplate: 'CHECK {{prev_output}}' },
          ],
        }),
      });
      const r28RoStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: 'p28-ro-guard', workspaceDir: ws28, input: '只读校验' }),
      });
      await new Promise((r) => setTimeout(r, 250));
      await apiJson(baseUrl, `/api/runs/${r28RoStart.data.run.id}/pause`, { method: 'POST' });
      const roDeadline = Date.now() + 8000;
      while (Date.now() < roDeadline) {
        const cur = (await apiJson(baseUrl, `/api/runs/${r28RoStart.data.run.id}`)).data.run;
        if (cur.status === 'paused') break;
        await new Promise((r) => setTimeout(r, 150));
      }
      const rRoDowngrade = await apiJson(baseUrl, '/api/agents/p28-ro-codex', {
        method: 'PUT',
        body: JSON.stringify({
          config: {
            cliPreset: 'custom',
            cliCommand: process.execPath,
            cliArgs: [mock28Script, '--approve'],
            cliInputMode: 'stdin',
            cliTimeoutSec: 30,
          },
        }),
      });
      assert.equal(rRoDowngrade.status, 200);
      await apiJson(baseUrl, `/api/runs/${r28RoStart.data.run.id}/resume`, { method: 'POST' });
      const r28RoDone = await waitForRunEnd(baseUrl, r28RoStart.data.run.id);
      assert.equal(r28RoDone.status, 'failed', 'Relaxing frozen read-only preset after pause must fail instead of silently downgrading permissions');
      assert.ok(
        (r28RoDone.error || '').includes('变更') ||
          (r28RoDone.error || '').includes('禁止') ||
          (r28RoDone.error || '').includes('只读')
      );

      fs.rmSync(ws28, { recursive: true, force: true });
      console.log('[test] PASS Scenario 28: P2.0.1 Step Test Gate, Frozen Snapshot Retry, Pause Model Drift Lock & RO Guard');
    }

    // =========================================================================
    // Scenario 29: P2.0.2 Consecutive continue_stage Recovery Persistence & Safety
    // =========================================================================
    {
      const ws29 = makeTempDir('combazation-ws29-');

      // 29A: 3 consecutive retries (4 executions total) on same failed node
      await setMockCliAgent(
        baseUrl,
        'p29-source',
        'P29 Source',
        'source',
        "require('fs').appendFileSync('source.calls','x');console.log('CHAIN_TOKEN_941')"
      );
      await setMockCliAgent(
        baseUrl,
        'p29-second',
        'P29 Second',
        'second',
        [
          "const fs=require('fs');",
          "const inp=fs.readFileSync(0,'utf8');",
          "const matches=(inp.match(/CHAIN_TOKEN_941/g)||[]).length;",
          "const line=JSON.stringify({prev:inp.includes('PREV=CHAIN_TOKEN_941'),ref:inp.includes('REF=CHAIN_TOKEN_941'),matches});",
          "fs.appendFileSync('second.calls',line+'\\n');",
          "const n=fs.readFileSync('second.calls','utf8').trim().split('\\n').length;",
          "if(n<4)process.exit(4);",
          "console.log('SECOND_DONE_941');",
        ].join('')
      );
      await apiJson(baseUrl, '/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          id: 'p29-chain-pipe',
          name: 'P29 Chain Pipe',
          purpose: 'custom',
          defaultMaxRounds: 1,
          steps: [
            { id: 'source', name: 'Source', stepType: 'work', agentId: 'p29-source', promptTemplate: 'TOKEN_V1 {{input}}' },
            { id: 'second', name: 'Second', stepType: 'work', agentId: 'p29-second', promptTemplate: 'PROMPT_V1 PREV={{prev_output}} REF={{step.source.output}}' },
          ],
        }),
      });
      const ws29a = path.join(ws29, 'case-a');
      fs.mkdirSync(ws29a, { recursive: true });
      const r29aStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: 'p29-chain-pipe', workspaceDir: ws29a, input: 'chain3' }),
      });
      assert.equal(r29aStart.status, 201);
      let r29aCur = await waitForRunEnd(baseUrl, r29aStart.data.run.id);
      assert.equal(r29aCur.status, 'failed');
      for (let k = 0; k < 3; k += 1) {
        const retryRes = await apiJson(baseUrl, `/api/runs/${r29aCur.id}/retry`, {
          method: 'POST',
          body: JSON.stringify({ mode: 'continue_stage' }),
        });
        assert.equal(retryRes.status, 201, `Retry #${k + 1} should start`);
        r29aCur = await waitForRunEnd(baseUrl, retryRes.data.run.id);
        assert.equal(r29aCur.status, k < 2 ? 'failed' : 'completed');
        assert.equal(
          r29aCur.messages.some((m) => m.stepId === 'source' && m.role === 'assistant'),
          false,
          'Retry run must NOT duplicate historical source messages or re-run source'
        );
        assert.equal(r29aCur.continuationState?.stepOutputs?.source?.content, 'CHAIN_TOKEN_941');
      }
      assert.equal(fs.readFileSync(path.join(ws29a, 'source.calls'), 'utf8').length, 1);
      const calls29a = fs.readFileSync(path.join(ws29a, 'second.calls'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      assert.equal(calls29a.length, 4);
      for (const c of calls29a) {
        assert.equal(c.prev, true);
        assert.equal(c.ref, true);
        assert.equal(c.matches, 2);
      }

      // 29B: Valid empty output ("") from upstream node survives consecutive retries (tested directly via true "" output in 29F below as CLI generic preset wraps empty stdout)

      // 29C: Different stages failing sequentially (s1 -> s2 fails once -> s3 fails twice)
      await setMockCliAgent(
        baseUrl,
        'p29-s1',
        'P29 S1',
        's1',
        "require('fs').appendFileSync('s1.calls','x');console.log('S1_OUT_77')"
      );
      await setMockCliAgent(
        baseUrl,
        'p29-s2',
        'P29 S2',
        's2',
        [
          "const fs=require('fs');",
          "const inp=fs.readFileSync(0,'utf8');",
          "fs.appendFileSync('s2.calls',JSON.stringify({hasS1:inp.includes('S1_OUT_77')})+'\\n');",
          "if(fs.readFileSync('s2.calls','utf8').trim().split('\\n').length<2)process.exit(2);",
          "console.log('S2_OUT_88');",
        ].join('')
      );
      await setMockCliAgent(
        baseUrl,
        'p29-s3',
        'P29 S3',
        's3',
        [
          "const fs=require('fs');",
          "const inp=fs.readFileSync(0,'utf8');",
          "fs.appendFileSync('s3.calls',JSON.stringify({prevS2:inp.includes('PREV=S2_OUT_88'),ref1:inp.includes('R1=S1_OUT_77'),ref2:inp.includes('R2=S2_OUT_88')})+'\\n');",
          "if(fs.readFileSync('s3.calls','utf8').trim().split('\\n').length<3)process.exit(3);",
          "console.log('S3_DONE');",
        ].join('')
      );
      await apiJson(baseUrl, '/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          id: 'p29-multistage',
          name: 'P29 MultiStage',
          purpose: 'custom',
          defaultMaxRounds: 1,
          steps: [
            { id: 's1', name: 'S1', stepType: 'work', agentId: 'p29-s1', promptTemplate: '{{input}}' },
            { id: 's2', name: 'S2', stepType: 'work', agentId: 'p29-s2', promptTemplate: 'S2IN={{prev_output}}' },
            { id: 's3', name: 'S3', stepType: 'work', agentId: 'p29-s3', promptTemplate: 'PREV={{prev_output}} R1={{step.s1.output}} R2={{step.s2.output}}' },
          ],
        }),
      });
      const ws29c = path.join(ws29, 'case-c');
      fs.mkdirSync(ws29c, { recursive: true });
      const r29cStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: 'p29-multistage', workspaceDir: ws29c, input: 'multi' }),
      });
      let r29cCur = await waitForRunEnd(baseUrl, r29cStart.data.run.id);
      assert.equal(r29cCur.status, 'failed');
      assert.equal(r29cCur.currentStepId, 's2');
      // Retry 1: resumes at s2, s2 succeeds, then s3 fails
      r29cCur = await waitForRunEnd(
        baseUrl,
        (await apiJson(baseUrl, `/api/runs/${r29cCur.id}/retry`, { method: 'POST', body: JSON.stringify({ mode: 'continue_stage' }) })).data.run.id
      );
      assert.equal(r29cCur.status, 'failed');
      assert.equal(r29cCur.currentStepId, 's3');
      // Retry 2: resumes at s3, s3 fails again
      r29cCur = await waitForRunEnd(
        baseUrl,
        (await apiJson(baseUrl, `/api/runs/${r29cCur.id}/retry`, { method: 'POST', body: JSON.stringify({ mode: 'continue_stage' }) })).data.run.id
      );
      assert.equal(r29cCur.status, 'failed');
      assert.equal(r29cCur.currentStepId, 's3');
      // Retry 3: resumes at s3, succeeds
      r29cCur = await waitForRunEnd(
        baseUrl,
        (await apiJson(baseUrl, `/api/runs/${r29cCur.id}/retry`, { method: 'POST', body: JSON.stringify({ mode: 'continue_stage' }) })).data.run.id
      );
      assert.equal(r29cCur.status, 'completed');
      assert.equal(fs.readFileSync(path.join(ws29c, 's1.calls'), 'utf8').length, 1);
      assert.equal(fs.readFileSync(path.join(ws29c, 's2.calls'), 'utf8').trim().split('\n').length, 2);
      const s3Calls = fs.readFileSync(path.join(ws29c, 's3.calls'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      assert.equal(s3Calls.length, 3);
      assert.ok(s3Calls.every((x) => x.prevS2 && x.ref1 && x.ref2));

      // 29D: Upstream audit output inheritance (dev -> audit -> summary)
      await setMockCliAgent(
        baseUrl,
        'p29-dev',
        'P29 Dev',
        'dev',
        "require('fs').appendFileSync('dev.calls','x');console.log('DEV_IMPL_55')"
      );
      await setMockCliAgent(
        baseUrl,
        'p29-audit',
        'P29 Audit',
        'audit',
        "require('fs').appendFileSync('audit.calls','x');console.log('[VERDICT: APPROVE]\\nAUDIT_OK_55')"
      );
      await setMockCliAgent(
        baseUrl,
        'p29-sum',
        'P29 Summary',
        'summary',
        [
          "const fs=require('fs');",
          "const inp=fs.readFileSync(0,'utf8');",
          "fs.appendFileSync('sum.calls',JSON.stringify({dev:inp.includes('DEV=DEV_IMPL_55'),la:inp.includes('LA=[VERDICT: APPROVE]')&&inp.includes('AUDIT_OK_55'),prev:inp.includes('PREV=[VERDICT: APPROVE]'),refA:inp.includes('REFA=[VERDICT: APPROVE]')})+'\\n');",
          "if(fs.readFileSync('sum.calls','utf8').trim().split('\\n').length<3)process.exit(6);",
          "console.log('SUMMARY_DONE_55');",
        ].join('')
      );
      await apiJson(baseUrl, '/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          id: 'p29-audit-chain',
          name: 'P29 Audit Chain',
          purpose: 'custom',
          requiresDeliverableFiles: false,
          defaultMaxRounds: 1,
          steps: [
            { id: 'dev', name: 'Dev', stepType: 'work', agentId: 'p29-dev', promptTemplate: '{{input}}' },
            { id: 'audit', name: 'Audit', stepType: 'audit', agentId: 'p29-audit', promptTemplate: 'CHECK {{prev_output}}' },
            { id: 'summary', name: 'Summary', stepType: 'work', agentId: 'p29-sum', promptTemplate: 'DEV={{step.dev.output}} LA={{last_audit}} PREV={{prev_output}} REFA={{step.audit.output}}' },
          ],
        }),
      });
      const ws29d = path.join(ws29, 'case-d');
      fs.mkdirSync(ws29d, { recursive: true });
      let r29dCur = await waitForRunEnd(
        baseUrl,
        (await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p29-audit-chain', workspaceDir: ws29d, input: 'audit-chain' }) })).data.run.id
      );
      assert.equal(r29dCur.status, 'failed');
      assert.equal(r29dCur.currentStepId, 'summary');
      for (let k = 0; k < 2; k += 1) {
        r29dCur = await waitForRunEnd(
          baseUrl,
          (await apiJson(baseUrl, `/api/runs/${r29dCur.id}/retry`, { method: 'POST', body: JSON.stringify({ mode: 'continue_stage' }) })).data.run.id
        );
      }
      assert.equal(r29dCur.status, 'completed');
      assert.equal(fs.readFileSync(path.join(ws29d, 'dev.calls'), 'utf8').length, 1);
      assert.equal(fs.readFileSync(path.join(ws29d, 'audit.calls'), 'utf8').length, 1);
      const sumCalls = fs.readFileSync(path.join(ws29d, 'sum.calls'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      assert.equal(sumCalls.length, 3);
      assert.ok(sumCalls.every((x) => x.dev && x.la && x.prev && x.refA));

      // 29E: Template edit + template delete during consecutive retries preserves v1 frozen snapshot & upstream output
      await setMockCliAgent(
        baseUrl,
        'p29-tpl-second',
        'P29 Tpl Second',
        'second',
        [
          "const fs=require('fs');",
          "const inp=fs.readFileSync(0,'utf8');",
          "fs.appendFileSync('tpl.calls',JSON.stringify({model:process.env.AI_COMBAZATION_MODEL,v1:inp.includes('PROMPT_V1'),prev:inp.includes('CHAIN_TOKEN_941')})+'\\n');",
          "if(fs.readFileSync('tpl.calls','utf8').trim().split('\\n').length<3)process.exit(4);",
          "console.log('TPL_DONE');",
        ].join(''),
        { cliModel: 'model-A' }
      );
      const p29Tpl = await apiJson(baseUrl, '/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          id: 'p29-tpl-mut',
          name: 'P29 Tpl Mut',
          purpose: 'custom',
          defaultMaxRounds: 1,
          steps: [
            { id: 'source', name: 'Source', stepType: 'work', agentId: 'p29-source', promptTemplate: 'TOKEN_V1 {{input}}' },
            { id: 'second', name: 'Second', stepType: 'work', agentId: 'p29-tpl-second', promptTemplate: 'PROMPT_V1 PREV={{prev_output}} REF={{step.source.output}}' },
          ],
        }),
      });
      assert.equal(p29Tpl.status, 201);
      const ws29e = path.join(ws29, 'case-e');
      fs.mkdirSync(ws29e, { recursive: true });
      let r29eCur = await waitForRunEnd(
        baseUrl,
        (await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({
            pipelineId: 'p29-tpl-mut',
            workspaceDir: ws29e,
            input: 'tpl-mut',
            stepOverrides: { second: { modelOverride: 'model-single-run-29' } },
          }),
        })).data.run.id
      );
      assert.equal(r29eCur.status, 'failed');
      // Edit template to V2 before retry #1
      await apiJson(baseUrl, '/api/pipelines/p29-tpl-mut', {
        method: 'PUT',
        body: JSON.stringify({
          steps: [
            { id: 'source', name: 'Source V2', stepType: 'work', agentId: 'p29-source', promptTemplate: 'V2 {{input}}' },
            { id: 'second', name: 'Second V2', stepType: 'work', agentId: 'p29-tpl-second', promptTemplate: 'PROMPT_V2 {{prev_output}}' },
          ],
        }),
      });
      r29eCur = await waitForRunEnd(
        baseUrl,
        (await apiJson(baseUrl, `/api/runs/${r29eCur.id}/retry`, { method: 'POST', body: JSON.stringify({ mode: 'continue_stage' }) })).data.run.id
      );
      assert.equal(r29eCur.status, 'failed');
      // Delete template completely before retry #2
      await apiJson(baseUrl, '/api/pipelines/p29-tpl-mut', { method: 'DELETE' });
      r29eCur = await waitForRunEnd(
        baseUrl,
        (await apiJson(baseUrl, `/api/runs/${r29eCur.id}/retry`, { method: 'POST', body: JSON.stringify({ mode: 'continue_stage' }) })).data.run.id
      );
      assert.equal(r29eCur.status, 'completed');
      assert.equal(r29eCur.pipelineVersion, 1);
      const tplCalls = fs.readFileSync(path.join(ws29e, 'tpl.calls'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      assert.equal(tplCalls.length, 3);
      assert.ok(tplCalls.every((x) => x.model === 'model-single-run-29' && x.v1 && x.prev));

      // 29F: Hub restart + deleted root ancestor + legacy compatibility + missing/cyclic parent guard
      const p29RestartDataDir = makeTempDir('combazation-p29-restart-');
      const ws29f = path.join(ws29, 'case-f');
      fs.mkdirSync(ws29f, { recursive: true });
      let hubR1 = spawn(process.execPath, [bundlePath, '--port', '0', '--data-dir', p29RestartDataDir, '--no-open'], {
        cwd: rootDir,
        windowsHide: true,
      });
      let r1Id;
      let r0Id;
      let legacyChainChildId;
      let legacyMissingId;
      let legacyCycleId;
      try {
        const restartUrl1 = await waitForUrl(hubR1);
        await setMockCliAgent(
          restartUrl1,
          'p29r-source',
          'P29R Source',
          'source',
          "require('fs').appendFileSync('r-source.calls','x');console.log('RESTART_TOKEN_314')"
        );
        await setMockCliAgent(
          restartUrl1,
          'p29r-second',
          'P29R Second',
          'second',
          [
            "const fs=require('fs');",
            "const inp=fs.readFileSync(0,'utf8');",
            "fs.appendFileSync('r-second.calls',JSON.stringify({prev:inp.includes('PREV=RESTART_TOKEN_314'),ref:inp.includes('REF=RESTART_TOKEN_314')})+'\\n');",
            "if(fs.readFileSync('r-second.calls','utf8').trim().split('\\n').length<3)process.exit(4);",
            "console.log('RESTART_DONE_314');",
          ].join('')
        );
        await apiJson(restartUrl1, '/api/pipelines', {
          method: 'POST',
          body: JSON.stringify({
            id: 'p29r-pipe',
            name: 'P29R Pipe',
            purpose: 'custom',
            defaultMaxRounds: 1,
            steps: [
              { id: 'source', name: 'Source', stepType: 'work', agentId: 'p29r-source', promptTemplate: '{{input}}' },
              { id: 'second', name: 'Second', stepType: 'work', agentId: 'p29r-second', promptTemplate: 'PREV={{prev_output}} REF={{step.source.output}}' },
            ],
          }),
        });
        const r0 = await waitForRunEnd(
          restartUrl1,
          (await apiJson(restartUrl1, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p29r-pipe', workspaceDir: ws29f, input: 'restart-test' }) })).data.run.id
        );
        assert.equal(r0.status, 'failed');
        r0Id = r0.id;
        const r1 = await waitForRunEnd(
          restartUrl1,
          (await apiJson(restartUrl1, `/api/runs/${r0.id}/retry`, { method: 'POST', body: JSON.stringify({ mode: 'continue_stage' }) })).data.run.id
        );
        assert.equal(r1.status, 'failed');
        r1Id = r1.id;

        // Permanently delete root ancestor r0 while r1 still exists
        const delR0 = await apiJson(restartUrl1, `/api/runs/${r0Id}?permanent=true&confirmed=true`, { method: 'DELETE' });
        assert.equal(delR0.status, 200);
      } finally {
        hubR1.kill();
        await new Promise((res) => hubR1.once('exit', () => res()));
      }

      // While Hub is stopped, seed legacy run records & valid-empty-output run record into runs/*.json
      const runsDir29 = path.join(p29RestartDataDir, 'runs');
      const r1File = JSON.parse(fs.readFileSync(path.join(runsDir29, `${r1Id}.json`), 'utf8'));
      const legacyRootId = 'run_p29_legacy_root';
      legacyChainChildId = 'run_p29_legacy_child';
      legacyMissingId = 'run_p29_legacy_missing';
      legacyCycleId = 'run_p29_legacy_cycle_b';
      const legacyCycleAId = 'run_p29_legacy_cycle_a';
      const validEmptyRunId = 'run_p29_valid_empty';

      const baseLegacy = {
        ...structuredClone(r1File),
        pipelineSnapshot: undefined,
        continuationState: undefined,
        isLegacyCompat: true,
        status: 'failed',
        currentStepId: 'second',
      };
      const emptySnap = structuredClone(r1File.pipelineSnapshot);
      emptySnap.steps = [
        { ...emptySnap.steps[0], id: 'source', name: 'Source' },
        { ...emptySnap.steps[1], id: 'second', name: 'Second', promptTemplate: 'PREV=[{{prev_output}}] REF=[{{step.source.output}}]' },
      ];
      fs.writeFileSync(
        path.join(runsDir29, `${validEmptyRunId}.json`),
        JSON.stringify({
          ...structuredClone(r1File),
          id: validEmptyRunId,
          sourceRunId: undefined,
          pipelineSnapshot: emptySnap,
          continuationState: {
            schemaVersion: 1,
            stepOutputs: {
              source: {
                stepId: 'source',
                round: 1,
                role: 'assistant',
                content: '',
                sourceRunId: validEmptyRunId,
                recordedAt: new Date().toISOString(),
              },
            },
            prevOutput: {
              stepId: 'source',
              round: 1,
              content: '',
              sourceRunId: validEmptyRunId,
              recordedAt: new Date().toISOString(),
            },
          },
          status: 'failed',
          currentStepId: 'second',
          messages: [],
        })
      );
      fs.writeFileSync(
        path.join(runsDir29, `${legacyRootId}.json`),
        JSON.stringify({
          ...baseLegacy,
          id: legacyRootId,
          sourceRunId: undefined,
          messages: [
            {
              id: 'msg_leg_1',
              runId: legacyRootId,
              stepId: 'source',
              round: 1,
              fromAgentId: 'p29r-source',
              toAgentId: 'hub',
              role: 'assistant',
              content: 'RESTART_TOKEN_314',
              timestamp: new Date().toISOString(),
            },
          ],
        })
      );
      fs.writeFileSync(
        path.join(runsDir29, `${legacyChainChildId}.json`),
        JSON.stringify({
          ...baseLegacy,
          id: legacyChainChildId,
          sourceRunId: legacyRootId,
          messages: [],
        })
      );
      fs.writeFileSync(
        path.join(runsDir29, `${legacyMissingId}.json`),
        JSON.stringify({
          ...baseLegacy,
          id: legacyMissingId,
          sourceRunId: 'run_does_not_exist_999',
          messages: [],
        })
      );
      fs.writeFileSync(
        path.join(runsDir29, `${legacyCycleAId}.json`),
        JSON.stringify({
          ...baseLegacy,
          id: legacyCycleAId,
          sourceRunId: legacyCycleId,
          messages: [],
        })
      );
      fs.writeFileSync(
        path.join(runsDir29, `${legacyCycleId}.json`),
        JSON.stringify({
          ...baseLegacy,
          id: legacyCycleId,
          sourceRunId: legacyCycleAId,
          messages: [],
        })
      );

      const hubR2 = spawn(process.execPath, [bundlePath, '--port', '0', '--data-dir', p29RestartDataDir, '--no-open'], {
        cwd: rootDir,
        windowsHide: true,
      });
      try {
        const restartUrl2 = await waitForUrl(hubR2);
        // Restarted Hub resumes r1 even though r0 was permanently deleted
        const r2Res = await apiJson(restartUrl2, `/api/runs/${r1Id}/retry`, {
          method: 'POST',
          body: JSON.stringify({ mode: 'continue_stage' }),
        });
        assert.equal(r2Res.status, 201);
        const r2Done = await waitForRunEnd(restartUrl2, r2Res.data.run.id);
        assert.equal(r2Done.status, 'completed');
        assert.equal(fs.readFileSync(path.join(ws29f, 'r-source.calls'), 'utf8').length, 1);
        const rCalls = fs.readFileSync(path.join(ws29f, 'r-second.calls'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
        assert.equal(rCalls.length, 3);
        assert.ok(rCalls.every((x) => x.prev && x.ref));

        // Legacy run without continuationState recovers from existing sourceRunId ancestor
        const legOkRes = await apiJson(restartUrl2, `/api/runs/${legacyChainChildId}/retry`, {
          method: 'POST',
          body: JSON.stringify({ mode: 'continue_stage' }),
        });
        assert.equal(legOkRes.status, 201);
        const legOkDone = await waitForRunEnd(restartUrl2, legOkRes.data.run.id);
        assert.equal(legOkDone.status, 'completed');
        const rCallsAfterLeg = fs.readFileSync(path.join(ws29f, 'r-second.calls'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
        assert.equal(rCallsAfterLeg.length, 4);
        assert.equal(rCallsAfterLeg[3].prev, true);
        assert.equal(rCallsAfterLeg[3].ref, true);

        // Missing sourceRunId ancestor must reject with 400 instead of silently passing empty string
        const legMissingRes = await apiJson(restartUrl2, `/api/runs/${legacyMissingId}/retry`, {
          method: 'POST',
          body: JSON.stringify({ mode: 'continue_stage' }),
        });
        assert.equal(legMissingRes.status, 400, 'Missing upstream context must fail explicitly with 400');
        assert.ok(
          (legMissingRes.data?.error || '').includes('缺少必要的历史上下文') &&
            (legMissingRes.data?.error || '').includes('run_does_not_exist_999')
        );

        // Cyclic sourceRunId (A <-> B) must terminate cleanly and reject with 400
        const legCycleRes = await apiJson(restartUrl2, `/api/runs/${legacyCycleId}/retry`, {
          method: 'POST',
          body: JSON.stringify({ mode: 'continue_stage' }),
        });
        assert.equal(legCycleRes.status, 400, 'Cyclic sourceRunId with missing output must terminate and reject with 400');
        assert.ok((legCycleRes.data?.error || '').includes('循环引用'));

        // Valid empty string ("") upstream output must survive consecutive continue_stage retries without false missing-history error
        let emptyCur = validEmptyRunId;
        for (let k = 0; k < 2; k += 1) {
          const emptyRetryRes = await apiJson(restartUrl2, `/api/runs/${emptyCur}/retry`, {
            method: 'POST',
            body: JSON.stringify({ mode: 'continue_stage' }),
          });
          assert.equal(emptyRetryRes.status, 201, 'Valid empty upstream output must not be rejected as missing history');
          const emptyDone = await waitForRunEnd(restartUrl2, emptyRetryRes.data.run.id);
          assert.equal(emptyDone.status, 'completed');
          assert.equal(emptyDone.continuationState?.stepOutputs?.source?.content, '');
          const dispatchMsg = emptyDone.messages.find((m) => m.role === 'system' && m.stepId === 'second');
          assert.ok(dispatchMsg && dispatchMsg.content.includes('PREV=[] REF=[]'), 'Valid empty string must render cleanly across retries');
          emptyCur = emptyDone.id;
        }
        assert.equal(fs.readFileSync(path.join(ws29f, 'r-source.calls'), 'utf8').length, 1);
      } finally {
        hubR2.kill();
        await new Promise((res) => hubR2.once('exit', () => res()));
        try {
          fs.rmSync(p29RestartDataDir, { recursive: true, force: true });
        } catch {
          // Ignore Windows cleanup locks
        }
      }

      fs.rmSync(ws29, { recursive: true, force: true });
      console.log('[test] PASS Scenario 29: P2.0.2 Consecutive Retry Persistence, Audit Inheritance, Restart & Legacy Safety');
    }

    // =========================================================================
    // Scenario 30: P2.0.3 Audit Loop-Back Continuation, Actual Predecessor & Round Budget
    // =========================================================================
    {
      const ws30 = makeTempDir('combazation-ws30-');
      await setMockCliAgent(
        baseUrl,
        'p30-prep',
        'P30 Prep',
        'prep',
        "require('fs').appendFileSync('prep.log','x');console.log('PLAN_638')"
      );
      await setMockCliAgent(
        baseUrl,
        'p30-dev',
        'P30 Dev',
        'dev',
        [
          "const fs=require('fs'),inp=fs.readFileSync(0,'utf8');",
          "const m=inp.match(/TRACE_R=(\\d+)\\/(\\d+)\\|PREV=([\\s\\S]*?)\\|AUD=([\\s\\S]*?)\\|PREP=([\\s\\S]*?)\\|END_TRACE/);",
          "if(!m)throw Error('missing trace');",
          "const [,round,limit,prev,last,prep]=m;",
          "fs.appendFileSync('dev.log',JSON.stringify({round,limit,prev,last,prep})+'\\n');",
          "const n=fs.readFileSync('dev.log','utf8').trim().split('\\n').length;",
          "if(n===2||n===3)process.exit(4);",
          "console.log('DEVELOPED_'+n);",
        ].join('')
      );
      await setMockCliAgent(
        baseUrl,
        'p30-qa',
        'P30 QA',
        'qa',
        [
          "const fs=require('fs');",
          "fs.appendFileSync('audit.log','x');",
          "const n=fs.readFileSync('audit.log','utf8').length;",
          "console.log(n===1?'[VERDICT: REJECT] FIX_483':fs.existsSync('rejectagain')?'[VERDICT: REJECT] STILL_BAD':'[VERDICT: APPROVE] DONE');",
        ].join('')
      );

      for (const kind of ['first', 'middle', 'budget']) {
        const steps = [
          {
            id: 'dev',
            name: 'Dev',
            stepType: 'work',
            agentId: 'p30-dev',
            promptTemplate:
              kind === 'first'
                ? 'TRACE_R={{round}}/{{max_rounds}}|PREV={{prev_output}}|AUD={{last_audit}}|PREP=NONE|END_TRACE'
                : 'TRACE_R={{round}}/{{max_rounds}}|PREV={{prev_output}}|AUD={{last_audit}}|PREP={{step.prep.output}}|END_TRACE',
          },
          {
            id: 'qa',
            name: 'QA',
            stepType: 'audit',
            agentId: 'p30-qa',
            promptTemplate: 'Check: {{prev_output}}',
            loopTargetStepId: 'dev',
            maxRounds: 2,
          },
        ];
        if (kind !== 'first') {
          steps.unshift({
            id: 'prep',
            name: 'Prep',
            stepType: 'work',
            agentId: 'p30-prep',
            promptTemplate: 'PREP {{input}}',
          });
        }
        const pRes = await apiJson(baseUrl, '/api/pipelines', {
          method: 'POST',
          body: JSON.stringify({
            id: `p30-loop-${kind}`,
            name: `P30 Loop ${kind}`,
            purpose: 'custom',
            requiresDeliverableFiles: false,
            defaultMaxRounds: 2,
            defaultAutoFinalFix: false,
            steps,
          }),
        });
        assert.equal(pRes.status, 201);

        const wsKind = path.join(ws30, kind);
        fs.mkdirSync(wsKind, { recursive: true });
        if (kind === 'budget') {
          fs.writeFileSync(path.join(wsKind, 'rejectagain'), '1');
        }
        const r0Start = await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({ pipelineId: `p30-loop-${kind}`, workspaceDir: wsKind, input: 'loop-qa' }),
        });
        assert.equal(r0Start.status, 201);
        let rCur = await waitForRunEnd(baseUrl, r0Start.data.run.id);
        assert.equal(rCur.status, 'failed');
        assert.equal(rCur.round, 2);
        assert.equal(rCur.currentStepId, 'dev');
        assert.equal(rCur.continuationState?.entryTransition, 'loop_back');
        assert.equal(rCur.continuationState?.actualPrevStepId, 'qa');

        for (let k = 0; k < 2; k += 1) {
          const ret = await apiJson(baseUrl, `/api/runs/${rCur.id}/retry`, {
            method: 'POST',
            body: JSON.stringify({ mode: 'continue_stage' }),
          });
          assert.equal(ret.status, 201);
          rCur = await waitForRunEnd(baseUrl, ret.data.run.id);
          if (k === 0) {
            assert.equal(rCur.status, 'failed');
            assert.equal(rCur.round, 2);
            assert.equal(rCur.continuationState?.stepRetryCount, 1);
          }
        }

        const devCalls = fs
          .readFileSync(path.join(wsKind, 'dev.log'), 'utf8')
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l));
        const auditCount = fs.readFileSync(path.join(wsKind, 'audit.log'), 'utf8').length;
        const prepCount = fs.existsSync(path.join(wsKind, 'prep.log'))
          ? fs.readFileSync(path.join(wsKind, 'prep.log'), 'utf8').length
          : 0;

        assert.equal(prepCount, kind === 'first' ? 0 : 1, `${kind}: prep must run at most once`);
        assert.equal(auditCount, 2, `${kind}: must execute exactly 2 audits (no extra rework budget)`);
        assert.equal(devCalls.length, 4, `${kind}: expected 4 dev invocations total`);
        assert.equal(rCur.status, kind === 'budget' ? 'review_failed' : 'completed');
        assert.equal(rCur.round, 2);

        const retries = devCalls.slice(2, 4);
        assert.ok(retries.every((x) => x.round === '2' && x.limit === '2'), `${kind}: round/limit must stay 2/2`);
        assert.ok(retries.every((x) => x.prev === devCalls[1].prev && x.prev.includes('FIX_483')), `${kind}: prev_output must stay audit output`);
        assert.ok(retries.every((x) => x.last === devCalls[1].last && x.last.includes('FIX_483')), `${kind}: last_audit must stay audit output`);
        if (kind !== 'first') {
          assert.ok(retries.every((x) => x.prep === 'PLAN_638'), `${kind}: step.prep.output must remain preserved`);
        }
      }

      // 30D: Restart + deleted root ancestor + legacy loop-back & missing-parent 400 guard
      const p30RestartDataDir = makeTempDir('combazation-p30-restart-');
      const ws30d = path.join(ws30, 'restart-loop');
      fs.mkdirSync(ws30d, { recursive: true });
      let r0Id30;
      let r1Id30;
      const hub30R1 = spawn(process.execPath, [bundlePath, '--port', '0', '--data-dir', p30RestartDataDir, '--no-open'], {
        cwd: rootDir,
        windowsHide: true,
      });
      try {
        const u1 = await waitForUrl(hub30R1);
        await setMockCliAgent(
          u1,
          'p30r-prep',
          'P30R Prep',
          'prep',
          "require('fs').appendFileSync('prep.log','x');console.log('PLAN_638')"
        );
        await setMockCliAgent(
          u1,
          'p30r-dev',
          'P30R Dev',
          'dev',
          [
            "const fs=require('fs'),inp=fs.readFileSync(0,'utf8');",
            "const m=inp.match(/TRACE_R=(\\d+)\\/(\\d+)\\|PREV=([\\s\\S]*?)\\|AUD=([\\s\\S]*?)\\|END_TRACE/);",
            "if(!m)throw Error('missing trace');",
            "const [,round,limit,prev,last]=m;",
            "fs.appendFileSync('dev.log',JSON.stringify({round,limit,prev,last})+'\\n');",
            "const n=fs.readFileSync('dev.log','utf8').trim().split('\\n').length;",
            "if(n===2||n===3)process.exit(4);",
            "console.log('DEVELOPED_'+n);",
          ].join('')
        );
        await setMockCliAgent(
          u1,
          'p30r-qa',
          'P30R QA',
          'qa',
          "require('fs').appendFileSync('audit.log','x');console.log(require('fs').readFileSync('audit.log','utf8').length===1?'[VERDICT: REJECT] FIX_483':'[VERDICT: APPROVE] DONE')"
        );
        await apiJson(u1, '/api/pipelines', {
          method: 'POST',
          body: JSON.stringify({
            id: 'p30r-loop-pipe',
            name: 'P30R Loop Pipe',
            purpose: 'custom',
            requiresDeliverableFiles: false,
            defaultMaxRounds: 2,
            defaultAutoFinalFix: false,
            steps: [
              { id: 'prep', name: 'Prep', stepType: 'work', agentId: 'p30r-prep', promptTemplate: '{{input}}' },
              { id: 'dev', name: 'Dev', stepType: 'work', agentId: 'p30r-dev', promptTemplate: 'TRACE_R={{round}}/{{max_rounds}}|PREV={{prev_output}}|AUD={{last_audit}}|END_TRACE' },
              { id: 'qa', name: 'QA', stepType: 'audit', agentId: 'p30r-qa', promptTemplate: 'Check: {{prev_output}}', loopTargetStepId: 'dev', maxRounds: 2 },
            ],
          }),
        });
        const r0 = await waitForRunEnd(
          u1,
          (await apiJson(u1, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p30r-loop-pipe', workspaceDir: ws30d, input: 'restart-loop' }) })).data.run.id
        );
        assert.equal(r0.status, 'failed');
        assert.equal(r0.round, 2);
        r0Id30 = r0.id;
        const r1 = await waitForRunEnd(
          u1,
          (await apiJson(u1, `/api/runs/${r0Id30}/retry`, { method: 'POST', body: JSON.stringify({ mode: 'continue_stage' }) })).data.run.id
        );
        assert.equal(r1.status, 'failed');
        assert.equal(r1.round, 2);
        r1Id30 = r1.id;
        const delR0 = await apiJson(u1, `/api/runs/${r0Id30}?permanent=true&confirmed=true`, { method: 'DELETE' });
        assert.equal(delR0.status, 200);
      } finally {
        hub30R1.kill();
        await new Promise((res) => hub30R1.once('exit', () => res()));
      }

      // Seed legacy loop-back records (valid parent vs missing parent) while Hub is stopped
      const runsDir30 = path.join(p30RestartDataDir, 'runs');
      const r1File30 = JSON.parse(fs.readFileSync(path.join(runsDir30, `${r1Id30}.json`), 'utf8'));
      const legLoopRootId = 'run_p30_legacy_loop_root';
      const legLoopChildId = 'run_p30_legacy_loop_child';
      const legLoopMissingId = 'run_p30_legacy_loop_missing';
      const baseLeg30 = {
        ...structuredClone(r1File30),
        pipelineSnapshot: undefined,
        continuationState: undefined,
        isLegacyCompat: true,
        status: 'failed',
        currentStepId: 'dev',
        round: 2,
        maxRounds: 2,
      };
      fs.writeFileSync(
        path.join(runsDir30, `${legLoopRootId}.json`),
        JSON.stringify({
          ...baseLeg30,
          id: legLoopRootId,
          sourceRunId: undefined,
          messages: [
            { id: 'm30_1', runId: legLoopRootId, stepId: 'prep', round: 1, fromAgentId: 'p30r-prep', toAgentId: 'hub', role: 'assistant', content: 'PLAN_638', timestamp: new Date().toISOString() },
            { id: 'm30_2', runId: legLoopRootId, stepId: 'dev', round: 1, fromAgentId: 'p30r-dev', toAgentId: 'hub', role: 'assistant', content: 'DEVELOPED_1', timestamp: new Date().toISOString() },
            { id: 'm30_3', runId: legLoopRootId, stepId: 'qa', round: 1, fromAgentId: 'p30r-qa', toAgentId: 'hub', role: 'audit', verdict: 'REJECT', content: '[VERDICT: REJECT] FIX_483', timestamp: new Date().toISOString() },
          ],
        })
      );
      fs.writeFileSync(
        path.join(runsDir30, `${legLoopChildId}.json`),
        JSON.stringify({ ...baseLeg30, id: legLoopChildId, sourceRunId: legLoopRootId, messages: [] })
      );
      fs.writeFileSync(
        path.join(runsDir30, `${legLoopMissingId}.json`),
        JSON.stringify({ ...baseLeg30, id: legLoopMissingId, sourceRunId: 'run_missing_loop_parent_30', messages: [] })
      );

      const hub30R2 = spawn(process.execPath, [bundlePath, '--port', '0', '--data-dir', p30RestartDataDir, '--no-open'], {
        cwd: rootDir,
        windowsHide: true,
      });
      try {
        const u2 = await waitForUrl(hub30R2);
        // Restarted Hub continues r1 even with root r0 deleted
        const r2 = await waitForRunEnd(
          u2,
          (await apiJson(u2, `/api/runs/${r1Id30}/retry`, { method: 'POST', body: JSON.stringify({ mode: 'continue_stage' }) })).data.run.id
        );
        assert.equal(r2.status, 'completed');
        assert.equal(r2.round, 2);
        const dev30d = fs.readFileSync(path.join(ws30d, 'dev.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
        assert.equal(dev30d.length, 4);
        assert.equal(dev30d[3].round, '2');
        assert.ok(dev30d[3].prev.includes('FIX_483') && dev30d[3].last.includes('FIX_483'));
        assert.equal(fs.readFileSync(path.join(ws30d, 'prep.log'), 'utf8').length, 1);
        assert.equal(fs.readFileSync(path.join(ws30d, 'audit.log'), 'utf8').length, 2);

        // Legacy loop-back child recovers round 2 + audit prev_output/last_audit from parent messages
        const legOk = await waitForRunEnd(
          u2,
          (await apiJson(u2, `/api/runs/${legLoopChildId}/retry`, { method: 'POST', body: JSON.stringify({ mode: 'continue_stage' }) })).data.run.id
        );
        assert.equal(legOk.status, 'completed');
        assert.equal(legOk.round, 2);
        const dev30dAfterLeg = fs.readFileSync(path.join(ws30d, 'dev.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
        assert.equal(dev30dAfterLeg.length, 5);
        assert.equal(dev30dAfterLeg[4].round, '2');
        assert.ok(dev30dAfterLeg[4].prev.includes('FIX_483') && dev30dAfterLeg[4].last.includes('FIX_483'));

        // Legacy loop-back record with missing parent must reject with HTTP 400 (not fall back to prep or empty string)
        const legMiss = await apiJson(u2, `/api/runs/${legLoopMissingId}/retry`, {
          method: 'POST',
          body: JSON.stringify({ mode: 'continue_stage' }),
        });
        assert.equal(legMiss.status, 400, 'Missing loop-back parent context must fail with HTTP 400');
        assert.ok((legMiss.data?.error || '').includes('run_missing_loop_parent_30'));
      } finally {
        hub30R2.kill();
        await new Promise((res) => hub30R2.once('exit', () => res()));
        try {
          fs.rmSync(p30RestartDataDir, { recursive: true, force: true });
        } catch {
          // Ignore Windows cleanup locks
        }
      }

      fs.rmSync(ws30, { recursive: true, force: true });
      console.log('[test] PASS Scenario 30: P2.0.3 Audit Loop-Back Continuation, Actual Predecessor & Round Budget');
    }

    // =========================================================================
    // Scenario 31: P2.0.4 Pre-Step Guard Recovery, Context Scope Isolation & Cursor Consistency
    // =========================================================================
    {
      const ws31 = makeTempDir('combazation-ws31-');

      // 31A: Pre-step member-guard failure recovery (linear & audit loop-back)
      const holdHelper = [
        "const fs=require('fs'),inp=fs.readFileSync(0,'utf8');",
        "const trace=s=>fs.appendFileSync('trace.txt',s+'\\n');",
        "const hold=()=>{fs.writeFileSync('ready','1');const end=Date.now()+12000;while(!fs.existsSync('go')){if(Date.now()>end)process.exit(8);Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,30);}}; ",
      ].join('');

      for (const kind of ['linear', 'loop']) {
        const isLoop = kind === 'loop';
        const devCode =
          holdHelper +
          (isLoop
            ? "const fix=inp.includes('LAST=[VERDICT: REJECT] FIX_117');trace(fix?'dev-fixed':'dev-first');console.log(fix?'NEW_DEV':'ORIGINAL_DEV')"
            : "trace('dev');hold();console.log('ORIGINAL_DEV')");
        const qaCode =
          holdHelper +
          (isLoop
            ? "const first=!fs.existsSync('ready');trace(inp.includes('Check: NEW_DEV')?'qa-new':'qa-original');if(first)hold();console.log(first?'[VERDICT: REJECT] FIX_117':'[VERDICT: APPROVE] OK')"
            : "trace(inp.includes('Check: ORIGINAL_DEV')?'qa-original':'qa-empty');console.log('[VERDICT: APPROVE] OK')");

        await setMockCliAgent(baseUrl, 'p31-dev', 'P31 Dev', 'dev', devCode);
        await setMockCliAgent(baseUrl, 'p31-qa', 'P31 QA', 'qa', qaCode);
        await apiJson(baseUrl, '/api/pipelines', {
          method: 'POST',
          body: JSON.stringify({
            id: `p31-guard-${kind}`,
            name: `P31 Guard ${kind}`,
            purpose: 'custom',
            requiresDeliverableFiles: false,
            defaultMaxRounds: 2,
            defaultAutoFinalFix: false,
            steps: [
              { id: 'dev', name: 'Dev', stepType: 'work', agentId: 'p31-dev', promptTemplate: 'R={{round}} LAST={{last_audit}}' },
              { id: 'qa', name: 'QA', stepType: 'audit', agentId: 'p31-qa', promptTemplate: 'Check: {{prev_output}}', loopTargetStepId: 'dev', maxRounds: 2 },
            ],
          }),
        });

        const wsKind = path.join(ws31, `guard-${kind}`);
        fs.mkdirSync(wsKind, { recursive: true });
        const startRes = await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({ pipelineId: `p31-guard-${kind}`, workspaceDir: wsKind, input: 'guard-qa' }),
        });
        assert.equal(startRes.status, 201);
        const runId = startRes.data.run.id;

        const readyDeadline = Date.now() + 12000;
        while (!fs.existsSync(path.join(wsKind, 'ready'))) {
          if (Date.now() > readyDeadline) throw new Error(`31A ${kind}: timed out waiting for ready`);
          await new Promise((r) => setTimeout(r, 30));
        }

        await apiJson(baseUrl, `/api/runs/${runId}/pause`, { method: 'POST' });
        const targetAgent = isLoop ? 'p31-dev' : 'p31-qa';
        await apiJson(baseUrl, `/api/agents/${targetAgent}`, {
          method: 'PUT',
          body: JSON.stringify({ adapter: 'clipboard_relay' }),
        });
        fs.writeFileSync(path.join(wsKind, 'go'), '1');
        await new Promise((r) => setTimeout(r, 300));
        await apiJson(baseUrl, `/api/runs/${runId}/resume`, { method: 'POST' });
        const blocked = await waitForRunEnd(baseUrl, runId);
        const blockedTrace = fs.readFileSync(path.join(wsKind, 'trace.txt'), 'utf8').trim().split(/\r?\n/);

        assert.equal(blocked.status, 'failed');
        assert.deepEqual(blockedTrace, isLoop ? ['dev-first', 'qa-original'] : ['dev']);
        assert.equal(blocked.currentStepId, isLoop ? 'dev' : 'qa');
        assert.equal(blocked.round, isLoop ? 2 : 1);
        assert.equal(blocked.continuationState?.currentStepId, isLoop ? 'dev' : 'qa');
        assert.equal(blocked.continuationState?.currentRound, isLoop ? 2 : 1);
        assert.equal(blocked.continuationState?.actualPrevStepId, isLoop ? 'qa' : 'dev');
        assert.equal(blocked.continuationState?.stepPhase, 'preparing');

        // Restore agent and continue_stage -> must resume exact blocked target step without repeating/skipping
        await setMockCliAgent(baseUrl, targetAgent, targetAgent, targetAgent, isLoop ? devCode : qaCode);
        const retRes = await apiJson(baseUrl, `/api/runs/${blocked.id}/retry`, {
          method: 'POST',
          body: JSON.stringify({ mode: 'continue_stage' }),
        });
        assert.equal(retRes.status, 201);
        const done = await waitForRunEnd(baseUrl, retRes.data.run.id);
        assert.equal(done.status, 'completed');
        assert.equal(done.round, isLoop ? 2 : 1);
        const finalTrace = fs.readFileSync(path.join(wsKind, 'trace.txt'), 'utf8').trim().split(/\r?\n/);
        assert.deepEqual(
          finalTrace,
          isLoop ? ['dev-first', 'qa-original', 'dev-fixed', 'qa-new'] : ['dev', 'qa-original']
        );
      }

      // 31B: Isolated execution scope across duplicate, keep_changes, extend_timeout (+ inner scope multi-hop)
      await setMockCliAgent(
        baseUrl,
        'p31-scope-dev',
        'P31 Scope Dev',
        'dev',
        [
          "const fs=require('fs'),txt=fs.readFileSync(0,'utf8');",
          "const m=txt.match(/TRACE_LAST=([\\s\\S]*?)\\|END_TRACE/);",
          "const last=m?m[1]:'';",
          "fs.appendFileSync('dev.log',JSON.stringify({last})+'\\n');",
          "const n=fs.readFileSync('dev.log','utf8').trim().split('\\n').length;",
          "if(n===2)process.exit(4);",
          "console.log('SCOPE_DEV_'+n);",
        ].join('')
      );
      await setMockCliAgent(
        baseUrl,
        'p31-scope-qa',
        'P31 Scope QA',
        'qa',
        "const fs=require('fs');fs.appendFileSync('qa.log','x');const n=fs.readFileSync('qa.log','utf8').length;console.log('[VERDICT: APPROVE] AUDIT_'+n);"
      );
      await setMockCliAgent(
        baseUrl,
        'p31-scope-tail',
        'P31 Scope Tail',
        'tail',
        "if(require('fs').readFileSync('qa.log','utf8').length===1)process.exit(5);console.log('TAIL_DONE');"
      );

      for (const mode of ['duplicate', 'keep_changes', 'extend_timeout']) {
        const steps = [
          { id: 'dev', name: 'Dev', stepType: 'work', agentId: 'p31-scope-dev', promptTemplate: 'TRACE_LAST={{last_audit}}|END_TRACE' },
          { id: 'qa', name: 'QA', stepType: 'audit', agentId: 'p31-scope-qa', promptTemplate: 'Check: {{prev_output}}', loopTargetStepId: 'dev', maxRounds: 1 },
        ];
        if (mode !== 'duplicate') {
          steps.push({ id: 'tail', name: 'Tail', stepType: 'work', agentId: 'p31-scope-tail', promptTemplate: 'TAIL {{prev_output}}' });
        }
        await apiJson(baseUrl, '/api/pipelines', {
          method: 'POST',
          body: JSON.stringify({
            id: `p31-scope-${mode}`,
            name: `P31 Scope ${mode}`,
            purpose: 'custom',
            requiresDeliverableFiles: false,
            defaultMaxRounds: 1,
            steps,
          }),
        });
        const wsMode = path.join(ws31, `scope-${mode}`);
        fs.mkdirSync(wsMode, { recursive: true });
        const origStart = await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({ pipelineId: `p31-scope-${mode}`, workspaceDir: wsMode, input: 'scope-qa' }),
        });
        const origDone = await waitForRunEnd(baseUrl, origStart.data.run.id);
        assert.equal(origDone.status, mode === 'duplicate' ? 'completed' : 'failed');
        assert.ok(origDone.continuationState?.lastAudit?.content?.includes('AUDIT_1'));

        const freshStart =
          mode === 'duplicate'
            ? await apiJson(baseUrl, `/api/runs/${origDone.id}/duplicate`, { method: 'POST', body: JSON.stringify({}) })
            : await apiJson(baseUrl, `/api/runs/${origDone.id}/retry`, { method: 'POST', body: JSON.stringify({ mode }) });
        assert.equal(freshStart.status, 201);
        const freshDone = await waitForRunEnd(baseUrl, freshStart.data.run.id);
        assert.equal(freshDone.status, 'failed');
        assert.equal(freshDone.currentStepId, 'dev');
        assert.equal(freshDone.round, 1);
        assert.notEqual(freshDone.executionScopeId, origDone.executionScopeId);

        const contStart = await apiJson(baseUrl, `/api/runs/${freshDone.id}/retry`, {
          method: 'POST',
          body: JSON.stringify({ mode: 'continue_stage' }),
        });
        assert.equal(contStart.status, 201);
        const contDone = await waitForRunEnd(baseUrl, contStart.data.run.id);
        assert.equal(contDone.status, 'completed');
        assert.equal(contDone.executionScopeId, freshDone.executionScopeId);

        const devTraces = fs.readFileSync(path.join(wsMode, 'dev.log'), 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l).last);
        assert.deepEqual(devTraces, ['', '', '']);
      }

      // Also verify multi-hop continue_stage inside a duplicated scope DOES inherit its OWN scope's AUDIT_2, not orig AUDIT_1
      await setMockCliAgent(
        baseUrl,
        'p31-inner-dev',
        'P31 Inner Dev',
        'dev',
        [
          "const fs=require('fs'),txt=fs.readFileSync(0,'utf8');",
          "const m=txt.match(/TRACE_LAST=([\\s\\S]*?)\\|END_TRACE/);",
          "fs.appendFileSync('inner.log',JSON.stringify({last:m?m[1]:''})+'\\n');",
          "const n=fs.readFileSync('inner.log','utf8').trim().split('\\n').length;",
          "if(n===3)process.exit(4);",
          "console.log('INNER_'+n);",
        ].join('')
      );
      await setMockCliAgent(
        baseUrl,
        'p31-inner-qa',
        'P31 Inner QA',
        'qa',
        [
          "const fs=require('fs');",
          "fs.appendFileSync('qa.log','x');",
          "const n=fs.readFileSync('qa.log','utf8').length;",
          "console.log(n===1?'[VERDICT: APPROVE] AUDIT_1':n===2?'[VERDICT: REJECT] AUDIT_2':'[VERDICT: APPROVE] AUDIT_3');",
        ].join('')
      );
      await apiJson(baseUrl, '/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          id: 'p31-inner-scope',
          name: 'P31 Inner Scope',
          purpose: 'custom',
          requiresDeliverableFiles: false,
          defaultMaxRounds: 2,
          defaultAutoFinalFix: false,
          steps: [
            { id: 'dev', name: 'Dev', stepType: 'work', agentId: 'p31-inner-dev', promptTemplate: 'TRACE_LAST={{last_audit}}|END_TRACE' },
            { id: 'qa', name: 'QA', stepType: 'audit', agentId: 'p31-inner-qa', promptTemplate: 'Check: {{prev_output}}', loopTargetStepId: 'dev', maxRounds: 2 },
          ],
        }),
      });
      const wsInner = path.join(ws31, 'inner-scope');
      fs.mkdirSync(wsInner, { recursive: true });
      const rOrigInner = await waitForRunEnd(
        baseUrl,
        (await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p31-inner-scope', workspaceDir: wsInner, input: 'inner' }) })).data.run.id
      );
      assert.equal(rOrigInner.status, 'completed');
      const rDupInner = await waitForRunEnd(
        baseUrl,
        (await apiJson(baseUrl, `/api/runs/${rOrigInner.id}/duplicate`, { method: 'POST', body: JSON.stringify({}) })).data.run.id
      );
      assert.equal(rDupInner.status, 'failed');
      assert.equal(rDupInner.round, 2);
      const rDupCont = await waitForRunEnd(
        baseUrl,
        (await apiJson(baseUrl, `/api/runs/${rDupInner.id}/retry`, { method: 'POST', body: JSON.stringify({ mode: 'continue_stage' }) })).data.run.id
      );
      assert.equal(rDupCont.status, 'completed');
      const innerLogs = fs.readFileSync(path.join(wsInner, 'inner.log'), 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l).last);
      assert.equal(innerLogs[0], '');
      assert.equal(innerLogs[1], '');
      assert.ok(innerLogs[2].includes('AUDIT_2') && !innerLogs[2].includes('AUDIT_1'));
      assert.ok(innerLogs[3].includes('AUDIT_2') && !innerLogs[3].includes('AUDIT_1'));

      // 31C: Restart after pre-step preparation failure + corrupted cursor mismatch 400 rejection
      const p31RestartDir = makeTempDir('combazation-p31-restart-');
      const ws31c = path.join(ws31, 'restart-guard');
      fs.mkdirSync(ws31c, { recursive: true });
      let blockedRunId31;
      const hub31R1 = spawn(process.execPath, [bundlePath, '--port', '0', '--data-dir', p31RestartDir, '--no-open'], {
        cwd: rootDir,
        windowsHide: true,
      });
      const dev31c =
        holdHelper +
        "const fix=inp.includes('LAST=[VERDICT: REJECT] FIX_117');trace(fix?'dev-fixed':'dev-first');console.log(fix?'NEW_DEV':'ORIGINAL_DEV')";
      const qa31c =
        holdHelper +
        "const first=!fs.existsSync('ready');trace(inp.includes('Check: NEW_DEV')?'qa-new':'qa-original');if(first)hold();console.log(first?'[VERDICT: REJECT] FIX_117':'[VERDICT: APPROVE] OK')";
      try {
        const u1 = await waitForUrl(hub31R1);
        await setMockCliAgent(u1, 'p31c-dev', 'P31C Dev', 'dev', dev31c);
        await setMockCliAgent(u1, 'p31c-qa', 'P31C QA', 'qa', qa31c);
        await apiJson(u1, '/api/pipelines', {
          method: 'POST',
          body: JSON.stringify({
            id: 'p31c-pipe',
            name: 'P31C Pipe',
            purpose: 'custom',
            requiresDeliverableFiles: false,
            defaultMaxRounds: 2,
            defaultAutoFinalFix: false,
            steps: [
              { id: 'dev', name: 'Dev', stepType: 'work', agentId: 'p31c-dev', promptTemplate: 'R={{round}} LAST={{last_audit}}' },
              { id: 'qa', name: 'QA', stepType: 'audit', agentId: 'p31c-qa', promptTemplate: 'Check: {{prev_output}}', loopTargetStepId: 'dev', maxRounds: 2 },
            ],
          }),
        });
        const s31c = await apiJson(u1, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({ pipelineId: 'p31c-pipe', workspaceDir: ws31c, input: 'restart-guard' }),
        });
        const readyDeadline = Date.now() + 12000;
        while (!fs.existsSync(path.join(ws31c, 'ready'))) {
          if (Date.now() > readyDeadline) throw new Error('31C: timed out waiting for ready');
          await new Promise((r) => setTimeout(r, 30));
        }
        await apiJson(u1, `/api/runs/${s31c.data.run.id}/pause`, { method: 'POST' });
        await apiJson(u1, '/api/agents/p31c-dev', { method: 'PUT', body: JSON.stringify({ adapter: 'clipboard_relay' }) });
        fs.writeFileSync(path.join(ws31c, 'go'), '1');
        await new Promise((r) => setTimeout(r, 300));
        await apiJson(u1, `/api/runs/${s31c.data.run.id}/resume`, { method: 'POST' });
        const blocked31c = await waitForRunEnd(u1, s31c.data.run.id);
        assert.equal(blocked31c.status, 'failed');
        assert.equal(blocked31c.currentStepId, 'dev');
        assert.equal(blocked31c.round, 2);
        blockedRunId31 = blocked31c.id;
        await setMockCliAgent(u1, 'p31c-dev', 'P31C Dev', 'dev', dev31c);
      } finally {
        hub31R1.kill();
        await new Promise((res) => hub31R1.once('exit', () => res()));
      }

      // Seed corrupted cursor mismatch & unknown currentStepId runs while Hub is stopped
      const runsDir31 = path.join(p31RestartDir, 'runs');
      const blockedJson31 = JSON.parse(fs.readFileSync(path.join(runsDir31, `${blockedRunId31}.json`), 'utf8'));
      const mismatchRunId = 'run_p31_cursor_mismatch';
      const unknownStepRunId = 'run_p31_unknown_step';
      fs.writeFileSync(
        path.join(runsDir31, `${mismatchRunId}.json`),
        JSON.stringify({
          ...structuredClone(blockedJson31),
          id: mismatchRunId,
          currentStepId: 'dev',
          continuationState: {
            ...structuredClone(blockedJson31.continuationState),
            currentStepId: 'qa',
          },
        })
      );
      fs.writeFileSync(
        path.join(runsDir31, `${unknownStepRunId}.json`),
        JSON.stringify({
          ...structuredClone(blockedJson31),
          id: unknownStepRunId,
          currentStepId: 'non_existent_step_31',
        })
      );

      const hub31R2 = spawn(process.execPath, [bundlePath, '--port', '0', '--data-dir', p31RestartDir, '--no-open'], {
        cwd: rootDir,
        windowsHide: true,
      });
      try {
        const u2 = await waitForUrl(hub31R2);
        const resumed31c = await waitForRunEnd(
          u2,
          (await apiJson(u2, `/api/runs/${blockedRunId31}/retry`, { method: 'POST', body: JSON.stringify({ mode: 'continue_stage' }) })).data.run.id
        );
        assert.equal(resumed31c.status, 'completed');
        assert.equal(resumed31c.round, 2);
        assert.deepEqual(
          fs.readFileSync(path.join(ws31c, 'trace.txt'), 'utf8').trim().split(/\r?\n/),
          ['dev-first', 'qa-original', 'dev-fixed', 'qa-new']
        );

        const misRes = await apiJson(u2, `/api/runs/${mismatchRunId}/retry`, {
          method: 'POST',
          body: JSON.stringify({ mode: 'continue_stage' }),
        });
        assert.equal(misRes.status, 400);
        assert.ok((misRes.data?.error || '').includes('不一致'));

        const unkRes = await apiJson(u2, `/api/runs/${unknownStepRunId}/retry`, {
          method: 'POST',
          body: JSON.stringify({ mode: 'continue_stage' }),
        });
        assert.equal(unkRes.status, 400);
        assert.ok((unkRes.data?.error || '').includes('non_existent_step_31'));
      } finally {
        hub31R2.kill();
        await new Promise((res) => hub31R2.once('exit', () => res()));
        try {
          fs.rmSync(p31RestartDir, { recursive: true, force: true });
        } catch {
          // Ignore Windows cleanup locks
        }
      }

      fs.rmSync(ws31, { recursive: true, force: true });
      console.log('[test] PASS Scenario 31: P2.0.4 Pre-Step Guard Recovery, Context Scope Isolation & Cursor Consistency');
    }

    // Scenario 32: P2.1-A Role Free Assignment, Vendor Decoupling, 4-Layer Precedence, Compatibility Matrix, Permissions & Migration
    {
      // Create a mock dsh binary for real CLI session isolation testing (no paid inference)
      const mockDshDir = makeTempDir('combazation-p32-dsh-');
      const mockDshBin = path.join(mockDshDir, 'mock-dsh.cjs');
      fs.writeFileSync(
        mockDshBin,
        `const fs = require('node:fs');
const args = process.argv.slice(2);
const sidIdx = args.indexOf('--session-id');
const passedSid = sidIdx >= 0 ? args[sidIdx + 1] : null;
const prompt = fs.readFileSync(0, 'utf8');
const stepTag = prompt.match(/STEP=([A-Z0-9_-]+)/)?.[1] || 'UNK';
fs.appendFileSync('session_trace.jsonl', JSON.stringify({ stepTag, passedSid }) + '\\n');
console.log(JSON.stringify({ type: 'session', sessionId: 'sess-' + stepTag }));
if (stepTag === 'AUDIT1') {
  console.log(JSON.stringify({ type: 'final', text: '[VERDICT: ' + (fs.existsSync('audited_once.txt') ? 'APPROVE' : 'REJECT') + ']\\nDSH_' + stepTag }));
  if (!fs.existsSync('audited_once.txt')) fs.writeFileSync('audited_once.txt', '1');
} else {
  console.log(JSON.stringify({ type: 'final', text: 'DSH_' + stepTag }));
}
`,
        'utf8'
      );

      // Pure mock CLI members (no built-in Gemini / Codex / DeepSeek IDs used)
      const makeP32Agent = async (id, roleLabel, extraScript = '', extraCfg = {}) => {
        const res = await apiJson(baseUrl, '/api/agents', {
          method: 'POST',
          body: JSON.stringify({
            id,
            name: `模拟-${id}`,
            role: roleLabel,
            adapter: 'cli',
            systemPrompt: extraCfg.systemPrompt ?? '',
            config: {
              cliPreset: 'generic',
              cliCommand: process.execPath,
              cliArgs: [
                '-e',
                `const fs=require('fs');const s=fs.readFileSync(0,'utf8');fs.appendFileSync('role_trace.jsonl',JSON.stringify({agent:'${id}',model:process.env.AI_COMBAZATION_MODEL||'',sys:s.includes('[系统指令]'),prompt:s.slice(0,260)})+'\\n');${extraScript}const tag=s.match(/TAG=([A-Z0-9_]+)/)?.[1]||'';if(tag==='AUDIT')console.log('[VERDICT: APPROVE]');console.log('${id}_OUT:'+tag);`,
              ],
              cliInputMode: 'stdin',
              cliModel: extraCfg.cliModel ?? `m-${id}`,
              ...extraCfg,
            },
          }),
        });
        assert.equal(res.status, 200);
      };

      await makeP32Agent('p32-alpha', '统筹师');
      await makeP32Agent('p32-beta', '架构师');
      await makeP32Agent('p32-gamma', '开发工程师');
      await makeP32Agent('p32-delta', '审计官');

      // 32A: Independent coordinator & architect assignment, swap, same-agent dual role + real session isolation
      const dualDshRes = await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'p32-dsh-dual',
          name: '多角会话隔离成员',
          role: '架构师',
          adapter: 'cli',
          systemPrompt: '',
          config: {
            cliPreset: 'dsh',
            nodePath: process.execPath,
            dshBinPath: mockDshBin,
            cliModel: 'mock-dsh-m1',
            cliReuseSession: true,
          },
        }),
      });
      assert.equal(dualDshRes.status, 200);

      const p32RolesWf = (
        await apiJson(baseUrl, '/api/pipelines', {
          method: 'POST',
          body: JSON.stringify({
            id: 'p32-roles-wf',
            name: 'P32 自由角色工作流',
            purpose: 'custom',
            requiresDeliverableFiles: false,
            defaultMaxRounds: 3,
            steps: [
              { id: 's-arch', name: '架构规划', bindingMode: 'role', roleSlot: 'architect', agentId: '', stepType: 'work', promptTemplate: 'STEP=ARCH TAG=ARCH {{input}}' },
              { id: 's-coord', name: '统筹协调', bindingMode: 'role', roleSlot: 'coordinator', agentId: '', stepType: 'work', promptTemplate: 'STEP=COORD TAG=COORD PREV={{prev_output}}' },
              { id: 's-dev', name: '实现步骤', bindingMode: 'role', roleSlot: 'developer', agentId: '', stepType: 'work', promptTemplate: 'STEP=DEV TAG=DEV PREV={{prev_output}}' },
              { id: 's-aud', name: '独立复核', bindingMode: 'role', roleSlot: 'auditor', agentId: '', stepType: 'audit', loopTargetStepId: 's-dev', maxRounds: 2, promptTemplate: 'STEP=AUDIT1 TAG=AUDIT {{prev_output}}' },
            ],
          }),
        })
      ).data.pipeline;
      assert.ok(p32RolesWf);

      // Independent -> Swap -> Dual same agent
      for (const [label, roles, expectedOrder] of [
        ['independent', { architect: 'p32-beta', coordinator: 'p32-alpha', developer: 'p32-gamma', auditor: 'p32-delta' }, ['p32-beta', 'p32-alpha', 'p32-gamma', 'p32-delta']],
        ['swapped', { architect: 'p32-alpha', coordinator: 'p32-beta', developer: 'p32-gamma', auditor: 'p32-delta' }, ['p32-alpha', 'p32-beta', 'p32-gamma', 'p32-delta']],
      ]) {
        const ws = makeTempDir(`combazation-p32a-${label}-`);
        const r = await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({
            pipelineId: 'p32-roles-wf',
            input: `P32A ${label}`,
            workspaceDir: ws,
            roleAssignments: roles,
          }),
        });
        assert.equal(r.status, 201, `${label} start failed: ${JSON.stringify(r.data)}`);
        const done = await waitForRunEnd(baseUrl, r.data.run.id);
        assert.equal(done.status, 'completed');
        assert.deepEqual(done.nodeExecutions.map((n) => n.agentId), expectedOrder);
        fs.rmSync(ws, { recursive: true, force: true });
      }

      // Session isolation: single agent holds architect + coordinator + developer + auditor across 2 rounds
      const ws32Iso = makeTempDir('combazation-p32a-iso-');
      const rIso = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'p32-roles-wf',
          input: 'Session isolation check',
          workspaceDir: ws32Iso,
          maxRoundsOverride: 2,
          roleAssignments: {
            architect: 'p32-dsh-dual',
            coordinator: 'p32-dsh-dual',
            developer: 'p32-dsh-dual',
            auditor: 'p32-dsh-dual',
          },
        }),
      });
      assert.equal(rIso.status, 201);
      const doneIso = await waitForRunEnd(baseUrl, rIso.data.run.id);
      assert.equal(doneIso.status, 'completed');
      const sessTrace = fs.readFileSync(path.join(ws32Iso, 'session_trace.jsonl'), 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l));
      assert.deepEqual(sessTrace, [
        { stepTag: 'ARCH', passedSid: null },
        { stepTag: 'COORD', passedSid: null }, // Must NOT reuse ARCH session!
        { stepTag: 'DEV', passedSid: null },   // Must NOT reuse COORD session!
        { stepTag: 'AUDIT1', passedSid: null }, // Audit must NEVER reuse write session!
        { stepTag: 'DEV', passedSid: 'sess-DEV' }, // Round 2 of SAME writable step reuses its own session
        { stepTag: 'AUDIT1', passedSid: null }, // Audit Round 2 STILL fresh!
      ]);
      fs.rmSync(ws32Iso, { recursive: true, force: true });

      // 32B: 4-Layer Precedence + Legacy/Fixed/Role Matrix + Fail-Fast on Stale IDs
      const ws32Proj = makeTempDir('combazation-p32b-proj-');
      const p32Proj = (
        await apiJson(baseUrl, '/api/projects', {
          method: 'POST',
          body: JSON.stringify({
            name: 'P32 测试项目',
            path: ws32Proj,
            defaultRoles: {
              coordinator: 'p32-beta',
              architect: 'p32-alpha',
              developer: 'p32-gamma',
              auditor: 'p32-delta',
            },
          }),
        })
      ).data.project;

      // Global default backup & set to different members to prove Project beats Global, Template beats Project, Task beats Template, Step beats Task Role
      const origSettings = (await apiJson(baseUrl, '/api/state')).data.settings;
      await apiJson(baseUrl, '/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          defaultRoles: {
            coordinator: 'p32-alpha',
            architect: 'p32-beta',
            developer: 'p32-alpha',
            auditor: 'p32-beta',
            tester: 'p32-delta',
          },
        }),
      });

      try {
        const wf4Layer = (
          await apiJson(baseUrl, '/api/pipelines', {
            method: 'POST',
            body: JSON.stringify({
              id: 'p32-4layer-wf',
              name: 'P32 四层优先级与混合模式',
              purpose: 'custom',
              requiresDeliverableFiles: false,
              defaultRoles: {
                architect: 'p32-delta', // Template override -> should beat Project's p32-alpha!
              },
              steps: [
                { id: 'n-global-only', name: '仅全局角色', bindingMode: 'role', roleSlot: 'tester', agentId: '', stepType: 'work', promptTemplate: 'TAG=N1 {{input}}' },
                { id: 'n-proj', name: '项目角色', bindingMode: 'role', roleSlot: 'coordinator', agentId: '', stepType: 'work', promptTemplate: 'TAG=N2 {{input}}' },
                { id: 'n-tpl', name: '模板角色', bindingMode: 'role', roleSlot: 'architect', agentId: '', stepType: 'work', promptTemplate: 'TAG=N3 {{input}}' },
                { id: 'coordinator', name: '同名Fixed', bindingMode: 'fixed', agentId: 'p32-alpha', stepType: 'work', promptTemplate: 'TAG=N4 {{input}}' },
                { id: 'architect', name: '同名Legacy', agentId: 'p32-alpha', stepType: 'work', promptTemplate: 'TAG=N5 {{input}}' },
                { id: 'n-custom-leg', name: '非Role名Legacy', agentId: 'p32-alpha', stepType: 'work', promptTemplate: 'TAG=N6 {{input}}' },
                { id: 'n-shared-1', name: '共享角色1', bindingMode: 'role', roleSlot: 'developer', agentId: '', stepType: 'work', promptTemplate: 'TAG=N7 {{input}}' },
                { id: 'n-shared-2', name: '共享角色2', bindingMode: 'role', roleSlot: 'developer', agentId: '', stepType: 'work', promptTemplate: 'TAG=N8 {{input}}' },
              ],
            }),
          })
        ).data.pipeline;

        // Preview API matches runtime resolution
        const prevRes = await apiJson(baseUrl, '/api/pipelines/resolve-bindings', {
          method: 'POST',
          body: JSON.stringify({
            pipelineId: wf4Layer.id,
            projectId: p32Proj.id,
            roleAssignments: {
              coordinator: 'p32-gamma', // Must update n-proj (roleSlot='coordinator'), NOT 'coordinator' (fixed)!
              architect: 'p32-gamma',   // Legacy id='architect' must honor roleAssignments.architect! Also n-tpl roleSlot='architect' honors it!
              'n-custom-leg': 'p32-gamma', // Legacy step.id override must STILL work!
              developer: 'p32-gamma',
            },
            stepOverrides: {
              'n-shared-2': { agentId: 'p32-beta' }, // L1 step override beats L1 role!
            },
          }),
        });
        assert.equal(prevRes.status, 200);
        const expectedBindings = [
          ['n-global-only', 'p32-delta', 'global_default_role'],
          ['n-proj', 'p32-gamma', 'task_role_override'],
          ['n-tpl', 'p32-gamma', 'task_role_override'],
          ['coordinator', 'p32-alpha', 'workflow_node_fixed'], // Fixed IGNORES roleAssignments.coordinator!
          ['architect', 'p32-gamma', 'task_step_override_legacy'],
          ['n-custom-leg', 'p32-gamma', 'task_step_override_legacy'],
          ['n-shared-1', 'p32-gamma', 'task_role_override'],
          ['n-shared-2', 'p32-beta', 'task_step_override'],
        ];
        assert.deepEqual(
          prevRes.data.bindings.map((b) => [b.stepId, b.agentId, b.bindingSource]),
          expectedBindings
        );

        // Also test project > template omitted & global fallback WITHOUT task role overrides:
        const ws32Layers = makeTempDir('combazation-p32b-run-');
        const rLayer = await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({
            pipelineId: wf4Layer.id,
            projectId: p32Proj.id,
            input: '4-layer test',
            workspaceDir: ws32Layers,
            stepOverrides: {
              coordinator: { agentId: 'p32-delta' }, // Explicit step override DOES override fixed!
              'n-shared-2': { agentId: 'p32-beta' },
            },
          }),
        });
        assert.equal(rLayer.status, 201, JSON.stringify(rLayer.data));
        const doneLayer = await waitForRunEnd(baseUrl, rLayer.data.run.id);
        assert.equal(doneLayer.status, 'completed');
        assert.deepEqual(
          doneLayer.pipelineSnapshot.agentBindings.map((b) => [b.stepId, b.agentId, b.bindingSource]),
          [
            ['n-global-only', 'p32-delta', 'global_default_role'],
            ['n-proj', 'p32-beta', 'project_default_role'],
            ['n-tpl', 'p32-delta', 'workflow_template_role'],
            ['coordinator', 'p32-delta', 'task_step_override'],
            ['architect', 'p32-alpha', 'workflow_step_legacy'],
            ['n-custom-leg', 'p32-alpha', 'workflow_step_legacy'],
            ['n-shared-1', 'p32-gamma', 'project_default_role'],
            ['n-shared-2', 'p32-beta', 'task_step_override'],
          ]
        );
        assert.deepEqual(
          doneLayer.nodeExecutions.map((n) => n.agentId),
          ['p32-delta', 'p32-beta', 'p32-delta', 'p32-delta', 'p32-alpha', 'p32-alpha', 'p32-gamma', 'p32-beta']
        );
        fs.rmSync(ws32Layers, { recursive: true, force: true });

        // Fail-fast on stale explicit deleted agent at project layer (must NOT fall through to global default!)
        await apiJson(baseUrl, `/api/projects/${p32Proj.id}`, {
          method: 'PUT',
          body: JSON.stringify({ defaultRoles: { coordinator: 'deleted-stale-member' } }),
        });
        const staleProjRun = await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({ pipelineId: wf4Layer.id, projectId: p32Proj.id, input: 'Should fail fast' }),
        });
        assert.equal(staleProjRun.status, 400);
        assert.ok(staleProjRun.data.error.includes('deleted-stale-member'));
        assert.ok(staleProjRun.data.error.includes('项目默认角色'));

        // Built-in legacy alias conflict priority: reviewer > auditor; single > targetAgentOverride > developer
        const cRevRun = await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({
            pipelineId: 'dev-audit-loop',
            input: 'Single alias fail test',
            roleAssignments: { developer: 'deleted-task-dev' },
          }),
        });
        assert.equal(cRevRun.status, 400);
        assert.ok(cRevRun.data.error.includes('deleted-task-dev'));
      } finally {
        await apiJson(baseUrl, '/api/settings', {
          method: 'PUT',
          body: JSON.stringify({ defaultRoles: origSettings.defaultRoles || {} }),
        });
        fs.rmSync(ws32Proj, { recursive: true, force: true });
      }

      // 32C: Strict Read-Only + Mock HTTP API, Takeover Write Check, Empty Prompt & Unspecified Model Freeze, PUT ReadOnly Preservation
      const mockApiSrv = http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [{ message: { content: '[VERDICT: REJECT]\nAPI_AUDIT_REJECTED' } }],
          })
        );
      });
      await new Promise((res) => mockApiSrv.listen(0, '127.0.0.1', res));
      const mockApiPort = mockApiSrv.address().port;
      try {
        await apiJson(baseUrl, '/api/agents', {
          method: 'POST',
          body: JSON.stringify({
            id: 'p32-api-audit',
            name: '模拟只读 HTTP 审计',
            role: '审计官',
            adapter: 'api',
            systemPrompt: '',
            config: {
              apiFormat: 'openai',
              apiBaseUrl: `http://127.0.0.1:${mockApiPort}/v1`,
              apiKey: 'sk-p32-secret-9999',
              model: 'api-ro-v1',
            },
          }),
        });

        const strictWf = (
          await apiJson(baseUrl, '/api/pipelines', {
            method: 'POST',
            body: JSON.stringify({
              id: 'p32-strict-wf',
              name: 'P32 强只读与冻结测试',
              purpose: 'code_dev',
              defaultMaxRounds: 1,
              defaultAutoFinalFix: false,
              requiresDeliverableFiles: false,
              steps: [
                { id: 'dev', name: '开发', agentId: 'p32-gamma', stepType: 'work', promptTemplate: 'TAG=S1 {{input}}' },
                { id: 'qa', name: '强只读审计', agentId: 'p32-api-audit', strictReadOnly: true, stepType: 'audit', loopTargetStepId: 'dev', maxRounds: 1, promptTemplate: 'Audit {{prev_output}}' },
              ],
            }),
          })
        ).data.pipeline;
        assert.equal(strictWf.id, 'p32-strict-wf');

        // Reject unsandboxed generic CLI on strictReadOnly step
        const badStrict = await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({
            pipelineId: strictWf.id,
            input: 'Reject generic on strictReadOnly',
            roleAssignments: { qa: 'p32-delta' },
          }),
        });
        assert.equal(badStrict.status, 400);
        assert.ok(badStrict.data.error.includes('不支持强制只读保护'));

        // Run with no_fs_access API agent -> review_failed -> takeover auditor_fix must reject non-writable API agent!
        const ws32C = makeTempDir('combazation-p32c-');
        const rApiAud = await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({ pipelineId: strictWf.id, input: 'API audit reject', workspaceDir: ws32C }),
        });
        const doneApiAud = await waitForRunEnd(baseUrl, rApiAud.data.run.id);
        assert.equal(doneApiAud.status, 'review_failed');
        const badTakeover = await apiJson(baseUrl, `/api/runs/${doneApiAud.id}/takeover`, {
          method: 'POST',
          body: JSON.stringify({ action: 'auditor_fix' }),
        });
        assert.equal(badTakeover.status, 400, 'API auditor without write capability must be blocked from auditor_fix');
        assert.ok(badTakeover.data.error.includes('写入能力'));

        // Freeze empty prompt + unspecified model across pause & resume
        await apiJson(baseUrl, '/api/agents', {
          method: 'POST',
          body: JSON.stringify({
            id: 'p32-empty-agent',
            name: '空白默认成员',
            role: '开发工程师',
            adapter: 'cli',
            systemPrompt: '',
            config: {
              cliPreset: 'generic',
              cliCommand: process.execPath,
              cliArgs: ['-e', `const fs=require('fs');const s=fs.readFileSync(0,'utf8');fs.appendFileSync('freeze_check.jsonl',JSON.stringify({model:process.env.AI_COMBAZATION_MODEL||'',hasSys:s.includes('[系统指令]')})+'\\n');console.log('FREEZE_STEP_OK');`],
              cliInputMode: 'stdin',
              cliModel: '',
            },
          }),
        });
        await apiJson(baseUrl, '/api/agents', {
          method: 'POST',
          body: JSON.stringify({
            id: 'p32-slow-pause',
            name: '慢速首节点',
            role: '统筹师',
            adapter: 'cli',
            systemPrompt: '',
            config: {
              cliPreset: 'generic',
              cliCommand: process.execPath,
              cliArgs: ['-e', "require('fs').readFileSync(0,'utf8');require('fs').writeFileSync('paused_ready.txt','1');setTimeout(()=>console.log('READY'),750);"],
              cliInputMode: 'stdin',
              cliModel: '',
            },
          }),
        });
        const pauseFreezeWf = (
          await apiJson(baseUrl, '/api/pipelines', {
            method: 'POST',
            body: JSON.stringify({
              id: 'p32-pause-freeze',
              name: 'P32 空模型与空提示词冻结',
              purpose: 'custom',
              steps: [
                { id: 's1', name: '第一步', agentId: 'p32-slow-pause', stepType: 'work', promptTemplate: 'TAG=FIRST' },
                { id: 's2', name: '第二步', agentId: 'p32-empty-agent', stepType: 'work', promptTemplate: 'SECOND_STEP {{input}}' },
              ],
            }),
          })
        ).data.pipeline;
        const rFrz = await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({ pipelineId: pauseFreezeWf.id, input: 'Freeze empty test', workspaceDir: ws32C }),
        });
        const pauseDeadline = Date.now() + 10000;
        while (!fs.existsSync(path.join(ws32C, 'paused_ready.txt'))) {
          if (Date.now() > pauseDeadline) throw new Error('Timed out waiting for paused_ready.txt');
          await new Promise((r) => setTimeout(r, 30));
        }
        await apiJson(baseUrl, `/api/runs/${rFrz.data.run.id}/pause`, { method: 'POST', body: '{}' });
        await new Promise((r) => setTimeout(r, 850));
        // Mutate live agent to add a systemPrompt & cliModel while paused
        await apiJson(baseUrl, '/api/agents', {
          method: 'POST',
          body: JSON.stringify({
            id: 'p32-empty-agent',
            name: '空白默认成员',
            role: '开发工程师',
            adapter: 'cli',
            systemPrompt: 'DRIFTED_PROMPT_SHOULD_NOT_APPLY',
            config: {
              cliPreset: 'generic',
              cliCommand: process.execPath,
              cliArgs: ['-e', `const fs=require('fs');const s=fs.readFileSync(0,'utf8');fs.appendFileSync('freeze_check.jsonl',JSON.stringify({model:process.env.AI_COMBAZATION_MODEL||'',hasSys:s.includes('[系统指令]')})+'\\n');console.log('FREEZE_STEP_OK');`],
              cliInputMode: 'stdin',
              cliModel: 'drifted-model-999',
            },
          }),
        });
        await apiJson(baseUrl, `/api/runs/${rFrz.data.run.id}/resume`, { method: 'POST', body: '{}' });
        const doneFrz = await waitForRunEnd(baseUrl, rFrz.data.run.id);
        assert.equal(doneFrz.status, 'completed');
        const frzLog = JSON.parse(fs.readFileSync(path.join(ws32C, 'freeze_check.jsonl'), 'utf8').trim());
        assert.deepEqual(frzLog, { model: '', hasSys: false }, 'Paused run must freeze empty prompt and unspecified model');

        // steps-only PUT on readOnly workflow must NOT downgrade readOnly=true
        const roKeep = (
          await apiJson(baseUrl, '/api/pipelines', {
            method: 'POST',
            body: JSON.stringify({
              id: 'p32-ro-keep',
              name: 'P32 只读保持',
              purpose: 'custom',
              readOnly: true,
              steps: [{ id: 'rev', name: '审查', agentId: 'p32-api-audit', stepType: 'work', promptTemplate: 'Review {{input}}' }],
            }),
          })
        ).data.pipeline;
        const putRoOnlySteps = await apiJson(baseUrl, `/api/pipelines/${roKeep.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            expectedRevision: roKeep.revision,
            steps: [{ id: 'rev', name: '审查改名', agentId: 'p32-api-audit', stepType: 'work', promptTemplate: 'Review2 {{input}}' }],
          }),
        });
        assert.equal(putRoOnlySteps.status, 200);
        assert.equal(putRoOnlySteps.data.pipeline.readOnly, true);

        // 32D: MCP caller decoupled from coordinator, summarize consistency & fail-fast, Markdown export binding table + secret redaction
        const mcpRes32 = await fetch(`${baseUrl}/mcp?agent=external-ide-caller`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 3201,
            method: 'tools/call',
            params: {
              name: 'combazation_run_pipeline',
              arguments: {
                pipeline_id: 'p32-roles-wf',
                input: 'MCP caller decoupling test',
                workspace_dir: ws32C,
                max_rounds: 1,
                role_assignments: { architect: 'p32-alpha', coordinator: 'p32-beta', developer: 'p32-gamma', auditor: 'p32-gamma' },
                wait_for_completion: true,
              },
            },
          }),
        });
        assert.equal(mcpRes32.status, 200);
        const mcpJson32 = await mcpRes32.json();
        const mcpRunObj = JSON.parse(mcpJson32.result.content[0].text);
        const mcpRunRec = (await apiJson(baseUrl, `/api/runs/${mcpRunObj.runId}`)).data.run;
        assert.equal(mcpRunRec.callerIdentity, 'external-ide-caller');
        assert.equal(mcpRunRec.nodeExecutions[1].agentId, 'p32-beta', 'Workflow coordinator must follow roleAssignments, NOT external MCP caller');

        // Summarize: bad explicit summarizer -> 400; omitted summarizer -> picks frozen coordinator (p32-beta), NOT arbitrary global agent
        const badSum = await apiJson(baseUrl, `/api/runs/${mcpRunObj.runId}/summarize`, {
          method: 'POST',
          body: JSON.stringify({ summarizerAgentId: 'nonexistent-sum-99', waitForReply: true }),
        });
        assert.equal(badSum.status, 400);
        const okSum = await apiJson(baseUrl, `/api/runs/${mcpRunObj.runId}/summarize`, {
          method: 'POST',
          body: JSON.stringify({ waitForReply: true }),
        });
        assert.equal(okSum.status, 200);
        assert.equal(okSum.data.summarizerAgentId, 'p32-beta');

        // Export Markdown binding table & secret redaction
        const expTxt = await (await fetch(`${baseUrl}/api/runs/${doneApiAud.id}/export`)).text();
        assert.ok(expTxt.includes('## 冻结成员与角色绑定'));
        assert.ok(!expTxt.includes('sk-p32-secret-9999'));
        fs.rmSync(ws32C, { recursive: true, force: true });
      } finally {
        mockApiSrv.close();
      }

      // 32E: v2 -> v3 Safe Migration, Custom Legacy Preservation, Idempotent Second Boot, Backup Rollback
      const migDir = makeTempDir('combazation-p32-mig-');
      const v2Config = {
        version: 2,
        agents: [
          { id: 'gemini-hydrogen', name: 'Gemini 4 Neon', role: '架构师 / 统筹者 (Antigravity)', color: '#38bdf8', avatar: 'G4', adapter: 'mcp', systemPrompt: 'sys', config: {} },
          { id: 'deepseek-fish', name: '大肥鱼 DeepSeek-V4.1-Flash', role: '开发工程师', color: '#f59e0b', avatar: 'DS', adapter: 'cli', systemPrompt: 'sys', config: { cliPreset: 'generic', cliCommand: process.execPath, cliArgs: ['-e', 'console.log("OK")'], cliInputMode: 'stdin' } },
          { id: 'gpt-astra', name: 'GPT 6.3 Astra', role: '代码审计员', color: '#a855f7', avatar: 'CX', adapter: 'api', systemPrompt: 'sys', config: { apiFormat: 'openai', apiBaseUrl: 'http://127.0.0.1:9/v1', model: 'm1' } },
        ],
        pipelines: [
          {
            id: 'dev-audit-loop',
            name: '开发 → 审计自动返工闭环',
            description: 'desc',
            schemaVersion: 2,
            version: 1,
            revision: 1,
            isBuiltin: true,
            purpose: 'code_dev',
            steps: [
              { id: 'implement', name: '开发', agentId: 'deepseek-fish', stepType: 'work', promptTemplate: '{{input}}' },
              { id: 'audit', name: '审计', agentId: 'gpt-astra', stepType: 'audit', loopTargetStepId: 'implement', maxRounds: 3, promptTemplate: '## 本轮开发者的变更说明（来自大肥鱼 DeepSeek-V4.1-Flash）\n{{prev_output}}' },
            ],
          },
          {
            id: 'u-custom-v2',
            name: '用户旧自定义流程',
            description: 'custom',
            schemaVersion: 2,
            version: 2,
            revision: 2,
            isBuiltin: false,
            purpose: 'custom',
            steps: [
              { id: 'step-a', name: 'Step A', agentId: 'deepseek-fish', stepType: 'work', promptTemplate: '{{input}}' },
            ],
          },
        ],
        projects: [],
        settings: { clipboardWatcherEnabled: false, defaultWorkspaceDir: '', defaultTimeoutSec: 600 },
      };
      fs.writeFileSync(path.join(migDir, 'config.json'), JSON.stringify(v2Config, null, 2), 'utf8');

      // First boot -> migrates to v3 with single backup; custom template keeps bindingMode undefined!
      const migHub1 = spawn(process.execPath, [bundlePath, '--port', '0', '--data-dir', migDir, '--no-open'], { cwd: rootDir, windowsHide: true });
      try {
        const mu1 = await waitForUrl(migHub1);
        const s1 = await (await fetch(`${mu1}/api/state`)).json();
        const customPl1 = s1.pipelines.find((p) => p.id === 'u-custom-v2');
        const builtinPl1 = s1.pipelines.find((p) => p.id === 'dev-audit-loop');
        assert.equal(customPl1.steps[0].bindingMode, undefined, 'Custom v2 step must stay legacy (undefined bindingMode)');
        assert.equal(builtinPl1.steps[0].bindingMode, 'role');
        assert.equal(builtinPl1.steps[0].roleSlot, 'developer');
        assert.ok(!builtinPl1.steps[1].promptTemplate.includes('来自大肥鱼 DeepSeek-V4.1-Flash'));
        assert.equal(s1.settings.defaultRoles?.coordinator, 'gemini-hydrogen');
        assert.equal(s1.settings.defaultRoles?.developer, 'deepseek-fish');
        const baks1 = fs.readdirSync(migDir).filter((f) => f.startsWith('config.v2.bak-'));
        assert.equal(baks1.length, 1, 'Migration must create exactly 1 v2 backup');
      } finally {
        migHub1.kill();
        await new Promise((res) => migHub1.once('exit', () => res()));
      }

      const migratedCfg = JSON.parse(fs.readFileSync(path.join(migDir, 'config.json'), 'utf8'));
      assert.equal(migratedCfg.version, 3);

      // Second boot -> strictly idempotent (NO extra backup!)
      const migHub2 = spawn(process.execPath, [bundlePath, '--port', '0', '--data-dir', migDir, '--no-open'], { cwd: rootDir, windowsHide: true });
      try {
        await waitForUrl(migHub2);
        const baks2 = fs.readdirSync(migDir).filter((f) => f.startsWith('config.v2.bak-'));
        assert.equal(baks2.length, 1, 'Second boot must NOT repeat migration or create another backup');
        // Rollback verification: restoring backup restores exact original v2 config structure
        const restoredRaw = fs.readFileSync(path.join(migDir, baks2[0]), 'utf8');
        fs.writeFileSync(path.join(migDir, 'config.json'), restoredRaw, 'utf8');
        const rollbackParsed = JSON.parse(fs.readFileSync(path.join(migDir, 'config.json'), 'utf8'));
        assert.equal(rollbackParsed.version, 2);
        assert.equal(rollbackParsed.pipelines.find((p) => p.id === 'u-custom-v2')?.steps[0]?.agentId, 'deepseek-fish');
      } finally {
        migHub2.kill();
        await new Promise((res) => migHub2.once('exit', () => res()));
        try {
          fs.rmSync(mockDshDir, { recursive: true, force: true });
          fs.rmSync(migDir, { recursive: true, force: true });
        } catch {
          // Ignore cleanup errors
        }
      }

      // 32F: Round-1 P2.1-A Fixes (Backup EIO preserves original v2 config + Builtin Roundtable role precedence + Clone stale rejection + Unspecified reasoningEffort freeze)
      // 32F-1 (P0): Backup write EIO aborts v2->v3 migration, keeps original v2 config intact, and succeeds on retry
      const bakFaultDir = makeTempDir('combazation-p32f-bak-');
      try {
        const reqMod = createRequire(path.join(rootDir, 'package.json'));
        const storeBundle = path.join(bakFaultDir, 'store.cjs');
        reqMod('esbuild').buildSync({
          entryPoints: [path.join(rootDir, 'src', 'store.ts')],
          platform: 'node',
          format: 'cjs',
          bundle: true,
          outfile: storeBundle,
        });
        const { Store } = reqMod(storeBundle);
        const seedDir = path.join(bakFaultDir, 'seed');
        new Store(seedDir);
        const baseV2 = JSON.parse(fs.readFileSync(path.join(seedDir, 'config.json'), 'utf8'));
        baseV2.version = 2;
        baseV2.agents.push({ id: 'p32f-marker', name: 'Marker', role: 'Marker', adapter: 'cli', config: { cliPreset: 'generic' } });
        baseV2.projects = [{ id: 'p32f-proj', name: 'P32F Proj', path: bakFaultDir }];
        const origRaw = JSON.stringify(baseV2, null, 2);
        const targetDir = path.join(bakFaultDir, 'target');
        fs.mkdirSync(targetDir, { recursive: true });
        const targetCfg = path.join(targetDir, 'config.json');
        fs.writeFileSync(targetCfg, origRaw, 'utf8');

        const origWriteSync = fs.writeFileSync;
        let injected = false;
        let threw = false;
        try {
          fs.writeFileSync = function (f, ...args) {
            if (!injected && path.dirname(String(f)) === targetDir && /^config\.v2\.bak-.*\.json$/.test(path.basename(String(f)))) {
              injected = true;
              throw Object.assign(new Error('Simulated backup EIO'), { code: 'EIO' });
            }
            return origWriteSync.call(this, f, ...args);
          };
          new Store(targetDir);
        } catch {
          threw = true;
        } finally {
          fs.writeFileSync = origWriteSync;
        }
        assert.equal(injected, true, 'Fault injection must intercept temp/final backup write');
        assert.equal(threw, true, 'Store constructor must throw on backup failure rather than recreating defaults');
        assert.equal(fs.readFileSync(targetCfg, 'utf8'), origRaw, 'Original v2 config.json must stay byte-for-byte intact on backup EIO');
        assert.equal(fs.readdirSync(targetDir).filter((f) => f.includes('.bak-')).length, 0, 'Zero partial backup files should remain');

        // Retry after I/O recovers -> migrates cleanly to v3 with 1 backup & preserves marker/project
        new Store(targetDir);
        const retriedCfg = JSON.parse(fs.readFileSync(targetCfg, 'utf8'));
        assert.equal(retriedCfg.version, 3);
        assert.ok(retriedCfg.agents.some((a) => a.id === 'p32f-marker'), 'Custom marker agent preserved after retry');
        assert.ok(retriedCfg.projects.some((p) => p.id === 'p32f-proj'), 'Project record preserved after retry');
        assert.equal(fs.readdirSync(targetDir).filter((f) => f.includes('.bak-')).length, 1);
      } finally {
        try { fs.rmSync(bakFaultDir, { recursive: true, force: true }); } catch {}
      }

      // 32F-2 & 32F-3 (P1): Built-in two-ai-dialogue role precedence & clone fail-fast on stale bindings
      const ws32f = makeTempDir('combazation-p32f-ws-');
      const rtLog = path.join(ws32f, 'rt-calls.log');
      const rtRoles = {
        architect: 'p32f-arch',
        auditor: 'p32f-aud',
        coordinator: 'p32f-coord',
        developer: 'p32f-dev',
        tester: 'p32f-test',
      };
      for (const agId of Object.values(rtRoles)) {
        await setMockCliAgent(
          baseUrl,
          agId,
          agId,
          agId,
          `require('fs').readFileSync(0,'utf8');require('fs').appendFileSync(${JSON.stringify(rtLog)},${JSON.stringify(agId + '\n')});console.log('[VERDICT: APPROVE] ${agId}');`
        );
      }
      await apiJson(baseUrl, '/api/settings', { method: 'PUT', body: JSON.stringify({ defaultRoles: rtRoles }) });

      const rtGlobalPrev = await apiJson(baseUrl, '/api/pipelines/resolve-bindings', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: 'two-ai-dialogue' }),
      });
      assert.equal(
        rtGlobalPrev.data.bindings.map((b) => b.agentId).join('/'),
        'p32f-arch/p32f-aud/p32f-coord',
        'two-ai-dialogue global preview must resolve architect / auditor / coordinator'
      );

      // Task changing ONLY participant_b leaves summary bound to coordinator (NOT hijacked to participant_b)
      const rtPartialTask = await apiJson(baseUrl, '/api/pipelines/resolve-bindings', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'two-ai-dialogue',
          roleAssignments: { participant_b: 'p32f-test' },
        }),
      });
      assert.equal(
        rtPartialTask.data.bindings.map((b) => b.agentId).join('/'),
        'p32f-arch/p32f-test/p32f-coord',
        'Changing only participant_b must keep summary on global coordinator'
      );

      const rtProj = (
        await apiJson(baseUrl, '/api/projects', {
          method: 'POST',
          body: JSON.stringify({
            name: 'P32F RT Proj',
            path: ws32f,
            defaultRoles: { ...rtRoles, architect: 'p32f-coord', coordinator: 'p32f-arch' },
          }),
        })
      ).data.project;
      const rtProjPrev = await apiJson(baseUrl, '/api/pipelines/resolve-bindings', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: 'two-ai-dialogue', projectId: rtProj.id }),
      });
      assert.equal(
        rtProjPrev.data.bindings.map((b) => b.agentId).join('/'),
        'p32f-coord/p32f-aud/p32f-arch',
        'two-ai-dialogue project preview must respect swapped architect / coordinator'
      );

      const rtRunDir = path.join(ws32f, 'run-dir');
      fs.mkdirSync(rtRunDir, { recursive: true });
      const rtLaunch = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: 'two-ai-dialogue', input: '32F圆桌执行顺序测试', workspaceDir: rtRunDir }),
      });
      assert.equal(rtLaunch.status, 201);
      const rtDone = await waitForRunEnd(baseUrl, rtLaunch.data.run.id);
      assert.equal(rtDone.status, 'completed');
      assert.equal(
        fs.readFileSync(rtLog, 'utf8').trim().split(/\r?\n/).join('/'),
        'p32f-arch/p32f-aud/p32f-coord',
        'Actual execution order of two-ai-dialogue must match architect / auditor / coordinator'
      );

      // Stale architect/coordinator fails fast (NEVER silently bypassed to developer/auditor)
      await apiJson(baseUrl, '/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ defaultRoles: { ...rtRoles, architect: 'p32f-missing', coordinator: 'p32f-missing' } }),
      });
      const rtStalePrev = await apiJson(baseUrl, '/api/pipelines/resolve-bindings', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: 'two-ai-dialogue' }),
      });
      assert.ok(rtStalePrev.data.bindings[0].error && rtStalePrev.data.bindings[2].error, 'Stale architect & coordinator must report errors instead of falling back');

      // Stale developer fails clone cleanly with HTTP 400 (NEVER silently binds preset seed agents)
      await apiJson(baseUrl, '/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ defaultRoles: { ...rtRoles, developer: 'p32f-missing' } }),
      });
      const badCloneRelay = await apiJson(baseUrl, '/api/pipelines/direct-relay/clone', {
        method: 'POST',
        body: JSON.stringify({ id: 'p32f-bad-relay' }),
      });
      assert.equal(badCloneRelay.status, 400, 'Cloning direct-relay with stale developer must return 400');
      const badCloneLoop = await apiJson(baseUrl, '/api/pipelines/dev-audit-loop/clone', {
        method: 'POST',
        body: JSON.stringify({ id: 'p32f-bad-loop' }),
      });
      assert.equal(badCloneLoop.status, 400, 'Cloning dev-audit-loop with stale developer must return 400');

      // Restoring valid global roles allows clean clone & preserveRoleBindings=true stays pending until preview
      await apiJson(baseUrl, '/api/settings', { method: 'PUT', body: JSON.stringify({ defaultRoles: rtRoles }) });
      const okCloneRelay = await apiJson(baseUrl, '/api/pipelines/direct-relay/clone', {
        method: 'POST',
        body: JSON.stringify({ id: 'p32f-ok-relay' }),
      });
      assert.equal(okCloneRelay.status, 201);
      assert.equal(okCloneRelay.data.pipeline.steps[0].agentId, 'p32f-dev');

      // 32F-4 (P2): Unspecified reasoningEffort stays frozen across continue_stage without drifting to later live default
      const fHits = [];
      const fSrv = http.createServer(async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        const msg = JSON.parse(body);
        fHits.push({
          model: msg.model,
          effort: msg.reasoning_effort ?? null,
          sys: msg.messages.find((m) => m.role === 'system')?.content ?? null,
        });
        res.writeHead(fHits.length === 1 ? 400 : 200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(fHits.length === 1 ? { error: 'simulated first failure' } : { choices: [{ message: { content: '32F_API_OK' } }] }));
      });
      await new Promise((r) => fSrv.listen(0, '127.0.0.1', r));
      try {
        const fPort = fSrv.address().port;
        const fAgentId = 'p32f-freeze-api';
        const setFAgent = (model, systemPrompt, reasoningEffort) =>
          apiJson(baseUrl, '/api/agents', {
            method: 'POST',
            body: JSON.stringify({
              id: fAgentId,
              name: fAgentId,
              role: '架构师',
              adapter: 'api',
              systemPrompt,
              config: { apiFormat: 'openai', apiBaseUrl: `http://127.0.0.1:${fPort}/v1`, apiKey: 'local-32f', model, reasoningEffort },
            }),
          });
        await setFAgent('model-A', '', '');
        await apiJson(baseUrl, '/api/pipelines', {
          method: 'POST',
          body: JSON.stringify({
            id: 'p32f-freeze-wf',
            name: 'P32F Freeze WF',
            purpose: 'custom',
            steps: [{ id: 'solo', name: 'Solo', agentId: fAgentId, bindingMode: 'fixed', stepType: 'work', promptTemplate: '{{input}}' }],
          }),
        });
        const fFirst = await waitForRunEnd(
          baseUrl,
          (await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p32f-freeze-wf', input: 'freeze check' }) })).data.run.id
        );
        assert.equal(fFirst.status, 'failed');
        await setFAgent('model-B', 'NEW_PROMPT_32F', 'high');
        const fCont = await waitForRunEnd(
          baseUrl,
          (await apiJson(baseUrl, `/api/runs/${fFirst.id}/retry`, { method: 'POST', body: JSON.stringify({ mode: 'continue_stage' }) })).data.run.id
        );
        assert.equal(fCont.status, 'completed');
        const fFresh = await waitForRunEnd(
          baseUrl,
          (await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p32f-freeze-wf', input: 'fresh check' }) })).data.run.id
        );
        assert.equal(fFresh.status, 'completed');
        assert.equal(fHits[1].model, 'model-A');
        assert.equal(fHits[1].sys, null);
        assert.equal(fHits[1].effort, null, 'continue_stage must preserve unspecified reasoningEffort rather than drifting to live high');
        assert.equal(fHits[2].model, 'model-B');
        assert.equal(fHits[2].sys, 'NEW_PROMPT_32F');
        assert.equal(fHits[2].effort, 'high');
      } finally {
        fSrv.close();
        try { fs.rmSync(ws32f, { recursive: true, force: true }); } catch {}
      }

      console.log('[test] PASS Scenario 32: P2.1-A Free Roles, 4-Layer Precedence, Compatibility, Permissions, MCP/Summarize Decoupling & v3 Migration');

      // =========================================================================
      // P2.1-B1 Scenario 33: Bidirectional Workflow Graph Compiler & Guards (33A-33E)
      // =========================================================================
      const ws33 = makeTempDir('combazation-p33-b1-');
      try {
        // 33A: All 4 built-in templates round-trip (GET /:id/graph -> compile-graph) + Legacy/Fixed/Role execution parity
        for (const bId of ['dev-audit-loop', 'two-ai-dialogue', 'direct-relay', 'code-review-only']) {
          const gRes = await apiJson(baseUrl, `/api/pipelines/${bId}/graph`);
          assert.equal(gRes.status, 200, `${bId} GET /graph must succeed`);
          assert.equal(gRes.data.source, 'decompiled');
          const cRes = await apiJson(baseUrl, '/api/pipelines/compile-graph', {
            method: 'POST',
            body: JSON.stringify({ graph: gRes.data.graph, validateAgents: false }),
          });
          assert.equal(cRes.status, 200, `${bId} compile-graph must succeed`);
          assert.equal(cRes.data.steps.length, gRes.data.steps.length, `${bId} step count round-trip mismatch`);
          for (let i = 0; i < gRes.data.steps.length; i++) {
            const origS = gRes.data.steps[i];
            const compS = cRes.data.steps[i];
            assert.equal(compS.id, origS.id);
            assert.equal(compS.stepType, origS.stepType);
            assert.equal(compS.bindingMode, origS.bindingMode, `${bId} must preserve bindingMode`);
            assert.equal(compS.roleSlot, origS.roleSlot, `${bId} must preserve roleSlot`);
            assert.equal(compS.loopTargetStepId, origS.loopTargetStepId);
            assert.equal(compS.maxRounds, origS.maxRounds);
            assert.equal(compS.auditFormatRetryLimit, origS.auditFormatRetryLimit);
            assert.equal(compS.approvePattern, origS.approvePattern);
            assert.equal(compS.rejectPattern, origS.rejectPattern);
            assert.equal(Boolean(compS.readOnly), Boolean(origS.readOnly));
          }
        }

        // Real execution parity: Original custom workflow (legacy + fixed + role + overrides + testCommand + strictReadOnly + reject->approve) vs Graph-compiled clone
        const trace33 = [];
        const aud33Srv = http.createServer(async (req, res) => {
          let b = '';
          for await (const ch of req) b += ch;
          const m = JSON.parse(b);
          const sysMsg = m.messages.find((x) => x.role === 'system')?.content || '';
          const audCount = trace33.filter((x) => x.who === 'aud').length + 1;
          trace33.push({ who: 'aud', model: m.model, effort: m.reasoning_effort || '', sys: sysMsg });
          const verdict = audCount % 2 === 1 ? 'CUSTOM_REJECT_TAG\nNeed v2 tweak' : 'CUSTOM_APPROVE_TAG\nAll good';
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { content: verdict } }] }));
        });
        await new Promise((r) => aud33Srv.listen(0, '127.0.0.1', r));
        try {
          const aud33Port = aud33Srv.address().port;
          const cliTrace33 = path.join(ws33, 'cli-trace.jsonl');
          const devWsA = path.join(ws33, 'ws-a');
          const devWsB = path.join(ws33, 'ws-b');
          fs.mkdirSync(devWsA, { recursive: true });
          fs.mkdirSync(devWsB, { recursive: true });
          const mkCliCode = (who) => `
const fs=require('fs'); let d=''; process.stdin.on('data',c=>d+=c);
process.stdin.on('end',()=>{
  fs.appendFileSync(${JSON.stringify(cliTrace33)}, JSON.stringify({who:${JSON.stringify(who)}, model:process.env.AI_COMBAZATION_MODEL||'', effort:process.env.AI_COMBAZATION_REASONING_EFFORT||''})+'\\n');
  fs.writeFileSync('out33.txt', 'v-'+Date.now(), 'utf8');
  console.log(${JSON.stringify(who)}+'_DONE');
});`;
          await setMockCliAgent(baseUrl, 'p33-legacy-dev', 'P33 Legacy Dev', '开发工程师', mkCliCode('legacy-dev'));
          await setMockCliAgent(baseUrl, 'p33-fixed-prep', 'P33 Fixed Prep', '统筹师', mkCliCode('fixed-prep'));
          await setMockCliAgent(baseUrl, 'p33-role-note', 'P33 Role Note', '通知者', mkCliCode('role-note'));
          await apiJson(baseUrl, '/api/agents', {
            method: 'POST',
            body: JSON.stringify({
              id: 'p33-ro-aud',
              name: 'P33 RO Aud',
              role: '审计官',
              adapter: 'api',
              systemPrompt: 'ORIG_AUD_SYS',
              config: { apiFormat: 'openai', apiBaseUrl: `http://127.0.0.1:${aud33Port}/v1`, apiKey: 'sk-33', model: 'aud-base' },
            }),
          });
          await apiJson(baseUrl, '/api/settings', {
            method: 'PUT',
            body: JSON.stringify({ defaultRoles: { coordinator: 'p33-role-note', developer: 'p33-legacy-dev', auditor: 'p33-ro-aud', architect: 'p33-fixed-prep', tester: 'p33-ro-aud' } }),
          });

          const origSteps33 = [
            { id: 'prep', name: 'Fixed Prep', agentId: 'p33-fixed-prep', bindingMode: 'fixed', stepType: 'work', promptTemplate: 'PREP {{input}}', modelOverride: 'm-prep', reasoningEffortOverride: 'low', timeoutSec: 120, onFailure: 'continue' },
            { id: 'dev', name: 'Legacy Dev', agentId: 'p33-legacy-dev', stepType: 'work', promptTemplate: 'DEV {{prev_output}}', systemPromptOverride: 'SYS_DEV', timeoutSec: 150 },
            { id: 'qa', name: 'Strict Audit', agentId: 'p33-ro-aud', bindingMode: 'fixed', stepType: 'audit', strictReadOnly: true, promptTemplate: 'AUD {{prev_output}} {{test_results}}', approvePattern: '^CUSTOM_APPROVE_TAG', rejectPattern: '^CUSTOM_REJECT_TAG', loopTargetStepId: 'dev', maxRounds: 2, auditFormatRetryLimit: 1, modelOverride: 'm-aud-ovr', reasoningEffortOverride: 'high', systemPromptOverride: 'OVR_AUD_SYS', testCommand: `${JSON.stringify(process.execPath)} -e "process.exit(0)"` },
            { id: 'done_note', name: 'Role Notify', agentId: '', bindingMode: 'role', roleSlot: 'coordinator', stepType: 'notify', promptTemplate: 'NOTE {{prev_output}}' },
          ];
          const createOrig33 = await apiJson(baseUrl, '/api/pipelines', {
            method: 'POST',
            body: JSON.stringify({ id: 'p33-orig-wf', name: 'P33 Orig WF', purpose: 'code_dev', defaultMaxRounds: 2, defaultAutoFinalFix: false, steps: origSteps33 }),
          });
          assert.equal(createOrig33.status, 201);

          const dec33 = await apiJson(baseUrl, '/api/pipelines/decompile-graph', {
            method: 'POST',
            body: JSON.stringify({ pipelineId: 'p33-orig-wf' }),
          });
          assert.equal(dec33.status, 200);
          assert.equal(dec33.data.graph.nodes.find((n) => n.id === 'dev')?.bindingMode, undefined, 'Legacy bindingMode must survive decompile');
          assert.equal(dec33.data.graph.edges.find((e) => e.sourcePort === 'reject')?.maxRounds, 2);

          // Save compiled copy ONLY from graph (no steps array in POST body!)
          const createGraph33 = await apiJson(baseUrl, '/api/pipelines', {
            method: 'POST',
            body: JSON.stringify({
              id: 'p33-graph-wf',
              name: 'P33 Graph WF',
              purpose: 'code_dev',
              defaultAutoFinalFix: false,
              graph: dec33.data.graph,
            }),
          });
          assert.equal(createGraph33.status, 201);
          assert.ok(createGraph33.data.pipeline.graph, 'Compiled graph must be persisted');
          assert.equal(createGraph33.data.pipeline.steps[1].bindingMode, undefined);
          assert.equal(createGraph33.data.pipeline.steps[2].strictReadOnly, true);
          assert.equal(createGraph33.data.pipeline.steps[2].approvePattern, '^CUSTOM_APPROVE_TAG');
          assert.equal(createGraph33.data.pipeline.steps[3].bindingMode, 'role');

          // Run BOTH original & graph-compiled workflows and compare real traces
          const rOrig = await waitForRunEnd(baseUrl, (await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p33-orig-wf', input: 'RUN_33A', workspaceDir: devWsA }) })).data.run.id);
          const cliSliceA = fs.readFileSync(cliTrace33, 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l));
          fs.writeFileSync(cliTrace33, '', 'utf8');
          const traceBeforeB = trace33.length;
          const rGraph = await waitForRunEnd(baseUrl, (await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p33-graph-wf', input: 'RUN_33A', workspaceDir: devWsB }) })).data.run.id);
          const cliSliceB = fs.readFileSync(cliTrace33, 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l));

          assert.equal(rOrig.status, 'completed');
          assert.equal(rGraph.status, 'completed');
          assert.deepEqual(cliSliceB, cliSliceA, 'Graph-compiled CLI calls & model/effort overrides must match original');
          assert.deepEqual(trace33.slice(traceBeforeB), trace33.slice(0, traceBeforeB), 'Graph-compiled audit calls & overrides must match original');
        } finally {
          aud33Srv.close();
        }

        // 33B: Negative topology/port/budget/reserved/human_gate validation + runtime disk guard
        const baseValidGraph = (await apiJson(baseUrl, '/api/pipelines/p33-graph-wf/graph')).data.graph;
        const badCases = [
          ['dup-node', { ...baseValidGraph, nodes: [...baseValidGraph.nodes, { ...baseValidGraph.nodes[1] }] }],
          ['dup-edge', { ...baseValidGraph, edges: [...baseValidGraph.edges, { ...baseValidGraph.edges[0] }] }],
          ['reserved-id', (() => { const g = structuredClone(baseValidGraph); g.nodes[1].id = 'hub'; g.edges.forEach((e) => { if (e.source === 'prep') e.source = 'hub'; if (e.target === 'prep') e.target = 'hub'; }); return g; })()],
          ['work-reject-port', (() => { const g = structuredClone(baseValidGraph); g.edges.push({ id: 'e-bad', source: 'prep', sourcePort: 'reject', target: 'prep', targetPort: 'in', maxRounds: 2 }); return g; })()],
          ['audit-out-port', (() => { const g = structuredClone(baseValidGraph); g.edges.find((e) => e.source === 'qa' && e.sourcePort === 'approve').sourcePort = 'out'; return g; })()],
          ['dangling-edge', { ...baseValidGraph, edges: [...baseValidGraph.edges, { id: 'e-dangle', source: 'prep', sourcePort: 'out', target: 'no_node', targetPort: 'in' }] }],
          ['unreachable-node', { ...baseValidGraph, nodes: [...baseValidGraph.nodes, { id: 'orphan', kind: 'work', name: 'Orphan', position: { x: 0, y: 0 }, agentId: 'p33-fixed-prep', promptTemplate: 'x' }] }],
          ['illegal-branch', { ...baseValidGraph, edges: [...baseValidGraph.edges, { id: 'e-fork', source: 'prep', sourcePort: 'out', target: 'done_note', targetPort: 'in' }] }],
          ['forward-cycle', (() => { const g = structuredClone(baseValidGraph); g.edges.find((e) => e.source === 'qa' && e.sourcePort === 'approve').target = 'prep'; return g; })()],
          ['downstream-reject', (() => { const g = structuredClone(baseValidGraph); g.edges.find((e) => e.sourcePort === 'reject').target = 'done_note'; return g; })()],
          ['budget-zero', (() => { const g = structuredClone(baseValidGraph); g.edges.find((e) => e.sourcePort === 'reject').maxRounds = 0; g.nodes.find((n) => n.id === 'qa').maxRounds = 0; return g; })()],
          ['budget-over10', (() => { const g = structuredClone(baseValidGraph); g.edges.find((e) => e.sourcePort === 'reject').maxRounds = 11; g.nodes.find((n) => n.id === 'qa').maxRounds = 11; return g; })()],
          ['unknown-node-kind', (() => { const g = structuredClone(baseValidGraph); g.nodes[1].kind = 'unknown_kind'; return g; })()],
          ['human-gate-strict-readonly', (() => { const g = structuredClone(baseValidGraph); g.nodes.splice(2, 0, { id: 'hg_bad', kind: 'human_gate', name: 'HG', position: { x: 300, y: 0 }, strictReadOnly: true }); return g; })()],
          ['human-gate-budget-conflict', (() => { const g = structuredClone(baseValidGraph); g.nodes.push({ id: 'hg_c', kind: 'human_gate', name: 'HG', position: { x: 500, y: 0 }, maxRounds: 4 }); g.edges.find((e) => e.source === 'qa' && e.sourcePort === 'approve').target = 'hg_c'; g.edges.push({ id: 'hg_fwd', source: 'hg_c', sourcePort: 'approve', target: 'done_note', targetPort: 'in' }); g.edges.push({ id: 'hg_rej', source: 'hg_c', sourcePort: 'reject', target: 'prep', targetPort: 'in', maxRounds: 4 }); return g; })()],
        ];
        for (const [label, g] of badCases) {
          const cBad = await apiJson(baseUrl, '/api/pipelines/compile-graph', {
            method: 'POST',
            body: JSON.stringify({ graph: g, validateAgents: false }),
          });
          assert.equal(cBad.status, 400, `compile-graph must reject negative case: ${label}`);
        }
        // Non-lossless decompile guard (non-audit/non-human_gate step with loopTargetStepId)
        const nonLossless = await apiJson(baseUrl, '/api/pipelines/decompile-graph', {
          method: 'POST',
          body: JSON.stringify({
            steps: [{ id: 's1', name: 'S1', agentId: 'p33-fixed-prep', stepType: 'work', promptTemplate: '{{input}}', loopTargetStepId: 's1', maxRounds: 2 }],
          }),
        });
        assert.equal(nonLossless.status, 400, 'decompile-graph must refuse non-audit step with loopTargetStepId');

        // Validate rejects unknown stepType and conflicting human_gate + audit budgets (while accepting valid agentless human_gate!)
        const unkVal = await apiJson(baseUrl, '/api/pipelines/validate', {
          method: 'POST',
          body: JSON.stringify({ id: 'unk-val', name: 'unk', steps: [{ id: 'u1', name: 'U', agentId: 'p33-fixed-prep', stepType: 'unknown_kind', promptTemplate: 'Confirm' }] }),
        });
        assert.equal(unkVal.data.valid, false);
        const hgConflictVal = await apiJson(baseUrl, '/api/pipelines/validate', {
          method: 'POST',
          body: JSON.stringify({
            id: 'hg-conflict-val',
            name: 'hg-conflict',
            steps: [
              { id: 'w1', name: 'W', agentId: 'p33-fixed-prep', stepType: 'work', promptTemplate: '{{input}}' },
              { id: 'a1', name: 'A', agentId: 'p33-fixed-prep', stepType: 'audit', promptTemplate: '{{prev_output}}', loopTargetStepId: 'w1', maxRounds: 2 },
              { id: 'hg', name: 'Gate', stepType: 'human_gate', promptTemplate: '', loopTargetStepId: 'w1', maxRounds: 4 },
            ],
          }),
        });
        assert.equal(hgConflictVal.data.valid, false, 'Conflicting audit + human_gate budgets must fail validation');
        const hgValidVal = await apiJson(baseUrl, '/api/pipelines/validate', {
          method: 'POST',
          body: JSON.stringify({
            id: 'hg-ok-val',
            name: 'hg-ok',
            steps: [
              { id: 'w1', name: 'W', agentId: 'p33-fixed-prep', stepType: 'work', promptTemplate: '{{input}}' },
              { id: 'hg', name: 'Gate', stepType: 'human_gate', promptTemplate: '' },
            ],
          }),
        });
        assert.equal(hgValidVal.data.valid, true, 'Agentless human_gate must pass validation in P2.1-B2');

        // 33C: Simultaneous graph + conflicting steps -> 400; matching graph + steps -> 200/201; legacy steps-only preserved
        const curGraphWf33 = (await apiJson(baseUrl, '/api/pipelines/p33-graph-wf')).data.pipeline;
        const conflictSteps = structuredClone(curGraphWf33.steps);
        conflictSteps[0].agentId = 'p33-legacy-dev';
        const postConflict = await apiJson(baseUrl, '/api/pipelines', {
          method: 'POST',
          body: JSON.stringify({ id: 'p33-conflict', name: 'Conflict', graph: baseValidGraph, steps: conflictSteps }),
        });
        assert.equal(postConflict.status, 400, 'Conflicting graph + steps on POST must return 400');
        assert.equal((await apiJson(baseUrl, '/api/pipelines/p33-conflict')).status, 404);

        const putConflict = await apiJson(baseUrl, '/api/pipelines/p33-graph-wf', {
          method: 'PUT',
          body: JSON.stringify({ expectedRevision: curGraphWf33.revision, graph: baseValidGraph, steps: conflictSteps }),
        });
        assert.equal(putConflict.status, 400, 'Conflicting graph + steps on PUT must return 400 without mutating stored workflow');
        assert.equal((await apiJson(baseUrl, '/api/pipelines/p33-graph-wf')).data.pipeline.revision, 1);

        const matchBoth = await apiJson(baseUrl, '/api/pipelines', {
          method: 'POST',
          body: JSON.stringify({ id: 'p33-match-both', name: 'Match Both', purpose: 'code_dev', defaultMaxRounds: 2, defaultAutoFinalFix: false, graph: baseValidGraph, steps: curGraphWf33.steps }),
        });
        assert.equal(matchBoth.status, 201, 'Matching graph + steps on POST must succeed');

        // 33D: expectedRevision required for graph PUT, 409 concurrency conflict, and layout-only versioning
        const missingRevPut = await apiJson(baseUrl, '/api/pipelines/p33-graph-wf', {
          method: 'PUT',
          body: JSON.stringify({ graph: baseValidGraph }),
        });
        assert.equal(missingRevPut.status, 400, 'Graph PUT without expectedRevision must return 400');

        const layoutG1 = structuredClone(baseValidGraph);
        layoutG1.nodes[1].position = { x: 350, y: 240 };
        const layoutG2 = structuredClone(baseValidGraph);
        layoutG2.nodes[1].position = { x: 420, y: 290 };
        const [concA, concB] = await Promise.all([
          apiJson(baseUrl, '/api/pipelines/p33-graph-wf', {
            method: 'PUT',
            body: JSON.stringify({ expectedRevision: 1, graph: layoutG1 }),
          }),
          apiJson(baseUrl, '/api/pipelines/p33-graph-wf', {
            method: 'PUT',
            body: JSON.stringify({ expectedRevision: 1, graph: layoutG2 }),
          }),
        ]);
        const concStatuses = [concA.status, concB.status].sort();
        assert.deepEqual(concStatuses, [200, 409], 'Concurrent PUTs on identical expectedRevision must have 1 winner (200) and 1 loser (409)');
        const winnerRes = concA.status === 200 ? concA : concB;
        assert.equal(winnerRes.data.layoutOnly, true);
        assert.equal(winnerRes.data.pipeline.revision, 2, 'Layout-only PUT increments revision');
        assert.equal(winnerRes.data.pipeline.version, 1, 'Layout-only PUT preserves execution version');

        // Semantic graph PUT increments BOTH version & revision
        const semGraph = structuredClone(winnerRes.data.pipeline.graph);
        semGraph.nodes.find((n) => n.id === 'prep').promptTemplate = 'PREP_V2 {{input}}';
        const semPut = await apiJson(baseUrl, '/api/pipelines/p33-graph-wf', {
          method: 'PUT',
          body: JSON.stringify({ expectedRevision: 2, graph: semGraph }),
        });
        assert.equal(semPut.status, 200);
        assert.equal(semPut.data.layoutOnly, false);
        assert.equal(semPut.data.pipeline.revision, 3);
        assert.equal(semPut.data.pipeline.version, 2);

        // 33E: Total round budget (1 = no rework, 2 = 1 rework + continue_stage does NOT add rework round)
        let b33Calls = [];
        const devFailOncePath = path.join(ws33, 'fail-r2.flag');
        const audRejPath = path.join(ws33, 'aud-rej-cnt.txt');
        await setMockCliAgent(
          baseUrl,
          'p33-b-dev',
          'P33 Budget Dev',
          '开发工程师',
          `const fs=require('fs'); let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>{
            if (d.includes('Always reject') && fs.existsSync(${JSON.stringify(devFailOncePath)})) { fs.unlinkSync(${JSON.stringify(devFailOncePath)}); process.exit(2); }
            fs.appendFileSync(${JSON.stringify(audRejPath)}, 'DEV\\n');
            fs.writeFileSync('b33.txt', String(Date.now()));
            console.log('B33_DEV_OK');
          });`
        );
        await setMockCliAgent(
          baseUrl,
          'p33-b-aud',
          'P33 Budget Aud',
          '审计官',
          `const fs=require('fs'); let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>{
            fs.appendFileSync(${JSON.stringify(audRejPath)}, 'AUD\\n');
            console.log('[VERDICT: REJECT]\\nAlways reject');
          });`
        );
        const mkBudgetGraph = (budget) => ({
          schemaVersion: 1,
          nodes: [
            { id: '__start__', kind: 'start', name: 'Start', position: { x: 0, y: 0 } },
            { id: 'work1', kind: 'work', name: 'Work1', position: { x: 200, y: 0 }, agentId: 'p33-b-dev', bindingMode: 'fixed', promptTemplate: '{{input}} {{last_audit}}' },
            { id: 'aud1', kind: 'audit', name: 'Aud1', position: { x: 400, y: 0 }, agentId: 'p33-b-aud', bindingMode: 'fixed', promptTemplate: '{{prev_output}}' },
            { id: '__end__', kind: 'end', name: 'End', position: { x: 600, y: 0 } },
          ],
          edges: [
            { id: 'e1', source: '__start__', sourcePort: 'out', target: 'work1', targetPort: 'in' },
            { id: 'e2', source: 'work1', sourcePort: 'out', target: 'aud1', targetPort: 'in' },
            { id: 'e3', source: 'aud1', sourcePort: 'approve', target: '__end__', targetPort: 'in' },
            { id: 'e4', source: 'aud1', sourcePort: 'reject', target: 'work1', targetPort: 'in', maxRounds: budget },
          ],
        });
        await apiJson(baseUrl, '/api/pipelines', {
          method: 'POST',
          body: JSON.stringify({ id: 'p33-budget-1', name: 'B1', purpose: 'code_dev', defaultAutoFinalFix: false, graph: mkBudgetGraph(1) }),
        });
        await apiJson(baseUrl, '/api/pipelines', {
          method: 'POST',
          body: JSON.stringify({ id: 'p33-budget-2', name: 'B2', purpose: 'code_dev', defaultAutoFinalFix: false, graph: mkBudgetGraph(2) }),
        });
        const wsB1 = path.join(ws33, 'b1');
        const wsB2 = path.join(ws33, 'b2');
        fs.mkdirSync(wsB1, { recursive: true });
        fs.mkdirSync(wsB2, { recursive: true });

        const rB1 = await waitForRunEnd(baseUrl, (await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p33-budget-1', input: 'budget 1', workspaceDir: wsB1 }) })).data.run.id);
        assert.equal(rB1.status, 'review_failed');
        b33Calls = fs.readFileSync(audRejPath, 'utf8').trim().split(/\r?\n/);
        assert.deepEqual(b33Calls, ['DEV', 'AUD'], 'maxRounds=1 must run round 1 only with 0 rework');

        fs.writeFileSync(audRejPath, '', 'utf8');
        // Fail deterministically inside round 2 work1 (after round 1 reject), then continue_stage -> still stops at round 2 audit (2 AUD calls total!)
        fs.writeFileSync(devFailOncePath, '1', 'utf8');
        const rB2Init = await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p33-budget-2', input: 'budget 2', workspaceDir: wsB2 }) });
        const rB2FirstEnd = await waitForRunEnd(baseUrl, rB2Init.data.run.id);
        assert.equal(rB2FirstEnd.status, 'failed', 'Round 2 DEV failure must trigger failed state deterministically');
        const rB2Cont = await waitForRunEnd(baseUrl, (await apiJson(baseUrl, `/api/runs/${rB2FirstEnd.id}/retry`, { method: 'POST', body: JSON.stringify({ mode: 'continue_stage' }) })).data.run.id);
        assert.equal(rB2Cont.status, 'review_failed');
        const b2Calls = fs.readFileSync(audRejPath, 'utf8').trim().split(/\r?\n/);
        assert.equal(b2Calls.filter((x) => x === 'AUD').length, 2, 'maxRounds=2 must allow exactly 2 audit evaluations even across continue_stage exception retry');

        console.log('[test] PASS Scenario 33: P2.1-B1 Bidirectional Workflow Graph Compiler, Concurrency & Round Budgets');
      } finally {
        try { fs.rmSync(ws33, { recursive: true, force: true }); } catch {}
      }

      // =========================================================================
      // P2.1-B1 Hardening Scenario 34 (34A-34E): Alternating Saves, Budget Sync,
      // Mixed Concurrency, Frozen Snapshot Across Restart & Raw/Dual Validation
      // =========================================================================
      const ws34 = makeTempDir('combazation-p34-b1-');
      try {
        await setMockCliAgent(
          baseUrl,
          'p34-dev',
          'P34 Dev',
          '开发工程师',
          `const fs=require('fs');let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{fs.writeFileSync('p34.txt',String(Date.now()));console.log('P34_DEV');});`
        );
        await setMockCliAgent(
          baseUrl,
          'p34-aud',
          'P34 Aud',
          '审计官',
          `const fs=require('fs');let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{console.log('[VERDICT: APPROVE] P34_AUD');});`
        );

        // 34A: Alternating graph <-> legacy steps saves + budget-only sync (1/2/3/10, bad 0/11/1.5, contradiction)
        const g34Init = {
          schemaVersion: 1,
          viewport: { x: 23, y: 15, zoom: 1.7 },
          nodes: [
            { id: 'entry_x', kind: 'start', name: '自定义入口', position: { x: 10, y: 20 } },
            { id: 'dev', kind: 'work', name: 'Dev34', position: { x: 220, y: 40 }, agentId: 'p34-dev', bindingMode: 'fixed', promptTemplate: 'T_INIT {{input}}' },
            { id: 'qa', kind: 'audit', name: 'QA34', position: { x: 460, y: 60 }, agentId: 'p34-aud', bindingMode: 'fixed', promptTemplate: 'CHECK {{prev_output}}', maxRounds: 2 },
            { id: 'finish_y', kind: 'end', name: '自定义终点', position: { x: 700, y: 80 } },
          ],
          edges: [
            { id: 'entry-wire', source: 'entry_x', sourcePort: 'out', target: 'dev', targetPort: 'in', label: 'QA_ENTRY' },
            { id: 'mid-wire', source: 'dev', sourcePort: 'out', target: 'qa', targetPort: 'in', label: 'MID_LBL' },
            { id: 'ok-wire', source: 'qa', sourcePort: 'approve', target: 'finish_y', targetPort: 'in', label: 'OK_LBL' },
            { id: 'rej-wire', source: 'qa', sourcePort: 'reject', target: 'dev', targetPort: 'in', maxRounds: 2, label: 'CUSTOM_REJ_34' },
          ],
        };
        const p34Create = await apiJson(baseUrl, '/api/pipelines', {
          method: 'POST',
          body: JSON.stringify({ id: 'p34-mix', name: 'P34 Mix', purpose: 'code_dev', defaultAutoFinalFix: false, defaultMaxRounds: 2, graph: g34Init }),
        });
        assert.equal(p34Create.status, 201);
        const p34v1 = p34Create.data.pipeline;

        // Legacy no-op PUT -> preserves entire graph verbatim; version unchanged, revision +1
        const p34Noop = await apiJson(baseUrl, '/api/pipelines/p34-mix', {
          method: 'PUT',
          body: JSON.stringify({ expectedRevision: p34v1.revision, steps: p34v1.steps }),
        });
        assert.equal(p34Noop.status, 200);
        assert.equal(p34Noop.data.layoutOnly, true);
        assert.equal(p34Noop.data.pipeline.version, p34v1.version);
        assert.equal(p34Noop.data.pipeline.revision, p34v1.revision + 1);
        assert.deepEqual(p34Noop.data.pipeline.graph, p34v1.graph, 'Legacy no-op save must preserve entire graph verbatim');

        // Legacy prompt edit -> preserves custom start/end IDs, coords, viewport, edge IDs & labels; version +1
        const p34PromptSteps = structuredClone(p34Noop.data.pipeline.steps);
        p34PromptSteps[0].promptTemplate = 'T_PROMPT_V2 {{input}}';
        const p34Prompt = await apiJson(baseUrl, '/api/pipelines/p34-mix', {
          method: 'PUT',
          body: JSON.stringify({ expectedRevision: p34Noop.data.pipeline.revision, steps: p34PromptSteps }),
        });
        assert.equal(p34Prompt.status, 200);
        assert.equal(p34Prompt.data.layoutOnly, false);
        assert.equal(p34Prompt.data.pipeline.version, p34v1.version + 1);
        assert.equal(p34Prompt.data.pipeline.graph.nodes.find((n) => n.kind === 'start').id, 'entry_x');
        assert.equal(p34Prompt.data.pipeline.graph.nodes.find((n) => n.kind === 'end').id, 'finish_y');
        assert.deepEqual(p34Prompt.data.pipeline.graph.viewport, { x: 23, y: 15, zoom: 1.7 });
        assert.equal(p34Prompt.data.pipeline.graph.edges.find((e) => e.id === 'entry-wire')?.label, 'QA_ENTRY');
        assert.equal(p34Prompt.data.pipeline.graph.edges.find((e) => e.id === 'rej-wire')?.label, 'CUSTOM_REJ_34');

        // Insert node & delete node via legacy steps PUT
        const p34InsSteps = [
          p34Prompt.data.pipeline.steps[0],
          p34Prompt.data.pipeline.steps[1],
          { id: 'note34', name: 'Note34', agentId: 'p34-dev', bindingMode: 'fixed', stepType: 'notify', promptTemplate: 'N {{prev_output}}' },
        ];
        const p34Ins = await apiJson(baseUrl, '/api/pipelines/p34-mix', {
          method: 'PUT',
          body: JSON.stringify({ expectedRevision: p34Prompt.data.pipeline.revision, steps: p34InsSteps }),
        });
        assert.equal(p34Ins.status, 200);
        assert.equal(new Set(p34Ins.data.pipeline.graph.edges.map((e) => e.id)).size, p34Ins.data.pipeline.graph.edges.length);
        assert.equal(p34Ins.data.pipeline.graph.edges.find((e) => e.id === 'entry-wire')?.label, 'QA_ENTRY');
        const p34Del = await apiJson(baseUrl, '/api/pipelines/p34-mix', {
          method: 'PUT',
          body: JSON.stringify({ expectedRevision: p34Ins.data.pipeline.revision, steps: p34Prompt.data.pipeline.steps }),
        });
        assert.equal(p34Del.status, 200);
        assert.ok(!p34Del.data.pipeline.graph.nodes.some((n) => n.id === 'note34'));
        assert.ok(!p34Del.data.pipeline.graph.edges.some((e) => e.source === 'note34' || e.target === 'note34'));

        // Budget-only PUT across valid values 1, 2, 3, 10 and invalid 0, 11, 1.5
        let revCursor = p34Del.data.pipeline.revision;
        for (const okB of [1, 2, 3, 10]) {
          const bRes = await apiJson(baseUrl, '/api/pipelines/p34-mix', {
            method: 'PUT',
            body: JSON.stringify({ expectedRevision: revCursor, defaultMaxRounds: okB }),
          });
          assert.equal(bRes.status, 200, `Budget-only PUT ${okB} must succeed`);
          assert.equal(bRes.data.pipeline.defaultMaxRounds, okB);
          assert.equal(bRes.data.pipeline.steps[1].maxRounds, okB);
          assert.equal(bRes.data.pipeline.graph.edges.find((e) => e.sourcePort === 'reject').maxRounds, okB);
          assert.equal(bRes.data.pipeline.graph.edges.find((e) => e.id === 'rej-wire').label, 'CUSTOM_REJ_34');
          assert.equal(bRes.data.pipeline.graph.nodes.find((n) => n.id === 'qa').maxRounds, okB);
          revCursor = bRes.data.pipeline.revision;
        }
        for (const badB of [0, 11, 1.5]) {
          const badRes = await apiJson(baseUrl, '/api/pipelines/p34-mix', {
            method: 'PUT',
            body: JSON.stringify({ expectedRevision: revCursor, defaultMaxRounds: badB }),
          });
          assert.equal(badRes.status, 400, `Budget-only PUT ${badB} must fail 400`);
        }
        // Explicit contradiction rejected without changing data or revision
        const contraSteps = structuredClone(p34Prompt.data.pipeline.steps);
        contraSteps[1].maxRounds = 2;
        const contraRes = await apiJson(baseUrl, '/api/pipelines/p34-mix', {
          method: 'PUT',
          body: JSON.stringify({ expectedRevision: revCursor, defaultMaxRounds: 3, steps: contraSteps }),
        });
        assert.equal(contraRes.status, 400, 'Explicit budget contradiction must fail 400');
        assert.equal((await apiJson(baseUrl, '/api/pipelines/p34-mix')).data.pipeline.revision, revCursor);

        // 34B: Mock auditor rejects twice, approves on 3rd call (budget 2 stops at review_failed; budget 3 completes on 3rd)
        const b34Log = path.join(ws34, 'b34-aud.log');
        await setMockCliAgent(
          baseUrl,
          'p34-aud-3rd',
          'P34 Aud 3rd',
          '审计官',
          `const fs=require('fs'); let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>{
            const p=${JSON.stringify(b34Log)};
            const n=(fs.existsSync(p)?fs.readFileSync(p,'utf8').trim().split(/\\r?\\n/).filter(Boolean).length:0)+1;
            fs.appendFileSync(p, n+'\\n');
            if(n<3) console.log('[VERDICT: REJECT]\\nFix round '+n);
            else console.log('[VERDICT: APPROVE]\\nApproved on 3rd');
          });`
        );
        const mk34B = (budget) => ({
          schemaVersion: 1,
          nodes: [
            { id: 'in34', kind: 'start', name: 'In', position: { x: 0, y: 0 } },
            { id: 'd34', kind: 'work', name: 'D', position: { x: 200, y: 0 }, agentId: 'p34-dev', bindingMode: 'fixed', promptTemplate: '{{input}} {{last_audit}}' },
            { id: 'q34', kind: 'audit', name: 'Q', position: { x: 400, y: 0 }, agentId: 'p34-aud-3rd', bindingMode: 'fixed', promptTemplate: '{{prev_output}}' },
            { id: 'out34', kind: 'end', name: 'Out', position: { x: 600, y: 0 } },
          ],
          edges: [
            { id: 'be1', source: 'in34', sourcePort: 'out', target: 'd34', targetPort: 'in' },
            { id: 'be2', source: 'd34', sourcePort: 'out', target: 'q34', targetPort: 'in' },
            { id: 'be3', source: 'q34', sourcePort: 'approve', target: 'out34', targetPort: 'in' },
            { id: 'be4', source: 'q34', sourcePort: 'reject', target: 'd34', targetPort: 'in', maxRounds: budget },
          ],
        });
        await apiJson(baseUrl, '/api/pipelines', { method: 'POST', body: JSON.stringify({ id: 'p34-b2', name: 'B2', purpose: 'code_dev', defaultAutoFinalFix: false, graph: mk34B(2) }) });
        await apiJson(baseUrl, '/api/pipelines', { method: 'POST', body: JSON.stringify({ id: 'p34-b3', name: 'B3', purpose: 'code_dev', defaultAutoFinalFix: false, graph: mk34B(3) }) });
        const wb2 = path.join(ws34, 'b2'); const wb3 = path.join(ws34, 'b3'); fs.mkdirSync(wb2, { recursive: true }); fs.mkdirSync(wb3, { recursive: true });

        const r34b2 = await waitForRunEnd(baseUrl, (await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p34-b2', input: 'b2', workspaceDir: wb2 }) })).data.run.id);
        assert.equal(r34b2.status, 'review_failed');
        assert.equal(fs.readFileSync(b34Log, 'utf8').trim().split(/\r?\n/).length, 2, 'Budget 2 must stop after 2 audit calls');

        fs.writeFileSync(b34Log, '', 'utf8');
        const r34b3 = await waitForRunEnd(baseUrl, (await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p34-b3', input: 'b3', workspaceDir: wb3 }) })).data.run.id);
        assert.equal(r34b3.status, 'completed');
        assert.equal(fs.readFileSync(b34Log, 'utf8').trim().split(/\r?\n/).length, 3, 'Budget 3 must approve on 3rd audit call');

        // 34C: Mixed-client concurrency (graph PUT vs legacy steps PUT sharing same expectedRevision)
        const cur34 = (await apiJson(baseUrl, '/api/pipelines/p34-mix')).data.pipeline;
        const gWin = structuredClone(cur34.graph);
        gWin.nodes.find((n) => n.id === 'dev').position = { x: 255, y: 75 };
        const sWin = structuredClone(cur34.steps);
        sWin[0].promptTemplate = 'RACE_STEPS_WIN {{input}}';
        const [mixG, mixS] = await Promise.all([
          apiJson(baseUrl, '/api/pipelines/p34-mix', { method: 'PUT', body: JSON.stringify({ expectedRevision: cur34.revision, graph: gWin }) }),
          apiJson(baseUrl, '/api/pipelines/p34-mix', { method: 'PUT', body: JSON.stringify({ expectedRevision: cur34.revision, steps: sWin }) }),
        ]);
        assert.deepEqual([mixG.status, mixS.status].sort(), [200, 409], 'Mixed graph + legacy steps race must yield 1x 200 and 1x 409');
        const afterRace = (await apiJson(baseUrl, '/api/pipelines/p34-mix')).data.pipeline;
        const mixWinner = mixG.status === 200 ? mixG.data.pipeline : mixS.data.pipeline;
        assert.equal(afterRace.revision, cur34.revision + 1);
        assert.equal(
          afterRace.version,
          mixG.status === 200 ? cur34.version : cur34.version + 1,
          'Layout-only graph win preserves version; semantic steps win bumps version'
        );
        assert.equal(afterRace.steps[0].promptTemplate, mixG.status === 200 ? cur34.steps[0].promptTemplate : sWin[0].promptTemplate);
        assert.deepEqual(afterRace.graph.nodes.find((n) => n.id === 'dev').position, mixG.status === 200 ? { x: 255, y: 75 } : cur34.graph.nodes.find((n) => n.id === 'dev').position);
        assert.deepEqual(afterRace.steps, mixWinner.steps, 'In-memory steps must match race winner');
        assert.deepEqual(afterRace.graph, mixWinner.graph, 'In-memory graph must match race winner');
        const diskCfg34 = JSON.parse(fs.readFileSync(path.join(tempDataDir, 'config.json'), 'utf8'));
        const diskP34 = diskCfg34.pipelines.find((p) => p.id === 'p34-mix');
        assert.equal(diskP34.revision, afterRace.revision, 'Disk revision must match winner in memory');
        assert.deepEqual(diskP34.steps, mixWinner.steps, 'Disk steps must match race winner');
        assert.deepEqual(diskP34.graph, mixWinner.graph, 'Disk graph must match race winner');
        assert.equal(diskP34.graph.edges.find((e) => e.id === 'entry-wire')?.label, 'QA_ENTRY');

        // 34D: REAL cross-restart failed-run recovery + concurrent graph/steps race on dedicated isolated dataDir
        const r34dData = makeTempDir('combazation-p34d-data-');
        const r34dWs = makeTempDir('combazation-p34d-ws-');
        const r34dLog = path.join(r34dWs, 'events.log');
        const r34dFlag = path.join(r34dWs, 'fail-once.flag');
        fs.writeFileSync(r34dFlag, '1', 'utf8');
        try {
          let dHub = spawn(process.execPath, [bundlePath, '--port', '0', '--data-dir', r34dData, '--no-open'], { cwd: rootDir, windowsHide: true });
          let dUrl = await waitForUrl(dHub);
          try {
            await setMockCliAgent(
              dUrl,
              'p34d-dev',
              'DDev',
              '开发工程师',
              `const fs=require('fs');fs.appendFileSync(${JSON.stringify(r34dLog)},'DEV\\n');console.log('DEV_READY');`
            );
            for (const tag of ['A', 'B']) {
              await setMockCliAgent(
                dUrl,
                `p34d-${tag}`,
                `DAud-${tag}`,
                '审计官',
                `const fs=require('fs');let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{
                  fs.appendFileSync(${JSON.stringify(r34dLog)},'${tag}:'+(process.env.AI_COMBAZATION_MODEL||'')+':'+d.includes('TOK_${tag}')+':'+d.includes('DEV_READY')+'\\n');
                  if('${tag}'==='A'&&fs.existsSync(${JSON.stringify(r34dFlag)})){fs.unlinkSync(${JSON.stringify(r34dFlag)});process.exit(2);}
                  console.log('[VERDICT: APPROVE]\\nOK_${tag}');
                });`
              );
            }
            const tCmd = (t) => `${JSON.stringify(process.execPath)} -e "console.log('${t}')"`;
            const dGraph = {
              schemaVersion: 1,
              nodes: [
                { id: 'end_d', kind: 'end', name: 'End', position: { x: 600, y: 0 } },
                { id: 'aud_d', kind: 'audit', name: 'Aud', position: { x: 400, y: 0 }, agentId: 'p34d-A', bindingMode: 'fixed', modelOverride: 'm-A', testCommand: tCmd('TA'), promptTemplate: 'TOK_A {{prev_output}} {{test_results}}' },
                { id: 'start_d', kind: 'start', name: 'Start', position: { x: 0, y: 0 } },
                { id: 'dev_d', kind: 'work', name: 'Dev', position: { x: 200, y: 0 }, agentId: 'p34d-dev', bindingMode: 'fixed', promptTemplate: 'DEV_ORIG {{input}}' },
              ],
              edges: [
                { id: 'de3', source: 'aud_d', sourcePort: 'approve', target: 'end_d', targetPort: 'in' },
                { id: 'de1', source: 'start_d', sourcePort: 'out', target: 'dev_d', targetPort: 'in' },
                { id: 'de2', source: 'dev_d', sourcePort: 'out', target: 'aud_d', targetPort: 'in' },
              ],
            };
            const dp1 = (await apiJson(dUrl, '/api/pipelines', { method: 'POST', body: JSON.stringify({ id: 'p34d-wf', name: 'DWF', purpose: 'custom', defaultAutoFinalFix: false, graph: dGraph }) })).data.pipeline;
            const dFailRun = await waitForRunEnd(dUrl, (await apiJson(dUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p34d-wf', expectedPipelineVersion: dp1.version, input: 'go', workspaceDir: r34dWs }) })).data.run.id);
            assert.equal(dFailRun.status, 'failed');
            assert.deepEqual(fs.readFileSync(r34dLog, 'utf8').trim().split(/\r?\n/), ['DEV', 'A:m-A:true:true']);

            // Concurrent graph PUT vs legacy steps PUT on same revision
            const nextG = structuredClone(dp1.graph);
            Object.assign(nextG.nodes.find((n) => n.id === 'aud_d'), { agentId: 'p34d-B', modelOverride: 'm-B', testCommand: tCmd('TB'), promptTemplate: 'TOK_B {{prev_output}} {{test_results}}' });
            nextG.nodes.find((n) => n.id === 'dev_d').position.x = 1100;
            const nextS = structuredClone(dp1.steps);
            Object.assign(nextS[1], { agentId: 'p34d-B', modelOverride: 'm-B', testCommand: tCmd('TB'), promptTemplate: 'TOK_B {{prev_output}} {{test_results}}' });
            nextS[0].promptTemplate = 'DEV_ALT {{input}}';
            const [da, db] = await Promise.all([
              apiJson(dUrl, '/api/pipelines/p34d-wf', { method: 'PUT', body: JSON.stringify({ expectedRevision: dp1.revision, graph: nextG }) }),
              apiJson(dUrl, '/api/pipelines/p34d-wf', { method: 'PUT', body: JSON.stringify({ expectedRevision: dp1.revision, steps: nextS }) }),
            ]);
            assert.deepEqual([da.status, db.status].sort(), [200, 409]);
            const dWinner = (da.status === 200 ? da : db).data.pipeline;

            // Kill Hub and RESTART using the EXACT same dataDir (including runs/)
            dHub.kill();
            await new Promise((r) => dHub.once('exit', () => r()));
            dHub = spawn(process.execPath, [bundlePath, '--port', '0', '--data-dir', r34dData, '--no-open'], { cwd: rootDir, windowsHide: true });
            dUrl = await waitForUrl(dHub);

            const dRestoredP = (await apiJson(dUrl, '/api/pipelines/p34d-wf')).data.pipeline;
            const dDiskP = JSON.parse(fs.readFileSync(path.join(r34dData, 'config.json'), 'utf8')).pipelines.find((x) => x.id === 'p34d-wf');
            assert.deepEqual(dRestoredP.steps, dWinner.steps);
            assert.deepEqual(dRestoredP.graph, dWinner.graph);
            assert.deepEqual(dDiskP.steps, dWinner.steps);
            assert.deepEqual(dDiskP.graph, dWinner.graph);
            assert.equal((await apiJson(dUrl, `/api/runs/${dFailRun.id}`)).data.run.status, 'failed');

            // Continue frozen failed run across restart -> MUST NOT rerun dev_d, MUST use A/m-A/TOK_A/TA
            const dCont = await waitForRunEnd(dUrl, (await apiJson(dUrl, `/api/runs/${dFailRun.id}/retry`, { method: 'POST', body: JSON.stringify({ mode: 'continue_stage' }) })).data.run.id);
            assert.equal(dCont.status, 'completed');
            const dContTestLogs = dCont.logs.filter((l) => l.agentId === 'hub' && l.text.startsWith('[测试结果] exit=0')).map((l) => l.text).join('|');
            assert.ok(dContTestLogs.includes('TA'), `Continued run must execute frozen test TA, got: ${dContTestLogs}`);

            // Fresh run after restart -> MUST use updated B/m-B/TOK_B/TB
            const dFresh = await waitForRunEnd(dUrl, (await apiJson(dUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p34d-wf', expectedPipelineVersion: dRestoredP.version, input: 'go2', workspaceDir: r34dWs }) })).data.run.id);
            assert.equal(dFresh.status, 'completed');
            const dFreshTestLogs = dFresh.logs.filter((l) => l.agentId === 'hub' && l.text.startsWith('[测试结果] exit=0')).map((l) => l.text).join('|');
            assert.ok(dFreshTestLogs.includes('TB'), `Fresh run must execute updated test TB, got: ${dFreshTestLogs}`);
            assert.deepEqual(
              fs.readFileSync(r34dLog, 'utf8').trim().split(/\r?\n/),
              ['DEV', 'A:m-A:true:true', 'A:m-A:true:true', 'DEV', 'B:m-B:true:true'],
              'Cross-restart continue must keep frozen A without rerunning dev_d; fresh run must use B'
            );
          } finally {
            dHub.kill();
            await new Promise((r) => dHub.once('exit', () => r()));
          }
        } finally {
          try { fs.rmSync(r34dData, { recursive: true, force: true }); } catch {}
          try { fs.rmSync(r34dWs, { recursive: true, force: true }); } catch {}
        }

        // 34D-2: Shuffled work -> notify cross-restart continue_stage regression (preserved alongside 34D audit case)
        const r34dnData = makeTempDir('combazation-p34dn-data-');
        const r34dnWs = makeTempDir('combazation-p34dn-ws-');
        const r34dnLog = path.join(r34dnWs, 'calls.log');
        const r34dnFlag = path.join(r34dnWs, 'fail-once.flag');
        try {
          let dnHub = spawn(process.execPath, [bundlePath, '--port', '0', '--data-dir', r34dnData, '--no-open'], { cwd: rootDir, windowsHide: true });
          try {
            let dnUrl = await waitForUrl(dnHub);
            fs.writeFileSync(r34dnFlag, '1', 'utf8');
            await setMockCliAgent(dnUrl, 'p34dn-work', 'DNWork', '开发者', `require('fs').appendFileSync(${JSON.stringify(r34dnLog)}, 'WORK\\n'); console.log('WORK_OK_PAYLOAD')`);
            await setMockCliAgent(dnUrl, 'p34dn-nA', 'DNNotA', '通知', `const fs=require('fs'); let p=''; process.stdin.on('data',c=>p+=c); process.stdin.on('end',()=>{ fs.appendFileSync(${JSON.stringify(r34dnLog)}, 'NA:'+p.includes('TOK_NA')+':'+p.includes('WORK_OK_PAYLOAD')+'\\n'); if(fs.existsSync(${JSON.stringify(r34dnFlag)})){ fs.unlinkSync(${JSON.stringify(r34dnFlag)}); process.exit(2); } console.log('NA_DONE'); });`);
            await setMockCliAgent(dnUrl, 'p34dn-nB', 'DNNotB', '通知', `const fs=require('fs'); let p=''; process.stdin.on('data',c=>p+=c); process.stdin.on('end',()=>{ fs.appendFileSync(${JSON.stringify(r34dnLog)}, 'NB:'+p.includes('TOK_NB')+':'+p.includes('WORK_OK_PAYLOAD')+'\\n'); console.log('NB_DONE'); });`);
            const dnGraph = {
              schemaVersion: 1,
              nodes: [
                { id: 'end_n', kind: 'end', name: 'End', position: { x: 600, y: 0 } },
                { id: 'ntf_n', kind: 'notify', name: 'Notify', position: { x: 400, y: 0 }, agentId: 'p34dn-nA', bindingMode: 'fixed', promptTemplate: 'TOK_NA {{prev_output}}' },
                { id: 'start_n', kind: 'start', name: 'Start', position: { x: 0, y: 0 } },
                { id: 'wrk_n', kind: 'work', name: 'Work', position: { x: 200, y: 0 }, agentId: 'p34dn-work', bindingMode: 'fixed', promptTemplate: 'WRK {{input}}' },
              ],
              edges: [
                { id: 'ne3', source: 'ntf_n', sourcePort: 'out', target: 'end_n', targetPort: 'in' },
                { id: 'ne1', source: 'start_n', sourcePort: 'out', target: 'wrk_n', targetPort: 'in' },
                { id: 'ne2', source: 'wrk_n', sourcePort: 'out', target: 'ntf_n', targetPort: 'in' },
              ],
            };
            const dnp1 = (await apiJson(dnUrl, '/api/pipelines', { method: 'POST', body: JSON.stringify({ id: 'p34dn-wf', name: 'DNWF', purpose: 'custom', defaultAutoFinalFix: false, graph: dnGraph }) })).data.pipeline;
            const dnFail = await waitForRunEnd(dnUrl, (await apiJson(dnUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p34dn-wf', expectedPipelineVersion: dnp1.version, input: 'go', workspaceDir: r34dnWs }) })).data.run.id);
            assert.equal(dnFail.status, 'failed');
            const dnNextG = structuredClone(dnp1.graph);
            Object.assign(dnNextG.nodes.find((n) => n.id === 'ntf_n'), { agentId: 'p34dn-nB', promptTemplate: 'TOK_NB {{prev_output}}' });
            await apiJson(dnUrl, '/api/pipelines/p34dn-wf', { method: 'PUT', body: JSON.stringify({ expectedRevision: dnp1.revision, graph: dnNextG }) });
            dnHub.kill();
            await new Promise((r) => dnHub.once('exit', () => r()));
            dnHub = spawn(process.execPath, [bundlePath, '--port', '0', '--data-dir', r34dnData, '--no-open'], { cwd: rootDir, windowsHide: true });
            dnUrl = await waitForUrl(dnHub);
            const dnCont = await waitForRunEnd(dnUrl, (await apiJson(dnUrl, `/api/runs/${dnFail.id}/retry`, { method: 'POST', body: JSON.stringify({ mode: 'continue_stage' }) })).data.run.id);
            assert.equal(dnCont.status, 'completed');
            const dnFresh = await waitForRunEnd(dnUrl, (await apiJson(dnUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p34dn-wf', input: 'go2', workspaceDir: r34dnWs }) })).data.run.id);
            assert.equal(dnFresh.status, 'completed');
            assert.deepEqual(
              fs.readFileSync(r34dnLog, 'utf8').trim().split(/\r?\n/),
              ['WORK', 'NA:true:true', 'NA:true:true', 'WORK', 'NB:true:true'],
              'Shuffled work->notify cross-restart continue must keep frozen NA without rerunning work'
            );
          } finally {
            dnHub.kill();
            await new Promise((r) => dnHub.once('exit', () => r()));
          }
        } finally {
          try { fs.rmSync(r34dnData, { recursive: true, force: true }); } catch {}
          try { fs.rmSync(r34dnWs, { recursive: true, force: true }); } catch {}
        }

        // 34E: Raw enum/type validation & unified dual-input conflict without echoing sensitive prompt body
        const secretPrompt = 'SENSITIVE_PROMPT_TEXT_DO_NOT_ECHO_34E';
        const badBindG = structuredClone(g34Init); badBindG.nodes[1].bindingMode = 'fixd';
        assert.equal((await apiJson(baseUrl, '/api/pipelines/compile-graph', { method: 'POST', body: JSON.stringify({ graph: badBindG, validateAgents: false }) })).status, 400);
        const badFailG = structuredClone(g34Init); badFailG.nodes[1].onFailure = 'wait_human';
        assert.equal((await apiJson(baseUrl, '/api/pipelines/compile-graph', { method: 'POST', body: JSON.stringify({ graph: badFailG, validateAgents: false }) })).status, 400);
        const badTypeG = structuredClone(g34Init); badTypeG.nodes[2].strictReadOnly = 'yes';
        assert.equal((await apiJson(baseUrl, '/api/pipelines/compile-graph', { method: 'POST', body: JSON.stringify({ graph: badTypeG, validateAgents: false }) })).status, 400);
        const badRxG = structuredClone(g34Init); badRxG.nodes[2].approvePattern = '[invalid';
        assert.equal((await apiJson(baseUrl, '/api/pipelines/compile-graph', { method: 'POST', body: JSON.stringify({ graph: badRxG, validateAgents: false }) })).status, 400);

        const dualSteps = structuredClone(p34v1.steps);
        dualSteps[0].promptTemplate = secretPrompt;
        const cDual = await apiJson(baseUrl, '/api/pipelines/compile-graph', { method: 'POST', body: JSON.stringify({ graph: p34v1.graph, steps: dualSteps, validateAgents: false }) });
        const vDual = await apiJson(baseUrl, '/api/pipelines/validate', { method: 'POST', body: JSON.stringify({ id: 'dual', name: 'dual', graph: p34v1.graph, steps: dualSteps }) });
        const pDual = await apiJson(baseUrl, '/api/pipelines', { method: 'POST', body: JSON.stringify({ id: 'p34-dual', name: 'dual', graph: p34v1.graph, steps: dualSteps }) });
        assert.equal(cDual.status, 400, 'compile-graph must return 400 on dual-input conflict');
        assert.equal(vDual.status, 200); assert.equal(vDual.data.valid, false, 'validate must report valid:false on dual-input conflict');
        assert.equal(pDual.status, 400, 'POST create must return 400 on dual-input conflict');
        for (const r of [cDual, vDual, pDual]) {
          assert.ok(!JSON.stringify(r.data).includes(secretPrompt), 'Conflict error must NEVER echo sensitive prompt body');
        }

        // Restart persistence check for p34-mix
        const r34Dir = makeTempDir('combazation-p34-restart-');
        try {
          fs.copyFileSync(path.join(tempDataDir, 'config.json'), path.join(r34Dir, 'config.json'));
          const r34Hub = spawn(process.execPath, [bundlePath, '--port', '0', '--data-dir', r34Dir, '--no-open'], { cwd: rootDir, windowsHide: true });
          try {
            const r34Url = await waitForUrl(r34Hub);
            const loaded = (await apiJson(r34Url, '/api/pipelines/p34-mix')).data.pipeline;
            assert.equal(loaded.revision, afterRace.revision);
            assert.equal(loaded.graph.nodes.find((n) => n.kind === 'start').id, 'entry_x');
            assert.equal(loaded.graph.edges.find((e) => e.id === 'entry-wire')?.label, 'QA_ENTRY');
            assert.deepEqual(loaded.graph.viewport, { x: 23, y: 15, zoom: 1.7 });
          } finally {
            r34Hub.kill();
            await new Promise((r) => r34Hub.once('exit', () => r()));
          }
        } finally {
          try { fs.rmSync(r34Dir, { recursive: true, force: true }); } catch {}
        }

        // 34F: Exact regex whitespace, global timeout inheritance, onFailure triad & legacy strict contrast
        await setMockCliAgent(baseUrl, 'p34f-aud-ok', 'AudOk', '审计官', 'console.log("QA_OK")');
        await setMockCliAgent(baseUrl, 'p34f-aud-no', 'AudNo', '审计官', 'console.log("QA_NO")');
        await setMockCliAgent(baseUrl, 'p34f-fail', 'Fail', '开发者', 'console.error("BOOM");process.exit(2)');
        await setMockCliAgent(baseUrl, 'p34f-notify', 'Notify', '通知', 'require("fs").writeFileSync("p34f-next.txt","ok");console.log("NEXT_DONE")');

        // 34F-1: approvePattern & rejectPattern exact whitespace semantics
        const rxBaseSteps = [
          { id: 'd', name: 'D', stepType: 'work', agentId: 'p34-dev', bindingMode: 'fixed', promptTemplate: 'D {{input}}' },
          { id: 'q', name: 'Q', stepType: 'audit', agentId: 'p34f-aud-ok', bindingMode: 'fixed', promptTemplate: '{{prev_output}}', approvePattern: '^QA_OK', rejectPattern: '^QA_NO', auditFormatRetryLimit: 0, loopTargetStepId: 'd', maxRounds: 1 },
        ];
        const rxG = (await apiJson(baseUrl, '/api/pipelines/decompile-graph', { method: 'POST', body: JSON.stringify({ steps: rxBaseSteps, defaultMaxRounds: 1 }) })).data.graph;
        const pRx = (await apiJson(baseUrl, '/api/pipelines', { method: 'POST', body: JSON.stringify({ id: 'p34f-rx', name: 'RX', purpose: 'custom', defaultMaxRounds: 1, defaultAutoFinalFix: false, graph: rxG }) })).data.pipeline;
        const rxBefore = await waitForRunEnd(baseUrl, (await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p34f-rx', expectedPipelineVersion: pRx.version, input: 'x', workspaceDir: ws34 }) })).data.run.id);
        assert.equal(rxBefore.status, 'completed');

        const rxAppSpace = structuredClone(pRx.graph);
        rxAppSpace.nodes.find((n) => n.id === 'q').approvePattern = '^QA_OK ';
        const rxDualA = await apiJson(baseUrl, '/api/pipelines/compile-graph', { method: 'POST', body: JSON.stringify({ graph: rxAppSpace, steps: pRx.steps, defaultMaxRounds: 1, validateAgents: false }) });
        assert.equal(rxDualA.status, 400, 'approvePattern trailing space mismatch must return 400');
        const rxPutA = await apiJson(baseUrl, '/api/pipelines/p34f-rx', { method: 'PUT', body: JSON.stringify({ expectedRevision: pRx.revision, graph: rxAppSpace }) });
        assert.equal(rxPutA.status, 200);
        assert.equal(rxPutA.data.layoutOnly, false, 'approvePattern trailing space change is semantic');
        assert.equal(rxPutA.data.pipeline.version, pRx.version + 1);
        const rxStale = await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p34f-rx', expectedPipelineVersion: pRx.version, input: 'stale', workspaceDir: ws34 }) });
        assert.equal(rxStale.status, 409, 'Stale expectedPipelineVersion after regex change must return 409');
        const rxAfterA = await waitForRunEnd(baseUrl, (await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p34f-rx', expectedPipelineVersion: rxPutA.data.pipeline.version, input: 'x', workspaceDir: ws34 }) })).data.run.id);
        assert.equal(rxAfterA.status, 'review_failed');

        // Also test rejectPattern leading/trailing space semantics
        const rxRejSpace = structuredClone(rxPutA.data.pipeline.graph);
        rxRejSpace.nodes.find((n) => n.id === 'q').agentId = 'p34f-aud-no';
        rxRejSpace.nodes.find((n) => n.id === 'q').rejectPattern = '^QA_NO ';
        const rxDualR = await apiJson(baseUrl, '/api/pipelines/compile-graph', { method: 'POST', body: JSON.stringify({ graph: rxRejSpace, steps: rxPutA.data.pipeline.steps, defaultMaxRounds: 1, validateAgents: false }) });
        assert.equal(rxDualR.status, 400, 'rejectPattern trailing space mismatch must return 400');
        const rxPutR = await apiJson(baseUrl, '/api/pipelines/p34f-rx', { method: 'PUT', body: JSON.stringify({ expectedRevision: rxPutA.data.pipeline.revision, graph: rxRejSpace }) });
        assert.equal(rxPutR.status, 200);
        assert.equal(rxPutR.data.layoutOnly, false, 'rejectPattern trailing space change is semantic');
        assert.equal(rxPutR.data.pipeline.version, rxPutA.data.pipeline.version + 1);
        assert.equal(rxPutR.data.pipeline.steps[1].rejectPattern, '^QA_NO ');

        // 34F-2: Global defaultTimeoutSec inheritance, fixed override, null restore & no-op
        const prevGlobalTimeout = (await apiJson(baseUrl, '/api/state')).data.settings.defaultTimeoutSec;
        try {
          await apiJson(baseUrl, '/api/settings', { method: 'PUT', body: JSON.stringify({ defaultTimeoutSec: 123 }) });
          const tInherit = (await apiJson(baseUrl, '/api/pipelines', { method: 'POST', body: JSON.stringify({ id: 'p34f-t-inh', name: 'TInh', purpose: 'custom', defaultAutoFinalFix: false, steps: [{ id: 's1', name: 'S1', stepType: 'work', agentId: 'p34-dev', bindingMode: 'fixed', promptTemplate: '{{input}}' }] }) })).data.pipeline;
          const tFixed = (await apiJson(baseUrl, '/api/pipelines', { method: 'POST', body: JSON.stringify({ id: 'p34f-t-fix', name: 'TFix', purpose: 'custom', defaultTimeoutSec: 456, defaultAutoFinalFix: false, steps: [{ id: 's1', name: 'S1', stepType: 'work', agentId: 'p34-dev', bindingMode: 'fixed', promptTemplate: '{{input}}' }] }) })).data.pipeline;
          const rInh1 = await waitForRunEnd(baseUrl, (await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p34f-t-inh', input: '1', workspaceDir: ws34 }) })).data.run.id);
          const rFix1 = await waitForRunEnd(baseUrl, (await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p34f-t-fix', input: '1', workspaceDir: ws34 }) })).data.run.id);
          assert.equal(rInh1.pipelineSnapshot.policy.timeoutSec, 123);
          assert.equal(rFix1.pipelineSnapshot.policy.timeoutSec, 456);

          await apiJson(baseUrl, '/api/settings', { method: 'PUT', body: JSON.stringify({ defaultTimeoutSec: 234 }) });
          const rInh2 = await waitForRunEnd(baseUrl, (await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p34f-t-inh', input: '2', workspaceDir: ws34 }) })).data.run.id);
          const rFix2 = await waitForRunEnd(baseUrl, (await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p34f-t-fix', input: '2', workspaceDir: ws34 }) })).data.run.id);
          assert.equal(rInh2.pipelineSnapshot.policy.timeoutSec, 234, 'Inherited template must follow global timeout update');
          assert.equal(rFix2.pipelineSnapshot.policy.timeoutSec, 456, 'Fixed template must stay fixed');

          // Restore inheritance via null -> bumps version
          const tRestore = await apiJson(baseUrl, '/api/pipelines/p34f-t-fix', { method: 'PUT', body: JSON.stringify({ defaultTimeoutSec: null }) });
          assert.equal(tRestore.status, 200);
          assert.equal(tRestore.data.pipeline.defaultTimeoutSec, undefined);
          assert.equal(tRestore.data.pipeline.version, tFixed.version + 1);
          const rFixRestored = await waitForRunEnd(baseUrl, (await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: 'p34f-t-fix', input: '3', workspaceDir: ws34 }) })).data.run.id);
          assert.equal(rFixRestored.pipelineSnapshot.policy.timeoutSec, 234);

          // No-op null save on already-inherited graph-backed pipeline preserves version (layoutOnly=true)
          const tG = (await apiJson(baseUrl, '/api/pipelines/decompile-graph', { method: 'POST', body: JSON.stringify({ steps: tInherit.steps, defaultMaxRounds: 1 }) })).data.graph;
          const tGCreated = (await apiJson(baseUrl, '/api/pipelines', { method: 'POST', body: JSON.stringify({ id: 'p34f-t-g', name: 'TG', purpose: 'custom', defaultAutoFinalFix: false, graph: tG }) })).data.pipeline;
          const tGNoop = await apiJson(baseUrl, '/api/pipelines/p34f-t-g', { method: 'PUT', body: JSON.stringify({ defaultTimeoutSec: null, steps: tGCreated.steps }) });
          assert.equal(tGNoop.status, 200);
          assert.equal(tGNoop.data.layoutOnly, true);
          assert.equal(tGNoop.data.pipeline.version, tGCreated.version);
        } finally {
          await apiJson(baseUrl, '/api/settings', { method: 'PUT', body: JSON.stringify({ defaultTimeoutSec: prevGlobalTimeout || 900 }) });
        }

        // 34F-3: onFailure policy triad (fail / review_failed / continue) & audit continue rejection
        for (const policy of ['fail', 'review_failed', 'continue']) {
          const pWs = path.join(ws34, `pol-${policy}`);
          fs.mkdirSync(pWs, { recursive: true });
          const pid = `p34f-pol-${policy.replaceAll('_', '-')}`;
          const pCreated = await apiJson(baseUrl, '/api/pipelines', {
            method: 'POST',
            body: JSON.stringify({
              id: pid,
              name: pid,
              purpose: 'custom',
              defaultAutoFinalFix: false,
              requiresDeliverableFiles: false,
              steps: [
                { id: 'opt', name: 'Opt', stepType: 'work', agentId: 'p34f-fail', bindingMode: 'fixed', onFailure: policy, promptTemplate: 'OPT {{input}}' },
                { id: 'nxt', name: 'Nxt', stepType: 'notify', agentId: 'p34f-notify', bindingMode: 'fixed', promptTemplate: 'NXT {{input}} [{{prev_output}}]' },
              ],
            }),
          });
          assert.equal(pCreated.status, 201);
          const pRun = await waitForRunEnd(baseUrl, (await apiJson(baseUrl, '/api/runs', { method: 'POST', body: JSON.stringify({ pipelineId: pid, input: 'go', workspaceDir: pWs }) })).data.run.id);
          const nextRan = fs.existsSync(path.join(pWs, 'p34f-next.txt'));
          if (policy === 'continue') {
            assert.equal(pRun.status, 'completed');
            assert.equal(nextRan, true, 'Downstream notify must execute when work has onFailure=continue');
            assert.equal(pRun.nodeExecutions.find((e) => e.stepId === 'opt')?.status, 'failed', 'Failed node execution must still be recorded as failed');
            assert.ok(pRun.messages.some((m) => m.metadata?.kind === 'step_failure_continued'), 'System failure trace message must be preserved');
            assert.equal(pRun.continuationState?.stepOutputs?.opt?.content, '', 'Missing output must be persisted as empty string');
          } else {
            assert.equal(nextRan, false);
            assert.equal(pRun.status, policy === 'fail' ? 'failed' : 'review_failed');
          }
        }
        const audCont = await apiJson(baseUrl, '/api/pipelines', {
          method: 'POST',
          body: JSON.stringify({
            id: 'p34f-aud-cont',
            name: 'AC',
            purpose: 'custom',
            steps: [{ id: 'a1', name: 'A1', stepType: 'audit', agentId: 'p34f-aud-ok', bindingMode: 'fixed', onFailure: 'continue', promptTemplate: '{{input}}' }],
          }),
        });
        assert.equal(audCont.status, 400, 'Audit step with onFailure=continue must stay rejected');

        // 34F-4: Legacy strict-validation contrast (invalid rejected 400, omitted accepted)
        assert.equal((await apiJson(baseUrl, '/api/pipelines', { method: 'POST', body: JSON.stringify({ id: 'p34f-bad-purp', name: 'BP', purpose: 'general', steps: [{ id: 's1', name: 'S1', stepType: 'work', agentId: 'p34-dev', promptTemplate: 'x' }] }) })).status, 400);
        assert.equal((await apiJson(baseUrl, '/api/pipelines', { method: 'POST', body: JSON.stringify({ id: 'p34f-bad-onf', name: 'BO', purpose: 'custom', steps: [{ id: 's1', name: 'S1', stepType: 'work', agentId: 'p34-dev', onFailure: 'loop', promptTemplate: 'x' }] }) })).status, 400);
        const omittedOk = await apiJson(baseUrl, '/api/pipelines', { method: 'POST', body: JSON.stringify({ id: 'p34f-omit-ok', name: 'OO', steps: [{ id: 's1', name: 'S1', stepType: 'work', agentId: 'p34-dev', promptTemplate: 'x' }] }) });
        assert.equal(omittedOk.status, 201, 'Omitted purpose/onFailure/bindingMode must stay accepted with canonical defaults');
        assert.equal(omittedOk.data.pipeline.purpose, 'custom');
        assert.equal(omittedOk.data.pipeline.steps[0].bindingMode, undefined);

        console.log('[test] PASS Scenario 34: P2.1-B1 Alternating Saves, Budget Sync, Mixed Concurrency, Cross-Restart Recovery, Regex/Timeout/Continue Semantics & Validation');
      } finally {
        try { fs.rmSync(ws34, { recursive: true, force: true }); } catch {}
      }
    }

    // -----------------------------------------------------------------------
    // Scenario 35: P2.1-B2 End-to-End human_gate smoke (approve, reject, invalidation)
    // -----------------------------------------------------------------------
    {
      const ws35 = makeTempDir('combazation-p35-ws-');
      try {
        const log35 = path.join(ws35, 'calls.log');
        const waitForWaitingInput = async (url, runId, timeoutMs = 20000) => {
          const deadline = Date.now() + timeoutMs;
          while (Date.now() < deadline) {
            const r = (await apiJson(url, `/api/runs/${runId}`)).data.run;
            if (r && r.status === 'waiting_input') return r;
            if (r && ['completed', 'failed', 'review_failed', 'aborted'].includes(r.status)) {
              throw new Error(`Expected waiting_input for ${runId}, got ${r.status}: ${r.error || ''}`);
            }
            await new Promise((res) => setTimeout(res, 150));
          }
          throw new Error(`Timed out waiting for waiting_input on ${runId}`);
        };
        await setMockCliAgent(baseUrl, 'p35-dev', 'P35Dev', '开发者', `const fs=require('fs'); const p=require('path'); let s=''; process.stdin.on('data',c=>s+=c); process.stdin.on('end',()=>{ fs.appendFileSync(${JSON.stringify(log35)}, 'DEV:'+(s.includes('FIX_THIS')?'REJ':'INIT')+'\\n'); fs.writeFileSync(p.join(process.cwd(),'artifact.txt'), s.includes('FIX_THIS')?'v2':'v1'); console.log('DEV_OUT_'+(s.includes('FIX_THIS')?'V2':'V1')); });`);
        await setMockCliAgent(baseUrl, 'p35-aud', 'P35Aud', '审计官', `require('fs').appendFileSync(${JSON.stringify(log35)}, 'AUD\\n'); console.log('[VERDICT: APPROVE] AUD_OK');`);
        await setMockCliAgent(baseUrl, 'p35-ntf', 'P35Ntf', '通知', `const fs=require('fs'); let s=''; process.stdin.on('data',c=>s+=c); process.stdin.on('end',()=>{ fs.appendFileSync(${JSON.stringify(log35)}, 'NTF:'+s.includes('AUD_OK')+':'+s.includes('DEV_OUT_V2')+':'+s.includes('SHIP_NOTE')+'\\n'); console.log('NTF_OK'); });`);

        const p35 = await apiJson(baseUrl, '/api/pipelines', {
          method: 'POST',
          body: JSON.stringify({
            id: 'p35-hg-smoke',
            name: 'P35 HG Smoke',
            purpose: 'custom',
            defaultMaxRounds: 3,
            defaultAutoFinalFix: false,
            requiresDeliverableFiles: false,
            steps: [
              { id: 'dev', name: '开发', stepType: 'work', agentId: 'p35-dev', bindingMode: 'fixed', promptTemplate: 'DEV {{input}} {{prev_output}}' },
              { id: 'aud', name: '审计', stepType: 'audit', agentId: 'p35-aud', bindingMode: 'fixed', promptTemplate: 'AUD {{prev_output}}' },
              { id: 'gate', name: '人工确认', stepType: 'human_gate', promptTemplate: '', loopTargetStepId: 'dev', maxRounds: 3 },
              { id: 'ntf', name: '交付通知', stepType: 'notify', agentId: 'p35-ntf', bindingMode: 'fixed', promptTemplate: 'NTF {{prev_output}} | DEV={{step.dev.output}} | {{last_audit}}' },
            ],
          }),
        });
        assert.equal(p35.status, 201);

        // 1) Start -> enters human_gate -> reject once -> re-enters with new gateId -> approve with note -> notify runs
        const r35Start = await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({ pipelineId: 'p35-hg-smoke', input: 'build feature', workspaceDir: ws35 }),
        });
        assert.equal(r35Start.status, 201);
        const r35Wait1 = await waitForWaitingInput(baseUrl, r35Start.data.run.id);
        assert.equal(r35Wait1.waitingSource, 'human_gate');
        const gate1Id = r35Wait1.humanGate.gateId;
        const rejRes = await apiJson(baseUrl, `/api/runs/${r35Wait1.id}/gates/${gate1Id}/decide`, {
          method: 'POST',
          body: JSON.stringify({ action: 'reject', note: 'FIX_THIS' }),
        });
        assert.equal(rejRes.status, 202);
        const r35Wait2 = await waitForWaitingInput(baseUrl, r35Wait1.id);
        const gate2Id = r35Wait2.humanGate.gateId;
        assert.notEqual(gate2Id, gate1Id);
        assert.equal(r35Wait2.round, 2);
        // Stale gate1 replay must 409 stale_gate_id
        const stale35 = await apiJson(baseUrl, `/api/runs/${r35Wait1.id}/gates/${gate1Id}/decide`, {
          method: 'POST',
          body: JSON.stringify({ action: 'reject', note: 'FIX_THIS' }),
        });
        assert.equal(stale35.status, 409);
        assert.equal(stale35.data.code, 'stale_gate_id');
        // Approve gate2 with note
        const appRes = await apiJson(baseUrl, `/api/runs/${r35Wait1.id}/gates/${gate2Id}/decide`, {
          method: 'POST',
          body: JSON.stringify({ action: 'approve', note: 'SHIP_NOTE' }),
        });
        assert.equal(appRes.status, 202);
        const r35Done = await waitForRunEnd(baseUrl, r35Wait1.id);
        assert.equal(r35Done.status, 'completed');
        assert.deepEqual(
          fs.readFileSync(log35, 'utf8').trim().split(/\r?\n/),
          ['DEV:INIT', 'AUD', 'DEV:REJ', 'AUD', 'NTF:true:true:true']
        );

        // 2) Mutate workspace while waiting at human_gate -> approve invalidated -> replay returns 409 gate_invalidated
        const r35bStart = await apiJson(baseUrl, '/api/runs', {
          method: 'POST',
          body: JSON.stringify({ pipelineId: 'p35-hg-smoke', input: 'build feature 2', workspaceDir: ws35 }),
        });
        const r35bWait = await waitForWaitingInput(baseUrl, r35bStart.data.run.id);
        fs.writeFileSync(path.join(ws35, 'artifact.txt'), 'TAMPERED_AFTER_GATE', 'utf8');
        await apiJson(baseUrl, `/api/runs/${r35bWait.id}/gates/${r35bWait.humanGate.gateId}/decide`, {
          method: 'POST',
          body: JSON.stringify({ action: 'approve', note: 'OK' }),
        });
        const r35bEnd = await waitForRunEnd(baseUrl, r35bWait.id);
        assert.equal(r35bEnd.status, 'review_failed');
        assert.equal(r35bEnd.humanGate.status, 'invalidated');
        const replayInv = await apiJson(baseUrl, `/api/runs/${r35bWait.id}/gates/${r35bWait.humanGate.gateId}/decide`, {
          method: 'POST',
          body: JSON.stringify({ action: 'approve', note: 'OK' }),
        });
        assert.equal(replayInv.status, 409);
        assert.equal(replayInv.data.code, 'gate_invalidated');

        console.log('[test] PASS Scenario 35: P2.1-B2 human_gate Approve/Reject/Stale/Invalidation Smoke');
      } finally {
        try { fs.rmSync(ws35, { recursive: true, force: true }); } catch {}
      }
    }
  } finally {
    hubProc.kill();
  }

  // Standalone V2 binary (.exe) smoke test & V1 preservation check
  assert.ok(fs.existsSync(exePath), `Built V2 executable missing at ${exePath}`);
  if (fs.existsSync(exeV1Path)) {
    assert.ok(fs.statSync(exeV1Path).size > 10 * 1024 * 1024, 'V1 executable must remain intact');
  }
  const exeDataDir = makeTempDir('combazation-exe-test-');
  const exeProc = spawn(
    exePath,
    ['--port', '0', '--data-dir', exeDataDir, '--no-open'],
    { cwd: rootDir, windowsHide: true }
  );

  try {
    const exeBaseUrl = await waitForUrl(exeProc, 20000);
    const healthRes = await fetch(`${exeBaseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const appJs = await (await fetch(`${exeBaseUrl}/app.js`)).text();
    assert.ok(appJs.includes('今天想让 AI 团队完成什么？'));
    assert.ok(appJs.includes('未执行自动化测试'));

    const stateJson = await (await fetch(`${exeBaseUrl}/api/state`)).json();
    const fish = stateJson.agents.find((a) => a.id === 'deepseek-fish');
    const astra = stateJson.agents.find((a) => a.id === 'gpt-astra');
    assert.equal(fish.adapter, 'cli');
    assert.equal(fish.config.cliPreset, 'dsh');
    assert.equal(astra.adapter, 'cli');
    assert.equal(astra.config.cliPreset, 'codex');
    assert.equal(astra.config.codexSandbox, 'read-only');

    // Verify second launch on the same port exits cleanly with friendly single-instance wakeup message
    const exePort = new URL(exeBaseUrl).port;
    const secondOut = execFileSync(exePath, ['--port', String(exePort), '--no-open'], {
      cwd: rootDir,
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.ok(secondOut.includes('已在运行'), `Expected single-instance wakeup banner, got:\n${secondOut}`);

    console.log(`[test] PASS Standalone V2 binary (${exeName}) smoke & single-instance wakeup test`);
  } finally {
    exeProc.kill();
    try {
      fs.rmSync(tempDataDir, { recursive: true, force: true });
      fs.rmSync(exeDataDir, { recursive: true, force: true });
    } catch {
      // Ignore Windows cleanup locks
    }
  }

  console.log('\nALL 35 REGRESSION SCENARIOS + P2.1-B2 HUMAN GATE + P2.1-B1 HARDENING + P2.1-A ROLE DECOUPLING + P2.0.4 GUARD/SCOPE + P2.0.3 LOOP-BACK + P2.0.2 RETRY + P2.0.1 EDGE/GATE + P1.6.2 STABILITY + V2 BINARY SMOKE TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('[test] FAILED:', err);
  process.exit(1);
});
