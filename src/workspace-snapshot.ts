import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FileChangeSummary } from './types';

export interface WorkspaceFileEntry {
  relPath: string;
  size: number;
  mtimeMs: number;
  sha256: string;
  sampleText?: string;
}

export type WorkspaceSnapshotMap = Record<string, WorkspaceFileEntry>;

export interface WorkspaceSnapshot {
  rootDir: string;
  files: WorkspaceSnapshotMap;
  isGitRepo: boolean;
  gitDirtyPaths: string[];
  capturedAt: string;
}

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'backups',
  '.npm-cache',
  '.next',
  '__pycache__',
  '.cache',
  'coverage',
]);

const TEXT_EXT_RE =
  /\.(html?|css|scss|less|js|mjs|cjs|ts|tsx|jsx|json|md|txt|py|go|rs|java|c|cc|cpp|h|hpp|toml|ya?ml|sql|sh|xml|svg|vue|svelte)$/i;

function execGit(cwd: string, args: string[], timeoutMs = 6000): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    try {
      execFile(
        'git',
        args,
        { cwd, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
        (err, stdout) => {
          if (err) {
            resolve({ code: 1, stdout: '' });
            return;
          }
          resolve({ code: 0, stdout: stdout || '' });
        }
      );
    } catch {
      resolve({ code: 1, stdout: '' });
    }
  });
}

function hashFile(fullPath: string, size: number, mtimeMs: number): string {
  const maxHashBytes = 5 * 1024 * 1024;
  if (size > maxHashBytes) {
    return `large:${size}:${Math.round(mtimeMs)}`;
  }
  try {
    const buf = fs.readFileSync(fullPath);
    return crypto.createHash('sha256').update(buf).digest('hex');
  } catch {
    return `err:${size}:${Math.round(mtimeMs)}`;
  }
}

export async function captureWorkspaceSnapshot(rootDir?: string): Promise<WorkspaceSnapshot> {
  const capturedAt = new Date().toISOString();
  const dir = rootDir?.trim() ? path.resolve(rootDir.trim()) : '';
  if (!dir || !fs.existsSync(dir)) {
    return { rootDir: dir, files: {}, isGitRepo: false, gitDirtyPaths: [], capturedAt };
  }

  const files: WorkspaceSnapshotMap = {};
  const skipDist = path.basename(dir).toLowerCase() !== 'dist';
  let fileCount = 0;
  let cachedTextBytes = 0;
  const maxFiles = 1500;
  const maxSampleBytes = 48 * 1024;
  const maxTotalSampleBytes = 512 * 1024;

  const walk = (cur: string, depth: number) => {
    if (depth > 6 || fileCount >= maxFiles) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (fileCount >= maxFiles) break;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        if (skipDist && entry.name === 'dist') continue;
        walk(path.join(cur, entry.name), depth + 1);
      } else if (entry.isFile()) {
        const full = path.join(cur, entry.name);
        const relPath = path.relative(dir, full).replace(/\\/g, '/');
        try {
          const st = fs.statSync(full);
          const sha256 = hashFile(full, st.size, st.mtimeMs);
          let sampleText: string | undefined;
          if (
            TEXT_EXT_RE.test(entry.name) &&
            st.size <= maxSampleBytes &&
            cachedTextBytes + st.size <= maxTotalSampleBytes
          ) {
            try {
              sampleText = fs.readFileSync(full, 'utf8');
              cachedTextBytes += Buffer.byteLength(sampleText, 'utf8');
            } catch {
              // Ignore unreadable text file
            }
          }
          files[relPath] = {
            relPath,
            size: st.size,
            mtimeMs: st.mtimeMs,
            sha256,
            sampleText,
          };
          fileCount += 1;
        } catch {
          // Ignore disappeared/locked file
        }
      }
    }
  };

  walk(dir, 0);

  let isGitRepo = false;
  const gitDirtyPaths: string[] = [];
  const gitStatus = await execGit(dir, ['status', '--porcelain']);
  if (gitStatus.code === 0) {
    isGitRepo = true;
    for (const rawLine of gitStatus.stdout.split(/\r?\n/)) {
      const line = rawLine.trimEnd();
      if (!line) continue;
      let rel = line.slice(3).trim();
      if (rel.includes(' -> ')) {
        rel = rel.split(' -> ').pop()?.trim() || rel;
      }
      rel = rel.replace(/^"(.*)"$/, '$1').replace(/\\/g, '/');
      if (rel) gitDirtyPaths.push(rel);
    }
  }

  return { rootDir: dir, files, isGitRepo, gitDirtyPaths, capturedAt };
}

function buildTextLineDiff(relPath: string, beforeText: string | undefined, afterText: string | undefined): string {
  const before = (beforeText ?? '').split(/\r?\n/);
  const after = (afterText ?? '').split(/\r?\n/);
  const maxLines = 180;
  const out: string[] = [`--- a/${relPath}`, `+++ b/${relPath}`];

  // Compact diff showing changed region
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) {
    start += 1;
  }
  let endB = before.length - 1;
  let endA = after.length - 1;
  while (endB >= start && endA >= start && before[endB] === after[endA]) {
    endB -= 1;
    endA -= 1;
  }

  out.push(`@@ -${start + 1},${Math.max(0, endB - start + 1)} +${start + 1},${Math.max(0, endA - start + 1)} @@`);
  let emitted = 0;
  for (let i = start; i <= endB && emitted < maxLines; i += 1) {
    out.push(`-${before[i]}`);
    emitted += 1;
  }
  for (let i = start; i <= endA && emitted < maxLines; i += 1) {
    out.push(`+${after[i]}`);
    emitted += 1;
  }
  if (emitted >= maxLines) {
    out.push('... [file diff truncated]');
  }
  return out.join('\n');
}

export async function diffWorkspaceSnapshots(
  baseline: WorkspaceSnapshot,
  current: WorkspaceSnapshot,
  includeDiffText = true
): Promise<{
  fileChanges: FileChangeSummary;
  changedFiles: string[];
  diffText: string;
}> {
  const added: string[] = [];
  const modified: string[] = [];
  const deleted: string[] = [];

  const allPaths = new Set([...Object.keys(baseline.files), ...Object.keys(current.files)]);
  for (const relPath of Array.from(allPaths).sort()) {
    const b = baseline.files[relPath];
    const c = current.files[relPath];
    if (!b && c) {
      added.push(relPath);
    } else if (b && !c) {
      deleted.push(relPath);
    } else if (b && c && b.sha256 !== c.sha256) {
      modified.push(relPath);
    }
  }

  const modifiedSet = new Set(modified);
  const deletedSet = new Set(deleted);
  const preExisting: string[] = [];
  const preExistingModified: string[] = [];

  if (baseline.isGitRepo && baseline.gitDirtyPaths.length > 0) {
    for (const dirtyPath of baseline.gitDirtyPaths) {
      if (modifiedSet.has(dirtyPath)) {
        preExistingModified.push(dirtyPath);
      } else if (!deletedSet.has(dirtyPath)) {
        preExisting.push(dirtyPath);
      }
    }
  }

  const changedFiles = [...added, ...modified, ...deleted];
  const fileChanges: FileChangeSummary = {
    added,
    modified,
    deleted,
    preExisting,
    preExistingModified,
    totalProjectFiles: Object.keys(current.files).length,
    isGitRepo: current.isGitRepo,
  };

  let diffText = '';
  if (includeDiffText && current.rootDir && fs.existsSync(current.rootDir)) {
    const parts: string[] = [];
    if (current.isGitRepo) {
      const diffHead = await execGit(current.rootDir, ['diff', 'HEAD']);
      const trackedDiff =
        diffHead.code === 0 && diffHead.stdout.trim()
          ? diffHead.stdout.trim()
          : (await execGit(current.rootDir, ['diff'])).stdout.trim();
      if (trackedDiff) parts.push(trackedDiff);

      let extraBytes = 0;
      for (const rel of added) {
        const entry = current.files[rel];
        if (!entry?.sampleText) continue;
        if (extraBytes + entry.sampleText.length > 40_000) break;
        extraBytes += entry.sampleText.length;
        parts.push(`--- /dev/null\n+++ b/${rel}\n${entry.sampleText}`);
      }
    } else {
      let extraBytes = 0;
      for (const rel of added) {
        const entry = current.files[rel];
        const body = entry?.sampleText
          ? entry.sampleText
              .split(/\r?\n/)
              .slice(0, 200)
              .map((l) => `+${l}`)
              .join('\n')
          : `+(新增文件，大小 ${entry?.size ?? 0} 字节)`;
        if (extraBytes + body.length > 48_000) break;
        extraBytes += body.length;
        parts.push(`--- /dev/null\n+++ b/${rel}\n${body}`);
      }
      for (const rel of modified) {
        const b = baseline.files[rel];
        const c = current.files[rel];
        const snippet =
          b?.sampleText !== undefined || c?.sampleText !== undefined
            ? buildTextLineDiff(rel, b?.sampleText, c?.sampleText)
            : `--- a/${rel}\n+++ b/${rel}\n(文件已修改：${b?.size ?? 0}B -> ${c?.size ?? 0}B)`;
        if (extraBytes + snippet.length > 56_000) break;
        extraBytes += snippet.length;
        parts.push(snippet);
      }
      for (const rel of deleted) {
        parts.push(`--- a/${rel}\n+++ /dev/null\n-(已删除文件)`);
      }
    }

    const joined = parts.join('\n\n');
    diffText =
      joined.length > 60_000 ? `${joined.slice(0, 60_000)}\n... [diff truncated]` : joined;
  }

  return { fileChanges, changedFiles, diffText };
}
