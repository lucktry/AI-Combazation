import fs from 'node:fs';
import path from 'node:path';
import {
  createHandoffId,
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
  const existingRunHandoff = run?.handoffs
    ?.slice()
    .reverse()
    .find(
      (h) =>
        h.toStepId === ctx.stepId &&
        h.toAgentId === agent.id &&
        ['waiting_client', 'ready', 'returned'].includes(h.status)
    );

  const handoffId = existingRunHandoff?.handoffId || createHandoffId();
  const handoff: HandoffRecord = existingRunHandoff
    ? {
        ...existingRunHandoff,
        status: existingRunHandoff.lastContactAt ? 'ready' : 'waiting_client',
        updatedAt: now,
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
    const updatedRun = structuredClone(run);
    updatedRun.waitingSource = 'file_relay';
    updatedRun.status = 'waiting_input';
    upsertRunHandoff(hub, updatedRun, handoff, customBaseDir);
    updatedRun.stateRevision = (run.stateRevision ?? 0) + 1;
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
  const pollTimer = setInterval(() => {
    if (fs.existsSync(receiptFile)) {
      ingestReceiptFileIfReady(hub, ctx.runId, handoffId, receiptFile, rejectedDir);
    }
  }, 350);
  pollTimer.unref?.();

  ctx.onLog?.(
    'info',
    `[共享文件接力] 等待「${agent.name}」签收 ${handoffId}（协作板：${handoff.boardFilePath || receiptsDir}）`
  );

  return promise
    .then((res) => {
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
      clearInterval(pollTimer);
    });
}
