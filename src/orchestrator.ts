import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  collectRoundEvidence,
  execGitCommand,
  type CollectedEvidence,
} from './orchestrator/evidence';
import { dispatchToAgent } from './adapters';
import { createWorkspaceCheckpoint } from './checkpoints';
import {
  evaluateAgentReadOnlyCapability,
  evaluateAgentWriteCapability,
  generateConciseTitle,
  inferCollabMode,
  parseCodeReviewIssues,
} from './diagnostics';
import { StaleRunStateError, ValidationError } from './errors';
import {
  captureGateArtifactBasis,
  saveGateBaseline,
  verifyGateArtifactBasis,
} from './gate-artifact';
import {
  createHandoffId,
  getRunRelayBoardPath,
  syncRelayBoardFiles,
  upsertRunHandoff,
} from './handoff-relay';
import type { Hub } from './hub';
import {
  assertTakeoverWriteCapable,
  BINDING_SOURCE_LABELS,
  resolvePipelineStepBindings,
  resolveSummarizerAgentId,
  resolveTakeoverAuditorId,
} from './role-resolution';
import { buildProjectContextPrompt } from './store';
import { redactSecrets } from './model-discovery/types';
import {
  buildPipelineRunSnapshot,
  createNodeExecutionId,
  getRunCapabilities,
  computePipelineCapabilities,
  getSnapshotAsPipeline,
  inspectPromptTemplate,
  isBuiltinPipeline,
  mapPurposeToCollabMode,
  renderTemplateString,
  sanitizeCredentialRef,
  validatePipelineDefinition,
} from './pipeline-engine';
import {
  arePipelineStepsSemanticallyEqual,
  compileWorkflowGraphToSteps,
} from './workflow-graph';
import type {
  AgentConfig,
  AuditVerdict,
  CollabMode,
  DeliveryProvenance,
  DeliverySummary,
  FileChangeSummary,
  FinalizationRoundRecord,
  HumanGateAction,
  HumanGateState,
  MessageRecord,
  NodeExecutionRecord,
  PersistedStepOutput,
  PipelineCapabilities,
  PipelineConfig,
  PipelineStep,
  ReviewScope,
  RoundSnapshot,
  RunContinuationState,
  RunRecord,
  SnapshotAgentBinding,
  StepRunOverride,
} from './types';
import {
  captureWorkspaceSnapshot,
  diffWorkspaceSnapshots,
  type WorkspaceSnapshot,
} from './workspace-snapshot';

export { ValidationError };

export interface StartPipelineParams {
  pipelineId: string;
  expectedPipelineVersion?: number;
  input: string;
  initiatorAgentId?: string;
  projectId?: string;
  attachProjectContext?: boolean;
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
  stepOverrides?: Record<string, StepRunOverride>;
  customTitle?: string;
  sourceRunId?: string;
  executionScopeId?: string;
  runOrigin?: RunRecord['runOrigin'];
  finalFixByAuditor?: boolean;
  maxFinalFixRoundsOverride?: number;
  finalReviewerAgentId?: string;
  initialStepIndex?: number;
  initialRound?: number;
  initialStepOutputs?: Record<string, string>;
  initialPrevOutput?: string;
  initialLastAudit?: string;
  initialContinuationState?: RunContinuationState;
  extraContextNote?: string;
  /** External caller identity (MCP/REST). Never implies the coordinator role. */
  callerIdentity?: string;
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

export { collectRoundEvidence, type CollectedEvidence };

function resolveEffectiveTestCommand(
  caps: PipelineCapabilities,
  run: Pick<RunRecord, 'testCommand'>,
  step?: Pick<PipelineStep, 'testCommand'>
): string | undefined {
  if (!caps.allowsTestCommand) return undefined;
  return step?.testCommand?.trim() || run.testCommand?.trim() || undefined;
}

function evaluateCompletionGate(params: {
  run: RunRecord;
  verdict?: AuditVerdict;
  evidence: CollectedEvidence;
  requiresAuditVerdict: boolean;
  requiresDeliverableFiles: boolean;
  effectiveTestCommand?: string;
  blockingError?: string;
}): { passed: boolean; reason?: string } {
  if (params.blockingError) {
    return { passed: false, reason: params.blockingError };
  }
  if (params.requiresAuditVerdict && params.verdict !== 'APPROVE') {
    return {
      passed: false,
      reason:
        params.verdict === 'REJECT'
          ? '最终审计结论为未通过 (REJECT)'
          : '未收到合法明确的审计通过结论 ([VERDICT: APPROVE])',
    };
  }
  const requiredTestCmd =
    params.effectiveTestCommand?.trim() || params.run.testCommand?.trim() || '';
  if (requiredTestCmd) {
    if (!params.evidence.testResult) {
      return {
        passed: false,
        reason: `已配置测试命令「${requiredTestCmd}」但未获取到测试执行结果，禁止自动放行`,
      };
    }
    if (params.evidence.testResult.exitCode !== 0) {
      return {
        passed: false,
        reason: `自动化测试未通过（命令: ${params.evidence.testResult.command}，退出码: ${params.evidence.testResult.exitCode}），禁止自动放行`,
      };
    }
  } else if (params.evidence.testResult && params.evidence.testResult.exitCode !== 0) {
    return {
      passed: false,
      reason: `自动化测试未通过（命令: ${params.evidence.testResult.command}，退出码: ${params.evidence.testResult.exitCode}），禁止自动放行`,
    };
  }
  if (params.requiresDeliverableFiles) {
    const dir = params.run.workspaceDir?.trim();
    if (!dir || !fs.existsSync(dir) || params.evidence.fileChanges.totalProjectFiles === 0) {
      return {
        passed: false,
        reason: '工作目录中未检测到真实存在的交付文件，禁止空目录自动放行',
      };
    }
  }
  return { passed: true };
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
  return renderTemplateString(template, vars);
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

function mergeMessagesById(
  latestMsgs: MessageRecord[] | undefined,
  runMsgs: MessageRecord[] | undefined
): MessageRecord[] {
  const byId = new Map<string, { msg: MessageRecord; order: number; ts: number }>();
  let seq = 0;
  const push = (m: MessageRecord) => {
    if (!m || !m.id) return;
    if (!byId.has(m.id)) {
      const parsed = Date.parse(m.timestamp || '');
      byId.set(m.id, {
        msg: m,
        order: seq++,
        ts: Number.isFinite(parsed) ? parsed : 0,
      });
    }
  };
  for (const m of latestMsgs || []) push(m);
  for (const m of runMsgs || []) push(m);
  return Array.from(byId.values())
    .sort((a, b) => (a.ts !== b.ts ? a.ts - b.ts : a.order - b.order))
    .map((entry) => entry.msg);
}

function mergeLoopAlerts(
  latestAlerts: RunRecord['loopAlerts'],
  runAlerts: RunRecord['loopAlerts']
): NonNullable<RunRecord['loopAlerts']> {
  const out: NonNullable<RunRecord['loopAlerts']> = [];
  const seen = new Set<string>();
  const addAll = (list: RunRecord['loopAlerts']) => {
    for (const al of list || []) {
      if (!al) continue;
      const key = `${al.type}|${al.round}|${al.timestamp}|${al.message}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(al);
      }
    }
  };
  addAll(latestAlerts);
  addAll(runAlerts);
  return out;
}

function mergeHandoffs(
  baseList: RunRecord['handoffs'],
  incomingList: RunRecord['handoffs']
): NonNullable<RunRecord['handoffs']> {
  const byId = new Map<string, NonNullable<RunRecord['handoffs']>[number]>();
  const add = (item: NonNullable<RunRecord['handoffs']>[number]) => {
    if (!item?.handoffId) return;
    const prev = byId.get(item.handoffId);
    if (!prev) {
      byId.set(item.handoffId, item);
      return;
    }
    const pickIncoming =
      item.rev > prev.rev ||
      (item.rev === prev.rev && String(item.updatedAt || '') >= String(prev.updatedAt || ''));
    const winner = pickIncoming ? item : prev;
    const loser = pickIncoming ? prev : item;
    byId.set(item.handoffId, {
      ...winner,
      submissionHash: winner.submissionHash || loser.submissionHash,
      submittedContent: winner.submittedContent ?? loser.submittedContent,
      submittedVerdict: winner.submittedVerdict ?? loser.submittedVerdict,
    });
  };
  for (const item of baseList || []) add(item);
  for (const item of incomingList || []) add(item);
  return Array.from(byId.values());
}

function mergeNodeExecutions(
  baseList: RunRecord['nodeExecutions'],
  incomingList: RunRecord['nodeExecutions']
): NodeExecutionRecord[] {
  const byId = new Map<string, NodeExecutionRecord>();
  for (const item of baseList || []) {
    if (item?.executionId) byId.set(item.executionId, item);
  }
  for (const item of incomingList || []) {
    if (item?.executionId) byId.set(item.executionId, item);
  }
  return Array.from(byId.values());
}

function mergeCheckpointsById(
  latestCps: RunRecord['checkpoints'],
  runCps: RunRecord['checkpoints']
): NonNullable<RunRecord['checkpoints']> {
  const out: NonNullable<RunRecord['checkpoints']> = [];
  const seen = new Set<string>();
  const addAll = (list: RunRecord['checkpoints']) => {
    for (const cp of list || []) {
      if (!cp || !cp.id || seen.has(cp.id)) continue;
      seen.add(cp.id);
      out.push(cp);
    }
  };
  addAll(latestCps);
  addAll(runCps);
  return out;
}

function applyControlFields(target: RunRecord, source: RunRecord): void {
  target.controlRevision = source.controlRevision ?? target.controlRevision ?? 0;
  target.maxRounds = source.maxRounds;
  target.finalFixByAuditor = source.finalFixByAuditor;
  target.finalFixMaxRounds = source.finalFixMaxRounds;
  target.stopAfterCurrentRound = source.stopAfterCurrentRound;
  target.skipToManualReview = source.skipToManualReview;
  target.triggerAuditorFixRequested = source.triggerAuditorFixRequested;
}

function pullLatestControlState(hub: Hub, run: RunRecord): RunRecord | undefined {
  const latest = hub.store.getRun(run.id);
  if (!latest) return undefined;
  run.messages = mergeMessagesById(latest.messages, run.messages);
  run.loopAlerts = mergeLoopAlerts(latest.loopAlerts, run.loopAlerts);
  run.checkpoints = mergeCheckpointsById(latest.checkpoints, run.checkpoints);
  if ((latest.controlRevision ?? 0) > (run.controlRevision ?? 0)) {
    applyControlFields(run, latest);
  }
  return latest;
}

function isTerminalStatus(s: RunRecord['status']): boolean {
  return s === 'completed' || s === 'aborted' || s === 'failed' || s === 'review_failed';
}

function syncAndSaveRun(
  hub: Hub,
  run: RunRecord,
  opts?: { writeControl?: boolean; clearTriggerAuditorFix?: boolean; allowStatusTransition?: boolean }
): void {
  const latest = hub.store.getRun(run.id);

  if (latest) {
    run.logs = latest.logs;
    if (latest.contextText && latest.contextText.length > (run.contextText || '').length) {
      run.contextText = latest.contextText;
    }
    run.checkpoints = mergeCheckpointsById(latest.checkpoints, run.checkpoints);
    run.messages = mergeMessagesById(latest.messages, run.messages);
    run.loopAlerts = mergeLoopAlerts(latest.loopAlerts, run.loopAlerts);
    if (latest.handoffs?.length || run.handoffs?.length) {
      run.handoffs = mergeHandoffs(latest.handoffs, run.handoffs);
    }
    if (latest.relayBoardPath && !run.relayBoardPath) {
      run.relayBoardPath = latest.relayBoardPath;
    }
    run.nodeExecutions = opts?.writeControl
      ? mergeNodeExecutions(run.nodeExecutions, latest.nodeExecutions)
      : mergeNodeExecutions(latest.nodeExecutions, run.nodeExecutions);

    if (latest.deletedAt) {
      run.deletedAt = latest.deletedAt;
    }

    if (opts?.writeControl && !opts?.allowStatusTransition) {
      // User control writes only update control fields + control history, never rewinding live execution progress
      run.status = latest.status;
      run.currentStepId = latest.currentStepId;
      run.round = latest.round;
      run.finalFixRound = latest.finalFixRound;
      run.finalFixBatchCount = latest.finalFixBatchCount;
      run.finalFixBatchSource = latest.finalFixBatchSource;
      run.finalFixBatchExecuted = latest.finalFixBatchExecuted;
      if (latest.finalizationHistory && latest.finalizationHistory.length > (run.finalizationHistory || []).length) {
        run.finalizationHistory = latest.finalizationHistory;
      }
      if (latest.roundSnapshots && latest.roundSnapshots.length > (run.roundSnapshots || []).length) {
        run.roundSnapshots = latest.roundSnapshots;
      }
      if (latest.sessions) run.sessions = latest.sessions;
      if (latest.fileChanges) run.fileChanges = latest.fileChanges;
      if (latest.delivery) run.delivery = latest.delivery;
      if (latest.finalOutput && !run.finalOutput) run.finalOutput = latest.finalOutput;
      if (latest.error !== undefined && run.status !== 'running') run.error = latest.error;
      if (latest.errorInfo && run.status !== 'running') run.errorInfo = latest.errorInfo;
    } else if (!opts?.writeControl) {
      if ((latest.controlRevision ?? 0) > (run.controlRevision ?? 0)) {
        applyControlFields(run, latest);
      }
      if (opts?.clearTriggerAuditorFix) {
        run.triggerAuditorFixRequested = false;
      }
    }
  } else if (opts?.clearTriggerAuditorFix) {
    run.triggerAuditorFixRequested = false;
  }

  // Active pause request takes precedence over transient in-flight progress saves unless reaching terminal state
  if (!isTerminalStatus(run.status) && !opts?.allowStatusTransition && hub.isRunPaused(run.id)) {
    run.status = 'paused';
  }

  run.stateRevision = Math.max(run.stateRevision ?? 0, latest?.stateRevision ?? 0) + 1;
  run.updatedAt = new Date().toISOString();
  hub.store.saveRun(run);
  const savedSnapshot = hub.store.getRun(run.id);
  if (savedSnapshot?.errorInfo) {
    run.errorInfo = savedSnapshot.errorInfo;
  }
  hub.emit('run:updated', savedSnapshot || structuredClone(run));
}

function assertRunWritable(
  hub: Hub,
  runId: string,
  expected: { expectedStateRevision?: number; expectedGateId?: string; allowAborted?: boolean }
): RunRecord | undefined {
  const latest = hub.store.getRun(runId);
  if (!latest) return undefined;
  if (!expected.allowAborted && latest.status === 'aborted') {
    throw new StaleRunStateError('任务已被中止，已拒绝过期异步状态写入', 'run_aborted');
  }
  if (
    expected.expectedStateRevision !== undefined &&
    (latest.stateRevision ?? 0) !== expected.expectedStateRevision
  ) {
    throw new StaleRunStateError(
      `任务状态版本已变更（预期 ${expected.expectedStateRevision}，当前 ${latest.stateRevision ?? 0}），已拒绝过期写入`,
      'stale_state_revision'
    );
  }
  if (
    expected.expectedGateId !== undefined &&
    latest.humanGate?.gateId !== expected.expectedGateId
  ) {
    throw new StaleRunStateError('门禁已更迭或失效，已拒绝过期协程写入', 'stale_gate_id');
  }
  return latest;
}

function archiveHumanGateHistory(run: RunRecord, gate: HumanGateState): void {
  run.humanGateHistory = Array.isArray(run.humanGateHistory) ? run.humanGateHistory : [];
  const idx = run.humanGateHistory.findIndex((g) => g.gateId === gate.gateId);
  const copy = structuredClone(gate);
  if (idx >= 0) {
    run.humanGateHistory[idx] = copy;
  } else {
    run.humanGateHistory.push(copy);
  }
}

function getLatestGateRecord(run: RunRecord): HumanGateState | undefined {
  if (run.humanGate) return run.humanGate;
  if (Array.isArray(run.humanGateHistory) && run.humanGateHistory.length > 0) {
    return run.humanGateHistory[run.humanGateHistory.length - 1];
  }
  return undefined;
}

function findGateRecord(run: RunRecord, gateId: string): HumanGateState | undefined {
  if (run.humanGate?.gateId === gateId) return run.humanGate;
  return (run.humanGateHistory || []).find((g) => g.gateId === gateId);
}

function formatHumanAnnotationPrefix(decidedBy: string, note: string): string {
  return `【人工批注（${decidedBy}）】${note}`;
}

function formatHumanRejectContent(decidedBy: string, note: string): string {
  return `【人工确认退回（${decidedBy}）】${note || '（未填写批注）'}`;
}

function validateRoundInt(val: unknown, label: string, min: number, max: number): number {
  if (typeof val !== 'number' || !Number.isInteger(val) || val < min || val > max) {
    throw new ValidationError(`${label}必须为 ${min} 到 ${max} 之间的整数（当前值：${String(val)}）`);
  }
  return val;
}

function normalizeAuditFingerprint(text: string): string {
  return String(text || '')
    .replace(/\[VERDICT:\s*(?:APPROVE|REJECT)\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

function pushLoopAlert(
  hub: Hub,
  run: RunRecord,
  alert: {
    type: 'no_file_change' | 'repeated_audit_issue' | 'max_rounds_reached' | 'control_action';
    round: number;
    message: string;
  }
): void {
  run.loopAlerts = Array.isArray(run.loopAlerts) ? run.loopAlerts : [];
  run.loopAlerts.push({
    ...alert,
    timestamp: new Date().toISOString(),
  });
  hub.appendRunLog(run.id, {
    stepId: run.currentStepId || 'guard',
    round: alert.round,
    agentId: 'hub',
    stream: alert.type === 'control_action' ? 'info' : 'stderr',
    text: `[防死循环/调度] ${alert.message}`,
  });
}

function appendMessage(
  hub: Hub,
  run: RunRecord,
  msg: Omit<MessageRecord, 'id' | 'timestamp'>,
  opts?: { writeControl?: boolean }
): MessageRecord {
  const full: MessageRecord = {
    ...msg,
    id: `msg_${crypto.randomBytes(6).toString('hex')}`,
    timestamp: new Date().toISOString(),
  };
  run.messages.push(full);
  syncAndSaveRun(hub, run, opts);
  hub.emit('message:created', { runId: run.id, message: full });
  return full;
}

function ensureContinuationState(run: RunRecord): RunContinuationState {
  if (!run.continuationState || run.continuationState.schemaVersion !== 1) {
    run.continuationState = {
      schemaVersion: 1,
      stepOutputs: {},
      byRound: {},
    };
  }
  if (!run.continuationState.stepOutputs) {
    run.continuationState.stepOutputs = {};
  }
  if (!run.continuationState.byRound) {
    run.continuationState.byRound = {};
  }
  return run.continuationState;
}

function recordStepContinuationOutput(run: RunRecord, entry: PersistedStepOutput): void {
  const cont = ensureContinuationState(run);
  const copy: PersistedStepOutput = { ...entry };
  cont.stepPhase = 'completed';
  cont.stepOutputs[copy.stepId] = copy;
  const roundKey = String(copy.round || 1);
  if (!cont.byRound) cont.byRound = {};
  if (!cont.byRound[roundKey]) cont.byRound[roundKey] = {};
  cont.byRound[roundKey][copy.stepId] = { ...copy };
  cont.prevOutput = {
    stepId: copy.stepId,
    round: copy.round,
    content: copy.content,
    sourceRunId: copy.sourceRunId,
    recordedAt: copy.recordedAt,
  };
  if (copy.role === 'audit') {
    cont.lastAudit = {
      stepId: copy.stepId,
      round: copy.round,
      verdict: copy.verdict,
      content: copy.content,
      sourceRunId: copy.sourceRunId,
      recordedAt: copy.recordedAt,
    };
  }
}

function commitStepEntry(
  hub: Hub,
  run: RunRecord,
  step: PipelineStep,
  opts: {
    round?: number;
    entryTransition: 'start' | 'linear' | 'loop_back';
    actualPrevStepId?: string;
    stepRetryCount: number;
  }
): void {
  if (typeof opts.round === 'number' && opts.round >= 1) {
    run.round = opts.round;
  }
  run.currentStepId = step.id;
  run.status = hub.isRunPaused(run.id) ? 'paused' : 'running';
  const cont = ensureContinuationState(run);
  cont.currentRound = run.round;
  cont.currentStepId = step.id;
  cont.entryTransition = opts.entryTransition;
  cont.actualPrevStepId = opts.actualPrevStepId;
  cont.stepRetryCount = opts.stepRetryCount;
  cont.stepPhase = 'preparing';
  run.lastFailure = undefined;
  syncAndSaveRun(hub, run);
}

function recordLastFailure(run: RunRecord): void {
  const stepId = run.currentStepId;
  if (!stepId) return;
  const snap = run.pipelineSnapshot;
  const phase = run.continuationState?.stepPhase || 'preparing';
  let binding: SnapshotAgentBinding | undefined;
  if (stepId === 'final-audit') {
    binding =
      snap?.finalReviewerBinding ||
      snap?.agentBindings?.find((b) => {
        const st = snap.steps.find((s) => s.id === b.stepId);
        return st?.stepType === 'audit';
      });
  } else if (stepId === 'auditor-fix') {
    binding = snap?.agentBindings?.find((b) => {
      const st = snap.steps.find((s) => s.id === b.stepId);
      return st?.stepType === 'audit';
    });
  } else {
    binding = findFrozenBinding(run, { id: stepId, agentId: '' });
  }
  const exec = [...(run.nodeExecutions || [])]
    .reverse()
    .find((e) => e.stepId === stepId && e.round === run.round);
  const useExec = phase !== 'preparing' && exec;
  const agentId = (useExec ? exec.agentId : undefined) || binding?.agentId;
  if (!agentId) return;
  run.lastFailure = {
    stepId,
    stepName: binding?.stepName || snap?.steps.find((s) => s.id === stepId)?.name,
    round: run.round,
    attempt: useExec ? exec.attempt : undefined,
    executionId: useExec ? exec.executionId : undefined,
    stepPhase: phase,
    agentId,
    agentName: (useExec ? exec.agentName : undefined) || binding?.agentName || agentId,
    bindingSource: binding?.bindingSource,
    recordedAt: new Date().toISOString(),
  };
}

function resolveUpstreamContinuationForRetry(
  hub: Hub,
  orig: RunRecord,
  resolvedSteps: PipelineStep[],
  initialStepIndex: number,
  isContinueStage: boolean
): {
  resumeRound: number;
  continuationState?: RunContinuationState;
  initialStepOutputs: Record<string, string>;
  initialPrevOutput: string;
  initialLastAudit: string;
} {
  if (!isContinueStage) {
    return {
      resumeRound: 1,
      continuationState: undefined,
      initialStepOutputs: {},
      initialPrevOutput: '',
      initialLastAudit: '',
    };
  }

  if (orig.currentStepId && !resolvedSteps.some((s) => s.id === orig.currentStepId)) {
    throw new ValidationError(
      `无法继续任务「${orig.id}」：失败节点「${orig.currentStepId}」不存在于当前工作流步骤中，请改用「保留改动从头重试」。`,
      400
    );
  }
  const origContCheck = orig.continuationState;
  if (origContCheck) {
    if (origContCheck.currentStepId && orig.currentStepId && origContCheck.currentStepId !== orig.currentStepId) {
      throw new ValidationError(
        `任务「${orig.id}」当前节点（${orig.currentStepId}）与执行游标（${origContCheck.currentStepId}）不一致，无法安全从失败阶段继续；请改用「保留改动从头重试」。`,
        400
      );
    }
    if (
      typeof origContCheck.currentRound === 'number' &&
      typeof orig.round === 'number' &&
      origContCheck.currentRound !== orig.round
    ) {
      throw new ValidationError(
        `任务「${orig.id}」当前轮次（第 ${orig.round} 轮）与执行游标（第 ${origContCheck.currentRound} 轮）不一致，无法安全从失败阶段继续；请改用「保留改动从头重试」。`,
        400
      );
    }
    if (origContCheck.actualPrevStepId && !resolvedSteps.some((s) => s.id === origContCheck.actualPrevStepId)) {
      throw new ValidationError(
        `任务「${orig.id}」的执行游标前驱节点「${origContCheck.actualPrevStepId}」无效，无法安全继续；请改用「保留改动从头重试」。`,
        400
      );
    }
  }

  const MAX_ANCESTOR_DEPTH = 32;
  const chain: RunRecord[] = [];
  const visited = new Set<string>();
  let cursor: RunRecord | undefined = orig;
  let missingAncestorRunId: string | undefined;
  let cycleDetected = false;

  const isIsolatedScopeRoot = (r: RunRecord): boolean =>
    r.runOrigin === 'fresh' ||
    r.runOrigin === 'duplicate' ||
    r.runOrigin === 'keep_changes' ||
    r.runOrigin === 'extend_timeout' ||
    (Boolean(r.executionScopeId) && r.executionScopeId === r.id);

  while (cursor) {
    if (visited.has(cursor.id)) {
      cycleDetected = true;
      break;
    }
    visited.add(cursor.id);
    chain.push(cursor);
    if (isIsolatedScopeRoot(cursor)) {
      break;
    }
    const parentId = cursor.sourceRunId?.trim();
    if (!parentId) break;
    if (visited.has(parentId)) {
      cycleDetected = true;
      break;
    }
    if (chain.length >= MAX_ANCESTOR_DEPTH) {
      break;
    }
    const parent = hub.store.getRun(parentId);
    if (!parent) {
      missingAncestorRunId = parentId;
      break;
    }
    if (
      cursor.executionScopeId &&
      parent.executionScopeId &&
      parent.executionScopeId !== cursor.executionScopeId
    ) {
      break;
    }
    cursor = parent;
  }

  const orderedChain = chain.reverse();
  const priorSteps = resolvedSteps.slice(0, initialStepIndex);
  const priorStepIds = new Set(priorSteps.map((s) => s.id));
  const allStepIds = new Set(resolvedSteps.map((s) => s.id));
  const allStepIdList = resolvedSteps.map((s) => s.id);
  const targetStep = resolvedSteps[initialStepIndex];
  const resumeRound = Math.max(1, orig.continuationState?.currentRound ?? orig.round ?? 1);

  const stepOutputs: Record<string, PersistedStepOutput> = {};
  const byRound: Record<string, Record<string, PersistedStepOutput>> = {};
  let chronologicalPrevOutput: RunContinuationState['prevOutput'] | undefined;
  let lastAudit: RunContinuationState['lastAudit'] | undefined;

  for (const anc of orderedChain) {
    const ancCont = anc.continuationState;
    if (ancCont) {
      for (const [sid, entry] of Object.entries(ancCont.stepOutputs || {})) {
        if (allStepIds.has(sid) && entry && typeof entry.content === 'string') {
          stepOutputs[sid] = { ...entry };
        }
      }
      for (const [rk, roundMap] of Object.entries(ancCont.byRound || {})) {
        if (!roundMap || typeof roundMap !== 'object') continue;
        for (const [sid, entry] of Object.entries(roundMap)) {
          if (allStepIds.has(sid) && entry && typeof entry.content === 'string') {
            if (!byRound[rk]) byRound[rk] = {};
            byRound[rk][sid] = { ...entry };
          }
        }
      }
      if (
        ancCont.prevOutput &&
        allStepIds.has(ancCont.prevOutput.stepId) &&
        typeof ancCont.prevOutput.content === 'string'
      ) {
        chronologicalPrevOutput = { ...ancCont.prevOutput };
      }
      if (
        ancCont.lastAudit &&
        allStepIds.has(ancCont.lastAudit.stepId) &&
        typeof ancCont.lastAudit.content === 'string'
      ) {
        lastAudit = { ...ancCont.lastAudit };
      }
    }

    for (const m of anc.messages || []) {
      if (m.role !== 'assistant' && m.role !== 'audit') continue;
      if (typeof m.content !== 'string') continue;
      if (m.content.startsWith('[格式未识别，自动重试审计')) continue;

      if (m.metadata?.kind === 'gate_block') {
        if (!(ancCont?.lastAudit && ancCont.lastAudit.sourceRunId === anc.id)) {
          lastAudit = {
            stepId: m.stepId,
            round: m.round || 1,
            verdict: 'REJECT',
            content: m.content,
            sourceRunId: anc.id,
            recordedAt: m.timestamp,
          };
        }
        continue;
      }

      if (allStepIds.has(m.stepId)) {
        const existingFromAnc = ancCont?.stepOutputs?.[m.stepId];
        if (!existingFromAnc || existingFromAnc.sourceRunId !== anc.id) {
          const roundNum = m.round || 1;
          const entry: PersistedStepOutput = {
            stepId: m.stepId,
            round: roundNum,
            role: m.role === 'audit' ? 'audit' : 'assistant',
            content: m.content,
            verdict: m.verdict,
            sourceRunId: anc.id,
            recordedAt: m.timestamp,
          };
          stepOutputs[m.stepId] = entry;
          const rk = String(roundNum);
          if (!byRound[rk]) byRound[rk] = {};
          byRound[rk][m.stepId] = { ...entry };
          chronologicalPrevOutput = {
            stepId: m.stepId,
            round: roundNum,
            content: m.content,
            sourceRunId: anc.id,
            recordedAt: m.timestamp,
          };
        }
      }

      if (m.role === 'audit' && allStepIds.has(m.stepId)) {
        const existingAuditFromAnc = ancCont?.lastAudit;
        if (!existingAuditFromAnc || existingAuditFromAnc.sourceRunId !== anc.id) {
          lastAudit = {
            stepId: m.stepId,
            round: m.round || 1,
            verdict: m.verdict,
            content: m.content,
            sourceRunId: anc.id,
            recordedAt: m.timestamp,
          };
        }
      }
    }
  }

  // Determine runtime entry transition and actual predecessor step ID (distinguishing loop_back from static linear order)
  const immediateLinearPrevStep = initialStepIndex > 0 ? resolvedSteps[initialStepIndex - 1] : undefined;
  let entryTransition: 'start' | 'linear' | 'loop_back';
  let actualPrevStepId: string | undefined;
  let prevOutput: RunContinuationState['prevOutput'] | undefined;

  const origCont = orig.continuationState;
  const hasAuthoritativeCursor =
    origCont?.entryTransition !== undefined &&
    (!origCont.currentStepId || origCont.currentStepId === targetStep.id);

  if (hasAuthoritativeCursor && origCont?.entryTransition) {
    entryTransition = origCont.entryTransition;
    actualPrevStepId = origCont.actualPrevStepId;
    if (entryTransition === 'start') {
      prevOutput = undefined;
    } else if (actualPrevStepId) {
      if (
        origCont.prevOutput &&
        origCont.prevOutput.stepId === actualPrevStepId &&
        typeof origCont.prevOutput.content === 'string'
      ) {
        prevOutput = { ...origCont.prevOutput };
      } else if (Object.prototype.hasOwnProperty.call(stepOutputs, actualPrevStepId)) {
        const entry = stepOutputs[actualPrevStepId];
        prevOutput = {
          stepId: entry.stepId,
          round: entry.round,
          content: entry.content,
          sourceRunId: entry.sourceRunId,
          recordedAt: entry.recordedAt,
        };
      }
    }
  } else {
    // Legacy compatibility fallback when orig lacks persisted runtime cursor fields
    const loopSourceAuditSteps = resolvedSteps.filter(
      (s) => s.stepType === 'audit' && s.loopTargetStepId === targetStep.id
    );
    if (resumeRound > 1) {
      if (
        chronologicalPrevOutput &&
        loopSourceAuditSteps.some((s) => s.id === chronologicalPrevOutput.stepId)
      ) {
        entryTransition = 'loop_back';
        actualPrevStepId = chronologicalPrevOutput.stepId;
        prevOutput = { ...chronologicalPrevOutput };
      } else if (
        immediateLinearPrevStep &&
        chronologicalPrevOutput &&
        chronologicalPrevOutput.stepId === immediateLinearPrevStep.id &&
        chronologicalPrevOutput.round === resumeRound
      ) {
        entryTransition = 'linear';
        actualPrevStepId = immediateLinearPrevStep.id;
        prevOutput = { ...chronologicalPrevOutput };
      } else if (loopSourceAuditSteps.length > 0) {
        entryTransition = 'loop_back';
        actualPrevStepId =
          lastAudit && loopSourceAuditSteps.some((s) => s.id === lastAudit.stepId)
            ? lastAudit.stepId
            : loopSourceAuditSteps[0].id;
        if (Object.prototype.hasOwnProperty.call(stepOutputs, actualPrevStepId)) {
          const entry = stepOutputs[actualPrevStepId];
          prevOutput = {
            stepId: entry.stepId,
            round: entry.round,
            content: entry.content,
            sourceRunId: entry.sourceRunId,
            recordedAt: entry.recordedAt,
          };
        } else if (lastAudit && lastAudit.stepId === actualPrevStepId) {
          prevOutput = {
            stepId: lastAudit.stepId,
            round: lastAudit.round,
            content: lastAudit.content,
            sourceRunId: lastAudit.sourceRunId,
            recordedAt: lastAudit.recordedAt,
          };
        }
      } else if (immediateLinearPrevStep) {
        entryTransition = 'linear';
        actualPrevStepId = immediateLinearPrevStep.id;
        if (Object.prototype.hasOwnProperty.call(stepOutputs, actualPrevStepId)) {
          const entry = stepOutputs[actualPrevStepId];
          prevOutput = {
            stepId: entry.stepId,
            round: entry.round,
            content: entry.content,
            sourceRunId: entry.sourceRunId,
            recordedAt: entry.recordedAt,
          };
        }
      } else {
        entryTransition = 'start';
        actualPrevStepId = undefined;
        prevOutput = undefined;
      }
    } else if (immediateLinearPrevStep) {
      entryTransition = 'linear';
      actualPrevStepId = immediateLinearPrevStep.id;
      if (Object.prototype.hasOwnProperty.call(stepOutputs, actualPrevStepId)) {
        const entry = stepOutputs[actualPrevStepId];
        prevOutput = {
          stepId: entry.stepId,
          round: entry.round,
          content: entry.content,
          sourceRunId: entry.sourceRunId,
          recordedAt: entry.recordedAt,
        };
      }
    } else {
      entryTransition = 'start';
      actualPrevStepId = undefined;
      prevOutput = undefined;
    }
  }

  const nextStepRetryCount =
    origCont?.stepPhase === 'preparing'
      ? origCont.stepRetryCount ?? 0
      : (origCont?.stepRetryCount ?? 0) + 1;

  // Validate that all required upstream outputs referenced by remaining steps are present (distinguishing "" from missing)
  const missingReasons: string[] = [];
  const stepNameById = new Map(resolvedSteps.map((s) => [s.id, s.name || s.id]));
  const remainingSteps = resolvedSteps.slice(initialStepIndex);
  const firstResumeStep = remainingSteps[0];

  if (entryTransition !== 'start' && firstResumeStep) {
    const firstVars = new Set(inspectPromptTemplate(firstResumeStep.promptTemplate, allStepIdList).variables);
    if (firstVars.has('prev_output') && !prevOutput) {
      const prevStepName = actualPrevStepId
        ? stepNameById.get(actualPrevStepId) || actualPrevStepId
        : immediateLinearPrevStep?.name || immediateLinearPrevStep?.id || '前序节点';
      missingReasons.push(`前置步骤「${prevStepName}」的输出（{{prev_output}}）`);
    }
  }

  const expectedExecutedStepIds = new Set(priorStepIds);
  if (entryTransition === 'loop_back' && actualPrevStepId) {
    const loopFromIdx = resolvedSteps.findIndex((s) => s.id === actualPrevStepId);
    if (loopFromIdx >= initialStepIndex) {
      for (let idx = initialStepIndex; idx <= loopFromIdx; idx += 1) {
        expectedExecutedStepIds.add(resolvedSteps[idx].id);
      }
    } else {
      expectedExecutedStepIds.add(actualPrevStepId);
    }
  }

  const missingStepRefs = new Set<string>();
  let needsLastAuditFromHistory = false;
  let reachedNewAudit = false;

  for (const remStep of remainingSteps) {
    const vars = inspectPromptTemplate(remStep.promptTemplate, allStepIdList).variables;
    for (const v of vars) {
      if (v === 'last_audit' && !reachedNewAudit) {
        needsLastAuditFromHistory = true;
      }
      const m = v.match(/^step\.([a-zA-Z0-9_.-]+)\.output$/);
      if (m) {
        const refId = m[1];
        if (expectedExecutedStepIds.has(refId) && !Object.prototype.hasOwnProperty.call(stepOutputs, refId)) {
          missingStepRefs.add(refId);
        }
      }
    }
    if (remStep.stepType === 'audit') {
      reachedNewAudit = true;
    }
  }

  for (const refId of missingStepRefs) {
    missingReasons.push(`上游步骤「${stepNameById.get(refId) || refId}」的输出（{{step.${refId}.output}}）`);
  }

  const hasUpstreamAudit =
    entryTransition === 'loop_back' || resumeRound > 1 || priorSteps.some((s) => s.stepType === 'audit');
  if (needsLastAuditFromHistory && hasUpstreamAudit && !lastAudit) {
    missingReasons.push('上游审计步骤的输出（{{last_audit}}）');
  }

  if (missingReasons.length > 0) {
    const causeHints: string[] = [];
    if (missingAncestorRunId) {
      causeHints.push(`来源任务「${missingAncestorRunId}」已不存在`);
    }
    if (cycleDetected) {
      causeHints.push('检测到任务来源链存在循环引用');
    }
    const hintSuffix = causeHints.length > 0 ? `（${causeHints.join('，')}）` : '';
    throw new ValidationError(
      `无法从步骤「${firstResumeStep?.name || orig.currentStepId || ''}」继续执行：缺少必要的历史上下文：${missingReasons.join('、')}${hintSuffix}。请改用「保留改动从头重试」或从更早阶段重新执行。`,
      400
    );
  }

  const initialStepOutputs: Record<string, string> = {};
  for (const [sid, entry] of Object.entries(stepOutputs)) {
    initialStepOutputs[sid] = entry.content;
  }

  const continuationState: RunContinuationState = {
    schemaVersion: 1,
    currentRound: resumeRound,
    currentStepId: targetStep.id,
    entryTransition,
    actualPrevStepId,
    stepRetryCount: nextStepRetryCount,
    stepPhase: 'preparing',
    ...(orig.continuationState?.approvedGateBasisRef && !orig.continuationState.approvedGateBasisRef.verifiedBeforeDispatch
      ? { approvedGateBasisRef: structuredClone(orig.continuationState.approvedGateBasisRef) }
      : {}),
    stepOutputs,
    byRound,
    prevOutput,
    lastAudit,
  };

  return {
    resumeRound,
    continuationState,
    initialStepOutputs,
    initialPrevOutput: prevOutput?.content ?? '',
    initialLastAudit: lastAudit?.content ?? '',
  };
}

function buildDeliverySummary(hub: Hub, run: RunRecord): DeliverySummary {
  const workMessages = run.messages.filter((m) => m.role === 'assistant');
  const auditMessages = run.messages.filter((m) => m.role === 'audit');
  const lastWork = workMessages[workMessages.length - 1];
  const lastAudit = auditMessages[auditMessages.length - 1];

  const provenanceMap = new Map<string, DeliveryProvenance>();
  const bindingMap = new Map(
    (run.pipelineSnapshot?.agentBindings || []).map((b) => [b.agentId, b])
  );
  for (const msg of run.messages) {
    if (msg.role !== 'assistant' && msg.role !== 'audit') continue;
    const agent = hub.store.getAgent(msg.fromAgentId);
    const snapBinding = bindingMap.get(msg.fromAgentId);
    const meta = (msg.metadata || {}) as Record<string, unknown>;
    provenanceMap.set(msg.fromAgentId, {
      agentId: msg.fromAgentId,
      agentName: agent?.name || snapBinding?.agentName || msg.fromAgentId,
      adapter: agent?.adapter || snapBinding?.adapter || 'cli',
      cliPreset:
        (meta.cliPreset as DeliveryProvenance['cliPreset']) ||
        agent?.config.cliPreset ||
        snapBinding?.cliPreset,
      executablePath: typeof meta.executablePath === 'string' ? meta.executablePath : undefined,
      model:
        typeof meta.model === 'string' ? meta.model : snapBinding?.effectiveModel,
      reasoningEffort:
        typeof meta.reasoningEffort === 'string'
          ? meta.reasoningEffort
          : snapBinding?.effectiveReasoningEffort,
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
  const latestFileSnap = [...run.roundSnapshots]
    .reverse()
    .find((s) => s.fileChanges || (s.changedFiles && s.changedFiles.length > 0));
  const latestTestSnap = [...run.roundSnapshots]
    .reverse()
    .find((s) => s.testCommand !== undefined && s.testExitCode !== undefined);

  const runCaps = getRunCapabilities(run, hub.store.getPipeline(run.pipelineId));
  const isCodeReview = runCaps.purpose === 'code_review' || run.collabMode === 'code_review';
  const reviewText = lastWork?.content || lastAudit?.content || run.finalOutput || '';
  const testStatus: DeliverySummary['testStatus'] = latestTestSnap
    ? latestTestSnap.testExitCode === 0
      ? 'passed'
      : 'failed'
    : 'not_configured';
  const approvalMode: DeliverySummary['approvalMode'] = run.forceApproved
    ? 'force_approved'
    : run.status === 'completed'
      ? 'auto_approved'
      : 'unapproved';

  return {
    status: run.status,
    finalVerdict: lastAudit?.verdict,
    approvalMode,
    testStatus,
    finalImplementation: lastWork?.content || '',
    finalAudit: lastAudit?.content || '',
    remainingIssues:
      run.status === 'review_failed' ? lastAudit?.content || run.error || '' : undefined,
    changedFiles:
      latestFileSnap?.changedFiles ||
      latestSnap?.changedFiles ||
      (run.fileChanges
        ? [...run.fileChanges.added, ...run.fileChanges.modified, ...run.fileChanges.deleted]
        : []),
    fileChanges: latestFileSnap?.fileChanges || run.fileChanges,
    latestTestResult: latestTestSnap
      ? {
          command: latestTestSnap.testCommand!,
          exitCode: latestTestSnap.testExitCode!,
          output: latestTestSnap.testOutput || '',
        }
      : undefined,
    roundHistory,
    finalizationHistory:
      Array.isArray(run.finalizationHistory) && run.finalizationHistory.length > 0
        ? structuredClone(run.finalizationHistory)
        : undefined,
    provenance: Array.from(provenanceMap.values()),
    reviewIssues: isCodeReview ? parseCodeReviewIssues(reviewText) : undefined,
  };
}

function findFrozenBinding(
  run: Pick<RunRecord, 'pipelineSnapshot'>,
  step: Pick<PipelineStep, 'id' | 'agentId'>
): SnapshotAgentBinding | undefined {
  const bindings = run.pipelineSnapshot?.agentBindings;
  if (!Array.isArray(bindings) || bindings.length === 0) return undefined;
  const byStep = bindings.find((b) => b.stepId && b.stepId === step.id);
  if (byStep) return byStep;
  // Only ad-hoc steps (auditor-fix / final-audit / legacy snapshots without stepId) may fall back to agent matching.
  // A regular snapshot step must never borrow another node's binding when members are shared.
  if (bindings.some((b) => b.stepId)) {
    const isSnapshotStep = (run.pipelineSnapshot?.steps || []).some((s) => s.id === step.id);
    if (isSnapshotStep) return undefined;
  }
  return bindings.find((b) => b.agentId === step.agentId);
}

function resolveFrozenStepAgent(
  hub: Hub,
  run: RunRecord,
  step: PipelineStep,
  caps: PipelineCapabilities,
  explicitBinding?: SnapshotAgentBinding
): AgentConfig {
  const binding = explicitBinding || findFrozenBinding(run, step);
  const targetAgentId = step.agentId?.trim() || binding?.agentId || '';
  const liveAgent = targetAgentId ? hub.store.getAgent(targetAgentId) : undefined;
  if (!liveAgent) {
    throw new ValidationError(
      `节点「${step.name || step.id}」冻结绑定的 AI 成员「${binding?.agentName || targetAgentId}」不存在或已被删除，系统已禁止静默切换为其他成员。`,
      400
    );
  }
  if (binding && liveAgent.adapter !== binding.adapter) {
    throw new ValidationError(
      `节点「${step.name || step.id}」的成员「${liveAgent.name}」通道类型已由「${binding.adapter}」变更为「${liveAgent.adapter}」，与冻结快照不一致，禁止静默切换通道。`,
      400
    );
  }
  if (
    binding?.cliPreset &&
    liveAgent.adapter === 'cli' &&
    liveAgent.config.cliPreset &&
    liveAgent.config.cliPreset !== binding.cliPreset
  ) {
    throw new ValidationError(
      `节点「${step.name || step.id}」的成员「${liveAgent.name}」CLI 类型已由「${binding.cliPreset}」变更为「${liveAgent.config.cliPreset}」，与冻结快照不一致，禁止静默替换。`,
      400
    );
  }
  if (
    binding?.providerId &&
    liveAgent.adapter === binding.adapter &&
    binding.agentId === liveAgent.id
  ) {
    const liveProvider =
      liveAgent.config.apiProviderId || liveAgent.config.dshProvider || liveAgent.config.apiFormat;
    if (liveProvider && liveProvider !== binding.providerId) {
      throw new ValidationError(
        `节点「${step.name || step.id}」的成员「${liveAgent.name}」服务提供方已由「${binding.providerId}」变更为「${liveProvider}」，与冻结快照不一致，禁止静默切换。`,
        400
      );
    }
  }
  if (
    caps.readOnly ||
    step.readOnly === true ||
    step.strictReadOnly === true ||
    binding?.readOnlyEnforced === true ||
    binding?.readOnlyCapability === 'sandbox' ||
    binding?.readOnlyCapability === 'no_fs_access'
  ) {
    const ro = evaluateAgentReadOnlyCapability(liveAgent);
    if (!ro.canEnforceReadOnly) {
      throw new ValidationError(
        `节点「${step.name || step.id}」的成员「${liveAgent.name}」当前通道（${ro.label}）不再具备强制只读保护，禁止放宽只读权限继续执行。`,
        400
      );
    }
  }

  const cloned = structuredClone(liveAgent);
  const frozenModel = step.modelOverride?.trim() || binding?.effectiveModel?.trim();
  if (frozenModel) {
    cloned.config.model = frozenModel;
    cloned.config.cliModel = frozenModel;
  } else if (binding?.hasExplicitModel === false && binding.agentId === liveAgent.id) {
    // Frozen as "unspecified model": a model added to the live member later must not drift into this run
    cloned.config.model = '';
    cloned.config.cliModel = '';
  }
  const frozenEffort =
    step.reasoningEffortOverride?.trim() || binding?.effectiveReasoningEffort?.trim();
  if (frozenEffort) {
    cloned.config.reasoningEffort = frozenEffort;
    cloned.config.codexReasoningEffort = frozenEffort;
    cloned.config.dshReasoningEffort = frozenEffort;
  } else if (binding?.hasExplicitReasoningEffort === false && binding.agentId === liveAgent.id) {
    // Frozen as "unspecified reasoning effort": effort added to the live member later must not drift into this run
    cloned.config.reasoningEffort = '';
    cloned.config.codexReasoningEffort = '';
    cloned.config.dshReasoningEffort = '';
  }
  const frozenSysPrompt =
    step.systemPromptOverride?.trim() || binding?.effectiveSystemPrompt?.trim();
  if (frozenSysPrompt) {
    cloned.systemPrompt = frozenSysPrompt;
  } else if (binding?.hasExplicitSystemPrompt === true && binding.agentId === liveAgent.id) {
    // Frozen as empty system prompt: must not become the member's new live default on resume
    cloned.systemPrompt = '';
  }
  return cloned;
}

function applyStepAgentOverrides(agent: AgentConfig, step: PipelineStep): AgentConfig {
  const cloned = structuredClone(agent);
  if (step.modelOverride?.trim()) {
    const m = step.modelOverride.trim();
    cloned.config.model = m;
    cloned.config.cliModel = m;
  }
  if (step.reasoningEffortOverride?.trim()) {
    const r = step.reasoningEffortOverride.trim();
    cloned.config.reasoningEffort = r;
    cloned.config.codexReasoningEffort = r;
    cloned.config.dshReasoningEffort = r;
  }
  if (step.systemPromptOverride?.trim()) {
    cloned.systemPrompt = step.systemPromptOverride.trim();
  }
  return cloned;
}

export function startPipelineRun(
  hub: Hub,
  params: StartPipelineParams
): { run: RunRecord; completion: Promise<RunRecord> } {
  const pipeline = hub.store.getPipeline(params.pipelineId);
  if (!pipeline) {
    throw new ValidationError(
      `未找到工作流「${params.pipelineId}」，可能已被删除或 ID 无效（系统已禁止自动回退到默认模板）。`,
      404
    );
  }
  if (!pipeline.steps || pipeline.steps.length === 0) {
    throw new ValidationError(`工作流「${pipeline.name}」不包含任何执行步骤`, 400);
  }
  const hasHumanGate =
    pipeline.steps.some((s) => s.stepType === 'human_gate') ||
    pipeline.graph?.nodes?.some((n) => n.kind === 'human_gate');
  if (pipeline.graph !== undefined) {
    const graphRes = compileWorkflowGraphToSteps(pipeline.graph, {
      defaultMaxRounds: pipeline.defaultMaxRounds,
    });
    if (!graphRes.valid) {
      throw new ValidationError(graphRes.errors[0], 400);
    }
    const eq = arePipelineStepsSemanticallyEqual(graphRes.steps, pipeline.steps, {
      defaultMaxRounds: pipeline.defaultMaxRounds,
    });
    if (!eq.equal) {
      throw new ValidationError(`工作流「${pipeline.name}」图结构与步骤语义不一致：${eq.diffs[0]}`, 400);
    }
  }
  const pipelineVersion = pipeline.version ?? 1;
  if (
    params.expectedPipelineVersion !== undefined &&
    params.expectedPipelineVersion !== pipelineVersion
  ) {
    throw new ValidationError(
      `工作流「${pipeline.name}」当前版本为 v${pipelineVersion}，与请求期望版本 v${params.expectedPipelineVersion} 不一致，请刷新后重试。`,
      409
    );
  }

  const settings = hub.store.getSettings();
  const allAgents = hub.store.listAgents();
  const builtin = isBuiltinPipeline(pipeline);

  // P2.1-A: single authoritative 4-layer resolution (task -> workflow -> project -> global), frozen into the snapshot
  const earlyProject = params.projectId?.trim()
    ? hub.store.getProject(params.projectId.trim())
    : params.workspaceDir?.trim() || settings.defaultWorkspaceDir?.trim()
      ? hub.store.findProjectByPath((params.workspaceDir?.trim() || settings.defaultWorkspaceDir)!.trim())
      : undefined;
  const resolvedBindings = resolvePipelineStepBindings({
    pipeline,
    agents: allAgents,
    project: earlyProject,
    settings,
    roleAssignments: params.roleAssignments,
    stepOverrides: params.stepOverrides,
    targetAgentOverride: params.targetAgentOverride,
    collabMode: params.collabMode,
    caps: computePipelineCapabilities(pipeline),
  });
  const resolvedAgentByStep = new Map(resolvedBindings.map((b) => [b.stepId, b.agentId]));

  // Merge explicit per-run step overrides on top of workflow step config (without mutating stored template)
  // Priority for testCommand: explicit params.testCommand -> step.testCommand -> pipeline.defaultTestCommand
  const explicitRunTestCmd = params.testCommand?.trim() || undefined;
  const resolvedSteps: PipelineStep[] = pipeline.steps.map((s) => {
    const ovr = params.stepOverrides?.[s.id];
    const resolvedAgentId = resolvedAgentByStep.get(s.id) || s.agentId;
    return {
      ...structuredClone(s),
      agentId: resolvedAgentId,
      modelOverride: ovr?.modelOverride?.trim() || s.modelOverride,
      reasoningEffortOverride:
        ovr?.reasoningEffortOverride?.trim() || s.reasoningEffortOverride,
      systemPromptOverride: ovr?.systemPromptOverride?.trim() || s.systemPromptOverride,
      timeoutSec:
        typeof ovr?.timeoutSec === 'number' && ovr.timeoutSec > 0 ? ovr.timeoutSec : s.timeoutSec,
      testCommand: explicitRunTestCmd
        ? s.stepType === 'audit'
          ? explicitRunTestCmd
          : undefined
        : s.testCommand?.trim() || undefined,
      promptTemplate: ovr?.promptTemplate?.trim() ? ovr.promptTemplate : s.promptTemplate,
    };
  });

  const effectiveForValidation: PipelineConfig = {
    ...structuredClone(pipeline),
    // Template graph vs template steps was already verified above; omit raw template graph on runtime-resolved steps
    graph: undefined,
    steps: resolvedSteps,
  };
  const validation = validatePipelineDefinition(effectiveForValidation, allAgents);
  if (!validation.valid) {
    throw new ValidationError(validation.errors[0], 400);
  }
  const caps = validation.capabilities;

  if (caps.readOnly && params.testCommand?.trim()) {
    throw new ValidationError(
      '严格只读工作流禁止配置自动化测试命令（避免执行可能修改工作区的命令）。',
      400
    );
  }
  if (params.maxRoundsOverride !== undefined) {
    validateRoundInt(params.maxRoundsOverride, '最大开发轮次', 1, 10);
  }

  const initiatorAgentId = params.initiatorAgentId?.trim() || 'human';
  const runId = `run_${crypto.randomBytes(6).toString('hex')}`;
  let resolvedProject =
    params.projectId?.trim() ? hub.store.getProject(params.projectId.trim()) : undefined;
  let workspaceDir =
    params.workspaceDir?.trim() || resolvedProject?.path?.trim() || settings.defaultWorkspaceDir?.trim() || '';
  const hasWritableWorkStep =
    !caps.readOnly &&
    resolvedSteps.some((s) => s.stepType === 'work' && s.id !== 'readonly-review' && s.readOnly !== true);
  if (!workspaceDir && hasWritableWorkStep) {
    workspaceDir = path.join(hub.store.dataDir, 'workspaces', runId);
    fs.mkdirSync(workspaceDir, { recursive: true });
  }
  if (!resolvedProject && workspaceDir) {
    resolvedProject = hub.store.findProjectByPath(workspaceDir);
  }
  if (workspaceDir) {
    hub.store.touchProjectByPath(workspaceDir);
  }

  // Strict Precedence: Explicit Override -> Workflow Config (custom) -> Project Default -> Global Default -> Fallback
  // (Built-in templates allow project/global defaults when no explicit override is provided)
  const auditMax = resolvedSteps.find((s) => typeof s.maxRounds === 'number' && s.maxRounds > 0)?.maxRounds;
  const workflowRounds = auditMax ?? pipeline.defaultMaxRounds;
  const maxRounds = caps.readOnly
    ? 1
    : !caps.supportsReworkLoop && params.maxRoundsOverride === undefined
      ? 1
      : Math.max(
          1,
          Math.min(
            10,
            params.maxRoundsOverride ??
              (builtin
                ? resolvedProject?.defaultMaxRounds ?? settings.defaultMaxRounds ?? workflowRounds ?? 3
                : workflowRounds ?? resolvedProject?.defaultMaxRounds ?? settings.defaultMaxRounds ?? 3)
          )
        );

  const now = new Date().toISOString();
  const initialStepIdx = Math.min(
    Math.max(0, params.initialStepIndex ?? 0),
    resolvedSteps.length - 1
  );

  const finalFixByAuditor = caps.supportsAutoFinalFix
    ? params.finalFixByAuditor ??
      (builtin
        ? resolvedProject?.defaultAutoFinalFix ??
          settings.autoFinalFixByAuditor ??
          pipeline.defaultAutoFinalFix ??
          true
        : pipeline.defaultAutoFinalFix ??
          resolvedProject?.defaultAutoFinalFix ??
          settings.autoFinalFixByAuditor ??
          true)
    : false;
  if (finalFixByAuditor && params.maxFinalFixRoundsOverride !== undefined) {
    validateRoundInt(params.maxFinalFixRoundsOverride, '审计官收尾轮次', 1, 5);
  }
  const finalFixMaxRounds = finalFixByAuditor
    ? Math.max(
        1,
        Math.min(
          5,
          params.maxFinalFixRoundsOverride ??
            (builtin
              ? resolvedProject?.defaultMaxFinalFixRounds ??
                settings.defaultMaxFinalFixRounds ??
                (pipeline.defaultMaxFinalFixRounds && pipeline.defaultMaxFinalFixRounds > 0
                  ? pipeline.defaultMaxFinalFixRounds
                  : 2)
              : (pipeline.defaultMaxFinalFixRounds && pipeline.defaultMaxFinalFixRounds > 0
                  ? pipeline.defaultMaxFinalFixRounds
                  : resolvedProject?.defaultMaxFinalFixRounds ??
                    settings.defaultMaxFinalFixRounds ??
                    2))
        )
      )
    : 0;
  const explicitFinalRev =
    params.finalReviewerAgentId?.trim() || params.roleAssignments?.finalReviewer?.trim() || undefined;
  if (explicitFinalRev) {
    const revAgent = allAgents.find((a) => a.id === explicitFinalRev);
    if (!revAgent) {
      throw new ValidationError(
        `指定的独立最终复审成员「${explicitFinalRev}」不存在或已被删除，系统不会静默回退。`,
        400
      );
    }
    if (finalFixByAuditor) {
      const ro = evaluateAgentReadOnlyCapability(revAgent);
      if (!ro.canEnforceReadOnly) {
        throw new ValidationError(
          `指定的独立最终复审成员「${revAgent.name}」当前通道（${ro.label}）不支持强制只读保护，已拒绝启动。`,
          400
        );
      }
    }
  }
  const finalReviewerAgentId =
    explicitFinalRev ||
    pipeline.defaultFinalReviewerId?.trim() ||
    resolvedProject?.defaultRoles?.reviewer?.trim() ||
    settings.defaultFinalReviewerId?.trim() ||
    undefined;
  if (!explicitFinalRev && finalReviewerAgentId) {
    const revAgent = allAgents.find((a) => a.id === finalReviewerAgentId);
    if (!revAgent) {
      throw new ValidationError(
        `配置的默认独立最终复审成员「${finalReviewerAgentId}」不存在或已被删除，系统不会静默回退。`,
        400
      );
    }
  }

  const explicitOrWorkflowTimeoutSec = params.timeoutSec ?? pipeline.defaultTimeoutSec;
  const effectiveTimeoutSec = explicitOrWorkflowTimeoutSec ?? settings.defaultTimeoutSec;
  const effectiveTestCommand = caps.allowsTestCommand
    ? params.testCommand?.trim() || pipeline.defaultTestCommand?.trim() || undefined
    : undefined;

  const pipelineSnapshot = buildPipelineRunSnapshot({
    pipeline,
    resolvedSteps,
    agents: allAgents,
    capabilities: caps,
    resolvedBindings,
    stepOverrides: params.stepOverrides,
    policy: {
      maxRounds,
      finalFixByAuditor,
      finalFixMaxRounds,
      finalReviewerAgentId,
      timeoutSec: effectiveTimeoutSec,
      testCommand: effectiveTestCommand,
      requiresDeliverableFiles: caps.requiresDeliverableFiles,
      readOnly: caps.readOnly,
    },
  });
  const frozenPipeline = getSnapshotAsPipeline(pipelineSnapshot);
  // Keep timeoutOverride undefined in runtime pipeline if neither params nor workflow explicitly configured defaultTimeoutSec
  if (explicitOrWorkflowTimeoutSec === undefined) {
    frozenPipeline.defaultTimeoutSec = undefined;
  }

  const resolvedCollabMode: CollabMode = builtin
    ? params.collabMode || mapPurposeToCollabMode(caps.purpose, true, pipeline.id)
    : 'custom_workflow';

  const createdBaseline =
    hasHumanGate && workspaceDir
      ? saveGateBaseline(hub.store.dataDir, runId, workspaceDir)
      : undefined;
  if (createdBaseline && !createdBaseline.ok) {
    throw new ValidationError(createdBaseline.reason, 400, createdBaseline.code);
  }

  const initialRoundNum = Math.max(1, params.initialRound ?? 1);
  const run: RunRecord = {
    id: runId,
    projectId: resolvedProject?.id,
    title: params.customTitle?.trim() || generateConciseTitle(params.input, pipeline.name),
    collabMode: resolvedCollabMode,
    reviewScope: params.reviewScope,
    reviewTargetFiles: params.reviewTargetFiles,
    roleAssignments: params.roleAssignments,
    callerIdentity: params.callerIdentity,
    sourceRunId: params.sourceRunId,
    executionScopeId: params.executionScopeId || runId,
    runOrigin: params.runOrigin || 'fresh',
    baselineSnapshotId: createdBaseline?.ok ? createdBaseline.manifest.baselineId : undefined,
    baselineDigest: createdBaseline?.ok ? createdBaseline.manifest.fileDigest : undefined,
    humanGateHistory: undefined,
    handoffs: [],
    relayBoardPath: getRunRelayBoardPath(hub.store.dataDir, runId),
    stateRevision: 0,
    checkpoints: [],
    finalFixByAuditor,
    finalFixRound: 0,
    finalFixMaxRounds,
    finalReviewerAgentId,
    finalizationHistory: [],
    controlRevision: 0,
    pipelineId: pipeline.id,
    pipelineName: pipeline.name,
    pipelineVersion,
    pipelineSnapshot,
    nodeExecutions: [],
    continuationState: params.initialContinuationState
      ? structuredClone(params.initialContinuationState)
      : {
          schemaVersion: 1,
          currentRound: initialRoundNum,
          currentStepId: resolvedSteps[initialStepIdx].id,
          entryTransition: initialStepIdx > 0 ? 'linear' : 'start',
          actualPrevStepId: initialStepIdx > 0 ? resolvedSteps[initialStepIdx - 1]?.id : undefined,
          stepRetryCount: 0,
          stepPhase: 'preparing',
          stepOutputs: {},
          byRound: {},
        },
    isLegacyCompat: false,
    initiatorAgentId,
    input: params.input,
    contextText: '',
    workspaceDir: workspaceDir || undefined,
    testCommand: effectiveTestCommand,
    status: 'running',
    currentStepId: resolvedSteps[initialStepIdx].id,
    round: initialRoundNum,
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
  try {
    syncRelayBoardFiles(hub.store.dataDir, run);
  } catch {
    // Secondary view write should not block run creation
  }
  hub.emit('run:updated', structuredClone(run));

  const completion = executePipeline(
    hub,
    run,
    frozenPipeline,
    {
      ...params,
      timeoutSec: explicitOrWorkflowTimeoutSec,
      testCommand: effectiveTestCommand,
    },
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
  initialStepIdx: number,
  ownerToken?: string
): Promise<RunRecord> {
  const stepOutputs: Record<string, string> = {};
  if (run.continuationState?.stepOutputs) {
    for (const [sid, entry] of Object.entries(run.continuationState.stepOutputs)) {
      if (entry && typeof entry.content === 'string') {
        stepOutputs[sid] = entry.content;
      }
    }
  }
  if (params.initialStepOutputs) {
    for (const [sid, val] of Object.entries(params.initialStepOutputs)) {
      if (!Object.prototype.hasOwnProperty.call(stepOutputs, sid)) {
        stepOutputs[sid] = val;
      }
    }
  }
  let prevOutput =
    run.continuationState?.prevOutput?.content ?? params.initialPrevOutput ?? '';
  let lastAudit =
    run.continuationState?.lastAudit?.content ?? params.initialLastAudit ?? '';

  // Restore previous outputs from legacy messages only when continuationState did not already record them
  // (critical so human_gate approve annotations / reject notes in continuationState.prevOutput are never clobbered!)
  const hasContPrevOutput = run.continuationState?.prevOutput !== undefined;
  const hasContLastAudit = run.continuationState?.lastAudit !== undefined;
  const contStepOutputKeys = new Set(Object.keys(run.continuationState?.stepOutputs || {}));
  for (const m of run.messages) {
    if (typeof m.content !== 'string') continue;
    if (m.content.startsWith('[格式未识别，自动重试审计')) continue;
    if (m.role === 'assistant' || m.role === 'audit') {
      if (m.metadata?.kind === 'gate_block') {
        if (!hasContLastAudit) {
          lastAudit = m.content;
        }
        continue;
      }
      if (!contStepOutputKeys.has(m.stepId)) {
        stepOutputs[m.stepId] = m.content;
      }
      if (!hasContPrevOutput) {
        prevOutput = m.content;
      }
      if (m.role === 'audit' && !hasContLastAudit) {
        lastAudit = m.content;
      }
    }
  }

  const stepIndexById = new Map<string, number>();
  pipeline.steps.forEach((s, idx) => stepIndexById.set(s.id, idx));

  const caps = getRunCapabilities(run, pipeline);
  const timeoutMs = Math.max(10, params.timeoutSec ?? pipeline.defaultTimeoutSec ?? defaultTimeoutSec) * 1000;
  const timeoutOverrideMs =
    typeof params.timeoutSec === 'number' && params.timeoutSec > 0
      ? Math.max(10, params.timeoutSec) * 1000
      : undefined;
  let reviewScopeLabel = '';

  try {
    await hub.acquireWorkspaceSlot(run.id, run.workspaceDir, abortController.signal, ownerToken);
    const baselineSnapshot = await captureWorkspaceSnapshot(run.workspaceDir);
    const isCodeReview = caps.readOnly || run.collabMode === 'code_review';

    // Capture pre-run baseline checkpoint for any writable task
    if (!isCodeReview && run.workspaceDir && (!run.checkpoints || run.checkpoints.length === 0)) {
      const preRunCp = await createWorkspaceCheckpoint({
        dataDir: hub.store.dataDir,
        runId: run.id,
        workspaceDir: run.workspaceDir,
        label: '任务开始前基线',
        stage: 'pre_run',
        round: 0,
        summary: '任务启动前自动保存的安全恢复点',
        snapshot: baselineSnapshot,
      });
      if (preRunCp) {
        run.checkpoints = [...(run.checkpoints || []), preRunCp];
        syncAndSaveRun(hub, run);
      }
    }

    if (run.messages.length === 0) {
      const baseContext = await loadWorkspaceContext({
        workspaceDir: run.workspaceDir,
        workspaceFiles: params.workspaceFiles,
        includeGitDiff: params.includeGitDiff,
      });
      let projectContext = '';
      if (params.attachProjectContext !== false && run.projectId) {
        const proj = hub.store.getProject(run.projectId);
        if (proj) {
          projectContext = buildProjectContextPrompt(proj);
        }
      }
      const contextParts = [projectContext, baseContext, params.extraContextNote || ''].filter((s) =>
        s.trim()
      );
      run.contextText = contextParts.join('\n\n');

      appendMessage(hub, run, {
        runId: run.id,
        stepId: 'init',
        round: run.round,
        fromAgentId: run.initiatorAgentId,
        toAgentId: 'hub',
        role: 'user',
        content: params.input,
      });
    }

    let stepIdx = initialStepIdx;
    let currentEntryTransition: 'start' | 'linear' | 'loop_back' =
      run.continuationState?.entryTransition ?? (initialStepIdx > 0 ? 'linear' : 'start');
    let currentActualPrevStepId: string | undefined =
      run.continuationState?.actualPrevStepId ??
      run.continuationState?.prevOutput?.stepId ??
      (initialStepIdx > 0 ? pipeline.steps[initialStepIdx - 1]?.id : undefined);
    let currentStepRetryCount = run.continuationState?.stepRetryCount ?? 0;
    let prevSenderId = run.initiatorAgentId;
    let prevChangeSignature = '';
    let prevAuditFingerprint = '';
    let latestEvidence = await collectRoundEvidence({
      workspaceDir: run.workspaceDir,
      baselineSnapshot,
      includeGitDiff: params.includeGitDiff !== false,
      testCommand: undefined,
      signal: abortController.signal,
    });

    if (isCodeReview) {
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
        ...latestEvidence,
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
      // Do NOT let commitStepEntry clobber waiting_input when resuming an existing file_relay handoff
      const preCommitRelayHo =
        run.waitingSource === 'file_relay'
          ? [...(run.handoffs || [])]
              .reverse()
              .find(
                (h) =>
                  h.toStepId === step.id &&
                  h.toAdapter === 'file_relay' &&
                  h.round === run.round &&
                  ['waiting_client', 'ready', 'returned', 'working', 'submitted'].includes(h.status)
              )
          : undefined;
      if (!preCommitRelayHo) {
        // Persist target node, round, entry transition and actual predecessor BEFORE any check/checkpoint/evidence that may fail
        commitStepEntry(hub, run, step, {
          round: run.round,
          entryTransition: currentEntryTransition,
          actualPrevStepId: currentActualPrevStepId,
          stepRetryCount: currentStepRetryCount,
        });
      }

      hub.emitNodeStatus({
        runId: run.id,
        stepId: step.id,
        stepType: step.stepType,
        round: run.round,
        status: 'running',
      });

      // P2.3: Deterministic condition branching node
      if (step.stepType === 'condition') {
        const field = step.conditionField || 'prev_output_contains';
        const expected = step.conditionValue ?? '';
        let matched = false;
        if (field === 'last_verdict') {
          const latestVerdict = run.continuationState?.lastAudit?.verdict || '';
          matched =
            String(latestVerdict).toUpperCase() ===
            String(expected || 'APPROVE').toUpperCase();
        } else if (field === 'test_exit_code') {
          const codeStr =
            latestEvidence.testResult !== undefined
              ? String(latestEvidence.testResult.exitCode)
              : '';
          matched = codeStr === String(expected || '0');
        } else if (field === 'has_changed_files') {
          matched = (latestEvidence.changedFiles?.length || 0) > 0;
        } else {
          matched = prevOutput.includes(expected);
        }
        const targetId = matched ? step.trueTargetStepId : step.falseTargetStepId;
        hub.appendRunLog(run.id, {
          stepId: step.id,
          round: run.round,
          agentId: 'system',
          stream: 'info',
          text: `[condition] ${field} (${expected || 'auto'}) => ${matched ? 'TRUE' : 'FALSE'} -> ${targetId || '__end__'}`,
        });
        hub.emitNodeStatus({
          runId: run.id,
          stepId: step.id,
          stepType: 'condition',
          round: run.round,
          status: 'completed',
        });
        run.nodeExecutions = run.nodeExecutions || [];
        run.nodeExecutions.push({
          executionId: createNodeExecutionId(),
          stepId: step.id,
          stepName: step.name,
          stepType: 'condition',
          round: run.round,
          attempt: 1,
          agentId: 'system',
          agentName: '条件分支',
          status: 'completed',
          startedAt: new Date().toISOString(),
          finishedAt: new Date().toISOString(),
          durationMs: 0,
        });
        syncAndSaveRun(hub, run);
        if (!targetId || targetId === '__end__') {
          stepIdx = pipeline.steps.length;
          continue;
        }
        const targetIdx = stepIndexById.get(targetId);
        if (targetIdx === undefined) {
          throw new ValidationError(`条件分支目标节点「${targetId}」不存在`, 400, 'invalid_condition_target');
        }
        stepIdx = targetIdx;
        continue;
      }

      // P2.3: Read-only parallel fork/join execution node
      if (step.stepType === 'parallel_fork') {
        const branchIds = Array.isArray(step.parallelBranchStepIds) ? step.parallelBranchStepIds : [];
        const branchSteps = branchIds
          .map((bid) => pipeline.steps.find((s) => s.id === bid))
          .filter((s): s is PipelineStep => Boolean(s));
        if (branchSteps.length === 0) {
          throw new ValidationError(`并行派发节点「${step.name}」没有有效分支`, 400, 'empty_parallel_fork');
        }
        const strategy = step.joinStrategy || 'all_settled';
        const maxConc = Math.max(1, Math.min(6, step.maxConcurrency || 3));
        const groupAc = new AbortController();
        const onParentAbort = () => groupAc.abort(abortController.signal.reason);
        abortController.signal.addEventListener('abort', onParentAbort, { once: true });

        const branchResults: Array<{
          step: PipelineStep;
          ok: boolean;
          output: string;
          error?: string;
        }> = [];
        let firstSuccessResolved = false;

        const runOneBranch = async (bStep: PipelineStep) => {
          const bStartMs = Date.now();
          const bAgent = hub.store.getAgent(bStep.agentId);
          if (!bAgent) {
            throw new Error(`并行分支「${bStep.name}」找不到 AI 成员「${bStep.agentId}」`);
          }
          const bAgentEffective: AgentConfig = {
            ...bAgent,
            config: {
              ...bAgent.config,
              ...(bStep.modelOverride
                ? {
                    model: bStep.modelOverride,
                    cliModel: bStep.modelOverride,
                  }
                : {}),
              ...(bStep.reasoningEffortOverride
                ? {
                    reasoningEffort: bStep.reasoningEffortOverride,
                    codexReasoningEffort: bStep.reasoningEffortOverride,
                    dshReasoningEffort: bStep.reasoningEffortOverride,
                  }
                : {}),
            },
            ...(bStep.systemPromptOverride !== undefined ? { systemPrompt: bStep.systemPromptOverride } : {}),
          };
          hub.emitNodeStatus({
            runId: run.id,
            stepId: bStep.id,
            stepType: bStep.stepType,
            round: run.round,
            agentId: bAgentEffective.id,
            agentName: bAgentEffective.name,
            status: 'running',
          });
          const bVars: Record<string, string> = {
            input: run.input,
            context: run.contextText || '',
            prev_output: prevOutput,
            last_audit: lastAudit,
            changed_files: latestEvidence.changedFiles.join('\n'),
            git_diff: latestEvidence.gitDiff,
            test_results: latestEvidence.testResult?.output || '',
          };
          for (const [sid, outVal] of Object.entries(stepOutputs)) {
            bVars[`step.${sid}.output`] = outVal;
          }
          const bPrompt = renderTemplateString(bStep.promptTemplate || '{{input}}', bVars);
          try {
            const bStepType =
              bStep.stepType === 'audit' || bStep.stepType === 'notify' ? bStep.stepType : 'work';
            const res = await dispatchToAgent(hub, bAgentEffective, bPrompt, {
              runId: run.id,
              stepId: bStep.id,
              fromAgentId: run.initiatorAgentId,
              timeoutMs: (bStep.timeoutSec || hub.store.getSettings().defaultTimeoutSec || 600) * 1000,
              signal: groupAc.signal,
              workspaceDir: run.workspaceDir,
              stepType: bStepType,
              forceReadOnly: true,
              freshSession: true,
            });
            const dur = Date.now() - bStartMs;
            stepOutputs[bStep.id] = res.content;
            recordStepContinuationOutput(run, {
              stepId: bStep.id,
              round: run.round,
              role: 'assistant',
              content: res.content,
              sourceRunId: run.id,
              recordedAt: new Date().toISOString(),
            });
            run.messages.push({
              id: `msg_${crypto.randomBytes(6).toString('hex')}`,
              runId: run.id,
              stepId: bStep.id,
              round: run.round,
              fromAgentId: bAgentEffective.id,
              toAgentId: run.initiatorAgentId,
              role: 'assistant',
              content: res.content,
              timestamp: new Date().toISOString(),
              durationMs: dur,
              metadata: res.metadata,
            });
            run.nodeExecutions = run.nodeExecutions || [];
            run.nodeExecutions.push({
              executionId: createNodeExecutionId(),
              stepId: bStep.id,
              stepName: bStep.name,
              stepType: bStep.stepType,
              round: run.round,
              attempt: 1,
              agentId: bAgentEffective.id,
              agentName: bAgentEffective.name,
              status: 'completed',
              startedAt: new Date(bStartMs).toISOString(),
              finishedAt: new Date().toISOString(),
              durationMs: dur,
              model: typeof res.metadata?.model === 'string' ? res.metadata.model : undefined,
            });
            hub.emitNodeStatus({
              runId: run.id,
              stepId: bStep.id,
              stepType: bStep.stepType,
              round: run.round,
              agentId: bAgentEffective.id,
              agentName: bAgentEffective.name,
              status: 'completed',
              durationMs: dur,
            });
            branchResults.push({ step: bStep, ok: true, output: res.content });
            if (strategy === 'first_success' && !firstSuccessResolved) {
              firstSuccessResolved = true;
              groupAc.abort(new Error('first_success_reached'));
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (!firstSuccessResolved) {
              hub.emitNodeStatus({
                runId: run.id,
                stepId: bStep.id,
                stepType: bStep.stepType,
                round: run.round,
                agentId: bAgentEffective.id,
                agentName: bAgentEffective.name,
                status: 'failed',
              });
              branchResults.push({ step: bStep, ok: false, output: '', error: msg });
              if (strategy === 'all_success') {
                groupAc.abort(new Error(`parallel_branch_failed:${bStep.id}:${msg}`));
              }
            }
          }
        };

        try {
          let cursor = 0;
          const workerCount = Math.min(maxConc, branchSteps.length);
          await Promise.all(
            Array.from({ length: workerCount }, async () => {
              while (cursor < branchSteps.length) {
                const nextIdx = cursor++;
                if (groupAc.signal.aborted) break;
                await runOneBranch(branchSteps[nextIdx]);
              }
            })
          );
        } finally {
          abortController.signal.removeEventListener('abort', onParentAbort);
        }

        const okResults = branchResults.filter((r) => r.ok);
        const failResults = branchResults.filter((r) => !r.ok);
        if (okResults.length === 0) {
          throw new Error(`并行分支全部失败：${failResults.map((f) => `${f.step.name}(${f.error})`).join('；')}`);
        }
        if (strategy === 'all_success' && failResults.length > 0) {
          throw new Error(`并行分支未全部成功：${failResults.map((f) => `${f.step.name}(${f.error})`).join('；')}`);
        }

        prevOutput = branchResults
          .map((r) => `## ${r.step.name}\n${r.ok ? r.output : `(失败: ${r.error})`}`)
          .join('\n\n');
        hub.emitNodeStatus({
          runId: run.id,
          stepId: step.id,
          stepType: 'parallel_fork',
          round: run.round,
          status: 'completed',
        });
        if (step.joinTargetStepId) {
          hub.emitNodeStatus({
            runId: run.id,
            stepId: step.joinTargetStepId,
            stepType: 'parallel_join',
            round: run.round,
            status: 'completed',
          });
          const joinStep = pipeline.steps.find((s) => s.id === step.joinTargetStepId);
          if (joinStep?.nextStepId === '__end__') {
            stepIdx = pipeline.steps.length;
            syncAndSaveRun(hub, run);
            continue;
          }
          if (joinStep?.nextStepId) {
            const nextAfterJoin = stepIndexById.get(joinStep.nextStepId);
            if (nextAfterJoin !== undefined) {
              stepIdx = nextAfterJoin;
              syncAndSaveRun(hub, run);
              continue;
            }
          }
          const joinIdx = stepIndexById.get(step.joinTargetStepId);
          if (joinIdx !== undefined) {
            stepIdx = joinIdx + 1;
            syncAndSaveRun(hub, run);
            continue;
          }
        }
        syncAndSaveRun(hub, run);
        stepIdx += 1;
        continue;
      }

      if (step.stepType === 'parallel_join') {
        hub.emitNodeStatus({
          runId: run.id,
          stepId: step.id,
          stepType: 'parallel_join',
          round: run.round,
          status: 'completed',
        });
        if (step.nextStepId === '__end__') {
          stepIdx = pipeline.steps.length;
          continue;
        }
        const nextIdx = step.nextStepId ? stepIndexById.get(step.nextStepId) : undefined;
        stepIdx = nextIdx !== undefined ? nextIdx : stepIdx + 1;
        continue;
      }

      // P2.1-B2: Handle agentless human_gate node (capture artifact basis, persist pending, release lock & wait)
      if (step.stepType === 'human_gate') {
        const lastAuditExec = [...(run.nodeExecutions || [])]
          .reverse()
          .find((e) => e.stepType === 'audit' || e.stepType === 'final_audit');
        const basisRes = captureGateArtifactBasis({
          dataDir: hub.store.dataDir,
          run,
          lastTestCommand: latestEvidence.testResult?.command,
          lastTestExitCode: latestEvidence.testResult?.exitCode ?? null,
          lastAuditExecutionId: lastAuditExec?.executionId,
          lastAuditVerdict: lastAuditExec?.verdict,
        });
        if (!basisRes.ok) {
          throw new ValidationError(basisRes.reason, 400, basisRes.code);
        }
        const gateId = `gate_${crypto.randomBytes(6).toString('hex')}`;
        const gateState: HumanGateState = {
          gateId,
          stepId: step.id,
          stepName: step.name,
          round: run.round,
          status: 'pending',
          enteredAt: new Date().toISOString(),
          hasRejectEdge: Boolean(step.loopTargetStepId?.trim()),
          rejectTargetStepId: step.loopTargetStepId?.trim() || undefined,
          artifactBasis: basisRes.basis,
        };
        const gateCont = ensureContinuationState(run);
        gateCont.stepPhase = 'preparing';
        gateCont.approvedGateBasisRef = undefined;
        run.humanGate = gateState;
        archiveHumanGateHistory(run, gateState);
        run.waitingSource = 'human_gate';
        run.status = 'waiting_input';
        run.error = undefined;
        run.errorInfo = undefined;
        run.delivery = buildDeliverySummary(hub, run);
        syncAndSaveRun(hub, run, { allowStatusTransition: true });
        hub.appendRunLog(run.id, {
          stepId: step.id,
          round: run.round,
          agentId: 'hub',
          stream: 'info',
          text: `[人工审批] 已进入门禁「${step.name}」（gateId=${gateId}，已释放工作区目录锁等待人工决定）`,
        });
        hub.emit('run:attention', {
          runId: run.id,
          title: run.title || run.pipelineName,
          status: 'waiting_input',
          waitingSource: 'human_gate',
          gateId,
          error: `等待人工审批：「${step.name}」`,
        });
        // Workspace lock is released in finally via hub.cleanupRunControl(run.id)
        return structuredClone(run);
      }

      // P2.1-B2 Window #6: Before first external dispatch after a committed approve gate (including restart / continue_stage),
      // ALWAYS re-verify the original approval artifact basis (NEVER rebuild baseline, NEVER bypass!)
      let verifiedGateBasisOnThisStep = false;
      const preDispatchCont = ensureContinuationState(run);
      if (
        preDispatchCont.approvedGateBasisRef &&
        !preDispatchCont.approvedGateBasisRef.verifiedBeforeDispatch
      ) {
        const ref = preDispatchCont.approvedGateBasisRef;
        const verifyRes = verifyGateArtifactBasis({
          dataDir: hub.store.dataDir,
          workspaceDir: run.workspaceDir,
          expectedFileDigest: ref.fileDigest,
          baselineSnapshotId: ref.baselineSnapshotId,
          baselineDigest: ref.baselineDigest,
        });
        if (!verifyRes.ok) {
          const detectedAt = new Date().toISOString();
          const failNote = `门禁提交后首次下游派发前复核失败（${verifyRes.code}）：${verifyRes.reason}`;
          const committedGate = findGateRecord(run, ref.gateId);
          if (committedGate) {
            committedGate.postCommitVerificationFailed = {
              code: verifyRes.code,
              reason: verifyRes.reason,
              changedFiles: verifyRes.changedFiles,
              detectedAt,
            };
            archiveHumanGateHistory(run, committedGate);
          }
          if (run.humanGate?.gateId === ref.gateId) {
            run.humanGate.postCommitVerificationFailed = {
              code: verifyRes.code,
              reason: verifyRes.reason,
              changedFiles: verifyRes.changedFiles,
              detectedAt,
            };
          }
          run.status = 'review_failed';
          run.waitingSource = undefined;
          run.error = failNote;
          run.delivery = buildDeliverySummary(hub, run);
          appendMessage(hub, run, {
            runId: run.id,
            stepId: step.id,
            round: run.round,
            fromAgentId: 'hub',
            toAgentId: 'human',
            role: 'system',
            content: `[门禁复核阻断] ${failNote}`,
            metadata: {
              kind: 'human_gate_post_commit_failed',
              gateId: ref.gateId,
              code: verifyRes.code,
              changedFiles: verifyRes.changedFiles,
            },
          });
          syncAndSaveRun(hub, run, { allowStatusTransition: true });
          hub.emit('run:attention', {
            runId: run.id,
            title: run.title || run.pipelineName,
            status: 'review_failed',
            error: failNote,
          });
          return structuredClone(run);
        }
        verifiedGateBasisOnThisStep = true;
      }

      const effectiveAgent = resolveFrozenStepAgent(hub, run, { ...step }, caps);
      const stepTimeoutOverrideMs =
        typeof step.timeoutSec === 'number' && step.timeoutSec > 0
          ? step.timeoutSec * 1000
          : timeoutOverrideMs;

      // Create pre-round code checkpoint before round 2+ work steps
      if (!isCodeReview && step.stepType === 'work' && step.readOnly !== true && run.round > 1 && run.workspaceDir) {
        const preRoundCp = await createWorkspaceCheckpoint({
          dataDir: hub.store.dataDir,
          runId: run.id,
          workspaceDir: run.workspaceDir,
          label: `第 ${run.round} 轮返工前快照`,
          stage: 'pre_round',
          round: run.round,
          summary: `第 ${run.round} 轮 ${effectiveAgent.name} 修改代码前自动保存`,
        });
        if (preRoundCp) {
          run.checkpoints = [...(run.checkpoints || []), preRoundCp];
          syncAndSaveRun(hub, run);
        }
      }

      // Before audit steps, re-collect live workspace changes (Git + non-Git snapshot) and run testCommand if allowed
      const stepTestCmd = resolveEffectiveTestCommand(caps, run, step);
      if (step.stepType === 'audit' && (run.workspaceDir || stepTestCmd)) {
        hub.appendRunLog(run.id, {
          stepId: step.id,
          round: run.round,
          agentId: 'hub',
          stream: 'info',
          text: `[证据采集] 正在对比文件快照变更${stepTestCmd ? ` 并运行测试: ${stepTestCmd}` : '（未配置自动化测试命令）'}...`,
        });
        latestEvidence = await collectRoundEvidence({
          workspaceDir: run.workspaceDir,
          baselineSnapshot,
          includeGitDiff: params.includeGitDiff !== false,
          testCommand: stepTestCmd,
          signal: abortController.signal,
        });
        run.fileChanges = latestEvidence.fileChanges;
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

      await hub.waitIfPaused(run.id);
      if (abortController.signal.aborted) {
        throw new Error('Run aborted');
      }

      // Check for an existing waiting/resumable file_relay handoff (e.g. pre-claim Hub restart recovery)
      let resumedRelayHandoff: NonNullable<RunRecord['handoffs']>[number] | undefined;
      if (effectiveAgent.adapter === 'file_relay') {
        const latestDiskForRelay = hub.store.getRun(run.id);
        if (latestDiskForRelay) {
          if (latestDiskForRelay.handoffs?.length) {
            run.handoffs = mergeHandoffs(run.handoffs, latestDiskForRelay.handoffs);
          }
          if (latestDiskForRelay.relayBoardPath && !run.relayBoardPath) {
            run.relayBoardPath = latestDiskForRelay.relayBoardPath;
          }
          if (latestDiskForRelay.waitingSource === 'file_relay' && latestDiskForRelay.status === 'waiting_input') {
            run.waitingSource = 'file_relay';
            run.status = 'waiting_input';
          }
        }
        if (run.waitingSource === 'file_relay') {
          resumedRelayHandoff = [...(run.handoffs || [])]
            .reverse()
            .find(
              (h) =>
                h.toStepId === step.id &&
                h.toAgentId === effectiveAgent.id &&
                h.toAdapter === 'file_relay' &&
                h.round === run.round &&
                ['waiting_client', 'ready', 'returned', 'working', 'submitted'].includes(h.status)
            );
        }
      }

      run.currentStepId = step.id;
      run.status = hub.isRunPaused(run.id)
        ? 'paused'
        : resumedRelayHandoff
          ? 'waiting_input'
          : 'running';
      const activeCont = ensureContinuationState(run);
      activeCont.currentRound = run.round;
      activeCont.currentStepId = step.id;
      activeCont.entryTransition = currentEntryTransition;
      activeCont.actualPrevStepId = currentActualPrevStepId;
      activeCont.stepRetryCount = currentStepRetryCount;
      activeCont.stepPhase = 'dispatched';
      if (verifiedGateBasisOnThisStep && activeCont.approvedGateBasisRef) {
        activeCont.approvedGateBasisRef.verifiedBeforeDispatch = true;
      }
      run.nodeExecutions = Array.isArray(run.nodeExecutions) ? run.nodeExecutions : [];
      const existingRunningExec = resumedRelayHandoff
        ? [...run.nodeExecutions]
            .reverse()
            .find(
              (e) =>
                e.stepId === step.id &&
                e.round === run.round &&
                e.agentId === effectiveAgent.id &&
                e.status === 'running'
            )
        : undefined;
      let nodeExec: NodeExecutionRecord;
      if (existingRunningExec) {
        nodeExec = existingRunningExec;
        activeCont.dispatchId = nodeExec.dispatchId;
      } else {
        const localAttemptCount = run.nodeExecutions.filter(
          (e) => e.stepId === step.id && e.round === run.round
        ).length;
        const attemptNum = localAttemptCount + (localAttemptCount === 0 ? currentStepRetryCount : 0) + 1;
        const dispatchId = `${run.id}:${step.id}:r${run.round}:a${attemptNum}`;
        activeCont.dispatchId = dispatchId;
        nodeExec = {
          executionId: createNodeExecutionId(),
          stepId: step.id,
          stepName: step.name,
          stepType: step.stepType,
          round: run.round,
          attempt: attemptNum,
          dispatchId,
          agentId: effectiveAgent.id,
          agentName: effectiveAgent.name,
          model:
            step.modelOverride ||
            effectiveAgent.config.model ||
            effectiveAgent.config.cliModel ||
            undefined,
          reasoningEffort:
            step.reasoningEffortOverride ||
            effectiveAgent.config.reasoningEffort ||
            effectiveAgent.config.codexReasoningEffort ||
            effectiveAgent.config.dshReasoningEffort ||
            undefined,
          status: 'running',
          startedAt: new Date().toISOString(),
        };
        run.nodeExecutions.push(nodeExec);
      }

      // P2.1-C: Unified edge handoff record across ALL channels (shared-file 协作.md single source of truth)
      const prevStepId = currentActualPrevStepId || 'init';
      const prevStepMeta = pipeline.steps.find((s) => s.id === prevStepId);
      const stepHandoffId = resumedRelayHandoff?.handoffId || createHandoffId();
      if (!resumedRelayHandoff) {
        const stepHandoffRev = 0;
        const handoffEdgeKind: 'forward' | 'reject' =
          currentEntryTransition === 'loop_back' ? 'reject' : 'forward';
        const handoffRecord = {
          handoffId: stepHandoffId,
          runId: run.id,
          executionScopeId: run.executionScopeId || run.id,
          pipelineVersion: run.pipelineVersion || run.pipelineSnapshot?.pipelineVersion || 1,
          edgeKind: handoffEdgeKind,
          fromStepId: prevStepId,
          fromStepName: prevStepMeta?.name || (prevStepId === 'init' ? '任务发起' : prevStepId),
          fromAgentId: prevSenderId || run.initiatorAgentId || 'human',
          toStepId: step.id,
          toStepName: step.name,
          toAgentId: effectiveAgent.id,
          toAdapter: effectiveAgent.adapter,
          round: run.round,
          attempt: nodeExec.attempt,
          rev: stepHandoffRev,
          status: effectiveAgent.adapter === 'file_relay' ? ('waiting_client' as const) : ('working' as const),
          summary: handoffEdgeKind === 'reject' ? '审计或人工退回，交由目标节点返工修改' : `交付至「${step.name}」执行`,
          deliverablePaths: latestEvidence.changedFiles.slice(0, 50),
          reviewFeedback: handoffEdgeKind === 'reject' ? prevOutput.slice(0, 600) : undefined,
          claimedBy: effectiveAgent.adapter === 'file_relay' ? undefined : effectiveAgent.id,
          claimedAt: effectiveAgent.adapter === 'file_relay' ? undefined : new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        upsertRunHandoff(hub, run, handoffRecord, effectiveAgent.config.relayDir);
      }
      syncAndSaveRun(hub, run, resumedRelayHandoff ? { allowStatusTransition: true } : undefined);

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
        caps.readOnly ||
        step.readOnly === true ||
        step.strictReadOnly === true ||
        run.collabMode === 'code_review' ||
        step.id === 'readonly-review';

      const hasExistingDispatchMsg =
        resumedRelayHandoff &&
        run.messages.some(
          (m) => m.metadata?.kind === 'dispatch' && m.metadata?.executionId === nodeExec.executionId
        );
      if (!hasExistingDispatchMsg) {
        appendMessage(hub, run, {
          runId: run.id,
          stepId: step.id,
          round: run.round,
          fromAgentId: prevSenderId,
          toAgentId: effectiveAgent.id,
          role: 'system',
          content: renderedPrompt,
          metadata: {
            kind: 'dispatch',
            stepName: step.name,
            adapter: effectiveAgent.adapter,
            forceReadOnly,
            executionId: nodeExec.executionId,
            modelOverride: step.modelOverride,
            reasoningEffortOverride: step.reasoningEffortOverride,
          },
        });
      }

      const preStepReadOnlySnap =
        forceReadOnly && run.workspaceDir
          ? await captureWorkspaceSnapshot(run.workspaceDir)
          : undefined;
      const t0 = Date.now();
      let result: { content: string; metadata?: Record<string, unknown> };
      // P2.1-A: sessions are isolated per member + node + permission; audit / read-only nodes never reuse a write session
      const isolatedSession = step.stepType === 'audit' || forceReadOnly;
      const stepSessionKey = `${effectiveAgent.id}::${step.id}::${forceReadOnly ? 'ro' : 'rw'}`;
      const stepSessionId = isolatedSession ? undefined : run.sessions[stepSessionKey];
      hub.markAgentRunning(effectiveAgent.id, run.id, run.title || run.pipelineName);
      try {
        result = await dispatchToAgent(hub, effectiveAgent, renderedPrompt, {
          runId: run.id,
          stepId: step.id,
          fromAgentId: prevSenderId,
          timeoutMs,
          timeoutOverrideMs: stepTimeoutOverrideMs,
          signal: abortController.signal,
          workspaceDir: run.workspaceDir,
          stepType: step.stepType as 'work' | 'audit' | 'notify',
          forceReadOnly,
          sessionId: stepSessionId,
          freshSession: isolatedSession ? true : undefined,
          handoffId: effectiveAgent.adapter === 'file_relay' ? stepHandoffId : undefined,
          onLog: (stream, text) => {
            hub.appendRunLog(run.id, {
              stepId: step.id,
              round: run.round,
              agentId: effectiveAgent.id,
              stream,
              text,
            });
          },
        });
        hub.markAgentVerified(effectiveAgent.id, '任务调用成功');
      } catch (dispatchErr) {
        if (hub.isShuttingDown()) {
          throw dispatchErr;
        }
        const errMessage =
          dispatchErr instanceof Error ? dispatchErr.message : String(dispatchErr);
        nodeExec.status = abortController.signal.aborted ? 'aborted' : 'failed';
        nodeExec.finishedAt = new Date().toISOString();
        nodeExec.durationMs = Date.now() - t0;
        nodeExec.error = errMessage;
        if (!abortController.signal.aborted) {
          hub.markAgentError(effectiveAgent.id, errMessage);
        }
        if (
          step.stepType !== 'audit' &&
          step.onFailure === 'review_failed' &&
          !abortController.signal.aborted
        ) {
          run.status = 'review_failed';
          run.error = `步骤「${step.name}」执行失败，已按工作流配置转入人工验收：${errMessage}`;
          run.delivery = buildDeliverySummary(hub, run);
          syncAndSaveRun(hub, run);
          hub.emit('run:attention', {
            runId: run.id,
            title: run.title,
            status: run.status,
            error: run.error,
          });
          return structuredClone(run);
        }
        if (
          step.stepType !== 'audit' &&
          step.onFailure === 'continue' &&
          !abortController.signal.aborted
        ) {
          if (forceReadOnly && preStepReadOnlySnap && run.workspaceDir) {
            const postFailSnap = await captureWorkspaceSnapshot(run.workspaceDir);
            const roDiff = await diffWorkspaceSnapshots(preStepReadOnlySnap, postFailSnap, false);
            if (roDiff.changedFiles.length > 0) {
              throw new Error(
                `只读步骤「${step.name}」执行失败且检测到项目文件被修改（${roDiff.changedFiles.join(', ')}），禁止忽略权限异常`
              );
            }
          }
          const contNote = `步骤「${step.name}」执行失败（onFailure=continue），已记录失败轨迹并继续后续步骤（缺失输出记为空）：${errMessage}`;
          hub.appendRunLog(run.id, {
            stepId: step.id,
            round: run.round,
            agentId: 'hub',
            stream: 'stderr',
            text: `[失败继续] ${contNote}`,
          });
          appendMessage(hub, run, {
            runId: run.id,
            stepId: step.id,
            round: run.round,
            fromAgentId: 'hub',
            toAgentId: effectiveAgent.id,
            role: 'system',
            content: `[失败继续] ${contNote}`,
            metadata: {
              kind: 'step_failure_continued',
              error: errMessage,
              executionId: nodeExec.executionId,
            },
          });
          stepOutputs[step.id] = '';
          prevOutput = '';
          prevSenderId = effectiveAgent.id;
          recordStepContinuationOutput(run, {
            stepId: step.id,
            round: run.round,
            role: 'assistant',
            content: '',
            sourceRunId: run.id,
            recordedAt: new Date().toISOString(),
          });
          syncAndSaveRun(hub, run);
          currentEntryTransition = 'linear';
          currentActualPrevStepId = step.id;
          currentStepRetryCount = 0;
          stepIdx += 1;
          continue;
        }
        throw dispatchErr;
      } finally {
        hub.markAgentIdle(effectiveAgent.id, run.id);
      }
      let durationMs = Date.now() - t0;

      if (!isolatedSession && typeof result.metadata?.sessionId === 'string' && result.metadata.sessionId) {
        run.sessions[stepSessionKey] = result.metadata.sessionId;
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
            fromAgentId: effectiveAgent.id,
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
            text: `[格式重试] 未识别审计结论，向 ${effectiveAgent.name} 发起第 ${attempt}/${retryLimit} 次格式纠正请求`,
          });

          const retryStart = Date.now();
          hub.markAgentRunning(effectiveAgent.id, run.id, run.title || run.pipelineName);
          try {
            result = await dispatchToAgent(hub, effectiveAgent, retryPrompt, {
              runId: run.id,
              stepId: step.id,
              fromAgentId: 'hub',
              timeoutMs,
              timeoutOverrideMs: stepTimeoutOverrideMs,
              signal: abortController.signal,
              workspaceDir: run.workspaceDir,
              stepType: 'audit',
              forceReadOnly: true,
              sessionId: undefined,
              freshSession: true,
              onLog: (stream, text) => {
                hub.appendRunLog(run.id, {
                  stepId: step.id,
                  round: run.round,
                  agentId: effectiveAgent.id,
                  stream,
                  text,
                });
              },
            });
          } finally {
            hub.markAgentIdle(effectiveAgent.id, run.id);
          }
          durationMs = Date.now() - retryStart;
          verdict = evaluateVerdict(step, result.content);
        }
      }

      nodeExec.status = 'completed';
      nodeExec.finishedAt = new Date().toISOString();
      nodeExec.durationMs = durationMs;
      nodeExec.verdict = verdict;
      nodeExec.summary = result.content.slice(0, 300);
      if (typeof result.metadata?.model === 'string' && result.metadata.model) {
        nodeExec.model = result.metadata.model;
      }
      if (
        typeof result.metadata?.reasoningEffort === 'string' &&
        result.metadata.reasoningEffort
      ) {
        nodeExec.reasoningEffort = result.metadata.reasoningEffort;
      }

      // Verify read-only review did not modify any file on disk relative to before THIS step ran
      if ((isCodeReview || step.readOnly === true || step.strictReadOnly === true) && run.workspaceDir) {
        const postReviewSnap = await captureWorkspaceSnapshot(run.workspaceDir);
        const roDiff = await diffWorkspaceSnapshots(
          preStepReadOnlySnap || baselineSnapshot,
          postReviewSnap,
          false
        );
        if (roDiff.changedFiles.length > 0) {
          throw new Error(
            `只读代码审查异常检测到项目文件被修改（${roDiff.changedFiles.join(', ')}），已中止交付`
          );
        }
      }

      // Refresh workspace evidence snapshot after work steps too
      if (
        !isCodeReview &&
        step.stepType === 'work' &&
        step.readOnly !== true &&
        step.strictReadOnly !== true &&
        run.workspaceDir
      ) {
        latestEvidence = await collectRoundEvidence({
          workspaceDir: run.workspaceDir,
          baselineSnapshot,
          includeGitDiff: params.includeGitDiff !== false,
          testCommand: undefined,
          signal: abortController.signal,
        });
        run.fileChanges = latestEvidence.fileChanges;
      }

      const recordedAt = new Date().toISOString();
      stepOutputs[step.id] = result.content;
      prevOutput = result.content;
      prevSenderId = effectiveAgent.id;

      recordStepContinuationOutput(run, {
        stepId: step.id,
        round: run.round,
        role: step.stepType === 'audit' ? 'audit' : 'assistant',
        content: result.content,
        verdict,
        sourceRunId: run.id,
        recordedAt,
      });

      // Clear waitingSource on in-memory run once file_relay returns so the next step starts clean
      if (effectiveAgent.adapter === 'file_relay' && run.waitingSource === 'file_relay') {
        run.waitingSource = undefined;
        if (run.status === 'waiting_input') {
          run.status = 'running';
        }
      }

      // P2.1-C: Mark this step's handoff record submitted/passed/returned on unified relay board
      const activeHo = (run.handoffs || []).find((h) => h.handoffId === stepHandoffId);
      if (activeHo) {
        const nextHoStatus =
          step.stepType === 'audit' && verdict === 'REJECT'
            ? 'returned'
            : step.stepType === 'audit' && verdict === 'APPROVE'
              ? 'passed'
              : 'submitted';
        const alreadySubmittedByRelay =
          activeHo.toAdapter === 'file_relay' &&
          activeHo.status === 'submitted' &&
          nextHoStatus === 'submitted';
        if (!alreadySubmittedByRelay) {
          activeHo.status = nextHoStatus;
          activeHo.rev += 1;
          activeHo.submittedAt = activeHo.submittedAt || recordedAt;
          if (!activeHo.submissionHash) {
            activeHo.summary = result.content.slice(0, 600);
          }
          if (latestEvidence.changedFiles.length > 0 && activeHo.deliverablePaths.length === 0) {
            activeHo.deliverablePaths = latestEvidence.changedFiles.slice(0, 50);
          }
          if (step.stepType === 'audit') {
            activeHo.reviewFeedback = result.content.slice(0, 600);
          }
          activeHo.updatedAt = recordedAt;
          upsertRunHandoff(hub, run, activeHo, effectiveAgent.config.relayDir);
        }
      }

      appendMessage(hub, run, {
        runId: run.id,
        stepId: step.id,
        round: run.round,
        fromAgentId: effectiveAgent.id,
        toAgentId: prevSenderId,
        role: step.stepType === 'audit' ? 'audit' : 'assistant',
        content: result.content,
        verdict,
        durationMs,
        metadata: {
          ...(result.metadata || {}),
          executionId: nodeExec.executionId,
        },
      });

      run.roundSnapshots.push({
        round: run.round,
        stepId: step.id,
        agentId: effectiveAgent.id,
        changedFiles: latestEvidence.changedFiles,
        fileChanges: latestEvidence.fileChanges,
        gitDiff: latestEvidence.gitDiff,
        testCommand: latestEvidence.testResult?.command,
        testExitCode: latestEvidence.testResult?.exitCode,
        testOutput: latestEvidence.testResult?.output,
        verdict,
        model: typeof result.metadata?.model === 'string' ? result.metadata.model : nodeExec.model,
        reasoningEffort:
          typeof result.metadata?.reasoningEffort === 'string'
            ? result.metadata.reasoningEffort
            : nodeExec.reasoningEffort,
        authSource:
          typeof result.metadata?.authSource === 'string' ? result.metadata.authSource : undefined,
        billingSource:
          typeof result.metadata?.billingSource === 'string'
            ? result.metadata.billingSource
            : undefined,
        durationMs,
        timestamp: new Date().toISOString(),
      });

      if (step.stepType === 'audit') {
        lastAudit = result.content;

        if (!verdict) {
          run.status = 'review_failed';
          run.error = '审计输出未包含合法的 [VERDICT: APPROVE] 或 [VERDICT: REJECT] 标签，已停止自动流转，等待人工处理。';
          run.finalOutput = result.content;
          run.delivery = buildDeliverySummary(hub, run);
          syncAndSaveRun(hub, run);
          hub.emit('run:attention', { runId: run.id, title: run.title, status: run.status, error: run.error });
          return structuredClone(run);
        }

        const requiresDeliverableFiles =
          caps.requiresDeliverableFiles && effectiveAgent.adapter !== 'folder_bridge';
        const gate = evaluateCompletionGate({
          run,
          verdict,
          evidence: latestEvidence,
          requiresAuditVerdict: true,
          requiresDeliverableFiles,
          effectiveTestCommand: stepTestCmd,
        });

        if (verdict === 'APPROVE' && !gate.passed) {
          lastAudit = `${result.content}\n\n【自动放行门禁拦截】${gate.reason}`;
          const cont = ensureContinuationState(run);
          cont.lastAudit = {
            stepId: step.id,
            round: run.round,
            verdict: 'REJECT',
            content: lastAudit,
            sourceRunId: run.id,
            recordedAt: new Date().toISOString(),
          };
          hub.appendRunLog(run.id, {
            stepId: step.id,
            round: run.round,
            agentId: 'hub',
            stream: 'stderr',
            text: `[门禁拦截] 审计输出 APPROVE 但未满足自动放行条件：${gate.reason}`,
          });
          appendMessage(hub, run, {
            runId: run.id,
            stepId: step.id,
            round: run.round,
            fromAgentId: 'hub',
            toAgentId: effectiveAgent.id,
            role: 'audit',
            verdict: 'REJECT',
            content: `[VERDICT: REJECT]\n【自动放行门禁拦截】${gate.reason}\n\n请先修复上述阻断性问题并确认所有必要测试通过、交付文件真实存在。`,
            metadata: { kind: 'gate_block', gateReason: gate.reason },
          });
        }

        if (!gate.passed) {
          // Track no-file-change and repeated-audit-issue signals across rounds to warn against infinite loops
          const curChangeSig = crypto
            .createHash('sha1')
            .update(`${latestEvidence.changedFiles.join(',')}|${latestEvidence.gitDiff.slice(0, 8000)}`)
            .digest('hex');
          const curAuditFp = normalizeAuditFingerprint(lastAudit);
          if (run.round >= 2 && (latestEvidence.changedFiles.length === 0 || curChangeSig === prevChangeSignature)) {
            const msg = `第 ${run.round} 轮与上一轮相比未检测到新的有效代码文件变更（可能进入无效返工）。`;
            pushLoopAlert(hub, run, { type: 'no_file_change', round: run.round, message: msg });
            appendMessage(hub, run, {
              runId: run.id,
              stepId: 'guard',
              round: run.round,
              fromAgentId: 'hub',
              toAgentId: 'human',
              role: 'system',
              content: `⚠️ [防死循环提示] ${msg} 您可以点击上方“跳过返工进入人工验收”或“手动触发审计官接管”。`,
              metadata: { kind: 'loop_alert', alertType: 'no_file_change' },
            });
            hub.emit('run:attention', { runId: run.id, title: run.title, status: run.status, error: msg });
          }
          if (run.round >= 2 && curAuditFp && curAuditFp === prevAuditFingerprint) {
            const msg = `第 ${run.round} 轮出现了与上一轮相同的审计问题，已发出重复警告。`;
            pushLoopAlert(hub, run, { type: 'repeated_audit_issue', round: run.round, message: msg });
            appendMessage(hub, run, {
              runId: run.id,
              stepId: 'guard',
              round: run.round,
              fromAgentId: 'hub',
              toAgentId: 'human',
              role: 'system',
              content: `⚠️ [重复问题提示] ${msg} 若下一轮仍无法修复，建议由审计官接管或人工介入。`,
              metadata: { kind: 'loop_alert', alertType: 'repeated_audit_issue' },
            });
            hub.emit('run:attention', { runId: run.id, title: run.title, status: run.status, error: msg });
          }
          prevChangeSignature = curChangeSig;
          prevAuditFingerprint = curAuditFp;

          // Pull latest runtime round-control state issued while running/paused
          pullLatestControlState(hub, run);

          if (run.skipToManualReview || run.stopAfterCurrentRound) {
            const stopReason = run.skipToManualReview
              ? '已按人工指令跳过后续返工，进入人工验收阶段。'
              : `已按人工指令在第 ${run.round} 轮完成后停止自动循环，等待人工处理。`;
            run.status = 'review_failed';
            run.error = `${stopReason}（最新门禁结果：${gate.reason}）`;
            run.finalOutput = lastAudit;
            run.delivery = buildDeliverySummary(hub, run);
            syncAndSaveRun(hub, run);
            hub.emit('run:attention', { runId: run.id, title: run.title, status: run.status, error: run.error });
            return structuredClone(run);
          }

          if (run.triggerAuditorFixRequested && caps.supportsAutoFinalFix) {
            await hub.waitIfPaused(run.id);
            if (abortController.signal.aborted) {
              throw new Error('Run aborted');
            }
            const maxFixRounds = Math.max(1, run.finalFixMaxRounds || 1);
            run.triggerAuditorFixRequested = false;
            run.finalFixByAuditor = true;
            run.finalFixMaxRounds = maxFixRounds;
            syncAndSaveRun(hub, run, { clearTriggerAuditorFix: true });
            const finOutcome = await runFinalizationLoop({
              hub,
              run,
              pipeline,
              auditorAgent: effectiveAgent,
              initialAuditReport: lastAudit,
              userNote: undefined,
              baselineSnapshot,
              maxFixRounds,
              abortController,
              timeoutMs,
              timeoutOverrideMs,
              batchSource: 'manual_takeover',
              hasDownstreamAfterAudit: stepIdx + 1 < pipeline.steps.length,
            });
            if (finOutcome.outcome === 'approved_continue') {
              lastAudit = finOutcome.auditContent;
              stepOutputs[step.id] = finOutcome.auditContent;
              prevOutput = finOutcome.auditContent;
              recordStepContinuationOutput(run, {
                stepId: step.id,
                round: run.round,
                role: 'audit',
                content: finOutcome.auditContent,
                verdict: 'APPROVE',
                sourceRunId: run.id,
                recordedAt: new Date().toISOString(),
              });
              currentEntryTransition = 'linear';
              currentActualPrevStepId = step.id;
              currentStepRetryCount = 0;
              stepIdx += 1;
              continue;
            }
            return finOutcome.run;
          }

          if (run.round < run.maxRounds && step.loopTargetStepId) {
            const targetIdx = stepIndexById.get(step.loopTargetStepId);
            if (targetIdx !== undefined) {
              await hub.waitIfPaused(run.id);
              if (abortController.signal.aborted) {
                throw new Error('Run aborted');
              }
              pullLatestControlState(hub, run);
              if (run.skipToManualReview || run.stopAfterCurrentRound) {
                const stopReason = run.skipToManualReview
                  ? '已按人工指令跳过后续返工，进入人工验收阶段。'
                  : `已按人工指令在第 ${run.round} 轮完成后停止自动循环，等待人工处理。`;
                run.status = 'review_failed';
                run.error = `${stopReason}（最新门禁结果：${gate.reason}）`;
                run.finalOutput = lastAudit;
                run.delivery = buildDeliverySummary(hub, run);
                syncAndSaveRun(hub, run);
                hub.emit('run:attention', { runId: run.id, title: run.title, status: run.status, error: run.error });
                return structuredClone(run);
              }
              if (run.round < run.maxRounds) {
                const nextRound = run.round + 1;
                const nextTargetStep = pipeline.steps[targetIdx];
                commitStepEntry(hub, run, nextTargetStep, {
                  round: nextRound,
                  entryTransition: 'loop_back',
                  actualPrevStepId: step.id,
                  stepRetryCount: 0,
                });
                stepIdx = targetIdx;
                currentEntryTransition = 'loop_back';
                currentActualPrevStepId = step.id;
                currentStepRetryCount = 0;
                continue;
              }
            }
          }
          const maxFixRounds = run.finalFixMaxRounds ?? 2;
          if (
            caps.supportsAutoFinalFix &&
            run.finalFixByAuditor &&
            maxFixRounds > 0
          ) {
            await hub.waitIfPaused(run.id);
            if (abortController.signal.aborted) {
              throw new Error('Run aborted');
            }
            const finOutcome = await runFinalizationLoop({
              hub,
              run,
              pipeline,
              auditorAgent: effectiveAgent,
              initialAuditReport: lastAudit,
              userNote: undefined,
              baselineSnapshot,
              maxFixRounds,
              abortController,
              timeoutMs,
              timeoutOverrideMs,
              batchSource: 'auto',
              hasDownstreamAfterAudit: stepIdx + 1 < pipeline.steps.length,
            });
            if (finOutcome.outcome === 'approved_continue') {
              lastAudit = finOutcome.auditContent;
              stepOutputs[step.id] = finOutcome.auditContent;
              prevOutput = finOutcome.auditContent;
              recordStepContinuationOutput(run, {
                stepId: step.id,
                round: run.round,
                role: 'audit',
                content: finOutcome.auditContent,
                verdict: 'APPROVE',
                sourceRunId: run.id,
                recordedAt: new Date().toISOString(),
              });
              currentEntryTransition = 'linear';
              currentActualPrevStepId = step.id;
              currentStepRetryCount = 0;
              stepIdx += 1;
              continue;
            }
            return finOutcome.run;
          }
          pushLoopAlert(hub, run, {
            type: 'max_rounds_reached',
            round: run.round,
            message: `已达到开发轮次上限（${run.round}/${run.maxRounds}），自动循环已强制停止。`,
          });
          run.status = 'review_failed';
          run.error = `经过 ${run.round}/${run.maxRounds} 轮开发与审计仍未通过（${gate.reason}），等待人工接管处理。`;
          run.finalOutput = lastAudit;
          run.delivery = buildDeliverySummary(hub, run);
          syncAndSaveRun(hub, run);
          hub.emit('run:attention', { runId: run.id, title: run.title, status: run.status, error: run.error });
          return structuredClone(run);
        }
      }

      hub.emitNodeStatus({
        runId: run.id,
        stepId: step.id,
        stepType: step.stepType,
        round: run.round,
        status: 'completed',
      });
      currentEntryTransition = 'linear';
      currentActualPrevStepId = step.id;
      currentStepRetryCount = 0;
      if (step.nextStepId === '__end__') {
        stepIdx = pipeline.steps.length;
        break;
      }
      const mappedNextIdx = step.nextStepId ? stepIndexById.get(step.nextStepId) : undefined;
      stepIdx = mappedNextIdx !== undefined ? mappedNextIdx : stepIdx + 1;
    }

    run.status = 'completed';
    if (prevOutput) {
      run.finalOutput = prevOutput;
    }
    run.delivery = buildDeliverySummary(hub, run);
    syncAndSaveRun(hub, run);
    return structuredClone(run);
  } catch (err) {
    if (hub.isShuttingDown()) {
      return structuredClone(run);
    }
    const message = err instanceof Error ? err.message : String(err);
    const latest = hub.store.getRun(run.id);
    if (latest?.status === 'aborted' || abortController.signal.aborted) {
      run.status = 'aborted';
    } else {
      run.status = 'failed';
      run.error = message;
      recordLastFailure(run);
    }
    run.delivery = buildDeliverySummary(hub, run);
    syncAndSaveRun(hub, run);
    return structuredClone(run);
  } finally {
    hub.cleanupRunControl(run.id, ownerToken);
  }
}

type FinalizationLoopOutcome =
  | { outcome: 'approved_continue'; run: RunRecord; auditContent: string }
  | { outcome: 'done'; run: RunRecord };

async function runFinalizationLoop(params: {
  hub: Hub;
  run: RunRecord;
  pipeline: PipelineConfig;
  auditorAgent: AgentConfig;
  initialAuditReport: string;
  userNote?: string;
  baselineSnapshot: WorkspaceSnapshot;
  maxFixRounds: number;
  abortController: AbortController;
  timeoutMs: number;
  timeoutOverrideMs?: number;
  batchSource?: 'auto' | 'manual_takeover';
  batchIndex?: number;
  hasDownstreamAfterAudit?: boolean;
}): Promise<FinalizationLoopOutcome> {
  const {
    hub,
    run,
    pipeline,
    auditorAgent,
    baselineSnapshot,
    abortController,
    timeoutMs,
    timeoutOverrideMs,
  } = params;
  pullLatestControlState(hub, run);
  const caps = getRunCapabilities(run, pipeline);
  const initialMaxFixRounds = Math.max(1, run.finalFixMaxRounds || params.maxFixRounds || 1);
  const auditStep =
    pipeline.steps.find((s) => s.stepType === 'audit') || {
      id: 'final-audit',
      name: '独立最终复审',
      agentId: auditorAgent.id,
      stepType: 'audit' as const,
      promptTemplate: '',
      auditFormatRetryLimit: 2,
    };
  const stepTestCmd = resolveEffectiveTestCommand(caps, run, auditStep);

  if (!run.workspaceDir || !run.workspaceDir.trim()) {
    const fallbackDir = path.join(hub.store.dataDir, 'workspaces', run.id);
    fs.mkdirSync(fallbackDir, { recursive: true });
    run.workspaceDir = fallbackDir;
  }

  run.finalFixMaxRounds = initialMaxFixRounds;
  run.finalizationHistory = Array.isArray(run.finalizationHistory) ? run.finalizationHistory : [];
  const batchSource: 'auto' | 'manual_takeover' = params.batchSource || 'auto';
  const batchIndex =
    params.batchIndex ?? (run.finalFixBatchCount || (run.finalizationHistory.length > 0 ? 1 : 0)) + 1;
  run.finalFixBatchCount = batchIndex;
  run.finalFixBatchSource = batchSource;
  run.finalFixBatchExecuted = 0;

  // Lock auditorAgent against frozen binding if not already resolved
  const frozenAuditorAgent = resolveFrozenStepAgent(
    hub,
    run,
    { ...auditStep, agentId: auditorAgent.id, readOnly: false },
    { ...caps, readOnly: false }
  );

  const auditBinding = findFrozenBinding(run, auditStep);
  const reviewerAgentId = run.finalReviewerAgentId?.trim() || frozenAuditorAgent.id;
  const effectiveReviewer =
    reviewerAgentId !== frozenAuditorAgent.id && run.pipelineSnapshot?.finalReviewerBinding
      ? resolveFrozenStepAgent(
          hub,
          run,
          {
            id: 'final-audit',
            name: '独立最终复审',
            agentId: reviewerAgentId,
            promptTemplate: '',
            stepType: 'audit',
            readOnly:
              run.pipelineSnapshot.finalReviewerBinding.readOnlyCapability === 'sandbox' ||
              run.pipelineSnapshot.finalReviewerBinding.readOnlyCapability === 'no_fs_access',
          },
          caps,
          run.pipelineSnapshot.finalReviewerBinding
        )
      : (() => {
          const configuredReviewer = hub.store.getAgent(reviewerAgentId);
          if (configuredReviewer && evaluateAgentReadOnlyCapability(configuredReviewer).canEnforceReadOnly) {
            const reviewerBinding =
              configuredReviewer.id === frozenAuditorAgent.id
                ? auditBinding
                : run.pipelineSnapshot?.finalReviewerBinding;
            return resolveFrozenStepAgent(
              hub,
              run,
              {
                ...auditStep,
                agentId: configuredReviewer.id,
                readOnly: Boolean(
                  auditStep.readOnly ||
                    reviewerBinding?.readOnlyCapability === 'sandbox' ||
                    reviewerBinding?.readOnlyCapability === 'no_fs_access'
                ),
              },
              caps,
              reviewerBinding
            );
          }
          return resolveFrozenStepAgent(
            hub,
            run,
            {
              ...auditStep,
              agentId: frozenAuditorAgent.id,
              readOnly: Boolean(
                auditStep.readOnly ||
                  auditBinding?.readOnlyCapability === 'sandbox' ||
                  auditBinding?.readOnlyCapability === 'no_fs_access'
              ),
            },
            caps,
            auditBinding
          );
        })();

  let currentAuditReport = params.initialAuditReport || '（请检查当前工作目录中的代码并完成修复）';
  let lastGateReason = '审计未通过';

  let fixRound = 1;
  while (true) {
    if (abortController.signal.aborted) {
      throw new Error('Run aborted');
    }
    await hub.waitIfPaused(run.id);
    if (abortController.signal.aborted) {
      throw new Error('Run aborted');
    }

    pullLatestControlState(hub, run);
    let liveMaxFix = Math.max(1, run.finalFixMaxRounds || params.maxFixRounds || 1);
    if (fixRound > 1 && (run.stopAfterCurrentRound || run.skipToManualReview || fixRound > liveMaxFix)) {
      break;
    }

    // 1. Auditor takeover fix (temporary workspace write grant only for this call)
    if (run.workspaceDir) {
      const preFixCp = await createWorkspaceCheckpoint({
        dataDir: hub.store.dataDir,
        runId: run.id,
        workspaceDir: run.workspaceDir,
        label: `审计官收尾第 ${fixRound} 轮前快照`,
        stage: 'pre_final_fix',
        round: run.round,
        summary: `审计官 ${auditorAgent.name} 接管修复第 ${fixRound} 轮前自动保存`,
      });
      if (preFixCp) {
        run.checkpoints = [...(run.checkpoints || []), preFixCp];
      }
    }
    run.finalFixRound = fixRound;
    run.currentStepId = 'auditor-fix';
    run.status = hub.isRunPaused(run.id) ? 'paused' : 'running';
    run.error = undefined;
    syncAndSaveRun(hub, run);

    hub.appendRunLog(run.id, {
      stepId: 'auditor-fix',
      round: run.round,
      agentId: 'hub',
      stream: 'info',
      text: `[审计官收尾] 进入自动收尾第 ${fixRound}/${liveMaxFix} 轮：临时授予 ${auditorAgent.name} 工作区读写权限进行修复（不修改其默认只读配置）...`,
    });

    const fixerAgent: AgentConfig = {
      ...structuredClone(frozenAuditorAgent),
      systemPrompt: `你是主任工程师兼自动收尾修复负责人 ${frozenAuditorAgent.name}。当前进入自动收尾第 ${fixRound}/${liveMaxFix} 轮：本次任务临时授予你工作目录（${run.workspaceDir}）的读写权限。请直接动手修改代码，逐条修复最新审计/测试报告中的阻断性问题，确保必要交付文件真实存在并运行项目自检，随后输出清晰的修复说明。修复完成后将由独立只读会话进行最终复审。`,
    };

    const fixPrompt = [
      `【审计官接管修复（收尾第 ${fixRound}/${liveMaxFix} 轮）】`,
      '',
      '## 原始任务需求',
      run.input,
      '',
      '## 工作目录',
      run.workspaceDir,
      '',
      '## 最新未通过的审计/门禁报告（请逐条修复）',
      currentAuditReport,
      ...(params.userNote?.trim() ? ['', '## 用户补充要求', params.userNote.trim()] : []),
      '',
      '请在工作目录中直接修复代码，不要遗留未完成项，并汇总修改的文件与验证结果。',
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
        stepName: `审计官接管修复（收尾 ${fixRound}/${liveMaxFix}）`,
        adapter: auditorAgent.adapter,
        temporaryWriteAccess: true,
        finalFixRound: fixRound,
      },
    });

    const fixStart = Date.now();
    let fixResult: { content: string; metadata?: Record<string, unknown> };
    run.nodeExecutions = Array.isArray(run.nodeExecutions) ? run.nodeExecutions : [];
    const fixAttemptNum =
      run.nodeExecutions.filter((e) => e.stepId === 'auditor-fix' && e.round === fixRound && e.batchIndex === batchIndex).length + 1;
    const fixNodeExec: NodeExecutionRecord = {
      executionId: createNodeExecutionId(),
      stepId: 'auditor-fix',
      stepName: `审计官接管修复（收尾 ${fixRound}/${liveMaxFix}）`,
      stepType: 'auditor_fix',
      round: fixRound,
      attempt: fixAttemptNum,
      batchIndex,
      agentId: auditorAgent.id,
      agentName: auditorAgent.name,
      model: fixerAgent.config.model || fixerAgent.config.cliModel || undefined,
      reasoningEffort:
        fixerAgent.config.reasoningEffort ||
        fixerAgent.config.codexReasoningEffort ||
        fixerAgent.config.dshReasoningEffort ||
        undefined,
      status: 'running',
      startedAt: new Date().toISOString(),
    };
    run.nodeExecutions.push(fixNodeExec);
    syncAndSaveRun(hub, run);

    hub.markAgentRunning(
      auditorAgent.id,
      run.id,
      `${run.title || run.pipelineName}（收尾修复 ${fixRound}/${liveMaxFix}）`
    );
    try {
      fixResult = await dispatchToAgent(hub, fixerAgent, fixPrompt, {
        runId: run.id,
        stepId: 'auditor-fix',
        fromAgentId: 'hub',
        timeoutMs,
        timeoutOverrideMs,
        signal: abortController.signal,
        workspaceDir: run.workspaceDir,
        stepType: 'work',
        forceReadOnly: false,
        temporaryWriteAccess: true,
        freshSession: true,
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
      hub.markAgentVerified(auditorAgent.id, '收尾修复调用完成');
    } catch (err) {
      if (hub.isShuttingDown()) {
        throw err;
      }
      fixNodeExec.status = abortController.signal.aborted ? 'aborted' : 'failed';
      fixNodeExec.finishedAt = new Date().toISOString();
      fixNodeExec.durationMs = Date.now() - fixStart;
      fixNodeExec.error = err instanceof Error ? err.message : String(err);
      if (!abortController.signal.aborted) {
        hub.markAgentError(auditorAgent.id, fixNodeExec.error);
      }
      throw err;
    } finally {
      hub.markAgentIdle(auditorAgent.id, run.id);
    }
    const fixDurationMs = Date.now() - fixStart;
    fixNodeExec.status = 'completed';
    fixNodeExec.finishedAt = new Date().toISOString();
    fixNodeExec.durationMs = fixDurationMs;
    fixNodeExec.summary = fixResult.content.slice(0, 300);
    if (typeof fixResult.metadata?.model === 'string' && fixResult.metadata.model) {
      fixNodeExec.model = fixResult.metadata.model;
    }

    // Never unconditionally mark APPROVE on the fix step!
    appendMessage(hub, run, {
      runId: run.id,
      stepId: 'auditor-fix',
      round: run.round,
      fromAgentId: auditorAgent.id,
      toAgentId: effectiveReviewer.id,
      role: 'assistant',
      content: fixResult.content,
      durationMs: fixDurationMs,
      metadata: {
        ...(fixResult.metadata || {}),
        kind: 'auditor_final_fix',
        finalFixRound: fixRound,
        temporaryWriteAccess: true,
        executionId: fixNodeExec.executionId,
      },
    });

    // 2. Re-collect file snapshot changes & re-run configured tests
    hub.appendRunLog(run.id, {
      stepId: 'final-audit',
      round: run.round,
      agentId: 'hub',
      stream: 'info',
      text: `[证据采集] 收尾修复完成，正在采集最新文件变更快照${stepTestCmd ? `并重新运行测试: ${stepTestCmd}` : '（未配置自动化测试命令）'}...`,
    });
    const evidence = await collectRoundEvidence({
      workspaceDir: run.workspaceDir,
      baselineSnapshot,
      includeGitDiff: true,
      testCommand: stepTestCmd,
      signal: abortController.signal,
    });
    run.fileChanges = evidence.fileChanges;

    if (evidence.testResult) {
      hub.appendRunLog(run.id, {
        stepId: 'final-audit',
        round: run.round,
        agentId: 'hub',
        stream: evidence.testResult.exitCode === 0 ? 'info' : 'stderr',
        text: `[测试结果] 收尾第 ${fixRound} 轮测试 exit=${evidence.testResult.exitCode}\n${evidence.testResult.output.slice(0, 600)}`,
      });
    }

    // 3. Independent read-only final re-audit in a brand-new session
    await hub.waitIfPaused(run.id);
    if (abortController.signal.aborted) {
      throw new Error('Run aborted');
    }
    run.currentStepId = 'final-audit';
    syncAndSaveRun(hub, run);

    hub.appendRunLog(run.id, {
      stepId: 'final-audit',
      round: run.round,
      agentId: 'hub',
      stream: 'info',
      text: `[收尾复审] 启动独立只读会话，由 ${effectiveReviewer.name} 对收尾第 ${fixRound}/${liveMaxFix} 轮改动进行最终复审...`,
    });

    const preAuditSnapshot = await captureWorkspaceSnapshot(run.workspaceDir);
    const testBlock = evidence.testResult
      ? `命令: ${evidence.testResult.command}\n退出码: ${evidence.testResult.exitCode}\n输出:\n${evidence.testResult.output}`
      : '未配置自动化测试命令（未执行自动化测试）';

    const finalAuditPrompt = [
      `【独立只读最终复审（收尾第 ${fixRound}/${liveMaxFix} 轮）】`,
      '注意：你正在全新的独立只读会话中执行最终复审，严禁修改任何项目文件。',
      '',
      '## 原始任务需求',
      run.input,
      '',
      `## 收尾修复说明（来自 ${auditorAgent.name}）`,
      fixResult.content,
      '',
      '## 最新变更文件清单',
      evidence.changedFiles.length > 0 ? evidence.changedFiles.join('\n') : '（未检测到相对任务基线的文件变更）',
      '',
      ...(evidence.gitDiff ? ['## 最新代码变更 Diff', evidence.gitDiff, ''] : []),
      '## 最新测试执行状态',
      testBlock,
      '',
      '请严格核验所有先前阻断性缺陷是否已彻底修复、测试是否全部通过、必要交付文件是否存在。',
      '【重要格式要求】：第一行必须严格单独输出 `[VERDICT: APPROVE]` 或 `[VERDICT: REJECT]`（不要加 markdown 加粗或反引号），随后列出复审结论。',
    ].join('\n');

    appendMessage(hub, run, {
      runId: run.id,
      stepId: 'final-audit',
      round: run.round,
      fromAgentId: auditorAgent.id,
      toAgentId: effectiveReviewer.id,
      role: 'system',
      content: finalAuditPrompt,
      metadata: {
        kind: 'dispatch',
        stepName: `独立最终复审（收尾 ${fixRound}/${liveMaxFix}）`,
        adapter: effectiveReviewer.adapter,
        forceReadOnly: true,
        freshSession: true,
        finalFixRound: fixRound,
      },
    });

    const auditStart = Date.now();
    let auditRes: { content: string; metadata?: Record<string, unknown> };
    const finalAuditNodeExec: NodeExecutionRecord = {
      executionId: createNodeExecutionId(),
      stepId: 'final-audit',
      stepName: `独立最终复审（收尾 ${fixRound}/${liveMaxFix}）`,
      stepType: 'final_audit',
      round: fixRound,
      attempt: 1,
      batchIndex,
      agentId: effectiveReviewer.id,
      agentName: effectiveReviewer.name,
      model: effectiveReviewer.config.model || effectiveReviewer.config.cliModel || undefined,
      reasoningEffort:
        effectiveReviewer.config.reasoningEffort ||
        effectiveReviewer.config.codexReasoningEffort ||
        effectiveReviewer.config.dshReasoningEffort ||
        undefined,
      status: 'running',
      startedAt: new Date().toISOString(),
    };
    run.nodeExecutions.push(finalAuditNodeExec);
    syncAndSaveRun(hub, run);

    hub.markAgentRunning(
      effectiveReviewer.id,
      run.id,
      `${run.title || run.pipelineName}（独立最终复审 ${fixRound}/${liveMaxFix}）`
    );
    try {
      auditRes = await dispatchToAgent(hub, effectiveReviewer, finalAuditPrompt, {
        runId: run.id,
        stepId: 'final-audit',
        fromAgentId: auditorAgent.id,
        timeoutMs,
        timeoutOverrideMs,
        signal: abortController.signal,
        workspaceDir: run.workspaceDir,
        stepType: 'audit',
        forceReadOnly: true,
        freshSession: true,
        onLog: (stream, text) => {
          hub.appendRunLog(run.id, {
            stepId: 'final-audit',
            round: run.round,
            agentId: effectiveReviewer.id,
            stream,
            text,
          });
        },
      });
      hub.markAgentVerified(effectiveReviewer.id, '独立最终复审调用完成');
    } catch (err) {
      if (hub.isShuttingDown()) {
        throw err;
      }
      finalAuditNodeExec.status = abortController.signal.aborted ? 'aborted' : 'failed';
      finalAuditNodeExec.finishedAt = new Date().toISOString();
      finalAuditNodeExec.durationMs = Date.now() - auditStart;
      finalAuditNodeExec.error = err instanceof Error ? err.message : String(err);
      if (!abortController.signal.aborted) {
        hub.markAgentError(effectiveReviewer.id, finalAuditNodeExec.error);
      }
      throw err;
    } finally {
      hub.markAgentIdle(effectiveReviewer.id, run.id);
    }
    let auditDurationMs = Date.now() - auditStart;

    let finalVerdict = evaluateVerdict(auditStep, auditRes.content);
    if (!finalVerdict) {
      const retryLimit = Math.max(0, auditStep.auditFormatRetryLimit ?? 2);
      for (let attempt = 1; attempt <= retryLimit && !finalVerdict; attempt += 1) {
        if (abortController.signal.aborted) throw new Error('Run aborted');
        const retryPrompt = [
          '你上一条最终复审回复未识别到明确结论标签。',
          '第一行必须严格单独输出 `[VERDICT: APPROVE]` 或 `[VERDICT: REJECT]`，随后列出理由。',
          '',
          auditRes.content.slice(0, 1200),
        ].join('\n');
        const rStart = Date.now();
        hub.markAgentRunning(effectiveReviewer.id, run.id, `${run.title || run.pipelineName}（复审格式重试）`);
        try {
          auditRes = await dispatchToAgent(hub, effectiveReviewer, retryPrompt, {
            runId: run.id,
            stepId: 'final-audit',
            fromAgentId: 'hub',
            timeoutMs,
            timeoutOverrideMs,
            signal: abortController.signal,
            workspaceDir: run.workspaceDir,
            stepType: 'audit',
            forceReadOnly: true,
            freshSession: true,
            onLog: (stream, text) => {
              hub.appendRunLog(run.id, {
                stepId: 'final-audit',
                round: run.round,
                agentId: effectiveReviewer.id,
                stream,
                text,
              });
            },
          });
        } finally {
          hub.markAgentIdle(effectiveReviewer.id, run.id);
        }
        auditDurationMs = Date.now() - rStart;
        finalVerdict = evaluateVerdict(auditStep, auditRes.content);
      }
    }

    // Verify independent read-only review did not modify any workspace file
    const postAuditSnapshot = await captureWorkspaceSnapshot(run.workspaceDir);
    const auditMutationDiff = await diffWorkspaceSnapshots(preAuditSnapshot, postAuditSnapshot, false);
    const blockingError =
      auditMutationDiff.changedFiles.length > 0
        ? `独立最终复审期间检测到工作区文件被意外修改（${auditMutationDiff.changedFiles.join(', ')}）`
        : undefined;

    const gate = evaluateCompletionGate({
      run,
      verdict: finalVerdict,
      evidence,
      requiresAuditVerdict: true,
      requiresDeliverableFiles:
        caps.requiresDeliverableFiles &&
        effectiveReviewer.adapter !== 'folder_bridge' &&
        frozenAuditorAgent.adapter !== 'folder_bridge',
      effectiveTestCommand: stepTestCmd,
      blockingError,
    });
    finalAuditNodeExec.status = 'completed';
    finalAuditNodeExec.finishedAt = new Date().toISOString();
    finalAuditNodeExec.durationMs = auditDurationMs;
    finalAuditNodeExec.verdict = finalVerdict;
    finalAuditNodeExec.summary = auditRes.content.slice(0, 300);
    if (typeof auditRes.metadata?.model === 'string' && auditRes.metadata.model) {
      finalAuditNodeExec.model = auditRes.metadata.model;
    }

    appendMessage(hub, run, {
      runId: run.id,
      stepId: 'final-audit',
      round: run.round,
      fromAgentId: effectiveReviewer.id,
      toAgentId: auditorAgent.id,
      role: 'audit',
      content: auditRes.content,
      verdict: finalVerdict,
      durationMs: auditDurationMs,
      metadata: {
        ...(auditRes.metadata || {}),
        kind: 'final_independent_audit',
        finalFixRound: fixRound,
        gatePassed: gate.passed,
        gateReason: gate.reason,
      },
    });

    if (finalVerdict === 'APPROVE' && !gate.passed) {
      hub.appendRunLog(run.id, {
        stepId: 'final-audit',
        round: run.round,
        agentId: 'hub',
        stream: 'stderr',
        text: `[门禁拦截] 独立复审输出 APPROVE，但未满足放行门禁：${gate.reason}`,
      });
    }

    run.roundSnapshots.push({
      round: run.round,
      stepId: 'final-audit',
      agentId: effectiveReviewer.id,
      changedFiles: evidence.changedFiles,
      fileChanges: evidence.fileChanges,
      gitDiff: evidence.gitDiff,
      testCommand: evidence.testResult?.command,
      testExitCode: evidence.testResult?.exitCode,
      testOutput: evidence.testResult?.output,
      verdict: gate.passed ? 'APPROVE' : finalVerdict,
      model: typeof auditRes.metadata?.model === 'string' ? auditRes.metadata.model : undefined,
      authSource:
        typeof auditRes.metadata?.authSource === 'string' ? auditRes.metadata.authSource : undefined,
      billingSource:
        typeof auditRes.metadata?.billingSource === 'string'
          ? auditRes.metadata.billingSource
          : undefined,
      durationMs: auditDurationMs,
      timestamp: new Date().toISOString(),
    });

    const totalFixIndex = run.finalizationHistory.length + 1;
    const record: FinalizationRoundRecord = {
      fixRound,
      maxFixRounds: liveMaxFix,
      batchIndex,
      batchSource,
      totalFixIndex,
      fixerAgentId: auditorAgent.id,
      fixerAgentName: auditorAgent.name,
      fixSummary: fixResult.content.slice(0, 600),
      reviewerAgentId: effectiveReviewer.id,
      reviewerAgentName: effectiveReviewer.name,
      reviewVerdict: finalVerdict,
      reviewSummary: auditRes.content.slice(0, 600),
      testCommand: evidence.testResult?.command,
      testExitCode: evidence.testResult?.exitCode,
      changedFiles: evidence.changedFiles,
      gatePassed: gate.passed,
      gateReason: gate.reason,
      timestamp: new Date().toISOString(),
    };
    run.finalFixBatchExecuted = fixRound;
    run.finalizationHistory.push(record);

    if (gate.passed) {
      if (params.hasDownstreamAfterAudit) {
        run.error = undefined;
        run.finalOutput = auditRes.content;
        const cont = ensureContinuationState(run);
        cont.lastAudit = {
          stepId: auditStep.id,
          round: run.round,
          verdict: 'APPROVE',
          content: auditRes.content,
          sourceRunId: run.id,
          recordedAt: new Date().toISOString(),
        };
        syncAndSaveRun(hub, run);
        return { outcome: 'approved_continue', run: structuredClone(run), auditContent: auditRes.content };
      }
      run.status = 'completed';
      run.error = undefined;
      run.finalOutput = auditRes.content;
      run.delivery = buildDeliverySummary(hub, run);
      syncAndSaveRun(hub, run);
      return { outcome: 'done', run: structuredClone(run) };
    }

    // Re-read live user control state right after final re-audit before scheduling any further finalization round
    pullLatestControlState(hub, run);
    liveMaxFix = Math.max(1, run.finalFixMaxRounds || params.maxFixRounds || 1);
    record.maxFixRounds = liveMaxFix;
    lastGateReason = gate.reason || '最终复审未通过';
    currentAuditReport = `${auditRes.content}\n\n【收尾第 ${fixRound} 轮未通过原因】${lastGateReason}`;

    if (run.skipToManualReview || run.stopAfterCurrentRound) {
      const stopReason = run.skipToManualReview
        ? `已按人工指令跳过收尾第 ${fixRound} 轮后续自动修复，进入人工验收阶段。`
        : `已按人工指令在审计官收尾第 ${fixRound} 轮复审完成后停止自动收尾，等待人工处理。`;
      run.status = 'review_failed';
      run.error = `${stopReason}（本次收尾 ${fixRound}/${liveMaxFix} 轮，累计修复 ${run.finalizationHistory.length} 轮；最新门禁结果：${lastGateReason}）`;
      run.finalOutput = currentAuditReport;
      run.delivery = buildDeliverySummary(hub, run);
      syncAndSaveRun(hub, run);
      hub.emit('run:attention', {
        runId: run.id,
        title: run.title || run.pipelineName,
        status: 'review_failed',
        error: run.error,
      });
      return { outcome: 'done', run: structuredClone(run) };
    }

    syncAndSaveRun(hub, run);
    if (fixRound >= liveMaxFix) {
      break;
    }
    fixRound += 1;
  }

  // Exhausted all finalization rounds: preserve all artifacts, history, tests, remaining issues, and release resources
  const executedBatchRounds = run.finalFixBatchExecuted || fixRound;
  const batchMaxRounds = run.finalFixMaxRounds || initialMaxFixRounds;
  const totalExecutedFinalRounds = run.finalizationHistory.length;
  run.status = 'review_failed';
  run.error =
    batchIndex > 1
      ? `本次审计官接管修复 ${executedBatchRounds}/${batchMaxRounds} 轮（累计修复 ${totalExecutedFinalRounds} 轮）后仍未通过验收（${lastGateReason}），已保留全部文件、修改记录与测试结果，等待人工处理。`
      : `经过常规 ${run.round}/${run.maxRounds} 轮开发及 ${executedBatchRounds}/${batchMaxRounds} 轮审计官自动收尾修复后仍未通过验收（${lastGateReason}），已保留全部文件、修改记录与测试结果，等待人工处理。`;
  run.finalOutput = currentAuditReport;
  run.delivery = buildDeliverySummary(hub, run);
  syncAndSaveRun(hub, run);
  hub.emit('run:attention', {
    runId: run.id,
    title: run.title || run.pipelineName,
    status: 'review_failed',
    error: run.error,
  });
  return { outcome: 'done', run: structuredClone(run) };
}

export function takeoverRun(
  hub: Hub,
  runId: string,
  options: { action: 'approve' | 'extra_round' | 'auditor_fix'; note?: string; auditorAgentId?: string }
): RunRecord | undefined {
  const run = hub.store.getRun(runId);
  if (!run) return undefined;
  if (run.status !== 'review_failed' && run.status !== 'failed') {
    throw new Error(`Run "${runId}" is in status "${run.status}" and does not require takeover`);
  }

  const frozenOrStoredPipeline = run.pipelineSnapshot
    ? getSnapshotAsPipeline(run.pipelineSnapshot)
    : hub.store.getPipeline(run.pipelineId);
  const caps = getRunCapabilities(run, frozenOrStoredPipeline);
  const isCodeReview = caps.readOnly || run.collabMode === 'code_review';
  if (isCodeReview && options.action !== 'approve') {
    throw new ValidationError(
      '纯只读代码审查模式禁止直接接管修改项目文件；如需修复，请发起独立的开发修复任务。'
    );
  }

  if (options.action === 'auditor_fix') {
    if (!caps.supportsAutoFinalFix) {
      throw new ValidationError('当前工作流未启用审计官接管修改代码权限（例如圆桌讨论或只读审查模式）');
    }
    const pipeline = frozenOrStoredPipeline;
    if (!pipeline) {
      throw new ValidationError(`Pipeline "${run.pipelineId}" not found`, 404);
    }
    const auditStep = pipeline.steps.find((s) => s.stepType === 'audit');
    const lastAuditMsg = [...(run.messages || [])].reverse().find((m) => m.role === 'audit');
    const auditorAgentId = resolveTakeoverAuditorId({
      run,
      explicitAuditorAgentId: options.auditorAgentId,
      getAgent: (id) => hub.store.getAgent(id),
      getProject: (id) => hub.store.getProject(id),
      settings: hub.store.getSettings(),
    });
    const auditorAgent = resolveFrozenStepAgent(
      hub,
      run,
      {
        id: auditStep?.id || 'audit',
        name: auditStep?.name || '审计官接管',
        agentId: auditorAgentId,
        promptTemplate: '',
        stepType: 'audit',
        modelOverride: auditStep?.modelOverride,
        reasoningEffortOverride: auditStep?.reasoningEffortOverride,
        readOnly: false,
      },
      { ...caps, readOnly: false }
    );
    if (run.workspaceDir) {
      assertTakeoverWriteCapable(auditorAgent);
    }

    if (options.note?.trim()) {
      appendMessage(hub, run, {
        runId: run.id,
        stepId: 'takeover',
        round: run.round,
        fromAgentId: 'human',
        toAgentId: auditorAgent.id,
        role: 'user',
        content: `[交由审计官接管修复收尾] ${options.note.trim()}`,
      });
    }

    const abortController = new AbortController();
    const timeoutMs =
      Math.max(
        10,
        run.pipelineSnapshot?.policy.timeoutSec || hub.store.getSettings().defaultTimeoutSec
      ) * 1000;
    const lastAuditContent = lastAuditMsg?.content || run.finalOutput || '';
    const maxFixRounds = Math.max(
      1,
      run.finalFixMaxRounds || hub.store.getSettings().defaultMaxFinalFixRounds || 2
    );

    const nextBatchIndex = (run.finalFixBatchCount || (run.finalizationHistory?.length ? 1 : 0)) + 1;
    run.currentStepId = 'auditor-fix';
    run.status = 'running';
    run.error = undefined;
    run.errorInfo = undefined;
    run.lastFailure = undefined;
    run.stopAfterCurrentRound = false;
    run.skipToManualReview = false;
    run.triggerAuditorFixRequested = false;
    run.finalFixByAuditor = true;
    run.finalFixMaxRounds = maxFixRounds;
    run.finalFixBatchCount = nextBatchIndex;
    run.finalFixBatchSource = 'manual_takeover';
    run.finalFixBatchExecuted = 0;
    run.finalFixRound = 0;
    run.controlRevision = (run.controlRevision ?? 0) + 1;
    syncAndSaveRun(hub, run, { writeControl: true, allowStatusTransition: true });

    const lastAuditIdx = (() => {
      for (let i = pipeline.steps.length - 1; i >= 0; i--) {
        if (pipeline.steps[i].stepType === 'audit') return i;
      }
      return -1;
    })();
    const hasDownstreamAfterAudit = lastAuditIdx >= 0 && lastAuditIdx + 1 < pipeline.steps.length;

    const completion = (async () => {
      await hub.acquireWorkspaceSlot(run.id, run.workspaceDir, abortController.signal);
      const baselineSnapshot = await captureWorkspaceSnapshot(run.workspaceDir);
      const finOutcome = await runFinalizationLoop({
        hub,
        run,
        pipeline,
        auditorAgent,
        initialAuditReport: lastAuditContent,
        userNote: options.note,
        baselineSnapshot,
        maxFixRounds,
        abortController,
        timeoutMs,
        timeoutOverrideMs: undefined,
        batchSource: 'manual_takeover',
        batchIndex: nextBatchIndex,
        hasDownstreamAfterAudit,
      });
      if (finOutcome.outcome === 'approved_continue' && hasDownstreamAfterAudit) {
        const auditStep = pipeline.steps[lastAuditIdx];
        const cont = ensureContinuationState(run);
        recordStepContinuationOutput(run, {
          stepId: auditStep.id,
          round: run.round,
          role: 'audit',
          content: finOutcome.auditContent,
          verdict: 'APPROVE',
          sourceRunId: run.id,
          recordedAt: new Date().toISOString(),
        });
        cont.entryTransition = 'linear';
        cont.actualPrevStepId = auditStep.id;
        cont.stepRetryCount = 0;
        cont.stepPhase = 'preparing';
        cont.currentStepId = pipeline.steps[lastAuditIdx + 1].id;
        return await executePipeline(
          hub,
          run,
          pipeline,
          {
            pipelineId: pipeline.id,
            input: run.input,
            initiatorAgentId: run.initiatorAgentId,
            projectId: run.projectId,
            workspaceDir: run.workspaceDir,
            testCommand: run.testCommand,
            includeGitDiff: true,
            timeoutSec: run.pipelineSnapshot?.policy.timeoutSec,
          },
          abortController,
          hub.store.getSettings().defaultTimeoutSec,
          lastAuditIdx + 1
        );
      }
      return finOutcome.run;
    })()
      .catch((err) => {
        if (hub.isShuttingDown()) {
          return structuredClone(run);
        }
        const message = err instanceof Error ? err.message : String(err);
        const latest = hub.store.getRun(run.id);
        if (latest?.status === 'aborted' || abortController.signal.aborted) {
          run.status = 'aborted';
        } else {
          run.status = 'failed';
          run.error = message;
          recordLastFailure(run);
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
    if (run.status !== 'review_failed') {
      throw new ValidationError(
        `人工强制放行（force_approve）仅允许用于 review_failed 状态的任务（当前：${run.status}）`,
        400,
        'force_approve_invalid_state'
      );
    }
    const note = options.note?.trim() || '人工确认强制放行（未通过自动审计）';
    run.forceApproved = true;
    run.forceApproveNote = note;
    run.forceApprovedBy = 'local-user';
    run.forceApprovedAt = new Date().toISOString();
    run.waitingSource = undefined;
    appendMessage(hub, run, {
      runId: run.id,
      stepId: 'takeover',
      round: run.round,
      fromAgentId: 'human',
      toAgentId: 'hub',
      role: 'user',
      content: `[人工强制放行] ${note}`,
      metadata: {
        kind: 'force_approve',
        decidedBy: 'local-user',
        decidedAt: run.forceApprovedAt,
      },
    });
    run.status = 'completed';
    run.error = undefined;
    run.delivery = buildDeliverySummary(hub, run);
    run.stateRevision = (run.stateRevision ?? 0) + 1;
    run.updatedAt = new Date().toISOString();
    hub.store.saveRun(run);
    hub.emit('run:updated', structuredClone(run));
    return structuredClone(run);
  }

  // Grant one extra rework round (from frozen snapshot when present)
  const pipeline = frozenOrStoredPipeline;
  if (!pipeline || pipeline.steps.length === 0) {
    throw new ValidationError(`Pipeline "${run.pipelineId}" not found`, 404);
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

  if (run.round < run.maxRounds) {
    run.round += 1;
    run.maxRounds = Math.min(10, run.maxRounds);
  } else {
    if (run.maxRounds >= 10) {
      throw new ValidationError('已达到最大开发轮次上限 10 轮，不能继续追加；请基于当前成果发起新任务。');
    }
    run.round += 1;
    run.maxRounds = Math.min(10, run.round);
  }
  run.stopAfterCurrentRound = false;
  run.skipToManualReview = false;
  run.triggerAuditorFixRequested = false;
  run.controlRevision = (run.controlRevision ?? 0) + 1;
  run.currentStepId = pipeline.steps[0].id;
  const takeoverCont = ensureContinuationState(run);
  takeoverCont.currentRound = run.round;
  takeoverCont.currentStepId = pipeline.steps[0].id;
  takeoverCont.entryTransition = 'loop_back';
  takeoverCont.actualPrevStepId =
    takeoverCont.lastAudit?.stepId ?? takeoverCont.prevOutput?.stepId;
  takeoverCont.stepRetryCount = 0;
  takeoverCont.stepPhase = 'preparing';
  run.status = 'running';
  run.error = undefined;
  run.errorInfo = undefined;
  run.updatedAt = new Date().toISOString();
  hub.store.saveRun(run);
  hub.emit('run:updated', hub.store.getRun(run.id) || structuredClone(run));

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
      timeoutSec: run.pipelineSnapshot?.policy.timeoutSec,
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
    throw new ValidationError(`未找到可恢复的任务 "${runId}"`, 404);
  }

  const prevTimeout = orig.errorInfo?.timeoutSec || orig.pipelineSnapshot?.policy.timeoutSec || 300;
  const explicitTimeoutSec =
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
      `### 重试恢复说明（源自超时任务 ${orig.id}）\n已将单步超时延长至 ${explicitTimeoutSec} 秒。如工作目录中已有部分代码，请在现有基础上继续完成。`
    );
  }

  // Branch A: Restore strictly from frozen pipelineSnapshot (immune to template edits, deletions, and default model drift)
  if (orig.pipelineSnapshot) {
    const snap = structuredClone(orig.pipelineSnapshot);
    const caps = snap.capabilities;
    const resolvedSteps: PipelineStep[] = snap.steps.map((s) => ({ ...s }));
    if (resolvedSteps.length === 0) {
      throw new ValidationError(`任务「${orig.id}」的冻结工作流快照不包含任何执行步骤`, 400);
    }

    const isContinueStage = options.mode === 'continue_stage' && orig.status !== 'review_failed';
    let initialStepIndex = 0;
    if (isContinueStage && orig.currentStepId) {
      const idx = resolvedSteps.findIndex((s) => s.id === orig.currentStepId);
      if (idx < 0) {
        throw new ValidationError(
          `无法继续任务「${orig.id}」：失败节点「${orig.currentStepId}」不存在于冻结快照步骤中，请改用「保留改动从头重试」。`,
          400
        );
      }
      initialStepIndex = idx;
    }

    const nextRoles: Record<string, string> = { ...(orig.roleAssignments || {}) };
    if (options.overrideAgentId?.trim()) {
      const newAgentId = options.overrideAgentId.trim();
      const targetStep = resolvedSteps[initialStepIndex];
      if (targetStep.stepType === 'human_gate') {
        throw new ValidationError(`人工审批节点「${targetStep.name}」不支持绑定或更换 AI 成员`, 400);
      }
      const replacement = hub.store.getAgent(newAgentId);
      if (!replacement) {
        throw new ValidationError(`未找到更换的目标成员「${newAgentId}」`, 400);
      }
      if (caps.readOnly || targetStep.readOnly === true || targetStep.strictReadOnly === true) {
        const ro = evaluateAgentReadOnlyCapability(replacement);
        if (!ro.canEnforceReadOnly) {
          throw new ValidationError(
            `更换的成员「${replacement.name}」当前通道（${ro.label}）不支持强制只读保护`,
            400
          );
        }
      }
      nextRoles[targetStep.id] = replacement.id;
      const oldAgentId = targetStep.agentId;
      targetStep.agentId = replacement.id;
      if (replacement.id !== oldAgentId) {
        delete targetStep.modelOverride;
        delete targetStep.reasoningEffortOverride;
        delete targetStep.systemPromptOverride;
      }
      const roCap = evaluateAgentReadOnlyCapability(replacement);
      const wrCap = evaluateAgentWriteCapability(replacement);
      const prevBinding = snap.agentBindings.find((b) => b.stepId === targetStep.id);
      const repModel =
        replacement.config.model?.trim() || replacement.config.cliModel?.trim() || undefined;
      const knownSecrets = hub.store
        .listAgents()
        .map((a) => a.config.apiKey)
        .filter((k): k is string => Boolean(k && k.trim()));
      const repEffort =
        replacement.config.reasoningEffort?.trim() ||
        replacement.config.codexReasoningEffort?.trim() ||
        replacement.config.dshReasoningEffort?.trim() ||
        undefined;
      const newBinding: SnapshotAgentBinding = {
        stepId: targetStep.id,
        stepName: targetStep.name,
        agentId: replacement.id,
        agentName: replacement.name,
        role: replacement.role,
        adapter: replacement.adapter,
        cliPreset: replacement.config.cliPreset,
        providerId:
          replacement.config.apiProviderId ||
          replacement.config.dshProvider ||
          replacement.config.apiFormat,
        effectiveModel: repModel,
        effectiveReasoningEffort: repEffort,
        effectiveSystemPrompt: replacement.systemPrompt?.trim()
          ? redactSecrets(replacement.systemPrompt.trim(), knownSecrets)
          : undefined,
        readOnlyCapability: roCap.capability,
        credentialRef: sanitizeCredentialRef(replacement),
        bindingMode: prevBinding?.bindingMode,
        roleSlot: prevBinding?.roleSlot,
        bindingSource: 'task_step_override',
        modelSourceLayer: repModel ? 'agent_config' : 'unspecified',
        hasExplicitModel: Boolean(repModel),
        hasExplicitReasoningEffort: Boolean(repEffort),
        hasExplicitSystemPrompt: true,
        readOnlyEnforced: Boolean(caps.readOnly || targetStep.readOnly === true || targetStep.strictReadOnly === true),
        canWriteWorkspace: wrCap.canWriteWorkspace,
      };
      const bIdx = snap.agentBindings.findIndex((b) => b.stepId === targetStep.id);
      if (bIdx >= 0) {
        snap.agentBindings[bIdx] = newBinding;
      } else {
        snap.agentBindings.push(newBinding);
      }
    }

    // Validate all step bindings against live store before launching
    const tempRunForCheck: RunRecord = {
      ...structuredClone(orig),
      pipelineSnapshot: snap,
    };
    for (const s of resolvedSteps) {
      if (s.stepType === 'human_gate') continue;
      resolveFrozenStepAgent(hub, tempRunForCheck, s, caps);
    }

    const settings = hub.store.getSettings();
    const workspaceDir = options.workspaceDir?.trim() || orig.workspaceDir;
    const effectiveTimeoutSec = explicitTimeoutSec ?? snap.policy.timeoutSec ?? settings.defaultTimeoutSec;
    snap.capturedAt = new Date().toISOString();
    snap.steps = resolvedSteps;
    snap.policy = {
      ...snap.policy,
      timeoutSec: effectiveTimeoutSec,
    };

    const frozenPipeline = getSnapshotAsPipeline(snap);
    if (explicitTimeoutSec === undefined) {
      frozenPipeline.defaultTimeoutSec = undefined;
    }

    // Preserve and validate upstream outputs, runtime round & actual predecessor across arbitrary consecutive retries
    const {
      resumeRound,
      continuationState: inheritedContinuationState,
      initialStepOutputs,
      initialPrevOutput,
      initialLastAudit,
    } = resolveUpstreamContinuationForRetry(
      hub,
      orig,
      resolvedSteps,
      initialStepIndex,
      isContinueStage
    );

    const now = new Date().toISOString();
    const newRunId = `run_${crypto.randomBytes(6).toString('hex')}`;
    const newRunOrigin: RunRecord['runOrigin'] = isContinueStage ? 'continue_stage' : options.mode;
    const newExecutionScopeId = isContinueStage ? (orig.executionScopeId || orig.id) : newRunId;
    const newInput = options.editedInput?.trim() || orig.input;
    const hasHumanGateStep = resolvedSteps.some((s) => s.stepType === 'human_gate');
    const createdRetryBaseline =
      !isContinueStage && hasHumanGateStep && workspaceDir
        ? saveGateBaseline(hub.store.dataDir, newRunId, workspaceDir)
        : undefined;
    if (createdRetryBaseline && !createdRetryBaseline.ok) {
      throw new ValidationError(createdRetryBaseline.reason, 400, createdRetryBaseline.code);
    }
    const newRun: RunRecord = {
      id: newRunId,
      projectId: orig.projectId,
      title: options.editedInput?.trim()
        ? generateConciseTitle(options.editedInput.trim(), snap.pipelineName)
        : orig.title,
      collabMode: orig.collabMode,
      reviewScope: orig.reviewScope,
      reviewTargetFiles: orig.reviewTargetFiles,
      roleAssignments: Object.keys(nextRoles).length > 0 ? nextRoles : undefined,
      sourceRunId: orig.id,
      executionScopeId: newExecutionScopeId,
      runOrigin: newRunOrigin,
      baselineSnapshotId: isContinueStage
        ? orig.baselineSnapshotId
        : createdRetryBaseline?.ok
          ? createdRetryBaseline.manifest.baselineId
          : undefined,
      baselineDigest: isContinueStage
        ? orig.baselineDigest
        : createdRetryBaseline?.ok
          ? createdRetryBaseline.manifest.fileDigest
          : undefined,
      humanGateHistory: isContinueStage && orig.humanGateHistory ? structuredClone(orig.humanGateHistory) : undefined,
      handoffs: isContinueStage && orig.handoffs ? structuredClone(orig.handoffs) : [],
      relayBoardPath: getRunRelayBoardPath(hub.store.dataDir, newRunId),
      stateRevision: 0,
      checkpoints: [],
      finalFixByAuditor: orig.finalFixByAuditor ?? snap.policy.finalFixByAuditor,
      finalFixRound: 0,
      finalFixMaxRounds: orig.finalFixMaxRounds ?? snap.policy.finalFixMaxRounds,
      finalReviewerAgentId: orig.finalReviewerAgentId ?? snap.policy.finalReviewerAgentId,
      finalizationHistory: [],
      controlRevision: 0,
      pipelineId: snap.pipelineId,
      pipelineName: snap.pipelineName,
      pipelineVersion: snap.pipelineVersion,
      pipelineSnapshot: snap,
      nodeExecutions: [],
      continuationState: inheritedContinuationState ?? {
        schemaVersion: 1,
        currentRound: resumeRound,
        currentStepId: resolvedSteps[initialStepIndex].id,
        entryTransition: initialStepIndex > 0 ? 'linear' : 'start',
        actualPrevStepId: initialStepIndex > 0 ? resolvedSteps[initialStepIndex - 1]?.id : undefined,
        stepRetryCount: 0,
        stepPhase: 'preparing',
        stepOutputs: {},
        byRound: {},
      },
      isLegacyCompat: false,
      initiatorAgentId: orig.initiatorAgentId || 'human',
      input: newInput,
      contextText: '',
      workspaceDir: workspaceDir || undefined,
      testCommand: orig.testCommand ?? snap.policy.testCommand,
      status: 'running',
      currentStepId: resolvedSteps[initialStepIndex].id,
      round: resumeRound,
      maxRounds: orig.maxRounds ?? snap.policy.maxRounds,
      messages: [],
      logs: [],
      roundSnapshots: [],
      sessions: {},
      finalOutput: '',
      createdAt: now,
      updatedAt: now,
    };

    const abortController = new AbortController();
    hub.store.saveRun(newRun);
    hub.emit('run:updated', structuredClone(newRun));

    const completion = executePipeline(
      hub,
      newRun,
      frozenPipeline,
      {
        pipelineId: snap.pipelineId,
        expectedPipelineVersion: snap.pipelineVersion,
        input: newInput,
        initiatorAgentId: newRun.initiatorAgentId,
        projectId: newRun.projectId,
        workspaceDir: newRun.workspaceDir,
        testCommand: newRun.testCommand,
        includeGitDiff: true,
        maxRoundsOverride: newRun.maxRounds,
        timeoutSec: explicitTimeoutSec,
        collabMode: newRun.collabMode,
        reviewScope: newRun.reviewScope,
        reviewTargetFiles: newRun.reviewTargetFiles,
        roleAssignments: newRun.roleAssignments,
        sourceRunId: orig.id,
        initialStepIndex,
        initialStepOutputs,
        initialPrevOutput,
        initialLastAudit,
        extraContextNote: extraNotes.join('\n\n'),
      },
      abortController,
      settings.defaultTimeoutSec,
      initialStepIndex
    );
    hub.registerRunControl(newRun.id, {
      abortController,
      paused: false,
      resumeWaiters: [],
      completionPromise: completion,
    });

    return { run: structuredClone(newRun), completion };
  }

  // Branch B: Legacy run without snapshot — explicit compatibility recovery against current stored pipeline
  const pipeline = hub.store.getPipeline(orig.pipelineId);
  if (!pipeline || pipeline.steps.length === 0) {
    throw new ValidationError(
      `历史兼容任务「${orig.id}」未保存冻结快照，且原工作流「${orig.pipelineId}」已不存在，无法继续恢复；请从工作台重新发起新任务。`,
      404
    );
  }

  const nextRoles: Record<string, string> = { ...(orig.roleAssignments || {}) };
  if (options.overrideAgentId?.trim()) {
    const failedStepId = orig.currentStepId || pipeline.steps[0].id;
    nextRoles[failedStepId] = options.overrideAgentId.trim();
  }

  const isContinueStage = options.mode === 'continue_stage' && orig.status !== 'review_failed';
  let initialStepIndex = 0;
  if (isContinueStage && orig.currentStepId) {
    const idx = pipeline.steps.findIndex((s) => s.id === orig.currentStepId);
    if (idx < 0) {
      throw new ValidationError(
        `无法继续任务「${orig.id}」：失败节点「${orig.currentStepId}」不存在于当前工作流步骤中，请改用「保留改动从头重试」。`,
        400
      );
    }
    initialStepIndex = idx;
  }

  const {
    resumeRound,
    continuationState: inheritedContinuationState,
    initialStepOutputs,
    initialPrevOutput,
    initialLastAudit,
  } = resolveUpstreamContinuationForRetry(hub, orig, pipeline.steps, initialStepIndex, isContinueStage);

  extraNotes.push(
    '### 历史兼容恢复说明\n原任务创建于快照冻结机制之前（无冻结快照），本次已按当前工作流最新配置兼容恢复执行。'
  );

  return startPipelineRun(hub, {
    pipelineId: orig.pipelineId,
    input: options.editedInput?.trim() || orig.input,
    initiatorAgentId: orig.initiatorAgentId || 'human',
    workspaceDir: options.workspaceDir?.trim() || orig.workspaceDir,
    testCommand: orig.testCommand,
    includeGitDiff: true,
    maxRoundsOverride: orig.maxRounds,
    timeoutSec: explicitTimeoutSec,
    collabMode: orig.collabMode,
    reviewScope: orig.reviewScope,
    reviewTargetFiles: orig.reviewTargetFiles,
    roleAssignments: Object.keys(nextRoles).length > 0 ? nextRoles : undefined,
    customTitle: options.editedInput?.trim()
      ? generateConciseTitle(options.editedInput.trim(), orig.pipelineName)
      : orig.title,
    sourceRunId: orig.id,
    executionScopeId: isContinueStage ? (orig.executionScopeId || orig.id) : undefined,
    runOrigin: isContinueStage ? 'continue_stage' : options.mode,
    initialStepIndex,
    initialRound: resumeRound,
    initialStepOutputs,
    initialPrevOutput,
    initialLastAudit,
    initialContinuationState: inheritedContinuationState,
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

function buildRecentChatContext(hub: Hub, run: RunRecord, maxMessages = 10): string {
  const visible = (run.messages || [])
    .filter((m) => !(m.role === 'system' && m.metadata?.kind === 'dispatch'))
    .slice(-maxMessages);
  if (visible.length === 0) return '';
  return visible
    .map((m) => {
      const from =
        m.fromAgentId === 'human'
          ? '用户'
          : hub.store.getAgent(m.fromAgentId)?.name || m.fromAgentId;
      return `[${from}]: ${m.content.slice(0, 800)}`;
    })
    .join('\n\n');
}

function resolveMentionTargets(
  hub: Hub,
  content: string,
  explicitMentions?: string[]
): { targets: AgentConfig[]; mentionAll: boolean } {
  const agents = hub.store.listAgents();
  const picked = new Map<string, AgentConfig>();
  let mentionAll = false;

  if (/(^|\s)@(all|所有成员|全体成员|所有人)(\s|$|[，。,:：])/i.test(content)) {
    mentionAll = true;
  }
  if (Array.isArray(explicitMentions)) {
    for (const raw of explicitMentions) {
      const m = raw.trim();
      if (!m) continue;
      if (m === 'all' || m === '所有成员') {
        mentionAll = true;
        continue;
      }
      const found = agents.find(
        (a) => a.id.toLowerCase() === m.toLowerCase() || a.name.toLowerCase() === m.toLowerCase()
      );
      if (found) picked.set(found.id, found);
    }
  }
  if (mentionAll) {
    for (const a of agents) picked.set(a.id, a);
    return { targets: Array.from(picked.values()), mentionAll: true };
  }

  for (const a of agents) {
    const escapedId = a.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedName = a.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const firstWord = a.name.split(/\s+/)[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(^|\\s)@(${escapedId}|${escapedName}|${firstWord})(?=$|\\s|[，。,:：])`, 'i');
    if (re.test(content)) {
      picked.set(a.id, a);
    }
  }
  return { targets: Array.from(picked.values()), mentionAll: false };
}

export async function postRunChatMessage(
  hub: Hub,
  runId: string,
  params: {
    content: string;
    mode?: 'group' | 'private' | 'guidance';
    mentions?: string[];
    targetAgentId?: string;
    quoteMessageId?: string;
    waitForReply?: boolean;
  }
): Promise<{
  run: RunRecord;
  dispatchedTo: string[];
}> {
  const run = hub.store.getRun(runId);
  if (!run) {
    throw new ValidationError(`未找到任务 "${runId}"`);
  }
  const trimmed = params.content.trim();
  if (!trimmed) {
    throw new ValidationError('消息内容不能为空');
  }

  let quoteMeta: Record<string, unknown> = {};
  let quoteBlock = '';
  if (params.quoteMessageId) {
    const quoted = run.messages.find((m) => m.id === params.quoteMessageId);
    if (quoted) {
      const quoteAuthor =
        quoted.fromAgentId === 'human'
          ? '用户'
          : hub.store.getAgent(quoted.fromAgentId)?.name || quoted.fromAgentId;
      const quotePreview = quoted.content.replace(/\s+/g, ' ').trim().slice(0, 140);
      quoteMeta = {
        quoteMessageId: quoted.id,
        quoteAuthor,
        quotePreview,
      };
      quoteBlock = `> 引用 ${quoteAuthor} 的消息：\n> ${quoted.content.slice(0, 1000)}\n\n`;
    }
  }

  const mode = params.mode || 'group';
  let targets: AgentConfig[] = [];
  let mentionAll = false;

  if (mode === 'private') {
    const targetId = params.targetAgentId?.trim() || params.mentions?.[0]?.trim();
    if (!targetId) {
      throw new ValidationError('私聊模式必须指定目标 AI 成员');
    }
    const target = hub.store.getAgent(targetId);
    if (!target) {
      throw new ValidationError(`未找到指定成员 "${targetId}"`);
    }
    targets = [target];
  } else if (mode === 'group') {
    const resolved = resolveMentionTargets(hub, trimmed, params.mentions);
    targets = resolved.targets;
    mentionAll = resolved.mentionAll;
  }

  // Always inject into run context when it is group/guidance so ongoing pipelines also see it
  if (mode !== 'private') {
    run.contextText = run.contextText
      ? `${run.contextText}\n\n### 群聊人工补充\n${trimmed}`
      : `### 群聊人工补充\n${trimmed}`;
  }

  const chatKind =
    mode === 'private'
      ? 'private'
      : targets.length > 0
        ? 'mention'
        : 'guidance';

  appendMessage(hub, run, {
    runId: run.id,
    stepId: run.currentStepId || 'chat',
    round: run.round,
    fromAgentId: 'human',
    toAgentId:
      mode === 'private' && targets[0]
        ? targets[0].id
        : mentionAll
          ? 'all'
          : targets.length === 1
            ? targets[0].id
            : 'hub',
    role: 'user',
    content: trimmed,
    metadata: {
      chatKind,
      mentions: mentionAll ? ['all'] : targets.map((t) => t.id),
      privateToAgentId: mode === 'private' ? targets[0]?.id : undefined,
      ...quoteMeta,
    },
  });

  if (targets.length === 0) {
    return { run: hub.store.getRun(runId) || run, dispatchedTo: [] };
  }

  const recentTranscript = buildRecentChatContext(hub, run, 8);
  const timeoutMs = Math.max(30, hub.store.getSettings().defaultTimeoutSec || 300) * 1000;

  const dispatchAll = async () => {
    for (const target of targets) {
      const ac = new AbortController();
      const prompt = [
        mode === 'private'
          ? `【来自用户的 1v1 私聊消息（任务：${run.title || run.pipelineName}）】`
          : `【多 AI 群聊中 @${target.name} 的消息（任务：${run.title || run.pipelineName}）】`,
        '',
        '## 原始任务目标',
        run.input,
        '',
        ...(recentTranscript ? ['## 近期群聊上下文', recentTranscript, ''] : []),
        ...(quoteBlock ? [quoteBlock] : []),
        '## 用户最新消息',
        trimmed,
        '',
        '请直接、清晰、有针对性地用中文回复用户（当前为群聊/私聊即时互动）。',
      ].join('\n');

      hub.markAgentRunning(target.id, run.id, `${run.title || run.pipelineName}（${mode === 'private' ? '私聊' : '群聊回应'}）`);
      const t0 = Date.now();
      try {
        const res = await dispatchToAgent(hub, target, prompt, {
          runId: run.id,
          stepId: mode === 'private' ? 'private-chat' : 'group-mention',
          fromAgentId: 'human',
          timeoutMs,
          signal: ac.signal,
          workspaceDir: run.workspaceDir,
          stepType: target.config.codexSandbox === 'read-only' ? 'audit' : 'work',
          forceReadOnly: target.config.codexSandbox === 'read-only',
          sessionId: run.sessions[target.id],
          onLog: (stream, text) => {
            hub.appendRunLog(run.id, {
              stepId: mode === 'private' ? 'private-chat' : 'group-mention',
              round: run.round,
              agentId: target.id,
              stream,
              text,
            });
          },
        });
        hub.markAgentVerified(target.id, '群聊响应成功');
        const latest = hub.store.getRun(run.id) || run;
        if (typeof res.metadata?.sessionId === 'string' && res.metadata.sessionId) {
          latest.sessions[target.id] = res.metadata.sessionId;
        }
        appendMessage(hub, latest, {
          runId: latest.id,
          stepId: mode === 'private' ? 'private-chat' : 'group-mention',
          round: latest.round,
          fromAgentId: target.id,
          toAgentId: 'human',
          role: 'assistant',
          content: res.content,
          durationMs: Date.now() - t0,
          metadata: {
            ...(res.metadata || {}),
            chatKind: mode === 'private' ? 'private' : 'mention',
            privateToAgentId: mode === 'private' ? target.id : undefined,
            ...quoteMeta,
          },
        });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        hub.markAgentError(target.id, errMsg);
        const latest = hub.store.getRun(run.id) || run;
        appendMessage(hub, latest, {
          runId: latest.id,
          stepId: mode === 'private' ? 'private-chat' : 'group-mention',
          round: latest.round,
          fromAgentId: 'hub',
          toAgentId: 'human',
          role: 'system',
          content: `向 ${target.name} 发送${mode === 'private' ? '私聊' : ' @消息'}失败：${errMsg}`,
          metadata: { chatKind: 'error', failedAgentId: target.id },
        });
      } finally {
        hub.markAgentIdle(target.id, run.id);
      }
    }
  };

  if (params.waitForReply) {
    await dispatchAll();
  } else {
    void dispatchAll();
  }

  return {
    run: hub.store.getRun(runId) || run,
    dispatchedTo: targets.map((t) => t.id),
  };
}

export async function forwardRunMessage(
  hub: Hub,
  runId: string,
  params: {
    messageId: string;
    toAgentId: string;
    note?: string;
    waitForReply?: boolean;
  }
): Promise<{ run: RunRecord; toAgentId: string }> {
  const run = hub.store.getRun(runId);
  if (!run) throw new ValidationError(`未找到任务 "${runId}"`);
  const sourceMsg = run.messages.find((m) => m.id === params.messageId);
  if (!sourceMsg) throw new ValidationError(`未找到消息 "${params.messageId}"`);
  const target = hub.store.getAgent(params.toAgentId);
  if (!target) throw new ValidationError(`未找到目标成员 "${params.toAgentId}"`);

  const fromName =
    sourceMsg.fromAgentId === 'human'
      ? '用户'
      : hub.store.getAgent(sourceMsg.fromAgentId)?.name || sourceMsg.fromAgentId;
  const note = params.note?.trim() || '请审阅并回应上述转交内容。';

  appendMessage(hub, run, {
    runId: run.id,
    stepId: 'forward',
    round: run.round,
    fromAgentId: 'human',
    toAgentId: target.id,
    role: 'user',
    content: `已将 ${fromName} 的消息转交给 @${target.name}：${note}`,
    metadata: {
      chatKind: 'forward',
      forwardedFromMessageId: sourceMsg.id,
      forwardedFromAgentId: sourceMsg.fromAgentId,
      quoteMessageId: sourceMsg.id,
      quoteAuthor: fromName,
      quotePreview: sourceMsg.content.replace(/\s+/g, ' ').trim().slice(0, 140),
    },
  });

  const timeoutMs = Math.max(30, hub.store.getSettings().defaultTimeoutSec || 300) * 1000;
  const prompt = [
    `【消息转交（任务：${run.title || run.pipelineName}）】`,
    `用户将来自 ${fromName} 的一条消息转交给你处理。`,
    '',
    '## 原始任务需求',
    run.input,
    '',
    `## 被转交的消息内容（原发言者：${fromName}）`,
    sourceMsg.content.slice(0, 6000),
    '',
    '## 用户转交附言',
    note,
    '',
    '请结合当前工作区与上述消息给出你的专业回复或处理结果。',
  ].join('\n');

  const execForward = async () => {
    const ac = new AbortController();
    hub.markAgentRunning(target.id, run.id, `${run.title || run.pipelineName}（处理转交消息）`);
    const t0 = Date.now();
    try {
      const res = await dispatchToAgent(hub, target, prompt, {
        runId: run.id,
        stepId: 'forward',
        fromAgentId: 'human',
        timeoutMs,
        signal: ac.signal,
        workspaceDir: run.workspaceDir,
        stepType: target.config.codexSandbox === 'read-only' ? 'audit' : 'work',
        forceReadOnly: target.config.codexSandbox === 'read-only',
        sessionId: run.sessions[target.id],
        onLog: (stream, text) => {
          hub.appendRunLog(run.id, {
            stepId: 'forward',
            round: run.round,
            agentId: target.id,
            stream,
            text,
          });
        },
      });
      hub.markAgentVerified(target.id, '转交消息处理完成');
      const latest = hub.store.getRun(run.id) || run;
      appendMessage(hub, latest, {
        runId: latest.id,
        stepId: 'forward',
        round: latest.round,
        fromAgentId: target.id,
        toAgentId: 'human',
        role: 'assistant',
        content: res.content,
        durationMs: Date.now() - t0,
        metadata: {
          ...(res.metadata || {}),
          chatKind: 'forward',
          forwardedFromMessageId: sourceMsg.id,
          forwardedFromAgentId: sourceMsg.fromAgentId,
        },
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      hub.markAgentError(target.id, errMsg);
      const latest = hub.store.getRun(run.id) || run;
      appendMessage(hub, latest, {
        runId: latest.id,
        stepId: 'forward',
        round: latest.round,
        fromAgentId: 'hub',
        toAgentId: 'human',
        role: 'system',
        content: `转交消息给 ${target.name} 失败：${errMsg}`,
        metadata: { chatKind: 'error', failedAgentId: target.id },
      });
    } finally {
      hub.markAgentIdle(target.id, run.id);
    }
  };

  if (params.waitForReply) {
    await execForward();
  } else {
    void execForward();
  }

  return { run: hub.store.getRun(runId) || run, toAgentId: target.id };
}

export async function summarizeRunCollaboration(
  hub: Hub,
  runId: string,
  params?: { summarizerAgentId?: string; waitForReply?: boolean }
): Promise<{ run: RunRecord; summarizerAgentId: string }> {
  const run = hub.store.getRun(runId);
  if (!run) throw new ValidationError(`未找到任务 "${runId}"`);

  const resolvedSummarizerId = resolveSummarizerAgentId({
    run,
    explicitSummarizerAgentId: params?.summarizerAgentId,
    getAgent: (id) => hub.store.getAgent(id),
    getProject: (id) => hub.store.getProject(id),
    settings: hub.store.getSettings(),
  });
  const summarizer = hub.store.getAgent(resolvedSummarizerId);
  if (!summarizer) throw new ValidationError('未找到可用于生成总结的 AI 成员');

  const transcript = buildRecentChatContext(hub, run, 20);
  const timeoutMs = Math.max(30, hub.store.getSettings().defaultTimeoutSec || 300) * 1000;
  const prompt = [
    `【自动总结多 AI 协作结论（任务：${run.title || run.pipelineName}）】`,
    '',
    '## 原始任务需求',
    run.input,
    '',
    '## 团队协作讨论与执行记录',
    transcript || '（暂无协作记录）',
    '',
    '请用结构化中文总结本次多 AI 协作：',
    '1. **最终结论与共识**',
    '2. **已完成的关键变更与决策**',
    '3. **尚存风险或待办事项**',
  ].join('\n');

  const targetAgent = summarizer;
  const execSummary = async () => {
    const ac = new AbortController();
    hub.markAgentRunning(targetAgent.id, run.id, `${run.title || run.pipelineName}（汇总协作结论）`);
    const t0 = Date.now();
    try {
      const res = await dispatchToAgent(hub, targetAgent, prompt, {
        runId: run.id,
        stepId: 'summary',
        fromAgentId: 'hub',
        timeoutMs,
        signal: ac.signal,
        workspaceDir: run.workspaceDir,
        stepType: 'audit',
        forceReadOnly: true,
        freshSession: true,
        onLog: (stream, text) => {
          hub.appendRunLog(run.id, {
            stepId: 'summary',
            round: run.round,
            agentId: targetAgent.id,
            stream,
            text,
          });
        },
      });
      hub.markAgentVerified(targetAgent.id, '协作总结生成完成');
      const latest = hub.store.getRun(run.id) || run;
      appendMessage(hub, latest, {
        runId: latest.id,
        stepId: 'summary',
        round: latest.round,
        fromAgentId: targetAgent.id,
        toAgentId: 'all',
        role: 'assistant',
        content: res.content,
        durationMs: Date.now() - t0,
        metadata: { ...(res.metadata || {}), chatKind: 'summary' },
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const latest = hub.store.getRun(run.id) || run;
      appendMessage(hub, latest, {
        runId: latest.id,
        stepId: 'summary',
        round: latest.round,
        fromAgentId: 'hub',
        toAgentId: 'human',
        role: 'system',
        content: `自动汇总协作结论失败：${errMsg}`,
        metadata: { chatKind: 'error', failedAgentId: targetAgent.id },
      });
    } finally {
      hub.markAgentIdle(targetAgent.id, run.id);
    }
  };

  if (params?.waitForReply) {
    await execSummary();
  } else {
    void execSummary();
  }

  return { run: hub.store.getRun(runId) || run, summarizerAgentId: targetAgent.id };
}

export function controlRunRounds(
  hub: Hub,
  runId: string,
  params: {
    action: 'add_round' | 'set_rounds' | 'stop_after_round' | 'skip_to_manual' | 'trigger_auditor_fix';
    maxRounds?: number;
    finalFixByAuditor?: boolean;
    finalFixMaxRounds?: number;
    note?: string;
  }
): { run: RunRecord; alreadyApplied?: boolean } | undefined {
  const run = hub.store.getRun(runId);
  if (!run) return undefined;

  const snapshotOrStoredPipeline = run.pipelineSnapshot
    ? getSnapshotAsPipeline(run.pipelineSnapshot)
    : hub.store.getPipeline(run.pipelineId);
  const caps = getRunCapabilities(run, snapshotOrStoredPipeline);
  if (!caps.supportsRoundControl) {
    throw new ValidationError('当前协作模式不支持开发返工或收尾轮次控制');
  }

  const isTerminal = run.status === 'completed' || run.status === 'aborted' || run.status === 'failed';
  if (isTerminal) {
    throw new ValidationError('当前任务已结束，不支持调整运行中轮次控制');
  }

  const isActive = run.status === 'running' || run.status === 'paused' || run.status === 'waiting_input';
  const isFinalPhase = run.currentStepId === 'auditor-fix' || run.currentStepId === 'final-audit';
  const activeFixRound = isFinalPhase
    ? Math.max(run.finalFixRound || 1, run.finalizationHistory?.length || 0)
    : run.finalizationHistory?.length || 0;

  if (params.action === 'trigger_auditor_fix') {
    if (!caps.supportsAutoFinalFix) {
      throw new ValidationError('当前工作流不支持审计官接管写入修改代码收尾');
    }
    if (run.status === 'review_failed') {
      const updated = takeoverRun(hub, runId, {
        action: 'auditor_fix',
        note: params.note || '用户手动触发审计官接管收尾修复。',
      });
      if (!updated) return undefined;
      updated.controlRevision = (updated.controlRevision ?? 0) + 1;
      const ctrlMsg = '用户手动触发审计官接管收尾修复。';
      pushLoopAlert(hub, updated, { type: 'control_action', round: updated.round, message: ctrlMsg });
      appendMessage(
        hub,
        updated,
        {
          runId: updated.id,
          stepId: 'control',
          round: updated.round,
          fromAgentId: 'human',
          toAgentId: 'hub',
          role: 'system',
          content: `[轮次控制] ${ctrlMsg}`,
          metadata: { kind: 'round_control', action: params.action },
        },
        { writeControl: true }
      );
      return { run: hub.store.getRun(runId) || updated };
    }
    if (isFinalPhase) {
      throw new ValidationError('当前已处于审计官收尾阶段，无需重复触发接管');
    }
    if (!isActive) {
      throw new ValidationError('当前任务状态不支持触发审计官接管收尾');
    }
    if (run.triggerAuditorFixRequested) {
      return { run: structuredClone(run), alreadyApplied: true };
    }
    run.triggerAuditorFixRequested = true;
    run.stopAfterCurrentRound = false;
    run.skipToManualReview = false;
    run.controlRevision = (run.controlRevision ?? 0) + 1;
    const desc = '用户已设定本轮审计未通过后转由审计官接管收尾修复。';
    pushLoopAlert(hub, run, { type: 'control_action', round: run.round, message: desc });
    appendMessage(
      hub,
      run,
      {
        runId: run.id,
        stepId: 'control',
        round: run.round,
        fromAgentId: 'human',
        toAgentId: 'hub',
        role: 'system',
        content: `[轮次控制] ${desc}`,
        metadata: { kind: 'round_control', action: params.action },
      },
      { writeControl: true }
    );
    return { run: hub.store.getRun(runId) || structuredClone(run) };
  }

  let desc = '';
  if (params.action === 'add_round') {
    if (isFinalPhase) {
      throw new ValidationError('当前已进入审计官收尾阶段，不支持追加常规开发轮次；请使用“调整轮次”修改收尾上限');
    }
    if (run.maxRounds >= 10) {
      throw new ValidationError('最大开发轮次已达上限 10 轮，无法继续追加');
    }
    run.maxRounds = Math.min(10, run.maxRounds + 1);
    run.stopAfterCurrentRound = false;
    run.skipToManualReview = false;
    desc = `用户追加 1 轮开发机会，当前总开发轮次上限调整为 ${run.maxRounds} 轮。`;
  } else if (params.action === 'set_rounds') {
    const prevMax = run.maxRounds;
    const prevAuto = Boolean(run.finalFixByAuditor);
    const prevFinalMax = run.finalFixMaxRounds ?? 0;

    if (params.maxRounds !== undefined) {
      const targetMax = validateRoundInt(params.maxRounds, '最大开发轮次', 1, 10);
      if (isFinalPhase && targetMax !== run.maxRounds) {
        throw new ValidationError('当前已进入审计官收尾阶段，无法再修改常规开发轮次上限');
      }
      if (targetMax < run.round) {
        throw new ValidationError(`最大开发轮次不能小于当前已进行到的第 ${run.round} 轮`);
      }
      run.maxRounds = targetMax;
    }

    if (params.finalFixByAuditor === false) {
      if (isFinalPhase) {
        throw new ValidationError('当前正在执行审计官收尾修复，无法直接关闭自动收尾');
      }
      run.finalFixByAuditor = false;
      run.finalFixMaxRounds = 0;
    } else if (params.finalFixByAuditor === true) {
      run.finalFixByAuditor = true;
      const desiredFinal =
        params.finalFixMaxRounds !== undefined
          ? validateRoundInt(params.finalFixMaxRounds, '审计官收尾轮次', 1, 5)
          : Math.max(1, run.finalFixMaxRounds || 2);
      if (activeFixRound > 0 && desiredFinal < activeFixRound) {
        throw new ValidationError(`审计官收尾上限不能小于当前已执行到的第 ${activeFixRound} 轮`);
      }
      run.finalFixMaxRounds = desiredFinal;
    } else if (run.finalFixByAuditor && params.finalFixMaxRounds !== undefined) {
      // Only update finalFixMaxRounds when auto-finalization is ALREADY enabled; editing dev rounds must never accidentally enable it!
      const targetFinal = validateRoundInt(params.finalFixMaxRounds, '审计官收尾轮次', 1, 5);
      if (activeFixRound > 0 && targetFinal < activeFixRound) {
        throw new ValidationError(`审计官收尾上限不能小于当前已执行到的第 ${activeFixRound} 轮`);
      }
      run.finalFixMaxRounds = targetFinal;
    } else if (!run.finalFixByAuditor) {
      run.finalFixMaxRounds = 0;
    }

    const changed =
      run.maxRounds !== prevMax ||
      Boolean(run.finalFixByAuditor) !== prevAuto ||
      (run.finalFixMaxRounds ?? 0) !== prevFinalMax;
    if (!changed) {
      return { run: structuredClone(run), alreadyApplied: true };
    }

    run.stopAfterCurrentRound = false;
    run.skipToManualReview = false;
    desc = run.finalFixByAuditor
      ? `用户调整轮次配置：开发上限 ${run.maxRounds} 轮，自动收尾上限 ${run.finalFixMaxRounds} 轮。`
      : `用户调整轮次配置：开发上限 ${run.maxRounds} 轮（自动收尾未开启）。`;
  } else if (params.action === 'stop_after_round') {
    if (!isActive) {
      throw new ValidationError('当前任务未处于运行或暂停状态，无法设置本轮后停止');
    }
    if (run.stopAfterCurrentRound) {
      return { run: structuredClone(run), alreadyApplied: true };
    }
    run.stopAfterCurrentRound = true;
    desc = isFinalPhase
      ? `用户设置「收尾第 ${activeFixRound || 1} 轮完成后停止」，本轮复审结束后将停止自动收尾。`
      : `用户设置「第 ${run.round} 轮完成后停止」，本轮审计结束后将停止自动返工。`;
  } else if (params.action === 'skip_to_manual') {
    if (!isActive) {
      throw new ValidationError('当前任务未处于运行或暂停状态，无法跳过后续轮次');
    }
    if (run.skipToManualReview) {
      return { run: structuredClone(run), alreadyApplied: true };
    }
    run.skipToManualReview = true;
    desc = isFinalPhase
      ? `用户设置「跳过收尾第 ${activeFixRound || 1} 轮后续自动修复并进入人工验收」。`
      : '用户设置「跳过后续返工并进入人工验收」。';
  }

  run.controlRevision = (run.controlRevision ?? 0) + 1;
  pushLoopAlert(hub, run, { type: 'control_action', round: run.round, message: desc });
  appendMessage(
    hub,
    run,
    {
      runId: run.id,
      stepId: 'control',
      round: run.round,
      fromAgentId: 'human',
      toAgentId: 'hub',
      role: 'system',
      content: `[轮次控制] ${desc}`,
      metadata: { kind: 'round_control', action: params.action },
    },
    { writeControl: true }
  );
  return { run: hub.store.getRun(runId) || structuredClone(run) };
}

export function duplicateRun(hub: Hub, runId: string): { run: RunRecord; completion: Promise<RunRecord> } {
  const orig = hub.store.getRun(runId);
  if (!orig) {
    throw new ValidationError(`未找到可复制的任务 "${runId}"`);
  }
  return startPipelineRun(hub, {
    pipelineId: orig.pipelineId,
    input: orig.input,
    initiatorAgentId: orig.initiatorAgentId || 'human',
    projectId: orig.projectId,
    workspaceDir: orig.workspaceDir,
    testCommand: orig.testCommand,
    includeGitDiff: true,
    maxRoundsOverride: orig.maxRounds,
    collabMode: orig.collabMode,
    reviewScope: orig.reviewScope,
    reviewTargetFiles: orig.reviewTargetFiles,
    roleAssignments: orig.roleAssignments,
    customTitle: `${orig.title || orig.pipelineName}（副本）`,
    sourceRunId: orig.id,
    runOrigin: 'duplicate',
    finalFixByAuditor: orig.finalFixByAuditor,
    maxFinalFixRoundsOverride: orig.finalFixMaxRounds,
    finalReviewerAgentId: orig.finalReviewerAgentId,
  });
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
    `- 工作流: ${run.pipelineName} (\`${run.pipelineId}\`)${run.pipelineSnapshot ? ` · 快照 v${run.pipelineSnapshot.pipelineVersion}（${run.pipelineSnapshot.purpose}）` : ' · 历史兼容模式'}`,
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

  if (run.pipelineSnapshot?.agentBindings?.length) {
    lines.push('## 冻结成员与角色绑定');
    for (const b of run.pipelineSnapshot.agentBindings) {
      const modeText =
        b.bindingMode === 'role'
          ? `角色继承 (${b.roleSlot || '-'})`
          : b.bindingMode === 'fixed'
            ? '固定成员'
            : '旧版步骤';
      const sourceText = b.bindingSource ? BINDING_SOURCE_LABELS[b.bindingSource] || b.bindingSource : '-';
      const roText = b.readOnlyEnforced ? `强制只读 (${b.readOnlyCapability || '-'})` : b.readOnlyCapability === 'sandbox' || b.readOnlyCapability === 'no_fs_access' ? `未强制/具备只读能力 (${b.readOnlyCapability})` : '未强制只读';
      lines.push(
        `- **${b.stepName || b.stepId || '-'}** (\`${b.stepId || '-'}\`): ${b.agentName} (\`${b.agentId}\`) · ${modeText} · 来源 ${sourceText} · 通道 ${b.adapter}${b.cliPreset ? `/${b.cliPreset}` : ''} · 模型 \`${b.effectiveModel || '-'}\`${b.modelSourceLayer ? ` (${b.modelSourceLayer})` : ''}${b.effectiveReasoningEffort ? ` · 推理 \`${b.effectiveReasoningEffort}\`` : ''} · 只读 ${roText}`
      );
    }
    lines.push('');
  }

  if (run.nodeExecutions?.length) {
    lines.push('## 节点执行明细');
    for (const ne of run.nodeExecutions) {
      const dur = ne.durationMs ? `${(ne.durationMs / 1000).toFixed(1)}s` : '-';
      lines.push(
        `- [Round ${ne.round}#${ne.attempt}] **${ne.stepName}** (\`${ne.stepId}\`): 成员 ${ne.agentName} · 模型 \`${ne.model || '-'}\`${ne.reasoningEffort ? ` · 推理等级 \`${ne.reasoningEffort}\`` : ''} · 状态 ${ne.status}${ne.verdict ? ` (${ne.verdict})` : ''} · 耗时 ${dur}`
      );
    }
    lines.push('');
  }

  if (run.delivery?.provenance?.length) {
    lines.push('## 执行来源与授权信息');
    for (const p of run.delivery.provenance) {
      lines.push(
        `- **${p.agentName}** (${p.adapter}${p.cliPreset ? `/${p.cliPreset}` : ''}): 模型 \`${p.model || '-'}\`${p.reasoningEffort ? ` · 推理等级 \`${p.reasoningEffort}\`` : ''} · 授权: ${p.authSource || '-'} · 费用来源: ${p.billingSource || '-'}${p.sessionId ? ` · 会话: \`${p.sessionId}\`` : ''}`
      );
    }
    lines.push('');
  }

  if (run.delivery?.fileChanges) {
    const fc = run.delivery.fileChanges;
    lines.push('## 文件变更清单');
    if (fc.added.length) lines.push('### 本次新增', ...fc.added.map((f) => `- \`+ ${f}\``));
    if (fc.modified.length) lines.push('### 本次修改', ...fc.modified.map((f) => `- \`M ${f}\``));
    if (fc.deleted.length) lines.push('### 本次删除', ...fc.deleted.map((f) => `- \`- ${f}\``));
    if (fc.preExisting.length) {
      lines.push('### 任务执行前已有变更（未在本任务中改动）', ...fc.preExisting.map((f) => `- \`${f}\``));
    }
    if (!fc.added.length && !fc.modified.length && !fc.deleted.length) {
      lines.push('- 本次任务未检测到文件变更');
    }
    lines.push('');
  } else if (run.delivery?.changedFiles?.length) {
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
  } else {
    lines.push('## 自动化测试状态', '- 未执行自动化测试（未配置测试命令）', '');
  }

  if (run.delivery?.finalizationHistory?.length) {
    lines.push('## 自动收尾接管记录');
    const totalCount = run.delivery.finalizationHistory.length;
    if ((run.finalFixBatchCount || 0) > 1) {
      lines.push(
        `- **累计收尾**：共 ${totalCount} 轮（最新第 ${run.finalFixBatchCount} 次接管 ${run.finalFixBatchExecuted || 0}/${run.finalFixMaxRounds || 1} 轮）`
      );
    }
    for (const fh of run.delivery.finalizationHistory) {
      const batchPrefix = fh.batchIndex && fh.batchIndex > 1 ? `第 ${fh.batchIndex} 次接管 · ` : '';
      lines.push(
        `- **${batchPrefix}收尾第 ${fh.fixRound}/${fh.maxFixRounds} 轮**：修复成员 ${fh.fixerAgentName} → 独立复审 ${fh.reviewerAgentName}（结论：${fh.reviewVerdict || '未识别'}，门禁：${fh.gatePassed ? '通过' : `未通过：${fh.gateReason || ''}`}）`
      );
    }
    lines.push('');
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
  const knownKeys = hub.store.listAgents().map((a) => a.config.apiKey);
  return redactSecrets(lines.join('\n'), knownKeys);
}

// ===========================================================================
// P2.1-B2: human_gate state machine, single-flight verification & recovery
// ===========================================================================

export interface HumanGateDecisionResult {
  httpStatus: number;
  idempotent?: boolean;
  code?: string;
  gateStatus?: string;
  run: RunRecord;
  message?: string;
}

function getRunFrozenPipeline(run: RunRecord): PipelineConfig | undefined {
  return run.pipelineSnapshot ? getSnapshotAsPipeline(run.pipelineSnapshot) : undefined;
}

/**
 * Triggers single-flight execution for a persisted `decision_recorded` gate.
 * Keeps `verified_dispatching` strictly IN-MEMORY on hub.activeGateWorkers.
 * Disk remains `decision_recorded` until the single atomic commit writes `committed` + cursor/round/outputs.
 */
export async function processRecordedGateDecision(
  hub: Hub,
  runId: string,
  gateId: string
): Promise<RunRecord | undefined> {
  const initialRun = hub.store.getRun(runId);
  if (!initialRun) return undefined;
  const gate = initialRun.humanGate;
  if (!gate || gate.gateId !== gateId || gate.status !== 'decision_recorded' || !gate.decision) {
    return initialRun;
  }
  if (initialRun.status === 'aborted' || initialRun.status === 'paused' || hub.isRunPaused(runId)) {
    return initialRun;
  }

  const worker = hub.beginGateWorker(runId, gateId);
  if (!worker) {
    // Another worker is already processing this run's gate — single-flight dedupe
    return initialRun;
  }
  const ownerToken = worker.ownerToken;
  const pipeline = getRunFrozenPipeline(initialRun);
  if (!pipeline) {
    hub.endGateWorker(runId, ownerToken);
    throw new ValidationError('任务缺少冻结工作流快照，无法安全推进门禁', 400, 'snapshot_missing');
  }

  const runWork = async (): Promise<RunRecord | undefined> => {
    try {
      // Phase 1 (in-memory): acquiring_lock
      hub.setGateWorkerPhase(runId, ownerToken, 'acquiring_lock');
      try {
        await hub.acquireWorkspaceSlot(runId, initialRun.workspaceDir, worker.abortController.signal, ownerToken);
      } catch (lockErr) {
        if (!hub.isGateWorkerCurrent(runId, ownerToken)) {
          return hub.store.getRun(runId);
        }
        const errCode = (lockErr as { code?: string })?.code;
        if (errCode === 'workspace_busy') {
          // Do NOT invalidate the recorded decision on temporary lock contention
          return hub.store.getRun(runId);
        }
        return hub.store.getRun(runId);
      }

      // Priority check right after acquiring lock: abort > pause > revoke > decide
      if (!hub.isGateWorkerCurrent(runId, ownerToken)) {
        return hub.store.getRun(runId);
      }
      const latest = hub.store.getRun(runId);
      if (
        !latest ||
        latest.status === 'aborted' ||
        latest.status === 'paused' ||
        hub.isRunPaused(runId) ||
        latest.humanGate?.gateId !== gateId ||
        latest.humanGate?.status !== 'decision_recorded' ||
        !latest.humanGate.decision
      ) {
        return latest;
      }

      const activeGate = latest.humanGate;
      const decision = activeGate.decision!;
      const stepIndexById = new Map<string, number>();
      pipeline.steps.forEach((s, idx) => stepIndexById.set(s.id, idx));
      const gateStepIdx = stepIndexById.get(activeGate.stepId);
      if (gateStepIdx === undefined) {
        throw new ValidationError(`门禁节点「${activeGate.stepId}」不存在于冻结步骤中`, 400, 'gate_step_missing');
      }
      const gateStep = pipeline.steps[gateStepIdx];

      if (decision.action === 'reject') {
        // Branch strictly by recorded action; deduct round budget AT MOST ONCE inside this single atomic commit
        const targetId = activeGate.rejectTargetStepId || gateStep.loopTargetStepId?.trim();
        const targetIdx = targetId ? stepIndexById.get(targetId) : undefined;
        if (!targetId || targetIdx === undefined) {
          throw new ValidationError('人工审批节点未配置有效的退回目标步骤', 400, 'gate_reject_not_supported');
        }
        const expectedRev = latest.stateRevision ?? 0;
        assertRunWritable(hub, runId, { expectedStateRevision: expectedRev, expectedGateId: gateId });
        if (!hub.isGateWorkerCurrent(runId, ownerToken)) {
          return hub.store.getRun(runId);
        }
        hub.setGateWorkerPhase(runId, ownerToken, 'verified_dispatching');

        const rejectText = formatHumanRejectContent(decision.decidedBy, decision.note);
        const now = new Date().toISOString();
        const canRework = !decision.roundConsumed && latest.round < latest.maxRounds;

        const nextMsg: MessageRecord = {
          id: `msg_${crypto.randomBytes(6).toString('hex')}`,
          runId: latest.id,
          stepId: gateStep.id,
          round: latest.round,
          fromAgentId: 'human',
          toAgentId: 'hub',
          role: 'user',
          content: rejectText,
          timestamp: now,
          metadata: {
            kind: 'human_gate_reject',
            gateId,
            decidedBy: decision.decidedBy,
            decidedAt: decision.decidedAt,
          },
        };

        decision.roundConsumed = true;
        activeGate.status = 'committed';
        archiveHumanGateHistory(latest, activeGate);
        latest.messages.push(nextMsg);
        latest.waitingSource = undefined;

        const cont = ensureContinuationState(latest);
        // Preserve AI lastAudit verbatim; human rejection is NEVER disguised as [VERDICT: REJECT]
        cont.stepOutputs[gateStep.id] = {
          stepId: gateStep.id,
          round: latest.round,
          role: 'assistant',
          content: decision.note,
          sourceRunId: latest.id,
          recordedAt: now,
        };
        cont.prevOutput = {
          stepId: gateStep.id,
          round: latest.round,
          content: rejectText,
          sourceRunId: latest.id,
          recordedAt: now,
        };
        cont.approvedGateBasisRef = undefined;

        if (canRework) {
          latest.round = latest.round + 1;
          latest.currentStepId = targetId;
          latest.status = 'running';
          latest.error = undefined;
          latest.errorInfo = undefined;
          cont.currentRound = latest.round;
          cont.currentStepId = targetId;
          cont.entryTransition = 'loop_back';
          cont.actualPrevStepId = gateStep.id;
          cont.stepRetryCount = 0;
          cont.stepPhase = 'preparing';
          latest.stateRevision = expectedRev + 1;
          latest.updatedAt = now;
          hub.store.saveRun(latest);
          hub.emit('message:created', { runId: latest.id, message: nextMsg });
          hub.emit('run:updated', structuredClone(latest));

          const abortController = new AbortController();
          const timeoutSec = latest.pipelineSnapshot?.policy.timeoutSec;
          const completion = executePipeline(
            hub,
            latest,
            pipeline,
            {
              pipelineId: pipeline.id,
              input: latest.input,
              initiatorAgentId: latest.initiatorAgentId,
              projectId: latest.projectId,
              workspaceDir: latest.workspaceDir,
              testCommand: latest.testCommand,
              includeGitDiff: true,
              timeoutSec,
            },
            abortController,
            hub.store.getSettings().defaultTimeoutSec,
            targetIdx,
            ownerToken
          );
          hub.registerRunControl(latest.id, {
            abortController,
            paused: false,
            resumeWaiters: [],
            completionPromise: completion,
          });
          // Ownership of lock transfers to executePipeline's finally block
          hub.endGateWorker(runId, ownerToken);
          return await completion;
        } else {
          // Pure human_gate reject exhausted total budget -> stop at review_failed, NEVER auto-trigger auditor-fix!
          latest.status = 'review_failed';
          latest.error = `人工退回已达总轮次上限（${latest.round}/${latest.maxRounds}），已停止自动循环，未自动触发审计官写入接管。`;
          latest.delivery = buildDeliverySummary(hub, latest);
          latest.stateRevision = expectedRev + 1;
          latest.updatedAt = now;
          hub.store.saveRun(latest);
          hub.emit('message:created', { runId: latest.id, message: nextMsg });
          hub.emit('run:updated', structuredClone(latest));
          hub.emit('run:attention', {
            runId: latest.id,
            title: latest.title || latest.pipelineName,
            status: 'review_failed',
            error: latest.error,
          });
          hub.releaseWorkspaceSlot(runId, ownerToken);
          return structuredClone(latest);
        }
      }

      // Phase 2 (in-memory): verifying approve artifact basis (fail-closed)
      hub.setGateWorkerPhase(runId, ownerToken, 'verifying');
      const verifyRes = verifyGateArtifactBasis({
        dataDir: hub.store.dataDir,
        workspaceDir: latest.workspaceDir,
        expectedFileDigest: activeGate.artifactBasis.fileDigest,
        baselineSnapshotId: activeGate.artifactBasis.baselineSnapshotId,
        baselineDigest: activeGate.artifactBasis.baselineDigest,
      });

      // Re-check abort / pause / revoke / newer gate after verification
      if (!hub.isGateWorkerCurrent(runId, ownerToken)) {
        return hub.store.getRun(runId);
      }
      const postCheck = hub.store.getRun(runId);
      if (
        !postCheck ||
        postCheck.status === 'aborted' ||
        postCheck.status === 'paused' ||
        hub.isRunPaused(runId) ||
        postCheck.humanGate?.gateId !== gateId ||
        postCheck.humanGate?.status !== 'decision_recorded'
      ) {
        return postCheck;
      }

      const expectedRev = postCheck.stateRevision ?? 0;
      const now = new Date().toISOString();

      if (!verifyRes.ok) {
        // Fail closed: mark gate invalidated, persist atomically, release lock, block downstream!
        const invMsg: MessageRecord = {
          id: `msg_${crypto.randomBytes(6).toString('hex')}`,
          runId: postCheck.id,
          stepId: gateStep.id,
          round: postCheck.round,
          fromAgentId: 'hub',
          toAgentId: 'human',
          role: 'system',
          content: `[门禁批准已作废] ${verifyRes.reason}`,
          timestamp: now,
          metadata: {
            kind: 'human_gate_invalidated',
            gateId,
            code: verifyRes.code,
            changedFiles: verifyRes.changedFiles,
          },
        };
        postCheck.humanGate!.status = 'invalidated';
        postCheck.humanGate!.invalidatedCode = verifyRes.code;
        postCheck.humanGate!.invalidatedReason = verifyRes.reason;
        archiveHumanGateHistory(postCheck, postCheck.humanGate!);
        postCheck.messages.push(invMsg);
        postCheck.waitingSource = 'human_gate';
        postCheck.status = 'review_failed';
        postCheck.error = verifyRes.reason;
        postCheck.delivery = buildDeliverySummary(hub, postCheck);
        postCheck.stateRevision = expectedRev + 1;
        postCheck.updatedAt = now;
        hub.store.saveRun(postCheck);
        hub.emit('message:created', { runId: postCheck.id, message: invMsg });
        hub.emit('run:updated', structuredClone(postCheck));
        hub.emit('run:attention', {
          runId: postCheck.id,
          title: postCheck.title || postCheck.pipelineName,
          status: 'review_failed',
          error: verifyRes.reason,
        });
        hub.releaseWorkspaceSlot(runId, ownerToken);
        return structuredClone(postCheck);
      }

      // Phase 3 (STRICTLY IN-MEMORY): verified_dispatching
      hub.setGateWorkerPhase(runId, ownerToken, 'verified_dispatching');
      assertRunWritable(hub, runId, { expectedStateRevision: expectedRev, expectedGateId: gateId });
      if (!hub.isGateWorkerCurrent(runId, ownerToken)) {
        return hub.store.getRun(runId);
      }

      const approveNote = decision.note;
      const prevUpstream = postCheck.continuationState?.prevOutput?.content ?? '';
      const nextPrevOutput = approveNote
        ? `${prevUpstream}${prevUpstream ? '\n\n' : ''}${formatHumanAnnotationPrefix(decision.decidedBy, approveNote)}`
        : prevUpstream;

      const approveMsg: MessageRecord = {
        id: `msg_${crypto.randomBytes(6).toString('hex')}`,
        runId: postCheck.id,
        stepId: gateStep.id,
        round: postCheck.round,
        fromAgentId: 'human',
        toAgentId: 'hub',
        role: 'user',
        content: approveNote
          ? `[人工审批通过] ${formatHumanAnnotationPrefix(decision.decidedBy, approveNote)}`
          : `[人工审批通过（${decision.decidedBy}）]`,
        timestamp: now,
        metadata: {
          kind: 'human_gate_approve',
          gateId,
          decidedBy: decision.decidedBy,
          decidedAt: decision.decidedAt,
        },
      };

      const nextIdx = gateStepIdx + 1;
      const hasNext = nextIdx < pipeline.steps.length;
      const nextStep = hasNext ? pipeline.steps[nextIdx] : undefined;

      postCheck.humanGate!.status = 'committed';
      postCheck.humanGate!.nextStepId = nextStep?.id;
      archiveHumanGateHistory(postCheck, postCheck.humanGate!);
      postCheck.messages.push(approveMsg);
      postCheck.waitingSource = undefined;
      postCheck.error = undefined;
      postCheck.errorInfo = undefined;

      const cont = ensureContinuationState(postCheck);
      cont.stepOutputs[gateStep.id] = {
        stepId: gateStep.id,
        round: postCheck.round,
        role: 'assistant',
        content: approveNote,
        sourceRunId: postCheck.id,
        recordedAt: now,
      };
      cont.prevOutput = {
        stepId: gateStep.id,
        round: postCheck.round,
        content: nextPrevOutput,
        sourceRunId: postCheck.id,
        recordedAt: now,
      };

      if (hasNext && nextStep) {
        // Persist Window #6 approval basis ref with verifiedBeforeDispatch = false
        // so ANY crash/restart/continue_stage before first downstream external dispatch re-verifies!
        cont.approvedGateBasisRef = {
          gateId,
          stepId: gateStep.id,
          fileDigest: postCheck.humanGate!.artifactBasis.fileDigest,
          baselineSnapshotId: postCheck.humanGate!.artifactBasis.baselineSnapshotId,
          baselineDigest: postCheck.humanGate!.artifactBasis.baselineDigest,
          verifiedBeforeDispatch: false,
        };
        cont.currentRound = postCheck.round;
        cont.currentStepId = nextStep.id;
        cont.entryTransition = 'linear';
        cont.actualPrevStepId = gateStep.id;
        cont.stepRetryCount = 0;
        cont.stepPhase = 'preparing';
        postCheck.currentStepId = nextStep.id;
        postCheck.status = 'running';
        postCheck.stateRevision = expectedRev + 1;
        postCheck.updatedAt = now;

        // Single atomic write: committed + cursor + round + note + outputs + approvedGateBasisRef!
        hub.store.saveRun(postCheck);
        hub.emit('message:created', { runId: postCheck.id, message: approveMsg });
        hub.emit('run:updated', structuredClone(postCheck));

        const abortController = new AbortController();
        const timeoutSec = postCheck.pipelineSnapshot?.policy.timeoutSec;
        const completion = executePipeline(
          hub,
          postCheck,
          pipeline,
          {
            pipelineId: pipeline.id,
            input: postCheck.input,
            initiatorAgentId: postCheck.initiatorAgentId,
            projectId: postCheck.projectId,
            workspaceDir: postCheck.workspaceDir,
            testCommand: postCheck.testCommand,
            includeGitDiff: true,
            timeoutSec,
          },
          abortController,
          hub.store.getSettings().defaultTimeoutSec,
          nextIdx,
          ownerToken
        );
        hub.registerRunControl(postCheck.id, {
          abortController,
          paused: false,
          resumeWaiters: [],
          completionPromise: completion,
        });
        hub.endGateWorker(runId, ownerToken);
        return await completion;
      } else {
        cont.approvedGateBasisRef = undefined;
        cont.stepPhase = 'completed';
        postCheck.status = 'completed';
        if (nextPrevOutput) postCheck.finalOutput = nextPrevOutput;
        postCheck.delivery = buildDeliverySummary(hub, postCheck);
        postCheck.stateRevision = expectedRev + 1;
        postCheck.updatedAt = now;
        hub.store.saveRun(postCheck);
        hub.emit('message:created', { runId: postCheck.id, message: approveMsg });
        hub.emit('run:updated', structuredClone(postCheck));
        hub.releaseWorkspaceSlot(runId, ownerToken);
        return structuredClone(postCheck);
      }
    } catch (err) {
      if (err instanceof StaleRunStateError) {
        return hub.store.getRun(runId);
      }
      hub.appendRunLog(runId, {
        stepId: gate.stepId,
        round: initialRun.round,
        agentId: 'hub',
        stream: 'stderr',
        text: `[门禁处理异常] ${err instanceof Error ? err.message : String(err)}`,
      });
      return hub.store.getRun(runId);
    } finally {
      if (hub.isGateWorkerCurrent(runId, ownerToken)) {
        hub.releaseWorkspaceSlot(runId, ownerToken);
      }
      hub.endGateWorker(runId, ownerToken);
    }
  };

  worker.promise = runWork().then(() => undefined);
  await worker.promise;
  return hub.store.getRun(runId);
}

/**
 * Synchronous 11-level decision handler for POST /api/runs/:id/gates/:gateId/decide.
 * Strict precedence matching docs/P2.1-B2-HUMAN-GATE-DESIGN.md §6.1.
 */
export function decideHumanGate(
  hub: Hub,
  runId: string,
  gateId: string,
  payload: { action?: unknown; note?: unknown; decidedBy?: unknown }
): { result: HumanGateDecisionResult; backgroundWork?: Promise<RunRecord | undefined> } {
  // 1. Unknown runId
  const run = hub.store.getRun(runId);
  if (!run) {
    throw new ValidationError(`未找到任务 "${runId}"`, 404, 'run_not_found');
  }

  // 2. Payload validation
  const action = typeof payload?.action === 'string' ? payload.action : '';
  if (action !== 'approve' && action !== 'reject' && action !== 'abort') {
    throw new ValidationError(
      `非法审批动作「${String(payload?.action)}」（仅允许 approve / reject / abort）`,
      400,
      'invalid_decision_payload'
    );
  }
  if (payload?.note !== undefined && typeof payload.note !== 'string') {
    throw new ValidationError('批注字段 note 必须是字符串', 400, 'invalid_decision_payload');
  }
  const note = typeof payload?.note === 'string' ? payload.note : '';
  const decidedBy =
    typeof payload?.decidedBy === 'string' && payload.decidedBy.trim()
      ? payload.decidedBy.trim().slice(0, 64)
      : 'local-user';

  // 3. Unknown gateId
  const gate = findGateRecord(run, gateId);
  if (!gate) {
    throw new ValidationError(`未找到门禁记录 "${gateId}"`, 404, 'gate_not_found');
  }

  // 4. Superseded old gateId (regardless of payload!)
  const latestGate = getLatestGateRecord(run);
  if (latestGate && latestGate.gateId !== gateId) {
    throw new ValidationError(
      `门禁 "${gateId}" 已被新门禁 "${latestGate.gateId}" 取代，请刷新任务详情后再操作`,
      409,
      'stale_gate_id'
    );
  }

  // 5. Invalidated gate — NEVER return idempotent 200!
  if (gate.status === 'invalidated') {
    throw new ValidationError(
      gate.invalidatedReason || `门禁 "${gateId}" 批准依据已失效，严禁重新放行，请重新审计或重跑`,
      409,
      'gate_invalidated'
    );
  }

  // 6. Revoked gate — NEVER replay to approve!
  if (gate.status === 'revoked') {
    throw new ValidationError(
      `门禁 "${gateId}" 的待提交决定已被撤销，严禁重新放行`,
      409,
      'gate_revoked'
    );
  }

  // 7. Terminal run status
  if (isTerminalStatus(run.status)) {
    const matchesCommitted =
      (gate.status === 'committed' || gate.status === 'aborted') &&
      gate.decision &&
      gate.decision.action === action &&
      gate.decision.note === note;
    if (matchesCommitted) {
      return {
        result: {
          httpStatus: 200,
          idempotent: true,
          gateStatus: gate.status,
          run,
        },
      };
    }
    throw new ValidationError(
      `任务已处于终态「${run.status}」，不允许执行「${action}」`,
      409,
      'run_terminal'
    );
  }

  // 8. In-flight abort priority: abort on uncommitted pending/decision_recorded/paused ALWAYS succeeds (never decision_conflict!)
  if (action === 'abort' && (gate.status === 'pending' || gate.status === 'decision_recorded')) {
    hub.cancelGateWorker(runId);
    const now = new Date().toISOString();
    const abortDecision = { gateId, action: 'abort' as const, note, decidedBy, decidedAt: now };
    const abortMsg: MessageRecord = {
      id: `msg_${crypto.randomBytes(6).toString('hex')}`,
      runId: run.id,
      stepId: gate.stepId,
      round: run.round,
      fromAgentId: 'human',
      toAgentId: 'hub',
      role: 'user',
      content: note ? `[人工中止任务] ${note}` : `[人工中止任务（${decidedBy}）]`,
      timestamp: now,
      metadata: { kind: 'human_gate_abort', gateId, decidedBy, decidedAt: now },
    };
    const updated = structuredClone(run);
    updated.humanGate = {
      ...structuredClone(gate),
      status: 'aborted',
      decision: abortDecision,
    };
    archiveHumanGateHistory(updated, updated.humanGate);
    updated.messages.push(abortMsg);
    updated.status = 'aborted';
    updated.waitingSource = undefined;
    updated.pausedFromStatus = undefined;
    updated.pausedGateState = undefined;
    updated.stateRevision = (run.stateRevision ?? 0) + 1;
    updated.updatedAt = now;
    try {
      hub.store.saveRun(updated);
    } catch (err) {
      throw new ValidationError(
        `持久化中止决定失败：${err instanceof Error ? err.message : String(err)}`,
        500,
        'persistence_failed'
      );
    }
    hub.emit('message:created', { runId: updated.id, message: abortMsg });
    hub.emit('run:updated', structuredClone(updated));
    return {
      result: { httpStatus: 200, gateStatus: 'aborted', run: updated },
    };
  }

  // 9. Paused run blocks approve/reject
  if (run.status === 'paused' || hub.isRunPaused(runId)) {
    throw new ValidationError(
      '任务当前已暂停，请先恢复任务后再提交审批或退回决定',
      409,
      'run_paused'
    );
  }

  // 10. Already recorded or committed gate
  if (gate.status === 'decision_recorded' || gate.status === 'committed') {
    if (gate.status === 'committed' && action === 'abort') {
      throw new ValidationError(
        '该门禁决定已提交推进下游，停止运行中的下游步骤请使用任务中止接口 POST /api/runs/:id/abort',
        409,
        'gate_already_committed'
      );
    }
    if (gate.decision && gate.decision.action === action && gate.decision.note === note) {
      const backgroundWork =
        gate.status === 'decision_recorded' && !hub.getGateWorker(runId)
          ? processRecordedGateDecision(hub, runId, gateId)
          : undefined;
      return {
        result: {
          httpStatus: 200,
          idempotent: true,
          gateStatus: gate.status,
          run,
        },
        backgroundWork,
      };
    }
    throw new ValidationError(
      `门禁 "${gateId}" 已记录不同决定（${gate.decision?.action || 'unknown'}），拒绝覆盖冲突请求`,
      409,
      'decision_conflict'
    );
  }

  // 11. Active pending gate
  if (run.status !== 'waiting_input' || run.waitingSource !== 'human_gate' || gate.status !== 'pending') {
    throw new ValidationError(
      `任务当前不在人工审批等待态（status=${run.status}, waitingSource=${run.waitingSource || 'none'}）`,
      409,
      'gate_not_pending'
    );
  }

  const pipeline = getRunFrozenPipeline(run);
  const gateStep = pipeline?.steps.find((s) => s.id === gate.stepId);
  if (!pipeline || !gateStep) {
    throw new ValidationError('门禁对应冻结步骤不存在', 400, 'gate_step_missing');
  }

  let nextStepId: string | undefined;
  if (action === 'reject') {
    const rejectTarget = gate.rejectTargetStepId || gateStep.loopTargetStepId?.trim();
    if (!rejectTarget) {
      // Must NOT touch pending gate or stateRevision!
      throw new ValidationError(
        `人工审批节点「${gateStep.name}」未配置退回连线，不支持 reject 操作`,
        400,
        'gate_reject_not_supported'
      );
    }
    nextStepId = rejectTarget;
  } else {
    const gIdx = pipeline.steps.findIndex((s) => s.id === gate.stepId);
    nextStepId = gIdx >= 0 && gIdx + 1 < pipeline.steps.length ? pipeline.steps[gIdx + 1].id : undefined;
  }

  // Atomically persist decision_recorded placeholder BEFORE acquiring workspace lock
  const now = new Date().toISOString();
  const updated = structuredClone(run);
  updated.humanGate = {
    ...structuredClone(gate),
    status: 'decision_recorded',
    nextStepId,
    decision: {
      gateId,
      action: action as HumanGateAction,
      note,
      decidedBy,
      decidedAt: now,
      roundConsumed: false,
    },
  };
  archiveHumanGateHistory(updated, updated.humanGate);
  updated.waitingSource = 'human_gate';
  updated.stateRevision = (run.stateRevision ?? 0) + 1;
  updated.updatedAt = now;
  try {
    hub.store.saveRun(updated);
  } catch (err) {
    throw new ValidationError(
      `持久化人工审批决定失败：${err instanceof Error ? err.message : String(err)}`,
      500,
      'persistence_failed'
    );
  }
  hub.emit('run:updated', structuredClone(updated));

  const backgroundWork = processRecordedGateDecision(hub, runId, gateId);
  return {
    result: {
      httpStatus: 202,
      gateStatus: 'decision_recorded',
      run: updated,
    },
    backgroundWork,
  };
}

export function revokeHumanGate(
  hub: Hub,
  runId: string,
  gateId: string,
  payload?: { revokedBy?: unknown }
): RunRecord {
  const run = hub.store.getRun(runId);
  if (!run) {
    throw new ValidationError(`未找到任务 "${runId}"`, 404, 'run_not_found');
  }
  const gate = findGateRecord(run, gateId);
  if (!gate) {
    throw new ValidationError(`未找到门禁记录 "${gateId}"`, 404, 'gate_not_found');
  }
  const latestGate = getLatestGateRecord(run);
  if (latestGate && latestGate.gateId !== gateId) {
    throw new ValidationError(`门禁 "${gateId}" 已被新门禁取代`, 409, 'stale_gate_id');
  }
  if (gate.status !== 'decision_recorded') {
    throw new ValidationError(
      `仅允许撤销尚未提交的 decision_recorded 决定（当前：${gate.status}）`,
      409,
      'gate_not_revocable'
    );
  }
  const revokedBy =
    typeof payload?.revokedBy === 'string' && payload.revokedBy.trim()
      ? payload.revokedBy.trim().slice(0, 64)
      : 'local-user';
  hub.cancelGateWorker(runId);
  const now = new Date().toISOString();
  const updated = structuredClone(run);
  updated.humanGate = {
    ...structuredClone(gate),
    status: 'revoked',
    revokedBy,
    revokedAt: now,
  };
  archiveHumanGateHistory(updated, updated.humanGate);
  const revMsg: MessageRecord = {
    id: `msg_${crypto.randomBytes(6).toString('hex')}`,
    runId: updated.id,
    stepId: gate.stepId,
    round: updated.round,
    fromAgentId: 'human',
    toAgentId: 'hub',
    role: 'user',
    content: `[已撤销待提交门禁决定（${revokedBy}）]`,
    timestamp: now,
    metadata: { kind: 'human_gate_revoked', gateId, revokedBy, revokedAt: now },
  };
  updated.messages.push(revMsg);
  updated.status = 'review_failed';
  updated.error = `门禁 "${gateId}" 的待提交决定已由 ${revokedBy} 撤销，旧决定永不可重放通过`;
  updated.stateRevision = (run.stateRevision ?? 0) + 1;
  updated.updatedAt = now;
  hub.store.saveRun(updated);
  hub.emit('message:created', { runId: updated.id, message: revMsg });
  hub.emit('run:updated', structuredClone(updated));
  return updated;
}

/**
 * Startup crash-recovery pass executed when Hub boots:
 * - Scans ALL non-deleted runs (no 500-run truncation cap).
 * - Window #1 (`pending`): keep waiting_input, lock released, preserve original baselineSnapshotId.
 * - Windows #2–5 (`decision_recorded`): re-acquire lock & re-verify original basis via single-flight worker.
 * - Window #6 (`committed + preparing` approve): resume through executePipeline Window #6 guard (never rebuild baseline).
 * - Reject rework (`committed + preparing` loop_back): resume target rework step at committed round (no double deduction).
 * - Window #7 (`dispatched` + `running` nodeExecution): honest unknown outcome -> mark `failed`, NEVER auto-resend!
 * - Window #8 (`running` + `stepPhase === 'completed'`): tail node -> finalize `completed`; intermediate -> advance next step (re-checking audit/test gate if audit step!).
 */
export function recoverHumanGateRunsOnStartup(hub: Hub): void {
  const runs = hub.store.listRuns(Number.MAX_SAFE_INTEGER, { includeDeleted: false });
  const now = new Date().toISOString();
  const launchResume = (runCopy: RunRecord, pipeline: PipelineConfig, stepIdx: number) => {
    const abortController = new AbortController();
    const completion = executePipeline(
      hub,
      runCopy,
      pipeline,
      {
        pipelineId: pipeline.id,
        input: runCopy.input,
        initiatorAgentId: runCopy.initiatorAgentId,
        projectId: runCopy.projectId,
        workspaceDir: runCopy.workspaceDir,
        testCommand: runCopy.testCommand,
        includeGitDiff: true,
        timeoutSec: runCopy.pipelineSnapshot?.policy.timeoutSec,
      },
      abortController,
      hub.store.getSettings().defaultTimeoutSec,
      stepIdx
    );
    hub.registerRunControl(runCopy.id, {
      abortController,
      paused: false,
      resumeWaiters: [],
      completionPromise: completion,
    });
    void completion.catch(() => {});
  };

  for (const r of runs) {
    // P2.1-C: file_relay crash recovery —
    // - claimed/working before crash has unknown external outcome -> mark failed, NEVER auto-resend!
    // - waiting_client/ready/returned (never claimed) -> resume waiting + file receipt watcher on SAME handoffId!
    // - submitted (with saved submittedContent) -> advance once without re-waiting or re-sending!
    if (r.waitingSource === 'file_relay' && r.status === 'waiting_input') {
      const latestHo =
        (r.handoffs || [])
          .slice()
          .reverse()
          .find((h) => h.toAdapter === 'file_relay' && (!r.currentStepId || h.toStepId === r.currentStepId)) ||
        (r.handoffs || []).slice().reverse().find((h) => h.toAdapter === 'file_relay');
      if (latestHo && latestHo.status === 'working') {
        const updated = structuredClone(r);
        const curHo = (updated.handoffs || []).find((h) => h.handoffId === latestHo.handoffId);
        if (curHo) {
          curHo.status = 'blocked';
          curHo.updatedAt = now;
        }
        updated.waitingSource = undefined;
        updated.status = 'failed';
        updated.error =
          'interrupted_unknown_outcome: 共享文件接力任务在已签收处理中时发生重启，结果未知，已禁止自动重发，请人工核对协作板。';
        updated.delivery = buildDeliverySummary(hub, updated);
        updated.stateRevision = (r.stateRevision ?? 0) + 1;
        updated.updatedAt = now;
        try {
          hub.store.saveRun(updated);
          syncRelayBoardFiles(hub.store.dataDir, updated);
        } catch {
          // Leave disk untouched if save fails
        }
        continue;
      }
      if (
        latestHo &&
        (['waiting_client', 'ready', 'returned'].includes(latestHo.status) ||
          (latestHo.status === 'submitted' && latestHo.submittedContent !== undefined))
      ) {
        const pipeline = getRunFrozenPipeline(r);
        const targetStepId = latestHo.toStepId || r.currentStepId;
        const stepIdx = pipeline ? pipeline.steps.findIndex((s) => s.id === targetStepId) : -1;
        if (pipeline && stepIdx >= 0) {
          launchResume(structuredClone(r), pipeline, stepIdx);
        }
      }
      continue;
    }

    // Window #7: External call was dispatched before process crashed -> outcome unknown, NEVER auto-resend!
    const hasRunningNodeExec = (r.nodeExecutions || []).some((e) => e.status === 'running');
    const hasDispatchedInFlight =
      r.status === 'running' &&
      r.continuationState?.stepPhase === 'dispatched' &&
      hasRunningNodeExec;
    if (hasDispatchedInFlight) {
      const updated = structuredClone(r);
      for (const exec of updated.nodeExecutions || []) {
        if (exec.status === 'running') {
          exec.status = 'failed';
          exec.finishedAt = now;
          exec.error =
            'interrupted_unknown_outcome: 进程重启前外部调用已发出且结果未知，已禁止自动重发，请人工核对工作区后再决定继续或重跑';
        }
      }
      updated.status = 'failed';
      updated.error =
        'interrupted_unknown_outcome: 进程重启前外部调用已发出且结果未知，已禁止自动重发，请人工核对工作区后再决定继续或重跑';
      updated.delivery = buildDeliverySummary(hub, updated);
      updated.stateRevision = (r.stateRevision ?? 0) + 1;
      updated.updatedAt = now;
      try {
        hub.store.saveRun(updated);
      } catch {
        // Leave disk untouched if save fails
      }
      continue;
    }

    // Windows #2–5: Recorded uncommitted decision (not paused, not aborted) -> trigger single-flight re-lock + re-verify
    if (
      r.humanGate?.status === 'decision_recorded' &&
      r.status !== 'paused' &&
      r.status !== 'aborted' &&
      !isTerminalStatus(r.status)
    ) {
      void processRecordedGateDecision(hub, r.id, r.humanGate.gateId).catch(() => {});
      continue;
    }

    // Window #8 (tail completed) & intermediate step completed (never re-run completed step, never skip audit/test gate!)
    if (r.status === 'running' && r.continuationState?.stepPhase === 'completed' && !hasRunningNodeExec) {
      const pipeline = getRunFrozenPipeline(r);
      const stepIdx = pipeline ? pipeline.steps.findIndex((s) => s.id === r.currentStepId) : -1;
      if (!pipeline || stepIdx < 0) continue;
      const step = pipeline.steps[stepIdx];

      if (step.stepType === 'audit') {
        const caps = getRunCapabilities(r, pipeline);
        const lastSnap = [...(r.roundSnapshots || [])]
          .reverse()
          .find((s) => s.stepId === step.id && s.round === r.round);
        const stepTestCmd = resolveEffectiveTestCommand(caps, r, step);
        const gate = evaluateCompletionGate({
          run: r,
          verdict: lastSnap?.verdict,
          evidence: {
            changedFiles: lastSnap?.changedFiles || [],
            fileChanges: lastSnap?.fileChanges || {
              added: [],
              modified: [],
              deleted: [],
              preExisting: [],
              preExistingModified: [],
              totalProjectFiles: 0,
              isGitRepo: false,
            },
            gitDiff: lastSnap?.gitDiff || '',
            testResult: lastSnap?.testCommand
              ? {
                  command: lastSnap.testCommand,
                  exitCode: lastSnap.testExitCode ?? 1,
                  output: lastSnap.testOutput || '',
                }
              : undefined,
            snapshot: {
              rootDir: r.workspaceDir || '',
              files: {},
              isGitRepo: false,
              gitDirtyPaths: [],
              capturedAt: lastSnap?.timestamp || now,
            },
          },
          requiresAuditVerdict: true,
          requiresDeliverableFiles: caps.requiresDeliverableFiles,
          effectiveTestCommand: stepTestCmd,
        });
        if (!lastSnap || lastSnap.verdict !== 'APPROVE' || !gate.passed) {
          const updated = structuredClone(r);
          updated.status = 'review_failed';
          updated.waitingSource = undefined;
          updated.error =
            gate.reason || '进程重启前审计门禁结果未确认通过，已拦截自动推进，请人工核对处理。';
          updated.delivery = buildDeliverySummary(hub, updated);
          updated.stateRevision = (r.stateRevision ?? 0) + 1;
          updated.updatedAt = now;
          try {
            hub.store.saveRun(updated);
          } catch {
            // Leave disk untouched if save fails
          }
          continue;
        }
      }

      if (stepIdx + 1 >= pipeline.steps.length) {
        const updated = structuredClone(r);
        updated.status = 'completed';
        updated.waitingSource = undefined;
        updated.error = undefined;
        updated.errorInfo = undefined;
        const tailOut =
          updated.continuationState?.prevOutput?.content ||
          updated.continuationState?.stepOutputs?.[step.id]?.content;
        if (tailOut) {
          updated.finalOutput = tailOut;
        }
        updated.delivery = buildDeliverySummary(hub, updated);
        updated.stateRevision = (r.stateRevision ?? 0) + 1;
        updated.updatedAt = now;
        try {
          hub.store.saveRun(updated);
        } catch {
          // Leave disk untouched if save fails
        }
        continue;
      }

      const nextStep = pipeline.steps[stepIdx + 1];
      const runCopy = structuredClone(r);
      const cont = ensureContinuationState(runCopy);
      runCopy.currentStepId = nextStep.id;
      cont.currentStepId = nextStep.id;
      cont.entryTransition = 'linear';
      cont.actualPrevStepId = step.id;
      cont.stepRetryCount = 0;
      cont.stepPhase = 'preparing';
      runCopy.stateRevision = (r.stateRevision ?? 0) + 1;
      runCopy.updatedAt = now;
      try {
        hub.store.saveRun(runCopy);
      } catch {
        continue;
      }
      launchResume(runCopy, pipeline, stepIdx + 1);
      continue;
    }

    // Window #6 (committed approve + preparing) & reject rework (committed reject + preparing, loop_back)
    if (r.status === 'running' && r.continuationState?.stepPhase === 'preparing' && !hasRunningNodeExec) {
      const pipeline = getRunFrozenPipeline(r);
      const stepIdx = pipeline ? pipeline.steps.findIndex((s) => s.id === r.currentStepId) : -1;
      if (pipeline && stepIdx >= 0) {
        launchResume(structuredClone(r), pipeline, stepIdx);
      }
    }
  }
}
