import { exec } from 'node:child_process';
import type { Hub } from '../hub';
import {
  MODEL_SOURCE_LABELS,
  type DiscoveredModel,
  type ModelDiscoveryRequest,
  type ModelDiscoveryResult,
} from './types';

function runCustomDiscoveryCmd(command: string, timeoutMs = 10_000): Promise<string> {
  return new Promise((resolve, reject) => {
    exec(
      command,
      { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(stderr?.trim() || err.message));
          return;
        }
        resolve(stdout || '');
      }
    );
  });
}

export async function discoverGenericChannelModels(
  hub: Hub,
  req: ModelDiscoveryRequest
): Promise<ModelDiscoveryResult> {
  const fetchedAt = new Date().toISOString();

  // 1. Neutral MCP: model is controlled by external MCP client (Antigravity, Claude Code Desktop, Cursor, etc.)
  if (req.adapter === 'mcp') {
    const isLegacyAgy = !req.agentId || req.agentId === 'gemini-hydrogen';
    const client = isLegacyAgy ? hub.getDetectedClients().find((c) => c.id === 'antigravity') : undefined;
    const models: DiscoveredModel[] = [];
    if (isLegacyAgy && client?.defaultModel) {
      models.push({
        id: client.defaultModel,
        displayName: client.defaultModel,
        description: '由外部 MCP 客户端当前会话控制，Hub 仅读取展示，不强制切换。',
        provider: 'mcp-external',
        providerLabel: '外部 MCP 客户端',
        adapter: 'mcp',
        source: 'local_config',
        sourceLabel: MODEL_SOURCE_LABELS.local_config,
        controlMode: 'external_controlled',
        modelType: 'chat',
        defaultReasoningEffort: null,
        supportedReasoningEfforts: [],
        contextWindow: null,
        inputModalities: [],
        verified: false,
        lastUpdated: fetchedAt,
      });
    }
    return {
      ok: true,
      cacheKey: isLegacyAgy ? 'mcp:antigravity' : `mcp:${req.agentId}`,
      provider: 'mcp-external',
      providerLabel: isLegacyAgy ? 'Antigravity MCP' : '外部 MCP 客户端',
      adapter: 'mcp',
      source: 'local_config',
      sourceLabel: MODEL_SOURCE_LABELS.local_config,
      controlMode: 'external_controlled',
      models,
      fromCache: false,
      fetchedAt,
      warning: 'MCP 通道的模型由外部客户端控制（如 Antigravity / Claude Code / Cursor），Hub 不提供强制模型切换。',
    };
  }

  // 2. Custom CLI with optional user-configured model discovery command
  if (req.adapter === 'cli') {
    const cmd = req.customDiscoveryCommand?.trim();
    const provider = req.provider?.trim() || 'custom-cli';
    const cacheKey = `cli:generic:${provider}`;
    if (!cmd) {
      return {
        ok: true,
        cacheKey,
        provider,
        providerLabel: '自定义 CLI',
        adapter: 'cli',
        cliPreset: 'generic',
        source: 'manual',
        sourceLabel: MODEL_SOURCE_LABELS.manual,
        controlMode: 'manual_only',
        models: [],
        fromCache: false,
        fetchedAt,
        warning: '自定义 CLI 未配置模型查询命令，可直接手动输入模型 ID，或在高级设置中填写查询命令。',
      };
    }

    try {
      const stdout = await runCustomDiscoveryCmd(cmd);
      const trimmed = stdout.trim();
      const ids: Array<{ id: string; name?: string }> = [];
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        const arr = Array.isArray(parsed)
          ? parsed
          : parsed && typeof parsed === 'object'
            ? ((parsed as Record<string, unknown>).data ??
              (parsed as Record<string, unknown>).models ??
              [])
            : [];
        if (Array.isArray(arr)) {
          for (const item of arr) {
            if (typeof item === 'string' && item.trim()) {
              ids.push({ id: item.trim() });
            } else if (item && typeof item === 'object') {
              const obj = item as Record<string, unknown>;
              const id = String(obj.id ?? obj.model ?? obj.name ?? '').trim();
              if (id) {
                ids.push({
                  id,
                  name: typeof obj.displayName === 'string' ? obj.displayName : typeof obj.name === 'string' ? obj.name : id,
                });
              }
            }
          }
        }
      } catch {
        for (const line of trimmed.split(/\r?\n/)) {
          const clean = line.trim();
          if (clean && !clean.startsWith('#')) ids.push({ id: clean });
        }
      }

      const models: DiscoveredModel[] = ids.map((item) => ({
        id: item.id,
        displayName: item.name || item.id,
        provider,
        providerLabel: '自定义 CLI',
        adapter: 'cli',
        cliPreset: 'generic',
        source: 'provider_live',
        sourceLabel: MODEL_SOURCE_LABELS.provider_live,
        controlMode: 'selectable',
        modelType: 'chat',
        defaultReasoningEffort: null,
        supportedReasoningEfforts: [],
        contextWindow: null,
        inputModalities: [],
        verified: false,
        lastUpdated: fetchedAt,
      }));

      return {
        ok: true,
        cacheKey,
        provider,
        providerLabel: '自定义 CLI',
        adapter: 'cli',
        cliPreset: 'generic',
        source: 'provider_live',
        sourceLabel: MODEL_SOURCE_LABELS.provider_live,
        controlMode: 'selectable',
        models,
        fromCache: false,
        fetchedAt,
      };
    } catch (err) {
      return {
        ok: false,
        cacheKey,
        provider,
        providerLabel: '自定义 CLI',
        adapter: 'cli',
        cliPreset: 'generic',
        source: 'cached',
        sourceLabel: MODEL_SOURCE_LABELS.cached,
        controlMode: 'manual_only',
        models: [],
        fromCache: false,
        fetchedAt: null,
        errorCode: 'discovery_failed',
        error: `自定义模型查询命令执行失败：${err instanceof Error ? err.message : String(err)}`,
        suggestion: '请检查命令输出格式（JSON 或每行一个模型 ID），或直接手动输入模型 ID。',
      };
    }
  }

  // 3. Browser Bridge: read reported models from connected bridge meta if present
  if (req.adapter === 'web_bridge') {
    const bridge = req.agentId ? hub.getBridgeClient(req.agentId) : undefined;
    const rawList = Array.isArray(bridge?.meta?.availableModels)
      ? (bridge?.meta?.availableModels as unknown[])
      : [];
    const currentModel = typeof bridge?.meta?.currentModel === 'string' ? bridge.meta.currentModel : '';
    const models: DiscoveredModel[] = rawList
      .map((m) => String(m).trim())
      .filter(Boolean)
      .map((id) => ({
        id,
        displayName: id,
        provider: 'web-bridge',
        providerLabel: '浏览器桥接',
        adapter: 'web_bridge' as const,
        source: 'provider_live' as const,
        sourceLabel: MODEL_SOURCE_LABELS.provider_live,
        controlMode: 'read_only_info' as const,
        isDefault: id === currentModel,
        defaultReasoningEffort: null,
        supportedReasoningEfforts: [],
        contextWindow: null,
        inputModalities: [],
        verified: false,
        lastUpdated: fetchedAt,
      }));
    if (currentModel && !models.some((m) => m.id === currentModel)) {
      models.unshift({
        id: currentModel,
        displayName: currentModel,
        provider: 'web-bridge',
        providerLabel: '浏览器桥接',
        adapter: 'web_bridge',
        source: 'provider_live',
        sourceLabel: MODEL_SOURCE_LABELS.provider_live,
        controlMode: 'read_only_info',
        isDefault: true,
        defaultReasoningEffort: null,
        supportedReasoningEfforts: [],
        contextWindow: null,
        inputModalities: [],
        verified: false,
        lastUpdated: fetchedAt,
      });
    }
    return {
      ok: true,
      cacheKey: 'web_bridge:default',
      provider: 'web-bridge',
      providerLabel: '浏览器桥接',
      adapter: 'web_bridge',
      source: models.length > 0 ? 'provider_live' : 'manual',
      sourceLabel: models.length > 0 ? MODEL_SOURCE_LABELS.provider_live : MODEL_SOURCE_LABELS.manual,
      controlMode: models.length > 0 ? 'read_only_info' : 'external_controlled',
      models,
      fromCache: false,
      fetchedAt,
      warning:
        models.length > 0
          ? '已读取浏览器桥接页面上报的模型信息（切换模型请在对应 AI 网页中操作）。'
          : '浏览器桥接通道由打开的 AI 网页控制模型，当前未读取到页面模型列表，可手动填写备注名称。',
    };
  }

  // 4. Folder bridge / Clipboard relay / Desktop UI
  const labelMap: Record<string, string> = {
    folder_bridge: '文件夹桥接',
    clipboard_relay: '剪贴板中继',
    desktop_ui: '桌面自动化（预留）',
  };
  const label = labelMap[req.adapter] || req.adapter;
  return {
    ok: true,
    cacheKey: `${req.adapter}:default`,
    provider: req.adapter,
    providerLabel: label,
    adapter: req.adapter,
    source: 'manual',
    sourceLabel: MODEL_SOURCE_LABELS.manual,
    controlMode: 'manual_only',
    models: [],
    fromCache: false,
    fetchedAt,
    warning: `${label} 通道不支持自动拉取模型列表，请手动填写模型名称以供展示记录。`,
  };
}
