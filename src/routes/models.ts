import { listDshProviders, type ModelDiscoveryRequest } from '../model-discovery';
import type { AgentConfig } from '../types';
import type { RouteContext } from './context';

export async function handleModelRoutes(ctx: RouteContext): Promise<boolean> {
  const { hub, req, res, method, pathname, reqUrl, sendJson, readJsonBody } = ctx;

  if (method === 'GET' && pathname === '/api/models') {
    const overview = hub.modelDiscovery.getOverview(hub);
    const dshProviders = await listDshProviders();
    sendJson(res, 200, { ...overview, dshProviders });
    return true;
  }

  if (method === 'POST' && pathname === '/api/models/discover') {
    const body = await readJsonBody<ModelDiscoveryRequest>(req);
    if (!body.adapter) {
      sendJson(res, 400, { error: 'adapter is required' });
      return true;
    }
    const result = await hub.modelDiscovery.discover(hub, body);
    sendJson(res, 200, result);
    return true;
  }

  if (method === 'POST' && pathname === '/api/models/refresh') {
    const body = await readJsonBody<Partial<ModelDiscoveryRequest> & { all?: boolean }>(req);
    if (body.all || !body.adapter) {
      const refreshed = await hub.modelDiscovery.refreshAll(hub);
      sendJson(res, 200, refreshed);
      return true;
    }
    const result = await hub.modelDiscovery.discover(hub, {
      ...(body as ModelDiscoveryRequest),
      forceRefresh: true,
    });
    sendJson(res, 200, {
      result,
      overview: hub.modelDiscovery.getOverview(hub),
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/models/test') {
    const body = await readJsonBody<{
      adapter?: 'cli' | 'api';
      cliPreset?: 'codex' | 'dsh' | 'generic';
      provider?: string;
      providerId?: string;
      modelId?: string;
      reasoningEffort?: string;
      apiFormat?: 'openai' | 'gemini' | 'ollama';
      apiBaseUrl?: string;
      apiKey?: string;
      agentId?: string;
      cliCommand?: string;
      dshBinPath?: string;
    }>(req);
    if (!body.adapter || !body.modelId?.trim()) {
      sendJson(res, 400, { error: 'adapter and modelId are required' });
      return true;
    }
    const testResult = await hub.modelDiscovery.testModel(hub, {
      adapter: body.adapter,
      cliPreset: body.cliPreset,
      provider: body.provider,
      providerId: body.providerId,
      modelId: body.modelId.trim(),
      reasoningEffort: body.reasoningEffort,
      apiFormat: body.apiFormat,
      apiBaseUrl: body.apiBaseUrl,
      apiKey: body.apiKey,
      agentId: body.agentId,
      cliCommand: body.cliCommand,
      dshBinPath: body.dshBinPath,
    });
    sendJson(res, testResult.ok ? 200 : 500, testResult);
    return true;
  }

  if (method === 'GET' && pathname === '/api/models/capabilities') {
    const provider = reqUrl.searchParams.get('provider')?.trim() || '';
    const modelId = reqUrl.searchParams.get('modelId')?.trim() || '';
    if (!provider || !modelId) {
      sendJson(res, 400, { error: 'provider and modelId query params are required' });
      return true;
    }
    const model = hub.modelDiscovery.getModelCapabilities(provider, modelId);
    sendJson(res, 200, { model });
    return true;
  }

  if (method === 'PUT' && pathname === '/api/models/prefs') {
    const body = await readJsonBody<{
      provider?: string;
      modelId?: string;
      customDisplayName?: string;
      favorite?: boolean;
      isUserDefault?: boolean;
    }>(req);
    if (!body.provider?.trim() || !body.modelId?.trim()) {
      sendJson(res, 400, { error: 'provider and modelId are required' });
      return true;
    }
    const pref = hub.modelDiscovery.registry.upsertPref({
      provider: body.provider.trim(),
      modelId: body.modelId.trim(),
      customDisplayName: body.customDisplayName,
      favorite: body.favorite,
      isUserDefault: body.isUserDefault,
    });
    sendJson(res, 200, { pref, overview: hub.modelDiscovery.getOverview(hub) });
    return true;
  }

  if (method === 'POST' && pathname === '/api/models/manual') {
    const body = await readJsonBody<{
      provider?: string;
      providerLabel?: string;
      adapter?: AgentConfig['adapter'];
      cliPreset?: AgentConfig['config']['cliPreset'];
      id?: string;
      displayName?: string;
      description?: string;
      defaultReasoningEffort?: string | null;
      contextWindow?: number | null;
    }>(req);
    if (!body.provider?.trim() || !body.id?.trim()) {
      sendJson(res, 400, { error: 'provider and id are required' });
      return true;
    }
    const saved = hub.modelDiscovery.registry.addManualModel({
      provider: body.provider.trim(),
      providerLabel: body.providerLabel?.trim() || body.provider.trim(),
      adapter: body.adapter || 'api',
      cliPreset: body.cliPreset,
      id: body.id.trim(),
      displayName: body.displayName?.trim() || body.id.trim(),
      description: body.description?.trim() || undefined,
      defaultReasoningEffort: body.defaultReasoningEffort ?? null,
      contextWindow: typeof body.contextWindow === 'number' ? body.contextWindow : null,
    });
    sendJson(res, 201, { model: saved, overview: hub.modelDiscovery.getOverview(hub) });
    return true;
  }

  if (method === 'DELETE' && pathname === '/api/models/manual') {
    const provider = reqUrl.searchParams.get('provider')?.trim() || '';
    const modelId = reqUrl.searchParams.get('modelId')?.trim() || '';
    if (!provider || !modelId) {
      sendJson(res, 400, { error: 'provider and modelId are required' });
      return true;
    }
    const ok = hub.modelDiscovery.registry.deleteManualModel(provider, modelId);
    sendJson(res, ok ? 200 : 404, { ok, overview: hub.modelDiscovery.getOverview(hub) });
    return true;
  }

  if (method === 'GET' && pathname === '/api/providers') {
    sendJson(res, 200, { providers: hub.modelDiscovery.registry.listProviders(true) });
    return true;
  }

  if (method === 'POST' && pathname === '/api/providers') {
    const body = await readJsonBody<{
      id?: string;
      name?: string;
      apiFormat?: 'openai' | 'gemini' | 'ollama';
      apiBaseUrl?: string;
      apiKey?: string;
    }>(req);
    if (!body.name?.trim() || !body.apiBaseUrl?.trim()) {
      sendJson(res, 400, { error: '服务商名称与 Base URL 不能为空' });
      return true;
    }
    const saved = hub.modelDiscovery.registry.upsertProvider({
      id: body.id,
      name: body.name.trim(),
      apiFormat: body.apiFormat || 'openai',
      apiBaseUrl: body.apiBaseUrl.trim(),
      apiKey: body.apiKey,
    });
    sendJson(res, 200, {
      provider: saved,
      providers: hub.modelDiscovery.registry.listProviders(true),
    });
    return true;
  }

  const providerDelMatch = pathname.match(/^\/api\/providers\/([^/]+)$/);
  if (providerDelMatch && method === 'DELETE') {
    const provId = decodeURIComponent(providerDelMatch[1]);
    const ok = hub.modelDiscovery.registry.deleteProvider(provId);
    sendJson(res, ok ? 200 : 404, {
      ok,
      providers: hub.modelDiscovery.registry.listProviders(true),
    });
    return true;
  }

  return false;
}
