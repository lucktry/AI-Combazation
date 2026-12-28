import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CredentialVault } from '../credential-vault';
import {
  MODEL_SOURCE_LABELS,
  maskApiKey,
  type DiscoveredModel,
  type ManualModelRecord,
  type ModelCatalogCacheEntry,
  type ModelPreferenceRecord,
  type SavedApiProvider,
} from './types';

interface ModelCacheFile {
  version: number;
  entries: Record<string, ModelCatalogCacheEntry>;
}

interface ModelPrefsFile {
  version: number;
  prefs: Record<string, ModelPreferenceRecord>;
  manualModels: ManualModelRecord[];
  providers: SavedApiProvider[];
}

function atomicWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export function prefKey(provider: string, modelId: string): string {
  return `${provider.trim().toLowerCase()}::${modelId.trim()}`;
}

export class ModelRegistryStore {
  readonly cachePath: string;
  readonly prefsPath: string;
  readonly vault: CredentialVault;
  private cache: ModelCacheFile;
  private prefs: ModelPrefsFile;

  constructor(dataDir: string, vault?: CredentialVault) {
    this.cachePath = path.join(dataDir, 'model-cache.json');
    this.prefsPath = path.join(dataDir, 'model-prefs.json');
    this.vault = vault ?? new CredentialVault(dataDir);
    this.cache = this.loadCache();
    this.prefs = this.loadPrefs();
  }

  private hydrateProviders(providers: SavedApiProvider[]): void {
    for (const p of providers) {
      if (!p.apiKey?.trim() && p.apiKeyRef) {
        try {
          const decrypted = this.vault.getSecret(p.apiKeyRef);
          if (decrypted) {
            p.apiKey = decrypted;
          }
        } catch (err) {
          console.error(`[model-registry] Failed to decrypt API key for provider ${p.id}:`, err);
        }
      }
    }
  }

  private dehydratePrefsForDisk(prefs: ModelPrefsFile): ModelPrefsFile {
    const clone = structuredClone(prefs);
    for (const p of clone.providers) {
      const rawKey = p.apiKey?.trim() || '';
      if (rawKey) {
        const refId = p.apiKeyRef?.trim() || this.vault.makeRefId('provider', p.id);
        this.vault.setSecret(refId, rawKey);
        p.apiKeyRef = refId;
        delete p.apiKey;
      } else {
        if (p.apiKeyRef) {
          this.vault.deleteSecret(p.apiKeyRef);
          delete p.apiKeyRef;
        }
        if (Object.prototype.hasOwnProperty.call(p, 'apiKey')) {
          delete p.apiKey;
        }
      }
    }
    return clone;
  }

  private loadCache(): ModelCacheFile {
    if (fs.existsSync(this.cachePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.cachePath, 'utf8')) as Partial<ModelCacheFile>;
        if (parsed && parsed.entries && typeof parsed.entries === 'object') {
          return { version: 1, entries: parsed.entries };
        }
      } catch {
        // Recreate corrupted cache cleanly
      }
    }
    return { version: 1, entries: {} };
  }

  private loadPrefs(): ModelPrefsFile {
    if (fs.existsSync(this.prefsPath)) {
      try {
        const raw = fs.readFileSync(this.prefsPath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<ModelPrefsFile>;
        const loaded: ModelPrefsFile = {
          version: 1,
          prefs: parsed.prefs && typeof parsed.prefs === 'object' ? parsed.prefs : {},
          manualModels: Array.isArray(parsed.manualModels) ? parsed.manualModels : [],
          providers: Array.isArray(parsed.providers) ? parsed.providers : [],
        };
        const hasPlaintextKeys = loaded.providers.some((p) => Boolean(p?.apiKey?.trim()));
        if (hasPlaintextKeys) {
          const ts = Date.now();
          const dir = path.dirname(this.prefsPath);
          const tmpBackupPath = path.join(dir, `model-prefs.pre-vault.bak-${ts}.tmp.json`);
          const backupPath = path.join(dir, `model-prefs.pre-vault.bak-${ts}.json`);
          fs.writeFileSync(tmpBackupPath, raw, 'utf8');
          const verified = fs.readFileSync(tmpBackupPath, 'utf8');
          if (verified !== raw) {
            try { fs.unlinkSync(tmpBackupPath); } catch { /* ignore */ }
            throw new Error('Pre-vault model-prefs backup verification mismatch');
          }
          fs.renameSync(tmpBackupPath, backupPath);
          atomicWriteJson(this.prefsPath, this.dehydratePrefsForDisk(loaded));
        }
        this.hydrateProviders(loaded.providers);
        return loaded;
      } catch {
        // Recreate cleanly only on unreadable file
      }
    }
    return { version: 1, prefs: {}, manualModels: [], providers: [] };
  }

  private saveCache(): void {
    atomicWriteJson(this.cachePath, this.cache);
  }

  private savePrefs(): void {
    atomicWriteJson(this.prefsPath, this.dehydratePrefsForDisk(this.prefs));
  }

  getCacheEntry(cacheKey: string): ModelCatalogCacheEntry | undefined {
    const found = this.cache.entries[cacheKey];
    return found ? structuredClone(found) : undefined;
  }

  listCacheEntries(): ModelCatalogCacheEntry[] {
    return Object.values(this.cache.entries).map((e) => structuredClone(e));
  }

  setCacheEntry(entry: ModelCatalogCacheEntry): void {
    this.cache.entries[entry.cacheKey] = structuredClone(entry);
    this.saveCache();
  }

  getPref(provider: string, modelId: string): ModelPreferenceRecord | undefined {
    const found = this.prefs.prefs[prefKey(provider, modelId)];
    return found ? structuredClone(found) : undefined;
  }

  upsertPref(patch: Partial<ModelPreferenceRecord> & { provider: string; modelId: string }): ModelPreferenceRecord {
    const key = prefKey(patch.provider, patch.modelId);
    const existing = this.prefs.prefs[key] || {
      provider: patch.provider,
      modelId: patch.modelId,
    };
    if (patch.isUserDefault === true) {
      // Clear previous user default within the same provider only
      for (const rec of Object.values(this.prefs.prefs)) {
        if (rec.provider.toLowerCase() === patch.provider.toLowerCase()) {
          rec.isUserDefault = false;
        }
      }
    }
    const next: ModelPreferenceRecord = {
      ...existing,
      provider: patch.provider,
      modelId: patch.modelId,
      ...(patch.customDisplayName !== undefined ? { customDisplayName: patch.customDisplayName } : {}),
      ...(patch.favorite !== undefined ? { favorite: patch.favorite } : {}),
      ...(patch.isUserDefault !== undefined ? { isUserDefault: patch.isUserDefault } : {}),
      ...(patch.verified !== undefined ? { verified: patch.verified } : {}),
      ...(patch.verifiedAt !== undefined ? { verifiedAt: patch.verifiedAt } : {}),
      ...(patch.unavailable !== undefined ? { unavailable: patch.unavailable } : {}),
      ...(patch.unavailableReason !== undefined ? { unavailableReason: patch.unavailableReason } : {}),
    };
    this.prefs.prefs[key] = next;
    this.savePrefs();
    return structuredClone(next);
  }

  listManualModels(provider?: string): ManualModelRecord[] {
    const list = this.prefs.manualModels;
    const filtered = provider
      ? list.filter((m) => m.provider.toLowerCase() === provider.toLowerCase())
      : list;
    return filtered.map((m) => structuredClone(m));
  }

  addManualModel(record: Omit<ManualModelRecord, 'createdAt'>): ManualModelRecord {
    const idx = this.prefs.manualModels.findIndex(
      (m) => m.provider.toLowerCase() === record.provider.toLowerCase() && m.id === record.id
    );
    const full: ManualModelRecord = {
      ...record,
      createdAt: idx >= 0 ? this.prefs.manualModels[idx].createdAt : new Date().toISOString(),
    };
    if (idx >= 0) {
      this.prefs.manualModels[idx] = full;
    } else {
      this.prefs.manualModels.push(full);
    }
    this.savePrefs();
    return structuredClone(full);
  }

  deleteManualModel(provider: string, modelId: string): boolean {
    const prev = this.prefs.manualModels.length;
    this.prefs.manualModels = this.prefs.manualModels.filter(
      (m) => !(m.provider.toLowerCase() === provider.toLowerCase() && m.id === modelId)
    );
    if (this.prefs.manualModels.length !== prev) {
      this.savePrefs();
      return true;
    }
    return false;
  }

  listProviders(sanitize = true): SavedApiProvider[] {
    return this.prefs.providers.map((p) => {
      const copy = structuredClone(p);
      if (sanitize) {
        const raw = copy.apiKey || '';
        copy.hasApiKey = Boolean(raw.trim());
        copy.apiKeyMasked = maskApiKey(raw);
        copy.apiKey = '';
      }
      return copy;
    });
  }

  getProviderRaw(id: string): SavedApiProvider | undefined {
    const found = this.prefs.providers.find((p) => p.id === id);
    return found ? structuredClone(found) : undefined;
  }

  upsertProvider(input: {
    id?: string;
    name: string;
    apiFormat: 'openai' | 'gemini' | 'ollama';
    apiBaseUrl: string;
    apiKey?: string;
  }): SavedApiProvider {
    const now = new Date().toISOString();
    const existing = input.id
      ? this.prefs.providers.find((p) => p.id === input.id)
      : undefined;

    let resolvedKey = input.apiKey?.trim() || '';
    if (!resolvedKey && existing) {
      // Preserve saved API key ONLY if Base URL origin stays identical
      const sameOrigin = safeUrlOrigin(existing.apiBaseUrl) === safeUrlOrigin(input.apiBaseUrl);
      if (sameOrigin) {
        resolvedKey = existing.apiKey || '';
      }
    }

    const saved: SavedApiProvider = {
      id: existing?.id || input.id?.trim() || `prov_${crypto.randomBytes(4).toString('hex')}`,
      name: input.name.trim(),
      apiFormat: input.apiFormat,
      apiBaseUrl: input.apiBaseUrl.trim(),
      apiKey: resolvedKey,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    const idx = this.prefs.providers.findIndex((p) => p.id === saved.id);
    if (idx >= 0) this.prefs.providers[idx] = saved;
    else this.prefs.providers.push(saved);
    this.savePrefs();

    return {
      ...structuredClone(saved),
      hasApiKey: Boolean(saved.apiKey),
      apiKeyMasked: maskApiKey(saved.apiKey),
      apiKey: '',
    };
  }

  deleteProvider(id: string): boolean {
    const existing = this.prefs.providers.find((p) => p.id === id);
    const prev = this.prefs.providers.length;
    this.prefs.providers = this.prefs.providers.filter((p) => p.id !== id);
    if (this.prefs.providers.length !== prev) {
      if (existing?.apiKeyRef) {
        this.vault.deleteSecret(existing.apiKeyRef);
      }
      this.vault.deleteSecret(this.vault.makeRefId('provider', id));
      this.savePrefs();
      return true;
    }
    return false;
  }

  applyPrefsAndManual(provider: string, models: DiscoveredModel[]): DiscoveredModel[] {
    const byId = new Map<string, DiscoveredModel>();
    for (const m of models) {
      byId.set(m.id, structuredClone(m));
    }

    for (const manual of this.listManualModels(provider)) {
      if (!byId.has(manual.id)) {
        byId.set(manual.id, {
          id: manual.id,
          displayName: manual.displayName || manual.id,
          description: manual.description,
          provider: manual.provider,
          providerLabel: manual.providerLabel,
          adapter: manual.adapter,
          cliPreset: manual.cliPreset,
          source: 'manual',
          sourceLabel: MODEL_SOURCE_LABELS.manual,
          controlMode: 'selectable',
          modelType: 'chat',
          defaultReasoningEffort: manual.defaultReasoningEffort ?? null,
          supportedReasoningEfforts: manual.supportedReasoningEfforts || [],
          contextWindow: manual.contextWindow ?? null,
          inputModalities: manual.inputModalities || [],
          verified: false,
          lastUpdated: manual.createdAt,
        });
      }
    }

    let hasExplicitUserDefault = false;
    for (const m of byId.values()) {
      const pref = this.getPref(m.provider, m.id);
      if (pref?.isUserDefault === true) {
        hasExplicitUserDefault = true;
        break;
      }
    }

    const merged = Array.from(byId.values()).map((m) => {
      const pref = this.getPref(m.provider, m.id);
      const effectiveDefault = hasExplicitUserDefault
        ? pref?.isUserDefault === true
        : Boolean(m.isDefault);
      if (!pref) {
        return hasExplicitUserDefault ? { ...m, isDefault: false } : m;
      }
      return {
        ...m,
        customDisplayName: pref.customDisplayName || m.customDisplayName,
        favorite: Boolean(pref.favorite),
        isDefault: effectiveDefault,
        verified: pref.verified === true ? true : m.verified,
        unavailable: pref.unavailable === true ? true : m.unavailable,
        unavailableReason: pref.unavailableReason || m.unavailableReason,
      };
    });

    // Sort: favorites first -> default -> chat models -> displayName
    merged.sort((a, b) => {
      if (Boolean(b.favorite) !== Boolean(a.favorite)) return b.favorite ? 1 : -1;
      if (Boolean(b.isDefault) !== Boolean(a.isDefault)) return b.isDefault ? 1 : -1;
      const aChat = a.modelType === 'chat' || !a.modelType ? 1 : 0;
      const bChat = b.modelType === 'chat' || !b.modelType ? 1 : 0;
      if (bChat !== aChat) return bChat - aChat;
      return 0;
    });

    return merged;
  }
}

export function safeUrlOrigin(rawUrl?: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    return new URL(trimmed).origin.toLowerCase();
  } catch {
    return trimmed.toLowerCase();
  }
}
