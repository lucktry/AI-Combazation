import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectDeepSeekHarness } from '../detector';
import {
  MODEL_SOURCE_LABELS,
  formatReasoningEffortLabel,
  type DiscoveredModel,
  type ModelDiscoveryResult,
  type ModelSource,
  type ReasoningEffortOption,
} from './types';

export interface DshProviderInfo {
  id: string;
  label: string;
  source: 'built_in' | 'local_config';
}

interface ParsedDshPackageCatalog {
  defaultContextWindow: number | null;
  reasoningEfforts: ReasoningEffortOption[];
  models: Array<{
    id: string;
    name?: string;
    description?: string;
    contextWindow?: number;
    inputModalities?: string[];
  }>;
}

function resolveDshPackageRoot(dshBinPath?: string): string | null {
  if (!dshBinPath) return null;
  const resolved = path.resolve(dshBinPath);
  if (!fs.existsSync(resolved)) return null;
  // .../node_modules/@deepseek-ai/dsh/lib/bin.js -> .../node_modules/@deepseek-ai/dsh
  const libDir = path.dirname(resolved);
  const pkgRoot = path.basename(libDir).toLowerCase() === 'lib' ? path.dirname(libDir) : libDir;
  return fs.existsSync(pkgRoot) ? pkgRoot : null;
}

function parseDshPackageCatalog(pkgRoot: string): ParsedDshPackageCatalog | null {
  const candidates = [
    path.join(pkgRoot, 'node_modules', '@deepseek-ai', 'dsh-llm-deepseek', 'lib', 'index.js'),
    path.join(path.dirname(pkgRoot), 'dsh-llm-deepseek', 'lib', 'index.js'),
  ];
  const target = candidates.find((p) => fs.existsSync(p));
  if (!target) return null;

  let text = '';
  try {
    text = fs.readFileSync(target, 'utf8');
  } catch {
    return null;
  }

  // Extract DEFAULT_CONTEXT_WINDOW (e.g., 1e6 or 1000000)
  let defaultContextWindow: number | null = null;
  const ctxMatch = text.match(/const\s+DEFAULT_CONTEXT_WINDOW\s*=\s*([0-9eE_]+)\s*;/);
  if (ctxMatch) {
    const parsedNum = Number(ctxMatch[1].replace(/_/g, ''));
    if (Number.isFinite(parsedNum) && parsedNum > 0) defaultContextWindow = parsedNum;
  }

  // Extract REASONING_EFFORTS array dynamically from installed package
  const efforts: ReasoningEffortOption[] = [];
  const effortBlock = text.match(/const\s+REASONING_EFFORTS\s*=\s*\[([\s\S]*?)\];/);
  if (effortBlock) {
    const itemRe =
      /id:\s*(?:[A-Z_]+_REASONING_EFFORT|["']([^"']+)["'])[\s\S]*?name:\s*["']([^"']+)["'](?:[\s\S]*?description:\s*["']([^"']*)["'])?/g;
    let m: RegExpExecArray | null;
    while ((m = itemRe.exec(effortBlock[1])) !== null) {
      const nameVal = m[2].trim();
      const idVal = (m[1] || nameVal).trim().toLowerCase();
      if (!idVal) continue;
      if (!efforts.some((e) => e.value === idVal)) {
        efforts.push({
          value: idVal,
          label: formatReasoningEffortLabel(idVal),
          description: m[3]?.trim() || undefined,
        });
      }
    }
  }
  if (efforts.length === 0) {
    // Secondary match for ReasoningEffortId("...") definitions
    const idRe = /ReasoningEffortId\(["']([^"']+)["']\)/g;
    let m: RegExpExecArray | null;
    const seen = new Set<string>();
    while ((m = idRe.exec(text)) !== null) {
      const v = m[1].trim().toLowerCase();
      if (v && !seen.has(v)) {
        seen.add(v);
        efforts.push({ value: v, label: formatReasoningEffortLabel(v) });
      }
    }
  }

  // Extract DEFAULT_MODELS array dynamically from installed package
  const models: ParsedDshPackageCatalog['models'] = [];
  const modelsBlock = text.match(/const\s+DEFAULT_MODELS\s*=\s*\[([\s\S]*?)\];/);
  if (modelsBlock) {
    const objParts = modelsBlock[1].split(/\}\s*,\s*\{/);
    for (const part of objParts) {
      const idM = part.match(/\bid:\s*["']([^"']+)["']/);
      if (!idM) continue;
      const nameM = part.match(/\bname:\s*["']([^"']+)["']/);
      const descM = part.match(/\bdescription:\s*["']([^"']+)["']/);
      const modM = part.match(/\binputModalities:\s*\[([^\]]+)\]/);
      const ctxM = part.match(/\bcontextWindow:\s*([0-9eE_]+|DEFAULT_CONTEXT_WINDOW)/);
      let cw: number | undefined;
      if (ctxM) {
        cw =
          ctxM[1] === 'DEFAULT_CONTEXT_WINDOW'
            ? defaultContextWindow ?? undefined
            : Number(ctxM[1].replace(/_/g, ''));
      }
      const modalities = modM
        ? modM[1]
            .split(',')
            .map((s) => s.trim().replace(/^["']|["']$/g, ''))
            .filter(Boolean)
        : ['text'];

      models.push({
        id: idM[1].trim(),
        name: nameM ? nameM[1].trim() : idM[1].trim(),
        description: descM ? descM[1].trim() : undefined,
        contextWindow: Number.isFinite(cw) ? cw : defaultContextWindow ?? undefined,
        inputModalities: modalities,
      });
    }
  }

  return {
    defaultContextWindow,
    reasoningEfforts: efforts,
    models,
  };
}

function readNonSecretDshUserConfig(): {
  providers: DshProviderInfo[];
  configuredModel?: { provider?: string; model?: string; reasoningEffort?: string };
  customModelsByProvider: Record<string, Array<{ id: string; name?: string }>>;
} {
  const providers: DshProviderInfo[] = [
    { id: 'deepseek-account', label: 'DeepSeek Account（账号登录）', source: 'built_in' },
    { id: 'deepseek-official', label: 'DeepSeek Official（官方 API）', source: 'built_in' },
  ];
  const customModelsByProvider: Record<string, Array<{ id: string; name?: string }>> = {};
  let configuredModel: { provider?: string; model?: string; reasoningEffort?: string } | undefined;

  const dshHome = path.join(os.homedir(), '.dsh');
  const patchFiles = [path.join(dshHome, 'cordis.patch.yml')];
  const profilesDir = path.join(dshHome, 'profiles');
  if (fs.existsSync(profilesDir)) {
    try {
      for (const f of fs.readdirSync(profilesDir)) {
        if (/\.(ya?ml)$/i.test(f) && !/cred|auth|secret|token/i.test(f)) {
          patchFiles.push(path.join(profilesDir, f));
        }
      }
    } catch {
      // Ignore unreadable dir
    }
  }

  for (const filePath of patchFiles) {
    if (!fs.existsSync(filePath)) continue;
    let raw = '';
    try {
      raw = fs.readFileSync(filePath, 'utf8');
    } catch {
      continue;
    }

    // Parse only non-secret model & provider directives; never inspect credentials
    const lines = raw.split(/\r?\n/);
    let currentSection = '';
    let activeProvider = '';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      if (/(apiKey|token|secret|cookie|password|authorization)/i.test(line)) continue;

      const idMatch = line.match(/^-?\s*id:\s*["']?([^"'\s#]+)["']?/);
      if (idMatch) {
        currentSection = idMatch[1];
        activeProvider = '';
        continue;
      }

      if (currentSection === 'agent-default-model') {
        const provM = line.match(/^provider:\s*["']?([^"'\s#]+)["']?/);
        const modM = line.match(/^model:\s*["']?([^"'\s#]+)["']?/);
        const effM = line.match(/^reasoningEffort:\s*["']?([^"'\s#]+)["']?/);
        if (provM || modM || effM) {
          configuredModel = configuredModel || {};
          if (provM) configuredModel.provider = provM[1];
          if (modM) configuredModel.model = modM[1];
          if (effM) configuredModel.reasoningEffort = effM[1];
        }
      } else if (/llm|provider/i.test(currentSection)) {
        const provM = line.match(/^provider:\s*["']?([^"'\s#]+)["']?/);
        if (provM) {
          activeProvider = provM[1];
          if (!providers.some((p) => p.id === activeProvider)) {
            providers.push({
              id: activeProvider,
              label: `${activeProvider}（本地配置 Provider）`,
              source: 'local_config',
            });
          }
        }
        const modM = line.match(/^-?\s*(?:model|id):\s*["']?([A-Za-z0-9._:/\-]+)["']?/);
        if (modM && activeProvider && modM[1] !== currentSection) {
          customModelsByProvider[activeProvider] = customModelsByProvider[activeProvider] || [];
          if (!customModelsByProvider[activeProvider].some((m) => m.id === modM[1])) {
            customModelsByProvider[activeProvider].push({ id: modM[1] });
          }
        }
      }
    }
  }

  return { providers, configuredModel, customModelsByProvider };
}

export async function listDshProviders(): Promise<DshProviderInfo[]> {
  return readNonSecretDshUserConfig().providers;
}

export async function discoverDeepSeekModels(options?: {
  dshBinPath?: string;
  provider?: string;
}): Promise<ModelDiscoveryResult> {
  const detected = await detectDeepSeekHarness();
  const dshBin =
    options?.dshBinPath?.trim() && fs.existsSync(options.dshBinPath.trim())
      ? options.dshBinPath.trim()
      : detected.entryPath;

  const userCfg = readNonSecretDshUserConfig();
  const provider =
    options?.provider?.trim() ||
    userCfg.configuredModel?.provider ||
    detected.defaultProvider ||
    'deepseek-account';
  const providerObj = userCfg.providers.find((p) => p.id === provider);
  const providerLabel = providerObj?.label || `DeepSeek Harness (${provider})`;
  const cacheKey = `cli:dsh:${provider}`;

  if (!dshBin || !fs.existsSync(dshBin)) {
    return {
      ok: false,
      cacheKey,
      provider,
      providerLabel,
      adapter: 'cli',
      cliPreset: 'dsh',
      source: 'cached',
      sourceLabel: MODEL_SOURCE_LABELS.cached,
      controlMode: 'selectable',
      models: [],
      fromCache: false,
      fetchedAt: null,
      errorCode: 'client_not_installed',
      error: '未检测到 DeepSeek Harness CLI (@deepseek-ai/dsh)。',
      suggestion: '请确认已安装 @deepseek-ai/dsh 或手动指定 dsh/lib/bin.js 路径，亦可手动输入模型 ID。',
    };
  }

  const fetchedAt = new Date().toISOString();
  const pkgRoot = resolveDshPackageRoot(dshBin);
  const pkgCatalog = pkgRoot ? parseDshPackageCatalog(pkgRoot) : null;
  const efforts = pkgCatalog?.reasoningEfforts || [];
  const defaultEffort =
    userCfg.configuredModel?.reasoningEffort ||
    (efforts.some((e) => e.value === 'high') ? 'high' : efforts[0]?.value ?? null);

  const models: DiscoveredModel[] = [];
  const seen = new Set<string>();

  // 1. Custom provider models from local non-secret DSH config (highest priority when defined)
  const localCustom = userCfg.customModelsByProvider[provider] || [];
  for (const cm of localCustom) {
    if (seen.has(cm.id)) continue;
    seen.add(cm.id);
    models.push({
      id: cm.id,
      displayName: cm.name || cm.id,
      provider,
      providerLabel,
      adapter: 'cli',
      cliPreset: 'dsh',
      source: 'local_config',
      sourceLabel: MODEL_SOURCE_LABELS.local_config,
      controlMode: 'selectable',
      modelType: 'chat',
      isDefault: userCfg.configuredModel?.model === cm.id,
      defaultReasoningEffort: defaultEffort,
      supportedReasoningEfforts: efforts,
      contextWindow: pkgCatalog?.defaultContextWindow ?? null,
      inputModalities: ['text'],
      supportsImageInput: false,
      verified: false,
      lastUpdated: fetchedAt,
    });
  }

  // 2. Installed package catalog (bundled_preset — explicitly labeled, never falsely claiming account-verified)
  if (pkgCatalog && (provider === 'deepseek-account' || provider === 'deepseek-official' || models.length === 0)) {
    for (const pm of pkgCatalog.models) {
      if (seen.has(pm.id)) continue;
      seen.add(pm.id);
      const isConfiguredDefault =
        userCfg.configuredModel?.model === pm.id ||
        (!userCfg.configuredModel?.model && pm.id === detected.defaultModel);
      models.push({
        id: pm.id,
        displayName: pm.name || pm.id,
        description: pm.description,
        provider,
        providerLabel,
        adapter: 'cli',
        cliPreset: 'dsh',
        source: 'bundled_preset',
        sourceLabel: MODEL_SOURCE_LABELS.bundled_preset,
        controlMode: 'selectable',
        modelType: 'chat',
        isDefault: Boolean(isConfiguredDefault),
        defaultReasoningEffort: defaultEffort,
        supportedReasoningEfforts: efforts,
        contextWindow: pm.contextWindow ?? pkgCatalog.defaultContextWindow ?? null,
        inputModalities: pm.inputModalities || ['text'],
        supportsImageInput: Boolean(pm.inputModalities?.includes('image')),
        verified: false,
        lastUpdated: fetchedAt,
      });
    }
  }

  // 3. Active default model configured in local DSH settings (if not already in list)
  if (
    userCfg.configuredModel?.model &&
    (!userCfg.configuredModel.provider || userCfg.configuredModel.provider === provider) &&
    !seen.has(userCfg.configuredModel.model)
  ) {
    const id = userCfg.configuredModel.model;
    seen.add(id);
    models.unshift({
      id,
      displayName: id,
      provider,
      providerLabel,
      adapter: 'cli',
      cliPreset: 'dsh',
      source: 'local_config',
      sourceLabel: MODEL_SOURCE_LABELS.local_config,
      controlMode: 'selectable',
      modelType: 'chat',
      isDefault: true,
      defaultReasoningEffort: defaultEffort,
      supportedReasoningEfforts: efforts,
      contextWindow: pkgCatalog?.defaultContextWindow ?? null,
      inputModalities: ['text'],
      supportsImageInput: false,
      verified: false,
      lastUpdated: fetchedAt,
    });
  }

  if (models.length === 0) {
    return {
      ok: false,
      cacheKey,
      provider,
      providerLabel,
      adapter: 'cli',
      cliPreset: 'dsh',
      source: 'cached',
      sourceLabel: MODEL_SOURCE_LABELS.cached,
      controlMode: 'selectable',
      models: [],
      fromCache: false,
      fetchedAt: null,
      errorCode: 'discovery_failed',
      error: `未能从 DeepSeek Harness 安装包或本地配置读取 Provider「${provider}」的模型目录。`,
      suggestion: '请手动输入模型 ID，或切换 Provider 为 deepseek-account / deepseek-official。',
    };
  }

  const primarySource: ModelSource = models.some((m) => m.source === 'local_config')
    ? 'local_config'
    : 'bundled_preset';

  const authNotice =
    detected.authStatus === 'authenticated'
      ? '目录读取自本机已安装的 DeepSeek Harness 包（内置预设），实际可调用性可通过“测试当前模型”验证。'
      : '目录读取自本机安装包预设；当前未检测到 DSH 登录状态，调用前请先登录 DeepSeek Harness。';

  return {
    ok: true,
    cacheKey,
    provider,
    providerLabel,
    adapter: 'cli',
    cliPreset: 'dsh',
    source: primarySource,
    sourceLabel: MODEL_SOURCE_LABELS[primarySource],
    controlMode: 'selectable',
    models,
    fromCache: false,
    fetchedAt,
    warning: authNotice,
  };
}
