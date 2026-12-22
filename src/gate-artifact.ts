import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditVerdict, HumanGateArtifactBasis, RunRecord } from './types';

export type GateVerifyFailureCode =
  | 'artifact_changed'
  | 'baseline_missing'
  | 'verify_error'
  | 'symlink_violation'
  | 'cap_exceeded';

export interface GateManifestEntry {
  relPath: string;
  kind: 'file' | 'dir' | 'symlink';
  size: number;
  sha256: string;
}

export interface GateBaselineManifest {
  schemaVersion: 1;
  baselineId: string;
  runId: string;
  rootDir: string;
  capturedAt: string;
  fileCount: number;
  fileDigest: string;
  entries: GateManifestEntry[];
}

export type GateCaptureResult =
  | {
      ok: true;
      rootDir: string;
      capturedAt: string;
      fileCount: number;
      fileDigest: string;
      entries: GateManifestEntry[];
    }
  | {
      ok: false;
      code: GateVerifyFailureCode;
      reason: string;
    };

export type GateVerifyResult =
  | {
      ok: true;
      fileDigest: string;
      fileCount: number;
      changedFiles: string[];
    }
  | {
      ok: false;
      code: GateVerifyFailureCode;
      reason: string;
      changedFiles?: string[];
    };

// Dedicated fail-closed skip list: MUST include `dist/`!
const GATE_SKIP_DIRS = new Set(['.git', 'node_modules', '.npm-cache', '__pycache__', '.cache']);
const MAX_GATE_FILES = 50_000;
const MAX_GATE_DEPTH = 32;

export function writeFileAtomicFsync(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  let fd: number | undefined;
  try {
    fd = fs.openSync(tmpPath, 'w');
    fs.writeFileSync(fd, content, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error during rollback
      }
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore temp cleanup error
    }
    throw err;
  }
}

export function getGateBaselinesDir(dataDir: string): string {
  return path.join(dataDir, 'baselines');
}

export function getGateBaselinePath(dataDir: string, baselineId: string): string {
  const safeId = path.basename(baselineId);
  return path.join(getGateBaselinesDir(dataDir), `${safeId}.json`);
}

function sha256FileStreamingSync(fullPath: string): string {
  const hash = crypto.createHash('sha256');
  const buf = Buffer.allocUnsafe(64 * 1024);
  const fd = fs.openSync(fullPath, 'r');
  try {
    let bytesRead = 0;
    do {
      bytesRead = fs.readSync(fd, buf, 0, buf.length, null);
      if (bytesRead > 0) {
        hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
      }
    } while (bytesRead > 0);
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function computeEntriesDigest(entries: GateManifestEntry[]): string {
  const sorted = [...entries].sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  const hash = crypto.createHash('sha256');
  for (const e of sorted) {
    hash.update(JSON.stringify([e.relPath, e.kind, e.size, e.sha256]));
    hash.update('\n');
  }
  return hash.digest('hex');
}

function isInsideRoot(realRoot: string, candidatePath: string): boolean {
  const normRoot = process.platform === 'win32' ? realRoot.toLowerCase() : realRoot;
  const normCand = process.platform === 'win32' ? candidatePath.toLowerCase() : candidatePath;
  if (normCand === normRoot) return true;
  const prefix = normRoot.endsWith(path.sep) ? normRoot : `${normRoot}${path.sep}`;
  return normCand.startsWith(prefix);
}

/**
 * Dedicated fail-closed workspace integrity capture for human_gate verification.
 * - Includes `dist/` and streams full SHA-256 for ALL regular files (no 5 MiB shortcut).
 * - Uses `lstatSync` and rejects any symlink pointing outside workspace root without reading its target.
 * - Never stores file contents.
 * - Fails closed on any I/O error, missing dir, or safety cap overflow.
 */
export function captureGateWorkspaceManifest(workspaceDir?: string): GateCaptureResult {
  const capturedAt = new Date().toISOString();
  if (!workspaceDir || !workspaceDir.trim()) {
    return {
      ok: true,
      rootDir: '',
      capturedAt,
      fileCount: 0,
      fileDigest: computeEntriesDigest([]),
      entries: [],
    };
  }
  const resolvedRoot = path.resolve(workspaceDir.trim());
  let realRoot: string;
  try {
    const st = fs.lstatSync(resolvedRoot);
    if (!st.isDirectory()) {
      return { ok: false, code: 'verify_error', reason: `工作区路径不是有效目录：${resolvedRoot}` };
    }
    realRoot = fs.realpathSync(resolvedRoot);
  } catch (err) {
    return {
      ok: false,
      code: 'verify_error',
      reason: `无法读取工作区目录（${resolvedRoot}）：${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const entries: GateManifestEntry[] = [];
  let fileCount = 0;

  const walk = (curDir: string, depth: number): { code: GateVerifyFailureCode; reason: string } | undefined => {
    if (depth > MAX_GATE_DEPTH) {
      return {
        code: 'cap_exceeded',
        reason: `工作区目录深度超过安全上限（${MAX_GATE_DEPTH}），已阻断门禁校验`,
      };
    }
    let names: string[];
    try {
      names = fs.readdirSync(curDir);
    } catch (err) {
      return {
        code: 'verify_error',
        reason: `无法列出目录 ${curDir}：${err instanceof Error ? err.message : String(err)}`,
      };
    }
    names.sort();
    for (const name of names) {
      const fullPath = path.join(curDir, name);
      const relPath = path.relative(resolvedRoot, fullPath).replace(/\\/g, '/');
      let st: fs.Stats;
      try {
        st = fs.lstatSync(fullPath);
      } catch (err) {
        return {
          code: 'verify_error',
          reason: `无法读取条目属性 ${relPath}：${err instanceof Error ? err.message : String(err)}`,
        };
      }

      if (st.isSymbolicLink()) {
        let linkTarget: string;
        try {
          linkTarget = fs.readlinkSync(fullPath);
        } catch (err) {
          return {
            code: 'verify_error',
            reason: `无法读取符号链接 ${relPath}：${err instanceof Error ? err.message : String(err)}`,
          };
        }
        const resolvedTarget = path.resolve(path.dirname(fullPath), linkTarget);
        let checkTarget = resolvedTarget;
        try {
          if (fs.existsSync(resolvedTarget)) {
            checkTarget = fs.realpathSync(resolvedTarget);
          }
        } catch {
          return {
            code: 'symlink_violation',
            reason: `符号链接「${relPath}」无法安全解析目标路径，已阻断校验`,
          };
        }
        if (!isInsideRoot(realRoot, checkTarget)) {
          return {
            code: 'symlink_violation',
            reason: `检测到指向工作区外的符号链接「${relPath}」，已拒绝读取目标并阻断门禁放行`,
          };
        }
        fileCount += 1;
        if (fileCount > MAX_GATE_FILES) {
          return {
            code: 'cap_exceeded',
            reason: `工作区条目总数超过安全上限（${MAX_GATE_FILES}），已阻断门禁校验`,
          };
        }
        entries.push({
          relPath,
          kind: 'symlink',
          size: Buffer.byteLength(linkTarget, 'utf8'),
          sha256: crypto.createHash('sha256').update(linkTarget).digest('hex'),
        });
        continue;
      }

      if (st.isDirectory()) {
        if (GATE_SKIP_DIRS.has(name)) continue;
        entries.push({
          relPath,
          kind: 'dir',
          size: 0,
          sha256: '',
        });
        const subErr = walk(fullPath, depth + 1);
        if (subErr) return subErr;
        continue;
      }

      if (st.isFile()) {
        fileCount += 1;
        if (fileCount > MAX_GATE_FILES) {
          return {
            code: 'cap_exceeded',
            reason: `工作区条目总数超过安全上限（${MAX_GATE_FILES}），已阻断门禁校验`,
          };
        }
        let digest: string;
        try {
          digest = sha256FileStreamingSync(fullPath);
        } catch (err) {
          return {
            code: 'verify_error',
            reason: `无法校验文件内容 ${relPath}：${err instanceof Error ? err.message : String(err)}`,
          };
        }
        entries.push({
          relPath,
          kind: 'file',
          size: st.size,
          sha256: digest,
        });
      }
    }
    return undefined;
  };

  const err = walk(resolvedRoot, 0);
  if (err) {
    return { ok: false, ...err };
  }

  return {
    ok: true,
    rootDir: resolvedRoot,
    capturedAt,
    fileCount,
    fileDigest: computeEntriesDigest(entries),
    entries,
  };
}

export function diffGateManifestEntries(
  before: GateManifestEntry[],
  after: GateManifestEntry[]
): string[] {
  const bMap = new Map(before.map((e) => [e.relPath, e]));
  const aMap = new Map(after.map((e) => [e.relPath, e]));
  const changed = new Set<string>();
  for (const [rel, b] of bMap) {
    const a = aMap.get(rel);
    if (!a || a.kind !== b.kind || a.size !== b.size || a.sha256 !== b.sha256) {
      changed.add(rel);
    }
  }
  for (const rel of aMap.keys()) {
    if (!bMap.has(rel)) changed.add(rel);
  }
  return Array.from(changed).sort();
}

export function saveGateBaseline(
  dataDir: string,
  runId: string,
  workspaceDir?: string
): { ok: true; manifest: GateBaselineManifest } | { ok: false; code: GateVerifyFailureCode; reason: string } {
  const cap = captureGateWorkspaceManifest(workspaceDir);
  if (!cap.ok) return cap;
  const manifest: GateBaselineManifest = {
    schemaVersion: 1,
    baselineId: runId,
    runId,
    rootDir: cap.rootDir,
    capturedAt: cap.capturedAt,
    fileCount: cap.fileCount,
    fileDigest: cap.fileDigest,
    entries: cap.entries,
  };
  try {
    writeFileAtomicFsync(getGateBaselinePath(dataDir, runId), JSON.stringify(manifest, null, 2));
  } catch (err) {
    return {
      ok: false,
      code: 'verify_error',
      reason: `保存基线清单失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  return { ok: true, manifest };
}

export function loadGateBaseline(
  dataDir: string,
  baselineId: string,
  expectedDigest?: string
): { ok: true; manifest: GateBaselineManifest } | { ok: false; code: GateVerifyFailureCode; reason: string } {
  const filePath = getGateBaselinePath(dataDir, baselineId);
  if (!fs.existsSync(filePath)) {
    return {
      ok: false,
      code: 'baseline_missing',
      reason: `门禁基线清单缺失（baselines/${path.basename(baselineId)}.json），已禁止放行`,
    };
  }
  let manifest: GateBaselineManifest;
  try {
    manifest = JSON.parse(fs.readFileSync(filePath, 'utf8')) as GateBaselineManifest;
  } catch (err) {
    return {
      ok: false,
      code: 'baseline_missing',
      reason: `门禁基线清单损坏无法解析：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!manifest || !Array.isArray(manifest.entries) || typeof manifest.fileDigest !== 'string') {
    return {
      ok: false,
      code: 'baseline_missing',
      reason: '门禁基线清单格式无效，已禁止放行',
    };
  }
  const recomputed = computeEntriesDigest(manifest.entries);
  if (recomputed !== manifest.fileDigest) {
    return {
      ok: false,
      code: 'baseline_missing',
      reason: '门禁基线清单完整性摘要不匹配，可能被外部篡改，已禁止放行',
    };
  }
  if (expectedDigest && manifest.fileDigest !== expectedDigest) {
    return {
      ok: false,
      code: 'baseline_missing',
      reason: '门禁基线清单与任务记录摘要不一致，已禁止放行',
    };
  }
  return { ok: true, manifest };
}

export function deleteGateBaselineIfUnreferenced(
  dataDir: string,
  baselineId: string | undefined,
  remainingRuns: RunRecord[]
): boolean {
  if (!baselineId || !baselineId.trim()) return false;
  const stillReferenced = remainingRuns.some(
    (r) =>
      r.baselineSnapshotId === baselineId ||
      r.humanGate?.artifactBasis?.baselineSnapshotId === baselineId ||
      r.continuationState?.approvedGateBasisRef?.baselineSnapshotId === baselineId
  );
  if (stillReferenced) return false;
  const filePath = getGateBaselinePath(dataDir, baselineId);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
    return true;
  }
  return false;
}

export function captureGateArtifactBasis(params: {
  dataDir: string;
  run: RunRecord;
  lastTestCommand?: string;
  lastTestExitCode?: number | null;
  lastAuditExecutionId?: string;
  lastAuditVerdict?: AuditVerdict;
}): { ok: true; basis: HumanGateArtifactBasis } | { ok: false; code: GateVerifyFailureCode; reason: string } {
  const { dataDir, run } = params;
  const baselineId = run.baselineSnapshotId;
  let baselineEntries: GateManifestEntry[] = [];
  if (baselineId) {
    const base = loadGateBaseline(dataDir, baselineId, run.baselineDigest);
    if (!base.ok) return base;
    baselineEntries = base.manifest.entries;
  } else if (run.workspaceDir) {
    return {
      ok: false,
      code: 'baseline_missing',
      reason: '任务缺少启动时保存的基线清单引用（baselineSnapshotId），拒绝使用当前目录伪造基线',
    };
  }

  const cap = captureGateWorkspaceManifest(run.workspaceDir);
  if (!cap.ok) return cap;

  const changedFiles = diffGateManifestEntries(baselineEntries, cap.entries);
  return {
    ok: true,
    basis: {
      baselineSnapshotId: baselineId,
      baselineDigest: run.baselineDigest,
      capturedAt: cap.capturedAt,
      fileDigest: cap.fileDigest,
      fileCount: cap.fileCount,
      changedFiles,
      lastTestCommand: params.lastTestCommand,
      lastTestExitCode: params.lastTestExitCode ?? null,
      lastAuditExecutionId: params.lastAuditExecutionId,
      lastAuditVerdict: params.lastAuditVerdict,
    },
  };
}

export function verifyGateArtifactBasis(params: {
  dataDir: string;
  workspaceDir?: string;
  expectedFileDigest: string;
  baselineSnapshotId?: string;
  baselineDigest?: string;
}): GateVerifyResult {
  const { dataDir, workspaceDir, expectedFileDigest, baselineSnapshotId, baselineDigest } = params;
  let baselineEntries: GateManifestEntry[] = [];
  if (baselineSnapshotId) {
    const base = loadGateBaseline(dataDir, baselineSnapshotId, baselineDigest);
    if (!base.ok) return base;
    baselineEntries = base.manifest.entries;
  } else if (workspaceDir) {
    return {
      ok: false,
      code: 'baseline_missing',
      reason: '门禁批准依据缺少原始基线清单（baselineSnapshotId），已禁止放行',
    };
  }

  const cap = captureGateWorkspaceManifest(workspaceDir);
  if (!cap.ok) return cap;

  if (cap.fileDigest !== expectedFileDigest) {
    const changed = diffGateManifestEntries(baselineEntries, cap.entries);
    return {
      ok: false,
      code: 'artifact_changed',
      reason: `工作区成果在门禁等待或停机期间已发生变化，旧批准已作废（当前摘要与批准依据不一致）`,
      changedFiles: changed,
    };
  }

  return {
    ok: true,
    fileDigest: cap.fileDigest,
    fileCount: cap.fileCount,
    changedFiles: diffGateManifestEntries(baselineEntries, cap.entries),
  };
}
