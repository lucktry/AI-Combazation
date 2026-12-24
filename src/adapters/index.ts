import type { Hub } from '../hub';
import { applyPersonaToSystemPrompt } from '../personas';
import type { AgentConfig } from '../types';
import { runApiAdapter, type AdapterContext } from './api';
import { runCliAdapter } from './cli';
import { runClipboardRelayAdapter } from './clipboard-relay';
import { runFileRelayAdapter } from './file-relay';
import { runFolderBridgeAdapter } from './folder-bridge';
import { runMcpAdapter } from './mcp-adapter';
import { runWebBridgeAdapter } from './web-bridge';

export type { AdapterContext } from './api';

export async function dispatchToAgent(
  hub: Hub,
  agent: AgentConfig,
  prompt: string,
  ctx: AdapterContext
): Promise<{ content: string; metadata?: Record<string, unknown> }> {
  const effectiveAgent: AgentConfig =
    ctx.fromAgentId === 'group-chat'
      ? agent
      : {
          ...agent,
          systemPrompt: applyPersonaToSystemPrompt(agent.systemPrompt || '', agent, 'workflow'),
        };

  const startedAt = new Date().toISOString();
  const effectiveCtx: AdapterContext =
    ctx.fromAgentId === 'group-chat' || ctx.onProgress
      ? ctx
      : {
          ...ctx,
          onProgress: (update) => {
            const existingRun = hub.store.getRun(ctx.runId);
            const prev = hub.getRunLiveProgress(ctx.runId);
            const now = new Date().toISOString();
            const isSameCall =
              prev &&
              prev.stepId === ctx.stepId &&
              prev.agentId === effectiveAgent.id &&
              prev.startedAt === startedAt;
            hub.setRunLiveProgress({
              runId: ctx.runId,
              stepId: ctx.stepId,
              round: existingRun?.round || 1,
              agentId: effectiveAgent.id,
              agentName: effectiveAgent.name,
              phase: update.phase,
              toolRound: update.toolRound ?? (isSameCall ? prev.toolRound : undefined),
              streaming:
                update.streaming !== undefined
                  ? update.streaming
                  : isSameCall
                    ? prev.streaming
                    : false,
              startedAt,
              firstTokenAt: update.firstTokenAt ?? (isSameCall ? prev.firstTokenAt : undefined),
              updatedAt: now,
              lastEventText: update.lastEventText,
              answerPreview:
                update.answerPreview !== undefined
                  ? update.answerPreview
                  : isSameCall
                    ? prev.answerPreview
                    : undefined,
              reasoningSummary:
                update.reasoningSummary !== undefined
                  ? update.reasoningSummary
                  : isSameCall
                    ? prev.reasoningSummary
                    : undefined,
              reasoningSource:
                update.reasoningSource ?? (isSameCall ? prev.reasoningSource : undefined),
              toolActivity:
                update.toolActivity !== undefined
                  ? update.toolActivity
                  : isSameCall
                    ? prev.toolActivity
                    : undefined,
            });
          },
        };

  switch (effectiveAgent.adapter) {
    case 'api':
      return runApiAdapter(effectiveAgent, prompt, effectiveCtx);
    case 'cli':
      return runCliAdapter(effectiveAgent, prompt, effectiveCtx);
    case 'mcp':
      return runMcpAdapter(hub, effectiveAgent, prompt, effectiveCtx);
    case 'web_bridge':
      return runWebBridgeAdapter(hub, effectiveAgent, prompt, effectiveCtx);
    case 'clipboard_relay':
      return runClipboardRelayAdapter(hub, effectiveAgent, prompt, effectiveCtx);
    case 'folder_bridge':
      return runFolderBridgeAdapter(hub, effectiveAgent, prompt, effectiveCtx);
    case 'file_relay':
      return runFileRelayAdapter(hub, effectiveAgent, prompt, effectiveCtx);
    case 'desktop_ui':
      throw new Error(
        `Agent "${effectiveAgent.name}" 使用的是预留备用通道 desktop_ui（桌面模拟尚未启用），请改用原生 CLI、Browser Bridge 或剪贴板中继。`
      );
    default:
      throw new Error(`Unsupported adapter type: ${String(effectiveAgent.adapter)}`);
  }
}
