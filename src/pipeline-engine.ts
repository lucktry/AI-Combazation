import crypto from 'node:crypto';
import { evaluateAgentReadOnlyCapability, evaluateAgentWriteCapability, inferCollabMode } from './diagnostics';
import { redactSecrets } from './model-discovery/types';
import type { ResolvedStepBinding } from './role-resolution';
import {
  arePipelineStepsSemanticallyEqual,
  compileWorkflowGraphToSteps,
  normalizeWorkflowGraph,
} from './workflow-graph';
import type {
  AgentConfig,
  CollabMode,
  ModelResolutionSource,
  PipelineCapabilities,
  PipelineConfig,
  PipelinePurpose,
  PipelineRunSnapshot,
  PipelineStep,
  RunRecord,
  SnapshotAgentBinding,
} from './types';

export const BUILTIN_PIPELINE_IDS = new Set([
  'dev-audit-loop',
  'two-ai-dialogue',
  'direct-relay',
  'code-review-only',
]);

const KNOWN_TEMPLATE_VARS = new Set([
  'input',
  'context',
  'prev_output',
  'last_audit',
  'changed_files',
  'git_diff',
  'test_results',
  'review_scope',
  'round',
  'max_rounds',
  'initiator',
]);

export function isBuiltinPipelineId(id: string | undefined | null): boolean {
  return Boolean(id && BUILTIN_PIPELINE_IDS.has(id.trim()));
}

export function isBuiltinPipeline(pipeline: Pick<PipelineConfig, 'id' | 'isBuiltin'>): boolean {
  return pipeline.isBuiltin === true || isBuiltinPipelineId(pipeline.id);
}

export function inferPipelinePurpose(pipeline: Partial<PipelineConfig>): PipelinePurpose {
  if (
    pipeline.purpose === 'code_dev' ||
    pipeline.purpose === 'roundtable' ||
    pipeline.purpose === 'code_review' ||
    pipeline.purpose === 'single_ai' ||
    pipeline.purpose === 'custom'
  ) {
    return pipeline.purpose;
  }
  const refId = pipeline.id || pipeline.basedOnPipelineId || '';
  if (refId === 'dev-audit-loop') return 'code_dev';
  if (refId === 'two-ai-dialogue') return 'roundtable';
  if (refId === 'code-review-only') return 'code_review';
  if (refId === 'direct-relay') return 'single_ai';
  return 'custom';
}

export function mapPurposeToCollabMode(
  purpose: PipelinePurpose,
  isBuiltin: boolean,
  pipelineId?: string
): CollabMode {
  if (isBuiltin && pipelineId) {
    return inferCollabMode(pipelineId);
  }
  if (!isBuiltin) return 'custom_workflow';
  switch (purpose) {
    case 'code_dev':
      return 'auto_dev_audit';
    case 'roundtable':
      return 'roundtable';
    case 'code_review':
      return 'code_review';
    case 'single_ai':
      return 'single_ai';
    default:
      return 'custom_workflow';
  }
}

export function computePipelineCapabilities(pipeline: Partial<PipelineConfig>): PipelineCapabilities {
  const purpose = inferPipelinePurpose(pipeline);
  const steps = Array.isArray(pipeline.steps) ? pipeline.steps : [];
  const readOnly =
    purpose === 'code_review' ||
    pipeline.readOnly === true ||
    (steps.length > 0 && steps.every((s) => s.readOnly === true));

  const auditLoopStep = steps.find(
    (s) => s.stepType === 'audit' && typeof s.loopTargetStepId === 'string' && s.loopTargetStepId.trim().length > 0
  );
  const anyLoopStep = steps.find(
    (s) =>
      (s.stepType === 'audit' || s.stepType === 'human_gate') &&
      typeof s.loopTargetStepId === 'string' &&
      s.loopTargetStepId.trim().length > 0
  );

  const supportsReworkLoop = !readOnly && Boolean(anyLoopStep);
  const supportsAutoFinalFix =
    !readOnly &&
    Boolean(auditLoopStep) &&
    (purpose === 'code_dev' ||
      (purpose === 'custom' &&
        pipeline.defaultAutoFinalFix === true &&
        pipeline.requiresDeliverableFiles !== false));

  const supportsRoundControl = !readOnly && Boolean(anyLoopStep);

  const requiresDeliverableFiles =
    readOnly || purpose === 'roundtable' || purpose === 'single_ai'
      ? false
      : purpose === 'code_dev'
        ? pipeline.requiresDeliverableFiles !== false
        : pipeline.requiresDeliverableFiles === true;

  const allowsTestCommand = !readOnly && purpose !== 'roundtable';

  return {
    purpose,
    supportsReworkLoop,
    supportsAutoFinalFix,
    supportsRoundControl,
    readOnly,
    requiresDeliverableFiles,
    allowsTestCommand,
  };
}

export function sanitizeRoleMap(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = String(k).trim();
    const val = typeof v === 'string' ? v.trim() : '';
    if (key && val) out[key] = val;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function normalizePipelineConfig(
  raw: PipelineConfig,
  existing?: PipelineConfig
): PipelineConfig {
  const builtin = isBuiltinPipelineId(raw.id) || existing?.isBuiltin === true;
  const now = new Date().toISOString();
  const cleanSteps: PipelineStep[] = Array.isArray(raw.steps)
    ? raw.steps.map((s) => {
        const step: PipelineStep = {
          id: String(s.id || '').trim(),
          name: String(s.name || s.id || '').trim(),
          agentId: String(s.agentId || '').trim(),
          promptTemplate: String(s.promptTemplate || ''),
          stepType: (s.stepType || 'work') as PipelineStep['stepType'],
        };
        if (s.rejectPattern) step.rejectPattern = String(s.rejectPattern);
        if (s.approvePattern) step.approvePattern = String(s.approvePattern);
        if (s.loopTargetStepId?.trim()) step.loopTargetStepId = s.loopTargetStepId.trim();
        if (typeof s.maxRounds === 'number' && Number.isFinite(s.maxRounds)) {
          step.maxRounds = Math.trunc(s.maxRounds);
        }
        if (typeof s.auditFormatRetryLimit === 'number' && Number.isFinite(s.auditFormatRetryLimit)) {
          step.auditFormatRetryLimit = Math.trunc(s.auditFormatRetryLimit);
        }
        if (s.modelOverride?.trim()) step.modelOverride = s.modelOverride.trim();
        if (s.reasoningEffortOverride?.trim()) {
          step.reasoningEffortOverride = s.reasoningEffortOverride.trim();
        }
        if (s.systemPromptOverride?.trim()) step.systemPromptOverride = s.systemPromptOverride.trim();
        if (typeof s.timeoutSec === 'number' && Number.isFinite(s.timeoutSec)) {
          step.timeoutSec = Math.trunc(s.timeoutSec);
        }
        if (s.testCommand?.trim()) step.testCommand = s.testCommand.trim();
        if (s.readOnly === true) step.readOnly = true;
        if (s.strictReadOnly === true) step.strictReadOnly = true;
        // P2.1-A: legacy steps keep bindingMode undefined (never silently rewritten to 'fixed')
        if (s.bindingMode === 'role' || s.bindingMode === 'fixed') step.bindingMode = s.bindingMode;
        if (typeof s.roleSlot === 'string' && s.roleSlot.trim()) step.roleSlot = s.roleSlot.trim();
        if (s.onFailure) step.onFailure = s.onFailure;
        // P2.3: Preserve condition & parallel fork/join routing fields
        if (s.conditionField) step.conditionField = s.conditionField;
        if (typeof s.conditionValue === 'string') step.conditionValue = s.conditionValue;
        if (typeof s.trueTargetStepId === 'string' && s.trueTargetStepId.trim()) {
          step.trueTargetStepId = s.trueTargetStepId.trim();
        }
        if (typeof s.falseTargetStepId === 'string' && s.falseTargetStepId.trim()) {
          step.falseTargetStepId = s.falseTargetStepId.trim();
        }
        if (Array.isArray(s.parallelBranchStepIds) && s.parallelBranchStepIds.length > 0) {
          step.parallelBranchStepIds = s.parallelBranchStepIds
            .map((id) => String(id || '').trim())
            .filter(Boolean);
        }
        if (s.joinStrategy) step.joinStrategy = s.joinStrategy;
        if (typeof s.maxConcurrency === 'number' && Number.isFinite(s.maxConcurrency)) {
          step.maxConcurrency = Math.trunc(s.maxConcurrency);
        }
        if (typeof s.joinTargetStepId === 'string' && s.joinTargetStepId.trim()) {
          step.joinTargetStepId = s.joinTargetStepId.trim();
        }
        if (typeof s.nextStepId === 'string' && s.nextStepId.trim()) {
          step.nextStepId = s.nextStepId.trim();
        }
        return step;
      })
    : [];

  const purpose = inferPipelinePurpose({
    ...raw,
    id: raw.id,
    basedOnPipelineId: raw.basedOnPipelineId ?? existing?.basedOnPipelineId,
  });

  const normalized: PipelineConfig = {
    id: String(raw.id || '').trim(),
    name: String(raw.name || '').trim(),
    description: String(raw.description || '').trim(),
    steps: cleanSteps,
    schemaVersion: 2,
    version:
      typeof raw.version === 'number' && raw.version >= 1
        ? Math.trunc(raw.version)
        : existing?.version ?? 1,
    revision:
      typeof raw.revision === 'number' && raw.revision >= 1
        ? Math.trunc(raw.revision)
        : existing?.revision ?? 1,
    isBuiltin: builtin,
    basedOnPipelineId: raw.basedOnPipelineId?.trim() || existing?.basedOnPipelineId,
    purpose,
    requiresDeliverableFiles:
      typeof raw.requiresDeliverableFiles === 'boolean'
        ? raw.requiresDeliverableFiles
        : purpose === 'code_dev',
    readOnly:
      raw.readOnly === false
        ? false
        : raw.readOnly === true || existing?.readOnly === true || purpose === 'code_review',
    defaultMaxRounds:
      typeof raw.defaultMaxRounds === 'number' && Number.isFinite(raw.defaultMaxRounds)
        ? Math.trunc(raw.defaultMaxRounds)
        : existing?.defaultMaxRounds ??
          (purpose === 'code_review' || purpose === 'single_ai'
            ? 1
            : cleanSteps.find((s) => typeof s.maxRounds === 'number' && s.maxRounds > 0)?.maxRounds ??
              3),
    defaultAutoFinalFix:
      typeof raw.defaultAutoFinalFix === 'boolean'
        ? raw.defaultAutoFinalFix
        : existing?.defaultAutoFinalFix ?? (purpose === 'code_dev'),
    defaultMaxFinalFixRounds:
      typeof raw.defaultMaxFinalFixRounds === 'number' && Number.isFinite(raw.defaultMaxFinalFixRounds)
        ? Math.trunc(raw.defaultMaxFinalFixRounds)
        : existing?.defaultMaxFinalFixRounds ?? (purpose === 'code_dev' ? 2 : 0),
    defaultFinalReviewerId:
      raw.defaultFinalReviewerId?.trim() || existing?.defaultFinalReviewerId || undefined,
    defaultTimeoutSec:
      (raw as { defaultTimeoutSec?: number | null }).defaultTimeoutSec === null
        ? undefined
        : typeof raw.defaultTimeoutSec === 'number' && Number.isFinite(raw.defaultTimeoutSec)
          ? Math.trunc(raw.defaultTimeoutSec)
          : existing?.defaultTimeoutSec || undefined,
    defaultTestCommand:
      raw.defaultTestCommand?.trim() || existing?.defaultTestCommand || undefined,
    defaultRoles: sanitizeRoleMap(raw.defaultRoles ?? existing?.defaultRoles),
    ...(raw.graph !== undefined
      ? { graph: normalizeWorkflowGraph(raw.graph) }
      : existing?.graph && raw.steps === undefined
        ? { graph: existing.graph }
        : {}),
    createdAt: raw.createdAt || existing?.createdAt || now,
    updatedAt: raw.updatedAt || now,
  };

  // Synchronize defaultMaxRounds and loop steps (audit + human_gate) maxRounds ONLY when unambiguous.
  // Never silently overwrite an explicit contradiction sent in the same request.
  const loopStepsForSync = normalized.steps.filter(
    (s) =>
      (s.stepType === 'audit' || s.stepType === 'human_gate') &&
      typeof s.loopTargetStepId === 'string' &&
      s.loopTargetStepId.trim()
  );
  if (loopStepsForSync.length > 0) {
    const rawDefault = raw.defaultMaxRounds;
    const rawStepMaxValues = loopStepsForSync
      .map((ls) => raw.steps?.find((s) => s.id === ls.id)?.maxRounds)
      .filter((v): v is number => typeof v === 'number');
    const allRawStepsAgree =
      rawStepMaxValues.length === 0 || rawStepMaxValues.every((v) => v === rawStepMaxValues[0]);
    const explicitConflict =
      !allRawStepsAgree ||
      (typeof rawDefault === 'number' &&
        rawStepMaxValues.some((v) => v !== rawDefault));
    if (!explicitConflict) {
      const prevDefault = existing?.defaultMaxRounds;
      if (
        typeof rawDefault === 'number' &&
        rawDefault !== prevDefault &&
        rawStepMaxValues.length === 0
      ) {
        for (const ls of loopStepsForSync) ls.maxRounds = Math.trunc(rawDefault);
      } else if (rawStepMaxValues.length > 0 && rawDefault === undefined) {
        const agreed = Math.trunc(rawStepMaxValues[0]);
        const prevAnyDifferent = loopStepsForSync.some(
          (ls) => existing?.steps?.find((s) => s.id === ls.id)?.maxRounds !== agreed
        );
        if (prevAnyDifferent) {
          normalized.defaultMaxRounds = agreed;
          for (const ls of loopStepsForSync) ls.maxRounds = agreed;
        }
      } else if (normalized.defaultMaxRounds !== undefined) {
        for (const ls of loopStepsForSync) {
          if (ls.maxRounds === undefined) ls.maxRounds = normalized.defaultMaxRounds;
        }
      }
    }
  }

  // Server-authoritative capabilities calculation (ignores any client attempt to escalate)
  normalized.capabilities = computePipelineCapabilities(normalized);
  if (normalized.capabilities.readOnly) {
    normalized.readOnly = true;
    normalized.requiresDeliverableFiles = false;
    normalized.defaultAutoFinalFix = false;
    normalized.defaultMaxFinalFixRounds = 0;
  } else if (normalized.purpose === 'roundtable') {
    normalized.requiresDeliverableFiles = false;
    normalized.defaultAutoFinalFix = false;
    normalized.defaultMaxFinalFixRounds = 0;
  }

  return normalized;
}

export function renderTemplateString(template: string, vars: Record<string, string>): string {
  let output = (template || '').replace(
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

export interface TemplateCheckResult {
  variables: string[];
  unknownVariables: string[];
  warnings: string[];
}

export function inspectPromptTemplate(
  template: string,
  validStepIds: string[]
): TemplateCheckResult {
  const varsFound = new Set<string>();
  const unknownSet = new Set<string>();
  const warnings: string[] = [];
  const stepSet = new Set(validStepIds);

  const src = template || '';
  const doubleRe = /\{\{\s*(?:#if\s+)?([a-zA-Z0-9_.-]+)\s*\}\}|\{\{\/if\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = doubleRe.exec(src)) !== null) {
    if (!m[1]) continue;
    const key = m[1].trim();
    varsFound.add(key);
    if (KNOWN_TEMPLATE_VARS.has(key)) continue;
    const stepMatch = key.match(/^step\.([a-zA-Z0-9_.-]+)\.output$/);
    if (stepMatch && stepSet.has(stepMatch[1])) continue;
    unknownSet.add(key);
  }

  // Warn about accidental single-brace variables like {input}
  const stripped = src.replace(/\{\{[\s\S]*?\}\}/g, '');
  const singleVarMatches = stripped.match(/(?<!\{)\{(input|context|prev_output|last_audit|changed_files|git_diff|test_results|review_scope|round|max_rounds|initiator)\}(?!\})/g);
  if (singleVarMatches && singleVarMatches.length > 0) {
    warnings.push(
      `检测到单花括号变量写法 ${singleVarMatches.join(', ')}，系统统一使用双花括号（例如 {{input}}）进行替换。`
    );
  }

  // Check unbalanced {{#if}} / {{/if}}
  const ifOpens = (src.match(/\{\{#if\s+[a-zA-Z0-9_.-]+\}\}/g) || []).length;
  const ifCloses = (src.match(/\{\{\/if\}\}/g) || []).length;
  if (ifOpens !== ifCloses) {
    unknownSet.add('__unbalanced_if__');
    warnings.push('条件块 {{#if ...}} 与 {{/if}} 数量不匹配。');
  }

  return {
    variables: Array.from(varsFound),
    unknownVariables: Array.from(unknownSet).filter((v) => v !== '__unbalanced_if__'),
    warnings,
  };
}

export function previewPromptTemplate(
  template: string,
  sampleVars: Record<string, string>,
  validStepIds: string[] = []
): {
  rendered: string;
  variables: string[];
  unknownVariables: string[];
  warnings: string[];
} {
  const defaultSamples: Record<string, string> = {
    input: '示例需求：制作一个支持三档难度的扫雷网页版。',
    context: '技术栈：原生 HTML/CSS/JS；单文件优先。',
    prev_output: '已完成核心逻辑初稿并补充基础测试。',
    last_audit: '[VERDICT: REJECT]\n请补充首击安全与雷数边界校验。',
    changed_files: 'index.html\ngame.js',
    git_diff: '+++ b/game.js\n+function initBoard() {}',
    test_results: '命令: node --test\n退出码: 0\n输出:\nAll 6 tests passed.',
    review_scope: '整个项目',
    round: '1',
    max_rounds: '3',
    initiator: '用户',
  };
  const merged = { ...defaultSamples, ...sampleVars };
  for (const sid of validStepIds) {
    if (!(`step.${sid}.output` in merged)) {
      merged[`step.${sid}.output`] = `（步骤 ${sid} 的示例输出）`;
    }
  }
  const check = inspectPromptTemplate(template, validStepIds);
  const rendered = renderTemplateString(template, merged);
  return {
    rendered,
    ...check,
  };
}

export interface PipelineValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  capabilities: PipelineCapabilities;
}

const VALID_PURPOSES = new Set<PipelinePurpose>([
  'code_dev',
  'roundtable',
  'code_review',
  'single_ai',
  'custom',
]);
const VALID_BINDING_MODES = new Set(['role', 'fixed']);
const VALID_ON_FAILURE = new Set(['fail', 'review_failed', 'continue']);

/**
 * Validates raw incoming pipeline payload fields BEFORE normalizePipelineConfig
 * so explicit invalid enums, wrong types, or invalid regexes are rejected instead of silently dropped.
 */
export function validateRawPipelineInput(raw: unknown): string[] {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return ['工作流请求体必须是有效的对象'];
  }
  const p = raw as Record<string, unknown>;
  if (p.purpose !== undefined) {
    if (typeof p.purpose !== 'string' || !VALID_PURPOSES.has(p.purpose as PipelinePurpose)) {
      errors.push(`工作流字段 purpose 值非法：「${String(p.purpose)}」`);
    }
  }
  for (const boolKey of ['readOnly', 'requiresDeliverableFiles', 'defaultAutoFinalFix'] as const) {
    if (p[boolKey] !== undefined && typeof p[boolKey] !== 'boolean') {
      errors.push(`工作流字段 ${boolKey} 必须是布尔值`);
    }
  }
  for (const strKey of ['defaultTestCommand', 'defaultFinalReviewerId'] as const) {
    if (p[strKey] !== undefined && typeof p[strKey] !== 'string') {
      errors.push(`工作流字段 ${strKey} 必须是字符串`);
    }
  }
  if (p.defaultMaxRounds !== undefined) {
    if (
      typeof p.defaultMaxRounds !== 'number' ||
      !Number.isInteger(p.defaultMaxRounds) ||
      p.defaultMaxRounds < 1 ||
      p.defaultMaxRounds > 10
    ) {
      errors.push('工作流默认最大轮次（defaultMaxRounds）必须为 1–10 的整数');
    }
  }
  if (p.defaultMaxFinalFixRounds !== undefined) {
    if (
      typeof p.defaultMaxFinalFixRounds !== 'number' ||
      !Number.isInteger(p.defaultMaxFinalFixRounds) ||
      p.defaultMaxFinalFixRounds < 0 ||
      p.defaultMaxFinalFixRounds > 5
    ) {
      errors.push('审计官自动收尾轮次（defaultMaxFinalFixRounds）必须为 0–5 的整数');
    }
  }
  if (p.defaultTimeoutSec !== undefined && p.defaultTimeoutSec !== null) {
    if (
      typeof p.defaultTimeoutSec !== 'number' ||
      !Number.isInteger(p.defaultTimeoutSec) ||
      p.defaultTimeoutSec < 10 ||
      p.defaultTimeoutSec > 3600
    ) {
      errors.push('工作流默认超时时间（defaultTimeoutSec）必须为 10–3600 的整数，或 null（继承全局）');
    }
  }

  if (p.steps !== undefined) {
    if (!Array.isArray(p.steps)) {
      errors.push('工作流字段 steps 必须是数组');
    } else {
      p.steps.forEach((rawStep, idx) => {
        if (!rawStep || typeof rawStep !== 'object' || Array.isArray(rawStep)) {
          errors.push(`第 ${idx + 1} 个步骤必须是对象`);
          return;
        }
        const s = rawStep as Record<string, unknown>;
        const label =
          (typeof s.name === 'string' && s.name.trim()) ||
          (typeof s.id === 'string' && s.id.trim()) ||
          `第 ${idx + 1} 步`;
        if (s.bindingMode !== undefined) {
          if (typeof s.bindingMode !== 'string' || !VALID_BINDING_MODES.has(s.bindingMode)) {
            errors.push(
              `步骤「${label}」字段 bindingMode 值非法：「${String(s.bindingMode)}」（仅允许省略表示 legacy，或显式指定 "role" / "fixed"）`
            );
          }
        }
        if (s.onFailure !== undefined) {
          if (typeof s.onFailure !== 'string' || !VALID_ON_FAILURE.has(s.onFailure)) {
            errors.push(
              `步骤「${label}」字段 onFailure 值非法或当前不支持：「${String(s.onFailure)}」（仅允许 "fail" / "review_failed" / "continue"）`
            );
          }
        }
        for (const boolKey of ['readOnly', 'strictReadOnly'] as const) {
          if (s[boolKey] !== undefined && typeof s[boolKey] !== 'boolean') {
            errors.push(`步骤「${label}」字段 ${boolKey} 必须是布尔值`);
          }
        }
        for (const strKey of [
          'id',
          'name',
          'agentId',
          'roleSlot',
          'promptTemplate',
          'modelOverride',
          'reasoningEffortOverride',
          'systemPromptOverride',
          'testCommand',
          'loopTargetStepId',
        ] as const) {
          if (s[strKey] !== undefined && typeof s[strKey] !== 'string') {
            errors.push(`步骤「${label}」字段 ${strKey} 必须是字符串`);
          }
        }
        for (const rxKey of ['approvePattern', 'rejectPattern'] as const) {
          if (s[rxKey] !== undefined) {
            if (typeof s[rxKey] !== 'string') {
              errors.push(`步骤「${label}」字段 ${rxKey} 必须是字符串`);
            } else if ((s[rxKey] as string).length > 0) {
              try {
                new RegExp(s[rxKey] as string);
              } catch (err) {
                errors.push(
                  `步骤「${label}」字段 ${rxKey} 不是合法正则表达式：${err instanceof Error ? err.message : String(err)}`
                );
              }
            }
          }
        }
        if (s.timeoutSec !== undefined) {
          if (
            typeof s.timeoutSec !== 'number' ||
            !Number.isInteger(s.timeoutSec) ||
            s.timeoutSec < 10 ||
            s.timeoutSec > 3600
          ) {
            errors.push(`步骤「${label}」字段 timeoutSec 必须为 10–3600 的整数`);
          }
        }
        if (s.maxRounds !== undefined) {
          if (
            typeof s.maxRounds !== 'number' ||
            !Number.isInteger(s.maxRounds) ||
            s.maxRounds < 1 ||
            s.maxRounds > 10
          ) {
            errors.push(`步骤「${label}」字段 maxRounds 必须为 1–10 的整数`);
          }
        }
        if (s.auditFormatRetryLimit !== undefined) {
          if (
            typeof s.auditFormatRetryLimit !== 'number' ||
            !Number.isInteger(s.auditFormatRetryLimit) ||
            s.auditFormatRetryLimit < 0 ||
            s.auditFormatRetryLimit > 10
          ) {
            errors.push(`步骤「${label}」字段 auditFormatRetryLimit 必须为 0–10 的整数`);
          }
        }
      });
    }
  }
  return errors;
}

export function validatePipelineDefinition(
  pipeline: PipelineConfig,
  agents: AgentConfig[],
  options?: { allowMissingAgents?: boolean; validatePromptVars?: boolean }
): PipelineValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const caps = computePipelineCapabilities(pipeline);

  if (!pipeline.id || !pipeline.id.trim()) {
    errors.push('工作流 ID 不能为空');
  } else if (!/^[a-zA-Z0-9_-]{2,64}$/.test(pipeline.id.trim())) {
    errors.push('工作流 ID 只能包含字母、数字、下划线或连字符（2–64 位）');
  }

  if (!pipeline.name || !pipeline.name.trim()) {
    errors.push('工作流名称不能为空');
  }

  const steps = Array.isArray(pipeline.steps) ? pipeline.steps : [];
  if (steps.length === 0) {
    errors.push('工作流至少需要包含 1 个执行步骤');
  }

  const seenIds = new Set<string>();
  const stepIndexById = new Map<string, number>();
  const agentMap = new Map(agents.map((a) => [a.id, a]));
  const stepIds = steps.map((s) => (s.id || '').trim()).filter(Boolean);

  steps.forEach((step, idx) => {
    const sid = (step.id || '').trim();
    const sname = (step.name || sid || `第 ${idx + 1} 步`).trim();
    if (!sid) {
      errors.push(`第 ${idx + 1} 个步骤缺少步骤 ID`);
    } else if (seenIds.has(sid)) {
      errors.push(`存在重复的步骤 ID：「${sid}」`);
    } else {
      seenIds.add(sid);
      stepIndexById.set(sid, idx);
    }

    const rawType = String(step.stepType || '');
    const isHumanGate = rawType === 'human_gate';
    const isDagControl =
      rawType === 'condition' || rawType === 'parallel_fork' || rawType === 'parallel_join';
    if (
      rawType !== 'work' &&
      rawType !== 'audit' &&
      rawType !== 'notify' &&
      !isHumanGate &&
      !isDagControl
    ) {
      errors.push(`步骤「${sname}」使用了未知的节点类型「${rawType}」。`);
    }
    if (rawType !== 'audit' && !isHumanGate && step.loopTargetStepId?.trim()) {
      errors.push(`步骤「${sname}」（${rawType}）不允许配置退回目标「${step.loopTargetStepId.trim()}」`);
    }

    if (isDagControl) {
      // Structural DAG control nodes do not require an AI agent
    } else if (isHumanGate) {
      if (step.onFailure === 'continue') {
        errors.push(`人工审批节点「${sname}」（human_gate）不允许配置为失败后继续放行（onFailure: continue）`);
      }
      if (step.strictReadOnly === true) {
        errors.push(`人工审批节点「${sname}」（human_gate）不允许标记 strictReadOnly: true`);
      }
      if (step.promptTemplate && step.promptTemplate.trim() && options?.validatePromptVars !== false) {
        const tplCheck = inspectPromptTemplate(step.promptTemplate, stepIds);
        if (tplCheck.unknownVariables.length > 0) {
          errors.push(
            `步骤「${sname}」的提示词包含未知变量：${tplCheck.unknownVariables.map((v) => `{{${v}}}`).join('、')}`
          );
        }
      }
    } else {
      if (step.bindingMode === 'role') {
        // Role-inheriting node: agentId is only a legacy residue, resolved at run time via the 4-layer chain
        const slot = (step.roleSlot || step.id || '').trim();
        if (!slot) {
          errors.push(`步骤「${sname}」声明继承角色默认，但未指定角色槽位`);
        } else {
          const tplAgent = pipeline.defaultRoles?.[slot]?.trim();
          if (tplAgent && !options?.allowMissingAgents && !agentMap.has(tplAgent)) {
            errors.push(`工作流模板默认角色「${slot}」指定的 AI 成员「${tplAgent}」不存在或已被删除`);
          }
        }
      } else if (!step.agentId || !step.agentId.trim()) {
        errors.push(`步骤「${sname}」未选择执行 AI 成员`);
      } else if (!options?.allowMissingAgents && !agentMap.has(step.agentId.trim())) {
        errors.push(`步骤「${sname}」指定的 AI 成员「${step.agentId}」不存在或已被删除`);
      }

      if (!step.promptTemplate || !step.promptTemplate.trim()) {
        errors.push(`步骤「${sname}」的提示词模板不能为空`);
      } else if (options?.validatePromptVars !== false) {
        const tplCheck = inspectPromptTemplate(step.promptTemplate, stepIds);
        if (tplCheck.unknownVariables.length > 0) {
          errors.push(
            `步骤「${sname}」的提示词包含未知变量：${tplCheck.unknownVariables.map((v) => `{{${v}}}`).join('、')}`
          );
        }
        if (tplCheck.warnings.length > 0) {
          for (const w of tplCheck.warnings) {
            if (w.includes('不匹配')) {
              errors.push(`步骤「${sname}」：${w}`);
            } else {
              warnings.push(`步骤「${sname}」：${w}`);
            }
          }
        }
      }
    }

    if (typeof step.timeoutSec === 'number') {
      if (!Number.isInteger(step.timeoutSec) || step.timeoutSec < 10 || step.timeoutSec > 3600) {
        errors.push(`步骤「${sname}」单步超时必须为 10–3600 秒的整数`);
      }
    }

    if (step.stepType === 'audit' && step.onFailure === 'continue') {
      errors.push(`审计步骤「${sname}」不允许配置为失败后继续放行（onFailure: continue）`);
    }
  });

  // Loop topology checks (P2.1-B2: audit + human_gate back-edges share a single total budget 1..10)
  const loopSteps = steps.filter(
    (s) => typeof s.loopTargetStepId === 'string' && s.loopTargetStepId.trim().length > 0
  );
  let sharedBudget: number | undefined;
  for (const ls of loopSteps) {
    const targetId = ls.loopTargetStepId!.trim();
    const targetIdx = stepIndexById.get(targetId);
    const curIdx = stepIndexById.get((ls.id || '').trim());
    if (targetIdx === undefined) {
      errors.push(`步骤「${ls.name}」的返工目标步骤「${targetId}」不存在`);
    } else if (curIdx !== undefined && targetIdx > curIdx) {
      errors.push(`步骤「${ls.name}」的返工目标「${targetId}」不能指向后续步骤`);
    } else if (ls.stepType === 'human_gate' && curIdx !== undefined && targetIdx === curIdx) {
      errors.push(`人工审批节点「${ls.name}」的返工目标不能指向自身`);
    }
    const loopMax = ls.maxRounds ?? pipeline.defaultMaxRounds;
    if (typeof loopMax !== 'number' || !Number.isInteger(loopMax) || loopMax < 1 || loopMax > 10) {
      errors.push(`包含循环返工的工作流必须设置 1–10 的整数轮次上限（禁止无上限死循环）`);
    } else if (sharedBudget !== undefined && sharedBudget !== loopMax) {
      errors.push(`多条退回回路的轮次上限冲突（${sharedBudget} vs ${loopMax}），P2.1-B2 仅支持统一总轮次预算（1–10）`);
    } else {
      sharedBudget = loopMax;
    }
  }

  if (pipeline.defaultMaxRounds !== undefined) {
    if (
      !Number.isInteger(pipeline.defaultMaxRounds) ||
      pipeline.defaultMaxRounds < 1 ||
      pipeline.defaultMaxRounds > 10
    ) {
      errors.push('工作流默认最大轮次必须为 1–10 的整数');
    }
  }
  if (pipeline.defaultMaxFinalFixRounds !== undefined) {
    if (
      !Number.isInteger(pipeline.defaultMaxFinalFixRounds) ||
      pipeline.defaultMaxFinalFixRounds < 0 ||
      pipeline.defaultMaxFinalFixRounds > 5
    ) {
      errors.push('审计官自动收尾轮次必须为 0–5 的整数');
    }
  }
  if (pipeline.defaultTimeoutSec !== undefined) {
    if (
      !Number.isInteger(pipeline.defaultTimeoutSec) ||
      pipeline.defaultTimeoutSec < 10 ||
      pipeline.defaultTimeoutSec > 3600
    ) {
      errors.push('工作流默认超时时间必须为 10–3600 秒的整数');
    }
  }

  // Strict read-only guardrails
  if (caps.readOnly) {
    if (pipeline.defaultAutoFinalFix === true) {
      errors.push('只读工作流禁止开启「审计官接管写入修改收尾」');
    }
    if (pipeline.defaultTestCommand?.trim() || steps.some((s) => Boolean(s.testCommand?.trim()))) {
      errors.push('严格只读工作流禁止配置可能修改工作区的自动化测试命令');
    }
    for (const s of steps) {
      const ag = s.bindingMode === 'role' ? undefined : agentMap.get(s.agentId?.trim() || '');
      if (ag) {
        const ro = evaluateAgentReadOnlyCapability(ag);
        if (!ro.canEnforceReadOnly) {
          errors.push(
            `只读工作流中的步骤「${s.name}」选用了不支持强制只读保护的成员「${ag.name}」（${ro.label}）`
          );
        }
      }
    }
  }

  // P2.1-B1: if graph is attached, verify topological compilation and semantic equivalence with steps
  if (pipeline.graph !== undefined) {
    const graphRes = compileWorkflowGraphToSteps(pipeline.graph, {
      defaultMaxRounds: pipeline.defaultMaxRounds,
    });
    if (!graphRes.valid) {
      for (const e of graphRes.errors) {
        if (!errors.includes(e)) errors.push(e);
      }
    } else if (steps.length > 0) {
      const eq = arePipelineStepsSemanticallyEqual(graphRes.steps, steps, {
        defaultMaxRounds: pipeline.defaultMaxRounds,
      });
      if (!eq.equal) {
        for (const d of eq.diffs) {
          errors.push(`graph 与 steps 语义冲突：${d}`);
        }
      }
    }
    for (const w of graphRes.warnings) warnings.push(w);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    capabilities: caps,
  };
}

export function sanitizeCredentialRef(agent: AgentConfig): string {
  if (agent.adapter === 'api') {
    const provider = agent.config.apiProviderId || agent.config.apiFormat || 'openai';
    const hasKey = Boolean(agent.config.apiKey?.trim() || agent.config.hasApiKey);
    return hasKey ? `api_key:${provider}:configured` : `api_key:${provider}:none`;
  }
  if (agent.adapter === 'cli') {
    if (agent.config.cliPreset === 'codex') return 'cli:codex_local_auth';
    if (agent.config.cliPreset === 'dsh') {
      return `cli:dsh_${agent.config.dshProvider || 'deepseek-account'}`;
    }
    return 'cli:local_env';
  }
  return `adapter:${agent.adapter}`;
}

export function buildPipelineRunSnapshot(params: {
  pipeline: PipelineConfig;
  resolvedSteps: PipelineStep[];
  agents: AgentConfig[];
  capabilities: PipelineCapabilities;
  policy: PipelineRunSnapshot['policy'];
  resolvedBindings?: ResolvedStepBinding[];
  stepOverrides?: Record<string, { modelOverride?: string }>;
}): PipelineRunSnapshot {
  const agentMap = new Map(params.agents.map((a) => [a.id, a]));
  const resolvedByStep = new Map((params.resolvedBindings || []).map((b) => [b.stepId, b]));
  const knownSecrets = params.agents
    .map((a) => a.config.apiKey)
    .filter((k): k is string => Boolean(k && k.trim()));

  const makeBinding = (ag: AgentConfig, step?: PipelineStep): SnapshotAgentBinding => {
    const stepModel = step?.modelOverride?.trim();
    const agentModel = ag.config.model?.trim() || ag.config.cliModel?.trim() || undefined;
    const effectiveModel = stepModel || agentModel || undefined;
    const taskModelOverride = step ? params.stepOverrides?.[step.id]?.modelOverride?.trim() : undefined;
    const modelSourceLayer: ModelResolutionSource = taskModelOverride
      ? 'task_step_override'
      : stepModel
        ? 'workflow_node'
        : agentModel
          ? 'agent_config'
          : 'unspecified';
    const effectiveReasoningEffort =
      step?.reasoningEffortOverride?.trim() ||
      ag.config.reasoningEffort?.trim() ||
      ag.config.codexReasoningEffort?.trim() ||
      ag.config.dshReasoningEffort?.trim() ||
      undefined;
    const rawSysPrompt = step?.systemPromptOverride?.trim() || ag.systemPrompt?.trim() || '';
    const effectiveSystemPrompt = rawSysPrompt ? redactSecrets(rawSysPrompt, knownSecrets) : undefined;
    const ro = evaluateAgentReadOnlyCapability(ag);
    const wr = evaluateAgentWriteCapability(ag);
    const resolved = step ? resolvedByStep.get(step.id) : undefined;
    return {
      stepId: step?.id,
      stepName: step?.name,
      agentId: ag.id,
      agentName: ag.name,
      role: ag.role,
      adapter: ag.adapter,
      cliPreset: ag.config.cliPreset,
      providerId: ag.config.apiProviderId || ag.config.dshProvider || ag.config.apiFormat,
      effectiveModel,
      effectiveReasoningEffort,
      effectiveSystemPrompt,
      readOnlyCapability: ro.capability,
      credentialRef: sanitizeCredentialRef(ag),
      bindingMode: resolved?.bindingMode,
      roleSlot: resolved?.roleSlot,
      bindingSource: resolved?.bindingSource,
      modelSourceLayer,
      hasExplicitModel: Boolean(effectiveModel),
      hasExplicitReasoningEffort: Boolean(effectiveReasoningEffort),
      hasExplicitSystemPrompt: true,
      readOnlyEnforced: resolved ? resolved.strictReadOnly : undefined,
      canWriteWorkspace: wr.canWriteWorkspace,
    };
  };

  // Record bindings per step (NO deduplication by agentId) so each node freezes its exact model/effort/systemPrompt
  const agentBindings: SnapshotAgentBinding[] = [];
  for (const step of params.resolvedSteps) {
    if (
      step.stepType === 'human_gate' ||
      step.stepType === 'condition' ||
      step.stepType === 'parallel_fork' ||
      step.stepType === 'parallel_join'
    ) {
      continue;
    }
    const ag = agentMap.get(step.agentId);
    if (!ag) continue;
    agentBindings.push(makeBinding(ag, step));
  }

  let finalReviewerBinding: SnapshotAgentBinding | undefined;
  const finalRevId = params.policy.finalReviewerAgentId?.trim();
  if (finalRevId) {
    const revAg = agentMap.get(finalRevId);
    if (revAg) {
      finalReviewerBinding = makeBinding(revAg, {
        id: 'final-audit',
        name: '独立最终复审',
        agentId: revAg.id,
        promptTemplate: '',
        stepType: 'audit',
        readOnly: true,
      });
    }
  }

  const sanitizeStep = (step: PipelineStep): PipelineStep => ({
    ...structuredClone(step),
    promptTemplate: redactSecrets(step.promptTemplate, knownSecrets),
    systemPromptOverride: step.systemPromptOverride
      ? redactSecrets(step.systemPromptOverride, knownSecrets)
      : undefined,
    testCommand: step.testCommand ? redactSecrets(step.testCommand, knownSecrets) : undefined,
  });

  return {
    snapshotVersion: 1,
    capturedAt: new Date().toISOString(),
    pipelineId: params.pipeline.id,
    pipelineName: params.pipeline.name,
    pipelineDescription: redactSecrets(params.pipeline.description || '', knownSecrets),
    pipelineVersion: params.pipeline.version ?? 1,
    pipelineRevision: params.pipeline.revision ?? 1,
    isBuiltin: isBuiltinPipeline(params.pipeline),
    basedOnPipelineId: params.pipeline.basedOnPipelineId,
    purpose: params.capabilities.purpose,
    capabilities: structuredClone(params.capabilities),
    steps: params.resolvedSteps.map(sanitizeStep),
    agentBindings,
    finalReviewerBinding,
    policy: {
      ...params.policy,
      testCommand: params.policy.testCommand
        ? redactSecrets(params.policy.testCommand, knownSecrets)
        : undefined,
    },
  };
}

export function getRunCapabilities(
  run: Pick<RunRecord, 'pipelineId' | 'collabMode' | 'pipelineSnapshot' | 'finalFixByAuditor'>,
  fallbackPipeline?: PipelineConfig
): PipelineCapabilities {
  if (run.pipelineSnapshot?.capabilities) {
    return run.pipelineSnapshot.capabilities;
  }
  if (fallbackPipeline) {
    return computePipelineCapabilities(fallbackPipeline);
  }
  if (run.collabMode === 'code_review' || run.pipelineId === 'code-review-only') {
    return {
      purpose: 'code_review',
      supportsReworkLoop: false,
      supportsAutoFinalFix: false,
      supportsRoundControl: false,
      readOnly: true,
      requiresDeliverableFiles: false,
      allowsTestCommand: false,
    };
  }
  if (run.collabMode === 'roundtable' || run.pipelineId === 'two-ai-dialogue') {
    return {
      purpose: 'roundtable',
      supportsReworkLoop: true,
      supportsAutoFinalFix: false,
      supportsRoundControl: true,
      readOnly: false,
      requiresDeliverableFiles: false,
      allowsTestCommand: false,
    };
  }
  if (
    run.collabMode === 'single_ai' ||
    run.pipelineId === 'direct-relay' ||
    run.pipelineId === 'direct-message'
  ) {
    return {
      purpose: 'single_ai',
      supportsReworkLoop: false,
      supportsAutoFinalFix: false,
      supportsRoundControl: false,
      readOnly: false,
      requiresDeliverableFiles: false,
      allowsTestCommand: true,
    };
  }
  return {
    purpose: 'code_dev',
    supportsReworkLoop: true,
    supportsAutoFinalFix: true,
    supportsRoundControl: true,
    readOnly: false,
    requiresDeliverableFiles: true,
    allowsTestCommand: true,
  };
}

export function getSnapshotAsPipeline(snapshot: PipelineRunSnapshot): PipelineConfig {
  return {
    id: snapshot.pipelineId,
    name: snapshot.pipelineName,
    description: snapshot.pipelineDescription,
    steps: structuredClone(snapshot.steps),
    schemaVersion: 2,
    version: snapshot.pipelineVersion,
    revision: snapshot.pipelineRevision,
    isBuiltin: snapshot.isBuiltin,
    basedOnPipelineId: snapshot.basedOnPipelineId,
    purpose: snapshot.purpose,
    requiresDeliverableFiles: snapshot.policy.requiresDeliverableFiles,
    readOnly: snapshot.policy.readOnly,
    defaultMaxRounds: snapshot.policy.maxRounds,
    defaultAutoFinalFix: snapshot.policy.finalFixByAuditor,
    defaultMaxFinalFixRounds: snapshot.policy.finalFixMaxRounds,
    defaultFinalReviewerId: snapshot.policy.finalReviewerAgentId,
    defaultTimeoutSec: snapshot.policy.timeoutSec,
    defaultTestCommand: snapshot.policy.testCommand,
    capabilities: structuredClone(snapshot.capabilities),
  };
}

export function createNodeExecutionId(): string {
  return `nexec_${crypto.randomBytes(6).toString('hex')}`;
}
