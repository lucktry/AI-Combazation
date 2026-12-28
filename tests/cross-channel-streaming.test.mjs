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

function startMockSseServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const url = req.url || '';
        // Anthropic SSE mock (with thinking_delta that MUST be redacted)
        if (url.includes('/v1/messages')) {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          res.write(`data: ${JSON.stringify({ type: 'message_start', message: { model: 'claude-mock', usage: { input_tokens: 42 } } })}\n\n`);
          res.write(`data: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'SECRET_ANTHROPIC_COT' } })}\n\n`);
          res.write(`data: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'HELLO_ANTH_' } })}\n\n`);
          setTimeout(() => {
            res.write(`data: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'STREAM_OK' } })}\n\n`);
            res.write(`data: ${JSON.stringify({ type: 'message_delta', usage: { output_tokens: 18 } })}\n\n`);
            res.write('data: [DONE]\n\n');
            res.end();
          }, 80);
          return;
        }
        // Gemini SSE mock (with thought: true part that MUST be redacted)
        if (url.includes('streamGenerateContent')) {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'SECRET_GEMINI_THOUGHT', thought: true }] } }] })}\n\n`);
          res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'HELLO_GEM_' }] } }] })}\n\n`);
          setTimeout(() => {
            res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'STREAM_OK' }] } }], usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 12, totalTokenCount: 42 } })}\n\n`);
            res.end();
          }, 80);
          return;
        }
        // OpenAI SSE mock for Group Chat (with <mem_tool> block that MUST be stripped in preview)
        if (url.includes('/chat/completions')) {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          res.write(`data: ${JSON.stringify({ model: 'gpt-mock', choices: [{ delta: { content: '群聊流式回复你好！' } }] })}\n\n`);
          setTimeout(() => {
            res.write(`data: ${JSON.stringify({ model: 'gpt-mock', choices: [{ delta: { content: '<mem_tool>{"op":"write","file":"general.txt","content":"SECRET_MEM_XML"}</mem_tool>' } }] })}\n\n`);
            res.write('data: [DONE]\n\n');
            res.end();
          }, 180);
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

async function run() {
  const mock = await startMockSseServer();
  const dataDir = makeTempDir('comb-xstream-');
  let proc;
  let ws;
  try {
    proc = startHub(dataDir);
    const url = await waitForHubUrl(proc);
    const wsUrl = url.replace(/^http/, 'ws') + '/ws/ui';
    const events = [];
    ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => {
      ws.once('open', res);
      ws.once('error', rej);
    });
    ws.on('message', (raw) => {
      try { events.push(JSON.parse(raw.toString('utf8'))); } catch {}
    });

    // Register Anthropic, Gemini, and two OpenAI chat agents
    for (const ag of [
      { id: 'anth-sse', name: 'Anth SSE', adapter: 'api', role: 'developer', config: { apiFormat: 'anthropic', apiBaseUrl: mock.baseUrl, apiKey: 'sk-ant-fake-test-key', model: 'claude-mock' } },
      { id: 'gem-sse', name: 'Gem SSE', adapter: 'api', role: 'developer', config: { apiFormat: 'gemini', apiBaseUrl: mock.baseUrl, apiKey: 'AIza-fake-test-key', model: 'gemini-mock' } },
      { id: 'chat-a', name: 'Chat A', adapter: 'api', role: 'developer', config: { apiFormat: 'openai', apiBaseUrl: `${mock.baseUrl}/v1`, apiKey: 'sk-fake-test-key-1', model: 'gpt-mock' } },
      { id: 'chat-b', name: 'Chat B', adapter: 'api', role: 'developer', config: { apiFormat: 'openai', apiBaseUrl: `${mock.baseUrl}/v1`, apiKey: 'sk-fake-test-key-2', model: 'gpt-mock' } },
    ]) {
      const r = await fetch(`${url}/api/agents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ag),
      });
      assert.equal(r.status, 200);
    }

    // 1. Anthropic SSE + thinking_delta redaction
    const aRes = await fetch(`${url}/api/agents/anth-sse/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'test anthropic sse' }),
    });
    const aData = await aRes.json();
    assert.equal(aRes.status, 200, JSON.stringify(aData));
    assert.equal(aData.reply, 'HELLO_ANTH_STREAM_OK');
    assert.ok(!aData.reply.includes('SECRET_ANTHROPIC_COT'));
    assert.equal(aData.metadata?.usage?.inputTokens, 42);
    assert.equal(aData.metadata?.usage?.outputTokens, 18);
    console.log('  PASS  Anthropic SSE streams, redacts thinking_delta, captures usage');

    // 2. Gemini SSE + thought: true redaction
    const gRes = await fetch(`${url}/api/agents/gem-sse/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'test gemini sse' }),
    });
    const gData = await gRes.json();
    assert.equal(gRes.status, 200, JSON.stringify(gData));
    assert.equal(gData.reply, 'HELLO_GEM_STREAM_OK');
    assert.ok(!gData.reply.includes('SECRET_GEMINI_THOUGHT'));
    assert.equal(gData.metadata?.usage?.totalTokens, 42);
    console.log('  PASS  Gemini SSE streams, redacts thought:true, captures usageMetadata');

    // 3. Group Chat chat:stream events + <mem_tool> stripped
    const roomRes = await fetch(`${url}/api/chat/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'SSE Room', memberIds: ['chat-a', 'chat-b'], burstLimit: 1 }),
    });
    const roomData = await roomRes.json();
    assert.equal(roomRes.status, 201);
    const roomId = roomData.room.id;

    await fetch(`${url}/api/chat/rooms/${encodeURIComponent(roomId)}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '@Chat A 测试流式', autoContinue: true, replyCount: 1 }),
    });

    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (events.some((e) => e.event === 'chat:stream' && e.payload?.done === true)) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    const streamEvents = events.filter((e) => e.event === 'chat:stream' && e.payload?.roomId === roomId);
    assert.ok(streamEvents.some((e) => !e.payload.done && e.payload.preview.includes('群聊流式回复你好')), 'Expected live chat:stream preview event');
    assert.ok(streamEvents.every((e) => !String(e.payload.preview || '').includes('SECRET_MEM_XML') && !String(e.payload.preview || '').includes('<mem_tool')), 'mem_tool XML must be stripped from preview');
    assert.ok(streamEvents.some((e) => e.payload.done === true), 'Expected chat:stream done=true event');
    console.log('  PASS  Group Chat emits chat:stream previews with <mem_tool> stripped');

    console.log('\ncross-channel-streaming: 3/3 PASSED');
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
