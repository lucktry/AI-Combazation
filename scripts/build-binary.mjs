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
const outExe = path.join(distDir, isWin ? `${safeBase}.exe` : safeBase);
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
