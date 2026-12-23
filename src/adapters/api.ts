import { normalizeOpenAiModelsUrl } from '../model-discovery/openai-compatible';
import { redactSecrets } from '../model-discovery/types';
import type { AgentConfig } from '../types';
import {
  buildWorkspaceToolsSystemPrompt,
  executeWorkspaceTool,
  OPENAI_WORKSPACE_TOOLS,
  parseWorkspaceToolBlocks,
  stripWorkspaceToolBlocks,
  type WorkspaceToolResult,
} from './workspace-tools';

const MAX_WORKSPACE_TOOL_ROUNDS = 16;

interface ToolOpLog {
  round: number;
  tool: string;
  path?: string;
  ok: boolean;
  mutated?: boolean;
  summary: string;
}

function formatTagToolResults(results: WorkspaceToolResult[]): string {
  const lines = ['[WORKSPACE_TOOL_RESULT]'];
  for (const r of results) {
    lines.push(
      `--- ${r.tool}${r.path ? ` (${r.path})` : ''} | ok=${r.ok} | ${r.summary} ---`,
      r.output
    );
  }
  lines.push(
    '请继续下一步操作；如果全部修改已完成，请直接输出最终中文修复说明（不要再包含 <workspace_tool> 标签）。'
  );
  return lines.join('\n');
}

function summarizeToolOps(ops: ToolOpLog[]): string {
  if (ops.length === 0) return '（未执行任何工作区文件操作）';
  return [
    `已执行 ${ops.length} 次工作区文件操作：`,
    ...ops.map((o) => `- [第 ${o.round} 轮] ${o.ok ? '✓' : '✗'} ${o.summary}`),
  ].join('\n');
}

function recordToolOp(
  ctx: AdapterContext,
  apiKey: string,
  ops: ToolOpLog[],
  round: number,
  result: WorkspaceToolResult
): void {
  ops.push({
    round,
    tool: result.tool,
    path: result.path,
    ok: result.ok,
    mutated: result.mutated,
    summary: result.summary,
  });
  const safeSummary = redactSecrets(result.summary, [apiKey]);
  ctx.onLog?.(
    'info',
    `[API 文件工具 · 第 ${round} 轮] ${result.ok ? '✓' : '✗'} ${result.tool}${result.path ? `(${result.path})` : ''} — ${safeSummary}`
  );
}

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

  const workspaceDir = ctx.workspaceDir?.trim() || '';
  const workspaceWriteEnabled =
    agent.config.allowWorkspaceWrite === true &&
    Boolean(workspaceDir) &&
    ctx.forceReadOnly !== true &&
    ctx.stepType !== 'audit';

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

      if (!workspaceWriteEnabled) {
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

      const systemText = [
        agent.systemPrompt?.trim() || '',
        buildWorkspaceToolsSystemPrompt(workspaceDir, false),
      ]
        .filter(Boolean)
        .join('\n\n');
      const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [
        { role: 'user', content: prompt },
      ];
      const toolOps: ToolOpLog[] = [];
      let totalInput = 0;
      let totalOutput = 0;
      let lastModel = chosenModel;
      let finalOut = '';
      let rounds = 0;

      for (let round = 1; round <= MAX_WORKSPACE_TOOL_ROUNDS; round++) {
        rounds = round;
        const body: Record<string, unknown> = {
          model: chosenModel,
          max_tokens: 4096,
          system: systemText,
          messages,
        };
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
        if (json.model) lastModel = json.model;
        totalInput += json.usage?.input_tokens || 0;
        totalOutput += json.usage?.output_tokens || 0;
        const out = (json.content || [])
          .filter((b) => b.type === 'text' || typeof b.text === 'string')
          .map((b) => b.text || '')
          .join('')
          .trim();
        const blocks = parseWorkspaceToolBlocks(out);
        if (blocks.length === 0) {
          finalOut = out || (toolOps.length > 0 ? summarizeToolOps(toolOps) : '');
          break;
        }
        messages.push({ role: 'assistant', content: out });
        const results = blocks.map((b) => {
          const r = executeWorkspaceTool(workspaceDir, b.tool, b.args);
          recordToolOp(ctx, apiKey, toolOps, round, r);
          return r;
        });
        if (round === MAX_WORKSPACE_TOOL_ROUNDS) {
          finalOut = stripWorkspaceToolBlocks(out) || summarizeToolOps(toolOps);
          break;
        }
        messages.push({ role: 'user', content: formatTagToolResults(results) });
      }
      if (!finalOut.trim()) {
        throw new Error('Anthropic Claude API returned empty content');
      }
      return {
        content: finalOut,
        metadata: {
          adapter: 'api',
          format: 'anthropic',
          model: lastModel,
          authSource: 'Anthropic API Key (BYOK)',
          usage:
            totalInput || totalOutput
              ? { inputTokens: totalInput, outputTokens: totalOutput, totalTokens: totalInput + totalOutput }
              : undefined,
          workspaceTools: { enabled: true, mode: 'tag', rounds, ops: toolOps },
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

      if (!workspaceWriteEnabled) {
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

      const systemText = [
        agent.systemPrompt?.trim() || '',
        buildWorkspaceToolsSystemPrompt(workspaceDir, false),
      ]
        .filter(Boolean)
        .join('\n\n');
      const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [
        { role: 'user', parts: [{ text: prompt }] },
      ];
      const toolOps: ToolOpLog[] = [];
      let finalOut = '';
      let rounds = 0;

      for (let round = 1; round <= MAX_WORKSPACE_TOOL_ROUNDS; round++) {
        rounds = round;
        const body: Record<string, unknown> = {
          contents,
          systemInstruction: { parts: [{ text: systemText }] },
        };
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
        const blocks = parseWorkspaceToolBlocks(out);
        if (blocks.length === 0) {
          finalOut = out.trim() || (toolOps.length > 0 ? summarizeToolOps(toolOps) : '');
          break;
        }
        contents.push({ role: 'model', parts: [{ text: out }] });
        const results = blocks.map((b) => {
          const r = executeWorkspaceTool(workspaceDir, b.tool, b.args);
          recordToolOp(ctx, apiKey, toolOps, round, r);
          return r;
        });
        if (round === MAX_WORKSPACE_TOOL_ROUNDS) {
          finalOut = stripWorkspaceToolBlocks(out) || summarizeToolOps(toolOps);
          break;
        }
        contents.push({ role: 'user', parts: [{ text: formatTagToolResults(results) }] });
      }
      if (!finalOut.trim()) {
        throw new Error('Gemini API returned empty content');
      }
      return {
        content: finalOut,
        metadata: {
          adapter: 'api',
          format: 'gemini',
          model: chosenModel,
          reasoningEffort: reasoningEffort || undefined,
          authSource: 'Gemini API Key',
          workspaceTools: { enabled: true, mode: 'tag', rounds, ops: toolOps },
        },
      };
    }

    if (format === 'ollama') {
      const rawBase = (agent.config.apiBaseUrl?.trim() || 'http://127.0.0.1:11434')
        .replace(/\/+$/, '')
        .replace(/\/v1$/i, '');
      const chosenModel = model || 'llama3';
      const messages: Array<{ role: string; content: string }> = [];
      if (!workspaceWriteEnabled) {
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

      const systemText = [
        agent.systemPrompt?.trim() || '',
        buildWorkspaceToolsSystemPrompt(workspaceDir, false),
      ]
        .filter(Boolean)
        .join('\n\n');
      messages.push({ role: 'system', content: systemText });
      messages.push({ role: 'user', content: prompt });
      const toolOps: ToolOpLog[] = [];
      let finalOut = '';
      let rounds = 0;

      for (let round = 1; round <= MAX_WORKSPACE_TOOL_ROUNDS; round++) {
        rounds = round;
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
        const blocks = parseWorkspaceToolBlocks(out);
        if (blocks.length === 0) {
          finalOut = out.trim() || (toolOps.length > 0 ? summarizeToolOps(toolOps) : '');
          break;
        }
        messages.push({ role: 'assistant', content: out });
        const results = blocks.map((b) => {
          const r = executeWorkspaceTool(workspaceDir, b.tool, b.args);
          recordToolOp(ctx, apiKey, toolOps, round, r);
          return r;
        });
        if (round === MAX_WORKSPACE_TOOL_ROUNDS) {
          finalOut = stripWorkspaceToolBlocks(out) || summarizeToolOps(toolOps);
          break;
        }
        messages.push({ role: 'user', content: formatTagToolResults(results) });
      }
      if (!finalOut.trim()) {
        throw new Error('Ollama returned empty message.content');
      }
      return {
        content: finalOut,
        metadata: {
          adapter: 'api',
          format: 'ollama',
          model: chosenModel,
          authSource: '本地 Ollama 服务',
          workspaceTools: { enabled: true, mode: 'tag', rounds, ops: toolOps },
        },
      };
    }

    // OpenAI-compatible Chat Completions (DeepSeek, OpenAI, GLM, custom relays, vLLM, etc.)
    const { normalizedBase, hostLabel } = normalizeOpenAiModelsUrl(agent.config.apiBaseUrl);
    const url = `${normalizedBase}/chat/completions`;
    const chosenModel = model || 'gpt-4o';
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    if (!workspaceWriteEnabled) {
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
    }

    // Opt-in local workspace write mode: native OpenAI tool_calls with automatic <workspace_tool> fallback
    let useNativeTools = true;
    const baseSystem = agent.systemPrompt?.trim() || '';
    const messages: Array<Record<string, unknown>> = [
      {
        role: 'system',
        content: [baseSystem, buildWorkspaceToolsSystemPrompt(workspaceDir, true)]
          .filter(Boolean)
          .join('\n\n'),
      },
      { role: 'user', content: prompt },
    ];
    const toolOps: ToolOpLog[] = [];
    let totalIn = 0;
    let totalOut = 0;
    let totalTok = 0;
    let lastModel = chosenModel;
    let finalOut = '';
    let rounds = 0;

    for (let round = 1; round <= MAX_WORKSPACE_TOOL_ROUNDS; round++) {
      rounds = round;
      const payload: Record<string, unknown> = {
        model: chosenModel,
        messages,
      };
      if (reasoningEffort) {
        payload.reasoning_effort = reasoningEffort;
      }
      if (useNativeTools) {
        payload.tools = OPENAI_WORKSPACE_TOOLS;
        payload.tool_choice = 'auto';
      }

      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const text = await res.text();
      if (!res.ok) {
        if (round === 1 && useNativeTools && (res.status === 400 || res.status === 422)) {
          useNativeTools = false;
          messages[0] = {
            role: 'system',
            content: [baseSystem, buildWorkspaceToolsSystemPrompt(workspaceDir, false)]
              .filter(Boolean)
              .join('\n\n'),
          };
          ctx.onLog?.(
            'info',
            `[API 文件工具] 上游接口不支持原生 tools 参数（HTTP ${res.status}），自动回退为结构化标签工具协议`
          );
          round = 0;
          continue;
        }
        throw new Error(
          `OpenAI 兼容 API (${hostLabel}) HTTP ${res.status}: ${redactSecrets(text, [apiKey]).slice(0, 500)}`
        );
      }

      const json = JSON.parse(text) as {
        model?: string;
        choices?: Array<{
          message?: {
            content?: string | null;
            tool_calls?: Array<{
              id?: string;
              type?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      if (json.model) lastModel = json.model;
      totalIn += json.usage?.prompt_tokens || 0;
      totalOut += json.usage?.completion_tokens || 0;
      totalTok += json.usage?.total_tokens || 0;

      const msg = json.choices?.[0]?.message;
      const contentStr = typeof msg?.content === 'string' ? msg.content : '';
      const toolCalls = Array.isArray(msg?.tool_calls) ? msg!.tool_calls : [];

      if (toolCalls.length > 0) {
        messages.push({
          role: 'assistant',
          content: contentStr,
          tool_calls: toolCalls,
        });
        for (let i = 0; i < toolCalls.length; i++) {
          const tc = toolCalls[i];
          const tcId = tc.id || `call_${round}_${i}`;
          const fnName = tc.function?.name || '';
          let parsedArgs: Record<string, unknown> = {};
          const rawArgStr = tc.function?.arguments;
          if (typeof rawArgStr === 'string' && rawArgStr.trim()) {
            try {
              const obj = JSON.parse(rawArgStr);
              if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
                parsedArgs = obj as Record<string, unknown>;
              }
            } catch {
              const badRes: WorkspaceToolResult = {
                ok: false,
                tool: fnName,
                summary: `工具参数 JSON 解析失败: ${fnName}`,
                output: `Invalid JSON arguments for ${fnName}: ${rawArgStr.slice(0, 200)}`,
              };
              recordToolOp(ctx, apiKey, toolOps, round, badRes);
              messages.push({
                role: 'tool',
                tool_call_id: tcId,
                content: JSON.stringify({ ok: false, summary: badRes.summary, output: badRes.output }),
              });
              continue;
            }
          }
          const result = executeWorkspaceTool(workspaceDir, fnName, parsedArgs);
          recordToolOp(ctx, apiKey, toolOps, round, result);
          messages.push({
            role: 'tool',
            tool_call_id: tcId,
            content: JSON.stringify({
              ok: result.ok,
              summary: result.summary,
              output: result.output,
            }),
          });
        }
        continue;
      }

      const tagBlocks = parseWorkspaceToolBlocks(contentStr);
      if (tagBlocks.length > 0) {
        messages.push({ role: 'assistant', content: contentStr });
        const results = tagBlocks.map((b) => {
          const r = executeWorkspaceTool(workspaceDir, b.tool, b.args);
          recordToolOp(ctx, apiKey, toolOps, round, r);
          return r;
        });
        if (round === MAX_WORKSPACE_TOOL_ROUNDS) {
          finalOut = stripWorkspaceToolBlocks(contentStr) || summarizeToolOps(toolOps);
          break;
        }
        messages.push({ role: 'user', content: formatTagToolResults(results) });
        continue;
      }

      if (!contentStr.trim() && toolOps.length > 0) {
        finalOut = summarizeToolOps(toolOps);
      } else {
        finalOut = contentStr;
      }
      break;
    }

    if (!finalOut.trim()) {
      // Max rounds reached while still emitting tool_calls: request one final summary without tools
      messages.push({
        role: 'user',
        content: '已达到单次任务最大工具调用轮次限制，请不要再调用工具，直接用中文汇总已完成的文件修改与现状。',
      });
      try {
        const sumRes = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify({ model: chosenModel, messages }),
          signal: controller.signal,
        });
        if (sumRes.ok) {
          const sumJson = (await sumRes.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          finalOut = sumJson.choices?.[0]?.message?.content?.trim() || '';
        }
      } catch {
        // fall through to deterministic summary
      }
      if (!finalOut.trim()) {
        finalOut =
          toolOps.length > 0
            ? summarizeToolOps(toolOps)
            : '';
      }
    }

    if (!finalOut.trim()) {
      throw new Error('API returned empty choices[0].message.content');
    }

    const usage =
      totalIn || totalOut || totalTok
        ? {
            inputTokens: totalIn || undefined,
            outputTokens: totalOut || undefined,
            totalTokens: totalTok || totalIn + totalOut || undefined,
          }
        : undefined;

    return {
      content: finalOut,
      metadata: {
        adapter: 'api',
        format: 'openai',
        model: lastModel,
        reasoningEffort: reasoningEffort || undefined,
        authSource: apiKey ? `API Key (${hostLabel})` : hostLabel,
        usage,
        workspaceTools: {
          enabled: true,
          mode: useNativeTools ? 'native_or_tag' : 'tag',
          rounds,
          ops: toolOps,
        },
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
