import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const args = process.argv.slice(2);
const isFast = args.includes('--fast');
let exePath = '';
let filter = '';

for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--exe' && args[i + 1]) {
    exePath = args[++i];
  } else if (args[i].startsWith('--exe=')) {
    exePath = args[i].slice('--exe='.length);
  } else if (args[i] === '--filter' && args[i + 1]) {
    filter = args[++i].toLowerCase();
  } else if (args[i].startsWith('--filter=')) {
    filter = args[i].slice('--filter='.length).toLowerCase();
  }
}

if (!exePath) {
  const v2 = path.join(rootDir, 'dist', process.platform === 'win32' ? 'ai-combazation-v2.exe' : 'ai-combazation-v2');
  const v1 = path.join(rootDir, 'dist', process.platform === 'win32' ? 'ai-combazation.exe' : 'ai-combazation');
  if (fs.existsSync(v2)) exePath = v2;
  else if (fs.existsSync(v1)) exePath = v1;
}

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const suites = [
  { name: 'typecheck', cmd: npmCmd, args: ['run', 'typecheck'], fast: true },
  { name: 'security-scan', cmd: process.execPath, args: ['scripts/security-scan.mjs'], fast: true },
  { name: 'release-gate-security', cmd: process.execPath, args: ['tests/release-gate-security.test.mjs'], fast: true },
  { name: 'workflow-graph-corpus', cmd: process.execPath, args: ['tests/workflow-graph-corpus.test.mjs', '--seed', '20261222'], fast: true },
  { name: 'api-live-progress', cmd: process.execPath, args: ['tests/api-live-progress.test.mjs', ...(exePath ? [exePath] : [])], fast: true },
  { name: 'cross-channel-streaming', cmd: process.execPath, args: ['tests/cross-channel-streaming.test.mjs', ...(exePath ? [exePath] : [])], fast: true },
  { name: 'p22-p23-observability', cmd: process.execPath, args: ['tests/p22-p23-observability.test.mjs', ...(exePath ? [exePath] : [])], fast: true },
  { name: 'api-workspace-write', cmd: process.execPath, args: ['tests/api-workspace-write.test.mjs', ...(exePath ? [exePath] : [])], fast: true },
  { name: 'group-chat', cmd: process.execPath, args: ['tests/group-chat.test.mjs', ...(exePath ? [exePath] : [])], fast: true },
  { name: 'persona-system', cmd: process.execPath, args: ['tests/persona-system.test.mjs', ...(exePath ? [exePath] : [])], fast: true },
  { name: 'memory-scroll-and-identity', cmd: process.execPath, args: ['tests/memory-scroll-and-identity.test.mjs', ...(exePath ? [exePath] : [])], fast: true },
  { name: 'human-gate-b2', cmd: process.execPath, args: ['tests/human-gate-b2.test.mjs', ...(exePath ? [exePath] : [])], fast: false },
  { name: 'p21c-relay-canvas-claude', cmd: process.execPath, args: ['tests/p21c-relay-canvas-claude.test.mjs', ...(exePath ? [exePath] : [])], fast: false },
  { name: 'p21d-browser-e2e', cmd: process.execPath, args: ['tests/p21d-browser-e2e.test.mjs', ...(exePath ? [exePath] : [])], fast: false },
  { name: 'integration', cmd: process.execPath, args: ['tests/integration.test.mjs'], fast: false },
];

const selected = suites.filter((s) => {
  if (isFast && !s.fast) return false;
  if (filter && !s.name.toLowerCase().includes(filter)) return false;
  return true;
});

if (selected.length === 0) {
  console.error('No suites matched selection.');
  process.exit(1);
}

console.log(`Running ${selected.length} suite(s) (mode=${isFast ? 'fast' : 'full'}, exe=${exePath || 'default'})...\n`);

const results = [];
let failed = 0;

for (const suite of selected) {
  const start = Date.now();
  console.log(`>>> [${suite.name}] ${suite.cmd} ${suite.args.join(' ')}`);
  const res = spawnSync(suite.cmd, suite.args, {
    cwd: rootDir,
    stdio: 'inherit',
    shell: process.platform === 'win32' && suite.cmd.endsWith('.cmd'),
  });
  const ms = Date.now() - start;
  const ok = res.status === 0;
  if (!ok) failed += 1;
  results.push({ name: suite.name, ok, code: res.status, sec: (ms / 1000).toFixed(1) });
  console.log(`<<< [${suite.name}] ${ok ? 'PASS' : `FAIL (code ${res.status})`} (${(ms / 1000).toFixed(1)}s)\n`);
}

console.log('=== TEST SUMMARY ===');
for (const r of results) {
  console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.name.padEnd(28)} ${r.sec.padStart(6)}s`);
}
console.log(`\nTotal: ${results.length - failed}/${results.length} passed`);

process.exit(failed > 0 ? 1 : 0);
