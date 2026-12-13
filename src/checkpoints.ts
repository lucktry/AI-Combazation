import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { CheckpointMeta, CheckpointRestorePreview } from './types';
import {
  captureWorkspaceSnapshot,
  type WorkspaceSnapshot,
} from './workspace-snapshot';

interface CheckpointFileEntry {
  relPath: string;
  size: number;
  mtimeMs: number;
  sha256: string;
  stored: boolean;
}

interface CheckpointManifest {
  meta: CheckpointMeta;
  workspaceDir: string;
  files: Record<string, CheckpointFileEntry>;
}

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_BYTES = 40 * 1024 * 1024;
const MAX_STORED_FILES = 600;
const TEXT_EXT_RE =
  /\.(html?|css|scss|less|js|mjs|cjs|ts|tsx|jsx|json|md|txt|py|go|rs|java|c|cc|cpp|h|hpp|toml|ya?ml|sql|sh|xml|svg|vue|svelte)$/i;

function checkpointRootDir(dataDir: string, runId: string, cpId: string): string {
  return path.join(dataDir, 'checkpoints', runId, cpId);
}

function safeResolveChild(rootDir: string, relPath: string): string | null {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..')) return null;
  const target = path.resolve(rootDir, normalized);
  const resolvedRoot = path.resolve(rootDir);
  if (
    target !== resolvedRoot &&
    !target.startsWith(`${resolvedRoot}${path.sep}`)
  ) {
    return null;
  }
  return target;
}

function readManifest(
  dataDir: string,
  runId: string,
  cpId: string
): CheckpointManifest | null {
  const manifestPath = path.join(
    checkpointRootDir(dataDir, runId, cpId),
    'manifest.json'
  );
  if (!fs.existsSync(manifestPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as CheckpointManifest;
  } catch {
    return null;
  }
}

export async function createWorkspaceCheckpoint(params: {
  dataDir: string;
  runId: string;
  workspaceDir?: string;
  label: string;
  stage: CheckpointMeta['stage'];
  round: number;
  summary?: string;
  snapshot?: WorkspaceSnapshot;
}): Promise<CheckpointMeta | null> {
  const dir = params.workspaceDir?.trim()
    ? path.resolve(params.workspaceDir.trim())
    : '';
  if (!dir || !fs.existsSync(dir)) return null;

  const snap = params.snapshot || (await captureWorkspaceSnapshot(dir));
  const cpId = `cp_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const cpRoot = checkpointRootDir(params.dataDir, params.runId, cpId);
  const filesRoot = path.join(cpRoot, 'files');
  fs.mkdirSync(filesRoot, { recursive: true });

  const manifestFiles: Record<string, CheckpointFileEntry> = {};
  let storedCount = 0;
  let totalBytes = 0;

  for (const [relPath, entry] of Object.entries(snap.files)) {
    const srcFull = safeResolveChild(dir, relPath);
    if (!srcFull || !fs.existsSync(srcFull)) continue;
    let stored = false;
    if (
      storedCount < MAX_STORED_FILES &&
      entry.size <= MAX_FILE_BYTES &&
      totalBytes + entry.size <= MAX_TOTAL_BYTES
    ) {
      const destFull = safeResolveChild(filesRoot, relPath);
      if (destFull) {
        try {
          fs.mkdirSync(path.dirname(destFull), { recursive: true });
          fs.copyFileSync(srcFull, destFull);
          stored = true;
          storedCount += 1;
          totalBytes += entry.size;
        } catch {
          stored = false;
        }
      }
    }
    manifestFiles[relPath] = {
      relPath,
      size: entry.size,
      mtimeMs: entry.mtimeMs,
      sha256: entry.sha256,
      stored,
    };
  }

  const meta: CheckpointMeta = {
    id: cpId,
    runId: params.runId,
    label: params.label,
    stage: params.stage,
    round: params.round,
    createdAt: new Date().toISOString(),
    fileCount: Object.keys(manifestFiles).length,
    totalBytes,
    isGitRepo: snap.isGitRepo,
    preExistingDirtyFiles: [...snap.gitDirtyPaths],
    summary: params.summary,
  };

  const manifest: CheckpointManifest = {
    meta,
    workspaceDir: dir,
    files: manifestFiles,
  };
  fs.writeFileSync(
    path.join(cpRoot, 'manifest.json'),
    JSON.stringify(manifest, null, 2),
    'utf8'
  );

  return meta;
}

export async function previewCheckpointRestore(params: {
  dataDir: string;
  runId: string;
  cpId: string;
  workspaceDir: string;
  runChangedFiles?: string[];
}): Promise<CheckpointRestorePreview | null> {
  const manifest = readManifest(params.dataDir, params.runId, params.cpId);
  if (!manifest) return null;

  const dir = path.resolve(params.workspaceDir);
  const current = await captureWorkspaceSnapshot(dir);
  const willRestore: string[] = [];
  const willDelete: string[] = [];
  let unchangedCount = 0;

  const cpFiles = manifest.files;
  const allPaths = new Set([
    ...Object.keys(cpFiles),
    ...Object.keys(current.files),
  ]);

  const knownRunFiles = new Set(params.runChangedFiles || []);
  const preExistingSet = new Set(manifest.meta.preExistingDirtyFiles || []);
  const cpTimeMs = Date.parse(manifest.meta.createdAt) || 0;
  const protectedPreExisting: string[] = [];
  const externalDirtyConflicts: string[] = [];

  for (const relPath of Array.from(allPaths).sort()) {
    const saved = cpFiles[relPath];
    const cur = current.files[relPath];
    if (saved && !cur) {
      willRestore.push(relPath);
    } else if (!saved && cur) {
      willDelete.push(relPath);
      if (preExistingSet.has(relPath)) {
        protectedPreExisting.push(relPath);
      } else if (knownRunFiles.size > 0 && !knownRunFiles.has(relPath)) {
        externalDirtyConflicts.push(relPath);
      }
    } else if (saved && cur) {
      if (saved.sha256 !== cur.sha256) {
        willRestore.push(relPath);
        if (preExistingSet.has(relPath)) {
          protectedPreExisting.push(relPath);
        } else if (
          cur.mtimeMs > cpTimeMs + 1500 &&
          knownRunFiles.size > 0 &&
          !knownRunFiles.has(relPath)
        ) {
          externalDirtyConflicts.push(relPath);
        }
      } else {
        unchangedCount += 1;
      }
    }
  }

  const warnings: string[] = [];
  if (protectedPreExisting.length > 0) {
    warnings.push(
      `检测到 ${protectedPreExisting.length} 个在任务前就已存在未提交修改的文件，默认会先创建“回退前自动保护快照”。`
    );
  }
  if (externalDirtyConflicts.length > 0) {
    warnings.push(
      `检测到 ${externalDirtyConflicts.length} 个可能是您手动修改的文件（${externalDirtyConflicts.slice(0, 4).join('、')}），请确认是否覆盖。`
    );
  }
  if (willDelete.length > 0) {
    warnings.push(
      `若不勾选“保留检查点之后新增的文件”，将会移除 ${willDelete.length} 个后续新增文件。`
    );
  }

  return {
    checkpoint: manifest.meta,
    willRestore,
    willDelete,
    unchangedCount,
    protectedPreExisting,
    externalDirtyConflicts,
    warnings,
  };
}

function buildCompactDiff(
  relPath: string,
  beforeText: string,
  afterText: string
): string {
  const before = beforeText.split(/\r?\n/);
  const after = afterText.split(/\r?\n/);
  let start = 0;
  while (
    start < before.length &&
    start < after.length &&
    before[start] === after[start]
  ) {
    start += 1;
  }
  let endB = before.length - 1;
  let endA = after.length - 1;
  while (endB >= start && endA >= start && before[endB] === after[endA]) {
    endB -= 1;
    endA -= 1;
  }
  const out = [
    `--- checkpoint/${relPath}`,
    `+++ current/${relPath}`,
    `@@ -${start + 1},${Math.max(0, endB - start + 1)} +${start + 1},${Math.max(0, endA - start + 1)} @@`,
  ];
  let emitted = 0;
  for (let i = start; i <= endB && emitted < 160; i += 1) {
    out.push(`-${before[i]}`);
    emitted += 1;
  }
  for (let i = start; i <= endA && emitted < 160; i += 1) {
    out.push(`+${after[i]}`);
    emitted += 1;
  }
  if (emitted >= 160) out.push('... [diff truncated]');
  return out.join('\n');
}

export async function diffCheckpointWithCurrent(params: {
  dataDir: string;
  runId: string;
  cpId: string;
  workspaceDir: string;
}): Promise<{
  checkpoint: CheckpointMeta;
  changedFiles: string[];
  diffText: string;
} | null> {
  const manifest = readManifest(params.dataDir, params.runId, params.cpId);
  if (!manifest) return null;

  const dir = path.resolve(params.workspaceDir);
  const current = await captureWorkspaceSnapshot(dir);
  const filesRoot = path.join(
    checkpointRootDir(params.dataDir, params.runId, params.cpId),
    'files'
  );

  const changedFiles: string[] = [];
  const parts: string[] = [];
  let totalChars = 0;

  const allPaths = new Set([
    ...Object.keys(manifest.files),
    ...Object.keys(current.files),
  ]);

  for (const relPath of Array.from(allPaths).sort()) {
    const saved = manifest.files[relPath];
    const cur = current.files[relPath];
    if (saved && cur && saved.sha256 === cur.sha256) continue;
    changedFiles.push(relPath);
    if (totalChars > 48_000) continue;

    if (!saved && cur) {
      const body =
        cur.sampleText !== undefined
          ? cur.sampleText
              .split(/\r?\n/)
              .slice(0, 120)
              .map((l) => `+${l}`)
              .join('\n')
          : `+(检查点后新增文件，${cur.size} 字节)`;
      const chunk = `--- /dev/null\n+++ current/${relPath}\n${body}`;
      parts.push(chunk);
      totalChars += chunk.length;
    } else if (saved && !cur) {
      const chunk = `--- checkpoint/${relPath}\n+++ /dev/null\n-(检查点后已被删除)`;
      parts.push(chunk);
      totalChars += chunk.length;
    } else if (saved && cur) {
      let savedText: string | undefined;
      if (saved.stored && TEXT_EXT_RE.test(relPath) && saved.size <= 64 * 1024) {
        const storedPath = safeResolveChild(filesRoot, relPath);
        if (storedPath && fs.existsSync(storedPath)) {
          try {
            savedText = fs.readFileSync(storedPath, 'utf8');
          } catch {
            savedText = undefined;
          }
        }
      }
      const chunk =
        savedText !== undefined && cur.sampleText !== undefined
          ? buildCompactDiff(relPath, savedText, cur.sampleText)
          : `--- checkpoint/${relPath}\n+++ current/${relPath}\n(文件内容已变更：${saved.size}B -> ${cur.size}B)`;
      parts.push(chunk);
      totalChars += chunk.length;
    }
  }

  return {
    checkpoint: manifest.meta,
    changedFiles,
    diffText: parts.join('\n\n'),
  };
}

export async function restoreWorkspaceCheckpoint(params: {
  dataDir: string;
  runId: string;
  cpId: string;
  workspaceDir: string;
  preserveNewFiles?: boolean;
  preservePreExisting?: boolean;
}): Promise<{
  restoredFiles: string[];
  deletedFiles: string[];
  skippedProtectedFiles: string[];
  safetyCheckpoint: CheckpointMeta | null;
}> {
  const manifest = readManifest(params.dataDir, params.runId, params.cpId);
  if (!manifest) {
    throw new Error(`未找到检查点 ${params.cpId}`);
  }

  const dir = path.resolve(params.workspaceDir);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // Always create a safety backup before touching user files
  const safetyCheckpoint = await createWorkspaceCheckpoint({
    dataDir: params.dataDir,
    runId: params.runId,
    workspaceDir: dir,
    label: `回退至「${manifest.meta.label}」前的自动备份`,
    stage: 'pre_restore',
    round: manifest.meta.round,
    summary: `执行版本回退前自动保存的保护快照`,
  });

  const filesRoot = path.join(
    checkpointRootDir(params.dataDir, params.runId, params.cpId),
    'files'
  );
  const current = await captureWorkspaceSnapshot(dir);
  const preExistingSet = new Set(manifest.meta.preExistingDirtyFiles || []);
  const preservePreExisting = params.preservePreExisting !== false;

  const restoredFiles: string[] = [];
  const deletedFiles: string[] = [];
  const skippedProtectedFiles: string[] = [];

  for (const [relPath, saved] of Object.entries(manifest.files)) {
    const cur = current.files[relPath];
    if (cur && cur.sha256 === saved.sha256) continue;
    if (!saved.stored) {
      skippedProtectedFiles.push(relPath);
      continue;
    }
    const srcStored = safeResolveChild(filesRoot, relPath);
    const destFull = safeResolveChild(dir, relPath);
    if (!srcStored || !destFull || !fs.existsSync(srcStored)) {
      skippedProtectedFiles.push(relPath);
      continue;
    }
    fs.mkdirSync(path.dirname(destFull), { recursive: true });
    fs.copyFileSync(srcStored, destFull);
    restoredFiles.push(relPath);
  }

  if (!params.preserveNewFiles) {
    for (const relPath of Object.keys(current.files)) {
      if (manifest.files[relPath]) continue;
      if (preservePreExisting && preExistingSet.has(relPath)) {
        skippedProtectedFiles.push(relPath);
        continue;
      }
      const targetFull = safeResolveChild(dir, relPath);
      if (targetFull && fs.existsSync(targetFull)) {
        try {
          fs.unlinkSync(targetFull);
          deletedFiles.push(relPath);
        } catch {
          skippedProtectedFiles.push(relPath);
        }
      }
    }
  }

  return {
    restoredFiles,
    deletedFiles,
    skippedProtectedFiles,
    safetyCheckpoint,
  };
}
