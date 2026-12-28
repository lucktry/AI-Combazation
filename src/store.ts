import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CredentialVault } from './credential-vault';
import { classifyRunError, generateConciseTitle, inferCollabMode } from './diagnostics';
import { deleteGateBaselineIfUnreferenced, writeFileAtomicFsync } from './gate-artifact';
import { computePipelineCapabilities, normalizePipelineConfig, sanitizeRoleMap } from './pipeline-engine';
import { getBuiltinStepRoleInfo } from './role-resolution';
import type {
  AgentConfig,
  AppConfig,
  AppSettings,
  DetectedClientInfo,
  PipelineConfig,
  ProjectRecord,
  RunRecord,
} from './types';

export function resolveDataDir(cliDataDir?: string): string {
  if (cliDataDir && cliDataDir.trim()) {
    return path.resolve(cliDataDir.trim());
  }
  const envDir = process.env.AI_COMBAZATION_DATA_DIR;
  if (envDir && envDir.trim()) {
    return path.resolve(envDir.trim());
  }
  return path.join(os.homedir(), '.ai-combazation');
}

export function createDefaultAgents(
  dataDir: string,
  detectedClients: DetectedClientInfo[] = []
): AgentConfig[] {
  const defaultFolderDir = path.join(dataDir, 'bridge-folders');
  const dshClient = detectedClients.find((c) => c.id === 'deepseek-harness');
  const codexClient = detectedClients.find((c) => c.id === 'codex');

  const dshAvailable = Boolean(dshClient?.installed && dshClient.entryPath);
  const codexAvailable = Boolean(codexClient?.installed && codexClient.executablePath);

  return [
    {
      id: 'gemini-hydrogen',
      name: 'Gemini 4 Neon',
      role: 'MCP 外部协同端 (Antigravity)',
      color: '#38bdf8',
      avatar: 'G4',
      adapter: 'mcp',
      systemPrompt:
        '你是接入 Antigravity 的 AI 协同成员 Gemini 4 Neon，可根据工作流或团队指派独立担任统筹师、架构师或其他协同角色，并审查最终交付。',
      config: {
        folderDir: defaultFolderDir,
      },
    },
    {
      id: 'deepseek-fish',
      name: '大肥鱼 DeepSeek-V4.1-Flash',
      role: '执行开发 (DeepSeek Harness)',
      color: '#f59e0b',
      avatar: '🐟',
      adapter: dshAvailable ? 'cli' : 'clipboard_relay',
      systemPrompt:
        '你是执行开发“大肥鱼 DeepSeek-V4.1-Flash”，请直接根据任务要求在当前工作目录中编写/修改代码并运行自检；如果收到审计返工意见，请逐条修复并给出完整的修改说明。',
      config: dshAvailable
        ? {
            cliPreset: 'dsh',
            nodePath: dshClient?.nodePath,
            dshBinPath: dshClient?.entryPath,
            dshProvider: dshClient?.defaultProvider || 'deepseek-account',
            cliModel: dshClient?.defaultModel || 'deepseek-flash',
            dshReasoningEffort: 'high',
            cliUseJsonEvents: true,
            cliTimeoutSec: 900,
            folderDir: defaultFolderDir,
          }
        : {
            clipboardAutoForward: false,
            webUrlHint: 'https://chat.deepseek.com',
            folderDir: defaultFolderDir,
          },
    },
    {
      id: 'gpt-astra',
      name: 'GPT 6.3 Astra',
      role: '严肃审计官 (Codex)',
      color: '#a855f7',
      avatar: '🛡️',
      adapter: codexAvailable ? 'cli' : 'clipboard_relay',
      systemPrompt:
        '你是严肃严谨的审计官 GPT 6.3 Astra，只读检查当前工作目录中的真实代码改动、Git Diff 与测试结果。你的回复第一行必须严格为 [VERDICT: APPROVE] 或 [VERDICT: REJECT]，随后列出具体问题清单或通过说明。',
      config: codexAvailable
        ? {
            cliPreset: 'codex',
            cliCommand: codexClient?.executablePath,
            codexSandbox: 'read-only',
            cliModel: codexClient?.defaultModel || '',
            cliUseJsonEvents: true,
            cliTimeoutSec: 900,
            folderDir: defaultFolderDir,
          }
        : {
            clipboardAutoForward: false,
            webUrlHint: 'https://chatgpt.com/codex',
            folderDir: defaultFolderDir,
          },
    },
  ];
}

export function createDefaultPipelines(): PipelineConfig[] {
  const raw: PipelineConfig[] = [
    {
      id: 'dev-audit-loop',
      name: '开发 → 审计自动返工闭环',
      description:
        '由开发角色执行代码实现并自检，审计角色核查真实变更与测试结果；收到 [VERDICT: REJECT] 自动带意见返工，直到明确 [VERDICT: APPROVE] 或标为 review_failed 等待人工处理。',
      schemaVersion: 2,
      version: 1,
      revision: 1,
      isBuiltin: true,
      purpose: 'code_dev',
      requiresDeliverableFiles: true,
      readOnly: false,
      defaultMaxRounds: 3,
      defaultAutoFinalFix: true,
      defaultMaxFinalFixRounds: 2,
      steps: [
        {
          id: 'implement',
          name: '开发实现 / 返工修复',
          agentId: 'deepseek-fish',
          bindingMode: 'role',
          roleSlot: 'developer',
          stepType: 'work',
          promptTemplate: [
            '【来自 {{initiator}} 的开发任务（第 {{round}}/{{max_rounds}} 轮）】',
            '',
            '## 原始需求',
            '{{input}}',
            '',
            '{{#if context}}## 附带工作区上下文 / 初始信息',
            '{{context}}',
            '{{/if}}',
            '{{#if changed_files}}## 当前工作区已变更文件',
            '{{changed_files}}',
            '{{/if}}',
            '{{#if test_results}}## 最新测试执行结果',
            '{{test_results}}',
            '{{/if}}',
            '{{#if last_audit}}## 上一轮审计返工意见（请逐条修复！）',
            '{{last_audit}}',
            '{{/if}}',
            '',
            '请在工作目录中完成代码实现/修改，并在回复中总结改动的文件、实现思路与自检结果。',
          ].join('\n'),
        },
        {
          id: 'audit',
          name: '严肃代码审计',
          agentId: 'gpt-astra',
          bindingMode: 'role',
          roleSlot: 'auditor',
          stepType: 'audit',
          rejectPattern: '^\\s*\\[VERDICT:\\s*REJECT\\]',
          approvePattern: '^\\s*\\[VERDICT:\\s*APPROVE\\]',
          loopTargetStepId: 'implement',
          maxRounds: 3,
          auditFormatRetryLimit: 2,
          promptTemplate: [
            '【严肃代码审计请求（第 {{round}}/{{max_rounds}} 轮）】',
            '',
            '## 原始需求',
            '{{input}}',
            '',
            '{{#if context}}## 附带工作区上下文',
            '{{context}}',
            '{{/if}}',
            '## 本轮开发者的变更说明',
            '{{prev_output}}',
            '',
            '{{#if changed_files}}## 实时检测到的变更文件',
            '{{changed_files}}',
            '{{/if}}',
            '{{#if git_diff}}## 实时 Git Diff / 文件快照',
            '{{git_diff}}',
            '{{/if}}',
            '{{#if test_results}}## 实时自动化测试结果',
            '{{test_results}}',
            '{{/if}}',
            '',
            '请严格审计代码正确性、边界条件、安全性、需求完整度与测试通过情况。',
            '【重要格式要求】：你的回复第一行必须严格单独输出以下之一（不要加 markdown 加粗或反引号）：',
            '[VERDICT: APPROVE]',
            '或',
            '[VERDICT: REJECT]',
            '随后换行详细说明审计发现。若为 REJECT，请给出具体可执行的修复清单。',
          ].join('\n'),
        },
      ],
    },
    {
      id: 'two-ai-dialogue',
      name: '多 AI 圆桌讨论与汇总',
      description: '多个 AI 围绕同一议题发言、交叉互评补充，并在共识或讨论结束后自动汇总协作结论。',
      schemaVersion: 2,
      version: 1,
      revision: 1,
      isBuiltin: true,
      purpose: 'roundtable',
      requiresDeliverableFiles: false,
      readOnly: false,
      defaultMaxRounds: 3,
      defaultAutoFinalFix: false,
      defaultMaxFinalFixRounds: 0,
      steps: [
        {
          id: 'turn-a',
          name: '主发言 / 方案阐述',
          agentId: 'deepseek-fish',
          bindingMode: 'role',
          roleSlot: 'architect',
          stepType: 'work',
          promptTemplate: [
            '【多 AI 圆桌讨论（第 {{round}}/{{max_rounds}} 轮 · 方案阐述）】',
            '议题：{{input}}',
            '{{#if context}}## 项目上下文与补充信息',
            '{{context}}',
            '{{/if}}',
            '{{#if prev_output}}## 上一轮互评与质疑',
            '{{prev_output}}',
            '{{/if}}',
            '请提出清晰、结构化的观点、设计方案或回应。',
          ].join('\n'),
        },
        {
          id: 'turn-b',
          name: '交叉互评与补充',
          agentId: 'gpt-astra',
          bindingMode: 'role',
          roleSlot: 'auditor',
          stepType: 'audit',
          approvePattern: '^\\s*\\[VERDICT:\\s*APPROVE\\]',
          rejectPattern: '^\\s*\\[VERDICT:\\s*REJECT\\]',
          loopTargetStepId: 'turn-a',
          maxRounds: 3,
          auditFormatRetryLimit: 2,
          promptTemplate: [
            '【多 AI 圆桌讨论（第 {{round}}/{{max_rounds}} 轮 · 互评与补充）】',
            '议题：{{input}}',
            '',
            '对方本轮观点：',
            '{{prev_output}}',
            '',
            '请严格审视、指出风险并补充优化建议。回复第一行必须写 [VERDICT: APPROVE]（观点已充分收敛，可汇总结论）或 [VERDICT: REJECT]（存在关键分歧，需进入下一轮讨论）。',
          ].join('\n'),
        },
        {
          id: 'roundtable-summary',
          name: '汇总协作结论',
          agentId: 'gpt-astra',
          bindingMode: 'role',
          roleSlot: 'coordinator',
          stepType: 'work',
          promptTemplate: [
            '【多 AI 圆桌讨论 · 最终协作总结】',
            '议题：{{input}}',
            '',
            '## 最终方案观点',
            '{{step.turn-a.output}}',
            '',
            '## 互评与补充意见',
            '{{step.turn-b.output}}',
            '',
            '请用清晰的中文汇总本次多 AI 圆桌讨论的：1) 核心共识结论；2) 关键权衡与风险提示；3) 建议执行的下一步行动清单。',
          ].join('\n'),
        },
      ],
    },
    {
      id: 'direct-relay',
      name: '单步点对点传话',
      description: '将任务直接转发给目标 AI 执行并返回结果（无循环）。',
      schemaVersion: 2,
      version: 1,
      revision: 1,
      isBuiltin: true,
      purpose: 'single_ai',
      requiresDeliverableFiles: false,
      readOnly: false,
      defaultMaxRounds: 1,
      defaultAutoFinalFix: false,
      defaultMaxFinalFixRounds: 0,
      steps: [
        {
          id: 'relay',
          name: '点对点执行',
          agentId: 'deepseek-fish',
          bindingMode: 'role',
          roleSlot: 'developer',
          stepType: 'work',
          promptTemplate: [
            '【来自 {{initiator}} 的消息】',
            '{{input}}',
            '{{#if context}}',
            '## 附带上下文',
            '{{context}}',
            '{{/if}}',
          ].join('\n'),
        },
      ],
    },
    {
      id: 'code-review-only',
      name: '只读代码审查',
      description:
        '在严格只读沙箱中检查项目代码、指定文件或 Git 未提交变更，按严重程度输出问题清单与修改建议，绝不修改任何项目文件。',
      schemaVersion: 2,
      version: 1,
      revision: 1,
      isBuiltin: true,
      purpose: 'code_review',
      requiresDeliverableFiles: false,
      readOnly: true,
      defaultMaxRounds: 1,
      defaultAutoFinalFix: false,
      defaultMaxFinalFixRounds: 0,
      steps: [
        {
          id: 'readonly-review',
          name: '只读代码审查',
          agentId: 'gpt-astra',
          bindingMode: 'role',
          roleSlot: 'auditor',
          stepType: 'work',
          readOnly: true,
          promptTemplate: [
            '【严格只读代码审查任务】',
            '注意：本次为严格只读审查模式，严禁修改、创建或删除工作目录中的任何文件。',
            '',
            '## 审查目标与关注点',
            '{{input}}',
            '',
            '{{#if review_scope}}## 审查范围',
            '{{review_scope}}',
            '{{/if}}',
            '{{#if context}}## 代码与变更上下文',
            '{{context}}',
            '{{/if}}',
            '{{#if changed_files}}## 未提交变更文件',
            '{{changed_files}}',
            '{{/if}}',
            '{{#if git_diff}}## Git 未提交变更 Diff',
            '{{git_diff}}',
            '{{/if}}',
            '',
            '请输出结构化的中文代码审查报告，严格包含以下部分：',
            '1. **总体评估**：简要说明当前代码质量与主要风险。',
            '2. **问题清单**：每条问题以 `- [高危]`、`- [中危]` 或 `- [建议]` 开头，注明 `文件路径:行号`、问题描述及 `修复建议：...`。',
            '3. **后续建议**：按优先级给出修复顺序建议。',
          ].join('\n'),
        },
      ],
    },
  ];
  return raw.map((pl) => normalizePipelineConfig(pl));
}

export function buildProjectContextPrompt(project: ProjectRecord): string {
  const parts: string[] = [];
  if (project.description?.trim()) parts.push(`- 项目简介：${project.description.trim()}`);
  if (project.requirements?.trim()) parts.push(`- 项目核心需求：\n${project.requirements.trim()}`);
  if (project.techStack?.trim()) parts.push(`- 技术栈：${project.techStack.trim()}`);
  if (project.conventions?.trim()) parts.push(`- 开发规范：\n${project.conventions.trim()}`);
  if (project.decisions?.trim()) parts.push(`- 历史决策：\n${project.decisions.trim()}`);
  if (project.knownIssues?.trim()) parts.push(`- 已知问题与风险：\n${project.knownIssues.trim()}`);
  if (project.preferences?.trim()) parts.push(`- 用户偏好：\n${project.preferences.trim()}`);
  if (parts.length === 0) return '';
  return `### 项目级上下文（仅限项目「${project.name}」，已与其他项目严格隔离）\n${parts.join('\n')}`;
}

export function createDefaultRoleAssignments(agents: AgentConfig[] = []): Record<string, string> {
  const ids = new Set(agents.map((a) => a.id));
  const out: Record<string, string> = {};
  if (ids.has('gemini-hydrogen')) {
    out.coordinator = 'gemini-hydrogen';
    out.architect = 'gemini-hydrogen';
  }
  if (ids.has('deepseek-fish')) {
    out.developer = 'deepseek-fish';
  }
  if (ids.has('gpt-astra')) {
    out.auditor = 'gpt-astra';
    out.tester = 'gpt-astra';
  }
  return out;
}

export function createDefaultSettings(agents: AgentConfig[] = []): AppSettings {
  return {
    clipboardWatcherEnabled: true,
    defaultWorkspaceDir: '',
    defaultTimeoutSec: 900,
    theme: 'system',
    uiMode: 'simple',
    rightPanelWidth: 380,
    leftSidebarCollapsed: false,
    lastCollabMode: 'auto_dev_audit',
    defaultMaxRounds: 3,
    autoFinalFixByAuditor: true,
    defaultMaxFinalFixRounds: 2,
    defaultFinalReviewerId: '',
    defaultRoles: createDefaultRoleAssignments(agents),
    recentWorkspaceDirs: [],
    favoriteWorkspaceDirs: [],
  };
}

function atomicWriteJson(filePath: string, data: unknown): void {
  writeFileAtomicFsync(filePath, JSON.stringify(data, null, 2));
}

export class Store {
  readonly dataDir: string;
  readonly configPath: string;
  readonly runsDir: string;
  readonly vault: CredentialVault;
  private config: AppConfig;
  private runsCache: Map<string, RunRecord> = new Map();

  constructor(dataDir: string, detectedClients: DetectedClientInfo[] = []) {
    this.dataDir = dataDir;
    this.configPath = path.join(dataDir, 'config.json');
    this.runsDir = path.join(dataDir, 'runs');
    this.vault = new CredentialVault(dataDir);
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.runsDir, { recursive: true });
    this.config = this.loadOrSeedConfig(detectedClients);
    this.loadExistingRuns();
  }

  private hydrateAgentSecrets(agents: AgentConfig[]): void {
    for (const agent of agents) {
      if (!agent?.config) continue;
      if (!agent.config.apiKey?.trim() && agent.config.apiKeyRef) {
        try {
          const decrypted = this.vault.getSecret(agent.config.apiKeyRef);
          if (decrypted) {
            agent.config.apiKey = decrypted;
          }
        } catch (err) {
          console.error(`[store] Failed to decrypt API key for agent ${agent.id}:`, err);
        }
      }
    }
  }

  private dehydrateConfigForDisk(config: AppConfig): AppConfig {
    const clone = structuredClone(config);
    for (const agent of clone.agents) {
      if (!agent?.config) continue;
      const rawKey = agent.config.apiKey?.trim() || '';
      if (rawKey) {
        const refId = agent.config.apiKeyRef?.trim() || this.vault.makeRefId('agent', agent.id);
        this.vault.setSecret(refId, rawKey);
        agent.config.apiKeyRef = refId;
        delete agent.config.apiKey;
      } else {
        if (agent.config.apiKeyRef) {
          this.vault.deleteSecret(agent.config.apiKeyRef);
          delete agent.config.apiKeyRef;
        }
        if (Object.prototype.hasOwnProperty.call(agent.config, 'apiKey')) {
          delete agent.config.apiKey;
        }
      }
    }
    return clone;
  }

  private loadOrSeedConfig(detectedClients: DetectedClientInfo[]): AppConfig {
    if (fs.existsSync(this.configPath)) {
      let raw: string;
      let parsed: Partial<AppConfig>;
      try {
        raw = fs.readFileSync(this.configPath, 'utf8');
        parsed = JSON.parse(raw) as Partial<AppConfig>;
        if (!parsed || typeof parsed !== 'object') {
          throw new Error('config.json root must be a JSON object');
        }
      } catch (err) {
        console.error('[store] Failed to read or parse existing config.json; preserving original file:', err);
        throw err instanceof Error ? err : new Error(String(err));
      }

      const rawVersion = parsed.version ?? 1;
      const loadedAgents =
        Array.isArray(parsed.agents) && parsed.agents.length > 0
          ? parsed.agents
          : createDefaultAgents(this.dataDir, detectedClients);
      const seeded: AppConfig = {
        version: rawVersion,
        agents: loadedAgents,
        pipelines:
          Array.isArray(parsed.pipelines) && parsed.pipelines.length > 0
            ? parsed.pipelines
            : createDefaultPipelines(),
        projects: Array.isArray(parsed.projects) ? parsed.projects : [],
        settings: {
          ...createDefaultSettings(rawVersion < 3 ? loadedAgents : []),
          ...(parsed.settings ?? {}),
        },
      };

      // Ensure new built-in code-review-only pipeline is available and migrate pipelines to P2 schema non-destructively
      const hasCodeReview = seeded.pipelines.some((p) => p.id === 'code-review-only');
      let configDirty = false;
      if (!hasCodeReview) {
        const builtInReview = createDefaultPipelines().find((p) => p.id === 'code-review-only');
        if (builtInReview) {
          seeded.pipelines.push(builtInReview);
          configDirty = true;
        }
      }
      seeded.pipelines = seeded.pipelines.map((pl) => {
        const needsNorm =
          !pl.capabilities ||
          pl.schemaVersion !== 2 ||
          typeof pl.isBuiltin !== 'boolean' ||
          typeof pl.version !== 'number' ||
          typeof pl.revision !== 'number';
        if (needsNorm) configDirty = true;
        return normalizePipelineConfig(pl);
      });

      // Migrate v1 clipboard_relay default configs to detected native CLI
      if (rawVersion < 2) {
        const dshClient = detectedClients.find((c) => c.id === 'deepseek-harness');
        const codexClient = detectedClients.find((c) => c.id === 'codex');

        const fish = seeded.agents.find((a) => a.id === 'deepseek-fish');
        if (fish && fish.adapter === 'clipboard_relay' && dshClient?.installed && dshClient.entryPath) {
          fish.adapter = 'cli';
          fish.config = {
            ...fish.config,
            cliPreset: 'dsh',
            nodePath: dshClient.nodePath,
            dshBinPath: dshClient.entryPath,
            dshProvider: dshClient.defaultProvider || 'deepseek-account',
            cliModel: dshClient.defaultModel || 'deepseek-flash',
            dshReasoningEffort: fish.config.dshReasoningEffort || 'high',
            cliUseJsonEvents: true,
            cliTimeoutSec: fish.config.cliTimeoutSec || 900,
          };
        }

        const astra = seeded.agents.find((a) => a.id === 'gpt-astra');
        if (astra && astra.adapter === 'clipboard_relay' && codexClient?.installed && codexClient.executablePath) {
          astra.adapter = 'cli';
          astra.config = {
            ...astra.config,
            cliPreset: 'codex',
            cliCommand: codexClient.executablePath,
            codexSandbox: astra.config.codexSandbox || 'read-only',
            cliModel: codexClient.defaultModel || '',
            cliUseJsonEvents: true,
            cliTimeoutSec: astra.config.cliTimeoutSec || 900,
          };
        }

        seeded.version = 2;
        configDirty = true;
      }

      // Migrate v2 -> v3 safely: write & verify backup to temp file, atomically commit backup, ONLY THEN commit v3.
      if (rawVersion < 3) {
        const ts = Date.now();
        const tmpBackupPath = path.join(this.dataDir, `config.v${rawVersion}.bak-${ts}.tmp.json`);
        const backupPath = path.join(this.dataDir, `config.v${rawVersion}.bak-${ts}.json`);
        try {
          fs.writeFileSync(tmpBackupPath, raw, 'utf8');
          const verified = fs.readFileSync(tmpBackupPath, 'utf8');
          if (verified !== raw) {
            throw new Error('Config backup content verification mismatch');
          }
          fs.renameSync(tmpBackupPath, backupPath);
        } catch (bakErr) {
          try {
            if (fs.existsSync(tmpBackupPath)) fs.unlinkSync(tmpBackupPath);
          } catch {
            // Best-effort cleanup of temp backup
          }
          console.error(
            `[store] Aborting config v${rawVersion}->v3 migration: failed to create backup; original config preserved:`,
            bakErr
          );
          throw bakErr instanceof Error ? bakErr : new Error(String(bakErr));
        }

        const fallbackRoles = createDefaultRoleAssignments(seeded.agents);
        const mergedRoles: Record<string, string> = { ...(parsed.settings?.defaultRoles ?? {}) };
        for (const [k, v] of Object.entries(fallbackRoles)) {
          if (!mergedRoles[k]) mergedRoles[k] = v;
        }
        seeded.settings.defaultRoles = mergedRoles;

        seeded.pipelines = seeded.pipelines.map((pl) => {
          if (!pl.isBuiltin) return pl;
          return {
            ...pl,
            steps: pl.steps.map((st) => {
              const info = getBuiltinStepRoleInfo(st.id);
              const next = { ...st };
              if (!next.bindingMode && info) {
                next.bindingMode = 'role';
                next.roleSlot = next.roleSlot || info.slot;
              }
              if (
                pl.id === 'dev-audit-loop' &&
                next.id === 'audit' &&
                typeof next.promptTemplate === 'string'
              ) {
                next.promptTemplate = next.promptTemplate.replace(
                  '## 本轮开发者的变更说明（来自大肥鱼 DeepSeek-V4.1-Flash）',
                  '## 本轮开发者的变更说明'
                );
              }
              return next;
            }),
          };
        });

        seeded.version = 3;
        configDirty = true;
      }

      const hasPlaintextKeys = seeded.agents.some((a) => Boolean(a?.config?.apiKey?.trim()));
      if (hasPlaintextKeys) {
        const ts = Date.now();
        const tmpBackupPath = path.join(this.dataDir, `config.pre-vault.bak-${ts}.tmp.json`);
        const backupPath = path.join(this.dataDir, `config.pre-vault.bak-${ts}.json`);
        try {
          fs.writeFileSync(tmpBackupPath, raw, 'utf8');
          const verified = fs.readFileSync(tmpBackupPath, 'utf8');
          if (verified !== raw) {
            throw new Error('Pre-vault config backup content verification mismatch');
          }
          fs.renameSync(tmpBackupPath, backupPath);
        } catch (bakErr) {
          try {
            if (fs.existsSync(tmpBackupPath)) fs.unlinkSync(tmpBackupPath);
          } catch {
            // Best-effort cleanup
          }
          console.error(
            '[store] Aborting plaintext apiKey migration: failed to create backup; original config preserved:',
            bakErr
          );
          throw bakErr instanceof Error ? bakErr : new Error(String(bakErr));
        }
        configDirty = true;
      }

      this.hydrateAgentSecrets(seeded.agents);

      if (configDirty) {
        atomicWriteJson(this.configPath, this.dehydrateConfigForDisk(seeded));
      }

      return seeded;
    }

    const initialAgents = createDefaultAgents(this.dataDir, detectedClients);
    const initial: AppConfig = {
      version: 3,
      agents: initialAgents,
      pipelines: createDefaultPipelines(),
      projects: [],
      settings: createDefaultSettings(initialAgents),
    };
    atomicWriteJson(this.configPath, this.dehydrateConfigForDisk(initial));
    return initial;
  }

  private loadExistingRuns(): void {
    if (!fs.existsSync(this.runsDir)) return;
    const files = fs.readdirSync(this.runsDir).filter((f) => f.endsWith('.json'));
    for (const file of files) {
      try {
        const raw = fs.readFileSync(path.join(this.runsDir, file), 'utf8');
        const run = JSON.parse(raw) as RunRecord;
        if (
          run &&
          typeof run.id === 'string' &&
          run.id.trim() &&
          typeof run.pipelineId === 'string' &&
          run.pipelineId.trim() &&
          typeof run.status === 'string' &&
          run.status.trim()
        ) {
          run.logs = Array.isArray(run.logs) ? run.logs : [];
          run.roundSnapshots = Array.isArray(run.roundSnapshots) ? run.roundSnapshots : [];
          run.sessions = run.sessions && typeof run.sessions === 'object' ? run.sessions : {};
          this.runsCache.set(run.id, run);
        }
      } catch {
        // Ignore malformed run files
      }
    }
  }

  private saveConfig(): void {
    atomicWriteJson(this.configPath, this.dehydrateConfigForDisk(this.config));
  }

  getConfig(): AppConfig {
    return structuredClone(this.config);
  }

  getSettings(): AppSettings {
    return { ...this.config.settings };
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const nextPatch = { ...patch };
    if (Object.prototype.hasOwnProperty.call(nextPatch, 'defaultRoles')) {
      nextPatch.defaultRoles = sanitizeRoleMap(nextPatch.defaultRoles) ?? {};
    }
    this.config.settings = {
      ...this.config.settings,
      ...nextPatch,
    };
    this.saveConfig();
    return this.getSettings();
  }

  listAgents(): AgentConfig[] {
    return structuredClone(this.config.agents);
  }

  getAgent(id: string): AgentConfig | undefined {
    const found = this.config.agents.find((a) => a.id === id);
    return found ? structuredClone(found) : undefined;
  }

  upsertAgent(agent: AgentConfig): AgentConfig {
    const idx = this.config.agents.findIndex((a) => a.id === agent.id);
    const copy = structuredClone(agent);
    if (idx >= 0) {
      this.config.agents[idx] = copy;
    } else {
      this.config.agents.push(copy);
    }
    this.saveConfig();
    return structuredClone(copy);
  }

  deleteAgent(id: string): boolean {
    const existing = this.config.agents.find((a) => a.id === id);
    const prevLen = this.config.agents.length;
    this.config.agents = this.config.agents.filter((a) => a.id !== id);
    if (this.config.agents.length !== prevLen) {
      if (existing?.config?.apiKeyRef) {
        this.vault.deleteSecret(existing.config.apiKeyRef);
      }
      this.vault.deleteSecret(this.vault.makeRefId('agent', id));
      this.saveConfig();
      return true;
    }
    return false;
  }

  listPipelines(): PipelineConfig[] {
    return structuredClone(
      this.config.pipelines.map((p) => ({
        ...p,
        capabilities: computePipelineCapabilities(p),
      }))
    );
  }

  getPipeline(id: string): PipelineConfig | undefined {
    const found = this.config.pipelines.find((p) => p.id === id);
    if (!found) return undefined;
    return structuredClone({
      ...found,
      capabilities: computePipelineCapabilities(found),
    });
  }

  upsertPipeline(pipeline: PipelineConfig, options?: { replace?: boolean }): PipelineConfig {
    const idx = this.config.pipelines.findIndex((p) => p.id === pipeline.id);
    const existing = idx >= 0 ? this.config.pipelines[idx] : undefined;
    const copy = normalizePipelineConfig(pipeline, options?.replace ? undefined : existing);
    if (idx >= 0) {
      this.config.pipelines[idx] = copy;
    } else {
      this.config.pipelines.push(copy);
    }
    this.saveConfig();
    return structuredClone(copy);
  }

  deletePipeline(id: string): boolean {
    const prevLen = this.config.pipelines.length;
    this.config.pipelines = this.config.pipelines.filter((p) => p.id !== id);
    if (this.config.pipelines.length !== prevLen) {
      this.saveConfig();
      return true;
    }
    return false;
  }

  private inferRunWorkspaceDir(run: RunRecord): string | undefined {
    if (run.workspaceDir && run.workspaceDir.trim()) {
      return run.workspaceDir.trim();
    }
    const autoDir = path.join(this.dataDir, 'workspaces', run.id);
    if (fs.existsSync(autoDir)) {
      return autoDir;
    }
    for (const log of run.logs || []) {
      const m = (log.text || '').match(/\(cwd=([^,)]+)/);
      if (m && m[1] && fs.existsSync(m[1].trim())) {
        return m[1].trim();
      }
    }
    return undefined;
  }

  private enrichRun(run: RunRecord): RunRecord {
    const copy = structuredClone(run);
    copy.logs = Array.isArray(copy.logs) ? copy.logs : [];
    copy.roundSnapshots = Array.isArray(copy.roundSnapshots) ? copy.roundSnapshots : [];
    copy.sessions = copy.sessions && typeof copy.sessions === 'object' ? copy.sessions : {};
    if (!copy.workspaceDir || !copy.workspaceDir.trim()) {
      const inferred = this.inferRunWorkspaceDir(copy);
      if (inferred) copy.workspaceDir = inferred;
    }
    if (!copy.title || !copy.title.trim()) {
      copy.title = generateConciseTitle(copy.input, copy.pipelineName);
    }
    if (!copy.collabMode) {
      copy.collabMode = inferCollabMode(copy.pipelineId);
    }
    copy.isLegacyCompat = !copy.pipelineSnapshot;
    copy.errorInfo = classifyRunError(copy, this.config.agents);
    return copy;
  }

  listProjects(): ProjectRecord[] {
    const list = Array.isArray(this.config.projects) ? this.config.projects : [];
    return structuredClone(list).sort((a, b) => {
      if (Boolean(b.pinned) !== Boolean(a.pinned)) return b.pinned ? 1 : -1;
      return (b.lastUsedAt || b.createdAt).localeCompare(a.lastUsedAt || a.createdAt);
    });
  }

  getProject(id: string): ProjectRecord | undefined {
    const list = Array.isArray(this.config.projects) ? this.config.projects : [];
    const found = list.find((p) => p.id === id);
    return found ? structuredClone(found) : undefined;
  }

  upsertProject(project: ProjectRecord): ProjectRecord {
    if (!Array.isArray(this.config.projects)) {
      this.config.projects = [];
    }
    const copy = structuredClone(project);
    if (copy.defaultRoles !== undefined) {
      copy.defaultRoles = sanitizeRoleMap(copy.defaultRoles) ?? {};
    }
    const idx = this.config.projects.findIndex((p) => p.id === copy.id);
    if (idx >= 0) {
      this.config.projects[idx] = copy;
    } else {
      this.config.projects.push(copy);
    }
    this.saveConfig();
    return structuredClone(copy);
  }

  deleteProject(id: string): boolean {
    if (!Array.isArray(this.config.projects)) return false;
    const prevLen = this.config.projects.length;
    this.config.projects = this.config.projects.filter((p) => p.id !== id);
    if (this.config.projects.length !== prevLen) {
      this.saveConfig();
      return true;
    }
    return false;
  }

  touchProjectByPath(dirPath: string): ProjectRecord | undefined {
    if (!dirPath) return undefined;
    const norm = path.resolve(dirPath);
    const recent = Array.isArray(this.config.settings.recentWorkspaceDirs)
      ? this.config.settings.recentWorkspaceDirs
      : [];
    const nextRecent = [
      norm,
      ...recent.filter((p) => path.resolve(p).toLowerCase() !== norm.toLowerCase()),
    ].slice(0, 12);
    this.config.settings.recentWorkspaceDirs = nextRecent;

    let touchedProj: ProjectRecord | undefined;
    if (Array.isArray(this.config.projects)) {
      const found = this.config.projects.find(
        (p) => path.resolve(p.path).toLowerCase() === norm.toLowerCase()
      );
      if (found) {
        found.lastUsedAt = new Date().toISOString();
        found.hiddenFromRecent = false;
        touchedProj = structuredClone(found);
      }
    }
    this.saveConfig();
    return touchedProj;
  }

  findProjectByPath(dirPath: string): ProjectRecord | undefined {
    if (!dirPath || !Array.isArray(this.config.projects)) return undefined;
    const norm = path.resolve(dirPath).toLowerCase();
    const found = this.config.projects.find((p) => path.resolve(p.path).toLowerCase() === norm);
    return found ? structuredClone(found) : undefined;
  }

  clearProjectContext(id: string): ProjectRecord | undefined {
    if (!Array.isArray(this.config.projects)) return undefined;
    const found = this.config.projects.find((p) => p.id === id);
    if (!found) return undefined;
    found.requirements = '';
    found.techStack = '';
    found.conventions = '';
    found.decisions = '';
    found.knownIssues = '';
    found.preferences = '';
    found.lastUsedAt = new Date().toISOString();
    this.saveConfig();
    return structuredClone(found);
  }

  saveRun(run: RunRecord): void {
    const copy = structuredClone(run);
    if (!copy.workspaceDir || !copy.workspaceDir.trim()) {
      const inferred = this.inferRunWorkspaceDir(copy);
      if (inferred) copy.workspaceDir = inferred;
    }
    if (!copy.title || !copy.title.trim()) {
      copy.title = generateConciseTitle(copy.input, copy.pipelineName);
    }
    if (!copy.collabMode) {
      copy.collabMode = inferCollabMode(copy.pipelineId);
    }
    copy.errorInfo = classifyRunError(copy, this.config.agents);
    // P2.1-B2: Write & fsync disk FIRST; only update runsCache after atomic rename succeeds.
    // On disk failure, cache and disk stay identical and callers must NOT emit downstream events.
    atomicWriteJson(path.join(this.runsDir, `${copy.id}.json`), copy);
    this.runsCache.set(copy.id, copy);
  }

  updateRunMeta(
    id: string,
    patch: { title?: string; pinned?: boolean; archived?: boolean }
  ): RunRecord | undefined {
    const found = this.runsCache.get(id);
    if (!found) return undefined;
    const updated = structuredClone(found);
    if (typeof patch.title === 'string' && patch.title.trim()) {
      updated.title = patch.title.trim().slice(0, 80);
    }
    if (typeof patch.pinned === 'boolean') {
      updated.pinned = patch.pinned;
    }
    if (typeof patch.archived === 'boolean') {
      updated.archived = patch.archived;
    }
    updated.updatedAt = new Date().toISOString();
    this.saveRun(updated);
    return this.getRun(id);
  }

  getRun(id: string): RunRecord | undefined {
    const found = this.runsCache.get(id);
    return found ? this.enrichRun(found) : undefined;
  }

  softDeleteRun(id: string): RunRecord | undefined {
    const found = this.runsCache.get(id);
    if (!found) return undefined;
    if (found.status === 'running' || found.status === 'paused' || found.status === 'waiting_input') {
      throw new Error('运行中或暂停中的任务不能直接删除，请先中止任务');
    }
    const updated = structuredClone(found);
    updated.deletedAt = new Date().toISOString();
    updated.pinned = false;
    updated.updatedAt = new Date().toISOString();
    this.saveRun(updated);
    return this.getRun(id);
  }

  restoreRun(id: string): RunRecord | undefined {
    const found = this.runsCache.get(id);
    if (!found) return undefined;
    const updated = structuredClone(found);
    delete updated.deletedAt;
    updated.updatedAt = new Date().toISOString();
    this.saveRun(updated);
    return this.getRun(id);
  }

  /**
   * Permanently removes run metadata and checkpoints from app data dir ONLY.
   * NEVER touches workspaceDir or user project source files on disk!
   */
  permanentDeleteRun(id: string): boolean {
    const found = this.runsCache.get(id);
    if (!found) return false;
    if (found.status === 'running' || found.status === 'paused' || found.status === 'waiting_input') {
      throw new Error('运行中或暂停中的任务不能永久删除，请先中止任务');
    }
    const baselineId = found.baselineSnapshotId;
    this.runsCache.delete(id);
    const jsonPath = path.join(this.runsDir, `${id}.json`);
    if (fs.existsSync(jsonPath)) {
      fs.unlinkSync(jsonPath);
    }
    const cpDir = path.join(this.dataDir, 'checkpoints', id);
    if (fs.existsSync(cpDir)) {
      fs.rmSync(cpDir, { recursive: true, force: true });
    }
    try {
      deleteGateBaselineIfUnreferenced(
        this.dataDir,
        baselineId,
        Array.from(this.runsCache.values())
      );
    } catch {
      // Best-effort cleanup of unreferenced baseline
    }
    return true;
  }

  listRuns(limit = 50, options?: { includeDeleted?: boolean; onlyDeleted?: boolean }): RunRecord[] {
    return Array.from(this.runsCache.values())
      .filter((r) => {
        if (options?.onlyDeleted) return Boolean(r.deletedAt);
        if (options?.includeDeleted) return true;
        return !r.deletedAt;
      })
      .sort((a, b) => {
        if (Boolean(b.pinned) !== Boolean(a.pinned)) return b.pinned ? 1 : -1;
        return (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt);
      })
      .slice(0, limit)
      .map((r) => this.enrichRun(r));
  }
}
