import type { AdapterType, CliPreset } from '../types';

export type ModelSource =
  | 'account_catalog'
  | 'provider_live'
  | 'local_config'
  | 'bundled_preset'
  | 'cached'
  | 'manual';

export type ModelControlMode =
  | 'selectable'
  | 'external_controlled'
  | 'read_only_info'
  | 'manual_only';

export interface ReasoningEffortOption {
  value: string;
  label: string;
  description?: string;
}

export interface DiscoveredModel {
  id: string;
  displayName: string;
  customDisplayName?: string;
  description?: string;
  provider: string;
  providerLabel?: string;
  adapter: AdapterType;
  cliPreset?: CliPreset;
  source: ModelSource;
  sourceLabel: string;
  controlMode: ModelControlMode;
  modelType?: 'chat' | 'image' | 'embedding' | 'audio' | 'other';
  isDefault?: boolean;
  defaultReasoningEffort: string | null;
  supportedReasoningEfforts: ReasoningEffortOption[];
  contextWindow: number | null;
  inputModalities: string[];
  supportsImageInput?: boolean;
  upgradeInfo?: string | null;
  deprecated?: boolean;
  verified: boolean;
  unavailable?: boolean;
  unavailableReason?: string;
  favorite?: boolean;
  lastUpdated: string | null;
}

export interface ModelCatalogCacheEntry {
  cacheKey: string;
  provider: string;
  providerLabel: string;
  adapter: AdapterType;
  cliPreset?: CliPreset;
  clientVersion?: string;
  authFingerprint?: string;
  fetchedAt: string;
  source: ModelSource;
  sourceLabel: string;
  controlMode: ModelControlMode;
  models: DiscoveredModel[];
  warning?: string;
}

export interface ModelDiscoveryResult {
  ok: boolean;
  cacheKey: string;
  provider: string;
  providerLabel: string;
  adapter: AdapterType;
  cliPreset?: CliPreset;
  source: ModelSource;
  sourceLabel: string;
  controlMode: ModelControlMode;
  models: DiscoveredModel[];
  fromCache: boolean;
  fetchedAt: string | null;
  warning?: string;
  error?: string;
  errorCode?: string;
  suggestion?: string;
}

export interface ModelDiscoveryRequest {
  adapter: AdapterType;
  cliPreset?: CliPreset;
  provider?: string;
  providerId?: string;
  apiFormat?: 'openai' | 'gemini' | 'ollama' | 'anthropic';
  apiBaseUrl?: string;
  apiKey?: string;
  apiKeyRef?: string;
  agentId?: string;
  cliCommand?: string;
  dshBinPath?: string;
  nodePath?: string;
  customDiscoveryCommand?: string;
  forceRefresh?: boolean;
}

export interface ModelPreferenceRecord {
  provider: string;
  modelId: string;
  customDisplayName?: string;
  favorite?: boolean;
  isUserDefault?: boolean;
  verified?: boolean;
  verifiedAt?: string;
  unavailable?: boolean;
  unavailableReason?: string;
}

export interface ManualModelRecord {
  provider: string;
  providerLabel: string;
  adapter: AdapterType;
  cliPreset?: CliPreset;
  id: string;
  displayName: string;
  description?: string;
  defaultReasoningEffort?: string | null;
  supportedReasoningEfforts?: ReasoningEffortOption[];
  contextWindow?: number | null;
  inputModalities?: string[];
  createdAt: string;
}

export interface SavedApiProvider {
  id: string;
  name: string;
  apiFormat: 'openai' | 'gemini' | 'ollama';
  apiBaseUrl: string;
  apiKey?: string;
  apiKeyRef?: string;
  hasApiKey?: boolean;
  apiKeyMasked?: string;
  createdAt: string;
  updatedAt: string;
}

export const MODEL_SOURCE_LABELS: Record<ModelSource, string> = {
  account_catalog: '当前账号可选',
  provider_live: '服务商实时返回',
  local_config: '本地配置',
  bundled_preset: '内置预设',
  cached: '历史缓存',
  manual: '手动添加',
};

const EFFORT_LABELS: Record<string, string> = {
  off: 'Off（关闭推理）',
  none: 'None',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra High',
  max: 'Max',
  ultra: 'Ultra',
  persistent: 'Persistent',
};

export function formatReasoningEffortLabel(value: string): string {
  const key = value.trim().toLowerCase();
  if (EFFORT_LABELS[key]) return EFFORT_LABELS[key];
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

export function maskApiKey(key?: string): string {
  const trimmed = (key || '').trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••••${trimmed.slice(-4)}`;
}

export function redactSecrets(input: string, knownSecrets: Array<string | undefined> = []): string {
  let out = String(input || '');
  for (const s of knownSecrets) {
    const trimmed = (s || '').trim();
    if (trimmed && trimmed.length >= 6) {
      out = out.split(trimmed).join('[REDACTED_KEY]');
    }
  }
  // Redact common bearer/query API key patterns
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._\-]{8,}/gi, '$1[REDACTED_KEY]');
  out = out.replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED_KEY]');
  out = out.replace(/\bsk-[A-Za-z0-9_\-]{12,}\b/g, '[REDACTED_KEY]');
  out = out.replace(/\bAIza[0-9A-Za-z\-_]{20,}\b/g, '[REDACTED_KEY]');
  return out;
}
