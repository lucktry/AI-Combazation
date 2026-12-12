import type { Hub } from '../hub';
import type { AgentConfig } from '../types';
import type { AdapterContext } from './api';

export async function runWebBridgeAdapter(
  hub: Hub,
  agent: AgentConfig,
  prompt: string,
  ctx: AdapterContext
): Promise<{ content: string; metadata?: Record<string, unknown> }> {
  const { task, promise } = hub.createPendingTask({
    runId: ctx.runId,
    stepId: ctx.stepId,
    agentId: agent.id,
    adapter: 'web_bridge',
    fromAgentId: ctx.fromAgentId,
    prompt,
    systemPrompt: agent.systemPrompt,
    timeoutMs: ctx.timeoutMs,
    signal: ctx.signal,
  });

  // Immediately push if browser bridge tab is already connected; otherwise it will dispatch on connect
  hub.dispatchBridgeTask(task);
  return promise;
}
