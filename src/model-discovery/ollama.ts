import {
  MODEL_SOURCE_LABELS,
  type DiscoveredModel,
  type ModelDiscoveryResult,
} from './types';

export async function discoverOllamaModels(options: {
  apiBaseUrl?: string;
  providerId?: string;
  providerLabel?: string;
  timeoutMs?: number;
}): Promise<ModelDiscoveryResult> {
  const rawBase = (options.apiBaseUrl?.trim() || 'http://127.0.0.1:11434')
    .replace(/\/+$/, '')
    .replace(/\/v1$/i, '')
    .replace(/\/api\/tags$/i, '');

  let hostLabel = rawBase;
  let providerKey = 'ollama:local';
  try {
    const parsed = new URL(rawBase);
    hostLabel = parsed.host;
    providerKey = `ollama:${parsed.host.toLowerCase()}`;
  } catch {
    return {
      ok: false,
      cacheKey: 'api:ollama:invalid',
      provider: 'ollama:invalid',
      providerLabel: options.providerLabel || 'Ollama',
      adapter: 'api',
      source: 'cached',
      sourceLabel: MODEL_SOURCE_LABELS.cached,
      controlMode: 'selectable',
      models: [],
      fromCache: false,
      fetchedAt: null,
      errorCode: 'invalid_base_url',
      error: 'Ollama 服务地址格式不正确，例如 http://127.0.0.1:11434。',
      suggestion: '请填写完整的 Ollama 服务地址后重试。',
    };
  }

  const provider = options.providerId?.trim() || providerKey;
  const providerLabel = options.providerLabel?.trim() || `Ollama (${hostLabel})`;
  const cacheKey = `api:${provider}`;
  const timeoutMs = options.timeoutMs ?? 8_000;
  const fetchedAt = new Date().toISOString();

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(new Error('timeout')), timeoutMs);
  try {
    const res = await fetch(`${rawBase}/api/tags`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: ac.signal,
    });
    const text = await res.text();
    if (!res.ok) {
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
        errorCode: 'provider_http_error',
        error: `Ollama /api/tags 返回 HTTP ${res.status}`,
        suggestion: '请确认 Ollama 服务已启动且地址正确。',
      };
    }

    const parsed = JSON.parse(text) as {
      models?: Array<{
        name?: string;
        model?: string;
        details?: { family?: string; parameter_size?: string; quantization_level?: string };
      }>;
    };

    const models: DiscoveredModel[] = (parsed.models || [])
      .map((item) => {
        const id = String(item.name || item.model || '').trim();
        if (!id) return null;
        const detailParts = [
          item.details?.family,
          item.details?.parameter_size,
          item.details?.quantization_level,
        ].filter(Boolean);
        return {
          id,
          displayName: id,
          description: detailParts.length > 0 ? `本地模型 (${detailParts.join(' · ')})` : 'Ollama 本地模型',
          provider,
          providerLabel,
          adapter: 'api' as const,
          source: 'provider_live' as const,
          sourceLabel: MODEL_SOURCE_LABELS.provider_live,
          controlMode: 'selectable' as const,
          modelType: /embed|bge/i.test(id) ? ('embedding' as const) : ('chat' as const),
          defaultReasoningEffort: null,
          supportedReasoningEfforts: [],
          contextWindow: null,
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
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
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
      errorCode: /abort|timeout/i.test(msg) ? 'timeout' : 'network_error',
      error: `无法连接 Ollama（${hostLabel}）：${msg}`,
      suggestion: '请确认本地 Ollama 服务正在运行（默认端口 11434），或手动输入模型名。',
    };
  } finally {
    clearTimeout(timer);
  }
}
