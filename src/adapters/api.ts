import { normalizeOpenAiModelsUrl } from '../model-discovery/openai-compatible';
import { redactSecrets } from '../model-discovery/types';
import type { AgentConfig, RunLiveProgress, RunProgressPhase } from '../types';
import {
  buildWorkspaceToolsSystemPrompt,
  executeWorkspaceTool,
  OPENAI_WORKSPACE_TOOLS,
  parseWorkspaceToolBlocks,
  stripWorkspaceToolBlocks,
  type WorkspaceToolResult,
} from './workspace-tools';

const MAX_WORKSPACE_TOOL_ROUNDS = 16;
const MAX_PREVIEW_CHARS = 1200;
const STREAM_PROGRESS_THROTTLE_MS = 120;
const WAIT_HEARTBEAT_INTERVAL_MS = 2000;

interface ParsedToolCall {
  id?: string;
  type?: string;
  function?: { name?: string; arguments?: string };
}

interface ParsedOpenAiResult {
  model?: string;
  content: string;
  reasoningSummary?: string;
  toolCalls: ParsedToolCall[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  streaming: boolean;
  firstTokenAt?: string;
}

function capTextTail(text: string, apiKey: string, maxChars = MAX_PREVIEW_CHARS): string {
  if (!text) return '';
  const safe = redactSecrets(text, apiKey ? [apiKey] : []);
  if (safe.length <= maxChars) return safe;
  return `…${safe.slice(safe.length - maxChars)}`;
}

function capTextHead(text: string, apiKey: string, maxChars = MAX_PREVIEW_CHARS): string {
  if (!text) return '';
  const safe = redactSecrets(text, apiKey ? [apiKey] : []);
  if (safe.length <= maxChars) return safe;
  return `${safe.slice(0, maxChars)}…`;
}

function formatWaitSec(startedMs: number): number {
  return Math.max(0, Math.floor((Date.now() - startedMs) / 1000));
}

function isAbortLikeError(err: unknown, ctxSignal: AbortSignal): boolean {
  if (ctxSignal.aborted) return true;
  if (!(err instanceof Error)) return false;
  return err.name === 'AbortError' || /run aborted|aborted/i.test(err.message);
}

function isTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return /timed out|timeout/i.test(err.message);
}

function emitProgress(
  ctx: AdapterContext,
  update: Partial<RunLiveProgress> & { phase: RunProgressPhase; lastEventText: string }
): void {
  ctx.onProgress?.(update);
}

function createWaitHeartbeat(
  ctx: AdapterContext,
  requestStartMs: number,
  streaming: boolean,
  labelPrefix: string,
  toolRound?: number
): { stop: () => void } {
  let stopped = false;
  const interval = setInterval(() => {
    if (stopped) return;
    const waited = formatWaitSec(requestStartMs);
    emitProgress(ctx, {
      phase: 'waiting_first_token',
      streaming,
      toolRound,
      lastEventText: `${labelPrefix}（已等待 ${waited} 秒）`,
    });
  }, WAIT_HEARTBEAT_INTERVAL_MS);
  interval.unref?.();
  return {
    stop: () => {
      if (stopped) return;
      stopped = true;
      clearInterval(interval);
    },
  };
}

/**
 * Reads either an SSE (`text/event-stream`) or a non-streaming JSON (`application/json`)
 * response from the SAME single HTTP request without retrying or duplicating calls.
 *
 * Privacy rule: ONLY explicit provider-supplied `reasoning_summary` is read; private
 * reasoning fields (`reasoning_content`, `reasoning`, `thinking`) are strictly ignored.
 */
async function readOpenAiResponseStreamOrJson(options: {
  res: Response;
  ctx: AdapterContext;
  apiKey: string;
  hostLabel: string;
  chosenModel: string;
  requestStartMs: number;
  toolRound?: number;
  waitHeartbeat: { stop: () => void };
}): Promise<ParsedOpenAiResult> {
  const { res, ctx, apiKey, hostLabel, chosenModel, requestStartMs, toolRound, waitHeartbeat } =
    options;
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const isDeclaredSse = contentType.includes('text/event-stream');
  const roundLabel = toolRound && toolRound > 0 ? ` · 工具第 ${toolRound} 轮` : '';

  const parseJsonBody = (rawText: string): ParsedOpenAiResult => {
    const json = JSON.parse(rawText) as {
      model?: string;
      choices?: Array<{
        reasoning_summary?: string;
        message?: {
          content?: string | null;
          reasoning_summary?: string;
          tool_calls?: ParsedToolCall[];
        };
      }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };
    const choice = json.choices?.[0];
    const msg = choice?.message;
    const content = typeof msg?.content === 'string' ? msg.content : '';
    // Strictly read explicit reasoning_summary ONLY (never reasoning_content / reasoning / thinking).
    const explicitSummary =
      typeof msg?.reasoning_summary === 'string'
        ? msg.reasoning_summary
        : typeof choice?.reasoning_summary === 'string'
          ? choice.reasoning_summary
          : '';
    const toolCalls = Array.isArray(msg?.tool_calls) ? msg!.tool_calls : [];
    const nowIso = new Date().toISOString();
    ctx.onLog?.(
      'info',
      `[API] 已收到非流式完整响应（${hostLabel} / ${json.model || chosenModel}${roundLabel}，${content.length} 字符）`
    );
    emitProgress(ctx, {
      phase: 'streaming',
      streaming: false,
      toolRound,
      firstTokenAt: nowIso,
      lastEventText: `已收到非流式完整响应（${content.length} 字符）`,
      answerPreview: content ? capTextTail(content, apiKey) : undefined,
      reasoningSummary: explicitSummary ? capTextHead(explicitSummary, apiKey) : undefined,
      reasoningSource: explicitSummary ? 'provider_summary' : undefined,
    });
    return {
      model: json.model,
      content,
      reasoningSummary: explicitSummary || undefined,
      toolCalls,
      usage: json.usage,
      streaming: false,
      firstTokenAt: nowIso,
    };
  };

  if (!isDeclaredSse && contentType.includes('application/json')) {
    waitHeartbeat.stop();
    const text = await res.text();
    return parseJsonBody(text);
  }

  if (!res.body) {
    waitHeartbeat.stop();
    const text = await res.text();
    if (text.trimStart().startsWith('data:')) {
      return parseSseBufferText(text, ctx, apiKey, hostLabel, chosenModel, roundLabel, toolRound);
    }
    return parseJsonBody(text);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let decidedMode: 'sse' | 'json' | null = isDeclaredSse ? 'sse' : null;
  let jsonAccum = '';

  let model: string | undefined;
  let content = '';
  let reasoningSummary = '';
  let usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined;
  const toolCallsByIndex = new Map<number, { id: string; type: string; name: string; arguments: string }>();

  let firstTokenAt: string | undefined;
  let sawFirstLog = false;
  let lastEmitMs = 0;
  let pendingFlushTimer: NodeJS.Timeout | null = null;
  let streamEnded = false;

  const clearPendingFlush = () => {
    if (pendingFlushTimer) {
      clearTimeout(pendingFlushTimer);
      pendingFlushTimer = null;
    }
  };

  const emitStreamingSnapshot = (lastEventText?: string) => {
    lastEmitMs = Date.now();
    const waited = formatWaitSec(requestStartMs);
    emitProgress(ctx, {
      phase: 'streaming',
      streaming: true,
      toolRound,
      firstTokenAt,
      lastEventText:
        lastEventText ||
        (content.length > 0
          ? `正在流式接收响应（已接收 ${content.length} 字符，耗时 ${waited} 秒）`
          : reasoningSummary.length > 0
            ? `正在接收上游公开思考摘要（耗时 ${waited} 秒）`
            : `已建立流式连接，正在接收响应（耗时 ${waited} 秒）`),
      answerPreview: content ? capTextTail(content, apiKey) : undefined,
      reasoningSummary: reasoningSummary ? capTextHead(reasoningSummary, apiKey) : undefined,
      reasoningSource: reasoningSummary ? 'provider_summary' : undefined,
    });
  };

  const maybeFlushProgress = (force = false, lastEventText?: string) => {
    if (force) {
      clearPendingFlush();
      emitStreamingSnapshot(lastEventText);
      return;
    }
    const elapsed = Date.now() - lastEmitMs;
    if (elapsed >= STREAM_PROGRESS_THROTTLE_MS) {
      clearPendingFlush();
      emitStreamingSnapshot(lastEventText);
      return;
    }
    if (!pendingFlushTimer && !streamEnded) {
      pendingFlushTimer = setTimeout(() => {
        pendingFlushTimer = null;
        if (!streamEnded) {
          emitStreamingSnapshot();
        }
      }, Math.max(10, STREAM_PROGRESS_THROTTLE_MS - elapsed));
      pendingFlushTimer.unref?.();
    }
  };

  const handleSsePayload = (dataStr: string): boolean => {
    const trimmed = dataStr.trim();
    if (!trimmed) return false;
    if (trimmed === '[DONE]') return true;
    let chunk: {
      model?: string;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      choices?: Array<{
        reasoning_summary?: string;
        delta?: {
          content?: string | null;
          reasoning_summary?: string | null;
          tool_calls?: Array<{
            index?: number;
            id?: string;
            type?: string;
            function?: { name?: string; arguments?: string };
          }>;
        };
      }>;
    };
    try {
      chunk = JSON.parse(trimmed);
    } catch {
      return false;
    }

    if (chunk.model) model = chunk.model;
    if (chunk.usage) usage = chunk.usage;

    const choice = chunk.choices?.[0];
    const delta = choice?.delta;
    let gotMeaningful = false;

    if (delta && typeof delta.content === 'string' && delta.content.length > 0) {
      content += delta.content;
      gotMeaningful = true;
    }
    // Strictly read explicit reasoning_summary ONLY (never reasoning_content / reasoning / thinking).
    if (delta && typeof delta.reasoning_summary === 'string' && delta.reasoning_summary.length > 0) {
      reasoningSummary += delta.reasoning_summary;
      gotMeaningful = true;
    } else if (typeof choice?.reasoning_summary === 'string' && choice.reasoning_summary.length > 0) {
      reasoningSummary += choice.reasoning_summary;
      gotMeaningful = true;
    }

    if (delta && Array.isArray(delta.tool_calls)) {
      for (let i = 0; i < delta.tool_calls.length; i++) {
        const tc = delta.tool_calls[i];
        const idx = typeof tc.index === 'number' && tc.index >= 0 ? tc.index : i;
        let entry = toolCallsByIndex.get(idx);
        if (!entry) {
          entry = { id: '', type: 'function', name: '', arguments: '' };
          toolCallsByIndex.set(idx, entry);
        }
        if (typeof tc.id === 'string' && tc.id) entry.id = tc.id;
        if (typeof tc.type === 'string' && tc.type) entry.type = tc.type;
        if (typeof tc.function?.name === 'string') entry.name += tc.function.name;
        if (typeof tc.function?.arguments === 'string') entry.arguments += tc.function.arguments;
        gotMeaningful = true;
      }
    }

    if (!sawFirstLog && gotMeaningful) {
      sawFirstLog = true;
      waitHeartbeat.stop();
      firstTokenAt = new Date().toISOString();
      ctx.onLog?.(
        'info',
        `[API] 已收到首个响应（流式 SSE，${hostLabel} / ${model || chosenModel}${roundLabel}），正在接收内容...`
      );
      maybeFlushProgress(true, '已收到首个流式响应，正在接收...');
    } else if (gotMeaningful) {
      maybeFlushProgress(false);
    }

    return false;
  };

  let eventDataLines: string[] = [];
  let done = false;

  const processLines = (lines: string[]) => {
    for (const rawLine of lines) {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      if (line === '') {
        if (eventDataLines.length > 0) {
          const payload = eventDataLines.join('\n');
          eventDataLines = [];
          if (handleSsePayload(payload)) {
            done = true;
            return;
          }
        }
        continue;
      }
      if (line.startsWith(':')) continue;
      if (line.startsWith('data:')) {
        eventDataLines.push(line.slice(5).trimStart());
      }
    }
  };

  try {
    while (!done) {
      const { value, done: streamDone } = await reader.read();
      if (streamDone) break;
      const decoded = decoder.decode(value, { stream: true });
      if (!decoded) continue;

      if (decidedMode === null) {
        jsonAccum += decoded;
        const trimmedStart = jsonAccum.trimStart();
        if (!trimmedStart) continue;
        if (trimmedStart.startsWith('data:') || trimmedStart.startsWith(':') || trimmedStart.startsWith('event:')) {
          decidedMode = 'sse';
          buffer = jsonAccum;
          jsonAccum = '';
        } else if (trimmedStart.startsWith('{') || trimmedStart.startsWith('[')) {
          decidedMode = 'json';
          waitHeartbeat.stop();
          continue;
        } else {
          continue;
        }
      }

      if (decidedMode === 'json') {
        jsonAccum += decoded;
        continue;
      }

      buffer += decoded;
      const parts = buffer.split('\n');
      buffer = parts.pop() ?? '';
      processLines(parts);
    }

    const tail = decoder.decode();
    if (decidedMode === 'json' || (decidedMode === null && jsonAccum.trim())) {
      waitHeartbeat.stop();
      return parseJsonBody(jsonAccum + tail);
    }

    if (tail) buffer += tail;
    if (!done && buffer.length > 0) {
      processLines([buffer]);
    }
    if (!done && eventDataLines.length > 0) {
      handleSsePayload(eventDataLines.join('\n'));
    }
  } finally {
    streamEnded = true;
    clearPendingFlush();
    waitHeartbeat.stop();
    try {
      await reader.cancel();
    } catch {
      // ignore cancel errors after normal completion
    }
  }

  if (!sawFirstLog) {
    firstTokenAt = new Date().toISOString();
  }

  const toolCalls: ParsedToolCall[] = Array.from(toolCallsByIndex.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, entry]) => ({
      id: entry.id || undefined,
      type: entry.type || 'function',
      function: {
        name: entry.name || undefined,
        arguments: entry.arguments || undefined,
      },
    }));

  if (toolCalls.length > 0) {
    ctx.onLog?.(
      'info',
      `[API] 已收到流式工具调用指令（${toolCalls.length} 项${roundLabel}）`
    );
  } else {
    ctx.onLog?.(
      'info',
      `[API] 响应接收完成（流式，${content.length} 字符${roundLabel}）`
    );
  }

  maybeFlushProgress(
    true,
    toolCalls.length > 0
      ? `已收到 ${toolCalls.length} 项工具调用指令，准备执行...`
      : `响应接收完成（${content.length} 字符）`
  );

  return {
    model,
    content,
    reasoningSummary: reasoningSummary || undefined,
    toolCalls,
    usage,
    streaming: true,
    firstTokenAt,
  };
}

function parseSseBufferText(
  text: string,
  ctx: AdapterContext,
  apiKey: string,
  hostLabel: string,
  chosenModel: string,
  roundLabel: string,
  toolRound?: number
): ParsedOpenAiResult {
  let model: string | undefined;
  let content = '';
  let reasoningSummary = '';
  let usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined;
  const toolCallsByIndex = new Map<number, { id: string; type: string; name: string; arguments: string }>();

  for (const rawLine of text.split(/\r?\n/)) {
    if (!rawLine.startsWith('data:')) continue;
    const payload = rawLine.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const chunk = JSON.parse(payload) as {
        model?: string;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
        choices?: Array<{
          reasoning_summary?: string;
          delta?: {
            content?: string | null;
            reasoning_summary?: string | null;
            tool_calls?: Array<{
              index?: number;
              id?: string;
              type?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
      };
      if (chunk.model) model = chunk.model;
      if (chunk.usage) usage = chunk.usage;
      const choice = chunk.choices?.[0];
      const delta = choice?.delta;
      if (delta && typeof delta.content === 'string') content += delta.content;
      if (delta && typeof delta.reasoning_summary === 'string') reasoningSummary += delta.reasoning_summary;
      else if (typeof choice?.reasoning_summary === 'string') reasoningSummary += choice.reasoning_summary;
      if (delta && Array.isArray(delta.tool_calls)) {
        for (let i = 0; i < delta.tool_calls.length; i++) {
          const tc = delta.tool_calls[i];
          const idx = typeof tc.index === 'number' && tc.index >= 0 ? tc.index : i;
          let entry = toolCallsByIndex.get(idx);
          if (!entry) {
            entry = { id: '', type: 'function', name: '', arguments: '' };
            toolCallsByIndex.set(idx, entry);
          }
          if (typeof tc.id === 'string' && tc.id) entry.id = tc.id;
          if (typeof tc.type === 'string' && tc.type) entry.type = tc.type;
          if (typeof tc.function?.name === 'string') entry.name += tc.function.name;
          if (typeof tc.function?.arguments === 'string') entry.arguments += tc.function.arguments;
        }
      }
    } catch {
      // skip malformed SSE chunk
    }
  }

  const nowIso = new Date().toISOString();
  ctx.onLog?.(
    'info',
    `[API] 响应接收完成（流式，${hostLabel} / ${model || chosenModel}${roundLabel}，${content.length} 字符）`
  );
  emitProgress(ctx, {
    phase: 'streaming',
    streaming: true,
    toolRound,
    firstTokenAt: nowIso,
    lastEventText: `响应接收完成（${content.length} 字符）`,
    answerPreview: content ? capTextTail(content, apiKey) : undefined,
    reasoningSummary: reasoningSummary ? capTextHead(reasoningSummary, apiKey) : undefined,
    reasoningSource: reasoningSummary ? 'provider_summary' : undefined,
  });

  const toolCalls: ParsedToolCall[] = Array.from(toolCallsByIndex.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, entry]) => ({
      id: entry.id || undefined,
      type: entry.type || 'function',
      function: { name: entry.name || undefined, arguments: entry.arguments || undefined },
    }));

  return { model, content, reasoningSummary: reasoningSummary || undefined, toolCalls, usage, streaming: true, firstTokenAt: nowIso };
}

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
  onProgress?: (
    update: Partial<RunLiveProgress> & { phase: RunProgressPhase; lastEventText: string }
  ) => void;
}

/**
 * Reads either an SSE (`text/event-stream`) or JSON response from Anthropic `/v1/messages`
 * in the same single HTTP request.
 * Privacy rule: strictly ignores `thinking_delta`, `signature_delta`, and `thinking` blocks.
 */
async function readAnthropicResponseStreamOrJson(options: {
  res: Response;
  ctx: AdapterContext;
  apiKey: string;
  chosenModel: string;
  requestStartMs: number;
  toolRound?: number;
  waitHeartbeat: { stop: () => void };
}): Promise<{
  model: string;
  content: string;
  usage?: { inputTokens: number; outputTokens: number; totalTokens: number };
  streaming: boolean;
  firstTokenAt?: string;
}> {
  const { res, ctx, apiKey, chosenModel, requestStartMs, toolRound, waitHeartbeat } = options;
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const isSse = contentType.includes('text/event-stream');
  const roundLabel = toolRound && toolRound > 0 ? ` · 工具第 ${toolRound} 轮` : '';

  const parseJson = (rawText: string) => {
    const json = JSON.parse(rawText) as {
      model?: string;
      content?: Array<{ type?: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const out = (json.content || [])
      .filter((b) => b.type === 'text' || (typeof b.text === 'string' && b.type !== 'thinking'))
      .map((b) => b.text || '')
      .join('');
    const inp = json.usage?.input_tokens || 0;
    const outT = json.usage?.output_tokens || 0;
    return {
      model: json.model || chosenModel,
      content: out,
      usage:
        inp || outT ? { inputTokens: inp, outputTokens: outT, totalTokens: inp + outT } : undefined,
      streaming: false,
      firstTokenAt: out ? new Date().toISOString() : undefined,
    };
  };

  if (!isSse || !res.body) {
    const rawText = await res.text();
    waitHeartbeat.stop();
    const parsed = parseJson(rawText);
    emitProgress(ctx, {
      phase: 'streaming',
      streaming: false,
      toolRound,
      firstTokenAt: parsed.firstTokenAt,
      lastEventText: `已收到响应（${parsed.model}${roundLabel}，${parsed.content.length} 字符）`,
      answerPreview: capTextTail(parsed.content, apiKey),
    });
    return parsed;
  }

  let accText = '';
  let resolvedModel = chosenModel;
  let inputTokens = 0;
  let outputTokens = 0;
  let firstTokenAt: string | undefined;
  let lastEmitMs = 0;
  let streamEnded = false;
  let pendingFlushTimer: ReturnType<typeof setTimeout> | undefined;

  const emitSnapshot = (label?: string) => {
    lastEmitMs = Date.now();
    emitProgress(ctx, {
      phase: 'streaming',
      streaming: true,
      toolRound,
      firstTokenAt,
      lastEventText: label || `正在生成回答（${resolvedModel}${roundLabel}，${accText.length} 字符）`,
      answerPreview: capTextTail(accText, apiKey),
    });
  };

  const scheduleEmit = (force = false) => {
    if (streamEnded) return;
    if (!firstTokenAt) {
      firstTokenAt = new Date().toISOString();
      waitHeartbeat.stop();
      const firstSec = ((Date.now() - requestStartMs) / 1000).toFixed(1);
      emitSnapshot(`已收到首个内容片段（${resolvedModel}${roundLabel}，耗时 ${firstSec}s）`);
      return;
    }
    const elapsed = Date.now() - lastEmitMs;
    if (force || elapsed >= STREAM_PROGRESS_THROTTLE_MS) {
      if (pendingFlushTimer) {
        clearTimeout(pendingFlushTimer);
        pendingFlushTimer = undefined;
      }
      emitSnapshot();
    } else if (!pendingFlushTimer) {
      pendingFlushTimer = setTimeout(() => {
        pendingFlushTimer = undefined;
        if (!streamEnded) emitSnapshot();
      }, Math.max(10, STREAM_PROGRESS_THROTTLE_MS - elapsed));
    }
  };

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const handleDataLine = (dataPayload: string) => {
    const trimmed = dataPayload.trim();
    if (!trimmed || trimmed === '[DONE]') return;
    let ev: Record<string, unknown>;
    try {
      ev = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }
    const evType = String(ev.type || '');
    if (evType === 'message_start') {
      const msg = ev.message as { model?: string; usage?: { input_tokens?: number } } | undefined;
      if (msg?.model) resolvedModel = msg.model;
      if (typeof msg?.usage?.input_tokens === 'number') inputTokens = msg.usage.input_tokens;
    } else if (evType === 'content_block_delta') {
      const delta = ev.delta as { type?: string; text?: string } | undefined;
      // STRICTLY ignore thinking_delta / signature_delta
      if (delta?.type === 'text_delta' && typeof delta.text === 'string' && delta.text.length > 0) {
        accText += delta.text;
        scheduleEmit();
      }
    } else if (evType === 'message_delta') {
      const usage = ev.usage as { output_tokens?: number } | undefined;
      if (typeof usage?.output_tokens === 'number') outputTokens = usage.output_tokens;
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.startsWith('data:')) {
          handleDataLine(line.slice(5));
        }
      }
    }
    const tail = buffer.trim();
    if (tail.startsWith('data:')) {
      handleDataLine(tail.slice(5));
    }
  } finally {
    streamEnded = true;
    waitHeartbeat.stop();
    if (pendingFlushTimer) {
      clearTimeout(pendingFlushTimer);
      pendingFlushTimer = undefined;
    }
  }

  return {
    model: resolvedModel,
    content: accText,
    usage:
      inputTokens || outputTokens
        ? { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens }
        : undefined,
    streaming: true,
    firstTokenAt,
  };
}

/**
 * Reads either an SSE (`text/event-stream`) or JSON response from Gemini `streamGenerateContent?alt=sse`
 * in the same single HTTP request.
 * Privacy rule: strictly ignores parts with `thought: true`.
 */
async function readGeminiResponseStreamOrJson(options: {
  res: Response;
  ctx: AdapterContext;
  apiKey: string;
  chosenModel: string;
  requestStartMs: number;
  toolRound?: number;
  waitHeartbeat: { stop: () => void };
}): Promise<{
  content: string;
  usage?: { inputTokens: number; outputTokens: number; totalTokens: number };
  streaming: boolean;
  firstTokenAt?: string;
}> {
  const { res, ctx, apiKey, chosenModel, requestStartMs, toolRound, waitHeartbeat } = options;
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const isSse = contentType.includes('text/event-stream');
  const roundLabel = toolRound && toolRound > 0 ? ` · 工具第 ${toolRound} 轮` : '';

  const extractParts = (obj: Record<string, unknown>): { text: string; usage?: { inputTokens: number; outputTokens: number; totalTokens: number } } => {
    const candidates = Array.isArray(obj.candidates) ? (obj.candidates as Array<Record<string, unknown>>) : [];
    const content = candidates[0]?.content as { parts?: Array<{ text?: string; thought?: boolean }> } | undefined;
    const text = (content?.parts || [])
      .filter((p) => p.thought !== true && typeof p.text === 'string')
      .map((p) => p.text || '')
      .join('');
    const um = obj.usageMetadata as { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number } | undefined;
    const usage = um
      ? {
          inputTokens: Number(um.promptTokenCount || 0),
          outputTokens: Number(um.candidatesTokenCount || 0),
          totalTokens: Number(um.totalTokenCount || (um.promptTokenCount || 0) + (um.candidatesTokenCount || 0)),
        }
      : undefined;
    return { text, usage };
  };

  if (!isSse || !res.body) {
    const rawText = await res.text();
    waitHeartbeat.stop();
    const parsedJson = JSON.parse(rawText);
    let out = '';
    let usage: { inputTokens: number; outputTokens: number; totalTokens: number } | undefined;
    if (Array.isArray(parsedJson)) {
      for (const item of parsedJson) {
        if (item && typeof item === 'object') {
          const r = extractParts(item as Record<string, unknown>);
          out += r.text;
          if (r.usage) usage = r.usage;
        }
      }
    } else if (parsedJson && typeof parsedJson === 'object') {
      const r = extractParts(parsedJson as Record<string, unknown>);
      out = r.text;
      usage = r.usage;
    }
    emitProgress(ctx, {
      phase: 'streaming',
      streaming: false,
      toolRound,
      firstTokenAt: out ? new Date().toISOString() : undefined,
      lastEventText: `已收到响应（${chosenModel}${roundLabel}，${out.length} 字符）`,
      answerPreview: capTextTail(out, apiKey),
    });
    return {
      content: out,
      usage,
      streaming: false,
      firstTokenAt: out ? new Date().toISOString() : undefined,
    };
  }

  let accText = '';
  let usage: { inputTokens: number; outputTokens: number; totalTokens: number } | undefined;
  let firstTokenAt: string | undefined;
  let lastEmitMs = 0;
  let streamEnded = false;
  let pendingFlushTimer: ReturnType<typeof setTimeout> | undefined;

  const emitSnapshot = (label?: string) => {
    lastEmitMs = Date.now();
    emitProgress(ctx, {
      phase: 'streaming',
      streaming: true,
      toolRound,
      firstTokenAt,
      lastEventText: label || `正在生成回答（${chosenModel}${roundLabel}，${accText.length} 字符）`,
      answerPreview: capTextTail(accText, apiKey),
    });
  };

  const scheduleEmit = () => {
    if (streamEnded) return;
    if (!firstTokenAt) {
      firstTokenAt = new Date().toISOString();
      waitHeartbeat.stop();
      const firstSec = ((Date.now() - requestStartMs) / 1000).toFixed(1);
      emitSnapshot(`已收到首个内容片段（${chosenModel}${roundLabel}，耗时 ${firstSec}s）`);
      return;
    }
    const elapsed = Date.now() - lastEmitMs;
    if (elapsed >= STREAM_PROGRESS_THROTTLE_MS) {
      if (pendingFlushTimer) {
        clearTimeout(pendingFlushTimer);
        pendingFlushTimer = undefined;
      }
      emitSnapshot();
    } else if (!pendingFlushTimer) {
      pendingFlushTimer = setTimeout(() => {
        pendingFlushTimer = undefined;
        if (!streamEnded) emitSnapshot();
      }, Math.max(10, STREAM_PROGRESS_THROTTLE_MS - elapsed));
    }
  };

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const handleDataLine = (dataPayload: string) => {
    const trimmed = dataPayload.trim();
    if (!trimmed || trimmed === '[DONE]') return;
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      const r = extractParts(obj);
      if (r.usage) usage = r.usage;
      if (r.text) {
        accText += r.text;
        scheduleEmit();
      }
    } catch {
      // Ignore malformed SSE chunk
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.startsWith('data:')) {
          handleDataLine(line.slice(5));
        }
      }
    }
    const tail = buffer.trim();
    if (tail.startsWith('data:')) {
      handleDataLine(tail.slice(5));
    }
  } finally {
    streamEnded = true;
    waitHeartbeat.stop();
    if (pendingFlushTimer) {
      clearTimeout(pendingFlushTimer);
      pendingFlushTimer = undefined;
    }
  }

  return {
    content: accText,
    usage,
    streaming: true,
    firstTokenAt,
  };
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

  let didTimeout = false;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    didTimeout = true;
    controller.abort(new Error('API request timed out'));
  }, timeoutMs);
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
          stream: true,
          messages: [{ role: 'user', content: prompt }],
        };
        if (agent.systemPrompt?.trim()) {
          body.system = agent.systemPrompt.trim();
        }
        const reqStartMs = Date.now();
        ctx.onLog?.('info', `[API] 请求已发出（Anthropic / ${chosenModel}），正在等待响应...`);
        emitProgress(ctx, {
          phase: 'waiting_first_token',
          streaming: true,
          lastEventText: `请求已发出（${chosenModel}），等待响应...`,
        });
        const hb = createWaitHeartbeat(ctx, reqStartMs, true, `等待 ${chosenModel} 响应`);
        let res: Response;
        let parsedAnthropic: Awaited<ReturnType<typeof readAnthropicResponseStreamOrJson>>;
        try {
          res = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'text/event-stream, application/json',
              'x-api-key': apiKey,
              'anthropic-version': '2023-06-01',
            },
            body: JSON.stringify(body),
            signal: controller.signal,
          });
          if (!res.ok) {
            const errText = await res.text();
            throw new Error(
              `Anthropic Claude API HTTP ${res.status}: ${redactSecrets(errText, [apiKey]).slice(0, 500)}`
            );
          }
          parsedAnthropic = await readAnthropicResponseStreamOrJson({
            res,
            ctx,
            apiKey,
            chosenModel,
            requestStartMs: reqStartMs,
            waitHeartbeat: hb,
          });
        } finally {
          hb.stop();
        }
        const out = parsedAnthropic.content.trim();
        if (!out) {
          throw new Error('Anthropic Claude API returned empty content');
        }
        ctx.onLog?.('info', `[API] 已收到响应（Anthropic / ${parsedAnthropic.model}，${out.length} 字符）`);
        emitProgress(ctx, {
          phase: 'completed',
          streaming: parsedAnthropic.streaming,
          firstTokenAt: parsedAnthropic.firstTokenAt || new Date().toISOString(),
          lastEventText: `已完成响应（${out.length} 字符）`,
          answerPreview: capTextTail(out, apiKey),
        });
        return {
          content: out,
          metadata: {
            adapter: 'api',
            format: 'anthropic',
            model: parsedAnthropic.model,
            authSource: 'Anthropic API Key (BYOK)',
            usage: parsedAnthropic.usage,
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
        const reqStartMs = Date.now();
        ctx.onLog?.('info', `[API] 请求已发出（Anthropic / ${chosenModel} · 工具第 ${round} 轮），正在等待响应...`);
        emitProgress(ctx, {
          phase: 'waiting_first_token',
          streaming: false,
          toolRound: round,
          lastEventText: `请求已发出（${chosenModel} · 第 ${round} 轮），等待响应...`,
        });
        const hb = createWaitHeartbeat(ctx, reqStartMs, false, `等待 ${chosenModel} 响应`, round);
        let res: Response;
        let text = '';
        try {
          res = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'text/event-stream, application/json',
              'x-api-key': apiKey,
              'anthropic-version': '2023-06-01',
            },
            body: JSON.stringify({ ...body, stream: true }),
            signal: controller.signal,
          });
          if (!res.ok) {
            const errText = await res.text();
            throw new Error(
              `Anthropic Claude API HTTP ${res.status}: ${redactSecrets(errText, [apiKey]).slice(0, 500)}`
            );
          }
          const parsedAnth = await readAnthropicResponseStreamOrJson({
            res,
            ctx,
            apiKey,
            chosenModel,
            requestStartMs: reqStartMs,
            toolRound: round,
            waitHeartbeat: hb,
          });
          text = JSON.stringify({
            model: parsedAnth.model,
            content: [{ type: 'text', text: parsedAnth.content }],
            usage: parsedAnth.usage
              ? { input_tokens: parsedAnth.usage.inputTokens, output_tokens: parsedAnth.usage.outputTokens }
              : undefined,
          });
        } finally {
          hb.stop();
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
      ctx.onLog?.('info', `[API] 响应完成（Anthropic / ${lastModel}，${finalOut.length} 字符）`);
      emitProgress(ctx, {
        phase: 'completed',
        streaming: false,
        lastEventText: `已完成响应（${finalOut.length} 字符）`,
        answerPreview: capTextTail(finalOut, apiKey),
      });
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
      const streamUrl = `${base}/models/${encodeURIComponent(chosenModel)}:streamGenerateContent?alt=sse`;

      if (!workspaceWriteEnabled) {
        const body: Record<string, unknown> = {
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
        };
        if (agent.systemPrompt?.trim()) {
          body.systemInstruction = { parts: [{ text: agent.systemPrompt.trim() }] };
        }

        const reqStartMs = Date.now();
        ctx.onLog?.('info', `[API] 请求已发出（Gemini / ${chosenModel}），正在等待响应...`);
        emitProgress(ctx, {
          phase: 'waiting_first_token',
          streaming: true,
          lastEventText: `请求已发出（${chosenModel}），等待响应...`,
        });
        const hb = createWaitHeartbeat(ctx, reqStartMs, true, `等待 ${chosenModel} 响应`);
        let res: Response;
        let parsedGemini: Awaited<ReturnType<typeof readGeminiResponseStreamOrJson>>;
        try {
          res = await fetch(streamUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'text/event-stream, application/json',
              'x-goog-api-key': apiKey,
            },
            body: JSON.stringify(body),
            signal: controller.signal,
          });
          if (!res.ok) {
            const errText = await res.text();
            throw new Error(`Gemini API HTTP ${res.status}: ${redactSecrets(errText, [apiKey]).slice(0, 500)}`);
          }
          parsedGemini = await readGeminiResponseStreamOrJson({
            res,
            ctx,
            apiKey,
            chosenModel,
            requestStartMs: reqStartMs,
            waitHeartbeat: hb,
          });
        } finally {
          hb.stop();
        }
        const out = parsedGemini.content;
        if (!out.trim()) {
          throw new Error('Gemini API returned empty content');
        }
        ctx.onLog?.('info', `[API] 已收到响应（Gemini / ${chosenModel}，${out.length} 字符）`);
        emitProgress(ctx, {
          phase: 'completed',
          streaming: parsedGemini.streaming,
          firstTokenAt: parsedGemini.firstTokenAt || new Date().toISOString(),
          lastEventText: `已完成响应（${out.length} 字符）`,
          answerPreview: capTextTail(out, apiKey),
        });
        return {
          content: out,
          metadata: {
            adapter: 'api',
            format: 'gemini',
            model: chosenModel,
            reasoningEffort: reasoningEffort || undefined,
            authSource: 'Gemini API Key',
            usage: parsedGemini.usage,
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
        const reqStartMs = Date.now();
        ctx.onLog?.('info', `[API] 请求已发出（Gemini / ${chosenModel} · 工具第 ${round} 轮），正在等待响应...`);
        emitProgress(ctx, {
          phase: 'waiting_first_token',
          streaming: false,
          toolRound: round,
          lastEventText: `请求已发出（${chosenModel} · 第 ${round} 轮），等待响应...`,
        });
        const hb = createWaitHeartbeat(ctx, reqStartMs, false, `等待 ${chosenModel} 响应`, round);
        let res: Response;
        let text = '';
        try {
          res = await fetch(streamUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'text/event-stream, application/json',
              'x-goog-api-key': apiKey,
            },
            body: JSON.stringify(body),
            signal: controller.signal,
          });
          if (!res.ok) {
            const errText = await res.text();
            throw new Error(`Gemini API HTTP ${res.status}: ${redactSecrets(errText, [apiKey]).slice(0, 500)}`);
          }
          const parsedGem = await readGeminiResponseStreamOrJson({
            res,
            ctx,
            apiKey,
            chosenModel,
            requestStartMs: reqStartMs,
            toolRound: round,
            waitHeartbeat: hb,
          });
          text = JSON.stringify({ candidates: [{ content: { parts: [{ text: parsedGem.content }] } }] });
        } finally {
          hb.stop();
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
      ctx.onLog?.('info', `[API] 响应完成（Gemini / ${chosenModel}，${finalOut.length} 字符）`);
      emitProgress(ctx, {
        phase: 'completed',
        streaming: false,
        lastEventText: `已完成响应（${finalOut.length} 字符）`,
        answerPreview: capTextTail(finalOut, apiKey),
      });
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

        const reqStartMs = Date.now();
        ctx.onLog?.('info', `[API] 请求已发出（Ollama / ${chosenModel}），正在等待响应...`);
        emitProgress(ctx, {
          phase: 'waiting_first_token',
          streaming: false,
          lastEventText: `请求已发出（Ollama / ${chosenModel}），等待响应...`,
        });
        const hb = createWaitHeartbeat(ctx, reqStartMs, false, `等待 ${chosenModel} 响应`);
        let res: Response;
        let text = '';
        try {
          res = await fetch(`${rawBase}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: chosenModel, messages, stream: false }),
            signal: controller.signal,
          });
          text = await res.text();
        } finally {
          hb.stop();
        }
        if (!res.ok) {
          throw new Error(`Ollama HTTP ${res.status}: ${text.slice(0, 500)}`);
        }
        const json = JSON.parse(text) as { message?: { content?: string } };
        const out = json.message?.content ?? '';
        if (!out.trim()) {
          throw new Error('Ollama returned empty message.content');
        }
        ctx.onLog?.('info', `[API] 已收到响应（Ollama / ${chosenModel}，${out.length} 字符）`);
        emitProgress(ctx, {
          phase: 'completed',
          streaming: false,
          firstTokenAt: new Date().toISOString(),
          lastEventText: `已完成响应（${out.length} 字符）`,
          answerPreview: capTextTail(out, apiKey),
        });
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
        const reqStartMs = Date.now();
        ctx.onLog?.('info', `[API] 请求已发出（Ollama / ${chosenModel} · 工具第 ${round} 轮），正在等待响应...`);
        emitProgress(ctx, {
          phase: 'waiting_first_token',
          streaming: false,
          toolRound: round,
          lastEventText: `请求已发出（Ollama / ${chosenModel} · 第 ${round} 轮），等待响应...`,
        });
        const hb = createWaitHeartbeat(ctx, reqStartMs, false, `等待 ${chosenModel} 响应`, round);
        let res: Response;
        let text = '';
        try {
          res = await fetch(`${rawBase}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: chosenModel, messages, stream: false }),
            signal: controller.signal,
          });
          text = await res.text();
        } finally {
          hb.stop();
        }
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
      ctx.onLog?.('info', `[API] 响应完成（Ollama / ${chosenModel}，${finalOut.length} 字符）`);
      emitProgress(ctx, {
        phase: 'completed',
        streaming: false,
        lastEventText: `已完成响应（${finalOut.length} 字符）`,
        answerPreview: capTextTail(finalOut, apiKey),
      });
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
        stream: true,
      };
      if (reasoningEffort) {
        payload.reasoning_effort = reasoningEffort;
      }

      const reqStartMs = Date.now();
      ctx.onLog?.(
        'info',
        `[API] 请求已发出（${hostLabel} / ${chosenModel}），正在等待首个响应...`
      );
      emitProgress(ctx, {
        phase: 'waiting_first_token',
        streaming: true,
        lastEventText: `请求已发出（${chosenModel}），正在等待首个响应...`,
      });
      const hb = createWaitHeartbeat(ctx, reqStartMs, true, `等待 ${chosenModel} 首个响应`);
      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
      } catch (fetchErr) {
        hb.stop();
        throw fetchErr;
      }

      if (!res.ok) {
        hb.stop();
        const errText = await res.text();
        throw new Error(
          `OpenAI 兼容 API (${hostLabel}) HTTP ${res.status}: ${redactSecrets(errText, [apiKey]).slice(0, 500)}`
        );
      }
      const parsed = await readOpenAiResponseStreamOrJson({
        res,
        ctx,
        apiKey,
        hostLabel,
        chosenModel,
        requestStartMs: reqStartMs,
        waitHeartbeat: hb,
      });
      const out = parsed.content;
      if (!out.trim()) {
        throw new Error('API returned empty choices[0].message.content');
      }
      const usage = parsed.usage
        ? {
            inputTokens: parsed.usage.prompt_tokens,
            outputTokens: parsed.usage.completion_tokens,
            totalTokens: parsed.usage.total_tokens,
          }
        : undefined;

      emitProgress(ctx, {
        phase: 'completed',
        streaming: parsed.streaming,
        firstTokenAt: parsed.firstTokenAt,
        lastEventText: `已完成响应（${out.length} 字符）`,
        answerPreview: capTextTail(out, apiKey),
        reasoningSummary: parsed.reasoningSummary
          ? capTextHead(parsed.reasoningSummary, apiKey)
          : undefined,
        reasoningSource: parsed.reasoningSummary ? 'provider_summary' : undefined,
      });

      return {
        content: out,
        metadata: {
          adapter: 'api',
          format: 'openai',
          model: parsed.model || chosenModel,
          reasoningEffort: reasoningEffort || undefined,
          authSource: apiKey ? `API Key (${hostLabel})` : hostLabel,
          streaming: parsed.streaming,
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
        stream: true,
      };
      if (reasoningEffort) {
        payload.reasoning_effort = reasoningEffort;
      }
      if (useNativeTools) {
        payload.tools = OPENAI_WORKSPACE_TOOLS;
        payload.tool_choice = 'auto';
      }

      const reqStartMs = Date.now();
      ctx.onLog?.(
        'info',
        `[API] 请求已发出（${hostLabel} / ${chosenModel} · 工具第 ${round} 轮），正在等待首个响应...`
      );
      emitProgress(ctx, {
        phase: 'waiting_first_token',
        streaming: true,
        toolRound: round,
        toolActivity: undefined,
        answerPreview: '',
        reasoningSummary: '',
        lastEventText: `请求已发出（${chosenModel} · 工具第 ${round} 轮），正在等待首个响应...`,
      });
      const hb = createWaitHeartbeat(
        ctx,
        reqStartMs,
        true,
        `等待 ${chosenModel} 首个响应`,
        round
      );
      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
      } catch (fetchErr) {
        hb.stop();
        throw fetchErr;
      }

      if (!res.ok) {
        hb.stop();
        const errText = await res.text();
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
          `OpenAI 兼容 API (${hostLabel}) HTTP ${res.status}: ${redactSecrets(errText, [apiKey]).slice(0, 500)}`
        );
      }

      const parsed = await readOpenAiResponseStreamOrJson({
        res,
        ctx,
        apiKey,
        hostLabel,
        chosenModel,
        requestStartMs: reqStartMs,
        toolRound: round,
        waitHeartbeat: hb,
      });
      if (parsed.model) lastModel = parsed.model;
      totalIn += parsed.usage?.prompt_tokens || 0;
      totalOut += parsed.usage?.completion_tokens || 0;
      totalTok += parsed.usage?.total_tokens || 0;

      const contentStr = parsed.content;
      const toolCalls = parsed.toolCalls;

      if (toolCalls.length > 0) {
        messages.push({
          role: 'assistant',
          content: contentStr,
          tool_calls: toolCalls,
        });
        for (let i = 0; i < toolCalls.length; i++) {
          const tc = toolCalls[i];
          const tcId = tc.id || `call_${round}_${i}`;
          const fnName = tc.function?.name || 'unknown_tool';
          const safeToolName = redactSecrets(fnName, apiKey ? [apiKey] : []);
          let parsedArgs: Record<string, unknown> = {};
          const rawArgStr = tc.function?.arguments;
          ctx.onLog?.(
            'info',
            `[API 文件工具 · 第 ${round} 轮] 开始执行 ${safeToolName}`
          );
          emitProgress(ctx, {
            phase: 'tool_running',
            streaming: parsed.streaming,
            toolRound: round,
            toolActivity: `正在执行 ${safeToolName}...`,
            lastEventText: `正在执行工作区工具：${safeToolName}`,
          });
          if (typeof rawArgStr === 'string' && rawArgStr.trim()) {
            try {
              const obj = JSON.parse(rawArgStr);
              if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
                parsedArgs = obj as Record<string, unknown>;
              }
            } catch {
              const badRes: WorkspaceToolResult = {
                ok: false,
                tool: safeToolName,
                summary: `工具参数 JSON 解析失败: ${safeToolName}`,
                output: `Invalid JSON arguments for ${safeToolName}`,
              };
              recordToolOp(ctx, apiKey, toolOps, round, badRes);
              emitProgress(ctx, {
                phase: 'tool_running',
                streaming: parsed.streaming,
                toolRound: round,
                toolActivity: `✗ ${safeToolName} 参数解析失败`,
                lastEventText: `工作区工具执行失败：${safeToolName}（参数 JSON 无效）`,
              });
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
          emitProgress(ctx, {
            phase: 'tool_running',
            streaming: parsed.streaming,
            toolRound: round,
            toolActivity: `${result.ok ? '✓' : '✗'} ${safeToolName}${result.path ? ` (${result.path})` : ''}`,
            lastEventText: `工作区工具完成：${result.ok ? '✓' : '✗'} ${redactSecrets(result.summary, apiKey ? [apiKey] : [])}`,
          });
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
          const safeToolName = redactSecrets(b.tool, apiKey ? [apiKey] : []);
          ctx.onLog?.('info', `[API 文件工具 · 第 ${round} 轮] 开始执行 ${safeToolName}`);
          emitProgress(ctx, {
            phase: 'tool_running',
            streaming: parsed.streaming,
            toolRound: round,
            toolActivity: `正在执行 ${safeToolName}...`,
            lastEventText: `正在执行工作区工具：${safeToolName}`,
          });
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

    emitProgress(ctx, {
      phase: 'completed',
      toolActivity: undefined,
      lastEventText: `已完成响应（${finalOut.length} 字符，共 ${rounds} 轮请求）`,
      answerPreview: capTextTail(finalOut, apiKey),
    });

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
    const timedOut = didTimeout || (!ctx.signal.aborted && isTimeoutError(err));
    const aborted = !timedOut && isAbortLikeError(err, ctx.signal);
    const timeoutSec = Math.round(timeoutMs / 1000);
    const safeMsg = timedOut
      ? `API request timed out (${timeoutSec}s)`
      : redactSecrets(err instanceof Error ? err.message : String(err), [apiKey]);
    if (timedOut) {
      ctx.onLog?.('info', `[API] 请求超时（${timeoutSec} 秒）`);
      emitProgress(ctx, {
        phase: 'failed',
        toolActivity: undefined,
        lastEventText: `请求超时（${timeoutSec} 秒）`,
      });
    } else if (aborted) {
      ctx.onLog?.('info', '[API] 请求已取消');
      emitProgress(ctx, {
        phase: 'aborted',
        toolActivity: undefined,
        lastEventText: '请求已取消',
      });
    } else {
      ctx.onLog?.('info', `[API] 请求失败：${safeMsg.slice(0, 160)}`);
      emitProgress(ctx, {
        phase: 'failed',
        toolActivity: undefined,
        lastEventText: `请求失败：${safeMsg.slice(0, 120)}`,
      });
    }
    throw new Error(safeMsg);
  } finally {
    clearTimeout(timer);
    ctx.signal.removeEventListener('abort', onParentAbort);
  }
}
