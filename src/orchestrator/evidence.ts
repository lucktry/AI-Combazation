import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { buildMinimalSubprocessEnv } from '../env-sanitize';
import type { FileChangeSummary } from '../types';
import {
  captureWorkspaceSnapshot,
  diffWorkspaceSnapshots,
  type WorkspaceSnapshot,
} from '../workspace-snapshot';

export function execGitCommand(
  cwd: string,
  args: string[]
): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    execFile(
      'git',
      args,
      { cwd, timeout: 10000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (err, stdout) => {
        if (err) {
          resolve({ code: 1, stdout: '' });
          return;
        }
        resolve({ code: 0, stdout: stdout || '' });
      }
    );
  });
}

export async function execTestCommand(
  cwd: string,
  command: string,
  signal: AbortSignal,
  timeoutMs = 90_000
): Promise<{ command: string; exitCode: number; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd,
      shell: true,
      env: buildMinimalSubprocessEnv({ purpose: 'test_command' }),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const finish = (exitCode: number, extra?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      const combined = [stdout.trim(), stderr.trim(), extra].filter(Boolean).join('\n');
      const capped =
        combined.length > 24_000
          ? `${combined.slice(0, 24_000)}\n... [test output truncated]`
          : combined;
      resolve({
        command,
        exitCode,
        output: capped || `(exit ${exitCode}, no output)`,
      });
    };

    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore
      }
      finish(124, '[Test command timed out]');
    }, timeoutMs);

    const onAbort = () => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore
      }
      finish(130, '[Test command aborted]');
    };

    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      finish(1, err.message);
    });
    child.on('close', (code) => {
      finish(code ?? 1);
    });
  });
}

export interface CollectedEvidence {
  changedFiles: string[];
  fileChanges: FileChangeSummary;
  gitDiff: string;
  testResult?: { command: string; exitCode: number; output: string };
  snapshot: WorkspaceSnapshot;
}

export async function collectRoundEvidence(params: {
  workspaceDir?: string;
  baselineSnapshot?: WorkspaceSnapshot;
  includeGitDiff?: boolean;
  testCommand?: string;
  signal: AbortSignal;
}): Promise<CollectedEvidence> {
  const dir = params.workspaceDir?.trim() ? path.resolve(params.workspaceDir.trim()) : '';
  const currentSnapshot = await captureWorkspaceSnapshot(dir);
  const effectiveBaseline: WorkspaceSnapshot =
    params.baselineSnapshot ?? {
      rootDir: dir,
      files: {},
      isGitRepo: currentSnapshot.isGitRepo,
      gitDirtyPaths: [],
      capturedAt: currentSnapshot.capturedAt,
    };

  let changedFiles: string[] = [];
  let gitDiff = '';
  let fileChanges: FileChangeSummary = {
    added: [],
    modified: [],
    deleted: [],
    preExisting: [],
    preExistingModified: [],
    totalProjectFiles: Object.keys(currentSnapshot.files).length,
    isGitRepo: currentSnapshot.isGitRepo,
  };

  if (dir && fs.existsSync(dir)) {
    if (params.baselineSnapshot) {
      const diffRes = await diffWorkspaceSnapshots(
        effectiveBaseline,
        currentSnapshot,
        params.includeGitDiff !== false
      );
      changedFiles = diffRes.changedFiles;
      fileChanges = diffRes.fileChanges;
      gitDiff = diffRes.diffText;
    } else if (currentSnapshot.isGitRepo) {
      const statusRes = await execGitCommand(dir, ['status', '--short']);
      if (statusRes.code === 0 && statusRes.stdout.trim()) {
        const lines = statusRes.stdout
          .split(/\r?\n/)
          .map((l) => l.trimEnd())
          .filter(Boolean);
        changedFiles = lines.map((l) => l.slice(3).trim().replace(/\\/g, '/')).filter(Boolean);
        fileChanges.modified = changedFiles;
        if (params.includeGitDiff !== false) {
          const diffTracked = await execGitCommand(dir, ['diff', 'HEAD']);
          gitDiff =
            diffTracked.code === 0 && diffTracked.stdout.trim()
              ? diffTracked.stdout.trim()
              : (await execGitCommand(dir, ['diff'])).stdout.trim();
        }
      }
    } else {
      const diffRes = await diffWorkspaceSnapshots(
        effectiveBaseline,
        currentSnapshot,
        params.includeGitDiff !== false
      );
      changedFiles = diffRes.changedFiles;
      fileChanges = diffRes.fileChanges;
      gitDiff = diffRes.diffText;
    }
  }

  let testResult: { command: string; exitCode: number; output: string } | undefined;
  if (params.testCommand?.trim() && dir && fs.existsSync(dir)) {
    testResult = await execTestCommand(dir, params.testCommand.trim(), params.signal);
  }

  return { changedFiles, fileChanges, gitDiff, testResult, snapshot: currentSnapshot };
}
