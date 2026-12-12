export type AdapterType =
  | 'mcp'
  | 'web_bridge'
  | 'clipboard_relay'
  | 'folder_bridge'
  | 'cli'
  | 'api'
  | 'desktop_ui';

export type CliPreset = 'generic' | 'dsh' | 'codex';
export type CodexSandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access';

export interface AgentAdapterConfig {
  // API adapter
  apiFormat?: 'openai' | 'gemini';
  apiBaseUrl?: string;
  apiKey?: string;
  model?: string;
  apiTimeoutSec?: number;

  // CLI adapter (generic + native dsh/codex)
  cliPreset?: CliPreset;
  cliCommand?: string;
  cliArgs?: string[];
  cliInputMode?: 'stdin' | 'arg';
  cliCwd?: string;
  cliTimeoutSec?: number;
  nodePath?: string;
  dshBinPath?: string;
  dshProvider?: string;
  dshReasoningEffort?: string;
  codexSandbox?: CodexSandboxMode;
  cliModel?: string;
  cliSessionId?: string;
  cliReuseSession?: boolean;
  cliUseJsonEvents?: boolean;

  // Folder bridge adapter
  folderDir?: string;

  // Clipboard relay adapter
  clipboardAutoForward?: boolean;

  // Web bridge adapter
  webUrlHint?: string;
}

export interface AgentConfig {
  id: string;
  name: string;
  role: string;
  color: string;
  avatar: string;
  adapter: AdapterType;
  systemPrompt: string;
  config: AgentAdapterConfig;
}

export type StepType = 'work' | 'audit' | 'notify';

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
}

export interface PipelineConfig {
  id: string;
  name: string;
  description: string;
  steps: PipelineStep[];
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
  gitDiff: string;
  testCommand?: string;
  testExitCode?: number;
  testOutput?: string;
  verdict?: AuditVerdict;
  model?: string;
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
  authSource?: string;
  billingSource?: string;
  sessionId?: string;
}

export interface DeliverySummary {
  status: RunStatus;
  finalVerdict?: AuditVerdict;
  finalImplementation: string;
  finalAudit: string;
  changedFiles: string[];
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
  provenance: DeliveryProvenance[];
}

export interface RunRecord {
  id: string;
  pipelineId: string;
  pipelineName: string;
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
}

export interface AppConfig {
  version: number;
  agents: AgentConfig[];
  pipelines: PipelineConfig[];
  settings: AppSettings;
}

export interface AgentRuntimeStatus {
  agentId: string;
  online: boolean;
  connectionType: AdapterType;
  lastSeen?: string;
  detail?: string;
  waitingTaskCount: number;
}

export type DetectedClientId = 'deepseek-harness' | 'codex' | 'antigravity';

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
