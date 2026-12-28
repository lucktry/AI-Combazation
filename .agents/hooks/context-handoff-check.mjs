import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_CONFIG = {
  thresholdRatio: 0.8,
  defaultContextLimit: 512000,
  modelContextLimits: {
    'claude-3': 200000,
  },
  handoffFile: 'HANDOFF.md',
};

function loadConfig() {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const configPath = path.resolve(__dirname, '../handoff-config.json');
  let fileCfg = {};
  try {
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        fileCfg = parsed;
      }
    }
  } catch {
    // Fall back to defaults on invalid config
  }

  let thresholdRatio = Number(fileCfg.thresholdRatio);
  if (!Number.isFinite(thresholdRatio) || thresholdRatio <= 0 || thresholdRatio > 1) {
    thresholdRatio = DEFAULT_CONFIG.thresholdRatio;
  }
  const envThreshold = Number(process.env.AGY_AUTO_HANDOFF_THRESHOLD);
  if (Number.isFinite(envThreshold) && envThreshold > 0 && envThreshold <= 1) {
    thresholdRatio = envThreshold;
  }

  let defaultContextLimit = Number(fileCfg.defaultContextLimit);
  if (!Number.isFinite(defaultContextLimit) || defaultContextLimit <= 0) {
    defaultContextLimit = DEFAULT_CONFIG.defaultContextLimit;
  }
  const envMaxTokens = Number.parseInt(process.env.AGY_AUTO_HANDOFF_MAX_TOKENS || '', 10);
  if (Number.isFinite(envMaxTokens) && envMaxTokens > 0) {
    defaultContextLimit = envMaxTokens;
  }

  const modelContextLimits =
    fileCfg.modelContextLimits && typeof fileCfg.modelContextLimits === 'object'
      ? fileCfg.modelContextLimits
      : DEFAULT_CONFIG.modelContextLimits;

  const handoffFile =
    typeof fileCfg.handoffFile === 'string' && fileCfg.handoffFile.trim()
      ? fileCfg.handoffFile.trim()
      : DEFAULT_CONFIG.handoffFile;

  return {
    thresholdRatio,
    defaultContextLimit,
    modelContextLimits,
    handoffFile,
  };
}

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', () => resolve(''));
  });
}

function getStateFilePath(artifactDirectoryPath) {
  if (typeof artifactDirectoryPath === 'string' && artifactDirectoryPath.trim()) {
    return path.join(artifactDirectoryPath.trim(), 'scratch', '.auto_handoff_state.json');
  }
  return path.join(os.tmpdir(), 'agy-auto-handoff-state.json');
}

function readState(statePath) {
  try {
    if (fs.existsSync(statePath)) {
      const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        if (!parsed.conversations || typeof parsed.conversations !== 'object') {
          parsed.conversations = {};
        }
        return parsed;
      }
    }
  } catch {
    // Ignore corrupt state file and start fresh
  }
  return { conversations: {} };
}

function writeState(statePath, state) {
  const dir = path.dirname(statePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${statePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmpPath, statePath);
}

function findLatestPlannerResponse(transcriptPath) {
  if (!transcriptPath || typeof transcriptPath !== 'string' || !fs.existsSync(transcriptPath)) {
    return null;
  }

  let fd;
  try {
    const stat = fs.statSync(transcriptPath);
    const fileSize = stat.size;
    if (fileSize <= 0) {
      return null;
    }

    fd = fs.openSync(transcriptPath, 'r');
    const maxWindow = Math.min(fileSize, 4194304);
    let windowSize = Math.min(fileSize, 262144);

    while (true) {
      const offset = Math.max(0, fileSize - windowSize);
      const length = fileSize - offset;
      const buffer = Buffer.allocUnsafe(length);
      const bytesRead = fs.readSync(fd, buffer, 0, length, offset);
      const text = buffer.toString('utf8', 0, bytesRead);
      const lines = text.split(/\r?\n/);

      // Drop the first line when starting mid-file because it may be truncated
      if (offset > 0 && lines.length > 0) {
        lines.shift();
      }

      for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i].trim();
        if (!line) continue;
        try {
          const obj = JSON.parse(line);
          if (
            obj &&
            obj.type === 'PLANNER_RESPONSE' &&
            (Number.isFinite(Number(obj.input_tokens)) ||
              Number.isFinite(Number(obj.cache_read_tokens)))
          ) {
            return obj;
          }
        } catch {
          // Ignore malformed line and continue scanning backwards
        }
      }

      if (offset === 0 || windowSize >= maxWindow) {
        break;
      }
      windowSize = Math.min(maxWindow, windowSize * 2);
    }
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error
      }
    }
  }

  return null;
}

function resolveContextLimit(model, config) {
  const envMaxTokens = Number.parseInt(process.env.AGY_AUTO_HANDOFF_MAX_TOKENS || '', 10);
  if (Number.isFinite(envMaxTokens) && envMaxTokens > 0) {
    return envMaxTokens;
  }

  const normalizedModel = String(model || '').toLowerCase();
  if (normalizedModel && config.modelContextLimits) {
    for (const [pattern, limit] of Object.entries(config.modelContextLimits)) {
      const numericLimit = Number(limit);
      if (
        pattern &&
        Number.isFinite(numericLimit) &&
        numericLimit > 0 &&
        normalizedModel.includes(pattern.toLowerCase())
      ) {
        return numericLimit;
      }
    }
  }

  return config.defaultContextLimit;
}

async function main() {
  const raw = await readStdin();
  if (!raw || !raw.trim()) {
    console.log('{}');
    return;
  }

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    console.log('{}');
    return;
  }

  if (!payload || typeof payload !== 'object') {
    console.log('{}');
    return;
  }

  const {
    hookEventName,
    conversationId,
    transcriptPath,
    artifactDirectoryPath,
    modelName,
    terminationReason,
    continuationActive,
  } = payload;

  if (hookEventName === 'Stop') {
    if (terminationReason !== 'NO_TOOL_CALL' || continuationActive) {
      console.log('{}');
      return;
    }
  } else if (hookEventName !== 'PreInvocation') {
    console.log('{}');
    return;
  }

  const config = loadConfig();
  const statePath = getStateFilePath(artifactDirectoryPath);
  const state = readState(statePath);
  const convKey = typeof conversationId === 'string' && conversationId.trim() ? conversationId.trim() : '';

  if (convKey && state.conversations[convKey]?.triggered === true) {
    console.log('{}');
    return;
  }

  const latest = findLatestPlannerResponse(transcriptPath);
  if (!latest) {
    console.log('{}');
    return;
  }

  const inputTokens = Number.isFinite(Number(latest.input_tokens)) ? Number(latest.input_tokens) : 0;
  const cacheReadTokens = Number.isFinite(Number(latest.cache_read_tokens))
    ? Number(latest.cache_read_tokens)
    : 0;
  const usedTokens = inputTokens + cacheReadTokens;
  const activeModel = String(latest.model || modelName || '');
  const contextLimit = resolveContextLimit(activeModel, config);
  const ratio = contextLimit > 0 ? usedTokens / contextLimit : 0;

  if (!Number.isFinite(ratio) || ratio < config.thresholdRatio) {
    console.log('{}');
    return;
  }

  if (convKey) {
    const existing =
      state.conversations[convKey] && typeof state.conversations[convKey] === 'object'
        ? state.conversations[convKey]
        : {};
    state.conversations[convKey] = {
      ...existing,
      triggered: true,
      triggeredAt: new Date().toISOString(),
      hookEventName,
      usedTokens,
      contextLimit,
      ratio: Number(ratio.toFixed(4)),
      model: activeModel,
    };
    writeState(statePath, state);
  }

  const handoffFile = config.handoffFile;
  const pct = (ratio * 100).toFixed(1);
  const thresholdPct = (config.thresholdRatio * 100).toFixed(0);
  const msg = `[AUTO_HANDOFF_80_PERCENT] 当前会话上下文占用已达 ${pct}%（${usedTokens} / ${contextLimit} tokens，已达到 ${thresholdPct}% 自动交接阈值）。请严格按 GEMINI.md 规则立即执行自动交接：1) 将当前最新状态、代码变更、构建/测试结果、运行中服务与红线、未完成事项及下一步建议完整写入项目根目录 ${handoffFile}；2) 运行命令 \`node .agents/hooks/spawn-handoff-session.mjs\` 在当前项目下创建新会话并自动发送初始指令让新会话读取 ${handoffFile}；3) 向用户简短汇报已更新的 ${handoffFile} 与新会话链接，随后停止在当前旧会话继续推进任务。`;

  if (hookEventName === 'PreInvocation') {
    console.log(
      JSON.stringify({
        injectSteps: [{ systemMessage: { systemMessage: msg } }],
      })
    );
  } else {
    console.log(
      JSON.stringify({
        decision: 'continue',
        reason: msg,
      })
    );
  }
}

main().catch(() => {
  console.log('{}');
});
