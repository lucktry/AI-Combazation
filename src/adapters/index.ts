import type { Hub } from '../hub';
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
  switch (agent.adapter) {
    case 'api':
      return runApiAdapter(agent, prompt, ctx);
    case 'cli':
      return runCliAdapter(agent, prompt, ctx);
    case 'mcp':
      return runMcpAdapter(hub, agent, prompt, ctx);
    case 'web_bridge':
      return runWebBridgeAdapter(hub, agent, prompt, ctx);
    case 'clipboard_relay':
      return runClipboardRelayAdapter(hub, agent, prompt, ctx);
    case 'folder_bridge':
      return runFolderBridgeAdapter(hub, agent, prompt, ctx);
    case 'file_relay':
      return runFileRelayAdapter(hub, agent, prompt, ctx);
    case 'desktop_ui':
      throw new Error(
        `Agent "${agent.name}" 使用的是预留备用通道 desktop_ui（桌面模拟尚未启用），请改用原生 CLI、Browser Bridge 或剪贴板中继。`
      );
    default:
      throw new Error(`Unsupported adapter type: ${String(agent.adapter)}`);
  }
}
