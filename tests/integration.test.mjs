import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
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

async function waitForRunEnd(baseUrl, runId, timeoutMs = 20000) {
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

async function runTests() {
  const tempDataDir = makeTempDir('combazation-test-');
  console.log(`[test] Using temp dataDir: ${tempDataDir}`);

  // Seed a historical V1 failed Minesweeper record matching real run_3a26ed1c3318.json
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

    // 1. Health, Default Store Seeding & Real Client Auto-Detection
    {
      const { status, data } = await apiJson(baseUrl, '/api/health');
      assert.equal(status, 200);
      assert.equal(data.ok, true);

      const stateRes = await apiJson(baseUrl, '/api/state');
      assert.equal(stateRes.status, 200);
      assert.equal(stateRes.data.agents.length, 3, 'Should seed 3 default agents');
      assert.equal(stateRes.data.pipelines.length, 4, 'Should seed 4 default pipelines including code-review-only');
      assert.ok(
        stateRes.data.pipelines.some((p) => p.id === 'code-review-only'),
        'Should include built-in code-review-only pipeline'
      );

      // Verify strict 6-state status: detected auth alone must NOT be marked verified
      const codexStatus = stateRes.data.statuses.find((s) => s.agentId === 'gpt-astra');
      assert.ok(codexStatus, 'Codex status must exist');
      assert.equal(
        codexStatus.state,
        'auth_detected',
        `Detected Codex auth without live test must be auth_detected, got ${codexStatus.state}`
      );
      assert.equal(codexStatus.stateLabel, '已检测到登录信息');
      assert.equal(codexStatus.online, false);

      // Verify historical failed Minesweeper run diagnosis enrichment
      const histRunRes = await apiJson(baseUrl, '/api/runs/run_3a26ed1c3318');
      assert.equal(histRunRes.status, 200);
      const histRun = histRunRes.data.run;
      assert.equal(histRun.title, '制作一个扫雷网页版');
      assert.equal(histRun.errorInfo?.category, 'timeout');
      assert.ok(
        histRun.errorInfo?.title.includes('DeepSeek 执行超时，已等待 5 分钟'),
        `Unexpected timeout diagnosis title: ${histRun.errorInfo?.title}`
      );
      assert.equal(histRun.errorInfo?.failedStageLabel, 'AI 开发（第 1 / 3 轮）');
      assert.equal(histRun.errorInfo?.elapsedText, '5 分 00 秒');
      assert.ok(histRun.errorInfo?.recoveryActions?.length >= 6);
      console.log('[test] PASS: Historical run_3a26ed1c3318 Chinese timeout diagnosis & strict 6-state status');

      const clientsRes = await apiJson(baseUrl, '/api/clients');
      assert.equal(clientsRes.status, 200);
      const dsh = clientsRes.data.clients.find((c) => c.id === 'deepseek-harness');
      const codex = clientsRes.data.clients.find((c) => c.id === 'codex');
      const agy = clientsRes.data.clients.find((c) => c.id === 'antigravity');
      assert.ok(dsh && codex && agy, 'Should detect all 3 client slots');
      assert.equal(dsh.installed, true, 'DeepSeek Harness should be detected on this machine');
      assert.equal(codex.installed, true, 'Codex should be detected on this machine');
      assert.equal(codex.authStatus, 'authenticated', 'Codex should detect ChatGPT subscription login');
      assert.ok(!/WindowsApps/i.test(codex.executablePath || ''), 'Codex path must not be WindowsApps');
      console.log(`[test] PASS: Client auto-detection (dsh=${dsh.version}, codex=${codex.version}, agy=${agy.installed})`);
    }

    // 2. CLI Adapter Execution, Non-zero Exit, Timeout, and Human Abort
    {
      await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'cli-worker',
          name: 'CLI Worker',
          role: '测试脚本执行者',
          adapter: 'cli',
          systemPrompt: '',
          config: {
            cliPreset: 'generic',
            cliCommand: process.execPath,
            cliArgs: ['-e', "const d=require('fs').readFileSync(0,'utf8');console.log('CLI_OK:'+d.trim().slice(0,20));"],
            cliInputMode: 'stdin',
          },
        }),
      });

      const testRes = await apiJson(baseUrl, '/api/agents/cli-worker/test', {
        method: 'POST',
        body: JSON.stringify({ prompt: 'HELLO_WORLD' }),
      });
      assert.equal(testRes.status, 200);
      assert.ok(testRes.data.reply.includes('CLI_OK:HELLO_WORLD'));

      // After live test succeeds, agent status transitions to 'verified'
      const afterTestAgents = await apiJson(baseUrl, '/api/agents');
      const workerStatus = afterTestAgents.data.statuses.find((s) => s.agentId === 'cli-worker');
      assert.equal(workerStatus?.state, 'verified');
      assert.equal(workerStatus?.stateLabel, '连接验证通过');

      // Non-zero exit test
      await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'cli-fail',
          name: 'CLI Fail',
          role: '异常退出测试',
          adapter: 'cli',
          systemPrompt: '',
          config: {
            cliPreset: 'generic',
            cliCommand: process.execPath,
            cliArgs: ['-e', "console.error('boom');process.exit(2);"],
            cliInputMode: 'stdin',
          },
        }),
      });
      const failRunStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'direct-relay',
          input: 'trigger fail',
          targetAgentOverride: 'cli-fail',
        }),
      });
      const failRun = await waitForRunEnd(baseUrl, failRunStart.data.run.id);
      assert.equal(failRun.status, 'failed');
      assert.ok(failRun.error.includes('exited with code 2'));
      assert.ok(Array.isArray(failRun.logs) && failRun.logs.length > 0, 'Failed run must preserve execution logs');

      // Timeout test (short 1s timeout on 10s sleep)
      await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'cli-slow',
          name: 'CLI Slow',
          role: '超时测试',
          adapter: 'cli',
          systemPrompt: '',
          config: {
            cliPreset: 'generic',
            cliCommand: process.execPath,
            cliArgs: ['-e', 'setTimeout(() => console.log("late"), 10000);'],
            cliInputMode: 'stdin',
            cliTimeoutSec: 1,
          },
        }),
      });
      const timeoutStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'direct-relay',
          input: 'trigger timeout',
          targetAgentOverride: 'cli-slow',
        }),
      });
      const timeoutRun = await waitForRunEnd(baseUrl, timeoutStart.data.run.id);
      assert.equal(timeoutRun.status, 'failed');
      assert.ok(/timed out/i.test(timeoutRun.error), `Expected timeout error, got: ${timeoutRun.error}`);

      // Human Abort test
      await apiJson(baseUrl, '/api/agents/cli-slow', {
        method: 'PUT',
        body: JSON.stringify({ config: { cliTimeoutSec: 30 } }),
      });
      const abortStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'direct-relay',
          input: 'trigger abort',
          targetAgentOverride: 'cli-slow',
        }),
      });
      await new Promise((r) => setTimeout(r, 250));
      await apiJson(baseUrl, `/api/runs/${abortStart.data.run.id}/abort`, { method: 'POST', body: '{}' });
      const abortedRun = await waitForRunEnd(baseUrl, abortStart.data.run.id);
      assert.equal(abortedRun.status, 'aborted');

      console.log('[test] PASS: CLI execution, non-zero exit, timeout kill, and human abort');
    }

    // 3. Audit Format Error Retry -> Succeeds, and Format Retry Exhaustion -> review_failed
    {
      await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'deepseek-fish',
          name: '大肥鱼 DeepSeek',
          role: 'dev',
          adapter: 'cli',
          systemPrompt: '',
          config: {
            cliPreset: 'generic',
            cliCommand: process.execPath,
            cliArgs: ['-e', "console.log('done implement');"],
            cliInputMode: 'stdin',
          },
        }),
      });

      const counterFile = path.join(tempDataDir, 'audit-counter.txt');
      fs.writeFileSync(counterFile, '0', 'utf8');
      await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'gpt-astra',
          name: 'GPT 6.2 Astra',
          role: 'audit',
          adapter: 'cli',
          systemPrompt: '',
          config: {
            cliPreset: 'generic',
            cliCommand: process.execPath,
            cliArgs: [
              '-e',
              `const fs=require('fs');const f=${JSON.stringify(counterFile)};const n=Number(fs.readFileSync(f,'utf8'))+1;fs.writeFileSync(f,String(n));if(n===1){console.log('looks ok without verdict tag');}else{console.log('[VERDICT: APPROVE]\\nFormatted OK');}`,
            ],
            cliInputMode: 'stdin',
          },
        }),
      });

      const retryStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: 'dev-audit-loop', input: 'test format retry' }),
      });
      const retryRun = await waitForRunEnd(baseUrl, retryStart.data.run.id);
      assert.equal(retryRun.status, 'completed');
      assert.equal(retryRun.round, 1);
      assert.ok(retryRun.messages.some((m) => m.content.includes('格式未识别，自动重试审计 1/2')));

      // Always-reject reaches maxRounds -> review_failed -> takeover approve
      await apiJson(baseUrl, '/api/agents/gpt-astra', {
        method: 'PUT',
        body: JSON.stringify({
          config: {
            cliPreset: 'generic',
            cliCommand: process.execPath,
            cliArgs: ['-e', "console.log('[VERDICT: REJECT]\\nStill missing checks');"],
            cliInputMode: 'stdin',
          },
        }),
      });
      const rfStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({ pipelineId: 'dev-audit-loop', input: 'test review_failed', maxRoundsOverride: 2 }),
      });
      const rfRun = await waitForRunEnd(baseUrl, rfStart.data.run.id);
      assert.equal(rfRun.status, 'review_failed', 'Exhausting maxRounds on REJECT must produce review_failed');
      assert.equal(rfRun.round, 2);

      const takeoverRes = await apiJson(baseUrl, `/api/runs/${rfRun.id}/takeover`, {
        method: 'POST',
        body: JSON.stringify({ action: 'approve', note: '人工确认放行' }),
      });
      assert.equal(takeoverRes.status, 200);
      assert.equal(takeoverRes.data.run.status, 'completed');
      assert.equal(takeoverRes.data.run.forceApproved, true);

      const exportMdRes = await fetch(`${baseUrl}/api/runs/${rfRun.id}/export`);
      const exportMd = await exportMdRes.text();
      assert.ok(exportMd.includes('人工强制放行'), 'Force-approved markdown export must clearly mark override');

      // Test automatic finalFixByAuditor when maxRounds exhausted on REJECT
      await apiJson(baseUrl, '/api/agents/gpt-astra', {
        method: 'PUT',
        body: JSON.stringify({
          config: {
            cliPreset: 'generic',
            cliCommand: process.execPath,
            cliArgs: [
              '-e',
              "const d=require('fs').readFileSync(0,'utf8');if(d.includes('审计官亲自修改收尾')){console.log('AUDITOR_FIXED_ALL_ISSUES');}else{console.log('[VERDICT: REJECT]\\nNeeds final fix');}",
            ],
            cliInputMode: 'stdin',
          },
        }),
      });
      const autoFixStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'dev-audit-loop',
          input: 'test auto finalFixByAuditor',
          maxRoundsOverride: 2,
          finalFixByAuditor: true,
        }),
      });
      const autoFixRun = await waitForRunEnd(baseUrl, autoFixStart.data.run.id);
      assert.equal(autoFixRun.status, 'completed', 'finalFixByAuditor should complete run via auditor fix');
      assert.equal(autoFixRun.currentStepId, 'auditor-fix');
      assert.ok(autoFixRun.finalOutput.includes('AUDITOR_FIXED_ALL_ISSUES'));
      assert.ok(Boolean(autoFixRun.workspaceDir), 'Work run must auto-allocate and persist workspaceDir');

      // Test manual takeover action='auditor_fix' on a review_failed run
      const manualRfStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'dev-audit-loop',
          input: 'test manual auditor_fix takeover',
          maxRoundsOverride: 1,
        }),
      });
      const manualRfRun = await waitForRunEnd(baseUrl, manualRfStart.data.run.id);
      assert.equal(manualRfRun.status, 'review_failed');
      const auditorTakeoverRes = await apiJson(baseUrl, `/api/runs/${manualRfRun.id}/takeover`, {
        method: 'POST',
        body: JSON.stringify({ action: 'auditor_fix', note: '由审计模型亲自修改收尾' }),
      });
      assert.equal(auditorTakeoverRes.status, 200);
      const afterAuditorFix = await waitForRunEnd(baseUrl, manualRfRun.id);
      assert.equal(afterAuditorFix.status, 'completed');
      assert.ok(afterAuditorFix.finalOutput.includes('AUDITOR_FIXED_ALL_ISSUES'));

      console.log('[test] PASS: Audit format retry, review_failed, force-approve, auto & manual auditor_fix');
    }

    // 4. folder_bridge + web_bridge REJECT Round 1 -> Rework -> APPROVE Round 2
    {
      const bridgeFolder = path.join(tempDataDir, 'custom-folder-bridge');
      await apiJson(baseUrl, '/api/agents/deepseek-fish', {
        method: 'PUT',
        body: JSON.stringify({
          adapter: 'folder_bridge',
          config: { folderDir: bridgeFolder },
        }),
      });
      await apiJson(baseUrl, '/api/agents/gpt-astra', {
        method: 'PUT',
        body: JSON.stringify({
          adapter: 'web_bridge',
        }),
      });

      const wsUrl = `${baseUrl.replace(/^http/, 'ws')}/ws/bridge`;
      const bridgeWs = new WebSocket(wsUrl);
      await new Promise((resolve, reject) => {
        bridgeWs.once('open', resolve);
        bridgeWs.once('error', reject);
      });

      let auditRound = 0;
      bridgeWs.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.type === 'dispatch') {
          auditRound += 1;
          if (auditRound === 1) {
            bridgeWs.send(
              JSON.stringify({
                type: 'result',
                taskId: msg.taskId,
                content: '[VERDICT: REJECT]\n缺少边界空值检查，请补充。',
              })
            );
          } else {
            assert.ok(msg.prompt.includes('已补充空值检查'));
            bridgeWs.send(
              JSON.stringify({
                type: 'result',
                taskId: msg.taskId,
                content: '[VERDICT: APPROVE]\n修复完整，审计通过。',
              })
            );
          }
        }
      });

      bridgeWs.send(
        JSON.stringify({
          type: 'register',
          agentId: 'gpt-astra',
          meta: { url: 'https://chatgpt.com/codex' },
        })
      );

      const inboxDir = path.join(bridgeFolder, 'deepseek-fish', 'inbox');
      const outboxDir = path.join(bridgeFolder, 'deepseek-fish', 'outbox');
      const handledFiles = new Set();
      let devRound = 0;
      const folderWatcher = setInterval(() => {
        if (!fs.existsSync(inboxDir)) return;
        for (const file of fs.readdirSync(inboxDir)) {
          if (!file.endsWith('.md') || handledFiles.has(file)) continue;
          handledFiles.add(file);
          devRound += 1;
          fs.mkdirSync(outboxDir, { recursive: true });
          const text = fs.readFileSync(path.join(inboxDir, file), 'utf8');
          if (devRound === 1) {
            fs.writeFileSync(path.join(outboxDir, file), '初版实现代码（尚未处理空值）', 'utf8');
          } else {
            assert.ok(text.includes('缺少边界空值检查'));
            fs.writeFileSync(path.join(outboxDir, file), '已补充空值检查的最终实现', 'utf8');
          }
        }
      }, 100);

      const startRes = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'dev-audit-loop',
          input: '实现安全解析函数',
          maxRoundsOverride: 3,
        }),
      });
      const finalRun = await waitForRunEnd(baseUrl, startRes.data.run.id);
      clearInterval(folderWatcher);
      bridgeWs.close();

      assert.equal(finalRun.status, 'completed');
      assert.equal(finalRun.round, 2);
      assert.ok(finalRun.finalOutput.includes('[VERDICT: APPROVE]'));
      console.log('[test] PASS: folder_bridge + web_bridge REJECT -> Rework -> APPROVE loop');
    }

    // 5. MCP Streamable HTTP & --mcp-stdio
    {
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
      console.log('[test] PASS: MCP Streamable HTTP & --mcp-stdio');
    }

    // 5b. V2 P0 Features: Projects CRUD, PATCH Run Meta, Read-Only Code Review, Retry, Safe Web Preview
    {
      const demoProjDir = path.join(tempDataDir, 'demo-web-project');
      const createProj = await apiJson(baseUrl, '/api/projects', {
        method: 'POST',
        body: JSON.stringify({
          name: '扫雷演示项目',
          path: demoProjDir,
          description: 'V2 P0 集成测试项目',
          createDir: true,
        }),
      });
      assert.equal(createProj.status, 200);
      assert.ok(fs.existsSync(demoProjDir), 'createDir=true should create directory');
      fs.writeFileSync(path.join(demoProjDir, 'index.html'), '<!doctype html><h1>Minesweeper Demo</h1>', 'utf8');
      fs.writeFileSync(path.join(demoProjDir, 'app.js'), 'export function check() { return true; }\n', 'utf8');
      fs.writeFileSync(path.join(demoProjDir, 'blocked.exe'), 'MZ_FAKE', 'utf8');

      // Pin project and verify list
      const pinProj = await apiJson(baseUrl, `/api/projects/${createProj.data.project.id}`, {
        method: 'PUT',
        body: JSON.stringify({ pinned: true }),
      });
      assert.equal(pinProj.status, 200);
      assert.equal(pinProj.data.project.pinned, true);

      // Run metadata PATCH (rename/pin/archive)
      const patchRun = await apiJson(baseUrl, '/api/runs/run_3a26ed1c3318', {
        method: 'PATCH',
        body: JSON.stringify({ title: '扫雷网页版（历史超时）', pinned: true }),
      });
      assert.equal(patchRun.status, 200);
      assert.equal(patchRun.data.run.title, '扫雷网页版（历史超时）');
      assert.equal(patchRun.data.run.pinned, true);

      // P0 Read-Only Code Review pipeline with mock reviewer
      await apiJson(baseUrl, '/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          id: 'mock-reviewer',
          name: 'Mock ReadOnly Reviewer',
          role: '代码审计员',
          adapter: 'cli',
          systemPrompt: '',
          config: {
            cliPreset: 'generic',
            cliCommand: process.execPath,
            cliArgs: [
              '-e',
              `console.log("## 总体评估\\n发现两处问题。\\n\\n## 问题清单\\n- [高危] app.js:1 缺少输入校验\\n  修复建议：补充参数类型检查\\n- [建议] index.html:1 建议补充 viewport 元标签\\n  修复建议：添加 meta viewport");`,
            ],
            cliInputMode: 'stdin',
          },
        }),
      });
      const beforeMtime = fs.statSync(path.join(demoProjDir, 'app.js')).mtimeMs;
      const reviewStart = await apiJson(baseUrl, '/api/runs', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: 'code-review-only',
          collabMode: 'code_review',
          reviewScope: 'project',
          input: '检查项目代码安全性与规范',
          workspaceDir: demoProjDir,
          roleAssignments: { reviewer: 'mock-reviewer' },
        }),
      });
      assert.equal(reviewStart.status, 201);
      const reviewRun = await waitForRunEnd(baseUrl, reviewStart.data.run.id);
      assert.equal(reviewRun.status, 'completed');
      assert.equal(reviewRun.collabMode, 'code_review');
      assert.ok(
        Array.isArray(reviewRun.delivery?.reviewIssues) && reviewRun.delivery.reviewIssues.length >= 2,
        `Expected >= 2 parsed review issues, got: ${JSON.stringify(reviewRun.delivery?.reviewIssues)}`
      );
      assert.equal(fs.statSync(path.join(demoProjDir, 'app.js')).mtimeMs, beforeMtime, 'Read-only review must not modify files');

      // Workspace endpoint & Safe Local Static Preview + Traversal/Binary Blocking
      const wsInfo = await apiJson(baseUrl, `/api/runs/${reviewRun.id}/workspace`);
      assert.equal(wsInfo.status, 200);
      assert.equal(wsInfo.data.exists, true);
      assert.equal(wsInfo.data.previewEntry, 'index.html');

      const previewOk = await fetch(`${baseUrl}/preview/${reviewRun.id}/index.html`);
      assert.equal(previewOk.status, 200);
      const previewHtml = await previewOk.text();
      assert.ok(previewHtml.includes('Minesweeper Demo'));

      const previewBlockedExe = await fetch(`${baseUrl}/preview/${reviewRun.id}/blocked.exe`);
      assert.equal(previewBlockedExe.status, 403, 'Preview must block .exe files');

      const previewTraversal = await fetch(`${baseUrl}/preview/${reviewRun.id}/..%2f..%2fpackage.json`);
      assert.equal(previewTraversal.status, 403, 'Preview must block path traversal');

      // Retry failed historical run with overrideAgentId
      const retryRes = await apiJson(baseUrl, '/api/runs/run_3a26ed1c3318/retry', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'extend_timeout',
          timeoutSec: 900,
          overrideAgentId: 'cli-worker',
          workspaceDir: demoProjDir,
        }),
      });
      assert.equal(retryRes.status, 201);
      assert.equal(retryRes.data.run.sourceRunId, 'run_3a26ed1c3318');
      await apiJson(baseUrl, `/api/runs/${retryRes.data.run.id}/abort`, { method: 'POST', body: '{}' });

      console.log('[test] PASS: Projects CRUD, Run PATCH, Read-Only Code Review, Retry, and Safe Web Preview');
    }
  } finally {
    hubProc.kill();
  }

  // 6. Standalone built V2 binary (.exe) smoke test & V1 preservation check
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
    const htmlRes = await fetch(`${exeBaseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('多 AI 协作工作台'), 'V2 HTML shell should be served');

    const appJsRes = await fetch(`${exeBaseUrl}/app.js`);
    assert.equal(appJsRes.status, 200);
    const appJs = await appJsRes.text();
    assert.ok(appJs.includes('今天想让 AI 团队完成什么？'), 'V2 home workbench copy should be embedded');

    const stateRes = await fetch(`${exeBaseUrl}/api/state`);
    const stateJson = await stateRes.json();
    const fish = stateJson.agents.find((a) => a.id === 'deepseek-fish');
    const astra = stateJson.agents.find((a) => a.id === 'gpt-astra');
    assert.equal(fish.adapter, 'cli', 'Fresh .exe run should auto-seed deepseek-fish as native cli');
    assert.equal(fish.config.cliPreset, 'dsh');
    assert.equal(astra.adapter, 'cli', 'Fresh .exe run should auto-seed gpt-astra as native cli');
    assert.equal(astra.config.cliPreset, 'codex');
    assert.equal(astra.config.codexSandbox, 'read-only');

    console.log(`[test] PASS: Standalone V2 binary (${exeName}) auto-seeds native DSH + Codex CLI and serves V2 UI`);
  } finally {
    exeProc.kill();
    try {
      fs.rmSync(tempDataDir, { recursive: true, force: true });
      fs.rmSync(exeDataDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup locks
    }
  }

  console.log('\nALL INTEGRATION TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('[test] FAILED:', err);
  process.exit(1);
});
