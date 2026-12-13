import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import { detectCodex } from '../detector';
import {
  MODEL_SOURCE_LABELS,
  formatReasoningEffortLabel,
  type DiscoveredModel,
  type ModelDiscoveryResult,
  type ModelSource,
  type ReasoningEffortOption,
} from './types';

function killProcessCleanly(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === 'win32') {
    try {
      execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => {
        // Ignore if already exited
      });
    } catch {
      // Ignore
    }
    return;
  }
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    // Ignore
  }
}

function parseReasoningEfforts(raw: unknown): ReasoningEffortOption[] {
  if (!Array.isArray(raw)) return [];
  const out: ReasoningEffortOption[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    let val = '';
    let desc: string | undefined;
    if (typeof item === 'string') {
      val = item.trim();
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      val = String(obj.reasoningEffort ?? obj.effort ?? obj.id ?? obj.value ?? '').trim();
      if (typeof obj.description === 'string' && obj.description.trim()) {
        desc = obj.description.trim();
      }
    }
    if (!val || seen.has(val.toLowerCase())) continue;
    seen.add(val.toLowerCase());
    out.push({
      value: val,
      label: formatReasoningEffortLabel(val),
      description: desc,
    });
  }
  return out;
}

function normalizeCodexModel(
  raw: Record<string, unknown>,
  source: ModelSource,
  fetchedAt: string
): DiscoveredModel | null {
  const id = String(raw.id ?? raw.model ?? raw.slug ?? '').trim();
  if (!id) return null;
  if (raw.hidden === true) return null;

  const displayName =
    String(raw.displayName ?? raw.display_name ?? raw.name ?? id).trim() || id;
  const description =
    typeof raw.description === 'string' && raw.description.trim()
      ? raw.description.trim()
      : undefined;
  const supportedReasoningEfforts = parseReasoningEfforts(
    raw.supportedReasoningEfforts ?? raw.supported_reasoning_levels ?? raw.reasoning_efforts
  );
  const rawDefaultEffort = raw.defaultReasoningEffort ?? raw.default_reasoning_level;
  const defaultReasoningEffort =
    typeof rawDefaultEffort === 'string' && rawDefaultEffort.trim()
      ? rawDefaultEffort.trim()
      : supportedReasoningEfforts[0]?.value ?? null;

  const rawModalities = raw.inputModalities ?? raw.input_modalities;
  const inputModalities = Array.isArray(rawModalities)
    ? rawModalities.map((v) => String(v).trim()).filter(Boolean)
    : [];

  const rawCtx = raw.contextWindow ?? raw.context_window;
  const contextWindow =
    typeof rawCtx === 'number' && Number.isFinite(rawCtx) && rawCtx > 0 ? rawCtx : null;

  let upgradeInfo: string | null = null;
  if (typeof raw.upgrade === 'string' && raw.upgrade.trim()) {
    upgradeInfo = `推荐升级至 ${raw.upgrade.trim()}`;
  } else if (raw.upgradeInfo && typeof raw.upgradeInfo === 'object') {
    const ui = raw.upgradeInfo as Record<string, unknown>;
    if (typeof ui.message === 'string' && ui.message.trim()) {
      upgradeInfo = ui.message.trim();
    } else if (typeof ui.targetModel === 'string' && ui.targetModel.trim()) {
      upgradeInfo = `推荐升级至 ${ui.targetModel.trim()}`;
    }
  }

  return {
    id,
    displayName,
    description,
    provider: 'codex',
    providerLabel: 'OpenAI Codex CLI',
    adapter: 'cli',
    cliPreset: 'codex',
    source,
    sourceLabel: MODEL_SOURCE_LABELS[source],
    controlMode: 'selectable',
    modelType: 'chat',
    isDefault: raw.isDefault === true || raw.is_default === true,
    defaultReasoningEffort,
    supportedReasoningEfforts,
    contextWindow,
    inputModalities,
    supportsImageInput: inputModalities.includes('image'),
    upgradeInfo,
    deprecated: Boolean(raw.deprecated),
    verified: false,
    lastUpdated: fetchedAt,
  };
}

async function queryCodexAppServer(
  codexExe: string,
  timeoutMs = 15_000
): Promise<Record<string, unknown>[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(codexExe, ['app-server', '--listen', 'stdio://'], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdoutBuf = '';
    let stderrBuf = '';
    let settled = false;
    let nextReqId = 2;
    let currentListReqId = -1;
    let pageCount = 0;
    const collected: Record<string, unknown>[] = [];

    const cleanup = () => {
      clearTimeout(timer);
      try {
        child.stdin.end();
      } catch {
        // Ignore
      }
      try {
        child.kill();
      } catch {
        // Ignore
      }
      killProcessCleanly(child.pid);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const succeed = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(collected);
    };

    const timer = setTimeout(() => {
      fail(new Error('Codex app-server model/list 请求超时'));
    }, timeoutMs);

    const requestPage = (cursor?: string) => {
      currentListReqId = nextReqId;
      nextReqId += 1;
      pageCount += 1;
      const params: Record<string, unknown> = {
        includeHidden: false,
        limit: 100,
      };
      if (cursor) params.cursor = cursor;
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: currentListReqId, method: 'model/list', params })}\n`,
        'utf8'
      );
    };

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(line) as Record<string, unknown>;
        } catch {
          continue;
        }
        if (msg.id === 1) {
          if (msg.error) {
            fail(new Error(`Codex app-server initialize 失败: ${JSON.stringify(msg.error)}`));
            return;
          }
          child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'initialized' })}\n`, 'utf8');
          requestPage();
        } else if (msg.id === currentListReqId) {
          if (msg.error) {
            fail(new Error(`Codex model/list 失败: ${JSON.stringify(msg.error)}`));
            return;
          }
          const result = (msg.result || {}) as Record<string, unknown>;
          const items = Array.isArray(result.data)
            ? result.data
            : Array.isArray(result.models)
              ? result.models
              : [];
          for (const item of items) {
            if (item && typeof item === 'object') {
              collected.push(item as Record<string, unknown>);
            }
          }
          const nextCursor =
            typeof result.nextCursor === 'string' && result.nextCursor.trim()
              ? result.nextCursor.trim()
              : undefined;
          if (nextCursor && pageCount < 8) {
            requestPage(nextCursor);
          } else {
            succeed();
          }
        }
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      fail(new Error(`无法启动 Codex CLI: ${err.message}`));
    });

    child.on('close', (code) => {
      if (!settled) {
        fail(
          new Error(
            `Codex app-server 提前退出 (code=${code ?? 'null'})${stderrBuf.trim() ? `: ${stderrBuf.trim().slice(0, 300)}` : ''}`
          )
        );
      }
    });

    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { clientInfo: { name: 'ai-combazation', version: '2.0.0' } },
      })}\n`,
      'utf8'
    );
  });
}

function queryCodexDebugModels(
  codexExe: string,
  bundled: boolean,
  timeoutMs = 12_000
): Promise<Record<string, unknown>[]> {
  return new Promise((resolve, reject) => {
    const args = bundled ? ['debug', 'models', '--bundled'] : ['debug', 'models'];
    execFile(
      codexExe,
      args,
      { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(stderr?.trim() || err.message));
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim()) as unknown;
          const arr = Array.isArray(parsed)
            ? parsed
            : parsed && typeof parsed === 'object'
              ? ((parsed as Record<string, unknown>).models ??
                (parsed as Record<string, unknown>).data ??
                [])
              : [];
          if (!Array.isArray(arr)) {
            reject(new Error('Codex debug models 输出格式异常'));
            return;
          }
          resolve(arr.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')));
        } catch (parseErr) {
          reject(
            new Error(
              `无法解析 Codex debug models 输出: ${parseErr instanceof Error ? parseErr.message : String(parseErr)}`
            )
          );
        }
      }
    );
  });
}

export async function discoverCodexModels(options?: {
  configuredCliPath?: string;
}): Promise<ModelDiscoveryResult> {
  const configured = options?.configuredCliPath?.trim();
  const detected = await detectCodex(configured);
  const codexExe =
    configured && !/\\WindowsApps\\/i.test(configured) && fs.existsSync(configured)
      ? configured
      : detected.executablePath;

  const cacheKey = 'cli:codex';

  if (!codexExe || !fs.existsSync(codexExe)) {
    return {
      ok: false,
      cacheKey,
      provider: 'codex',
      providerLabel: 'OpenAI Codex CLI',
      adapter: 'cli',
      cliPreset: 'codex',
      source: 'cached',
      sourceLabel: MODEL_SOURCE_LABELS.cached,
      controlMode: 'selectable',
      models: [],
      fromCache: false,
      fetchedAt: null,
      errorCode: 'client_not_installed',
      error: '未检测到可执行的 OpenAI Codex CLI。',
      suggestion: '请先安装或启动 Codex 客户端，再点击“重新检测”或手动填写模型 ID。',
    };
  }

  const fetchedAt = new Date().toISOString();
  const warnings: string[] = [];

  // 1. Primary: codex app-server --listen stdio:// JSON-RPC model/list
  try {
    const rawModels = await queryCodexAppServer(codexExe);
    const models = rawModels
      .map((item) => normalizeCodexModel(item, 'account_catalog', fetchedAt))
      .filter((m): m is DiscoveredModel => Boolean(m));
    if (models.length > 0) {
      return {
        ok: true,
        cacheKey,
        provider: 'codex',
        providerLabel: 'OpenAI Codex CLI',
        adapter: 'cli',
        cliPreset: 'codex',
        source: 'account_catalog',
        sourceLabel: MODEL_SOURCE_LABELS.account_catalog,
        controlMode: 'selectable',
        models,
        fromCache: false,
        fetchedAt,
      };
    }
    warnings.push('codex app-server 返回空模型列表，尝试降级查询。');
  } catch (err) {
    warnings.push(
      `app-server 查询失败（${err instanceof Error ? err.message : String(err)}），已自动尝试降级方案。`
    );
  }

  // 2. Fallback: codex debug models
  try {
    const rawModels = await queryCodexDebugModels(codexExe, false);
    const models = rawModels
      .map((item) => normalizeCodexModel(item, 'local_config', fetchedAt))
      .filter((m): m is DiscoveredModel => Boolean(m));
    if (models.length > 0) {
      return {
        ok: true,
        cacheKey,
        provider: 'codex',
        providerLabel: 'OpenAI Codex CLI',
        adapter: 'cli',
        cliPreset: 'codex',
        source: 'local_config',
        sourceLabel: MODEL_SOURCE_LABELS.local_config,
        controlMode: 'selectable',
        models,
        fromCache: false,
        fetchedAt,
        warning: warnings.join(' '),
      };
    }
  } catch (err) {
    warnings.push(`debug models 查询失败（${err instanceof Error ? err.message : String(err)}）。`);
  }

  // 3. Fallback: codex debug models --bundled (explicitly labeled as bundled_preset!)
  try {
    const rawModels = await queryCodexDebugModels(codexExe, true);
    const models = rawModels
      .map((item) => normalizeCodexModel(item, 'bundled_preset', fetchedAt))
      .filter((m): m is DiscoveredModel => Boolean(m));
    if (models.length > 0) {
      return {
        ok: true,
        cacheKey,
        provider: 'codex',
        providerLabel: 'OpenAI Codex CLI',
        adapter: 'cli',
        cliPreset: 'codex',
        source: 'bundled_preset',
        sourceLabel: MODEL_SOURCE_LABELS.bundled_preset,
        controlMode: 'selectable',
        models,
        fromCache: false,
        fetchedAt,
        warning: `已降级加载客户端内置预设目录（未通过当前账号权限验证）。${warnings.join(' ')}`,
      };
    }
  } catch (err) {
    warnings.push(`bundled 预设读取失败（${err instanceof Error ? err.message : String(err)}）。`);
  }

  const isAuthIssue = detected.authStatus !== 'authenticated';
  return {
    ok: false,
    cacheKey,
    provider: 'codex',
    providerLabel: 'OpenAI Codex CLI',
    adapter: 'cli',
    cliPreset: 'codex',
    source: 'cached',
    sourceLabel: MODEL_SOURCE_LABELS.cached,
    controlMode: 'selectable',
    models: [],
    fromCache: false,
    fetchedAt: null,
    errorCode: isAuthIssue ? 'client_not_logged_in' : 'discovery_failed',
    error: isAuthIssue
      ? 'Codex 客户端未登录或登录授权已失效，无法获取账号模型列表。'
      : `获取 Codex 模型列表失败：${warnings.join(' ')}`,
    suggestion: isAuthIssue
      ? '请先在 Codex 客户端完成登录，再点击“获取可用模型”。'
      : '请点击重试，或直接使用缓存模型 / 手动输入模型 ID。',
  };
}
