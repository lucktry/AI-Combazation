import { buildFormattedRelayPrompt, type Hub } from '../hub';
import type { AgentConfig } from '../types';
import type { AdapterContext } from './api';

export async function runMcpAdapter(
  hub: Hub,
  agent: AgentConfig,
  prompt: string,
  ctx: AdapterContext
): Promise<{ content: string; metadata?: Record<string, unknown> }> {
  const formatted = buildFormattedRelayPrompt(agent, prompt);
  const { promise } = hub.createPendingTask({
    runId: ctx.runId,
    stepId: ctx.stepId,
    agentId: agent.id,
    adapter: 'mcp',
    fromAgentId: ctx.fromAgentId,
    prompt: formatted,
    systemPrompt: agent.systemPrompt,
    timeoutMs: ctx.timeoutMs,
    signal: ctx.signal,
  });
  return promise;
}
