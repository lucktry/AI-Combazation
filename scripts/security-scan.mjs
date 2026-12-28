import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();

const SCAN_TARGETS = [
  'src',
  'web',
  'scripts',
  'bridge',
  'GEMINI.md',
  '.agents',
  'README.md',
  'package.json',
];

const OPTIONAL_TARGETS = [
  'dist/bundle.cjs',
];

const SKIP_DIRS = new Set(['node_modules', '.git', 'generated']);

const SELF_FILE = path.normalize(path.join(rootDir, 'scripts', 'security-scan.mjs'));

const PATH_PATTERNS = [
  { name: 'personal-user-eva', re: /EVA-02/g },
  { name: 'personal-mklink', re: /mklink/gi },
  { name: 'personal-codex-download', re: /Codex Download/gi },
  { name: 'personal-atlas-dir', re: /ai-girls-atlas-main/gi },
  { name: 'hardcoded-h-nodejs', re: /H:\\{1,2}nodejs/gi },
  { name: 'hardcoded-i-antigravity', re: /I:\\{1,2}Antigravity/gi },
];

const SECRET_PATTERNS = [
  { name: 'openai-style-key', re: /\bsk-[A-Za-z0-9]{24,}\b/g },
  { name: 'anthropic-style-key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
  { name: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{30,}\b/g },
];

const FAKE_ALLOW_RE = /fake|mock|dummy|test|example|xxxx|0000|1234567890|placeholder|sample/i;

function walkFiles(targetRel, out) {
  const fullPath = path.join(rootDir, targetRel);
  if (!fs.existsSync(fullPath)) return;
  const stat = fs.statSync(fullPath);
  if (stat.isFile()) {
    out.push(fullPath);
    return;
  }
  if (!stat.isDirectory()) return;
  for (const entry of fs.readdirSync(fullPath, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const childRel = path.join(targetRel, entry.name);
    walkFiles(childRel, out);
  }
}

const files = [];
for (const target of SCAN_TARGETS) {
  walkFiles(target, files);
}
for (const target of OPTIONAL_TARGETS) {
  walkFiles(target, files);
}

const findings = [];

for (const filePath of files) {
  if (path.normalize(filePath) === SELF_FILE) continue;
  const ext = path.extname(filePath).toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.webp', '.exe', '.ico', '.woff', '.woff2'].includes(ext)) continue;

  let content;
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch {
    continue;
  }
  const relPath = path.relative(rootDir, filePath).replace(/\\/g, '/');
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    for (const pat of PATH_PATTERNS) {
      pat.re.lastIndex = 0;
      if (pat.re.test(line)) {
        findings.push({
          file: relPath,
          line: i + 1,
          rule: pat.name,
          snippet: line.trim().slice(0, 140),
        });
      }
    }

    for (const pat of SECRET_PATTERNS) {
      pat.re.lastIndex = 0;
      let match;
      while ((match = pat.re.exec(line)) !== null) {
        const token = match[0];
        if (FAKE_ALLOW_RE.test(token) || FAKE_ALLOW_RE.test(line)) {
          continue;
        }
        findings.push({
          file: relPath,
          line: i + 1,
          rule: pat.name,
          snippet: `${token.slice(0, 8)}***[redacted]`,
        });
      }
    }
  }
}

if (findings.length > 0) {
  console.error(`SECURITY_SCAN_FAILED (${findings.length} findings):`);
  for (const f of findings) {
    console.error(`  ${f.file}:${f.line} [${f.rule}] ${f.snippet}`);
  }
  process.exit(1);
}

console.log(`SECURITY_SCAN_OK (scanned ${files.length} files)`);
