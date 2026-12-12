import fs from 'node:fs';
import path from 'node:path';
import type { Hub } from '../hub';
import type { AgentConfig } from '../types';
import type { AdapterContext } from './api';

export async function runFolderBridgeAdapter(
  hub: Hub,
  agent: AgentConfig,
  prompt: string,
  ctx: AdapterContext
): Promise<{ content: string; metadata?: Record<string, unknown> }> {
  const baseDir = agent.config.folderDir?.trim() || path.join(hub.store.dataDir, 'bridge-folders');
  const agentDir = path.join(baseDir, agent.id);
  const inboxDir = path.join(agentDir, 'inbox');
  const outboxDir = path.join(agentDir, 'outbox');
  fs.mkdirSync(inboxDir, { recursive: true });
  fs.mkdirSync(outboxDir, { recursive: true });

  const { task, promise } = hub.createPendingTask({
    runId: ctx.runId,
    stepId: ctx.stepId,
    agentId: agent.id,
    adapter: 'folder_bridge',
    fromAgentId: ctx.fromAgentId,
    prompt,
    systemPrompt: agent.systemPrompt,
    metadata: { inboxDir, outboxDir },
    timeoutMs: ctx.timeoutMs,
    signal: ctx.signal,
  });

  const inboxFile = path.join(inboxDir, `${task.id}.md`);
  const contentToWrite = [
    `<!-- taskId: ${task.id} | runId: ${ctx.runId} | from: ${ctx.fromAgentId} | to: ${agent.id} -->`,
    agent.systemPrompt?.trim() ? `> System: ${agent.systemPrompt.trim()}\n` : '',
    prompt,
  ]
    .filter(Boolean)
    .join('\n');

  fs.writeFileSync(inboxFile, contentToWrite, 'utf8');

  // Poll outbox for <taskId>.md or <taskId>.txt
  const candidateFiles = [
    path.join(outboxDir, `${task.id}.md`),
    path.join(outboxDir, `${task.id}.txt`),
  ];

  const pollTimer = setInterval(() => {
    for (const file of candidateFiles) {
      if (fs.existsSync(file)) {
        try {
          const text = fs.readFileSync(file, 'utf8').trim();
          if (text) {
            clearInterval(pollTimer);
            hub.submitTaskResponse(task.id, text, {
              source: 'folder_bridge',
              outboxFile: file,
            });
            return;
          }
        } catch {
          // File may still be written by external app; retry next tick
        }
      }
    }
  }, 400);
  pollTimer.unref?.();

  return promise.finally(() => {
    clearInterval(pollTimer);
  });
}
