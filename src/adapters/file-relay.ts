import fs from 'node:fs';
import path from 'node:path';
import {
  createHandoffId,
  formatRelaySubmissionContent,
  getRunRelayReceiptsDir,
  getRunRelayRejectedDir,
  ingestReceiptFileIfReady,
  upsertRunHandoff,
} from '../handoff-relay';
import type { Hub } from '../hub';
import type { AgentConfig, HandoffRecord } from '../types';
import type { AdapterContext } from './api';

export async function runFileRelayAdapter(
  hub: Hub,
  agent: AgentConfig,
  prompt: string,
  ctx: AdapterContext
): Promise<{ content: string; metadata?: Record<string, unknown> }> {
  const run = hub.store.getRun(ctx.runId);
  const customBaseDir = agent.config.relayDir?.trim() || undefined;
  const receiptsDir = getRunRelayReceiptsDir(hub.store.dataDir, ctx.runId, customBaseDir);
  const rejectedDir = getRunRelayRejectedDir(hub.store.dataDir, ctx.runId, customBaseDir);
  fs.mkdirSync(receiptsDir, { recursive: true });
  fs.mkdirSync(rejectedDir, { recursive: true });

  const now = new Date().toISOString();
  const existingRunHandoff = ctx.handoffId
    ? run?.handoffs?.find((h) => h.handoffId === ctx.handoffId)
    : run?.handoffs
        ?.slice()
        .reverse()
        .find(
          (h) =>
            h.toStepId === ctx.stepId &&
            h.toAgentId === agent.id &&
            h.toAdapter === 'file_relay' &&
            ['waiting_client', 'ready', 'returned', 'working', 'submitted', 'blocked', 'quota_exhausted'].includes(h.status)
        );

  const handoffId = existingRunHandoff?.handoffId || ctx.handoffId || createHandoffId();

  // Handle startup race where client already submitted or failed before pendingTask was re-attached
  if (existingRunHandoff?.status === 'submitted') {
    if (run && run.waitingSource === 'file_relay') {
      const up = structuredClone(run);
      up.waitingSource = undefined;
      if (up.status === 'waiting_input') up.status = 'running';
      up.stateRevision = (run.stateRevision ?? 0) + 1;
      up.updatedAt = now;
      hub.store.saveRun(up);
      hub.emit('run:updated', structuredClone(up));
    }
    const content = formatRelaySubmissionContent(
      existingRunHandoff.submittedContent || existingRunHandoff.summary,
      existingRunHandoff.submittedVerdict
    );
    return {
      content,
      metadata: {
        source: 'file_relay_recovered',
        adapter: 'file_relay',
        handoffId,
        rev: existingRunHandoff.rev,
        agentId: agent.id,
        deliverablePaths: existingRunHandoff.deliverablePaths,
        deliverableDigest: existingRunHandoff.deliverableDigest,
      },
    };
  }
  if (
    existingRunHandoff?.status === 'blocked' ||
    existingRunHandoff?.status === 'quota_exhausted'
  ) {
    throw new Error(
      `${existingRunHandoff.status}: ${existingRunHandoff.summary.slice(0, 300)}`
    );
  }

  const handoff: HandoffRecord = existingRunHandoff
    ? {
        ...existingRunHandoff,
        updatedAt: existingRunHandoff.updatedAt || now,
      }
    : {
        handoffId,
        runId: ctx.runId,
        executionScopeId: run?.executionScopeId || ctx.runId,
        pipelineVersion: run?.pipelineVersion || run?.pipelineSnapshot?.pipelineVersion || 1,
        edgeKind: 'forward',
        fromStepId: ctx.fromAgentId || 'hub',
        fromStepName: ctx.fromAgentId || 'hub',
        fromAgentId: ctx.fromAgentId || 'hub',
        toStepId: ctx.stepId,
        toStepName: ctx.stepId,
        toAgentId: agent.id,
        toAdapter: 'file_relay',
        round: run?.round || 1,
        attempt: 1,
        rev: 0,
        status: 'waiting_client',
        summary: prompt.slice(0, 400),
        deliverablePaths: [],
        updatedAt: now,
      };

  if (run) {
    const latestBeforeSave = hub.store.getRun(ctx.runId) || run;
    const latestHo = latestBeforeSave.handoffs?.find((h) => h.handoffId === handoffId);
    const updatedRun = structuredClone(latestBeforeSave);
    updatedRun.waitingSource = 'file_relay';
    updatedRun.status = 'waiting_input';
    upsertRunHandoff(hub, updatedRun, latestHo || handoff, customBaseDir);
    updatedRun.stateRevision = (latestBeforeSave.stateRevision ?? 0) + 1;
    updatedRun.updatedAt = now;
    hub.store.saveRun(updatedRun);
    hub.emit('run:updated', structuredClone(updatedRun));
  }

  const { task, promise } = hub.createPendingTask({
    runId: ctx.runId,
    stepId: ctx.stepId,
    agentId: agent.id,
    adapter: 'file_relay',
    fromAgentId: ctx.fromAgentId,
    prompt,
    metadata: {
      handoffId,
      rev: handoff.rev,
      receiptsDir,
      boardFilePath: handoff.boardFilePath,
    },
    timeoutMs: ctx.timeoutMs,
    signal: ctx.signal,
  });

  const receiptFile = path.join(receiptsDir, `receipt-${handoffId}.json`);
  let settled = false;
  let polling = false;
  const pollOnce = () => {
    if (settled || polling) return;
    if (!fs.existsSync(receiptFile)) return;
    polling = true;
    try {
      ingestReceiptFileIfReady(hub, ctx.runId, handoffId, receiptFile, rejectedDir);
    } finally {
      polling = false;
    }
  };
  pollOnce();
  const pollTimer = setInterval(pollOnce, 350);
  pollTimer.unref?.();

  ctx.onLog?.(
    'info',
    `[共享文件接力] 等待「${agent.name}」签收 ${handoffId}（协作板：${handoff.boardFilePath || receiptsDir}）`
  );

  return promise
    .then((res) => {
      settled = true;
      const latest = hub.store.getRun(ctx.runId);
      if (latest && latest.waitingSource === 'file_relay') {
        const up = structuredClone(latest);
        up.waitingSource = undefined;
        if (up.status === 'waiting_input') up.status = 'running';
        up.stateRevision = (latest.stateRevision ?? 0) + 1;
        up.updatedAt = new Date().toISOString();
        hub.store.saveRun(up);
        hub.emit('run:updated', structuredClone(up));
      }
      return {
        content: res.content,
        metadata: {
          ...(res.metadata || {}),
          adapter: 'file_relay',
          handoffId,
          taskId: task.id,
        },
      };
    })
    .catch((err) => {
      settled = true;
      // Graceful Hub shutdown must preserve exact persisted handoff/waiting state on disk
      // so startup recovery can resume unclaimed handoffs or honestly fail claimed ones.
      if (hub.isShuttingDown()) {
        throw err;
      }
      const latest = hub.store.getRun(ctx.runId);
      if (latest) {
        const up = structuredClone(latest);
        const cur = (up.handoffs || []).find((h) => h.handoffId === handoffId);
        if (cur && !['submitted', 'passed', 'quota_exhausted', 'blocked'].includes(cur.status)) {
          cur.status = ctx.signal.aborted ? 'aborted' : 'blocked';
          cur.updatedAt = new Date().toISOString();
          upsertRunHandoff(hub, up, cur, customBaseDir);
        }
        if (up.waitingSource === 'file_relay') up.waitingSource = undefined;
        up.stateRevision = (latest.stateRevision ?? 0) + 1;
        up.updatedAt = new Date().toISOString();
        hub.store.saveRun(up);
        hub.emit('run:updated', structuredClone(up));
      }
      throw err;
    })
    .finally(() => {
      settled = true;
      clearInterval(pollTimer);
    });
}
