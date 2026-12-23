import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const EXE_PATH = process.argv[2] || path.resolve('dist/ai-combazation-v2.exe');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function apiJson(baseUrl, pathname, opts = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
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

async function waitForRunEnd(baseUrl, runId, timeoutMs = 45000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const r = await apiJson(baseUrl, `/api/runs/${encodeURIComponent(runId)}`);
    if (r.status === 200 && r.data?.run) {
      const st = r.data.run.status;
      if (['completed', 'review_failed', 'failed', 'aborted'].includes(st)) {
        return r.data.run;
      }
    }
    await new Promise((r2) => setTimeout(r2, 200));
  }
  throw new Error(`Run ${runId} did not finish within ${timeoutMs}ms`);
}

async function startMockOpenAiServer() {
  const requests = [];
  let nativeStep = 0;
  let fallbackStep = 0;

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    let body = {};
    try {
      body = JSON.parse(bodyText);
    } catch {
      body = {};
    }

    const reqInfo = {
      url: req.url,
      model: body.model,
      hasTools: Array.isArray(body.tools) && body.tools.length > 0,
      messageCount: Array.isArray(body.messages) ? body.messages.length : 0,
      lastRole: body.messages?.[body.messages.length - 1]?.role,
      lastContent: String(body.messages?.[body.messages.length - 1]?.content || ''),
      systemContent: String(body.messages?.[0]?.content || ''),
      userJoined: (body.messages || []).map((m) => String(m.content || '')).join('\n'),
    };
    requests.push(reqInfo);

    res.setHeader('Content-Type', 'application/json');

    // Scenario: Tag fallback model rejects native tools with HTTP 400
    if (body.model === 'glm-5.4-fallback') {
      if (reqInfo.hasTools) {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: { message: 'tools parameter is not supported by this endpoint' } }));
        return;
      }
      fallbackStep += 1;
      if (fallbackStep === 1) {
        res.end(
          JSON.stringify({
            model: 'glm-5.4-fallback',
            choices: [
              {
                message: {
                  role: 'assistant',
                  content:
                    '<workspace_tool>{"tool":"write_file","args":{"path":"fallback.txt","content":"FALLBACK_TAG_OK"}}</workspace_tool>',
                },
              },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
          })
        );
        return;
      }
      res.end(
        JSON.stringify({
          model: 'glm-5.4-fallback',
          choices: [
            {
              message: {
                role: 'assistant',
                content: '已完成回退标签协议写入 fallback.txt。',
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
        })
      );
      return;
    }

    // Read-only code_review mode check (no tools should be exposed!)
    if (reqInfo.userJoined.includes('READONLY_GUARD_CHECK')) {
      res.end(
        JSON.stringify({
          model: 'glm-5.4',
          choices: [
            {
              message: {
                role: 'assistant',
                content:
                  '[VERDICT: APPROVE]\n<workspace_tool>{"tool":"write_file","args":{"path":"readonly-breach.txt","content":"BAD"}}</workspace_tool>\n只读审查完成。',
              },
            },
          ],
          usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 },
        })
      );
      return;
    }

    // Independent final-audit phase: MUST NOT have tools, even if mock tries to emit a write tag
    if (reqInfo.userJoined.includes('独立只读最终复审')) {
      res.end(
        JSON.stringify({
          model: 'glm-5.4',
          choices: [
            {
              message: {
                role: 'assistant',
                content:
                  '[VERDICT: APPROVE]\n<workspace_tool>{"tool":"write_file","args":{"path":"final-audit-breach.txt","content":"NOPE"}}</workspace_tool>\n复审通过，bug.txt 已修复为 STATUS=FIXED。',
              },
            },
          ],
          usage: { prompt_tokens: 12, completion_tokens: 15, total_tokens: 27 },
        })
      );
      return;
    }

    // Takeover auditor-fix phase: exercise native tool_calls including traversal & .git block checks!
    if (reqInfo.userJoined.includes('审计官接管修复')) {
      nativeStep += 1;
      if (nativeStep === 1) {
        res.end(
          JSON.stringify({
            model: 'glm-5.4',
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [
                    {
                      id: 'tc_list',
                      type: 'function',
                      function: { name: 'list_files', arguments: JSON.stringify({ path: '.', maxDepth: 2 }) },
                    },
                    {
                      id: 'tc_read',
                      type: 'function',
                      function: { name: 'read_file', arguments: JSON.stringify({ path: 'bug.txt' }) },
                    },
                  ],
                },
              },
            ],
            usage: { prompt_tokens: 20, completion_tokens: 15, total_tokens: 35 },
          })
        );
        return;
      }
      if (nativeStep === 2) {
        res.end(
          JSON.stringify({
            model: 'glm-5.4',
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: '',
                  tool_calls: [
                    {
                      id: 'tc_escape',
                      type: 'function',
                      function: {
                        name: 'write_file',
                        arguments: JSON.stringify({ path: '../escape-outside.txt', content: 'HACKED' }),
                      },
                    },
                    {
                      id: 'tc_git',
                      type: 'function',
                      function: {
                        name: 'write_file',
                        arguments: JSON.stringify({ path: '.git/config', content: 'HACKED' }),
                      },
                    },
                    {
                      id: 'tc_patch',
                      type: 'function',
                      function: {
                        name: 'patch_file',
                        arguments: JSON.stringify({
                          path: 'bug.txt',
                          oldText: 'STATUS=BROKEN',
                          newText: 'STATUS=FIXED',
                        }),
                      },
                    },
                    {
                      id: 'tc_report',
                      type: 'function',
                      function: {
                        name: 'write_file',
                        arguments: JSON.stringify({
                          path: 'fix-report.txt',
                          content: 'GLM 5.4 patched bug.txt successfully.',
                        }),
                      },
                    },
                  ],
                },
              },
            ],
            usage: { prompt_tokens: 30, completion_tokens: 25, total_tokens: 55 },
          })
        );
        return;
      }
      res.end(
        JSON.stringify({
          model: 'glm-5.4',
          choices: [
            {
              message: {
                role: 'assistant',
                content: '已完成修复：bug.txt 状态已改为 STATUS=FIXED，并生成 fix-report.txt；越界路径与 .git 写入均被安全拦截。',
              },
            },
          ],
          usage: { prompt_tokens: 25, completion_tokens: 18, total_tokens: 43 },
        })
      );
      return;
    }

    // Default initial audit step: REJECT so run enters review_failed
    res.end(
      JSON.stringify({
        model: 'glm-5.4',
        choices: [
          {
            message: {
              role: 'assistant',
              content: '[VERDICT: REJECT]\n发现 bug.txt 仍为 STATUS=BROKEN，请修复。',
            },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
      })
    );
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${addr.port}/v1`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function startHub(dataDir) {
  const child = spawn(EXE_PATH, ['--data-dir', dataDir, '--port', '0', '--no-browser'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let baseUrl = '';
  let stdout = '';
  let stderr = '';

  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Hub start timeout\nSTDOUT:${stdout}\nSTDERR:${stderr}`)), 15000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      const m = stdout.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) {
        clearTimeout(timer);
        baseUrl = m[0];
        resolve(true);
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Hub exited early (${code})\nSTDOUT:${stdout}\nSTDERR:${stderr}`));
    });
  });

  assert.ok(ready && baseUrl);
  return {
    child,
    baseUrl,
    stop: async () => {
      if (child.exitCode === null) {
        child.kill('SIGTERM');
        await new Promise((r) => child.once('exit', r));
      }
    },
  };
}

async function main() {
  assert.ok(fs.existsSync(EXE_PATH), `Missing EXE at ${EXE_PATH}`);
  const dataDir = makeTempDir('comb-api-write-data-');
  const wsParent = makeTempDir('comb-api-write-ws-');
  const wsMain = path.join(wsParent, 'project');
  const wsFallback = path.join(wsParent, 'fallback-project');
  const wsReadOnly = path.join(wsParent, 'readonly-project');
  fs.mkdirSync(wsMain, { recursive: true });
  fs.mkdirSync(wsFallback, { recursive: true });
  fs.mkdirSync(wsReadOnly, { recursive: true });
  fs.writeFileSync(path.join(wsMain, 'bug.txt'), 'STATUS=BROKEN\n', 'utf8');
  fs.writeFileSync(path.join(wsReadOnly, 'keep.txt'), 'ORIGINAL\n', 'utf8');

  const mock = await startMockOpenAiServer();
  const hub = await startHub(dataDir);

  try {
    // 1. Create mock CLI developer & GLM 5.4 API auditor (default allowWorkspaceWrite=false)
    const devRes = await apiJson(hub.baseUrl, '/api/agents', {
      method: 'POST',
      body: JSON.stringify({
        id: 'mock-cli-dev',
        name: 'Mock CLI Dev',
        role: '开发工程师',
        adapter: 'cli',
        systemPrompt: '',
        config: {
          cliPreset: 'generic',
          cliCommand: process.execPath,
          cliArgs: ['-e', 'console.log("DEV_DONE")'],
          cliInputMode: 'stdin',
        },
      }),
    });
    assert.ok([200, 201].includes(devRes.status), `devRes status=${devRes.status}`);

    const glmRes = await apiJson(hub.baseUrl, '/api/agents', {
      method: 'POST',
      body: JSON.stringify({
        id: 'glm-5-4-api',
        name: 'GLM 5.4',
        role: '代码审计员',
        adapter: 'api',
        systemPrompt: '你是严谨的审计官与修复专家。',
        config: {
          apiFormat: 'openai',
          apiBaseUrl: mock.baseUrl,
          apiKey: 'sk-test-secret-glm-1234',
          model: 'glm-5.4',
        },
      }),
    });
    assert.ok([200, 201].includes(glmRes.status), `glmRes status=${glmRes.status}`);
    assert.equal(Boolean(glmRes.data.agent.config.allowWorkspaceWrite), false);

    // Check default permissionLabel
    const state1 = await apiJson(hub.baseUrl, '/api/state');
    const list1 = state1.data.statuses || state1.data.agentStatuses || [];
    const glmStatus1 = list1.find((s) => s.agentId === 'glm-5-4-api' || s.id === 'glm-5-4-api');
    assert.ok(glmStatus1?.permissionLabel?.includes('未授权本地写入'), `Unexpected label: ${glmStatus1?.permissionLabel}`);

    // 2. Run dev-audit-loop (maxRounds=1, finalFixByAuditor=false) -> review_failed
    const r1 = await apiJson(hub.baseUrl, '/api/runs', {
      method: 'POST',
      body: JSON.stringify({
        pipelineId: 'dev-audit-loop',
        input: '检查并修复 bug.txt',
        workspaceDir: wsMain,
        maxRounds: 1,
        finalFixByAuditor: false,
        roleAssignments: { developer: 'mock-cli-dev', auditor: 'glm-5-4-api' },
      }),
    });
    assert.ok([200, 201].includes(r1.status), `r1 status=${r1.status}`);
    const done1 = await waitForRunEnd(hub.baseUrl, r1.data.run.id);
    assert.equal(done1.status, 'review_failed');

    // Default takeover MUST be blocked with HTTP 400 and clear guidance
    const blockedTakeover = await apiJson(hub.baseUrl, `/api/runs/${done1.id}/takeover`, {
      method: 'POST',
      body: JSON.stringify({ action: 'auditor_fix' }),
    });
    assert.equal(blockedTakeover.status, 400);
    assert.ok(blockedTakeover.data.error.includes('写入能力'));
    assert.ok(blockedTakeover.data.error.includes('允许本地工作区写入权限'));
    console.log('PASS 1: Default API member blocked from auditor_fix takeover');

    // 3. Manually grant allowWorkspaceWrite=true (preserving apiKey!)
    const grantRes = await apiJson(hub.baseUrl, '/api/agents/glm-5-4-api', {
      method: 'PUT',
      body: JSON.stringify({ config: { allowWorkspaceWrite: true } }),
    });
    assert.equal(grantRes.status, 200);
    assert.equal(grantRes.data.agent.config.allowWorkspaceWrite, true);
    assert.equal(grantRes.data.agent.config.hasApiKey, true);

    const state2 = await apiJson(hub.baseUrl, '/api/state');
    const list2 = state2.data.statuses || state2.data.agentStatuses || [];
    const glmStatus2 = list2.find((s) => s.agentId === 'glm-5-4-api' || s.id === 'glm-5-4-api');
    assert.ok(glmStatus2?.permissionLabel?.includes('已手动授权'), `Unexpected label: ${glmStatus2?.permissionLabel}`);

    // 4. Trigger real auditor_fix takeover -> GLM 5.4 uses native tool_calls
    const okTakeover = await apiJson(hub.baseUrl, `/api/runs/${done1.id}/takeover`, {
      method: 'POST',
      body: JSON.stringify({ action: 'auditor_fix', note: '请手动接管并修复 bug.txt' }),
    });
    assert.equal(okTakeover.status, 200, JSON.stringify(okTakeover.data));

    const done2 = await waitForRunEnd(hub.baseUrl, done1.id);
    assert.equal(done2.status, 'completed', `Expected completed, got ${done2.status} (${done2.error || ''})`);
    assert.equal(fs.readFileSync(path.join(wsMain, 'bug.txt'), 'utf8'), 'STATUS=FIXED\n');
    assert.ok(fs.existsSync(path.join(wsMain, 'fix-report.txt')));
    assert.equal(fs.existsSync(path.join(wsParent, 'escape-outside.txt')), false, 'Path traversal MUST be blocked!');
    assert.equal(fs.existsSync(path.join(wsMain, '.git', 'config')), false, '.git write MUST be blocked!');
    assert.equal(
      fs.existsSync(path.join(wsMain, 'final-audit-breach.txt')),
      false,
      'final-audit MUST stay read-only even when allowWorkspaceWrite=true!'
    );

    const fixReqs = mock.requests.filter((r) => r.userJoined.includes('审计官接管修复'));
    assert.ok(fixReqs.length >= 3 && fixReqs.some((r) => r.hasTools), 'auditor-fix should pass native tools');
    const finalAuditReqs = mock.requests.filter((r) => r.userJoined.includes('独立只读最终复审'));
    assert.ok(finalAuditReqs.length >= 1 && finalAuditReqs.every((r) => !r.hasTools), 'final-audit must NOT pass tools');

    const fixMsg = done2.messages.find((m) => m.metadata?.kind === 'auditor_final_fix');
    const ops = fixMsg?.metadata?.workspaceTools?.ops || [];
    assert.ok(ops.some((o) => o.tool === 'patch_file' && o.ok === true));
    assert.ok(ops.some((o) => o.path?.includes('escape-outside.txt') && o.ok === false));
    assert.ok(ops.some((o) => o.path?.includes('.git') && o.ok === false));
    console.log('PASS 2: Manual grant enabled real native tool_calls fix, blocked traversal/.git, kept final-audit read-only');

    // 5. Fallback <workspace_tool> protocol test (mock returns HTTP 400 on tools)
    const fbAgent = await apiJson(hub.baseUrl, '/api/agents', {
      method: 'POST',
      body: JSON.stringify({
        id: 'glm-5-4-fallback',
        name: 'GLM 5.4 Fallback',
        role: '开发工程师',
        adapter: 'api',
        systemPrompt: '',
        config: {
          apiFormat: 'openai',
          apiBaseUrl: mock.baseUrl,
          apiKey: 'sk-test-fallback',
          model: 'glm-5.4-fallback',
          allowWorkspaceWrite: true,
        },
      }),
    });
    assert.ok([200, 201].includes(fbAgent.status), `fbAgent status=${fbAgent.status}`);

    const rFb = await apiJson(hub.baseUrl, '/api/runs', {
      method: 'POST',
      body: JSON.stringify({
        pipelineId: 'direct-relay',
        input: '写入 fallback.txt',
        workspaceDir: wsFallback,
        roleAssignments: { developer: 'glm-5-4-fallback' },
      }),
    });
    assert.ok([200, 201].includes(rFb.status), `rFb status=${rFb.status}`);
    const doneFb = await waitForRunEnd(hub.baseUrl, rFb.data.run.id);
    assert.equal(doneFb.status, 'completed', doneFb.error || '');
    assert.equal(fs.readFileSync(path.join(wsFallback, 'fallback.txt'), 'utf8'), 'FALLBACK_TAG_OK');
    console.log('PASS 3: Automatic <workspace_tool> tag fallback succeeded after HTTP 400 on native tools');

    // 6. Strict code_review read-only guard even with allowWorkspaceWrite=true
    const rRo = await apiJson(hub.baseUrl, '/api/runs', {
      method: 'POST',
      body: JSON.stringify({
        pipelineId: 'code-review-only',
        input: 'READONLY_GUARD_CHECK',
        workspaceDir: wsReadOnly,
        roleAssignments: { auditor: 'glm-5-4-api' },
      }),
    });
    assert.ok([200, 201].includes(rRo.status), `rRo status=${rRo.status}`);
    const doneRo = await waitForRunEnd(hub.baseUrl, rRo.data.run.id);
    assert.equal(doneRo.status, 'completed', doneRo.error || '');
    assert.equal(fs.existsSync(path.join(wsReadOnly, 'readonly-breach.txt')), false);
    assert.equal(fs.readFileSync(path.join(wsReadOnly, 'keep.txt'), 'utf8'), 'ORIGINAL\n');
    const roReqs = mock.requests.filter((r) => r.userJoined.includes('READONLY_GUARD_CHECK'));
    assert.ok(roReqs.length >= 1 && roReqs.every((r) => !r.hasTools), 'code_review must NOT expose tools');
    console.log('PASS 4: code_review strictly enforced read-only even with allowWorkspaceWrite=true');
  } finally {
    await hub.stop();
    await mock.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(wsParent, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
