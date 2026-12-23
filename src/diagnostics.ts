import type {
  AgentConfig,
  ClassifiedError,
  CodeReviewIssue,
  CollabMode,
  ErrorCategory,
  ReadOnlyCapability,
  RecoveryActionId,
  RunLogEntry,
  RunRecord,
} from './types';

export function evaluateAgentReadOnlyCapability(agent: AgentConfig): {
  capability: ReadOnlyCapability;
  label: string;
  canEnforceReadOnly: boolean;
} {
  if (agent.adapter === 'cli' && agent.config.cliPreset === 'codex') {
    return {
      capability: 'sandbox',
      label: '强制只读沙箱保护',
      canEnforceReadOnly: true,
    };
  }
  if (agent.adapter === 'cli' && agent.config.cliPreset === 'claude') {
    return {
      capability: 'sandbox',
      label: 'Claude Code Plan 只读模式 (--permission-mode plan)',
      canEnforceReadOnly: true,
    };
  }
  if (agent.adapter === 'api' && agent.config.allowWorkspaceWrite === true) {
    return {
      capability: 'sandbox',
      label: 'API 受控只读保护（只读阶段禁用文件写入工具）',
      canEnforceReadOnly: true,
    };
  }
  if (
    agent.adapter === 'api' ||
    agent.adapter === 'web_bridge' ||
    agent.adapter === 'clipboard_relay'
  ) {
    return {
      capability: 'no_fs_access',
      label: '纯文本通道（无本地文件写入权限）',
      canEnforceReadOnly: true,
    };
  }
  return {
    capability: 'unsupported',
    label: '无强制只读沙箱（具备本地写入风险）',
    canEnforceReadOnly: false,
  };
}

export function evaluateAgentWriteCapability(agent: AgentConfig): {
  canWriteWorkspace: boolean;
  label: string;
} {
  if (agent.adapter === 'cli') {
    return { canWriteWorkspace: true, label: '支持本地工作区读写（CLI）' };
  }
  if (agent.adapter === 'api' && agent.config.allowWorkspaceWrite === true) {
    return { canWriteWorkspace: true, label: '已手动授权本地工作区写入（API 文件工具）' };
  }
  return { canWriteWorkspace: false, label: '无本地工作区直接写入能力' };
}

export function generateConciseTitle(input: string, fallback = '未命名协作任务'): string {
  const cleaned = (input || '')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.replace(/^[#>*\-\s]+/, '').trim())
    .find((line) => line.length > 0);

  if (!cleaned) return fallback;

  const firstSentence = cleaned.split(/[。！？!?\n]/)[0]?.trim() || cleaned;
  const normalized = firstSentence.replace(/\s+/g, ' ').trim();
  if (!normalized) return fallback;
  return normalized.length > 36 ? `${normalized.slice(0, 36)}…` : normalized;
}

export function inferCollabMode(pipelineId: string): CollabMode {
  if (pipelineId === 'dev-audit-loop') return 'auto_dev_audit';
  if (pipelineId === 'two-ai-dialogue') return 'roundtable';
  if (pipelineId === 'direct-relay' || pipelineId === 'direct-message') return 'single_ai';
  if (pipelineId === 'code-review-only') return 'code_review';
  return 'custom_workflow';
}

export function formatDurationChinese(ms: number): string {
  const safeMs = Number.isFinite(ms) && ms > 0 ? ms : 0;
  const totalSec = Math.round(safeMs / 1000);
  if (totalSec < 60) {
    return `${totalSec} 秒`;
  }
  if (totalSec < 3600) {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${mins} 分 ${String(secs).padStart(2, '0')} 秒`;
  }
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${hours} 小时 ${mins} 分 ${String(secs).padStart(2, '0')} 秒`;
}

function formatTimeoutWaitChinese(sec: number): string {
  if (sec % 60 === 0 && sec >= 60) {
    return `${sec / 60} 分钟`;
  }
  if (sec > 60) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m} 分 ${s} 秒`;
  }
  return `${sec} 秒`;
}

export function getStageBaseNameChinese(stepId: string): string {
  switch (stepId) {
    case 'implement':
      return 'AI 开发';
    case 'audit':
      return 'AI 审计';
    case 'auditor-fix':
      return '审计官接管修复';
    case 'final-audit':
      return '独立最终复审';
    case 'readonly-review':
      return '只读代码审查';
    case 'turn-a':
      return '圆桌讨论（第 1 发言）';
    case 'turn-b':
      return '圆桌讨论（互评总结）';
    case 'relay':
    case 'direct':
      return '单 AI 执行';
    default:
      return stepId ? `阶段 ${stepId}` : '任务执行';
  }
}

export function getStageLabelChinese(run: RunRecord): string {
  const snapStep = run.pipelineSnapshot?.steps?.find((s) => s.id === run.currentStepId);
  const base = snapStep?.name || getStageBaseNameChinese(run.currentStepId);
  if (run.currentStepId === 'auditor-fix' || run.currentStepId === 'final-audit') {
    const fRound = run.finalFixRound || 1;
    const fMax = run.finalFixMaxRounds || 2;
    return `${base}（收尾第 ${fRound} / ${fMax} 轮）`;
  }
  const isLoopPipeline =
    run.pipelineSnapshot?.capabilities?.supportsReworkLoop === true ||
    run.maxRounds > 1 ||
    run.pipelineId === 'dev-audit-loop' ||
    run.pipelineId === 'two-ai-dialogue';
  if (isLoopPipeline) {
    return `${base}（第 ${run.round || 1} / ${run.maxRounds || 1} 轮）`;
  }
  return base;
}

function resolveAgentDisplay(
  run: RunRecord,
  agents: AgentConfig[]
): { agentId?: string; fullName: string; shortName: string } {
  const stepId = run.currentStepId;
  const snap = run.pipelineSnapshot;
  const phase = run.continuationState?.stepPhase;

  const frozenBindingForStep = () => {
    if (!snap) return undefined;
    const auditBinding = () =>
      snap.agentBindings?.find((b) => snap.steps?.find((s) => s.id === b.stepId)?.stepType === 'audit');
    if (stepId === 'final-audit') return snap.finalReviewerBinding || auditBinding();
    if (stepId === 'auditor-fix') return auditBinding();
    return snap.agentBindings?.find((b) => b.stepId === stepId);
  };

  let agentId: string | undefined;
  let frozenName: string | undefined;

  // P1: structured failure attribution for the exact (step, round)
  if (
    run.lastFailure?.agentId &&
    run.lastFailure.stepId === stepId &&
    run.lastFailure.round === run.round
  ) {
    agentId = run.lastFailure.agentId;
    frozenName = run.lastFailure.agentName;
  }

  // P2: node was never dispatched (member/channel validation, checkpoint, evidence...) -> only the frozen binding of THIS node
  if (!agentId && phase === 'preparing') {
    const b = frozenBindingForStep();
    const stepAgent = snap?.steps?.find((s) => s.id === stepId)?.agentId;
    agentId = b?.agentId || stepAgent || undefined;
    frozenName = b?.agentName;
  }

  // P3: strictly this node + this round evidence
  if (!agentId) {
    const exec = [...(run.nodeExecutions || [])]
      .reverse()
      .find((e) => e.stepId === stepId && e.round === run.round && e.agentId);
    if (exec) {
      agentId = exec.agentId;
      frozenName = exec.agentName;
    }
  }
  if (!agentId) {
    const dispatch = [...(run.messages || [])]
      .reverse()
      .find(
        (m) =>
          m.role === 'system' &&
          m.metadata?.kind === 'dispatch' &&
          m.toAgentId &&
          m.stepId === stepId &&
          m.round === run.round
      );
    if (dispatch) agentId = dispatch.toAgentId;
  }
  if (!agentId) {
    const log = [...(run.logs || [])]
      .reverse()
      .find((l) => l.agentId && l.agentId !== 'hub' && l.stepId === stepId && l.round === run.round);
    if (log) agentId = log.agentId;
  }
  if (!agentId) {
    const b = frozenBindingForStep();
    const stepAgent = snap?.steps?.find((s) => s.id === stepId)?.agentId;
    agentId = b?.agentId || stepAgent || undefined;
    frozenName = frozenName || b?.agentName;
  }
  // Legacy runs without any snapshot/evidence: fall back to the most recent dispatch of any step
  if (!agentId && !snap) {
    agentId = [...(run.messages || [])]
      .reverse()
      .find((m) => m.role === 'system' && m.metadata?.kind === 'dispatch' && m.toAgentId)?.toAgentId;
  }

  const agent = agentId ? agents.find((a) => a.id === agentId) : undefined;
  const fullName = agent?.name || frozenName || agentId || '未指定成员';

  // Presentation-only short label derived from the member's real name (never from hard-coded member IDs)
  let shortName = fullName;
  if (/deepseek/i.test(fullName)) {
    shortName = 'DeepSeek';
  } else if (/codex|astra|gpt/i.test(fullName)) {
    shortName = 'Codex';
  } else if (/gemini/i.test(fullName)) {
    shortName = 'Gemini';
  }

  return { agentId, fullName, shortName };
}

const DEFAULT_RECOVERY_ACTIONS: ClassifiedError['recoveryActions'] = [
  { id: 'extend_timeout_retry', label: '延长超时并重试', primary: true },
  { id: 'keep_changes_retry', label: '保留已有修改重新执行' },
  { id: 'continue_from_stage', label: '从失败阶段继续' },
  { id: 'inspect_workspace', label: '检查工作目录' },
  { id: 'edit_requirement', label: '编辑原始需求' },
  { id: 'switch_agent', label: '更换执行成员' },
  { id: 'view_logs', label: '查看详细日志' },
];

const CATEGORY_LABELS: Record<ErrorCategory, string> = {
  client_not_installed: '客户端未安装',
  connection_failed: '连接失败',
  auth_expired: '授权失效',
  model_unavailable: '模型不可用',
  quota_exceeded: '额度不足',
  timeout: '执行超时',
  test_failed: '测试失败',
  audit_rejected: '审计未通过',
  user_aborted: '用户主动中止',
  workspace_error: '工作目录异常',
  execution: '执行异常',
};

export function classifyRunError(
  run: RunRecord,
  agents: AgentConfig[] = []
): ClassifiedError | undefined {
  const needsClassification =
    run.status === 'failed' ||
    run.status === 'review_failed' ||
    run.status === 'aborted' ||
    Boolean(run.error?.trim());

  if (!needsClassification) return undefined;

  const rawError = (run.error || '').trim();
  const createdMs = Date.parse(run.createdAt || '');
  const updatedMs = Date.parse(run.updatedAt || run.createdAt || '');
  const elapsedMs =
    Number.isFinite(createdMs) && Number.isFinite(updatedMs)
      ? Math.max(0, updatedMs - createdMs)
      : 0;
  const elapsedText = formatDurationChinese(elapsedMs);
  const failedStageLabel = getStageLabelChinese(run);
  const stageActionWord =
    run.currentStepId === 'implement'
      ? '开发'
      : run.currentStepId === 'audit'
        ? '审计'
        : run.currentStepId === 'readonly-review'
          ? '代码审查'
          : '执行';
  const { agentId, fullName, shortName } = resolveAgentDisplay(run, agents);

  const make = (
    category: ErrorCategory,
    title: string,
    summary: string,
    detail: string,
    actions: ClassifiedError['recoveryActions'],
    timeoutSec?: number
  ): ClassifiedError => ({
    category,
    categoryLabel: CATEGORY_LABELS[category],
    title,
    summary,
    detail,
    failedStageLabel,
    elapsedText,
    elapsedMs,
    timeoutSec,
    failedAgentId: agentId,
    failedAgentName: fullName,
    recoveryActions: actions,
    rawError,
  });

  if (run.status === 'aborted' || /aborted|用户.*中止/i.test(rawError)) {
    return make(
      'user_aborted',
      '任务已被用户主动中止。',
      `已在「${failedStageLabel}」阶段停止运行，已耗时 ${elapsedText}。`,
      '你可以保留当前工作区中的改动继续执行，或修改需求后重新发起任务。',
      [
        { id: 'continue_from_stage', label: '从失败阶段继续', primary: true },
        { id: 'keep_changes_retry', label: '保留已有修改重新执行' },
        { id: 'inspect_workspace', label: '检查工作目录' },
        { id: 'edit_requirement', label: '编辑原始需求' },
        { id: 'view_logs', label: '查看详细日志' },
      ]
    );
  }

  if (
    run.status === 'review_failed' &&
    (/自动化测试未通过|测试执行结果/.test(rawError) || run.delivery?.testStatus === 'failed')
  ) {
    const failedTest = run.delivery?.latestTestResult;
    const detailLine = failedTest
      ? `测试命令 \`${failedTest.command}\` 返回退出码 ${failedTest.exitCode}，门禁已拦截自动通过。`
      : '自动化测试未通过或缺少测试结果，门禁已拦截自动通过。';
    return make(
      'test_failed',
      '自动化测试未通过，已拦截自动放行。',
      detailLine,
      '请根据最新测试输出修复失败用例后重试，或交由审计官接管修复；若确认放行风险请人工明确确认。',
      [
        { id: 'continue_from_stage', label: '从失败阶段继续', primary: true },
        { id: 'keep_changes_retry', label: '保留已有修改重新执行' },
        { id: 'inspect_workspace', label: '检查工作目录' },
        { id: 'view_logs', label: '查看详细日志' },
      ]
    );
  }

  if (run.status === 'review_failed' || /review_failed|VERDICT|审计.*未通过/i.test(rawError)) {
    return make(
      'audit_rejected',
      '代码审计未通过，需要进一步返工修复。',
      `已完成 ${run.round || 1}/${run.maxRounds || 1} 轮协作，审计成员未给出通过结论。`,
      '推荐点击「由审计官亲自修改收尾」让发现问题的审计模型直接在工作区完成最终修复，或让原开发 AI 继续下一轮返工；也可直接预览当前成果或人工强制放行。',
      [
        { id: 'keep_changes_retry', label: '保留已有修改重新执行' },
        { id: 'inspect_workspace', label: '检查工作目录' },
        { id: 'edit_requirement', label: '编辑原始需求' },
        { id: 'switch_agent', label: '更换执行成员' },
        { id: 'view_logs', label: '查看详细日志' },
      ]
    );
  }

  if (/timed out|timeout|ETIMEDOUT|超时/i.test(rawError)) {
    const secMatch = rawError.match(/after\s+(\d+)\s*s/i) || rawError.match(/(\d+)\s*ms/i);
    let timeoutSec: number | undefined;
    if (secMatch) {
      timeoutSec = /ms/i.test(secMatch[0])
        ? Math.max(1, Math.round(Number(secMatch[1]) / 1000))
        : Number(secMatch[1]);
    } else if (elapsedMs >= 1000) {
      timeoutSec = Math.round(elapsedMs / 1000);
    }
    const waitText = timeoutSec ? formatTimeoutWaitChinese(timeoutSec) : elapsedText;
    return make(
      'timeout',
      `${shortName} 执行超时，已等待 ${waitText}。`,
      `当前${stageActionWord}步骤已停止，可能存在尚未完成的文件修改。`,
      `复杂项目单轮生成或重构可能需要更长时间。建议先检查工作目录中的已写入文件，或延长超时时间至 15 分钟并保留已有改动继续执行。`,
      DEFAULT_RECOVERY_ACTIONS,
      timeoutSec
    );
  }

  if (/ENOENT|未检测到|not found|not recognized|Failed to spawn|未安装/i.test(rawError)) {
    return make(
      'client_not_installed',
      `${shortName} 客户端或命令行入口未找到。`,
      `无法启动 ${fullName}，当前${stageActionWord}步骤未开始。`,
      '请前往「AI 团队」重新检测本机安装路径，或切换到其他已验证可用的成员继续执行。',
      [
        { id: 'switch_agent', label: '更换执行成员', primary: true },
        { id: 'continue_from_stage', label: '从失败阶段继续' },
        { id: 'inspect_workspace', label: '检查工作目录' },
        { id: 'view_logs', label: '查看详细日志' },
      ]
    );
  }

  if (
    /401|403|unauthorized|unauthenticated|credential|api key|not logged in|login required|授权/i.test(
      rawError
    )
  ) {
    return make(
      'auth_expired',
      `${shortName} 登录授权已失效或未完成认证。`,
      `${fullName} 拒绝了本次调用，请重新登录后重试。`,
      '请在本机桌面客户端或 CLI 中重新登录账号，并在「AI 团队」中点击测试连接确认恢复。',
      [
        { id: 'continue_from_stage', label: '从失败阶段继续', primary: true },
        { id: 'switch_agent', label: '更换执行成员' },
        { id: 'view_logs', label: '查看详细日志' },
      ]
    );
  }

  if (/429|quota|insufficient_quota|rate limit|billing|balance|额度|余额/i.test(rawError)) {
    return make(
      'quota_exceeded',
      `${shortName} 当前账号额度不足或触发频控限制。`,
      `${fullName} 暂时无法继续响应当前请求。`,
      '可稍后重试，或直接更换其他可用的 AI 成员接力完成当前任务。',
      [
        { id: 'switch_agent', label: '更换执行成员', primary: true },
        { id: 'continue_from_stage', label: '从失败阶段继续' },
        { id: 'keep_changes_retry', label: '保留已有修改重新执行' },
        { id: 'view_logs', label: '查看详细日志' },
      ]
    );
  }

  if (/model.*not found|invalid model|unknown model|unsupported model|模型不可用/i.test(rawError)) {
    return make(
      'model_unavailable',
      `${shortName} 配置的模型当前不可用。`,
      `${fullName} 无法调用所选模型，请检查模型名称或切换成员。`,
      '请前往「AI 团队 → 编辑配置」核对模型名称，或更换其他成员重试。',
      [
        { id: 'switch_agent', label: '更换执行成员', primary: true },
        { id: 'continue_from_stage', label: '从失败阶段继续' },
        { id: 'view_logs', label: '查看详细日志' },
      ]
    );
  }

  if (
    /ECONNREFUSED|ECONNRESET|ENOTFOUND|network|fetch failed|socket|connection|连接失败/i.test(
      rawError
    )
  ) {
    return make(
      'connection_failed',
      `与 ${shortName} 的网络连接中断或服务不可达。`,
      `${fullName} 通信失败，当前${stageActionWord}步骤已中断。`,
      '请检查网络连接、本地代理或对应服务状态，确认连通后可从失败阶段继续。',
      [
        { id: 'continue_from_stage', label: '从失败阶段继续', primary: true },
        { id: 'keep_changes_retry', label: '保留已有修改重新执行' },
        { id: 'switch_agent', label: '更换执行成员' },
        { id: 'view_logs', label: '查看详细日志' },
      ]
    );
  }

  if (/EACCES|EPERM|EISDIR|workspace|工作目录|no such file/i.test(rawError)) {
    return make(
      'workspace_error',
      '工作目录访问受限或路径异常。',
      '无法在当前项目目录中正常读取或写入文件。',
      '请检查项目目录是否存在、权限是否充足，或更换独立工作目录后重试。',
      [
        { id: 'inspect_workspace', label: '检查工作目录', primary: true },
        { id: 'edit_requirement', label: '编辑原始需求' },
        { id: 'keep_changes_retry', label: '保留已有修改重新执行' },
        { id: 'view_logs', label: '查看详细日志' },
      ]
    );
  }

  if (/test.*fail|测试.*失败/i.test(rawError)) {
    return make(
      'test_failed',
      '自动化测试未通过。',
      '项目测试命令返回非零退出码，请检查测试输出并修复问题。',
      '可以保留当前修改继续让开发 AI 根据测试报错修复，或进入工作目录手动排查。',
      [
        { id: 'keep_changes_retry', label: '保留已有修改重新执行', primary: true },
        { id: 'inspect_workspace', label: '检查工作目录' },
        { id: 'view_logs', label: '查看详细日志' },
      ]
    );
  }

  return make(
    'execution',
    `${shortName} 在「${failedStageLabel}」阶段执行失败。`,
    `执行过程异常中止（已耗时 ${elapsedText}），可能存在部分中间变更。`,
    '请查看详细日志定位具体原因，或保留已有改动重新执行 / 更换执行成员。',
    [
      { id: 'keep_changes_retry', label: '保留已有修改重新执行', primary: true },
      { id: 'continue_from_stage', label: '从失败阶段继续' },
      { id: 'extend_timeout_retry', label: '延长超时并重试' },
      { id: 'inspect_workspace', label: '检查工作目录' },
      { id: 'edit_requirement', label: '编辑原始需求' },
      { id: 'switch_agent', label: '更换执行成员' },
      { id: 'view_logs', label: '查看详细日志' },
    ]
  );
}

export function parseCodeReviewIssues(markdown: string): CodeReviewIssue[] {
  if (!markdown || !markdown.trim()) return [];
  const lines = markdown.split(/\r?\n/);
  const issues: CodeReviewIssue[] = [];
  const severityRegex =
    /(?:\*\*|\[|【)?\s*(高危|严重|Critical|High|P0|中危|中等|Medium|P1|建议|低危|轻微|Low|Info|P2)\s*(?:\*\*|\]|】)/i;

  let current: CodeReviewIssue | null = null;

  const pushCurrent = () => {
    if (!current) return;
    current.description = current.description.trim();
    if (current.suggestion) current.suggestion = current.suggestion.trim();
    issues.push(current);
    current = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const sevMatch = line.match(severityRegex);
    const isListOrHeading = /^(?:[-*+]|\d+\.|#{2,4})\s*/.test(line) || /^\[|【/.test(line);

    if (sevMatch && isListOrHeading) {
      pushCurrent();
      const rawSev = sevMatch[1].toLowerCase();
      let severity: CodeReviewIssue['severity'] = 'low';
      let severityLabel = '建议';
      if (/高危|严重|critical|high|p0/i.test(rawSev)) {
        severity = 'high';
        severityLabel = '高危';
      } else if (/中危|中等|medium|p1/i.test(rawSev)) {
        severity = 'medium';
        severityLabel = '中危';
      }

      const locMatch = line.match(
        /`?([A-Za-z0-9_./\\-]+\.[A-Za-z0-9]{1,8})(?::(\d+))?`?/
      );
      const cleanedTitle = line
        .replace(/^(?:[-*+]|\d+\.|#{2,4})\s*/, '')
        .replace(severityRegex, '')
        .replace(/^[:：\-—\s]+/, '')
        .trim();

      current = {
        id: `issue_${issues.length + 1}`,
        severity,
        severityLabel,
        title: cleanedTitle.slice(0, 120) || `${severityLabel}问题 #${issues.length + 1}`,
        filePath: locMatch?.[1],
        line: locMatch?.[2] ? Number(locMatch[2]) : undefined,
        description: cleanedTitle,
      };
      continue;
    }

    if (current) {
      const locMatch =
        !current.filePath &&
        line.match(/(?:位置|文件|路径|File)\s*[:：]\s*`?([A-Za-z0-9_./\\-]+\.[A-Za-z0-9]{1,8})(?::(\d+))?`?/i);
      if (locMatch) {
        current.filePath = locMatch[1];
        current.line = locMatch[2] ? Number(locMatch[2]) : current.line;
        continue;
      }
      const sugMatch = line.match(/^(?:[-*+]\s*)?(?:修复建议|修改建议|建议|Fix|Suggestion)\s*[:：]\s*(.+)$/i);
      if (sugMatch) {
        current.suggestion = sugMatch[1].trim();
        continue;
      }
      if (/^#{1,3}\s+/.test(line)) {
        pushCurrent();
        continue;
      }
      if (current.description.length < 600) {
        current.description += `\n${line}`;
      }
    }
  }

  pushCurrent();
  return issues;
}

export function extractVerifiableActivities(
  logs: RunLogEntry[],
  agentId?: string
): Array<{
  id: string;
  text: string;
  stream: string;
  timestamp: string;
  agentId: string;
  round: number;
  stepId: string;
}> {
  const result: Array<{
    id: string;
    text: string;
    stream: string;
    timestamp: string;
    agentId: string;
    round: number;
    stepId: string;
  }> = [];

  for (const log of logs || []) {
    if (agentId && log.agentId !== agentId) continue;
    const raw = (log.text || '').trim();
    if (!raw) continue;

    let friendly: string | null = null;
    if (/^\[dsh\]\s*启动:/.test(raw)) {
      friendly = '已启动 DeepSeek 原生 CLI 执行任务';
    } else if (/^\[dsh\]\s*调用工具:\s*(.+)$/.test(raw)) {
      const tool = raw.replace(/^\[dsh\]\s*调用工具:\s*/, '').trim().toLowerCase();
      if (/write|edit|patch|create/.test(tool)) friendly = '正在编写或修改项目文件';
      else if (/read|glob|grep|find|ls|list/.test(tool)) friendly = '正在读取并分析项目文件';
      else if (/pwsh|bash|shell|exec|terminal|run/.test(tool)) friendly = '正在工作区运行命令或测试';
      else if (/todo/.test(tool)) friendly = '正在更新执行清单';
      else friendly = `正在调用工具：${tool}`;
    } else if (/^\[codex\]\s*启动:/.test(raw)) {
      friendly = raw.includes('read-only')
        ? '已启动 Codex 只读沙箱检查代码变更'
        : '已启动 Codex 原生 CLI 执行任务';
    } else if (/^\[codex\]\s*命令检查:\s*(.+)$/.test(raw)) {
      friendly = `正在只读检查：${raw.replace(/^\[codex\]\s*命令检查:\s*/, '').slice(0, 80)}`;
    } else if (/^\[证据采集\]/.test(raw)) {
      friendly = raw.replace(/^\[证据采集\]\s*/, '');
    } else if (/^\[测试结果\]/.test(raw)) {
      const exitMatch = raw.match(/exit=(\d+)/);
      const code = exitMatch ? Number(exitMatch[1]) : 0;
      friendly = code === 0 ? '自动化测试执行通过 (exit=0)' : `自动化测试失败 (exit=${code})`;
    } else if (/^\[格式重试\]/.test(raw)) {
      friendly = raw.replace(/^\[格式重试\]\s*/, '');
    } else if (/^\[审计官收尾\]/.test(raw)) {
      friendly = raw.replace(/^\[审计官收尾\]\s*/, '');
    } else if (/^\[收尾复审\]/.test(raw)) {
      friendly = raw.replace(/^\[收尾复审\]\s*/, '');
    } else if (/^\[门禁拦截\]/.test(raw)) {
      friendly = raw.replace(/^\[门禁拦截\]\s*/, '');
    }

    if (friendly) {
      result.push({
        id: log.id,
        text: friendly,
        stream: log.stream,
        timestamp: log.timestamp,
        agentId: log.agentId,
        round: log.round,
        stepId: log.stepId,
      });
    }
  }

  return result;
}
