import { evaluateAgentReadOnlyCapability, evaluateAgentWriteCapability } from './diagnostics';
import { ValidationError } from './errors';
import { isBuiltinPipeline } from './pipeline-engine';
import type {
  AgentConfig,
  AppSettings,
  BindingResolutionSource,
  CollabMode,
  PipelineCapabilities,
  PipelineConfig,
  PipelineStep,
  ProjectRecord,
  RunRecord,
  StepRunOverride,
} from './types';

export const STANDARD_ROLES: Array<{ id: string; label: string }> = [
  { id: 'coordinator', label: '统筹师' },
  { id: 'architect', label: '架构师' },
  { id: 'developer', label: '开发工程师' },
  { id: 'auditor', label: '审计官' },
  { id: 'tester', label: '测试工程师' },
];

export function roleLabel(roleSlot: string | undefined): string {
  return STANDARD_ROLES.find((r) => r.id === roleSlot)?.label || roleSlot || '未命名角色';
}

export const BINDING_SOURCE_LABELS: Record<BindingResolutionSource, string> = {
  task_step_override: '本次任务·节点指定',
  task_step_override_legacy: '本次任务·按步骤指定',
  task_role_override: '本次任务·角色指定',
  workflow_node_fixed: '工作流节点固定成员',
  workflow_step_legacy: '工作流步骤成员（旧版）',
  workflow_template_role: '工作流模板默认角色',
  project_default_role: '项目默认角色',
  global_default_role: '全局默认角色',
  builtin_template_agent: '内置模板默认成员',
};

/**
 * Built-in template compatibility table. Keys are consulted (in order) in task-level
 * roleAssignments and in every default layer (template / project / global).
 */
const BUILTIN_STEP_ROLES: Record<
  string,
  { slot: string; keys: string[]; layerKeys: string[] }
> = {
  implement: { slot: 'developer', keys: ['developer'], layerKeys: ['developer'] },
  audit: { slot: 'auditor', keys: ['auditor'], layerKeys: ['auditor'] },
  'readonly-review': { slot: 'auditor', keys: ['reviewer', 'auditor'], layerKeys: ['reviewer', 'auditor'] },
  'turn-a': {
    slot: 'architect',
    keys: ['participant_a', 'architect', 'developer'],
    layerKeys: ['participant_a', 'developer', 'architect'],
  },
  'turn-b': { slot: 'auditor', keys: ['participant_b', 'auditor'], layerKeys: ['participant_b', 'auditor'] },
  // Task-level coordinator wins immediately; default layers keep the historical participant_b/auditor chain first
  // so an out-of-the-box install never redirects the summary step to a non-CLI coordinator.
  'roundtable-summary': {
    slot: 'coordinator',
    keys: ['coordinator', 'participant_b', 'auditor'],
    layerKeys: ['participant_b', 'auditor', 'coordinator'],
  },
  relay: { slot: 'developer', keys: ['single', 'developer'], layerKeys: ['single', 'developer'] },
};

function pickTaskRoleKey(
  roles: Record<string, string>,
  info: { keys: string[] },
  stepId: string,
  pipeline: PipelineConfig,
  targetAgentOverride: string | undefined
): { agentId: string; key: string } | undefined {
  const target = clean(targetAgentOverride);
  const useTarget = stepId === 'relay' && pipeline.steps.length === 1 && Boolean(target);
  for (const k of info.keys) {
    if (useTarget && k === 'developer') {
      return { agentId: target, key: 'targetAgentOverride' };
    }
    const v = clean(roles[k]);
    if (v) return { agentId: v, key: k };
  }
  if (useTarget) return { agentId: target, key: 'targetAgentOverride' };
  return undefined;
}

export function getBuiltinStepRoleInfo(stepId: string): { slot: string; keys: string[] } | undefined {
  return BUILTIN_STEP_ROLES[stepId];
}

export interface ResolvedStepBinding {
  stepId: string;
  stepName: string;
  stepType: PipelineStep['stepType'];
  bindingMode: 'role' | 'fixed' | 'legacy';
  roleSlot?: string;
  agentId: string;
  agent: AgentConfig;
  bindingSource: BindingResolutionSource;
  strictReadOnly: boolean;
}

export interface ResolveBindingsParams {
  pipeline: PipelineConfig;
  agents: AgentConfig[];
  project?: ProjectRecord;
  settings: Pick<AppSettings, 'defaultRoles'>;
  roleAssignments?: Record<string, string>;
  stepOverrides?: Record<string, StepRunOverride>;
  targetAgentOverride?: string;
  collabMode?: CollabMode;
  caps?: PipelineCapabilities;
}

function clean(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

export function isStrictReadOnlyStep(
  pipeline: Pick<PipelineConfig, 'id' | 'isBuiltin'>,
  step: PipelineStep,
  caps?: PipelineCapabilities,
  collabMode?: CollabMode
): boolean {
  const builtin = isBuiltinPipeline(pipeline);
  return Boolean(
    caps?.readOnly ||
      (builtin && collabMode === 'code_review') ||
      step.readOnly === true ||
      step.strictReadOnly === true ||
      (builtin && step.id === 'readonly-review')
  );
}

function layerLabelForMissing(source: BindingResolutionSource): string {
  return BINDING_SOURCE_LABELS[source] || source;
}

function requireAgent(
  agents: AgentConfig[],
  agentId: string,
  step: PipelineStep,
  source: BindingResolutionSource,
  keyDesc: string
): AgentConfig {
  const found = agents.find((a) => a.id === agentId);
  if (!found) {
    throw new ValidationError(
      `节点「${step.name || step.id}」的成员「${agentId}」不存在或已被删除（来源：${layerLabelForMissing(source)}，配置项：${keyDesc}）。系统已禁止静默换人，请在对应配置层更换成员后重试。`,
      400
    );
  }
  return found;
}

function pickFromMap(
  map: Record<string, string> | undefined,
  keys: string[]
): { agentId: string; key: string } | undefined {
  if (!map) return undefined;
  for (const k of keys) {
    const v = clean(map[k]);
    if (v) return { agentId: v, key: k };
  }
  return undefined;
}

export function resolveStepBinding(params: ResolveBindingsParams, step: PipelineStep): ResolvedStepBinding {
  const { pipeline, agents, project, settings } = params;
  const builtin = isBuiltinPipeline(pipeline);
  const stepOverrideAgent = clean(params.stepOverrides?.[step.id]?.agentId);
  const roles = params.roleAssignments || {};
  const mode: 'role' | 'fixed' | 'legacy' =
    step.bindingMode === 'role' ? 'role' : step.bindingMode === 'fixed' ? 'fixed' : 'legacy';
  const strict = isStrictReadOnlyStep(pipeline, step, params.caps, params.collabMode);

  const finish = (
    agentId: string,
    source: BindingResolutionSource,
    keyDesc: string,
    roleSlot?: string
  ): ResolvedStepBinding => {
    const agent = requireAgent(agents, agentId, step, source, keyDesc);
    if (strict) {
      const ro = evaluateAgentReadOnlyCapability(agent);
      if (!ro.canEnforceReadOnly) {
        throw new ValidationError(
          `只读节点「${step.name || step.id}」选用了不支持强制只读保护的成员「${agent.name}」（${ro.label}），已拒绝启动（来源：${layerLabelForMissing(source)}）。`,
          400
        );
      }
    }
    return {
      stepId: step.id,
      stepName: step.name,
      stepType: step.stepType,
      bindingMode: mode,
      roleSlot,
      agentId,
      agent,
      bindingSource: source,
      strictReadOnly: strict,
    };
  };

  if (mode === 'fixed') {
    if (stepOverrideAgent) return finish(stepOverrideAgent, 'task_step_override', `stepOverrides.${step.id}.agentId`);
    const fixed = clean(step.agentId);
    if (!fixed) {
      throw new ValidationError(`节点「${step.name || step.id}」声明为固定成员，但未指定成员。`, 400);
    }
    return finish(fixed, 'workflow_node_fixed', `step.agentId`);
  }

  if (mode === 'legacy') {
    if (stepOverrideAgent) return finish(stepOverrideAgent, 'task_step_override', `stepOverrides.${step.id}.agentId`);
    if (clean(roles[step.id])) {
      return finish(clean(roles[step.id]), 'task_step_override_legacy', `roleAssignments.${step.id}`);
    }
    if (builtin) {
      const info = BUILTIN_STEP_ROLES[step.id];
      if (info) {
        const hit = pickTaskRoleKey(roles, info, step.id, pipeline, params.targetAgentOverride);
        if (hit) return finish(hit.agentId, 'task_role_override', `roleAssignments.${hit.key}`, info.slot);
      }
    }
    const legacyAgent = clean(step.agentId);
    if (legacyAgent) return finish(legacyAgent, 'workflow_step_legacy', 'step.agentId');
    if (builtin) {
      const info = BUILTIN_STEP_ROLES[step.id];
      if (info) {
        const p = pickFromMap(project?.defaultRoles, info.layerKeys);
        if (p) return finish(p.agentId, 'project_default_role', `project.defaultRoles.${p.key}`, info.slot);
        const g = pickFromMap(settings.defaultRoles, info.layerKeys);
        if (g) return finish(g.agentId, 'global_default_role', `settings.defaultRoles.${g.key}`, info.slot);
      }
    }
    throw new ValidationError(`节点「${step.name || step.id}」未指定执行成员。`, 400);
  }

  // role mode
  const roleSlot = clean(step.roleSlot) || step.id;
  const builtinInfo = builtin ? BUILTIN_STEP_ROLES[step.id] : undefined;
  const layerKeys: string[] = builtinInfo
    ? Array.from(new Set([...builtinInfo.layerKeys, roleSlot]))
    : [roleSlot];

  if (stepOverrideAgent) return finish(stepOverrideAgent, 'task_step_override', `stepOverrides.${step.id}.agentId`, roleSlot);
  const stepKeyHit = builtinInfo && clean(roles[step.id]) ? { agentId: clean(roles[step.id]), key: step.id } : undefined;
  const t = stepKeyHit
    || (builtinInfo
      ? pickTaskRoleKey(roles, builtinInfo, step.id, pipeline, params.targetAgentOverride)
      : pickFromMap(roles, [roleSlot]));
  if (t) return finish(t.agentId, 'task_role_override', t.key === 'targetAgentOverride' ? 'targetAgentOverride' : `roleAssignments.${t.key}`, roleSlot);
  const tpl = pickFromMap(pipeline.defaultRoles, layerKeys);
  if (tpl) return finish(tpl.agentId, 'workflow_template_role', `pipeline.defaultRoles.${tpl.key}`, roleSlot);
  const p = pickFromMap(project?.defaultRoles, layerKeys);
  if (p) return finish(p.agentId, 'project_default_role', `project.defaultRoles.${p.key}`, roleSlot);
  const g = pickFromMap(settings.defaultRoles, layerKeys);
  if (g) return finish(g.agentId, 'global_default_role', `settings.defaultRoles.${g.key}`, roleSlot);
  throw new ValidationError(
    `节点「${step.name || step.id}」绑定的角色「${roleLabel(roleSlot)}」尚未指派 AI 成员，请在本次任务、工作流模板、项目或全局角色默认中完成配置。`,
    400
  );
}

export function resolvePipelineStepBindings(params: ResolveBindingsParams): ResolvedStepBinding[] {
  return params.pipeline.steps.map((s) => resolveStepBinding(params, s));
}

/** Non-throwing variant for UI previews. */
export function previewPipelineStepBindings(params: ResolveBindingsParams): Array<{
  stepId: string;
  stepName: string;
  stepType: string;
  bindingMode: 'role' | 'fixed' | 'legacy';
  roleSlot?: string;
  agentId?: string;
  agentName?: string;
  adapter?: string;
  bindingSource?: BindingResolutionSource;
  bindingSourceLabel?: string;
  strictReadOnly: boolean;
  readOnlyLabel?: string;
  canEnforceReadOnly?: boolean;
  canWriteWorkspace?: boolean;
  error?: string;
}> {
  return params.pipeline.steps.map((step) => {
    const mode: 'role' | 'fixed' | 'legacy' =
      step.bindingMode === 'role' ? 'role' : step.bindingMode === 'fixed' ? 'fixed' : 'legacy';
    const strict = isStrictReadOnlyStep(params.pipeline, step, params.caps, params.collabMode);
    try {
      const b = resolveStepBinding(params, step);
      const ro = evaluateAgentReadOnlyCapability(b.agent);
      const wr = evaluateAgentWriteCapability(b.agent);
      return {
        stepId: step.id,
        stepName: step.name,
        stepType: step.stepType,
        bindingMode: mode,
        roleSlot: b.roleSlot,
        agentId: b.agentId,
        agentName: b.agent.name,
        adapter: b.agent.adapter,
        bindingSource: b.bindingSource,
        bindingSourceLabel: BINDING_SOURCE_LABELS[b.bindingSource],
        strictReadOnly: strict,
        readOnlyLabel: ro.label,
        canEnforceReadOnly: ro.canEnforceReadOnly,
        canWriteWorkspace: wr.canWriteWorkspace,
      };
    } catch (err) {
      return {
        stepId: step.id,
        stepName: step.name,
        stepType: step.stepType,
        bindingMode: mode,
        roleSlot: step.roleSlot,
        strictReadOnly: strict,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });
}

// ---------------------------------------------------------------------------
// Side-path resolvers (takeover / final reviewer / summarizer)
// ---------------------------------------------------------------------------

function projectOf(
  getProject: (id: string) => ProjectRecord | undefined,
  run: RunRecord
): ProjectRecord | undefined {
  return run.projectId ? getProject(run.projectId) : undefined;
}

export function resolveTakeoverAuditorId(params: {
  run: RunRecord;
  explicitAuditorAgentId?: string;
  getAgent: (id: string) => AgentConfig | undefined;
  getProject: (id: string) => ProjectRecord | undefined;
  settings: Pick<AppSettings, 'defaultRoles'>;
}): string {
  const { run } = params;
  const explicit = clean(params.explicitAuditorAgentId);
  if (explicit) {
    if (!params.getAgent(explicit)) {
      throw new ValidationError(`指定的审计官成员「${explicit}」不存在或已被删除，系统不会静默换人。`, 400);
    }
    return explicit;
  }
  const snapAudit = [...(run.pipelineSnapshot?.steps || [])].reverse().find((s) => s.stepType === 'audit');
  if (snapAudit) {
    const binding = run.pipelineSnapshot?.agentBindings?.find((b) => b.stepId === snapAudit.id);
    const id = clean(binding?.agentId) || clean(snapAudit.agentId);
    if (id) return id;
  }
  const lastAuditMsg = [...(run.messages || [])].reverse().find((m) => m.role === 'audit');
  if (clean(lastAuditMsg?.fromAgentId) && lastAuditMsg!.fromAgentId !== 'human') {
    return lastAuditMsg!.fromAgentId;
  }
  const project = projectOf(params.getProject, run);
  for (const [layer, map] of [
    ['项目默认', project?.defaultRoles],
    ['全局默认', params.settings.defaultRoles],
  ] as const) {
    const id = clean(map?.auditor);
    if (id) {
      if (!params.getAgent(id)) {
        throw new ValidationError(`${layer}审计官「${id}」不存在或已被删除，系统不会静默换人。`, 400);
      }
      return id;
    }
  }
  throw new ValidationError(
    '当前任务未绑定可用的审计官成员，请在接管时显式指定审计官或先配置默认审计官成员。',
    400
  );
}

export function assertTakeoverWriteCapable(agent: AgentConfig): void {
  const wr = evaluateAgentWriteCapability(agent);
  if (!wr.canWriteWorkspace) {
    throw new ValidationError(
      `审计官接管需要本地工作区写入能力，成员「${agent.name}」当前通道（${agent.adapter}）${wr.label}，无法直接修复文件。请改选 CLI 成员。`,
      400
    );
  }
}

export function resolveSummarizerAgentId(params: {
  run: RunRecord;
  explicitSummarizerAgentId?: string;
  getAgent: (id: string) => AgentConfig | undefined;
  getProject: (id: string) => ProjectRecord | undefined;
  settings: Pick<AppSettings, 'defaultRoles'>;
}): string {
  const { run } = params;
  const explicit = clean(params.explicitSummarizerAgentId);
  if (explicit) {
    if (!params.getAgent(explicit)) {
      throw new ValidationError(`指定的总结成员「${explicit}」不存在或已被删除，系统不会静默换人。`, 400);
    }
    return explicit;
  }
  const bindings = run.pipelineSnapshot?.agentBindings || [];
  const byRole = (slot: string) =>
    bindings.find((b) => {
      if (!params.getAgent(b.agentId)) return false;
      if (b.roleSlot === slot) return true;
      if (slot === 'auditor') {
        const st = run.pipelineSnapshot?.steps?.find((s) => s.id === b.stepId);
        return st?.stepType === 'audit';
      }
      return false;
    });
  const hit = byRole('coordinator') || byRole('auditor');
  if (hit) return hit.agentId;
  const project = projectOf(params.getProject, run);
  for (const key of ['coordinator', 'auditor']) {
    for (const [layer, map] of [
      ['项目默认', project?.defaultRoles],
      ['全局默认', params.settings.defaultRoles],
    ] as const) {
      const id = clean(map?.[key]);
      if (id) {
        if (!params.getAgent(id)) {
          throw new ValidationError(`${layer}${roleLabel(key)}「${id}」不存在或已被删除，系统不会静默换人。`, 400);
        }
        return id;
      }
    }
  }
  const firstFrozen = bindings.find((b) => params.getAgent(b.agentId));
  if (firstFrozen) return firstFrozen.agentId;
  throw new ValidationError(
    '未找到可用的协作总结成员，请在调用时显式指定 summarizerAgentId 或配置项目/全局默认统筹师。',
    400
  );
}
