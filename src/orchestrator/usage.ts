import os from 'node:os';
import type { Hub } from '../hub';
import { redactSecrets } from '../model-discovery';
import type { AgentConfig, PipelineConfig, RunRecord } from '../types';

interface ModelPricePer1M {
  input: number;
  output: number;
}

const REFERENCE_PRICES: Array<{ match: RegExp; price: ModelPricePer1M }> = [
  { match: /opus/i, price: { input: 15, output: 75 } },
  { match: /sonnet/i, price: { input: 3, output: 15 } },
  { match: /haiku/i, price: { input: 0.8, output: 4 } },
  { match: /gpt-4\.1-mini|gpt-4o-mini/i, price: { input: 0.15, output: 0.6 } },
  { match: /gpt-4\.1|gpt-4o/i, price: { input: 2.5, output: 10 } },
  { match: /o3-mini|o4-mini/i, price: { input: 1.1, output: 4.4 } },
  { match: /gemini.*flash/i, price: { input: 0.15, output: 0.6 } },
  { match: /gemini.*pro/i, price: { input: 1.25, output: 10 } },
  { match: /deepseek-reasoner|r1/i, price: { input: 0.55, output: 2.19 } },
  { match: /deepseek/i, price: { input: 0.27, output: 1.1 } },
];

function estimateCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
  isApiAdapter: boolean
): number {
  if (!isApiAdapter) return 0;
  const hit = REFERENCE_PRICES.find((p) => p.match.test(model));
  if (!hit) return 0;
  const cost =
    (Math.max(0, inputTokens) / 1_000_000) * hit.price.input +
    (Math.max(0, outputTokens) / 1_000_000) * hit.price.output;
  return Number(cost.toFixed(6));
}

export interface ObservabilityUsageReport {
  generatedAt: string;
  totals: {
    totalRuns: number;
    completedRuns: number;
    failedRuns: number;
    reviewFailedRuns: number;
    runningRuns: number;
    cancelledRuns: number;
    successRate: number;
    avgDurationMs: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
  };
  costDisclaimer: string;
  byAgent: Array<{
    agentId: string;
    agentName: string;
    adapter: string;
    messages: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
  }>;
  byModel: Array<{
    model: string;
    calls: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
  }>;
  byPipeline: Array<{
    pipelineId: string;
    pipelineName: string;
    runs: number;
    completed: number;
    failed: number;
    totalTokens: number;
  }>;
}

export function aggregateObservabilityUsage(
  runs: RunRecord[],
  agents: AgentConfig[],
  pipelines: PipelineConfig[]
): ObservabilityUsageReport {
  const agentMap = new Map(agents.map((a) => [a.id, a]));
  const pipelineMap = new Map(pipelines.map((p) => [p.id, p]));

  let completedRuns = 0;
  let failedRuns = 0;
  let reviewFailedRuns = 0;
  let runningRuns = 0;
  let cancelledRuns = 0;
  let durationSum = 0;
  let durationCount = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalTokens = 0;
  let estimatedCostUsd = 0;

  const byAgent = new Map<
    string,
    {
      agentId: string;
      agentName: string;
      adapter: string;
      messages: number;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      estimatedCostUsd: number;
    }
  >();

  const byModel = new Map<
    string,
    {
      model: string;
      calls: number;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      estimatedCostUsd: number;
    }
  >();

  const byPipeline = new Map<
    string,
    {
      pipelineId: string;
      pipelineName: string;
      runs: number;
      completed: number;
      failed: number;
      totalTokens: number;
    }
  >();

  for (const run of runs) {
    if (run.deletedAt) continue;

    if (run.status === 'completed') completedRuns += 1;
    else if (run.status === 'failed') failedRuns += 1;
    else if (run.status === 'review_failed') reviewFailedRuns += 1;
    else if (run.status === 'running' || run.status === 'waiting_input' || run.status === 'paused') {
      runningRuns += 1;
    } else if (run.status === 'aborted') {
      cancelledRuns += 1;
    }

    if (
      run.createdAt &&
      run.updatedAt &&
      ['completed', 'failed', 'review_failed', 'aborted'].includes(run.status)
    ) {
      const ms = Date.parse(run.updatedAt) - Date.parse(run.createdAt);
      if (Number.isFinite(ms) && ms >= 0) {
        durationSum += ms;
        durationCount += 1;
      }
    }

    const pEntry = byPipeline.get(run.pipelineId) ?? {
      pipelineId: run.pipelineId,
      pipelineName: pipelineMap.get(run.pipelineId)?.name || run.pipelineName || run.pipelineId,
      runs: 0,
      completed: 0,
      failed: 0,
      totalTokens: 0,
    };
    pEntry.runs += 1;
    if (run.status === 'completed') pEntry.completed += 1;
    if (run.status === 'failed' || run.status === 'review_failed') pEntry.failed += 1;

    for (const msg of run.messages || []) {
      const agentId = msg.fromAgentId || 'unknown';
      if (agentId === 'user' || agentId === 'system') continue;
      const agent = agentMap.get(agentId);
      const isApi = agent?.adapter === 'api';
      const rawUsage = msg.metadata?.usage;
      const usage =
        rawUsage && typeof rawUsage === 'object'
          ? (rawUsage as { inputTokens?: number; outputTokens?: number; totalTokens?: number })
          : undefined;
      const inp = Number.isFinite(Number(usage?.inputTokens)) ? Math.max(0, Number(usage?.inputTokens)) : 0;
      const out = Number.isFinite(Number(usage?.outputTokens)) ? Math.max(0, Number(usage?.outputTokens)) : 0;
      const tot = Number.isFinite(Number(usage?.totalTokens))
        ? Math.max(0, Number(usage?.totalTokens))
        : inp + out;
      const model =
        String(msg.metadata?.model || agent?.config?.cliModel || agent?.config?.model || 'unknown');
      const cost = estimateCostUsd(model, inp, out, Boolean(isApi));

      totalInputTokens += inp;
      totalOutputTokens += out;
      totalTokens += tot;
      estimatedCostUsd += cost;
      pEntry.totalTokens += tot;

      const aEntry = byAgent.get(agentId) ?? {
        agentId,
        agentName: agent?.name || agentId,
        adapter: agent?.adapter || 'unknown',
        messages: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
      };
      aEntry.messages += 1;
      aEntry.inputTokens += inp;
      aEntry.outputTokens += out;
      aEntry.totalTokens += tot;
      aEntry.estimatedCostUsd = Number((aEntry.estimatedCostUsd + cost).toFixed(6));
      byAgent.set(agentId, aEntry);

      const mEntry = byModel.get(model) ?? {
        model,
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
      };
      mEntry.calls += 1;
      mEntry.inputTokens += inp;
      mEntry.outputTokens += out;
      mEntry.totalTokens += tot;
      mEntry.estimatedCostUsd = Number((mEntry.estimatedCostUsd + cost).toFixed(6));
      byModel.set(model, mEntry);
    }

    byPipeline.set(run.pipelineId, pEntry);
  }

  const finishedCount = completedRuns + failedRuns + reviewFailedRuns;
  const activeRunsTotal = runs.filter((r) => !r.deletedAt).length;

  return {
    generatedAt: new Date().toISOString(),
    totals: {
      totalRuns: activeRunsTotal,
      completedRuns,
      failedRuns,
      reviewFailedRuns,
      runningRuns,
      cancelledRuns,
      successRate: finishedCount > 0 ? Number((completedRuns / finishedCount).toFixed(4)) : 0,
      avgDurationMs: durationCount > 0 ? Math.round(durationSum / durationCount) : 0,
      totalInputTokens,
      totalOutputTokens,
      totalTokens,
      estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)),
    },
    costDisclaimer: '费用为按公开参考单价计算的近似估算（仅针对 API 通道），本地/订阅 CLI 计为 $0，实际账单以各厂商控制台为准。',
    byAgent: Array.from(byAgent.values()).sort((a, b) => b.totalTokens - a.totalTokens),
    byModel: Array.from(byModel.values()).sort((a, b) => b.totalTokens - a.totalTokens),
    byPipeline: Array.from(byPipeline.values()).sort((a, b) => b.runs - a.runs),
  };
}

function scrubHomeDir(text: string): string {
  const home = os.homedir();
  if (!home || home.length < 3) return text;
  const escaped = home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(escaped, 'gi'), '<HOME>');
}

export function buildRedactedDiagnosticsBundle(hub: Hub): Record<string, unknown> {
  const agents = hub.store.listAgents();
  const knownSecrets = agents
    .map((a) => a.config.apiKey)
    .filter((k): k is string => Boolean(k && k.trim()));
  for (const p of hub.modelDiscovery.registry.listProviders(false)) {
    if (p.apiKey && p.apiKey.trim()) {
      knownSecrets.push(p.apiKey);
    }
  }

  const sanitizeText = (raw: unknown): string => {
    const str = String(raw ?? '');
    return scrubHomeDir(redactSecrets(str, knownSecrets));
  };

  const runs = hub.store.listRuns().filter((r) => !r.deletedAt);
  const recentFailures = runs
    .filter((r) => r.status === 'failed' || r.status === 'review_failed' || Boolean(r.error))
    .slice(0, 10)
    .map((r) => ({
      id: r.id,
      status: r.status,
      pipelineId: r.pipelineId,
      round: r.round,
      createdAt: r.createdAt,
      error: r.error ? sanitizeText(r.error).slice(0, 400) : undefined,
      failureCategory: r.errorInfo?.category,
    }));

  const statusCounts: Record<string, number> = {};
  for (const r of runs) {
    statusCounts[r.status] = (statusCounts[r.status] || 0) + 1;
  }

  return {
    generatedAt: new Date().toISOString(),
    appVersion: '2.0.0',
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    vaultScheme: hub.store.vault.scheme,
    agentCount: agents.length,
    agents: agents.map((a) => ({
      id: a.id,
      name: a.name,
      adapter: a.adapter,
      role: a.role,
      apiFormat: a.config.apiFormat,
      cliPreset: a.config.cliPreset,
      hasApiKey: Boolean(a.config.apiKey?.trim() || a.config.apiKeyRef),
      allowWorkspaceWrite: Boolean(a.config.allowWorkspaceWrite),
    })),
    pipelineCount: hub.store.listPipelines().length,
    projectCount: hub.store.listProjects().length,
    runSummary: {
      total: runs.length,
      byStatus: statusCounts,
    },
    detectedClients: hub.getDetectedClients().map((c) => ({
      id: c.id,
      name: c.name,
      installed: c.installed,
      authStatus: c.authStatus,
      version: c.version,
      detail: sanitizeText(c.detail).slice(0, 200),
    })),
    recentFailures,
  };
}
