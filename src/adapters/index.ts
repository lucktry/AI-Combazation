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

  switch (effectiveAgent.adapter) {
    case 'api':
      return runApiAdapter(effectiveAgent, prompt, ctx);
    case 'cli':
      return runCliAdapter(effectiveAgent, prompt, ctx);
    case 'mcp':
      return runMcpAdapter(hub, effectiveAgent, prompt, ctx);
    case 'web_bridge':
      return runWebBridgeAdapter(hub, effectiveAgent, prompt, ctx);
    case 'clipboard_relay':
      return runClipboardRelayAdapter(hub, effectiveAgent, prompt, ctx);
    case 'folder_bridge':
      return runFolderBridgeAdapter(hub, effectiveAgent, prompt, ctx);
    case 'file_relay':
      return runFileRelayAdapter(hub, effectiveAgent, prompt, ctx);
    case 'desktop_ui':
      throw new Error(
        `Agent "${effectiveAgent.name}" 使用的是预留备用通道 desktop_ui（桌面模拟尚未启用），请改用原生 CLI、Browser Bridge 或剪贴板中继。`
      );
    default:
      throw new Error(`Unsupported adapter type: ${String(effectiveAgent.adapter)}`);
  }
}
