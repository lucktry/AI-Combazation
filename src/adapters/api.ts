import { normalizeOpenAiModelsUrl } from '../model-discovery/openai-compatible';
import { redactSecrets } from '../model-discovery/types';
import type { AgentConfig } from '../types';

export interface AdapterContext {
  runId: string;
  stepId: string;
  fromAgentId: string;
  timeoutMs: number;
  timeoutOverrideMs?: number;
  signal: AbortSignal;
  workspaceDir?: string;
  stepType?: 'work' | 'audit' | 'notify';
  forceReadOnly?: boolean;
  temporaryWriteAccess?: boolean;
  freshSession?: boolean;
  sessionId?: string;
  handoffId?: string;
  onLog?: (stream: 'stdout' | 'stderr' | 'event' | 'info', text: string) => void;
}

export async function runApiAdapter(
  agent: AgentConfig,
  prompt: string,
  ctx: AdapterContext
): Promise<{ content: string; metadata?: Record<string, unknown> }> {
  const format = agent.config.apiFormat ?? 'openai';
  const apiKey = agent.config.apiKey?.trim() || '';
  const model = agent.config.model?.trim() || agent.config.cliModel?.trim() || '';
  const reasoningEffort = agent.config.reasoningEffort?.trim() || '';
  const timeoutMs =
    ctx.timeoutOverrideMs && ctx.timeoutOverrideMs > 0
      ? ctx.timeoutOverrideMs
      : (agent.config.apiTimeoutSec ?? 120) * 1000 || ctx.timeoutMs;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('API request timed out')), timeoutMs);
  const onParentAbort = () => controller.abort(new Error('Run aborted'));
  ctx.signal.addEventListener('abort', onParentAbort, { once: true });

  try {
    if (format === 'anthropic') {
      if (!apiKey) {
        throw new Error(`成员「${agent.name}」缺少 Anthropic Claude API Key（BYOK 自备密钥）`);
      }
      const chosenModel = model || 'claude-sonnet-4-20250514';
      const rawBase = (agent.config.apiBaseUrl?.trim() || 'https://api.anthropic.com')
        .replace(/\/+$/, '')
        .replace(/\/v1$/i, '');
      const url = `${rawBase}/v1/messages`;
      const body: Record<string, unknown> = {
        model: chosenModel,
        max_tokens: 4096,
        messages: [{ role: 'user', content: prompt }],
      };
      if (agent.systemPrompt?.trim()) {
        body.system = agent.systemPrompt.trim();
      }
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await res.text();
      if (!res.ok) {
        throw new Error(
          `Anthropic Claude API HTTP ${res.status}: ${redactSecrets(text, [apiKey]).slice(0, 500)}`
        );
      }
      const json = JSON.parse(text) as {
        model?: string;
        content?: Array<{ type?: string; text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      const out = (json.content || [])
        .filter((b) => b.type === 'text' || typeof b.text === 'string')
        .map((b) => b.text || '')
        .join('')
        .trim();
      if (!out) {
        throw new Error('Anthropic Claude API returned empty content');
      }
      return {
        content: out,
        metadata: {
          adapter: 'api',
          format: 'anthropic',
          model: json.model || chosenModel,
          authSource: 'Anthropic API Key (BYOK)',
          usage: json.usage
            ? {
                inputTokens: json.usage.input_tokens,
                outputTokens: json.usage.output_tokens,
                totalTokens: (json.usage.input_tokens || 0) + (json.usage.output_tokens || 0),
              }
            : undefined,
        },
      };
    }

    if (format === 'gemini') {
      if (!apiKey) {
        throw new Error(`成员「${agent.name}」缺少 Gemini API Key`);
      }
      const chosenModel = model || 'gemini-2.5-flash';
      const base = (
        agent.config.apiBaseUrl?.trim() || 'https://generativelanguage.googleapis.com/v1beta'
      ).replace(/\/+$/, '');
      const url = `${base}/models/${encodeURIComponent(chosenModel)}:generateContent`;

      const body: Record<string, unknown> = {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
      };
      if (agent.systemPrompt?.trim()) {
        body.systemInstruction = { parts: [{ text: agent.systemPrompt.trim() }] };
      }

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const text = await res.text();
      if (!res.ok) {
        throw new Error(`Gemini API HTTP ${res.status}: ${redactSecrets(text, [apiKey]).slice(0, 500)}`);
      }
      const json = JSON.parse(text) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const out = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
      if (!out.trim()) {
        throw new Error('Gemini API returned empty content');
      }
      return {
        content: out,
        metadata: {
          adapter: 'api',
          format: 'gemini',
          model: chosenModel,
          reasoningEffort: reasoningEffort || undefined,
          authSource: 'Gemini API Key',
        },
      };
    }

    if (format === 'ollama') {
      const rawBase = (agent.config.apiBaseUrl?.trim() || 'http://127.0.0.1:11434')
        .replace(/\/+$/, '')
        .replace(/\/v1$/i, '');
      const chosenModel = model || 'llama3';
      const messages: Array<{ role: string; content: string }> = [];
      if (agent.systemPrompt?.trim()) {
        messages.push({ role: 'system', content: agent.systemPrompt.trim() });
      }
      messages.push({ role: 'user', content: prompt });

      const res = await fetch(`${rawBase}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: chosenModel, messages, stream: false }),
        signal: controller.signal,
      });
      const text = await res.text();
      if (!res.ok) {
        throw new Error(`Ollama HTTP ${res.status}: ${text.slice(0, 500)}`);
      }
      const json = JSON.parse(text) as { message?: { content?: string } };
      const out = json.message?.content ?? '';
      if (!out.trim()) {
        throw new Error('Ollama returned empty message.content');
      }
      return {
        content: out,
        metadata: {
          adapter: 'api',
          format: 'ollama',
          model: chosenModel,
          authSource: '本地 Ollama 服务',
        },
      };
    }

    // OpenAI-compatible Chat Completions (DeepSeek, OpenAI, custom relays, vLLM, etc.)
    const { normalizedBase, hostLabel } = normalizeOpenAiModelsUrl(agent.config.apiBaseUrl);
    const url = `${normalizedBase}/chat/completions`;
    const chosenModel = model || 'gpt-4o';
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const messages: Array<{ role: string; content: string }> = [];
    if (agent.systemPrompt?.trim()) {
      messages.push({ role: 'system', content: agent.systemPrompt.trim() });
    }
    messages.push({ role: 'user', content: prompt });

    const payload: Record<string, unknown> = {
      model: chosenModel,
      messages,
    };
    if (reasoningEffort) {
      payload.reasoning_effort = reasoningEffort;
    }

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const text = await res.text();
    if (!res.ok) {
      throw new Error(
        `OpenAI 兼容 API (${hostLabel}) HTTP ${res.status}: ${redactSecrets(text, [apiKey]).slice(0, 500)}`
      );
    }
    const json = JSON.parse(text) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };
    const out = json.choices?.[0]?.message?.content ?? '';
    if (!out.trim()) {
      throw new Error('API returned empty choices[0].message.content');
    }
    const usage = json.usage
      ? {
          inputTokens: json.usage.prompt_tokens,
          outputTokens: json.usage.completion_tokens,
          totalTokens: json.usage.total_tokens,
        }
      : undefined;

    return {
      content: out,
      metadata: {
        adapter: 'api',
        format: 'openai',
        model: json.model || chosenModel,
        reasoningEffort: reasoningEffort || undefined,
        authSource: apiKey ? `API Key (${hostLabel})` : hostLabel,
        usage,
      },
    };
  } catch (err) {
    const safeMsg = redactSecrets(err instanceof Error ? err.message : String(err), [apiKey]);
    throw new Error(safeMsg);
  } finally {
    clearTimeout(timer);
    ctx.signal.removeEventListener('abort', onParentAbort);
  }
}
