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
  onLog?: (stream: 'stdout' | 'stderr' | 'event' | 'info', text: string) => void;
}

export async function runApiAdapter(
  agent: AgentConfig,
  prompt: string,
  ctx: AdapterContext
): Promise<{ content: string; metadata?: Record<string, unknown> }> {
  const format = agent.config.apiFormat ?? 'openai';
  const apiKey = agent.config.apiKey?.trim() || '';
  const model = agent.config.model?.trim() || '';
  const timeoutMs = (agent.config.apiTimeoutSec ?? 120) * 1000 || ctx.timeoutMs;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('API request timed out')), timeoutMs);
  const onParentAbort = () => controller.abort(new Error('Run aborted'));
  ctx.signal.addEventListener('abort', onParentAbort, { once: true });

  try {
    if (format === 'gemini') {
      if (!apiKey) {
        throw new Error(`Agent "${agent.name}" missing Gemini API key`);
      }
      const chosenModel = model || 'gemini-2.5-flash';
      const base = (agent.config.apiBaseUrl?.trim() || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
      const url = `${base}/models/${encodeURIComponent(chosenModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;

      const body: Record<string, unknown> = {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
      };
      if (agent.systemPrompt?.trim()) {
        body.systemInstruction = { parts: [{ text: agent.systemPrompt.trim() }] };
      }

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const text = await res.text();
      if (!res.ok) {
        throw new Error(`Gemini API HTTP ${res.status}: ${text.slice(0, 500)}`);
      }
      const json = JSON.parse(text) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const out = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
      if (!out.trim()) {
        throw new Error('Gemini API returned empty content');
      }
      return { content: out, metadata: { adapter: 'api', format: 'gemini', model: chosenModel } };
    }

    // OpenAI-compatible Chat Completions (DeepSeek, OpenAI, local Ollama/vLLM, etc.)
    const rawBase = (agent.config.apiBaseUrl?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const url = rawBase.endsWith('/chat/completions') ? rawBase : `${rawBase}/chat/completions`;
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

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: chosenModel,
        messages,
      }),
      signal: controller.signal,
    });

    const text = await res.text();
    if (!res.ok) {
      throw new Error(`OpenAI-compatible API HTTP ${res.status}: ${text.slice(0, 500)}`);
    }
    const json = JSON.parse(text) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const out = json.choices?.[0]?.message?.content ?? '';
    if (!out.trim()) {
      throw new Error('API returned empty choices[0].message.content');
    }
    return { content: out, metadata: { adapter: 'api', format: 'openai', model: chosenModel } };
  } finally {
    clearTimeout(timer);
    ctx.signal.removeEventListener('abort', onParentAbort);
  }
}
