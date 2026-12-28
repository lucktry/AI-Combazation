import crypto from 'node:crypto';
import { dispatchToAgent } from '../adapters';
import type { CredentialVault } from '../credential-vault';
import type { Hub } from '../hub';
import type { AgentConfig } from '../types';
import { ModelRegistryStore, safeUrlOrigin } from './cache';
import { discoverCodexModels } from './codex';
import { discoverDeepSeekModels, listDshProviders } from './deepseek';
import { discoverGeminiModels } from './gemini';
import { discoverGenericChannelModels } from './generic';
import { discoverOllamaModels } from './ollama';
import { discoverOpenAiCompatibleModels } from './openai-compatible';
import {
  MODEL_SOURCE_LABELS,
  redactSecrets,
  type DiscoveredModel,
  type ModelCatalogCacheEntry,
  type ModelDiscoveryRequest,
  type ModelDiscoveryResult,
  type SavedApiProvider,
} from './types';

export * from './types';
export { ModelRegistryStore, safeUrlOrigin } from './cache';
export { listDshProviders } from './deepseek';

export class ModelDiscoveryService {
  readonly registry: ModelRegistryStore;

  constructor(dataDir: string, vault?: CredentialVault) {
    this.registry = new ModelRegistryStore(dataDir, vault);
  }

  private resolveApiKeySafely(
    hub: Hub,
    req: ModelDiscoveryRequest
  ): { apiKey: string; keyBlockedReason?: string } {
    if (req.apiKey && req.apiKey.trim()) {
      return { apiKey: req.apiKey.trim() };
    }

    // Reuse saved provider key ONLY if target URL origin matches
    if (req.providerId?.trim()) {
      const savedProv = this.registry.getProviderRaw(req.providerId.trim());
      if (savedProv?.apiKey) {
        if (!req.apiBaseUrl || safeUrlOrigin(savedProv.apiBaseUrl) === safeUrlOrigin(req.apiBaseUrl)) {
          return { apiKey: savedProv.apiKey };
        }
        return {
          apiKey: '',
          keyBlockedReason: '检测到 Base URL 已变更，出于安全保护不会将已保存的 API Key 发送到新地址，请重新输入新服务商的 API Key。',
        };
      }
    }

    // Reuse existing agent's saved key ONLY if target Base URL origin matches!
    if (req.agentId?.trim()) {
      const existing = hub.store.getAgent(req.agentId.trim());
      const savedKey = existing?.config.apiKey?.trim();
      if (savedKey) {
        const savedBase = existing?.config.apiBaseUrl?.trim() || '';
        if (!req.apiBaseUrl || !savedBase || safeUrlOrigin(savedBase) === safeUrlOrigin(req.apiBaseUrl)) {
          return { apiKey: savedKey };
        }
        return {
          apiKey: '',
          keyBlockedReason: '检测到您修改了 Base URL，出于安全保护不会将原有 API Key 自动发送至新的服务地址，请重新输入 API Key。',
        };
      }
    }

    return { apiKey: '' };
  }

  async discover(hub: Hub, req: ModelDiscoveryRequest): Promise<ModelDiscoveryResult> {
    let rawResult: ModelDiscoveryResult;
    let authFingerprint: string | undefined;

    if (req.adapter === 'cli' && req.cliPreset === 'codex') {
      rawResult = await discoverCodexModels({
        configuredCliPath: req.cliCommand,
      });
    } else if (req.adapter === 'cli' && req.cliPreset === 'dsh') {
      rawResult = await discoverDeepSeekModels({
        dshBinPath: req.dshBinPath,
        provider: req.provider,
      });
    } else if (req.adapter === 'cli' && req.cliPreset === 'claude') {
      const fetchedAt = new Date().toISOString();
      const presets = [
        { id: 'claude-sonnet-4-20250514', name: 'Claude Sonnet 4 (推荐)' },
        { id: 'claude-opus-4-20250514', name: 'Claude Opus 4' },
        { id: 'claude-3-5-haiku-20241022', name: 'Claude 3.5 Haiku' },
      ];
      rawResult = {
        ok: true,
        cacheKey: 'cli:claude',
        provider: 'claude-cli',
        providerLabel: 'Claude Code CLI',
        adapter: 'cli',
        cliPreset: 'claude',
        source: 'bundled_preset',
        sourceLabel: MODEL_SOURCE_LABELS.bundled_preset,
        controlMode: 'selectable',
        models: presets.map((m) => ({
          id: m.id,
          displayName: m.name,
          description: 'Claude Code CLI 官方模型预设（实际可用性由本机 CLI 授权决定）',
          provider: 'claude-cli',
          providerLabel: 'Claude Code CLI',
          adapter: 'cli',
          source: 'bundled_preset',
          sourceLabel: MODEL_SOURCE_LABELS.bundled_preset,
          controlMode: 'selectable',
          modelType: 'chat',
          defaultReasoningEffort: null,
          supportedReasoningEfforts: [],
          contextWindow: null,
          inputModalities: ['text'],
          verified: false,
          lastUpdated: fetchedAt,
        })),
        fromCache: false,
        fetchedAt,
      };
    } else if (req.adapter === 'api') {
      const savedProv = req.providerId ? this.registry.getProviderRaw(req.providerId) : undefined;
      const apiFormat = req.apiFormat || savedProv?.apiFormat || 'openai';
      const apiBaseUrl = req.apiBaseUrl?.trim() || savedProv?.apiBaseUrl || '';
      const providerLabel = savedProv?.name || undefined;

      const { apiKey, keyBlockedReason } = this.resolveApiKeySafely(hub, {
        ...req,
        apiBaseUrl,
      });
      authFingerprint = apiKey
        ? crypto.createHash('sha256').update(apiKey).digest('hex').slice(0, 12)
        : 'anon';

      if (keyBlockedReason) {
        return {
          ok: false,
          cacheKey: `api:${req.providerId || apiFormat}:${authFingerprint}`,
          provider: req.providerId || apiFormat,
          providerLabel: providerLabel || 'REST API',
          adapter: 'api',
          source: 'cached',
          sourceLabel: MODEL_SOURCE_LABELS.cached,
          controlMode: 'selectable',
          models: [],
          fromCache: false,
          fetchedAt: null,
          errorCode: 'base_url_changed_key_blocked',
          error: keyBlockedReason,
          suggestion: '请输入目标服务商对应的 API Key 后重试获取模型。',
        };
      }

      if (apiFormat === 'anthropic') {
        const fetchedAt = new Date().toISOString();
        const rawBase = (apiBaseUrl || 'https://api.anthropic.com').replace(/\/+$/, '').replace(/\/v1$/i, '');
        let models: DiscoveredModel[] = [];
        let source: 'provider_live' | 'bundled_preset' = 'bundled_preset';
        if (apiKey) {
          try {
            const resp = await fetch(`${rawBase}/v1/models`, {
              headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
            });
            if (resp.ok) {
              const json = (await resp.json()) as { data?: Array<{ id?: string; display_name?: string }> };
              if (Array.isArray(json.data) && json.data.length > 0) {
                source = 'provider_live';
                models = json.data
                  .filter((x) => typeof x.id === 'string' && x.id.trim())
                  .map((x) => ({
                    id: x.id!.trim(),
                    displayName: x.display_name || x.id!.trim(),
                    description: 'Anthropic API 返回模型',
                    provider: savedProv?.id || 'anthropic',
                    providerLabel: providerLabel || 'Anthropic Claude API',
                    adapter: 'api',
                    source: 'provider_live',
                    sourceLabel: MODEL_SOURCE_LABELS.provider_live,
                    controlMode: 'selectable',
                    modelType: 'chat',
                    defaultReasoningEffort: null,
                    supportedReasoningEfforts: [],
                    contextWindow: null,
                    inputModalities: ['text'],
                    verified: true,
                    lastUpdated: fetchedAt,
                  }));
              }
            }
          } catch {
            // Fall back to curated preset list
          }
        }
        if (models.length === 0) {
          models = [
            { id: 'claude-sonnet-4-20250514', displayName: 'Claude Sonnet 4' },
            { id: 'claude-opus-4-20250514', displayName: 'Claude Opus 4' },
            { id: 'claude-3-5-haiku-20241022', displayName: 'Claude 3.5 Haiku' },
          ].map((m) => ({
            id: m.id,
            displayName: m.displayName,
            description: 'Anthropic 官方预设模型（填写 BYOK API Key 后可实时查询）',
            provider: savedProv?.id || 'anthropic',
            providerLabel: providerLabel || 'Anthropic Claude API',
            adapter: 'api',
            source: 'bundled_preset',
            sourceLabel: MODEL_SOURCE_LABELS.bundled_preset,
            controlMode: 'selectable',
            modelType: 'chat',
            defaultReasoningEffort: null,
            supportedReasoningEfforts: [],
            contextWindow: null,
            inputModalities: ['text'],
            verified: false,
            lastUpdated: fetchedAt,
          }));
        }
        rawResult = {
          ok: true,
          cacheKey: `api:${savedProv?.id || 'anthropic'}`,
          provider: savedProv?.id || 'anthropic',
          providerLabel: providerLabel || 'Anthropic Claude API',
          adapter: 'api',
          source,
          sourceLabel: MODEL_SOURCE_LABELS[source],
          controlMode: 'selectable',
          models,
          fromCache: false,
          fetchedAt,
        };
      } else if (apiFormat === 'gemini') {
        rawResult = await discoverGeminiModels({
          apiBaseUrl,
          apiKey,
          providerId: savedProv?.id,
          providerLabel,
        });
      } else if (apiFormat === 'ollama') {
        rawResult = await discoverOllamaModels({
          apiBaseUrl,
          providerId: savedProv?.id,
          providerLabel,
        });
      } else {
        rawResult = await discoverOpenAiCompatibleModels({
          apiBaseUrl,
          apiKey,
          providerId: savedProv?.id,
          providerLabel,
        });
      }

      // Account-isolate API cache key (never let two API accounts on same Base URL share cache!)
      rawResult.cacheKey = `${rawResult.cacheKey}:${authFingerprint}`;
    } else {
      rawResult = await discoverGenericChannelModels(hub, req);
    }

    if (rawResult.ok && rawResult.models.length > 0) {
      const detectedClients = hub.getDetectedClients();
      const clientVer =
        req.cliPreset === 'codex'
          ? detectedClients.find((c) => c.id === 'codex')?.version
          : req.cliPreset === 'dsh'
            ? detectedClients.find((c) => c.id === 'deepseek-harness')?.version
            : undefined;
      const entry: ModelCatalogCacheEntry = {
        cacheKey: rawResult.cacheKey,
        provider: rawResult.provider,
        providerLabel: rawResult.providerLabel,
        adapter: rawResult.adapter,
        cliPreset: rawResult.cliPreset,
        clientVersion: clientVer,
        authFingerprint,
        fetchedAt: rawResult.fetchedAt || new Date().toISOString(),
        source: rawResult.source,
        sourceLabel: rawResult.sourceLabel,
        controlMode: rawResult.controlMode,
        models: rawResult.models,
        warning: rawResult.warning,
      };
      this.registry.setCacheEntry(entry);
      const merged = this.registry.applyPrefsAndManual(rawResult.provider, rawResult.models);
      return { ...rawResult, models: merged };
    }

    // If discovery failed, preserve & fall back to last successful cache if available!
    const cached = this.registry.getCacheEntry(rawResult.cacheKey);
    if (!rawResult.ok && cached && cached.models.length > 0) {
      const fallbackModels = this.registry.applyPrefsAndManual(
        cached.provider,
        cached.models.map((m) => ({
          ...m,
          source: 'cached' as const,
          sourceLabel: MODEL_SOURCE_LABELS.cached,
        }))
      );
      return {
        ...rawResult,
        ok: true,
        fromCache: true,
        source: 'cached',
        sourceLabel: MODEL_SOURCE_LABELS.cached,
        fetchedAt: cached.fetchedAt,
        models: fallbackModels,
        warning: `实时获取失败（${rawResult.error || '未知原因'}），已自动回退到上次缓存（${new Date(cached.fetchedAt).toLocaleString('zh-CN')}）。`,
      };
    }

    // Merge any manual models even when discovery returned empty
    const manualMerged = this.registry.applyPrefsAndManual(rawResult.provider, rawResult.models);
    return { ...rawResult, models: manualMerged };
  }

  async refreshAll(hub: Hub): Promise<{
    results: ModelDiscoveryResult[];
    overview: ReturnType<ModelDiscoveryService['getOverview']>;
  }> {
    const results: ModelDiscoveryResult[] = [];
    // Refresh Codex CLI
    results.push(
      await this.discover(hub, { adapter: 'cli', cliPreset: 'codex', forceRefresh: true })
    );
    // Refresh DeepSeek Harness providers
    const dshProviders = await listDshProviders();
    for (const dp of dshProviders.slice(0, 4)) {
      results.push(
        await this.discover(hub, {
          adapter: 'cli',
          cliPreset: 'dsh',
          provider: dp.id,
          forceRefresh: true,
        })
      );
    }
    // Refresh Antigravity MCP info
    results.push(await this.discover(hub, { adapter: 'mcp', forceRefresh: true }));

    // Refresh saved API providers
    for (const prov of this.registry.listProviders(false)) {
      results.push(
        await this.discover(hub, {
          adapter: 'api',
          providerId: prov.id,
          apiFormat: prov.apiFormat,
          apiBaseUrl: prov.apiBaseUrl,
          apiKey: prov.apiKey,
          forceRefresh: true,
        })
      );
    }

    return { results, overview: this.getOverview(hub) };
  }

  getOverview(hub: Hub): {
    groups: Array<{
      cacheKey: string;
      provider: string;
      providerLabel: string;
      adapter: string;
      cliPreset?: string;
      source: string;
      sourceLabel: string;
      controlMode: string;
      fetchedAt: string | null;
      warning?: string;
      models: Array<DiscoveredModel & { usedByAgents: Array<{ id: string; name: string; role: string }> }>;
    }>;
    providers: SavedApiProvider[];
    dshProviders: Awaited<ReturnType<typeof listDshProviders>> | Array<{ id: string; label: string; source: string }>;
  } {
    const agents = hub.store.listAgents();
    const entries = this.registry.listCacheEntries();

    // Also include manual-only providers that have no cache entry yet
    const entryByProvider = new Map<string, ModelCatalogCacheEntry>();
    for (const e of entries) {
      entryByProvider.set(e.provider.toLowerCase(), e);
    }
    for (const m of this.registry.listManualModels()) {
      if (!entryByProvider.has(m.provider.toLowerCase())) {
        entryByProvider.set(m.provider.toLowerCase(), {
          cacheKey: `manual:${m.provider}`,
          provider: m.provider,
          providerLabel: m.providerLabel || m.provider,
          adapter: m.adapter,
          cliPreset: m.cliPreset,
          fetchedAt: m.createdAt,
          source: 'manual',
          sourceLabel: MODEL_SOURCE_LABELS.manual,
          controlMode: 'selectable',
          models: [],
        });
      }
    }

    const matchAgentToProvider = (a: AgentConfig, provider: string, adapter: string, cliPreset?: string): boolean => {
      if (a.adapter !== adapter) return false;
      if (adapter === 'cli') {
        if ((a.config.cliPreset || 'generic') !== (cliPreset || 'generic')) return false;
        if (cliPreset === 'dsh') {
          const ap = (a.config.dshProvider || 'deepseek-account').toLowerCase();
          return ap === provider.toLowerCase();
        }
        return true;
      }
      if (adapter === 'api') {
        if (a.config.apiProviderId && a.config.apiProviderId === provider) return true;
        if (a.config.apiBaseUrl) {
          const host = safeUrlOrigin(a.config.apiBaseUrl);
          if (host && provider.toLowerCase().includes(new URL(host).host.toLowerCase())) return true;
        }
        if (a.config.apiFormat === 'gemini' && provider === 'gemini-api') return true;
        return false;
      }
      return true;
    };

    const groups = Array.from(entryByProvider.values()).map((entry) => {
      const merged = this.registry.applyPrefsAndManual(entry.provider, entry.models);
      const enriched = merged.map((m) => {
        const usedByAgents = agents
          .filter((a) => {
            const mId = (a.config.cliModel || a.config.model || '').trim();
            if (!mId || mId !== m.id) return false;
            return matchAgentToProvider(a, entry.provider, entry.adapter, entry.cliPreset);
          })
          .map((a) => ({ id: a.id, name: a.name, role: a.role }));
        return { ...m, usedByAgents };
      });
      return {
        cacheKey: entry.cacheKey,
        provider: entry.provider,
        providerLabel: entry.providerLabel,
        adapter: entry.adapter,
        cliPreset: entry.cliPreset,
        source: entry.source,
        sourceLabel: entry.sourceLabel,
        controlMode: entry.controlMode,
        fetchedAt: entry.fetchedAt,
        warning: entry.warning,
        models: enriched,
      };
    });

    return {
      groups,
      providers: this.registry.listProviders(true),
      dshProviders: [
        { id: 'deepseek-account', label: 'DeepSeek Account（账号登录）', source: 'built_in' },
        { id: 'deepseek-official', label: 'DeepSeek Official（官方 API）', source: 'built_in' },
      ],
    };
  }

  getModelCapabilities(provider: string, modelId: string): DiscoveredModel | null {
    for (const entry of this.registry.listCacheEntries()) {
      if (entry.provider.toLowerCase() !== provider.toLowerCase()) continue;
      const merged = this.registry.applyPrefsAndManual(entry.provider, entry.models);
      const found = merged.find((m) => m.id === modelId);
      if (found) return found;
    }
    const manual = this.registry
      .applyPrefsAndManual(provider, [])
      .find((m) => m.id === modelId);
    return manual || null;
  }

  /**
   * Explicitly tests a specific model with a minimal prompt (only called when the user explicitly clicks "Test Model").
   * Never invoked during model discovery!
   */
  async testModel(
    hub: Hub,
    params: {
      adapter: 'cli' | 'api';
      cliPreset?: 'codex' | 'dsh' | 'generic';
      provider?: string;
      providerId?: string;
      modelId: string;
      reasoningEffort?: string;
      apiFormat?: 'openai' | 'gemini' | 'ollama';
      apiBaseUrl?: string;
      apiKey?: string;
      agentId?: string;
      cliCommand?: string;
      dshBinPath?: string;
    }
  ): Promise<{
    ok: boolean;
    reply?: string;
    model?: string;
    reasoningEffort?: string;
    latencyMs: number;
    error?: string;
  }> {
    const modelId = params.modelId.trim();
    const provider = params.provider?.trim() || params.providerId?.trim() || params.cliPreset || 'api';
    const t0 = Date.now();
    const ac = new AbortController();

    let resolvedKey = '';
    if (params.adapter === 'api') {
      const savedProv = params.providerId ? this.registry.getProviderRaw(params.providerId) : undefined;
      const resKey = this.resolveApiKeySafely(hub, {
        adapter: 'api',
        providerId: params.providerId,
        agentId: params.agentId,
        apiBaseUrl: params.apiBaseUrl || savedProv?.apiBaseUrl,
        apiKey: params.apiKey,
      });
      if (resKey.keyBlockedReason) {
        return { ok: false, latencyMs: 0, error: resKey.keyBlockedReason };
      }
      resolvedKey = resKey.apiKey;
    }

    const tempAgent: AgentConfig = {
      id: '__model_test__',
      name: `模型验证 (${modelId})`,
      role: '模型测试',
      color: '#3b82f6',
      avatar: 'MT',
      adapter: params.adapter,
      systemPrompt: '',
      config:
        params.adapter === 'cli'
          ? {
              cliPreset: params.cliPreset || 'generic',
              cliModel: modelId,
              cliCommand: params.cliCommand,
              dshBinPath: params.dshBinPath,
              dshProvider: params.cliPreset === 'dsh' ? provider : undefined,
              dshReasoningEffort: params.cliPreset === 'dsh' ? params.reasoningEffort : undefined,
              codexReasoningEffort: params.cliPreset === 'codex' ? params.reasoningEffort : undefined,
              codexSandbox: 'read-only',
              cliTimeoutSec: 60,
              cliUseJsonEvents: true,
            }
          : {
              apiFormat: params.apiFormat || 'openai',
              apiBaseUrl: params.apiBaseUrl,
              apiKey: resolvedKey,
              model: modelId,
              reasoningEffort: params.reasoningEffort,
              apiTimeoutSec: 45,
            },
    };

    try {
      const res = await dispatchToAgent(hub, tempAgent, 'Model availability test: reply OK only.', {
        runId: 'model-test',
        stepId: 'model-test',
        fromAgentId: 'human',
        timeoutMs: 60_000,
        signal: ac.signal,
        stepType: 'audit',
        forceReadOnly: true,
        freshSession: true,
      });
      const latencyMs = Date.now() - t0;
      this.registry.upsertPref({
        provider,
        modelId,
        verified: true,
        verifiedAt: new Date().toISOString(),
        unavailable: false,
        unavailableReason: '',
      });
      return {
        ok: true,
        reply: redactSecrets(res.content, [resolvedKey]).slice(0, 300),
        model: typeof res.metadata?.model === 'string' ? res.metadata.model : modelId,
        reasoningEffort:
          typeof res.metadata?.reasoningEffort === 'string'
            ? res.metadata.reasoningEffort
            : params.reasoningEffort,
        latencyMs,
      };
    } catch (err) {
      const latencyMs = Date.now() - t0;
      const safeErr = redactSecrets(err instanceof Error ? err.message : String(err), [resolvedKey]);
      this.registry.upsertPref({
        provider,
        modelId,
        unavailable: true,
        unavailableReason: safeErr.slice(0, 200),
      });
      return {
        ok: false,
        latencyMs,
        error: safeErr,
      };
    }
  }
}
