import {
  MODEL_SOURCE_LABELS,
  redactSecrets,
  type DiscoveredModel,
  type ModelDiscoveryResult,
} from './types';

export async function discoverGeminiModels(options: {
  apiBaseUrl?: string;
  apiKey?: string;
  providerId?: string;
  providerLabel?: string;
  timeoutMs?: number;
}): Promise<ModelDiscoveryResult> {
  const rawBase = (options.apiBaseUrl?.trim() || 'https://generativelanguage.googleapis.com/v1beta').replace(
    /\/+$/,
    ''
  );
  const apiKey = options.apiKey?.trim() || '';
  const provider = options.providerId?.trim() || 'gemini-api';
  const providerLabel = options.providerLabel?.trim() || 'Google Gemini API';
  const cacheKey = `api:${provider}`;
  const timeoutMs = options.timeoutMs ?? 15_000;

  if (!apiKey) {
    return {
      ok: false,
      cacheKey,
      provider,
      providerLabel,
      adapter: 'api',
      source: 'cached',
      sourceLabel: MODEL_SOURCE_LABELS.cached,
      controlMode: 'selectable',
      models: [],
      fromCache: false,
      fetchedAt: null,
      errorCode: 'invalid_api_key',
      error: '缺少 Gemini API Key，无法查询 Google Gemini 可用模型列表。',
      suggestion: '请填写有效的 Gemini API Key 后重试。',
    };
  }

  const fetchedAt = new Date().toISOString();
  const collected: Record<string, unknown>[] = [];
  let pageToken = '';
  let pages = 0;

  try {
    do {
      pages += 1;
      const u = new URL(`${rawBase.replace(/\/models$/i, '')}/models`);
      u.searchParams.set('pageSize', '100');
      if (pageToken) u.searchParams.set('pageToken', pageToken);

      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(new Error('timeout')), timeoutMs);
      let res: Response;
      let text = '';
      try {
        res = await fetch(u.toString(), {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'x-goog-api-key': apiKey,
          },
          signal: ac.signal,
        });
        text = await res.text();
      } finally {
        clearTimeout(timer);
      }

      if (!res.ok) {
        const safe = redactSecrets(text, [apiKey]).slice(0, 240);
        return {
          ok: false,
          cacheKey,
          provider,
          providerLabel,
          adapter: 'api',
          source: 'cached',
          sourceLabel: MODEL_SOURCE_LABELS.cached,
          controlMode: 'selectable',
          models: [],
          fromCache: false,
          fetchedAt: null,
          errorCode: res.status === 401 || res.status === 403 ? 'invalid_api_key' : 'provider_http_error',
          error:
            res.status === 401 || res.status === 403
              ? 'Gemini API Key 无效或无权访问模型列表接口。'
              : `Gemini 模型列表请求失败（HTTP ${res.status}）：${safe}`,
          suggestion: '请检查 API Key 和网络代理设置后重试，或手动填写模型 ID。',
        };
      }

      const parsed = JSON.parse(text) as {
        models?: Record<string, unknown>[];
        nextPageToken?: string;
      };
      if (Array.isArray(parsed.models)) {
        collected.push(...parsed.models);
      }
      pageToken = typeof parsed.nextPageToken === 'string' ? parsed.nextPageToken : '';
    } while (pageToken && pages < 5);
  } catch (err) {
    const safeMsg = redactSecrets(err instanceof Error ? err.message : String(err), [apiKey]);
    return {
      ok: false,
      cacheKey,
      provider,
      providerLabel,
      adapter: 'api',
      source: 'cached',
      sourceLabel: MODEL_SOURCE_LABELS.cached,
      controlMode: 'selectable',
      models: [],
      fromCache: false,
      fetchedAt: null,
      errorCode: /abort|timeout/i.test(safeMsg) ? 'timeout' : 'network_error',
      error: `连接 Gemini API 失败：${safeMsg}`,
      suggestion: '请检查网络与代理设置，或手动输入模型 ID。',
    };
  }

  const models: DiscoveredModel[] = collected
    .map((m) => {
      const rawName = String(m.name || '').trim();
      const id = rawName.replace(/^models\//, '');
      if (!id) return null;
      const methods = Array.isArray(m.supportedGenerationMethods)
        ? m.supportedGenerationMethods.map((s) => String(s))
        : [];
      const modelType: DiscoveredModel['modelType'] = methods.includes('generateContent')
        ? 'chat'
        : methods.includes('embedContent')
          ? 'embedding'
          : 'other';
      const ctx =
        typeof m.inputTokenLimit === 'number' && Number.isFinite(m.inputTokenLimit)
          ? m.inputTokenLimit
          : null;
      return {
        id,
        displayName: typeof m.displayName === 'string' && m.displayName.trim() ? m.displayName.trim() : id,
        description: typeof m.description === 'string' && m.description.trim() ? m.description.trim() : undefined,
        provider,
        providerLabel,
        adapter: 'api' as const,
        source: 'provider_live' as const,
        sourceLabel: MODEL_SOURCE_LABELS.provider_live,
        controlMode: 'selectable' as const,
        modelType,
        defaultReasoningEffort: null,
        supportedReasoningEfforts: [],
        contextWindow: ctx,
        inputModalities: [],
        verified: false,
        lastUpdated: fetchedAt,
      };
    })
    .filter((m): m is NonNullable<typeof m> => Boolean(m));

  return {
    ok: true,
    cacheKey,
    provider,
    providerLabel,
    adapter: 'api',
    source: 'provider_live',
    sourceLabel: MODEL_SOURCE_LABELS.provider_live,
    controlMode: 'selectable',
    models,
    fromCache: false,
    fetchedAt,
  };
}
