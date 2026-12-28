export type AdapterType =
  | 'mcp'
  | 'web_bridge'
  | 'clipboard_relay'
  | 'folder_bridge'
  | 'file_relay'
  | 'cli'
  | 'api'
  | 'desktop_ui';

export type CliPreset = 'generic' | 'dsh' | 'codex' | 'claude';
export type CodexSandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access';

export type CollabMode =
  | 'auto_dev_audit'
  | 'roundtable'
  | 'single_ai'
  | 'code_review'
  | 'custom_workflow';

export type ReviewScope = 'project' | 'files' | 'git';

export type ErrorCategory =
  | 'client_not_installed'
  | 'connection_failed'
  | 'auth_expired'
  | 'model_unavailable'
  | 'quota_exceeded'
  | 'timeout'
  | 'test_failed'
  | 'audit_rejected'
  | 'user_aborted'
  | 'workspace_error'
  | 'execution';

export type RecoveryActionId =
  | 'inspect_workspace'
  | 'extend_timeout_retry'
  | 'keep_changes_retry'
  | 'continue_from_stage'
  | 'edit_requirement'
  | 'switch_agent'
  | 'view_logs';

export interface ClassifiedError {
  category: ErrorCategory;
  categoryLabel: string;
  title: string;
  summary: string;
  detail: string;
  failedStageLabel: string;
  elapsedText: string;
  elapsedMs: number;
  timeoutSec?: number;
  failedAgentId?: string;
  failedAgentName?: string;
  recoveryActions: Array<{
    id: RecoveryActionId;
    label: string;
    primary?: boolean;
  }>;
  rawError: string;
}

export interface CodeReviewIssue {
  id: string;
  severity: 'high' | 'medium' | 'low';
  severityLabel: string;
  title: string;
  filePath?: string;
  line?: number;
  description: string;
  suggestion?: string;
}

export interface ProjectRecord {
  id: string;
  name: string;
  path: string;
  description?: string;
  requirements?: string;
  techStack?: string;
  conventions?: string;
  decisions?: string;
  knownIssues?: string;
  preferences?: string;
  defaultRoles?: Record<string, string>;
  defaultMaxRounds?: number;
  defaultAutoFinalFix?: boolean;
  defaultMaxFinalFixRounds?: number;
  hiddenFromRecent?: boolean;
  pinned?: boolean;
  archived?: boolean;
  lastUsedAt: string;
  createdAt: string;
}

export interface CheckpointMeta {
  id: string;
  runId: string;
  label: string;
  stage: 'pre_run' | 'pre_round' | 'pre_final_fix' | 'pre_restore' | 'manual';
  round: number;
  createdAt: string;
  fileCount: number;
  totalBytes: number;
  isGitRepo: boolean;
  preExistingDirtyFiles: string[];
  summary?: string;
}

export interface CheckpointRestorePreview {
  checkpoint: CheckpointMeta;
  willRestore: string[];
  willDelete: string[];
  unchangedCount: number;
  protectedPreExisting: string[];
  externalDirtyConflicts: string[];
  warnings: string[];
}

export interface WorkspaceLockInfo {
  workspaceDir: string;
  activeRunId: string;
  queuedRunIds: string[];
}

export type AgentConnectionState =
  | 'not_installed'
  | 'installed'
  | 'auth_detected'
  | 'verified'
  | 'running'
  | 'offline_or_error';

export type ReadOnlyCapability = 'sandbox' | 'no_fs_access' | 'unsupported';

export interface FileChangeSummary {
  added: string[];
  modified: string[];
  deleted: string[];
  preExisting: string[];
  preExistingModified: string[];
  totalProjectFiles: number;
  isGitRepo: boolean;
}

export interface FinalizationRoundRecord {
  fixRound: number;
  maxFixRounds: number;
  batchIndex?: number;
  batchSource?: 'auto' | 'manual_takeover';
  totalFixIndex?: number;
  fixerAgentId: string;
  fixerAgentName: string;
  fixSummary: string;
  reviewerAgentId: string;
  reviewerAgentName: string;
  reviewVerdict?: AuditVerdict;
  reviewSummary: string;
  testCommand?: string;
  testExitCode?: number;
  changedFiles: string[];
  gatePassed: boolean;
  gateReason?: string;
  timestamp: string;
}

export interface AgentAdapterConfig {
  // API adapter
  apiFormat?: 'openai' | 'gemini' | 'ollama' | 'anthropic';
  apiBaseUrl?: string;
  apiKey?: string;
  apiKeyRef?: string;
  hasApiKey?: boolean;
  apiKeyMasked?: string;
  apiProviderId?: string;
  apiProviderName?: string;
  model?: string;
  modelDisplayName?: string;
  modelSource?: string;
  reasoningEffort?: string;
  apiTimeoutSec?: number;
  allowWorkspaceWrite?: boolean;

  // CLI adapter (generic + native dsh/codex)
  cliPreset?: CliPreset;
  cliCommand?: string;
  cliArgs?: string[];
  cliInputMode?: 'stdin' | 'arg';
  cliCwd?: string;
  cliTimeoutSec?: number;
  customDiscoveryCommand?: string;
  nodePath?: string;
  dshBinPath?: string;
  dshProvider?: string;
  dshReasoningEffort?: string;
  codexSandbox?: CodexSandboxMode;
  codexReasoningEffort?: string;
  cliModel?: string;
  cliSessionId?: string;
  cliReuseSession?: boolean;
  cliUseJsonEvents?: boolean;
  claudePermissionMode?: 'plan' | 'default' | 'acceptEdits';

  // Folder bridge / shared-file relay adapter
  folderDir?: string;
  relayDir?: string;

  // Clipboard relay adapter
  clipboardAutoForward?: boolean;

  // Web bridge adapter
  webUrlHint?: string;
}

export type AgentPersonaMode = 'auto' | 'manual' | 'off';

export interface AgentConfig {
  id: string;
  name: string;
  role: string;
  color: string;
  avatar: string;
  avatarFile?: string;
  avatarUpdatedAt?: string;
  personaMode?: AgentPersonaMode;
  personaId?: string;
  adapter: AdapterType;
  systemPrompt: string;
  config: AgentAdapterConfig;
}

export type StepType =
  | 'work'
  | 'audit'
  | 'notify'
  | 'human_gate'
  | 'condition'
  | 'parallel_fork'
  | 'parallel_join';

export type WaitingSource = 'human_gate' | 'file_relay' | 'manual_bridge' | 'clipboard_relay';

export type HandoffStatus =
  | 'waiting_client'
  | 'ready'
  | 'working'
  | 'submitted'
  | 'returned'
  | 'passed'
  | 'blocked'
  | 'aborted'
  | 'quota_exhausted';

export interface HandoffRecord {
  handoffId: string;
  runId: string;
  executionScopeId: string;
  pipelineVersion: number;
  edgeId?: string;
  edgeKind: 'forward' | 'reject';
  fromStepId: string;
  fromStepName: string;
  fromAgentId: string;
  toStepId: string;
  toStepName: string;
  toAgentId: string;
  toAdapter: AdapterType | 'human_gate';
  round: number;
  attempt: number;
  rev: number;
  status: HandoffStatus;
  summary: string;
  deliverablePaths: string[];
  deliverableDigest?: string;
  submissionHash?: string;
  submittedContent?: string;
  submittedVerdict?: 'APPROVE' | 'REJECT';
  reviewFeedback?: string;
  claimedBy?: string;
  claimedAt?: string;
  submittedAt?: string;
  lastContactAt?: string;
  boardFilePath?: string;
  updatedAt: string;
}

export type HumanGateStatus =
  | 'pending'
  | 'decision_recorded'
  | 'committed'
  | 'invalidated'
  | 'revoked'
  | 'aborted';

export type HumanGateAction = 'approve' | 'reject' | 'abort';

export interface HumanGateArtifactBasis {
  baselineSnapshotId?: string;
  baselineDigest?: string;
  capturedAt: string;
  fileDigest: string;
  fileCount: number;
  changedFiles: string[];
  lastTestCommand?: string;
  lastTestExitCode?: number | null;
  lastAuditExecutionId?: string;
  lastAuditVerdict?: AuditVerdict;
}

export interface HumanGateDecision {
  gateId: string;
  action: HumanGateAction;
  note: string;
  decidedBy: string;
  decidedAt: string;
  roundConsumed?: boolean;
}

export interface HumanGateState {
  gateId: string;
  stepId: string;
  stepName?: string;
  round: number;
  status: HumanGateStatus;
  enteredAt: string;
  hasRejectEdge?: boolean;
  rejectTargetStepId?: string;
  artifactBasis: HumanGateArtifactBasis;
  decision?: HumanGateDecision;
  nextStepId?: string;
  invalidatedReason?: string;
  invalidatedCode?: string;
  revokedBy?: string;
  revokedAt?: string;
  postCommitVerificationFailed?: {
    code: string;
    reason: string;
    changedFiles?: string[];
    detectedAt: string;
  };
}

export interface ApprovedGateBasisRef {
  gateId: string;
  stepId: string;
  fileDigest: string;
  baselineSnapshotId?: string;
  baselineDigest?: string;
  verifiedBeforeDispatch: boolean;
}

export type StandardRoleId = 'coordinator' | 'architect' | 'developer' | 'auditor' | 'tester';

export type StepBindingMode = 'role' | 'fixed';

export type BindingResolutionSource =
  | 'task_step_override'
  | 'task_step_override_legacy'
  | 'task_role_override'
  | 'workflow_node_fixed'
  | 'workflow_step_legacy'
  | 'workflow_template_role'
  | 'project_default_role'
  | 'global_default_role'
  | 'builtin_template_agent';

export type ModelResolutionSource =
  | 'task_step_override'
  | 'workflow_node'
  | 'agent_config'
  | 'unspecified';

export type PipelinePurpose =
  | 'code_dev'
  | 'roundtable'
  | 'code_review'
  | 'single_ai'
  | 'custom';

export interface PipelineCapabilities {
  purpose: PipelinePurpose;
  supportsReworkLoop: boolean;
  supportsAutoFinalFix: boolean;
  supportsRoundControl: boolean;
  readOnly: boolean;
  requiresDeliverableFiles: boolean;
  allowsTestCommand: boolean;
}

export interface StepRunOverride {
  agentId?: string;
  modelOverride?: string;
  reasoningEffortOverride?: string;
  systemPromptOverride?: string;
  timeoutSec?: number;
  promptTemplate?: string;
}

export interface PipelineStep {
  id: string;
  name: string;
  agentId: string;
  promptTemplate: string;
  stepType: StepType;
  rejectPattern?: string;
  approvePattern?: string;
  loopTargetStepId?: string;
  maxRounds?: number;
  auditFormatRetryLimit?: number;
  modelOverride?: string;
  reasoningEffortOverride?: string;
  systemPromptOverride?: string;
  timeoutSec?: number;
  testCommand?: string;
  readOnly?: boolean;
  /** P2.1-A: require a physically enforceable read-only channel for this node. */
  strictReadOnly?: boolean;
  /** P2.1-A: undefined = legacy semantics (step-id keyed overrides, step.agentId). */
  bindingMode?: StepBindingMode;
  roleSlot?: StandardRoleId | string;
  onFailure?: 'fail' | 'review_failed' | 'continue';
  /** P2.3: condition & parallel fork/join control fields. */
  conditionField?: 'last_verdict' | 'test_exit_code' | 'has_changed_files' | 'prev_output_contains';
  conditionValue?: string;
  trueTargetStepId?: string;
  falseTargetStepId?: string;
  parallelBranchStepIds?: string[];
  joinStrategy?: 'all_settled' | 'all_success' | 'first_success';
  maxConcurrency?: number;
  joinTargetStepId?: string;
  nextStepId?: string;
}

export type WorkflowGraphNodeKind =
  | 'start'
  | 'work'
  | 'audit'
  | 'notify'
  | 'human_gate'
  | 'condition'
  | 'parallel_fork'
  | 'parallel_join'
  | 'end';

export type WorkflowGraphSourcePort = 'out' | 'approve' | 'reject' | 'true' | 'false';

export type WorkflowGraphTargetPort = 'in';

export interface WorkflowGraphNode {
  id: string;
  kind: WorkflowGraphNodeKind;
  name?: string;
  position: { x: number; y: number };
  agentId?: string;
  bindingMode?: StepBindingMode;
  roleSlot?: StandardRoleId | string;
  promptTemplate?: string;
  rejectPattern?: string;
  approvePattern?: string;
  auditFormatRetryLimit?: number;
  modelOverride?: string;
  reasoningEffortOverride?: string;
  systemPromptOverride?: string;
  timeoutSec?: number;
  testCommand?: string;
  readOnly?: boolean;
  strictReadOnly?: boolean;
  onFailure?: 'fail' | 'review_failed' | 'continue';
  maxRounds?: number;
  conditionField?: 'last_verdict' | 'test_exit_code' | 'has_changed_files' | 'prev_output_contains';
  conditionValue?: string;
  joinStrategy?: 'all_settled' | 'all_success' | 'first_success';
  maxConcurrency?: number;
}

export interface WorkflowGraphEdge {
  id: string;
  source: string;
  sourcePort: WorkflowGraphSourcePort;
  target: string;
  targetPort: WorkflowGraphTargetPort;
  maxRounds?: number;
  label?: string;
}

export interface WorkflowGraph {
  schemaVersion: 1;
  viewport?: { x: number; y: number; zoom: number };
  nodes: WorkflowGraphNode[];
  edges: WorkflowGraphEdge[];
}

export interface PipelineConfig {
  id: string;
  name: string;
  description: string;
  steps: PipelineStep[];
  graph?: WorkflowGraph;
  schemaVersion?: number;
  version?: number;
  revision?: number;
  isBuiltin?: boolean;
  basedOnPipelineId?: string;
  purpose?: PipelinePurpose;
  requiresDeliverableFiles?: boolean;
  readOnly?: boolean;
  defaultMaxRounds?: number;
  defaultAutoFinalFix?: boolean;
  defaultMaxFinalFixRounds?: number;
  defaultFinalReviewerId?: string;
  defaultTimeoutSec?: number;
  defaultTestCommand?: string;
  defaultRoles?: Record<string, string>;
  capabilities?: PipelineCapabilities;
  createdAt?: string;
  updatedAt?: string;
}

export interface SnapshotAgentBinding {
  stepId?: string;
  stepName?: string;
  agentId: string;
  agentName: string;
  role: string;
  adapter: AdapterType;
  cliPreset?: CliPreset;
  providerId?: string;
  effectiveModel?: string;
  effectiveReasoningEffort?: string;
  effectiveSystemPrompt?: string;
  readOnlyCapability?: ReadOnlyCapability;
  credentialRef?: string;
  bindingMode?: StepBindingMode | 'legacy';
  roleSlot?: string;
  bindingSource?: BindingResolutionSource;
  modelSourceLayer?: ModelResolutionSource;
  /** true when the frozen binding explicitly carries a model (false = frozen as unspecified). */
  hasExplicitModel?: boolean;
  /** true when the frozen binding explicitly carries a reasoningEffort (false = frozen as unspecified). */
  hasExplicitReasoningEffort?: boolean;
  /** true when effectiveSystemPrompt is authoritative even if empty. */
  hasExplicitSystemPrompt?: boolean;
  readOnlyEnforced?: boolean;
  canWriteWorkspace?: boolean;
}

export interface RunLastFailure {
  stepId: string;
  stepName?: string;
  round: number;
  attempt?: number;
  executionId?: string;
  stepPhase: 'preparing' | 'dispatched' | 'completed';
  agentId?: string;
  agentName?: string;
  bindingSource?: string;
  recordedAt: string;
}

export interface PipelineRunSnapshot {
  snapshotVersion: number;
  capturedAt: string;
  pipelineId: string;
  pipelineName: string;
  pipelineDescription: string;
  pipelineVersion: number;
  pipelineRevision: number;
  isBuiltin: boolean;
  basedOnPipelineId?: string;
  purpose: PipelinePurpose;
  capabilities: PipelineCapabilities;
  steps: PipelineStep[];
  agentBindings: SnapshotAgentBinding[];
  finalReviewerBinding?: SnapshotAgentBinding;
  policy: {
    maxRounds: number;
    finalFixByAuditor: boolean;
    finalFixMaxRounds: number;
    finalReviewerAgentId?: string;
    timeoutSec: number;
    testCommand?: string;
    requiresDeliverableFiles: boolean;
    readOnly: boolean;
  };
}

export interface NodeExecutionRecord {
  executionId: string;
  stepId: string;
  stepName: string;
  stepType: StepType | 'auditor_fix' | 'final_audit';
  round: number;
  attempt: number;
  batchIndex?: number;
  dispatchId?: string;
  agentId: string;
  agentName: string;
  model?: string;
  reasoningEffort?: string;
  status: 'running' | 'completed' | 'failed' | 'aborted';
  verdict?: AuditVerdict;
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  summary?: string;
  error?: string;
}

export type AuditVerdict = 'APPROVE' | 'REJECT';

export interface MessageRecord {
  id: string;
  runId: string;
  stepId: string;
  round: number;
  fromAgentId: string;
  toAgentId: string;
  role: 'user' | 'assistant' | 'system' | 'audit';
  content: string;
  verdict?: AuditVerdict;
  timestamp: string;
  durationMs?: number;
  metadata?: Record<string, unknown>;
}

export type PendingTaskStatus = 'waiting' | 'claimed' | 'completed' | 'cancelled';

export interface PendingTask {
  id: string;
  runId: string;
  stepId: string;
  agentId: string;
  adapter: AdapterType;
  fromAgentId: string;
  prompt: string;
  systemPrompt?: string;
  status: PendingTaskStatus;
  createdAt: string;
  clipboardPromptHash?: string;
  metadata?: Record<string, unknown>;
}

export type RunStatus =
  | 'running'
  | 'paused'
  | 'waiting_input'
  | 'completed'
  | 'review_failed'
  | 'failed'
  | 'aborted';

export type RunProgressPhase =
  | 'sending'
  | 'waiting_first_token'
  | 'streaming'
  | 'tool_running'
  | 'completed'
  | 'failed'
  | 'aborted';

export interface RunLiveProgress {
  runId: string;
  stepId: string;
  round: number;
  agentId: string;
  agentName: string;
  phase: RunProgressPhase;
  toolRound?: number;
  streaming: boolean;
  startedAt: string;
  firstTokenAt?: string;
  updatedAt: string;
  lastEventText: string;
  answerPreview?: string;
  reasoningSummary?: string;
  reasoningSource?: 'provider_summary';
  toolActivity?: string;
}

export interface RunLogEntry {
  id: string;
  runId: string;
  stepId: string;
  round: number;
  agentId: string;
  stream: 'stdout' | 'stderr' | 'event' | 'info';
  text: string;
  timestamp: string;
}

export interface RoundSnapshot {
  round: number;
  stepId: string;
  agentId: string;
  changedFiles: string[];
  fileChanges?: FileChangeSummary;
  gitDiff: string;
  testCommand?: string;
  testExitCode?: number;
  testOutput?: string;
  verdict?: AuditVerdict;
  model?: string;
  reasoningEffort?: string;
  authSource?: string;
  billingSource?: string;
  durationMs?: number;
  timestamp: string;
}

export interface DeliveryProvenance {
  agentId: string;
  agentName: string;
  adapter: AdapterType;
  cliPreset?: CliPreset;
  executablePath?: string;
  model?: string;
  reasoningEffort?: string;
  authSource?: string;
  billingSource?: string;
  sessionId?: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
}

export interface DeliverySummary {
  status: RunStatus;
  finalVerdict?: AuditVerdict;
  approvalMode?: 'auto_approved' | 'force_approved' | 'unapproved';
  testStatus?: 'passed' | 'failed' | 'not_configured';
  finalImplementation: string;
  finalAudit: string;
  remainingIssues?: string;
  changedFiles: string[];
  fileChanges?: FileChangeSummary;
  latestTestResult?: {
    command: string;
    exitCode: number;
    output: string;
  };
  roundHistory: Array<{
    round: number;
    implementSummary: string;
    auditVerdict?: AuditVerdict;
    auditSummary: string;
    changedFiles: string[];
    testExitCode?: number;
  }>;
  finalizationHistory?: FinalizationRoundRecord[];
  provenance: DeliveryProvenance[];
  reviewIssues?: CodeReviewIssue[];
}

export interface PersistedStepOutput {
  stepId: string;
  round: number;
  role: 'assistant' | 'audit';
  content: string;
  verdict?: AuditVerdict;
  sourceRunId: string;
  recordedAt: string;
}

export interface RunContinuationState {
  schemaVersion: 1;
  currentRound?: number;
  currentStepId?: string;
  entryTransition?: 'start' | 'linear' | 'loop_back';
  actualPrevStepId?: string;
  stepRetryCount?: number;
  stepPhase?: 'preparing' | 'dispatched' | 'completed';
  dispatchId?: string;
  approvedGateBasisRef?: ApprovedGateBasisRef;
  stepOutputs: Record<string, PersistedStepOutput>;
  byRound?: Record<string, Record<string, PersistedStepOutput>>;
  prevOutput?: {
    stepId: string;
    round: number;
    content: string;
    sourceRunId: string;
    recordedAt?: string;
  };
  lastAudit?: {
    stepId: string;
    round: number;
    verdict?: AuditVerdict;
    content: string;
    sourceRunId: string;
    recordedAt?: string;
  };
}

export interface RunRecord {
  id: string;
  projectId?: string;
  title?: string;
  pinned?: boolean;
  archived?: boolean;
  collabMode?: CollabMode;
  reviewScope?: ReviewScope;
  reviewTargetFiles?: string[];
  roleAssignments?: Record<string, string>;
  sourceRunId?: string;
  executionScopeId?: string;
  runOrigin?: 'fresh' | 'duplicate' | 'keep_changes' | 'extend_timeout' | 'continue_stage';
  checkpoints?: CheckpointMeta[];
  deletedAt?: string;
  controlRevision?: number;
  stopAfterCurrentRound?: boolean;
  skipToManualReview?: boolean;
  triggerAuditorFixRequested?: boolean;
  loopAlerts?: Array<{
    type: 'no_file_change' | 'repeated_audit_issue' | 'max_rounds_reached' | 'control_action';
    round: number;
    message: string;
    timestamp: string;
  }>;
  finalFixByAuditor?: boolean;
  finalFixRound?: number;
  finalFixMaxRounds?: number;
  finalFixBatchCount?: number;
  finalFixBatchSource?: 'auto' | 'manual_takeover';
  finalFixBatchExecuted?: number;
  finalReviewerAgentId?: string;
  finalizationHistory?: FinalizationRoundRecord[];
  fileChanges?: FileChangeSummary;
  forceApproved?: boolean;
  forceApproveNote?: string;
  forceApprovedBy?: string;
  forceApprovedAt?: string;
  waitingSource?: WaitingSource;
  pausedFromStatus?: 'running' | 'waiting_input';
  pausedGateState?: HumanGateStatus;
  baselineSnapshotId?: string;
  baselineDigest?: string;
  humanGate?: HumanGateState;
  humanGateHistory?: HumanGateState[];
  handoffs?: HandoffRecord[];
  relayBoardPath?: string;
  stateRevision?: number;
  errorInfo?: ClassifiedError;
  pipelineId: string;
  pipelineName: string;
  pipelineVersion?: number;
  pipelineSnapshot?: PipelineRunSnapshot;
  nodeExecutions?: NodeExecutionRecord[];
  continuationState?: RunContinuationState;
  lastFailure?: RunLastFailure;
  callerIdentity?: string;
  isLegacyCompat?: boolean;
  initiatorAgentId: string;
  input: string;
  contextText: string;
  workspaceDir?: string;
  testCommand?: string;
  status: RunStatus;
  currentStepId: string;
  round: number;
  maxRounds: number;
  messages: MessageRecord[];
  logs: RunLogEntry[];
  roundSnapshots: RoundSnapshot[];
  sessions: Record<string, string>;
  delivery?: DeliverySummary;
  finalOutput: string;
  createdAt: string;
  updatedAt: string;
  error?: string;
}

export interface AppSettings {
  clipboardWatcherEnabled: boolean;
  defaultWorkspaceDir: string;
  defaultTimeoutSec: number;
  theme?: 'system' | 'dark' | 'light';
  uiMode?: 'simple' | 'pro';
  rightPanelWidth?: number;
  leftSidebarCollapsed?: boolean;
  lastProjectId?: string;
  lastCollabMode?: CollabMode;
  lastRoleAssignments?: Record<string, string>;
  defaultMaxRounds?: number;
  autoFinalFixByAuditor?: boolean;
  defaultMaxFinalFixRounds?: number;
  defaultFinalReviewerId?: string;
  defaultRoles?: Record<string, string>;
  recentWorkspaceDirs?: string[];
  favoriteWorkspaceDirs?: string[];
}

export interface AppConfig {
  version: number;
  agents: AgentConfig[];
  pipelines: PipelineConfig[];
  projects?: ProjectRecord[];
  settings: AppSettings;
}

export interface AgentRuntimeStatus {
  agentId: string;
  online: boolean;
  connectionType: AdapterType;
  lastSeen?: string;
  detail?: string;
  waitingTaskCount: number;
  state?: AgentConnectionState;
  stateLabel?: string;
  actualModel?: string;
  reasoningEffort?: string;
  version?: string;
  installPath?: string;
  authSummary?: string;
  permissionLabel?: string;
  verifiedAt?: string;
  activeRunId?: string;
  activeTaskTitle?: string;
  lastError?: string;
  readOnlyCapability?: ReadOnlyCapability;
  readOnlyLabel?: string;
}

export type DetectedClientId =
  | 'deepseek-harness'
  | 'codex'
  | 'antigravity'
  | 'claude_cli'
  | 'claude_desktop';

export interface DetectedClientInfo {
  id: DetectedClientId;
  name: string;
  installed: boolean;
  executablePath?: string;
  entryPath?: string;
  nodePath?: string;
  version?: string;
  authStatus: 'authenticated' | 'unauthenticated' | 'unknown';
  authMethod?: string;
  billingSource?: string;
  defaultModel?: string;
  defaultProvider?: string;
  availableChannels: AdapterType[];
  recommendedChannel: AdapterType;
  connected: boolean;
  detail: string;
  checkedAt: string;
}
