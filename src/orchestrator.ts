import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dispatchToAgent } from './adapters';
import {
  generateConciseTitle,
  inferCollabMode,
  parseCodeReviewIssues,
} from './diagnostics';
import type { Hub } from './hub';
import type {
  AgentConfig,
  AuditVerdict,
  CollabMode,
  DeliveryProvenance,
  DeliverySummary,
  MessageRecord,
  PipelineConfig,
  PipelineStep,
  ReviewScope,
  RoundSnapshot,
  RunRecord,
} from './types';

export interface StartPipelineParams {
  pipelineId: string;
  input: string;
  initiatorAgentId?: string;
  workspaceDir?: string;
  workspaceFiles?: string[];
  includeGitDiff?: boolean;
  testCommand?: string;
  maxRoundsOverride?: number;
  targetAgentOverride?: string;
  timeoutSec?: number;
  collabMode?: CollabMode;
  reviewScope?: ReviewScope;
  reviewTargetFiles?: string[];
  roleAssignments?: Record<string, string>;
  customTitle?: string;
  sourceRunId?: string;
  finalFixByAuditor?: boolean;
  initialStepIndex?: number;
  extraContextNote?: string;
}

export interface RetryRunOptions {
  mode: 'extend_timeout' | 'continue_stage' | 'keep_changes';
  timeoutSec?: number;
  overrideAgentId?: string;
  editedInput?: string;
  workspaceDir?: string;
}

export interface DirectMessageParams {
  fromAgentId: string;
  toAgentId: string;
  content: string;
  waitForReply?: boolean;
  timeoutSec?: number;
}

function execGitCommand(cwd: string, args: string[]): Promise<{ code: number; stdout: string }> {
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

async function execTestCommand(
  cwd: string,
  command: string,
  signal: AbortSignal,
  timeoutMs = 90_000
): Promise<{ command: string; exitCode: number; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd,
      shell: true,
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
        combined.length > 24_000 ? `${combined.slice(0, 24_000)}\n... [test output truncated]` : combined;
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

export async function collectRoundEvidence(params: {
  workspaceDir?: string;
  includeGitDiff?: boolean;
  testCommand?: string;
  signal: AbortSignal;
}): Promise<{
  changedFiles: string[];
  gitDiff: string;
  testResult?: { command: string; exitCode: number; output: string };
}> {
  const dir = params.workspaceDir?.trim() ? path.resolve(params.workspaceDir.trim()) : '';
  let changedFiles: string[] = [];
  let gitDiff = '';

  if (dir && fs.existsSync(dir)) {
    const statusRes = await execGitCommand(dir, ['status', '--short']);
    if (statusRes.code === 0 && statusRes.stdout.trim()) {
      const lines = statusRes.stdout
        .split(/\r?\n/)
        .map((l) => l.trimEnd())
        .filter(Boolean);
      changedFiles = lines.map((l) => l.slice(3).trim()).filter(Boolean);

      if (params.includeGitDiff !== false) {
        const diffTracked = await execGitCommand(dir, ['diff', 'HEAD']);
        const diffUnstaged =
          diffTracked.code === 0 && diffTracked.stdout.trim()
            ? diffTracked.stdout
            : (await execGitCommand(dir, ['diff'])).stdout;

        const parts: string[] = [];
        if (diffUnstaged.trim()) {
          parts.push(diffUnstaged.trim());
        }

        // Also capture untracked file snapshots so newly created files are visible to read-only auditors
        const untrackedLines = lines.filter((l) => l.startsWith('?? '));
        let untrackedBytes = 0;
        for (const uLine of untrackedLines) {
          const rel = uLine.slice(3).trim();
          if (!rel || /^(node_modules|\.git|dist)[\\/]/.test(rel)) continue;
          const full = path.resolve(dir, rel);
          try {
            const st = fs.statSync(full);
            if (!st.isFile() || st.size > 32 * 1024) continue;
            const txt = fs.readFileSync(full, 'utf8');
            if (untrackedBytes + txt.length > 40_000) break;
            untrackedBytes += txt.length;
            parts.push(`--- /dev/null\n+++ b/${rel}\n${txt}`);
          } catch {
            // Ignore unreadable untracked file
          }
        }

        const combinedDiff = parts.join('\n\n');
        gitDiff =
          combinedDiff.length > 60_000
            ? `${combinedDiff.slice(0, 60_000)}\n... [git diff truncated]`
            : combinedDiff;
      }
    }
  }

  let testResult: { command: string; exitCode: number; output: string } | undefined;
  if (params.testCommand?.trim() && dir && fs.existsSync(dir)) {
    testResult = await execTestCommand(dir, params.testCommand.trim(), params.signal);
  }

  return { changedFiles, gitDiff, testResult };
}

export async function loadWorkspaceContext(params: {
  workspaceDir?: string;
  workspaceFiles?: string[];
  includeGitDiff?: boolean;
}): Promise<string> {
  const sections: string[] = [];
  const baseDir = params.workspaceDir?.trim() ? path.resolve(params.workspaceDir.trim()) : '';

  if (Array.isArray(params.workspaceFiles) && params.workspaceFiles.length > 0) {
    let totalBytes = 0;
    const maxTotalBytes = 200 * 1024;
    const maxFileBytes = 64 * 1024;

    for (const rawFile of params.workspaceFiles) {
      const trimmed = rawFile.trim();
      if (!trimmed) continue;
      const fullPath = path.isAbsolute(trimmed)
        ? trimmed
        : baseDir
          ? path.resolve(baseDir, trimmed)
          : path.resolve(trimmed);

      if (!fs.existsSync(fullPath)) {
        sections.push(`### File: ${trimmed}\n(File not found)`);
        continue;
      }
      try {
        const stat = fs.statSync(fullPath);
        if (!stat.isFile()) continue;
        let content = fs.readFileSync(fullPath, 'utf8');
        if (Buffer.byteLength(content, 'utf8') > maxFileBytes) {
          content = `${content.slice(0, maxFileBytes)}\n... [truncated at 64KB]`;
        }
        const bytes = Buffer.byteLength(content, 'utf8');
        if (totalBytes + bytes > maxTotalBytes) {
          sections.push(`### File: ${trimmed}\n(Skipped: total context limit 200KB reached)`);
          break;
        }
        totalBytes += bytes;
        sections.push(`### File: ${trimmed}\n\`\`\`\n${content}\n\`\`\``);
      } catch (err) {
        sections.push(
          `### File: ${trimmed}\n(Read error: ${err instanceof Error ? err.message : String(err)})`
        );
      }
    }
  }

  if (params.includeGitDiff && baseDir && fs.existsSync(baseDir)) {
    const diff = await execGitCommand(baseDir, ['diff']);
    if (diff.stdout.trim()) {
      const capped =
        diff.stdout.length > 80_000
          ? `${diff.stdout.slice(0, 80_000)}\n... [git diff truncated]`
          : diff.stdout.trim();
      sections.push(`### Initial Git Diff (${baseDir})\n\`\`\`diff\n${capped}\n\`\`\``);
    }
  }

  return sections.join('\n\n');
}

function listProjectSourceFiles(rootDir: string, maxFiles = 150): string[] {
  const results: string[] = [];
  const skipDirs = new Set([
    '.git',
    'node_modules',
    'dist',
    'backups',
    'build',
    '.next',
    '.cache',
    'coverage',
    '__pycache__',
  ]);

  const walk = (dir: string, depth: number) => {
    if (depth > 4 || results.length >= maxFiles) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= maxFiles) break;
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) continue;
        walk(path.join(dir, entry.name), depth + 1);
      } else if (entry.isFile()) {
        results.push(path.relative(rootDir, path.join(dir, entry.name)));
      }
    }
  };

  walk(rootDir, 0);
  return results;
}

async function collectReadOnlyReviewContext(params: {
  workspaceDir?: string;
  scope: ReviewScope;
  targetFiles?: string[];
  signal: AbortSignal;
}): Promise<{
  scopeLabel: string;
  changedFiles: string[];
  gitDiff: string;
  extraContext: string;
}> {
  const dir = params.workspaceDir?.trim() ? path.resolve(params.workspaceDir.trim()) : '';
  if (!dir || !fs.existsSync(dir)) {
    return {
      scopeLabel:
        params.scope === 'git'
          ? 'Git 未提交变更（未指定有效工作目录）'
          : params.scope === 'files'
            ? '指定文件审查'
            : '整个项目（未指定有效工作目录）',
      changedFiles: [],
      gitDiff: '',
      extraContext: '',
    };
  }

  if (params.scope === 'git') {
    const ev = await collectRoundEvidence({
      workspaceDir: dir,
      includeGitDiff: true,
      signal: params.signal,
    });
    return {
      scopeLabel: `Git 未提交变更（目录：${dir}）`,
      changedFiles: ev.changedFiles,
      gitDiff: ev.gitDiff,
      extraContext:
        ev.changedFiles.length === 0
          ? '当前工作目录中未检测到 Git 未提交变更，请提示用户确认变更状态或改选「整个项目」范围。'
          : '',
    };
  }

  if (params.scope === 'files') {
    const files = (params.targetFiles || []).map((f) => f.trim()).filter(Boolean);
    const loaded = await loadWorkspaceContext({
      workspaceDir: dir,
      workspaceFiles: files,
      includeGitDiff: false,
    });
    return {
      scopeLabel: `指定文件审查（${files.length} 个文件，目录：${dir}）`,
      changedFiles: files,
      gitDiff: '',
      extraContext: loaded,
    };
  }

  const projectFiles = listProjectSourceFiles(dir, 150);
  const textExts = /\.(ts|tsx|js|jsx|mjs|cjs|html|css|scss|json|py|go|rs|java|md|yml|yaml|toml|sql)$/i;
  const candidateFiles = projectFiles.filter((f) => textExts.test(f)).slice(0, 20);
  const loaded = await loadWorkspaceContext({
    workspaceDir: dir,
    workspaceFiles: candidateFiles,
    includeGitDiff: false,
  });
  const ev = await collectRoundEvidence({
    workspaceDir: dir,
    includeGitDiff: false,
    signal: params.signal,
  });
  const treeBlock =
    projectFiles.length > 0
      ? `### 项目文件列表（共 ${projectFiles.length} 个）\n${projectFiles.map((f) => `- ${f}`).join('\n')}`
      : '（项目目录为空）';

  return {
    scopeLabel: `整个项目（目录：${dir}，已扫描 ${projectFiles.length} 个文件）`,
    changedFiles: ev.changedFiles,
    gitDiff: '',
    extraContext: [treeBlock, loaded].filter(Boolean).join('\n\n'),
  };
}

export function renderTemplate(template: string, vars: Record<string, string>): string {
  let output = template.replace(
    /\{\{#if\s+([a-zA-Z0-9_.-]+)\}\}([\s\S]*?)\{\{\/if\}\}/g,
    (_match, key: string, inner: string) => {
      const val = vars[key];
      return val && val.trim().length > 0 ? inner : '';
    }
  );

  output = output.replace(/\{\{([a-zA-Z0-9_.-]+)\}\}/g, (_match, key: string) => {
    return key in vars ? vars[key] : '';
  });

  return output.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Strict audit verdict parser:
 * - Recognizes explicit `[VERDICT: APPROVE]` or `[VERDICT: REJECT]` (ignoring surrounding whitespace/BOM)
 * - Does NOT accept ambiguous prose like "looks approved" when the strict tag is missing
 */
export function evaluateVerdict(step: PipelineStep, content: string): AuditVerdict | undefined {
  const trimmed = content.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return undefined;

  const firstLine = trimmed.split(/\r?\n/)[0].trim();
  const rejectLine = /^\s*(?:[*_`>\-#\s]*)\[VERDICT:\s*REJECT\]/i;
  const approveLine = /^\s*(?:[*_`>\-#\s]*)\[VERDICT:\s*APPROVE\]/i;

  if (rejectLine.test(firstLine)) return 'REJECT';
  if (approveLine.test(firstLine)) return 'APPROVE';

  // Allow custom explicit regexes if configured, or standalone line anywhere in output
  const rejectStandalone = /^\s*\[VERDICT:\s*REJECT\]\s*$/im;
  const approveStandalone = /^\s*\[VERDICT:\s*APPROVE\]\s*$/im;

  const hasReject = rejectStandalone.test(trimmed);
  const hasApprove = approveStandalone.test(trimmed);

  if (hasReject && !hasApprove) return 'REJECT';
  if (hasApprove && !hasReject) return 'APPROVE';

  if (step.rejectPattern && !step.rejectPattern.includes('VERDICT')) {
    try {
      if (new RegExp(step.rejectPattern, 'i').test(trimmed)) return 'REJECT';
    } catch {
      // Ignore invalid regex
    }
  }
  if (step.approvePattern && !step.approvePattern.includes('VERDICT')) {
    try {
      if (new RegExp(step.approvePattern, 'i').test(trimmed)) return 'APPROVE';
    } catch {
      // Ignore invalid regex
    }
  }

  return undefined;
}

function syncAndSaveRun(hub: Hub, run: RunRecord): void {
  const latest = hub.store.getRun(run.id);
  if (latest) {
    run.logs = latest.logs;
    run.contextText = latest.contextText;
  }
  run.updatedAt = new Date().toISOString();
  hub.store.saveRun(run);
  hub.emit('run:updated', structuredClone(run));
}

function appendMessage(
  hub: Hub,
  run: RunRecord,
  msg: Omit<MessageRecord, 'id' | 'timestamp'>
): MessageRecord {
  const full: MessageRecord = {
    ...msg,
    id: `msg_${crypto.randomBytes(6).toString('hex')}`,
    timestamp: new Date().toISOString(),
  };
  run.messages.push(full);
  syncAndSaveRun(hub, run);
  hub.emit('message:created', { runId: run.id, message: full });
  return full;
}

function buildDeliverySummary(hub: Hub, run: RunRecord): DeliverySummary {
  const workMessages = run.messages.filter((m) => m.role === 'assistant');
  const auditMessages = run.messages.filter((m) => m.role === 'audit');
  const lastWork = workMessages[workMessages.length - 1];
  const lastAudit = auditMessages[auditMessages.length - 1];

  const provenanceMap = new Map<string, DeliveryProvenance>();
  for (const msg of run.messages) {
    if (msg.role !== 'assistant' && msg.role !== 'audit') continue;
    const agent = hub.store.getAgent(msg.fromAgentId);
    const meta = (msg.metadata || {}) as Record<string, unknown>;
    provenanceMap.set(msg.fromAgentId, {
      agentId: msg.fromAgentId,
      agentName: agent?.name || msg.fromAgentId,
      adapter: agent?.adapter || 'cli',
      cliPreset: (meta.cliPreset as DeliveryProvenance['cliPreset']) || agent?.config.cliPreset,
      executablePath: typeof meta.executablePath === 'string' ? meta.executablePath : undefined,
      model: typeof meta.model === 'string' ? meta.model : undefined,
      authSource: typeof meta.authSource === 'string' ? meta.authSource : undefined,
      billingSource: typeof meta.billingSource === 'string' ? meta.billingSource : undefined,
      sessionId: typeof meta.sessionId === 'string' ? meta.sessionId : run.sessions[msg.fromAgentId],
      usage:
        meta.usage && typeof meta.usage === 'object'
          ? (meta.usage as DeliveryProvenance['usage'])
          : undefined,
    });
  }

  const rounds = new Set<number>();
  for (const m of run.messages) {
    if (m.round > 0) rounds.add(m.round);
  }

  const roundHistory = Array.from(rounds)
    .sort((a, b) => a - b)
    .map((roundNum) => {
      const impl = [...run.messages]
        .reverse()
        .find((m) => m.round === roundNum && m.role === 'assistant');
      const aud = [...run.messages]
        .reverse()
        .find((m) => m.round === roundNum && m.role === 'audit');
      const snap = [...run.roundSnapshots]
        .reverse()
        .find((s) => s.round === roundNum);
      return {
        round: roundNum,
        implementSummary: impl ? impl.content.slice(0, 500) : '',
        auditVerdict: aud?.verdict,
        auditSummary: aud ? aud.content.slice(0, 500) : '',
        changedFiles: snap?.changedFiles || [],
        testExitCode: snap?.testExitCode,
      };
    });

  const latestSnap = run.roundSnapshots[run.roundSnapshots.length - 1];
  const latestTestSnap = [...run.roundSnapshots]
    .reverse()
    .find((s) => s.testCommand !== undefined && s.testExitCode !== undefined);

  const isCodeReview = run.collabMode === 'code_review' || run.pipelineId === 'code-review-only';
  const reviewText = lastWork?.content || lastAudit?.content || run.finalOutput || '';

  return {
    status: run.status,
    finalVerdict: lastAudit?.verdict,
    finalImplementation: lastWork?.content || '',
    finalAudit: lastAudit?.content || '',
    changedFiles: latestSnap?.changedFiles || [],
    latestTestResult: latestTestSnap
      ? {
          command: latestTestSnap.testCommand!,
          exitCode: latestTestSnap.testExitCode!,
          output: latestTestSnap.testOutput || '',
        }
      : undefined,
    roundHistory,
    provenance: Array.from(provenanceMap.values()),
    reviewIssues: isCodeReview ? parseCodeReviewIssues(reviewText) : undefined,
  };
}

function resolveStepAgentId(
  pipeline: PipelineConfig,
  step: PipelineStep,
  params: StartPipelineParams
): string {
  const roles = params.roleAssignments || {};
  if (roles[step.id]?.trim()) return roles[step.id].trim();
  if (step.id === 'implement' && roles.developer?.trim()) return roles.developer.trim();
  if (step.id === 'audit' && roles.auditor?.trim()) return roles.auditor.trim();
  if (step.id === 'readonly-review' && roles.reviewer?.trim()) return roles.reviewer.trim();
  if (step.id === 'turn-a' && (roles.participant_a?.trim() || roles.developer?.trim())) {
    return (roles.participant_a || roles.developer).trim();
  }
  if (step.id === 'turn-b' && (roles.participant_b?.trim() || roles.auditor?.trim())) {
    return (roles.participant_b || roles.auditor).trim();
  }
  if (step.id === 'relay' && roles.single?.trim()) return roles.single.trim();
  if (pipeline.steps.length === 1 && params.targetAgentOverride?.trim()) {
    return params.targetAgentOverride.trim();
  }
  return step.agentId;
}

export function startPipelineRun(
  hub: Hub,
  params: StartPipelineParams
): { run: RunRecord; completion: Promise<RunRecord> } {
  const pipeline = hub.store.getPipeline(params.pipelineId);
  if (!pipeline) {
    throw new Error(`Pipeline "${params.pipelineId}" not found`);
  }
  if (!pipeline.steps || pipeline.steps.length === 0) {
    throw new Error(`Pipeline "${params.pipelineId}" has no steps`);
  }

  const settings = hub.store.getSettings();
  const auditMax = pipeline.steps.find((s) => typeof s.maxRounds === 'number' && s.maxRounds > 0)?.maxRounds;
  const maxRounds = Math.max(1, params.maxRoundsOverride ?? auditMax ?? (pipeline.id === 'code-review-only' ? 1 : 3));
  const initiatorAgentId = params.initiatorAgentId?.trim() || 'human';
  const runId = `run_${crypto.randomBytes(6).toString('hex')}`;
  let workspaceDir =
    params.workspaceDir?.trim() || settings.defaultWorkspaceDir?.trim() || '';
  const hasWritableWorkStep = pipeline.steps.some(
    (s) => s.stepType === 'work' && s.id !== 'readonly-review'
  );
  if (!workspaceDir && hasWritableWorkStep) {
    workspaceDir = path.join(hub.store.dataDir, 'workspaces', runId);
    fs.mkdirSync(workspaceDir, { recursive: true });
  }
  if (workspaceDir) {
    hub.store.touchProjectByPath(workspaceDir);
  }
  const now = new Date().toISOString();
  const initialStepIdx = Math.min(
    Math.max(0, params.initialStepIndex ?? 0),
    pipeline.steps.length - 1
  );

  const run: RunRecord = {
    id: runId,
    title: params.customTitle?.trim() || generateConciseTitle(params.input, pipeline.name),
    collabMode: params.collabMode || inferCollabMode(pipeline.id),
    reviewScope: params.reviewScope,
    reviewTargetFiles: params.reviewTargetFiles,
    roleAssignments: params.roleAssignments,
    sourceRunId: params.sourceRunId,
    finalFixByAuditor: Boolean(params.finalFixByAuditor),
    pipelineId: pipeline.id,
    pipelineName: pipeline.name,
    initiatorAgentId,
    input: params.input,
    contextText: '',
    workspaceDir: workspaceDir || undefined,
    testCommand: params.testCommand?.trim() || undefined,
    status: 'running',
    currentStepId: pipeline.steps[initialStepIdx].id,
    round: 1,
    maxRounds,
    messages: [],
    logs: [],
    roundSnapshots: [],
    sessions: {},
    finalOutput: '',
    createdAt: now,
    updatedAt: now,
  };

  const abortController = new AbortController();
  hub.store.saveRun(run);
  hub.emit('run:updated', structuredClone(run));

  const completion = executePipeline(
    hub,
    run,
    pipeline,
    params,
    abortController,
    settings.defaultTimeoutSec,
    initialStepIdx
  );
  hub.registerRunControl(run.id, {
    abortController,
    paused: false,
    resumeWaiters: [],
    completionPromise: completion,
  });

  return { run: structuredClone(run), completion };
}

async function executePipeline(
  hub: Hub,
  run: RunRecord,
  pipeline: PipelineConfig,
  params: StartPipelineParams,
  abortController: AbortController,
  defaultTimeoutSec: number,
  initialStepIdx: number
): Promise<RunRecord> {
  const stepOutputs: Record<string, string> = {};
  let prevOutput = '';
  let lastAudit = '';

  // Restore previous outputs if resuming an extra round
  for (const m of run.messages) {
    if (m.role === 'assistant' || m.role === 'audit') {
      stepOutputs[m.stepId] = m.content;
      prevOutput = m.content;
      if (m.role === 'audit') lastAudit = m.content;
    }
  }

  const stepIndexById = new Map<string, number>();
  pipeline.steps.forEach((s, idx) => stepIndexById.set(s.id, idx));

  const timeoutMs = Math.max(10, params.timeoutSec ?? defaultTimeoutSec) * 1000;
  const timeoutOverrideMs =
    typeof params.timeoutSec === 'number' && params.timeoutSec > 0
      ? Math.max(10, params.timeoutSec) * 1000
      : undefined;
  let reviewScopeLabel = '';

  try {
    if (run.messages.length === 0) {
      const baseContext = await loadWorkspaceContext({
        workspaceDir: run.workspaceDir,
        workspaceFiles: params.workspaceFiles,
        includeGitDiff: params.includeGitDiff,
      });
      const contextParts = [baseContext, params.extraContextNote || ''].filter((s) => s.trim());
      run.contextText = contextParts.join('\n\n');

      appendMessage(hub, run, {
        runId: run.id,
        stepId: 'init',
        round: 1,
        fromAgentId: run.initiatorAgentId,
        toAgentId: 'hub',
        role: 'user',
        content: params.input,
      });
    }

    let stepIdx = initialStepIdx;
    let prevSenderId = run.initiatorAgentId;
    let latestEvidence = await collectRoundEvidence({
      workspaceDir: run.workspaceDir,
      includeGitDiff: params.includeGitDiff !== false,
      testCommand: undefined,
      signal: abortController.signal,
    });

    if (pipeline.id === 'code-review-only' || run.collabMode === 'code_review') {
      const reviewScope: ReviewScope = params.reviewScope || run.reviewScope || 'project';
      hub.appendRunLog(run.id, {
        stepId: pipeline.steps[0]?.id || 'readonly-review',
        round: run.round,
        agentId: 'hub',
        stream: 'info',
        text: `[证据采集] 正在以只读方式采集审查范围（${reviewScope}）...`,
      });
      const ro = await collectReadOnlyReviewContext({
        workspaceDir: run.workspaceDir,
        scope: reviewScope,
        targetFiles: params.reviewTargetFiles || params.workspaceFiles,
        signal: abortController.signal,
      });
      reviewScopeLabel = ro.scopeLabel;
      latestEvidence = {
        changedFiles: ro.changedFiles,
        gitDiff: ro.gitDiff,
        testResult: undefined,
      };
      if (ro.extraContext) {
        run.contextText = [run.contextText, ro.extraContext].filter((s) => s.trim()).join('\n\n');
      }
    }

    while (stepIdx < pipeline.steps.length) {
      if (abortController.signal.aborted) {
        throw new Error('Run aborted');
      }

      await hub.waitIfPaused(run.id);
      if (abortController.signal.aborted) {
        throw new Error('Run aborted');
      }

      const step = pipeline.steps[stepIdx];
      const effectiveAgentId = resolveStepAgentId(pipeline, step, params);

      const agent = hub.store.getAgent(effectiveAgentId);
      if (!agent) {
        throw new Error(`Agent "${effectiveAgentId}" in step "${step.name}" not found`);
      }

      // Before audit steps, re-collect live workspace changes, git diff, and run testCommand
      if (step.stepType === 'audit' && (run.workspaceDir || run.testCommand)) {
        hub.appendRunLog(run.id, {
          stepId: step.id,
          round: run.round,
          agentId: 'hub',
          stream: 'info',
          text: `[证据采集] 正在收集最新 Git Diff${run.testCommand ? ` 并运行测试: ${run.testCommand}` : ''}...`,
        });
        latestEvidence = await collectRoundEvidence({
          workspaceDir: run.workspaceDir,
          includeGitDiff: params.includeGitDiff !== false,
          testCommand: run.testCommand,
          signal: abortController.signal,
        });
        if (latestEvidence.testResult) {
          hub.appendRunLog(run.id, {
            stepId: step.id,
            round: run.round,
            agentId: 'hub',
            stream: latestEvidence.testResult.exitCode === 0 ? 'info' : 'stderr',
            text: `[测试结果] exit=${latestEvidence.testResult.exitCode}\n${latestEvidence.testResult.output.slice(0, 600)}`,
          });
        }
      }

      run.currentStepId = step.id;
      run.status = 'running';
      syncAndSaveRun(hub, run);

      const initiatorObj = hub.store.getAgent(run.initiatorAgentId);
      const changedFilesStr =
        latestEvidence.changedFiles.length > 0 ? latestEvidence.changedFiles.join('\n') : '';
      const testResultsStr = latestEvidence.testResult
        ? `命令: ${latestEvidence.testResult.command}\n退出码: ${latestEvidence.testResult.exitCode}\n输出:\n${latestEvidence.testResult.output}`
        : '';

      const vars: Record<string, string> = {
        input: run.input,
        context: run.contextText,
        prev_output: prevOutput,
        last_audit: lastAudit,
        changed_files: changedFilesStr,
        git_diff: latestEvidence.gitDiff,
        test_results: testResultsStr,
        review_scope: reviewScopeLabel,
        round: String(run.round),
        max_rounds: String(run.maxRounds),
        initiator: initiatorObj ? initiatorObj.name : run.initiatorAgentId,
      };
      for (const [k, v] of Object.entries(stepOutputs)) {
        vars[`step.${k}.output`] = v;
      }

      const renderedPrompt = renderTemplate(step.promptTemplate, vars);
      const forceReadOnly =
        pipeline.id === 'code-review-only' ||
        run.collabMode === 'code_review' ||
        step.id === 'readonly-review';

      appendMessage(hub, run, {
        runId: run.id,
        stepId: step.id,
        round: run.round,
        fromAgentId: prevSenderId,
        toAgentId: agent.id,
        role: 'system',
        content: renderedPrompt,
        metadata: { kind: 'dispatch', stepName: step.name, adapter: agent.adapter, forceReadOnly },
      });

      const t0 = Date.now();
      let result: { content: string; metadata?: Record<string, unknown> };
      hub.markAgentRunning(agent.id, run.id, run.title || run.pipelineName);
      try {
        result = await dispatchToAgent(hub, agent, renderedPrompt, {
          runId: run.id,
          stepId: step.id,
          fromAgentId: prevSenderId,
          timeoutMs,
          timeoutOverrideMs,
          signal: abortController.signal,
          workspaceDir: run.workspaceDir,
          stepType: step.stepType,
          forceReadOnly,
          sessionId: run.sessions[agent.id],
          onLog: (stream, text) => {
            hub.appendRunLog(run.id, {
              stepId: step.id,
              round: run.round,
              agentId: agent.id,
              stream,
              text,
            });
          },
        });
        hub.markAgentVerified(agent.id, '任务调用成功');
      } catch (dispatchErr) {
        if (!abortController.signal.aborted) {
          hub.markAgentError(
            agent.id,
            dispatchErr instanceof Error ? dispatchErr.message : String(dispatchErr)
          );
        }
        throw dispatchErr;
      } finally {
        hub.markAgentIdle(agent.id, run.id);
      }
      let durationMs = Date.now() - t0;

      if (typeof result.metadata?.sessionId === 'string' && result.metadata.sessionId) {
        run.sessions[agent.id] = result.metadata.sessionId;
      }

      let verdict = step.stepType === 'audit' ? evaluateVerdict(step, result.content) : undefined;

      // Retry if audit step did not emit a recognizable [VERDICT: APPROVE] or [VERDICT: REJECT]
      if (step.stepType === 'audit' && !verdict) {
        const retryLimit = Math.max(0, step.auditFormatRetryLimit ?? 2);
        for (let attempt = 1; attempt <= retryLimit && !verdict; attempt += 1) {
          if (abortController.signal.aborted) {
            throw new Error('Run aborted');
          }
          appendMessage(hub, run, {
            runId: run.id,
            stepId: step.id,
            round: run.round,
            fromAgentId: agent.id,
            toAgentId: prevSenderId,
            role: 'audit',
            content: `[格式未识别，自动重试审计 ${attempt}/${retryLimit}]\n${result.content}`,
            durationMs,
            metadata: result.metadata,
          });

          const retryPrompt = [
            '你上一条审计回复未能识别到明确结论标签。',
            '请重新给出最终审计结果：第一行必须严格单独输出 `[VERDICT: APPROVE]` 或 `[VERDICT: REJECT]`（不要加 markdown 加粗或反引号），随后列出理由。',
            '',
            '你上一条回复摘要：',
            result.content.slice(0, 1500),
          ].join('\n');

          hub.appendRunLog(run.id, {
            stepId: step.id,
            round: run.round,
            agentId: 'hub',
            stream: 'info',
            text: `[格式重试] 未识别审计结论，向 ${agent.name} 发起第 ${attempt}/${retryLimit} 次格式纠正请求`,
          });

          const retryStart = Date.now();
          hub.markAgentRunning(agent.id, run.id, run.title || run.pipelineName);
          try {
            result = await dispatchToAgent(hub, agent, retryPrompt, {
              runId: run.id,
              stepId: step.id,
              fromAgentId: 'hub',
              timeoutMs,
              timeoutOverrideMs,
              signal: abortController.signal,
              workspaceDir: run.workspaceDir,
              stepType: 'audit',
              forceReadOnly: true,
              sessionId: run.sessions[agent.id],
              onLog: (stream, text) => {
                hub.appendRunLog(run.id, {
                  stepId: step.id,
                  round: run.round,
                  agentId: agent.id,
                  stream,
                  text,
                });
              },
            });
          } finally {
            hub.markAgentIdle(agent.id, run.id);
          }
          durationMs = Date.now() - retryStart;
          if (typeof result.metadata?.sessionId === 'string' && result.metadata.sessionId) {
            run.sessions[agent.id] = result.metadata.sessionId;
          }
          verdict = evaluateVerdict(step, result.content);
        }
      }

      // Refresh workspace evidence snapshot after work steps too
      if (step.stepType === 'work' && run.workspaceDir) {
        latestEvidence = await collectRoundEvidence({
          workspaceDir: run.workspaceDir,
          includeGitDiff: params.includeGitDiff !== false,
          testCommand: undefined,
          signal: abortController.signal,
        });
      }

      appendMessage(hub, run, {
        runId: run.id,
        stepId: step.id,
        round: run.round,
        fromAgentId: agent.id,
        toAgentId: prevSenderId,
        role: step.stepType === 'audit' ? 'audit' : 'assistant',
        content: result.content,
        verdict,
        durationMs,
        metadata: result.metadata,
      });

      run.roundSnapshots.push({
        round: run.round,
        stepId: step.id,
        agentId: agent.id,
        changedFiles: latestEvidence.changedFiles,
        gitDiff: latestEvidence.gitDiff,
        testCommand: latestEvidence.testResult?.command,
        testExitCode: latestEvidence.testResult?.exitCode,
        testOutput: latestEvidence.testResult?.output,
        verdict,
        model: typeof result.metadata?.model === 'string' ? result.metadata.model : undefined,
        authSource:
          typeof result.metadata?.authSource === 'string' ? result.metadata.authSource : undefined,
        billingSource:
          typeof result.metadata?.billingSource === 'string'
            ? result.metadata.billingSource
            : undefined,
        durationMs,
        timestamp: new Date().toISOString(),
      });

      stepOutputs[step.id] = result.content;
      prevOutput = result.content;
      prevSenderId = agent.id;

      if (step.stepType === 'audit') {
        lastAudit = result.content;

        if (!verdict) {
          run.status = 'review_failed';
          run.error = '审计输出未包含合法的 [VERDICT: APPROVE] 或 [VERDICT: REJECT] 标签，已停止自动流转，等待人工处理。';
          run.finalOutput = result.content;
          run.delivery = buildDeliverySummary(hub, run);
          syncAndSaveRun(hub, run);
          return structuredClone(run);
        }

        if (verdict === 'REJECT') {
          if (run.round < run.maxRounds && step.loopTargetStepId) {
            const targetIdx = stepIndexById.get(step.loopTargetStepId);
            if (targetIdx !== undefined) {
              run.round += 1;
              stepIdx = targetIdx;
              continue;
            }
          }
          if (params.finalFixByAuditor || run.finalFixByAuditor) {
            return await runAuditorFinalFixStep(
              hub,
              run,
              agent,
              result.content,
              undefined,
              abortController,
              timeoutMs,
              timeoutOverrideMs
            );
          }
          run.status = 'review_failed';
          run.error = `经过 ${run.round}/${run.maxRounds} 轮开发与审计仍未通过（最后结论为 REJECT），等待人工接管处理。`;
          run.finalOutput = result.content;
          run.delivery = buildDeliverySummary(hub, run);
          syncAndSaveRun(hub, run);
          return structuredClone(run);
        }
      }

      stepIdx += 1;
    }

    run.status = 'completed';
    if (!run.finalOutput) {
      run.finalOutput = prevOutput;
    }
    run.delivery = buildDeliverySummary(hub, run);
    syncAndSaveRun(hub, run);
    return structuredClone(run);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const latest = hub.store.getRun(run.id);
    if (latest?.status === 'aborted' || abortController.signal.aborted) {
      run.status = 'aborted';
    } else {
      run.status = 'failed';
      run.error = message;
    }
    run.delivery = buildDeliverySummary(hub, run);
    syncAndSaveRun(hub, run);
    return structuredClone(run);
  } finally {
    hub.cleanupRunControl(run.id);
  }
}

async function runAuditorFinalFixStep(
  hub: Hub,
  run: RunRecord,
  auditorAgent: AgentConfig,
  lastAuditContent: string,
  userNote: string | undefined,
  abortController: AbortController,
  timeoutMs: number,
  timeoutOverrideMs?: number
): Promise<RunRecord> {
  if (!run.workspaceDir || !run.workspaceDir.trim()) {
    const fallbackDir = path.join(hub.store.dataDir, 'workspaces', run.id);
    fs.mkdirSync(fallbackDir, { recursive: true });
    run.workspaceDir = fallbackDir;
  }

  run.currentStepId = 'auditor-fix';
  run.status = 'running';
  run.error = undefined;
  syncAndSaveRun(hub, run);

  hub.appendRunLog(run.id, {
    stepId: 'auditor-fix',
    round: run.round,
    agentId: 'hub',
    stream: 'info',
    text: `[审计官收尾] 第 ${run.round}/${run.maxRounds} 轮审计未通过，切换由 ${auditorAgent.name} 直接在工作目录中修改收尾...`,
  });

  const fixerAgent: AgentConfig = {
    ...structuredClone(auditorAgent),
    systemPrompt: `你是主任工程师兼最终收尾负责人 ${auditorAgent.name}。此前自动开发已达最大返工轮次仍未通过审计，现在由你亲自在当前工作目录（${run.workspaceDir}）中动手修改代码，逐条修复最新审计报告中的所有阻断性与重要缺陷，运行项目测试确认全部通过，并输出清晰的最终修改与验证总结（请直接动手修改并总结结果，不要输出 [VERDICT: REJECT]）。`,
  };

  const fixPrompt = [
    `【审计官亲自修改收尾（第 ${run.round}/${run.maxRounds} 轮后接管）】`,
    '',
    '## 原始任务需求',
    run.input,
    '',
    '## 工作目录',
    run.workspaceDir,
    '',
    '## 最新一轮审计报告（请逐条直接动手修复）',
    lastAuditContent || '（请直接检查当前工作目录中的代码并修复所有未通过项）',
    ...(userNote?.trim() ? ['', '## 用户补充要求', userNote.trim()] : []),
    '',
    '请直接在工作目录中编辑相关文件完成修复，运行已有测试并补充必要的回归测试确认全部通过，最后给出清晰简洁的中文交付总结。',
  ].join('\n');

  appendMessage(hub, run, {
    runId: run.id,
    stepId: 'auditor-fix',
    round: run.round,
    fromAgentId: 'hub',
    toAgentId: auditorAgent.id,
    role: 'system',
    content: fixPrompt,
    metadata: {
      kind: 'dispatch',
      stepName: '审计官亲自修改收尾',
      adapter: auditorAgent.adapter,
      forceReadOnly: false,
    },
  });

  const t0 = Date.now();
  let result: { content: string; metadata?: Record<string, unknown> };
  hub.markAgentRunning(auditorAgent.id, run.id, `${run.title || run.pipelineName}（审计官收尾修复）`);
  try {
    result = await dispatchToAgent(hub, fixerAgent, fixPrompt, {
      runId: run.id,
      stepId: 'auditor-fix',
      fromAgentId: 'hub',
      timeoutMs,
      timeoutOverrideMs,
      signal: abortController.signal,
      workspaceDir: run.workspaceDir,
      stepType: 'work',
      forceReadOnly: false,
      onLog: (stream, text) => {
        hub.appendRunLog(run.id, {
          stepId: 'auditor-fix',
          round: run.round,
          agentId: auditorAgent.id,
          stream,
          text,
        });
      },
    });
    hub.markAgentVerified(auditorAgent.id, '审计官收尾修复完成');
  } catch (err) {
    if (!abortController.signal.aborted) {
      hub.markAgentError(
        auditorAgent.id,
        err instanceof Error ? err.message : String(err)
      );
    }
    throw err;
  } finally {
    hub.markAgentIdle(auditorAgent.id, run.id);
  }
  const durationMs = Date.now() - t0;

  const evidence = await collectRoundEvidence({
    workspaceDir: run.workspaceDir,
    includeGitDiff: true,
    testCommand: run.testCommand,
    signal: abortController.signal,
  });

  appendMessage(hub, run, {
    runId: run.id,
    stepId: 'auditor-fix',
    round: run.round,
    fromAgentId: auditorAgent.id,
    toAgentId: 'human',
    role: 'assistant',
    content: result.content,
    verdict: 'APPROVE',
    durationMs,
    metadata: {
      ...(result.metadata || {}),
      kind: 'auditor_final_fix',
    },
  });

  run.roundSnapshots.push({
    round: run.round,
    stepId: 'auditor-fix',
    agentId: auditorAgent.id,
    changedFiles: evidence.changedFiles,
    gitDiff: evidence.gitDiff,
    testCommand: evidence.testResult?.command,
    testExitCode: evidence.testResult?.exitCode,
    testOutput: evidence.testResult?.output,
    verdict: 'APPROVE',
    model: typeof result.metadata?.model === 'string' ? result.metadata.model : undefined,
    authSource:
      typeof result.metadata?.authSource === 'string' ? result.metadata.authSource : undefined,
    billingSource:
      typeof result.metadata?.billingSource === 'string' ? result.metadata.billingSource : undefined,
    durationMs,
    timestamp: new Date().toISOString(),
  });

  run.status = 'completed';
  run.error = undefined;
  run.finalOutput = result.content;
  run.delivery = buildDeliverySummary(hub, run);
  syncAndSaveRun(hub, run);
  return structuredClone(run);
}

export function takeoverRun(
  hub: Hub,
  runId: string,
  options: { action: 'approve' | 'extra_round' | 'auditor_fix'; note?: string }
): RunRecord | undefined {
  const run = hub.store.getRun(runId);
  if (!run) return undefined;
  if (run.status !== 'review_failed' && run.status !== 'failed') {
    throw new Error(`Run "${runId}" is in status "${run.status}" and does not require takeover`);
  }

  if (options.action === 'auditor_fix') {
    const pipeline = hub.store.getPipeline(run.pipelineId);
    const lastAuditMsg = [...(run.messages || [])].reverse().find((m) => m.role === 'audit');
    const auditorAgentId =
      lastAuditMsg?.fromAgentId ||
      run.roleAssignments?.auditor ||
      pipeline?.steps.find((s) => s.stepType === 'audit')?.agentId ||
      'gpt-astra';
    const auditorAgent = hub.store.getAgent(auditorAgentId);
    if (!auditorAgent) {
      throw new Error(`Auditor agent "${auditorAgentId}" not found`);
    }

    if (options.note?.trim()) {
      appendMessage(hub, run, {
        runId: run.id,
        stepId: 'takeover',
        round: run.round,
        fromAgentId: 'human',
        toAgentId: auditorAgent.id,
        role: 'user',
        content: `[交由审计官亲自修改收尾] ${options.note.trim()}`,
      });
    }

    const abortController = new AbortController();
    const timeoutMs = Math.max(10, hub.store.getSettings().defaultTimeoutSec) * 1000;
    const lastAuditContent = lastAuditMsg?.content || run.finalOutput || '';

    run.currentStepId = 'auditor-fix';
    run.status = 'running';
    run.error = undefined;
    syncAndSaveRun(hub, run);

    const completion = runAuditorFinalFixStep(
      hub,
      run,
      auditorAgent,
      lastAuditContent,
      options.note,
      abortController,
      timeoutMs,
      undefined
    )
      .catch((err) => {
        const message = err instanceof Error ? err.message : String(err);
        const latest = hub.store.getRun(run.id);
        if (latest?.status === 'aborted' || abortController.signal.aborted) {
          run.status = 'aborted';
        } else {
          run.status = 'failed';
          run.error = message;
        }
        run.delivery = buildDeliverySummary(hub, run);
        syncAndSaveRun(hub, run);
        return structuredClone(run);
      })
      .finally(() => {
        hub.cleanupRunControl(run.id);
      });

    hub.registerRunControl(run.id, {
      abortController,
      paused: false,
      resumeWaiters: [],
      completionPromise: completion,
    });

    return structuredClone(run);
  }

  if (options.action === 'approve') {
    const note = options.note?.trim() || '人工确认强制放行（未通过自动审计）';
    run.forceApproved = true;
    run.forceApproveNote = note;
    appendMessage(hub, run, {
      runId: run.id,
      stepId: 'takeover',
      round: run.round,
      fromAgentId: 'human',
      toAgentId: 'hub',
      role: 'user',
      content: `[人工强制放行] ${note}`,
    });
    run.status = 'completed';
    run.error = undefined;
    run.delivery = buildDeliverySummary(hub, run);
    run.updatedAt = new Date().toISOString();
    hub.store.saveRun(run);
    hub.emit('run:updated', structuredClone(run));
    return structuredClone(run);
  }

  // Grant one extra rework round
  const pipeline = hub.store.getPipeline(run.pipelineId);
  if (!pipeline || pipeline.steps.length === 0) {
    throw new Error(`Pipeline "${run.pipelineId}" not found`);
  }
  if (options.note?.trim()) {
    run.contextText = run.contextText
      ? `${run.contextText}\n\n### 人工接管追加要求\n${options.note.trim()}`
      : `### 人工接管追加要求\n${options.note.trim()}`;
    appendMessage(hub, run, {
      runId: run.id,
      stepId: 'takeover',
      round: run.round,
      fromAgentId: 'human',
      toAgentId: 'hub',
      role: 'user',
      content: `[人工要求追加返工] ${options.note.trim()}`,
    });
  }

  run.round += 1;
  run.maxRounds = Math.max(run.maxRounds + 1, run.round);
  run.status = 'running';
  run.error = undefined;
  run.updatedAt = new Date().toISOString();
  hub.store.saveRun(run);
  hub.emit('run:updated', structuredClone(run));

  const abortController = new AbortController();
  const completion = executePipeline(
    hub,
    run,
    pipeline,
    {
      pipelineId: run.pipelineId,
      input: run.input,
      initiatorAgentId: run.initiatorAgentId,
      workspaceDir: run.workspaceDir,
      testCommand: run.testCommand,
      includeGitDiff: true,
      collabMode: run.collabMode,
      roleAssignments: run.roleAssignments,
      reviewScope: run.reviewScope,
    },
    abortController,
    hub.store.getSettings().defaultTimeoutSec,
    0
  );
  hub.registerRunControl(run.id, {
    abortController,
    paused: false,
    resumeWaiters: [],
    completionPromise: completion,
  });

  return structuredClone(run);
}

export function retryRun(
  hub: Hub,
  runId: string,
  options: RetryRunOptions
): { run: RunRecord; completion: Promise<RunRecord> } {
  const orig = hub.store.getRun(runId);
  if (!orig) {
    throw new Error(`Run "${runId}" not found`);
  }
  const pipeline = hub.store.getPipeline(orig.pipelineId);
  if (!pipeline || pipeline.steps.length === 0) {
    throw new Error(`Pipeline "${orig.pipelineId}" not found`);
  }

  const nextRoles: Record<string, string> = { ...(orig.roleAssignments || {}) };
  if (options.overrideAgentId?.trim()) {
    const failedStepId = orig.currentStepId || pipeline.steps[0].id;
    nextRoles[failedStepId] = options.overrideAgentId.trim();
  }

  let initialStepIndex = 0;
  if (options.mode === 'continue_stage' && orig.currentStepId && orig.status !== 'review_failed') {
    const idx = pipeline.steps.findIndex((s) => s.id === orig.currentStepId);
    if (idx >= 0) initialStepIndex = idx;
  }

  const prevTimeout = orig.errorInfo?.timeoutSec || 300;
  const timeoutSec =
    options.timeoutSec && options.timeoutSec > 0
      ? options.timeoutSec
      : options.mode === 'extend_timeout'
        ? Math.max(prevTimeout * 2, 900)
        : undefined;

  const extraNotes: string[] = [];
  if (orig.status === 'review_failed' && orig.finalOutput?.trim()) {
    extraNotes.push(
      `### 上一次审计未通过报告（源自任务 ${orig.id}，请优先逐条修复）\n${orig.finalOutput.slice(0, 6000)}`
    );
  }
  if (options.mode === 'keep_changes' || options.mode === 'continue_stage') {
    extraNotes.push(
      `### 重试恢复说明（源自失败任务 ${orig.id}）\n请先检查工作目录中已有文件和改动，尽量保留有效进度并在此基础上继续完成剩余实现，不要盲目覆盖已有成果。`
    );
  }
  if (options.mode === 'extend_timeout') {
    extraNotes.push(
      `### 重试恢复说明（源自超时任务 ${orig.id}）\n已将单步超时延长至 ${timeoutSec} 秒。如工作目录中已有部分代码，请在现有基础上继续完成。`
    );
  }

  return startPipelineRun(hub, {
    pipelineId: orig.pipelineId,
    input: options.editedInput?.trim() || orig.input,
    initiatorAgentId: orig.initiatorAgentId || 'human',
    workspaceDir: options.workspaceDir?.trim() || orig.workspaceDir,
    testCommand: orig.testCommand,
    includeGitDiff: true,
    maxRoundsOverride: orig.maxRounds,
    timeoutSec,
    collabMode: orig.collabMode,
    reviewScope: orig.reviewScope,
    reviewTargetFiles: orig.reviewTargetFiles,
    roleAssignments: Object.keys(nextRoles).length > 0 ? nextRoles : undefined,
    customTitle: options.editedInput?.trim()
      ? generateConciseTitle(options.editedInput.trim(), orig.pipelineName)
      : orig.title,
    sourceRunId: orig.id,
    initialStepIndex,
    extraContextNote: extraNotes.join('\n\n'),
  });
}

export function injectGuidanceToRun(hub: Hub, runId: string, content: string): RunRecord | undefined {
  const run = hub.store.getRun(runId);
  if (!run) return undefined;
  const trimmed = content.trim();
  if (!trimmed) return run;

  run.contextText = run.contextText
    ? `${run.contextText}\n\n### 人工介入补充指令\n${trimmed}`
    : `### 人工介入补充指令\n${trimmed}`;

  appendMessage(hub, run, {
    runId: run.id,
    stepId: run.currentStepId || 'inject',
    round: run.round,
    fromAgentId: 'human',
    toAgentId: 'hub',
    role: 'user',
    content: `[人工补充指导] ${trimmed}`,
  });

  return hub.store.getRun(runId);
}

export async function sendDirectMessage(
  hub: Hub,
  params: DirectMessageParams
): Promise<{
  runId: string;
  taskId?: string;
  reply?: string;
  status: string;
}> {
  const target = hub.store.getAgent(params.toAgentId);
  if (!target) {
    throw new Error(`Target agent "${params.toAgentId}" not found`);
  }

  const now = new Date().toISOString();
  const run: RunRecord = {
    id: `run_${crypto.randomBytes(6).toString('hex')}`,
    pipelineId: 'direct-message',
    pipelineName: `点对点消息 → ${target.name}`,
    initiatorAgentId: params.fromAgentId,
    input: params.content,
    contextText: '',
    status: 'running',
    currentStepId: 'direct',
    round: 1,
    maxRounds: 1,
    messages: [],
    logs: [],
    roundSnapshots: [],
    sessions: {},
    finalOutput: '',
    createdAt: now,
    updatedAt: now,
  };

  const abortController = new AbortController();
  hub.store.saveRun(run);
  hub.registerRunControl(run.id, {
    abortController,
    paused: false,
    resumeWaiters: [],
  });

  appendMessage(hub, run, {
    runId: run.id,
    stepId: 'direct',
    round: 1,
    fromAgentId: params.fromAgentId,
    toAgentId: target.id,
    role: 'user',
    content: params.content,
  });

  const timeoutMs = Math.max(10, params.timeoutSec ?? hub.store.getSettings().defaultTimeoutSec) * 1000;

  if (params.waitForReply === false) {
    void dispatchToAgent(hub, target, params.content, {
      runId: run.id,
      stepId: 'direct',
      fromAgentId: params.fromAgentId,
      timeoutMs,
      signal: abortController.signal,
      onLog: (stream, text) => {
        hub.appendRunLog(run.id, {
          stepId: 'direct',
          round: 1,
          agentId: target.id,
          stream,
          text,
        });
      },
    })
      .then((res) => {
        appendMessage(hub, run, {
          runId: run.id,
          stepId: 'direct',
          round: 1,
          fromAgentId: target.id,
          toAgentId: params.fromAgentId,
          role: 'assistant',
          content: res.content,
          metadata: res.metadata,
        });
        run.status = 'completed';
        run.finalOutput = res.content;
        run.delivery = buildDeliverySummary(hub, run);
        syncAndSaveRun(hub, run);
      })
      .catch((err) => {
        run.status = 'failed';
        run.error = err instanceof Error ? err.message : String(err);
        syncAndSaveRun(hub, run);
      })
      .finally(() => {
        hub.cleanupRunControl(run.id);
      });

    const pending = hub.listPendingTasks(target.id).find((t) => t.runId === run.id);
    return {
      runId: run.id,
      taskId: pending?.id,
      status: 'dispatched',
    };
  }

  try {
    const t0 = Date.now();
    const res = await dispatchToAgent(hub, target, params.content, {
      runId: run.id,
      stepId: 'direct',
      fromAgentId: params.fromAgentId,
      timeoutMs,
      signal: abortController.signal,
      onLog: (stream, text) => {
        hub.appendRunLog(run.id, {
          stepId: 'direct',
          round: 1,
          agentId: target.id,
          stream,
          text,
        });
      },
    });
    const durationMs = Date.now() - t0;

    appendMessage(hub, run, {
      runId: run.id,
      stepId: 'direct',
      round: 1,
      fromAgentId: target.id,
      toAgentId: params.fromAgentId,
      role: 'assistant',
      content: res.content,
      durationMs,
      metadata: res.metadata,
    });
    run.status = 'completed';
    run.finalOutput = res.content;
    run.delivery = buildDeliverySummary(hub, run);
    syncAndSaveRun(hub, run);
    return {
      runId: run.id,
      reply: res.content,
      status: 'completed',
    };
  } catch (err) {
    run.status = 'failed';
    run.error = err instanceof Error ? err.message : String(err);
    syncAndSaveRun(hub, run);
    throw err;
  } finally {
    hub.cleanupRunControl(run.id);
  }
}

export function formatRunAsMarkdown(hub: Hub, run: RunRecord): string {
  const heading = run.title && run.title !== run.pipelineName
    ? `${run.title} · ${run.pipelineName} (${run.id})`
    : `${run.pipelineName} (${run.id})`;
  const lines: string[] = [
    `# ${heading}`,
    `- 状态: ${run.status}${run.forceApproved ? '（人工强制放行）' : ''}`,
    `- 发起者: ${run.initiatorAgentId}`,
    `- 轮次: ${run.round}/${run.maxRounds}`,
    run.reviewScope ? `- 审查范围: ${run.reviewScope}` : '',
    run.workspaceDir ? `- 工作目录: ${run.workspaceDir}` : '',
    run.testCommand ? `- 测试命令: ${run.testCommand}` : '',
    `- 创建时间: ${run.createdAt}`,
    '',
    ...(run.forceApproved
      ? [
          `> ⚠️ **人工强制放行（未通过自动审计）**：${run.forceApproveNote || '用户已确认放行，请注意自行复核风险。'}`,
          '',
        ]
      : []),
    '## 初始需求',
    run.input,
    '',
  ].filter((l) => l !== '');

  if (run.delivery?.provenance?.length) {
    lines.push('## 执行来源与授权信息');
    for (const p of run.delivery.provenance) {
      lines.push(
        `- **${p.agentName}** (${p.adapter}${p.cliPreset ? `/${p.cliPreset}` : ''}): 模型 \`${p.model || '-'}\` · 授权: ${p.authSource || '-'} · 费用来源: ${p.billingSource || '-'}${p.sessionId ? ` · 会话: \`${p.sessionId}\`` : ''}`
      );
    }
    lines.push('');
  }

  if (run.delivery?.changedFiles?.length) {
    lines.push('## 变更文件清单', ...run.delivery.changedFiles.map((f) => `- \`${f}\``), '');
  }

  if (run.delivery?.latestTestResult) {
    lines.push(
      '## 最新自动化测试结果',
      `- 命令: \`${run.delivery.latestTestResult.command}\` (exit=${run.delivery.latestTestResult.exitCode})`,
      '```',
      run.delivery.latestTestResult.output,
      '```',
      ''
    );
  }

  lines.push('## 协作记录与修改历史');
  for (const msg of run.messages) {
    if (msg.role === 'system' && msg.metadata?.kind === 'dispatch') continue;
    const fromAgent = hub.store.getAgent(msg.fromAgentId);
    const toAgent = hub.store.getAgent(msg.toAgentId);
    const fromLabel = fromAgent ? `${fromAgent.name} (${fromAgent.id})` : msg.fromAgentId;
    const toLabel = toAgent ? `${toAgent.name} (${toAgent.id})` : msg.toAgentId;
    const verdictBadge = msg.verdict ? ` [VERDICT: ${msg.verdict}]` : '';
    lines.push(
      `### [Round ${msg.round}] ${fromLabel} → ${toLabel}${verdictBadge}`,
      `_${msg.timestamp}${msg.durationMs ? ` · ${(msg.durationMs / 1000).toFixed(1)}s` : ''}_`,
      '',
      msg.content,
      ''
    );
  }

  if (run.finalOutput) {
    lines.push('## 最终审计结论 / 交付输出', run.finalOutput, '');
  }
  return lines.join('\n');
}
