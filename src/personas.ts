import { getEmbeddedAiGirlsPersonasManifest } from './assets';
import type { EmbeddedAiGirlPersonaItem } from './generated/assets';
import type { AgentConfig, AgentPersonaMode } from './types';

export const KNOWN_PERSONA_KEYS = [
  'gpt',
  'gemini',
  'deepseek',
  'claude',
  'grok',
  'kimi',
  'glm',
  'qwen',
  'seed',
  'minimax',
  'llama',
] as const;

export const PERSONA_BLOCK_MARKER = '[AI_GIRLS_PERSONA:';

export function normalizePersonaMode(raw: unknown, fallback: AgentPersonaMode = 'auto'): AgentPersonaMode {
  if (raw === 'manual' || raw === 'off' || raw === 'auto') {
    return raw;
  }
  return fallback;
}

export function normalizePersonaId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return undefined;
  const norm = cleaned === 'codex' ? 'gpt' : cleaned;
  return (KNOWN_PERSONA_KEYS as readonly string[]).includes(norm) ? norm : undefined;
}

export function detectAgentPersonaKey(
  agent: Pick<AgentConfig, 'id' | 'name' | 'config'> | null | undefined
): string | null {
  if (!agent) return null;
  const apiFormatHint =
    agent.config?.apiFormat &&
    agent.config.apiFormat !== 'openai' &&
    agent.config.apiFormat !== 'ollama'
      ? agent.config.apiFormat
      : '';
  const hay = [
    agent.id,
    agent.name,
    agent.config?.cliPreset,
    apiFormatHint,
    agent.config?.model,
    agent.config?.cliModel,
    agent.config?.modelDisplayName,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (/claude|anthropic|sonnet|opus|haiku/.test(hay)) return 'claude';
  if (/gemini|hydrogen|google|antigravity/.test(hay)) return 'gemini';
  if (/deepseek|dsh|whale|鲸|大肥鱼|fish/.test(hay)) return 'deepseek';
  if (/codex|gpt|openai|chatgpt|astra|(?<![a-z])o[134](?![a-z0-9])/.test(hay)) return 'gpt';
  if (/(?<![a-z])glm(?![a-z])|zhipu|chatglm|智谱|bigmodel/.test(hay)) return 'glm';
  if (/grok|(?<![a-z])xai(?![a-z])/.test(hay)) return 'grok';
  if (/kimi|moonshot|月之暗面/.test(hay)) return 'kimi';
  if (/llama|meta-llama/.test(hay)) return 'llama';
  if (/minimax|abab|海螺/.test(hay)) return 'minimax';
  if (/qwen|tongyi|通义|千问|dashscope/.test(hay)) return 'qwen';
  if (/(?<![a-z])seed(?![a-z])|doubao|豆包|bytedance|volc|火山/.test(hay)) return 'seed';
  return null;
}

export interface ResolvedAgentPersona {
  mode: AgentPersonaMode;
  requestedId: string | null;
  resolvedKey: string | null;
  matchedBy: 'auto' | 'manual' | 'off' | 'none' | 'unavailable';
  available: boolean;
  profile: EmbeddedAiGirlPersonaItem | null;
}

export function resolveAgentPersona(agent: AgentConfig | null | undefined): ResolvedAgentPersona {
  const manifest = getEmbeddedAiGirlsPersonasManifest();
  const mode = normalizePersonaMode(agent?.personaMode, 'auto');
  const requestedId = normalizePersonaId(agent?.personaId) || null;

  if (!agent || mode === 'off') {
    return {
      mode,
      requestedId: mode === 'manual' ? requestedId : null,
      resolvedKey: null,
      matchedBy: 'off',
      available: manifest.enabled,
      profile: null,
    };
  }

  const key = mode === 'manual' ? requestedId : detectAgentPersonaKey(agent);
  if (!key) {
    return {
      mode,
      requestedId: mode === 'manual' ? requestedId : null,
      resolvedKey: null,
      matchedBy: 'none',
      available: manifest.enabled,
      profile: null,
    };
  }

  if (!manifest.enabled || !Array.isArray(manifest.items)) {
    return {
      mode,
      requestedId: mode === 'manual' ? requestedId : null,
      resolvedKey: key,
      matchedBy: 'unavailable',
      available: false,
      profile: null,
    };
  }

  const profile = manifest.items.find((it) => it && it.key === key) || null;
  if (!profile) {
    return {
      mode,
      requestedId: mode === 'manual' ? requestedId : null,
      resolvedKey: key,
      matchedBy: 'unavailable',
      available: manifest.enabled,
      profile: null,
    };
  }

  return {
    mode,
    requestedId: mode === 'manual' ? requestedId : null,
    resolvedKey: profile.key,
    matchedBy: mode,
    available: true,
    profile,
  };
}

export function buildPersonaPromptBlock(
  agent: AgentConfig,
  contextKind: 'chat' | 'workflow'
): string {
  const resolved = resolveAgentPersona(agent);
  const p = resolved.profile;
  if (!p) return '';

  const o = p.original;
  const header = `${PERSONA_BLOCK_MARKER}${p.key}:${contextKind}] ${p.displayName}（来源：HABAI182 / AI Girls Atlas · CC BY 4.0）`;
  const priorityNote =
    '优先级声明：用户明确填写的系统提示词、角色职责、记忆内容与任务交付要求始终高于本风格设定。以下仅属原创角色设定草案，与社区印象及真实模型能力评测严格区分。';

  if (contextKind === 'chat') {
    const dialogueLines =
      p.dialogues && p.dialogues.length > 0
        ? [
            '示范对白（仅作口吻参考，勿机械照抄，非真实模型输出）：',
            ...p.dialogues.map((d) => `- 「${d.text}」`),
          ].join('\n')
        : '';

    return [
      header,
      priorityNote,
      `角色定位：${o.role}`,
      `核心动机：${o.motivation}`,
      `性格反差：${o.tension}`,
      `说话口吻：${o.speech}`,
      `工作方式：${o.workflow}`,
      `澄清方式：${o.clarification}`,
      `纠错方式：${o.correction}`,
      `关怀方式：${o.care}`,
      dialogueLines,
    ]
      .filter(Boolean)
      .join('\n');
  }

  return [
    header,
    priorityNote,
    `定位参考：${o.role}`,
    `沟通口吻：${o.speech}`,
    `工作方式：${o.workflow}`,
    `澄清方式：${o.clarification}`,
    `纠错方式：${o.correction}`,
    `协作关怀：${o.care}`,
    '专业任务边界：仅在说明与沟通中体现自然风格；必须严格保证事实准确、基于证据纠错，并完整遵守所有结构化输出格式（如 [VERDICT: APPROVE] / [VERDICT: REJECT]、JSON、代码补丁、工具协议）；绝不改变任务权限、审批流、只读保护、工具限制或额度规则。',
  ].join('\n');
}

export function applyPersonaToSystemPrompt(
  baseSystemPrompt: string,
  agent: AgentConfig,
  contextKind: 'chat' | 'workflow'
): string {
  const base = String(baseSystemPrompt || '');
  if (base.includes(PERSONA_BLOCK_MARKER)) {
    return base;
  }
  const block = buildPersonaPromptBlock(agent, contextKind);
  if (!block) return base;
  return base.trim() ? `${base.trim()}\n\n${block}` : block;
}
