import { hashText, writeClipboard } from '../clipboard';
import { buildFormattedRelayPrompt, type Hub } from '../hub';
import type { AgentConfig } from '../types';
import type { AdapterContext } from './api';

export async function runClipboardRelayAdapter(
  hub: Hub,
  agent: AgentConfig,
  prompt: string,
  ctx: AdapterContext
): Promise<{ content: string; metadata?: Record<string, unknown> }> {
  const formatted = buildFormattedRelayPrompt(agent, prompt);
  const promptHash = hashText(formatted);
  let clipboardCopied = false;
  let clipboardError: string | undefined;

  try {
    hub.clipboardWatcher.markSelfWrite(formatted);
    await writeClipboard(formatted);
    clipboardCopied = true;
  } catch (err) {
    clipboardError = err instanceof Error ? err.message : String(err);
  }

  const { promise } = hub.createPendingTask({
    runId: ctx.runId,
    stepId: ctx.stepId,
    agentId: agent.id,
    adapter: 'clipboard_relay',
    fromAgentId: ctx.fromAgentId,
    prompt: formatted,
    systemPrompt: agent.systemPrompt,
    clipboardPromptHash: promptHash,
    metadata: {
      clipboardCopied,
      clipboardError,
    },
    timeoutMs: ctx.timeoutMs,
    signal: ctx.signal,
  });

  return promise;
}
