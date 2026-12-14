import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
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

  console.log('\nALL 26 REGRESSION SCENARIOS + P1.6.2 STABILITY + V2 BINARY SMOKE TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('[test] FAILED:', err);
  process.exit(1);
});
