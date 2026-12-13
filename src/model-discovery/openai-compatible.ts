import {
  MODEL_SOURCE_LABELS,
  redactSecrets,
  type DiscoveredModel,
  type ModelDiscoveryResult,
} from './types';

export function normalizeOpenAiModelsUrl(rawBaseUrl?: string): {
  modelsUrl: string;
  normalizedBase: string;
  providerKey: string;
  hostLabel: string;
} {
  let base = (rawBaseUrl || 'https://api.openai.com/v1').trim();
  if (!/^https?:\/\//i.test(base)) {
    base = `https://${base}`;
  }
  base = base.replace(/\/+$/, '');
  // Strip trailing /chat/completions or /completions or /models so we never duplicate segments
  base = base.replace(/\/chat\/completions$/i, '');
  base = base.replace(/\/completions$/i, '');
  base = base.replace(/\/models$/i, '');

  const parsed = new URL(base);
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  // If path is empty (e.g. https://api.openai.com or https://relay.example.com), append /v1
  const apiBase = cleanPath ? `${parsed.origin}${cleanPath}` : `${parsed.origin}/v1`;
  const modelsUrl = `${apiBase}/models`;
  const hostLabel = parsed.host;
  const providerKey = `openai-compat:${parsed.host.toLowerCase()}${cleanPath.toLowerCase()}`;

  return {
    modelsUrl,
    normalizedBase: apiBase,
    providerKey,
    hostLabel,
  };
}

function classifyModelType(id: string): DiscoveredModel['modelType'] {
  const lower = id.toLowerCase();
  if (/(embed|embedding|bge-|text-embedding)/i.test(lower)) return 'embedding';
  if (/(dall-e|imagen|flux|stable-diffusion|midjourney|gpt-image|sdxl)/i.test(lower)) return 'image';
  if (/(whisper|tts|audio|speech|realtime-audio|transcribe)/i.test(lower)) return 'audio';
  if (/(moderation|rerank|omni-moderation)/i.test(lower)) return 'other';
  return 'chat';
}

function mapHttpError(
  status: number,
  bodyText: string,
  apiKey?: string
): { errorCode: string; error: string; suggestion: string } {
  const safeBody = redactSecrets(bodyText, [apiKey]).slice(0, 240);
  if (status === 401) {
    return {
      errorCode: 'invalid_api_key',
      error: `API Key 无效或认证未通过（HTTP 401）。${safeBody ? `详情：${safeBody}` : ''}`,
      suggestion: '请检查 API Key 是否正确填写或已过期，然后重试。',
    };
  }
  if (status === 403) {
    return {
      errorCode: 'permission_denied',
      error: `当前账号无权访问该服务商的模型列表接口（HTTP 403）。`,
      suggestion: '请确认 API Key 具备读取模型列表权限，或直接手动输入模型 ID。',
    };
  }
  if (status === 404 || status === 405) {
    return {
      errorCode: 'unsupported_endpoint',
      error: `目标服务商不支持标准 /models 模型查询接口（HTTP ${status}）。`,
      suggestion: '请核对 Base URL 是否正确（如是否需要 /v1），或直接手动输入模型 ID。',
    };
  }
  return {
    errorCode: 'provider_http_error',
    error: `服务商返回异常状态（HTTP ${status}）${safeBody ? `：${safeBody}` : ''}`,
    suggestion: '请稍后重试，或检查服务商状态与 Base URL 配置。',
  };
}

export async function discoverOpenAiCompatibleModels(options: {
  apiBaseUrl?: string;
  apiKey?: string;
  providerId?: string;
  providerLabel?: string;
  timeoutMs?: number;
}): Promise<ModelDiscoveryResult> {
  let normalized: ReturnType<typeof normalizeOpenAiModelsUrl>;
  try {
    normalized = normalizeOpenAiModelsUrl(options.apiBaseUrl);
  } catch {
    return {
      ok: false,
      cacheKey: 'api:openai:invalid',
      provider: 'openai-compat:invalid',
      providerLabel: options.providerLabel || 'OpenAI 兼容服务商',
      adapter: 'api',
      source: 'cached',
      sourceLabel: MODEL_SOURCE_LABELS.cached,
      controlMode: 'selectable',
      models: [],
      fromCache: false,
      fetchedAt: null,
      errorCode: 'invalid_base_url',
      error: 'Base URL 格式不正确，请填写完整的 http:// 或 https:// 地址。',
      suggestion: '例如：https://api.openai.com/v1 或 https://api.deepseek.com/v1',
    };
  }

  const provider = options.providerId?.trim() || normalized.providerKey;
  const providerLabel = options.providerLabel?.trim() || `API (${normalized.hostLabel})`;
  const cacheKey = `api:${provider}`;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const apiKey = options.apiKey?.trim() || '';

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const fetchedAt = new Date().toISOString();
  const collected: Record<string, unknown>[] = [];
  const seenIds = new Set<string>();
  let nextUrl: string | null = normalized.modelsUrl;
  let pages = 0;

  try {
    while (nextUrl && pages < 5) {
      pages += 1;
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(new Error('timeout')), timeoutMs);
      let res: Response;
      let text = '';
      try {
        res = await fetch(nextUrl, { method: 'GET', headers, signal: ac.signal });
        text = await res.text();
      } finally {
        clearTimeout(timer);
      }

      if (!res.ok) {
        const mapped = mapHttpError(res.status, text, apiKey);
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
          ...mapped,
        };
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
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
          errorCode: 'invalid_response',
          error: '服务商返回的模型列表不是合法的 JSON 格式。',
          suggestion: '请检查 Base URL 是否指向 API 根路径（而非网页地址），或手动输入模型 ID。',
        };
      }

      const rawItems = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object'
          ? ((parsed as Record<string, unknown>).data ??
            (parsed as Record<string, unknown>).models ??
            [])
          : [];

      if (Array.isArray(rawItems)) {
        for (const item of rawItems) {
          if (typeof item === 'string') {
            if (!seenIds.has(item)) {
              seenIds.add(item);
              collected.push({ id: item });
            }
          } else if (item && typeof item === 'object') {
            const obj = item as Record<string, unknown>;
            const id = String(obj.id ?? obj.model ?? obj.name ?? '').trim();
            if (id && !seenIds.has(id)) {
              seenIds.add(id);
              collected.push(obj);
            }
          }
        }
      }

      // Pagination check
      nextUrl = null;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const pObj = parsed as Record<string, unknown>;
        const cursor =
          typeof pObj.next_cursor === 'string'
            ? pObj.next_cursor
            : typeof pObj.nextCursor === 'string'
              ? pObj.nextCursor
              : pObj.has_more === true && typeof pObj.last_id === 'string'
                ? pObj.last_id
                : '';
        if (cursor) {
          const u = new URL(normalized.modelsUrl);
          u.searchParams.set(pObj.has_more === true ? 'after' : 'cursor', cursor);
          nextUrl = u.toString();
        }
      }
    }
  } catch (err) {
    const rawMsg = redactSecrets(err instanceof Error ? err.message : String(err), [apiKey]);
    const isTimeout = /abort|timeout/i.test(rawMsg);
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
      errorCode: isTimeout ? 'timeout' : 'network_error',
      error: isTimeout
        ? `向 ${normalized.hostLabel} 获取模型列表超时（已等待 ${Math.round(timeoutMs / 1000)} 秒）。`
        : `无法连接服务商 ${normalized.hostLabel}：${rawMsg}`,
      suggestion: '请检查网络连接、代理设置和 Base URL 是否可访问，或直接使用手动输入模型 ID。',
    };
  }

  const models: DiscoveredModel[] = collected.map((obj) => {
    const id = String(obj.id ?? obj.model ?? obj.name ?? '').trim();
    const displayName =
      typeof obj.display_name === 'string' && obj.display_name.trim()
        ? obj.display_name.trim()
        : typeof obj.displayName === 'string' && obj.displayName.trim()
          ? obj.displayName.trim()
          : id;
    const rawCtx = obj.context_length ?? obj.context_window ?? obj.contextWindow ?? obj.max_context_tokens;
    const contextWindow =
      typeof rawCtx === 'number' && Number.isFinite(rawCtx) && rawCtx > 0 ? rawCtx : null;
    const description =
      typeof obj.description === 'string' && obj.description.trim()
        ? obj.description.trim()
        : typeof obj.owned_by === 'string' && obj.owned_by.trim()
          ? `提供方：${obj.owned_by.trim()}`
          : undefined;
    const modelType = classifyModelType(id);

    return {
      id,
      displayName,
      description,
      provider,
      providerLabel,
      adapter: 'api',
      source: 'provider_live',
      sourceLabel: MODEL_SOURCE_LABELS.provider_live,
      controlMode: 'selectable',
      modelType,
      defaultReasoningEffort: null,
      supportedReasoningEfforts: [],
      contextWindow,
      inputModalities: [],
      verified: false,
      lastUpdated: fetchedAt,
    };
  });

  // Sort chat models first, then alphabetically
  models.sort((a, b) => {
    const aChat = a.modelType === 'chat' ? 1 : 0;
    const bChat = b.modelType === 'chat' ? 1 : 0;
    if (bChat !== aChat) return bChat - aChat;
    return a.id.localeCompare(b.id);
  });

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
