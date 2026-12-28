import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';

const rootDir = process.cwd();
const bundlePath = path.join(rootDir, 'dist', 'bundle.cjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function waitForHubUrl(proc, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for Hub URL. Output:\n${out}`));
    }, timeoutMs);
    const onData = (chunk) => {
      const text = chunk.toString('utf8');
      out += text;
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
      reject(new Error(`Hub exited early with code ${code}. Output:\n${out}`));
    });
  });
}

async function stopProc(proc) {
  if (!proc || proc.exitCode !== null) return;
  try {
    proc.kill('SIGTERM');
  } catch {
    // ignore
  }
  await new Promise((resolve) => {
    const t = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve();
    }, 3000);
    proc.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
  });
}

function rawHttpRequest({ port, method = 'GET', reqPath = '/', headers = {} }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => {
        body += c;
      });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

function testWsUpgrade(url, origin) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers: origin ? { Origin: origin } : {} });
    const done = (result) => {
      try {
        ws.close();
      } catch {
        // ignore
      }
      resolve(result);
    };
    ws.once('open', () => done({ ok: true }));
    ws.once('unexpected-response', (_req, res) => done({ ok: false, status: res.statusCode }));
    ws.once('error', (err) => done({ ok: false, error: err.message }));
  });
}

function startMockOpenAiServer(expectedAuth) {
  return new Promise((resolve) => {
    let lastAuth = '';
    const server = http.createServer((req, res) => {
      lastAuth = String(req.headers.authorization || '');
      if (req.url?.includes('/chat/completions')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'chatcmpl-mock',
            model: 'mock-model',
            choices: [{ message: { role: 'assistant', content: 'VAULT_DECRYPT_OK' } }],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        url: `http://127.0.0.1:${addr.port}/v1`,
        getLastAuth: () => lastAuth,
        expectedAuth,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

async function runTests() {
  if (!fs.existsSync(bundlePath)) {
    throw new Error(`Missing ${bundlePath}. Run npm run build:bundle first.`);
  }

  let passed = 0;
  const test = async (name, fn) => {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  };

  // 1. Vault encryption + zero plaintext on disk + restart decrypt
  await test('CredentialVault encrypts API keys on disk and decrypts after restart', async () => {
    const dataDir = makeTempDir('comb-vault-');
    const fakeKey = 'sk-test-vault-fake-key-1234567890abcdef';
    const mock = await startMockOpenAiServer(`Bearer ${fakeKey}`);
    let proc1;
    let proc2;
    try {
      proc1 = spawn(process.execPath, [bundlePath, '--host', '127.0.0.1', '--port', '0', '--data-dir', dataDir, '--no-open'], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const url1 = await waitForHubUrl(proc1);

      // Save agent via REST
      const agentRes = await fetch(`${url1}/api/agents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'vault-test-api',
          name: 'Vault Test API',
          adapter: 'api',
          role: 'developer',
          config: {
            apiFormat: 'openai',
            apiBaseUrl: mock.url,
            apiModel: 'mock-model',
            apiKey: fakeKey,
          },
        }),
      });
      assert.equal(agentRes.status, 200);

      // Save provider via REST
      const provRes = await fetch(`${url1}/api/providers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'prov-vault-test',
          name: 'Vault Provider',
          apiFormat: 'openai',
          apiBaseUrl: mock.url,
          apiKey: fakeKey,
        }),
      });
      assert.equal(provRes.status, 200);

      const cfgRaw = fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8');
      const prefsRaw = fs.readFileSync(path.join(dataDir, 'model-prefs.json'), 'utf8');
      const vaultRaw = fs.readFileSync(path.join(dataDir, 'vault.json'), 'utf8');

      assert.ok(!cfgRaw.includes(fakeKey), 'config.json must not contain plaintext API key');
      assert.ok(!prefsRaw.includes(fakeKey), 'model-prefs.json must not contain plaintext API key');
      assert.ok(!vaultRaw.includes(fakeKey), 'vault.json must not contain plaintext API key');
      assert.ok(cfgRaw.includes('apiKeyRef'), 'config.json should contain apiKeyRef');
      assert.ok(prefsRaw.includes('apiKeyRef'), 'model-prefs.json should contain apiKeyRef');

      await stopProc(proc1);
      proc1 = null;

      // Restart against same dataDir and verify decryption works end-to-end
      proc2 = spawn(process.execPath, [bundlePath, '--host', '127.0.0.1', '--port', '0', '--data-dir', dataDir, '--no-open'], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const url2 = await waitForHubUrl(proc2);

      const testRes = await fetch(`${url2}/api/agents/vault-test-api/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'hi' }),
      });
      const testData = await testRes.json();
      assert.equal(testRes.status, 200, JSON.stringify(testData));
      assert.equal(testData.ok, true);
      assert.equal(mock.getLastAuth(), `Bearer ${fakeKey}`);
    } finally {
      await stopProc(proc1);
      await stopProc(proc2);
      await mock.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  // 2. Lossless migration from legacy plaintext config.json & model-prefs.json
  await test('Lossless migration backs up and encrypts legacy plaintext config.json and model-prefs.json', async () => {
    const dataDir = makeTempDir('comb-vault-mig-');
    const legacyKey = 'sk-test-legacy-fake-key-9876543210fedcba';
    const mock = await startMockOpenAiServer(`Bearer ${legacyKey}`);
    let proc;
    try {
      fs.writeFileSync(
        path.join(dataDir, 'config.json'),
        JSON.stringify({
          version: 3,
          agents: [
            {
              id: 'legacy-api',
              name: 'Legacy API',
              adapter: 'api',
              role: 'developer',
              enabled: true,
              config: {
                apiFormat: 'openai',
                apiBaseUrl: mock.url,
                apiModel: 'mock-model',
                apiKey: legacyKey,
              },
            },
          ],
          pipelines: [],
          projects: [],
          settings: {},
        }),
        'utf8'
      );
      fs.writeFileSync(
        path.join(dataDir, 'model-prefs.json'),
        JSON.stringify({
          version: 1,
          prefs: {},
          manualModels: [],
          providers: [
            {
              id: 'legacy-prov',
              name: 'Legacy Prov',
              apiFormat: 'openai',
              apiBaseUrl: mock.url,
              apiKey: legacyKey,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          ],
        }),
        'utf8'
      );

      proc = spawn(process.execPath, [bundlePath, '--host', '127.0.0.1', '--port', '0', '--data-dir', dataDir, '--no-open'], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const url = await waitForHubUrl(proc);

      const files = fs.readdirSync(dataDir);
      assert.ok(files.some((f) => f.startsWith('config.pre-vault.bak-')), 'Expected config pre-vault backup');
      assert.ok(files.some((f) => f.startsWith('model-prefs.pre-vault.bak-')), 'Expected model-prefs pre-vault backup');
      assert.ok(!fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8').includes(legacyKey));
      assert.ok(!fs.readFileSync(path.join(dataDir, 'model-prefs.json'), 'utf8').includes(legacyKey));

      const testRes = await fetch(`${url}/api/agents/legacy-api/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'hi' }),
      });
      assert.equal(testRes.status, 200);
      assert.equal(mock.getLastAuth(), `Bearer ${legacyKey}`);
    } finally {
      await stopProc(proc);
      await mock.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  // 3. CORS / Host / Origin / CSP / WebSocket security
  await test('Local HTTP and WebSocket security guard blocks cross-origin and invalid Host', async () => {
    const dataDir = makeTempDir('comb-sec-guard-');
    let proc;
    try {
      proc = spawn(process.execPath, [bundlePath, '--host', '127.0.0.1', '--port', '0', '--data-dir', dataDir, '--no-open'], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const url = await waitForHubUrl(proc);
      const port = Number(new URL(url).port);

      // Evil origin GET blocked
      const evilGet = await rawHttpRequest({
        port,
        reqPath: '/api/state',
        headers: { Origin: 'https://evil.example.com' },
      });
      assert.equal(evilGet.status, 403);
      assert.equal(evilGet.headers['access-control-allow-origin'], undefined);

      // Evil Host DNS rebinding blocked
      const evilHost = await rawHttpRequest({
        port,
        reqPath: '/api/state',
        headers: { Host: `attacker.evil:${port}` },
      });
      assert.equal(evilHost.status, 403);

      // Same-origin local allowed + exact ACAO + security headers
      const sameOrigin = `http://127.0.0.1:${port}`;
      const okGet = await rawHttpRequest({
        port,
        reqPath: '/api/state',
        headers: { Origin: sameOrigin },
      });
      assert.equal(okGet.status, 200);
      assert.equal(okGet.headers['access-control-allow-origin'], sameOrigin);
      assert.equal(okGet.headers['x-content-type-options'], 'nosniff');
      assert.equal(okGet.headers['x-frame-options'], 'SAMEORIGIN');

      // HTML root has CSP
      const htmlRes = await rawHttpRequest({ port, reqPath: '/' });
      assert.equal(htmlRes.status, 200);
      assert.ok(String(htmlRes.headers['content-security-policy'] || '').includes("default-src 'self'"));

      // WebSocket /ws/ui blocks evil origin, allows same origin
      const uiEvil = await testWsUpgrade(`ws://127.0.0.1:${port}/ws/ui`, 'https://evil.example.com');
      assert.equal(uiEvil.ok, false);
      const uiOk = await testWsUpgrade(`ws://127.0.0.1:${port}/ws/ui`, sameOrigin);
      assert.equal(uiOk.ok, true);

      // WebSocket /ws/bridge blocks evil origin, allows trusted bridge host
      const bridgeEvil = await testWsUpgrade(`ws://127.0.0.1:${port}/ws/bridge`, 'https://evil.example.com');
      assert.equal(bridgeEvil.ok, false);
      const bridgeOk = await testWsUpgrade(`ws://127.0.0.1:${port}/ws/bridge`, 'https://chat.deepseek.com');
      assert.equal(bridgeOk.ok, true);
    } finally {
      await stopProc(proc);
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  // 4. Per-room group chat migration & isolation
  await test('GroupChatManager migrates legacy chat-rooms.json into per-room files safely', async () => {
    const dataDir = makeTempDir('comb-chat-mig-');
    let proc;
    try {
      const legacyRooms = [
        {
          id: 'room-alpha',
          name: 'Alpha Room',
          topic: 'Topic A',
          vibe: 'casual',
          userNickname: 'Tester',
          memberIds: ['gpt-astra', 'deepseek-fish'],
          burstLimit: 4,
          messages: [],
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
        {
          id: 'room-beta',
          name: 'Beta Room',
          topic: 'Topic B',
          vibe: 'casual',
          userNickname: 'Tester',
          memberIds: ['gpt-astra', 'deepseek-fish'],
          burstLimit: 4,
          messages: [],
          createdAt: '2026-12-02T00:00:00.000Z',
          updatedAt: '2026-12-02T00:00:00.000Z',
        },
      ];
      fs.writeFileSync(path.join(dataDir, 'chat-rooms.json'), JSON.stringify(legacyRooms, null, 2), 'utf8');

      proc = spawn(process.execPath, [bundlePath, '--host', '127.0.0.1', '--port', '0', '--data-dir', dataDir, '--no-open'], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const url = await waitForHubUrl(proc);

      const listRes = await fetch(`${url}/api/chat/rooms`);
      const listData = await listRes.json();
      assert.equal(listRes.status, 200);
      assert.equal(listData.rooms.length, 2);
      assert.ok(fs.existsSync(path.join(dataDir, 'chat-rooms', 'room-alpha.json')));
      assert.ok(fs.existsSync(path.join(dataDir, 'chat-rooms', 'room-beta.json')));
      assert.ok(!fs.existsSync(path.join(dataDir, 'chat-rooms.json')));
      assert.ok(fs.readdirSync(dataDir).some((f) => f.startsWith('chat-rooms.legacy.bak-')));
    } finally {
      await stopProc(proc);
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  // 5. Observability endpoints & zero secret leakage
  await test('Observability usage and redacted diagnostics endpoints respond cleanly without leaking secrets', async () => {
    const dataDir = makeTempDir('comb-obs-');
    const fakeKey = 'sk-test-obs-secret-key-1234567890abcdef';
    let proc;
    try {
      proc = spawn(process.execPath, [bundlePath, '--host', '127.0.0.1', '--port', '0', '--data-dir', dataDir, '--no-open'], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const url = await waitForHubUrl(proc);

      await fetch(`${url}/api/agents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'obs-api',
          name: 'Obs API',
          adapter: 'api',
          role: 'developer',
          config: {
            apiFormat: 'openai',
            apiBaseUrl: 'http://127.0.0.1:9999/v1',
            apiModel: 'gpt-4o-mini',
            apiKey: fakeKey,
          },
        }),
      });

      const usageRes = await fetch(`${url}/api/observability/usage`);
      const usageData = await usageRes.json();
      assert.equal(usageRes.status, 200);
      assert.equal(typeof usageData.totals.totalRuns, 'number');
      assert.ok(Array.isArray(usageData.byAgent));
      assert.ok(Array.isArray(usageData.byModel));
      assert.ok(Array.isArray(usageData.byPipeline));

      const diagRes = await fetch(`${url}/api/observability/diagnostics`);
      const diagText = await diagRes.text();
      assert.equal(diagRes.status, 200);
      assert.ok(!diagText.includes(fakeKey), 'diagnostics must not leak API key');
      const diagData = JSON.parse(diagText);
      assert.ok(diagData.vaultScheme);
    } finally {
      await stopProc(proc);
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  console.log(`\nrelease-gate-security: ${passed}/5 PASSED`);
}

runTests().catch((err) => {
  console.error('FAILED:', err);
  process.exit(1);
});
