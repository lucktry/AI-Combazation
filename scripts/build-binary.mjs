import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { inject } from 'postject';

const rootDir = process.cwd();
const distDir = path.join(rootDir, 'dist');
fs.mkdirSync(distDir, { recursive: true });

function parseFlagValue(argv, flagName) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === flagName && argv[i + 1]) {
      return argv[i + 1].trim();
    }
    if (argv[i].startsWith(`${flagName}=`)) {
      return argv[i].slice(flagName.length + 1).trim();
    }
  }
  return '';
}

const cliArgs = process.argv.slice(2);
const outBaseName = parseFlagValue(cliArgs, '--out-name') || 'ai-combazation';
const aiGirlsDir = parseFlagValue(cliArgs, '--ai-girls-dir') || (process.env.AI_GIRLS_ATLAS_DIR || '').trim();

console.log('[build] 1/5 Embedding web and bridge assets...');
const embedArgs = [path.join(rootDir, 'scripts', 'embed-assets.mjs')];
if (aiGirlsDir) {
  embedArgs.push('--ai-girls-dir', aiGirlsDir);
}
execFileSync(process.execPath, embedArgs, {
  stdio: 'inherit',
  cwd: rootDir,
});

console.log('[build] 2/5 Bundling TypeScript source with esbuild...');
const bundlePath = path.join(distDir, 'bundle.cjs');
await build({
  entryPoints: [path.join(rootDir, 'src', 'index.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  outfile: bundlePath,
  minify: false,
  sourcemap: false,
  define: {
    'process.env.AI_COMBAZATION_SEA': '"1"',
  },
});

console.log('[build] 3/5 Generating Node SEA blob...');
const blobPath = path.join(distDir, 'sea-prep.blob');
const seaConfigPath = path.join(distDir, 'sea-config.json');
fs.writeFileSync(
  seaConfigPath,
  JSON.stringify(
    {
      main: bundlePath,
      output: blobPath,
      disableExperimentalSEAWarning: true,
      useCodeCache: false,
    },
    null,
    2
  ),
  'utf8'
);

execFileSync(process.execPath, ['--experimental-sea-config', seaConfigPath], {
  stdio: 'inherit',
  cwd: rootDir,
});

console.log('[build] 4/5 Creating standalone executable and injecting SEA blob...');
const isWin = process.platform === 'win32';
const safeBase = outBaseName.replace(/\.exe$/i, '');
const ext = isWin ? '.exe' : '';
const outExe = path.join(distDir, `${safeBase}${ext}`);

function cleanupStalePrevBinaries(dir, base, binExt) {
  const prefix = `${base}.prev-`;
  let removed = 0;
  let freedBytes = 0;
  for (const name of fs.readdirSync(dir)) {
    if (!name.startsWith(prefix)) continue;
    if (binExt && !(name.endsWith(binExt) || name.endsWith(`${binExt}.sha256`))) continue;
    const fullPath = path.join(dir, name);
    try {
      const size = fs.statSync(fullPath).size;
      fs.unlinkSync(fullPath);
      removed += 1;
      freedBytes += size;
    } catch (err) {
      const code = err && typeof err === 'object' ? err.code : '';
      if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
        // Still locked by a running process; leave it for the next build
        continue;
      }
      throw err;
    }
  }
  if (removed > 0) {
    console.log(
      `[build] Cleaned ${removed} stale .prev- binary file(s) (${(freedBytes / (1024 * 1024)).toFixed(1)} MB freed)`
    );
  }
}

function prepareOutputBinary(targetExe, base, binExt) {
  if (!fs.existsSync(targetExe)) return;
  try {
    fs.unlinkSync(targetExe);
  } catch (err) {
    const code = err && typeof err === 'object' ? err.code : '';
    if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
      const now = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const ts = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
      const backupPath = path.join(path.dirname(targetExe), `${base}.prev-${ts}${binExt}`);
      fs.renameSync(targetExe, backupPath);
      console.log(`[build] Existing binary is in use; renamed to ${path.basename(backupPath)}`);
      return;
    }
    throw err;
  }
}

cleanupStalePrevBinaries(distDir, safeBase, ext);
prepareOutputBinary(outExe, safeBase, ext);
fs.copyFileSync(process.execPath, outExe);

if (!isWin) {
  fs.chmodSync(outExe, 0o755);
}

const blobData = fs.readFileSync(blobPath);
await inject(outExe, 'NODE_SEA_BLOB', blobData, {
  overwrite: true,
  sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
  machoSegmentName: process.platform === 'darwin' ? 'NODE_SEA' : undefined,
});

if (!isWin) {
  fs.chmodSync(outExe, 0o755);
}

console.log('[build] 5/5 Copying browser extension directory...');
const extSrc = path.join(rootDir, 'bridge', 'extension');
const extDest = path.join(distDir, 'browser-extension');
if (fs.existsSync(extSrc)) {
  fs.mkdirSync(extDest, { recursive: true });
  for (const file of fs.readdirSync(extSrc)) {
    fs.copyFileSync(path.join(extSrc, file), path.join(extDest, file));
  }
}

const stats = fs.statSync(outExe);
console.log(`[build] Success! Binary created at: ${outExe} (${(stats.size / (1024 * 1024)).toFixed(2)} MB)`);
