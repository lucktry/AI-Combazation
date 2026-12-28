import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  detectClaudeCli,
  detectCodex,
  detectDeepSeekHarness,
  detectNodeExecutable,
} from '../detector';
import { buildMinimalSubprocessEnv } from '../env-sanitize';
import type { AgentConfig, CodexSandboxMode } from '../types';
import type { AdapterContext } from './api';

function killProcessTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === 'win32') {
    try {
      execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => {
        // Ignore errors if already exited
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

interface ProcessRunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

async function spawnAndStream(params: {
  command: string;
  args: string[];
  cwd: string;
  stdinText?: string;
  timeoutMs: number;
  signal: AbortSignal;
  cliPreset?: string;
  extraEnv?: Record<string, string>;
  onProgress?: AdapterContext['onProgress'];
  onStdoutLine?: (line: string) => void;
  onStderrLine?: (line: string) => void;
}): Promise<ProcessRunResult> {
  return new Promise((resolve, reject) => {
    const startMs = Date.now();
    let firstOutSeen = false;
    let lastEmitMs = 0;
    const waitTimer = params.onProgress
      ? setInterval(() => {
          if (firstOutSeen) return;
          const waited = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
          params.onProgress?.({
            phase: 'waiting_first_token',
            streaming: true,
            lastEventText: `CLI 任务运行中，等待首个输出（已等待 ${waited} 秒）`,
          });
        }, 2000)
      : undefined;
    waitTimer?.unref?.();

    params.onProgress?.({
      phase: 'waiting_first_token',
      streaming: true,
      lastEventText: `CLI 任务已启动（${path.basename(params.command)}），等待输出...`,
    });

    const child = spawn(params.command, params.args, {
      cwd: params.cwd,
      env: buildMinimalSubprocessEnv({
        purpose: 'cli',
        cliPreset: params.cliPreset,
        extraEnv: params.extraEnv,
      }),
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let outBuf = '';
    let errBuf = '';
    let settled = false;

    const flushLines = (buf: string, isFinal: boolean, cb?: (line: string) => void): string => {
      if (!cb) return '';
      const parts = buf.split(/\r?\n/);
      const remainder = isFinal ? '' : parts.pop() ?? '';
      for (const line of parts) {
        if (line.trim()) cb(line);
      }
      if (isFinal && remainder.trim()) cb(remainder);
      return remainder;
    };

    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (waitTimer) clearInterval(waitTimer);
      params.signal.removeEventListener('abort', onAbort);
      reject(err);
    };

    const timer = setTimeout(() => {
      killProcessTree(child.pid);
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore
      }
      finishErr(
        new Error(
          `CLI command "${path.basename(params.command)}" timed out after ${Math.round(params.timeoutMs / 1000)}s`
        )
      );
    }, params.timeoutMs);

    const onAbort = () => {
      killProcessTree(child.pid);
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore
      }
      finishErr(new Error('CLI execution aborted'));
    };

    if (params.signal.aborted) {
      onAbort();
      return;
    }
    params.signal.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stdout += text;
      if (params.onProgress && text.trim()) {
        if (!firstOutSeen) {
          firstOutSeen = true;
          if (waitTimer) clearInterval(waitTimer);
        }
        const nowMs = Date.now();
        if (nowMs - lastEmitMs >= 150) {
          lastEmitMs = nowMs;
          const tail = stdout.length > 1000 ? `…${stdout.slice(-1000)}` : stdout;
          params.onProgress({
            phase: 'streaming',
            streaming: true,
            lastEventText: `CLI 正在输出（${stdout.length} 字符）`,
            answerPreview: tail,
          });
        }
      }
      outBuf = flushLines(outBuf + text, false, params.onStdoutLine);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderr += text;
      errBuf = flushLines(errBuf + text, false, params.onStderrLine);
    });

    child.on('error', (err) => {
      finishErr(new Error(`Failed to spawn "${params.command}": ${err.message}`));
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (waitTimer) clearInterval(waitTimer);
      params.signal.removeEventListener('abort', onAbort);
      flushLines(outBuf, true, params.onStdoutLine);
      flushLines(errBuf, true, params.onStderrLine);
      if (code === 0 && params.onProgress) {
        params.onProgress({
          phase: 'completed',
          streaming: true,
          lastEventText: `CLI 执行完成（${stdout.length} 字符）`,
        });
      }
      resolve({ code, stdout, stderr });
    });

    if (params.stdinText !== undefined) {
      child.stdin.write(params.stdinText, 'utf8');
    }
    child.stdin.end();
  });
}

function formatPromptWithSystem(agent: AgentConfig, prompt: string): string {
  const sys = agent.systemPrompt?.trim();
  return sys ? `${sys}\n\n${prompt}` : prompt;
}

function resolveCliCwd(agent: AgentConfig, ctx: AdapterContext): string {
  const explicit = ctx.workspaceDir?.trim() || agent.config.cliCwd?.trim();
  if (explicit) return explicit;
  const currentCwd = path.resolve(process.cwd());
  const execDir = path.resolve(path.dirname(process.execPath));
  if (
    process.env.AI_COMBAZATION_SEA === '1' ||
    currentCwd.toLowerCase() === execDir.toLowerCase()
  ) {
    const autoDir = path.join(os.homedir(), '.ai-combazation', 'workspaces', ctx.runId || 'default');
    fs.mkdirSync(autoDir, { recursive: true });
    return autoDir;
  }
  return currentCwd;
}

async function runDshCli(
  agent: AgentConfig,
  prompt: string,
  ctx: AdapterContext
): Promise<{ content: string; metadata?: Record<string, unknown> }> {
  const detected = await detectDeepSeekHarness();
  const nodeExe =
    agent.config.nodePath?.trim() && fs.existsSync(agent.config.nodePath.trim())
      ? agent.config.nodePath.trim()
      : detected.nodePath || (await detectNodeExecutable());
  const dshBin =
    agent.config.dshBinPath?.trim() && fs.existsSync(agent.config.dshBinPath.trim())
      ? agent.config.dshBinPath.trim()
      : detected.entryPath;

  if (!nodeExe || !dshBin) {
    throw new Error('未检测到有效的 Node.js 或 DeepSeek Harness CLI (dsh/lib/bin.js)');
  }

  const cwd = resolveCliCwd(agent, ctx);
  const timeoutMs =
    ctx.timeoutOverrideMs && ctx.timeoutOverrideMs > 0
      ? ctx.timeoutOverrideMs
      : (agent.config.cliTimeoutSec ?? 900) * 1000 || ctx.timeoutMs;
  const useJson = agent.config.cliUseJsonEvents !== false;
  const provider = agent.config.dshProvider?.trim() || detected.defaultProvider || 'deepseek-account';
  const model = agent.config.cliModel?.trim() || detected.defaultModel || 'deepseek-flash';
  const reasoningEffort =
    agent.config.dshReasoningEffort?.trim() || agent.config.reasoningEffort?.trim() || 'high';
  const sessionId =
    ctx.freshSession === true
      ? undefined
      : agent.config.cliReuseSession && ctx.sessionId?.trim()
        ? ctx.sessionId.trim()
        : agent.config.cliSessionId?.trim();

  const tmpPatch = path.join(
    os.tmpdir(),
    `comb-dsh-patch-${crypto.randomBytes(4).toString('hex')}.yml`
  );
  const patchYaml = [
    '- id: agent-default-model',
    '  config:',
    `    provider: ${JSON.stringify(provider)}`,
    `    model: ${JSON.stringify(model)}`,
    `    reasoningEffort: ${JSON.stringify(reasoningEffort)}`,
  ].join('\n');
  fs.writeFileSync(tmpPatch, patchYaml, 'utf8');

  const args = [dshBin, '--profile', 'headless', '--patch', tmpPatch];
  if (sessionId) {
    args.push('--session-id', sessionId);
  }
  if (useJson) {
    args.push('--json');
  }
  args.push('-');

  ctx.onLog?.(
    'info',
    `[dsh] 启动: ${path.basename(nodeExe)} dsh --profile headless${useJson ? ' --json' : ''} - (cwd=${cwd}, provider=${provider}, model=${model})`
  );

  let capturedSessionId = sessionId;
  let finalJsonText = '';
  const textChunks: string[] = [];
  let jsonErrorMsg = '';
  let capturedUsage: { inputTokens?: number; outputTokens?: number; totalTokens?: number } | undefined;

  try {
    const res = await spawnAndStream({
      command: nodeExe,
      args,
      cwd,
      stdinText: formatPromptWithSystem(agent, prompt),
      timeoutMs,
      signal: ctx.signal,
      cliPreset: 'dsh',
      onProgress: ctx.onProgress,
      onStdoutLine: (line) => {
        if (!useJson) {
          ctx.onLog?.('stdout', line);
          return;
        }
        try {
          const ev = JSON.parse(line) as Record<string, unknown>;
          const evType = String(ev.type || '');
          if (ev.usage && typeof ev.usage === 'object') {
            const u = ev.usage as Record<string, unknown>;
            const inp = Number(u.input_tokens ?? u.prompt_tokens ?? NaN);
            const outp = Number(u.output_tokens ?? u.completion_tokens ?? NaN);
            const tot = Number(
              u.total_tokens ?? (Number.isFinite(inp) && Number.isFinite(outp) ? inp + outp : NaN)
            );
            if (Number.isFinite(inp) || Number.isFinite(outp) || Number.isFinite(tot)) {
              capturedUsage = {
                inputTokens: Number.isFinite(inp) ? inp : undefined,
                outputTokens: Number.isFinite(outp) ? outp : undefined,
                totalTokens: Number.isFinite(tot) ? tot : undefined,
              };
            }
          }
          if (evType === 'session' && typeof ev.sessionId === 'string') {
            capturedSessionId = ev.sessionId;
            ctx.onLog?.('event', `[dsh] session=${ev.sessionId}`);
          } else if (evType === 'tool_call') {
            ctx.onLog?.('event', `[dsh] 调用工具: ${String(ev.tool || 'unknown')}`);
          } else if (evType === 'tool_result') {
            ctx.onLog?.('event', `[dsh] 工具完成: ${String(ev.status || '')}`);
          } else if (evType === 'text' && typeof ev.text === 'string') {
            textChunks.push(ev.text);
          } else if (evType === 'final' && typeof ev.text === 'string') {
            finalJsonText = ev.text;
          } else if (evType === 'error' && typeof ev.message === 'string') {
            jsonErrorMsg = ev.message;
            ctx.onLog?.('stderr', `[dsh error] ${ev.message}`);
          }
        } catch {
          ctx.onLog?.('stdout', line);
        }
      },
      onStderrLine: (line) => {
        ctx.onLog?.('stderr', line);
      },
    });

    if (res.code !== 0) {
      const detail = jsonErrorMsg || res.stderr.trim() || res.stdout.trim();
      throw new Error(
        `DeepSeek Harness CLI exited with code ${res.code}${detail ? `: ${detail.slice(0, 800)}` : ''}`
      );
    }

    const content =
      finalJsonText.trim() || textChunks.join('\n').trim() || res.stdout.trim() || res.stderr.trim();
    if (!content) {
      throw new Error('DeepSeek Harness CLI returned empty output');
    }

    const authSource =
      provider === 'deepseek-account'
        ? 'DeepSeek 桌面账号登录授权 (.dsh/.credentials.yaml)'
        : 'DeepSeek API Key';
    const billingSource =
      provider === 'deepseek-account'
        ? 'DeepSeek 官方账号配额 (deepseek-account)'
        : 'DeepSeek 官方 API 计费 (deepseek-official)';

    return {
      content,
      metadata: {
        adapter: 'cli',
        cliPreset: 'dsh',
        executablePath: nodeExe,
        entryPath: dshBin,
        cwd,
        model,
        reasoningEffort,
        provider,
        authSource,
        billingSource,
        sessionId: capturedSessionId,
        usage: capturedUsage,
        exitCode: res.code,
      },
    };
  } finally {
    try {
      fs.unlinkSync(tmpPatch);
    } catch {
      // Ignore cleanup errors
    }
  }
}

async function runCodexCli(
  agent: AgentConfig,
  prompt: string,
  ctx: AdapterContext
): Promise<{ content: string; metadata?: Record<string, unknown> }> {
  const configuredPath = agent.config.cliCommand?.trim();
  const detected = await detectCodex(configuredPath);
  const codexExe =
    configuredPath && !/\\WindowsApps\\/i.test(configuredPath) && fs.existsSync(configuredPath)
      ? configuredPath
      : detected.executablePath;

  if (!codexExe) {
    throw new Error('未检测到可执行的 Codex CLI，请先安装或打开 Codex 客户端。');
  }

  const cwd = resolveCliCwd(agent, ctx);
  const timeoutMs =
    ctx.timeoutOverrideMs && ctx.timeoutOverrideMs > 0
      ? ctx.timeoutOverrideMs
      : (agent.config.cliTimeoutSec ?? 900) * 1000 || ctx.timeoutMs;
  const useJson = agent.config.cliUseJsonEvents !== false;
  const forceReadOnly =
    ctx.forceReadOnly === true ||
    ctx.stepId === 'readonly-review' ||
    ctx.stepType === 'audit';
  const sandbox: CodexSandboxMode = forceReadOnly
    ? 'read-only'
    : ctx.temporaryWriteAccess === true
      ? 'workspace-write'
      : agent.config.codexSandbox || 'workspace-write';
  const model = agent.config.cliModel?.trim() || detected.defaultModel || '';
  const reasoningEffort =
    agent.config.codexReasoningEffort?.trim() || agent.config.reasoningEffort?.trim() || '';
  const sessionId =
    ctx.freshSession === true || ctx.temporaryWriteAccess === true
      ? undefined
      : agent.config.cliReuseSession && ctx.sessionId?.trim()
        ? ctx.sessionId.trim()
        : agent.config.cliSessionId?.trim();

  const lastMsgFile = path.join(
    os.tmpdir(),
    `comb-codex-last-${crypto.randomBytes(4).toString('hex')}.txt`
  );

  const args: string[] = sessionId ? ['exec', 'resume', sessionId] : ['exec', '-s', sandbox];
  if (model) {
    args.push('-m', model);
  }
  if (reasoningEffort) {
    args.push('-c', `model_reasoning_effort=${reasoningEffort}`);
  }
  if (!sessionId) {
    args.push('-C', cwd);
  }
  args.push('--skip-git-repo-check');
  if (useJson) {
    args.push('--json');
  }
  args.push('-o', lastMsgFile, '-');

  ctx.onLog?.(
    'info',
    `[codex] 启动: ${path.basename(codexExe)} ${sessionId ? 'exec resume' : `exec -s ${sandbox}`}${model ? ` -m ${model}` : ''}${reasoningEffort ? ` (reasoning=${reasoningEffort})` : ''} (cwd=${cwd})`
  );

  let capturedSessionId = sessionId;
  let lastAgentMsg = '';
  let jsonErrorMsg = '';
  let capturedUsage: { inputTokens?: number; outputTokens?: number; totalTokens?: number } | undefined;

  try {
    const res = await spawnAndStream({
      command: codexExe,
      args,
      cwd,
      stdinText: formatPromptWithSystem(agent, prompt),
      timeoutMs,
      signal: ctx.signal,
      cliPreset: 'codex',
      onProgress: ctx.onProgress,
      onStdoutLine: (line) => {
        if (!useJson) {
          ctx.onLog?.('stdout', line);
          return;
        }
        try {
          const ev = JSON.parse(line) as Record<string, unknown>;
          const evType = String(ev.type || '');
          if (evType === 'turn.completed' && ev.usage && typeof ev.usage === 'object') {
            const u = ev.usage as Record<string, unknown>;
            const inp = Number(u.input_tokens ?? NaN);
            const outp = Number(u.output_tokens ?? NaN);
            const tot =
              Number.isFinite(inp) && Number.isFinite(outp)
                ? inp + outp
                : Number(u.total_tokens ?? NaN);
            if (Number.isFinite(inp) || Number.isFinite(outp) || Number.isFinite(tot)) {
              capturedUsage = {
                inputTokens: Number.isFinite(inp) ? inp : undefined,
                outputTokens: Number.isFinite(outp) ? outp : undefined,
                totalTokens: Number.isFinite(tot) ? tot : undefined,
              };
            }
          }
          if (evType === 'thread.started' && typeof ev.thread_id === 'string') {
            capturedSessionId = ev.thread_id;
            ctx.onLog?.('event', `[codex] thread_id=${ev.thread_id}`);
          } else if (evType === 'item.completed' && ev.item && typeof ev.item === 'object') {
            const item = ev.item as Record<string, unknown>;
            if (item.type === 'agent_message' && typeof item.text === 'string') {
              lastAgentMsg = item.text;
            } else if (item.type === 'command_execution') {
              ctx.onLog?.(
                'event',
                `[codex] 命令检查: ${String(item.command || '').slice(0, 120)} (exit=${String(item.exit_code ?? '')})`
              );
            } else if (item.type === 'reasoning' && typeof item.text === 'string') {
              ctx.onLog?.('event', `[codex] 推理: ${item.text.slice(0, 160)}`);
            }
          } else if (evType === 'error' || evType === 'turn.failed') {
            const msg =
              typeof ev.message === 'string'
                ? ev.message
                : typeof (ev.error as Record<string, unknown> | undefined)?.message === 'string'
                  ? String((ev.error as Record<string, unknown>).message)
                  : line;
            jsonErrorMsg = msg;
            ctx.onLog?.('stderr', `[codex error] ${msg}`);
          }
        } catch {
          ctx.onLog?.('stdout', line);
        }
      },
      onStderrLine: (line) => {
        ctx.onLog?.('stderr', line);
      },
    });

    let fileMsg = '';
    if (fs.existsSync(lastMsgFile)) {
      fileMsg = fs.readFileSync(lastMsgFile, 'utf8').trim();
    }

    if (res.code !== 0) {
      const detail = jsonErrorMsg || res.stderr.trim() || fileMsg || res.stdout.trim();
      throw new Error(
        `Codex CLI exited with code ${res.code}${detail ? `: ${detail.slice(0, 800)}` : ''}`
      );
    }

    const content = fileMsg || lastAgentMsg.trim() || res.stdout.trim() || res.stderr.trim();
    if (!content) {
      throw new Error('Codex CLI returned empty output');
    }

    return {
      content,
      metadata: {
        adapter: 'cli',
        cliPreset: 'codex',
        executablePath: codexExe,
        cwd,
        sandbox,
        model: model || detected.defaultModel || 'codex-default',
        reasoningEffort: reasoningEffort || undefined,
        authSource: detected.authMethod || 'ChatGPT 登录授权',
        billingSource: detected.billingSource || 'ChatGPT 订阅额度',
        sessionId: capturedSessionId,
        usage: capturedUsage,
        exitCode: res.code,
      },
    };
  } finally {
    try {
      fs.unlinkSync(lastMsgFile);
    } catch {
      // Ignore cleanup errors
    }
  }
}

async function runGenericCli(
  agent: AgentConfig,
  prompt: string,
  ctx: AdapterContext
): Promise<{ content: string; metadata?: Record<string, unknown> }> {
  const command = agent.config.cliCommand?.trim();
  if (!command) {
    throw new Error(`Agent "${agent.name}" has no CLI command configured`);
  }

  const inputMode = agent.config.cliInputMode ?? 'stdin';
  const rawArgs = Array.isArray(agent.config.cliArgs) ? agent.config.cliArgs : [];
  const fullPrompt = formatPromptWithSystem(agent, prompt);

  const args = rawArgs.map((arg) =>
    arg === '{{prompt}}' ? fullPrompt : arg.replaceAll('{{prompt}}', fullPrompt)
  );
  if (inputMode === 'arg' && !rawArgs.some((a) => a.includes('{{prompt}}'))) {
    args.push(fullPrompt);
  }

  const cwd = ctx.workspaceDir?.trim() || agent.config.cliCwd?.trim() || process.cwd();
  const timeoutMs =
    ctx.timeoutOverrideMs && ctx.timeoutOverrideMs > 0
      ? ctx.timeoutOverrideMs
      : (agent.config.cliTimeoutSec ?? 180) * 1000 || ctx.timeoutMs;

  ctx.onLog?.('info', `[cli] 启动: ${command} ${args.join(' ')} (cwd=${cwd})`);
  const effectiveModel = agent.config.cliModel?.trim() || agent.config.model?.trim() || '';
  const effectiveEffort =
    agent.config.reasoningEffort?.trim() ||
    agent.config.codexReasoningEffort?.trim() ||
    agent.config.dshReasoningEffort?.trim() ||
    '';
  const extraEnv: Record<string, string> = {};
  if (effectiveModel) extraEnv.AI_COMBAZATION_MODEL = effectiveModel;
  if (effectiveEffort) extraEnv.AI_COMBAZATION_REASONING_EFFORT = effectiveEffort;

  const res = await spawnAndStream({
    command,
    args,
    cwd,
    stdinText: inputMode === 'stdin' ? fullPrompt : undefined,
    timeoutMs,
    signal: ctx.signal,
    cliPreset: 'generic',
    onProgress: ctx.onProgress,
    extraEnv: Object.keys(extraEnv).length > 0 ? extraEnv : undefined,
    onStdoutLine: (line) => ctx.onLog?.('stdout', line),
    onStderrLine: (line) => ctx.onLog?.('stderr', line),
  });

  if (res.code !== 0) {
    throw new Error(
      `CLI "${command}" exited with code ${res.code}${res.stderr.trim() ? `: ${res.stderr.trim().slice(0, 600)}` : ''}`
    );
  }

  const result = res.stdout.trim() || res.stderr.trim();
  return {
    content: result || '(CLI exited 0 with empty output)',
    metadata: {
      adapter: 'cli',
      cliPreset: 'generic',
      executablePath: command,
      cwd,
      model: effectiveModel || 'custom-cli',
      reasoningEffort: effectiveEffort || undefined,
      authSource: '本地命令环境',
      billingSource: '本地 CLI 配置',
      exitCode: res.code,
    },
  };
}

async function runClaudeCli(
  agent: AgentConfig,
  prompt: string,
  ctx: AdapterContext
): Promise<{ content: string; metadata?: Record<string, unknown> }> {
  const detected = await detectClaudeCli(agent.config.cliCommand);
  const claudeExe =
    agent.config.cliCommand?.trim() && fs.existsSync(agent.config.cliCommand.trim())
      ? agent.config.cliCommand.trim()
      : agent.config.cliCommand?.trim() || detected.executablePath;

  if (!claudeExe) {
    throw new Error(
      '未检测到本机 Claude Code CLI (claude)。请先执行 npm install -g @anthropic-ai/claude-code 并自行登录，或在高级设置中填写可执行路径。'
    );
  }

  const cwd = resolveCliCwd(agent, ctx);
  const timeoutMs =
    ctx.timeoutOverrideMs && ctx.timeoutOverrideMs > 0
      ? ctx.timeoutOverrideMs
      : (agent.config.cliTimeoutSec ?? 900) * 1000 || ctx.timeoutMs;
  const rawArgs = Array.isArray(agent.config.cliArgs) ? agent.config.cliArgs : [];
  const model = agent.config.cliModel?.trim() || agent.config.model?.trim() || '';
  const permMode = ctx.forceReadOnly
    ? 'plan'
    : ctx.temporaryWriteAccess
      ? 'acceptEdits'
      : agent.config.claudePermissionMode || 'default';

  // If user/test provides custom cliArgs (e.g. mock Node CLI), prepend them cleanly before print flags
  const args: string[] = [...rawArgs, '-p', '--output-format', 'json'];
  if (model) {
    args.push('--model', model);
  }
  if (permMode) {
    args.push('--permission-mode', permMode);
  }
  if (agent.systemPrompt?.trim()) {
    args.push('--append-system-prompt', agent.systemPrompt.trim());
  }
  const sessionId =
    ctx.freshSession === true
      ? undefined
      : agent.config.cliReuseSession && ctx.sessionId?.trim()
        ? ctx.sessionId.trim()
        : agent.config.cliSessionId?.trim();
  if (sessionId) {
    args.push('--resume', sessionId);
  }

  // Strictly keep CLI auth separate from unrelated Hub secrets and API keys
  const cleanEnv = buildMinimalSubprocessEnv({
    purpose: 'cli',
    cliPreset: 'claude',
  });

  ctx.onLog?.(
    'info',
    `[claude] 启动: ${path.basename(claudeExe)} -p --output-format json --permission-mode ${permMode}${model ? ` --model ${model}` : ''} (cwd=${cwd})`
  );

  const res = await new Promise<ProcessRunResult>((resolve, reject) => {
    const isWinBatch = process.platform === 'win32' && /\.(cmd|bat)$/i.test(claudeExe);
    const spawnCmd = isWinBatch ? (process.env.COMSPEC || 'cmd.exe') : claudeExe;
    const spawnArgs = isWinBatch
      ? ['/d', '/s', '/c', [claudeExe, ...args].map((a) => (/\s|["^&|<>()]/.test(a) ? `"${a.replace(/"/g, '""')}"` : a)).join(' ')]
      : args;
    const child = spawn(spawnCmd, spawnArgs, {
      cwd,
      env: cleanEnv,
      windowsHide: true,
      windowsVerbatimArguments: isWinBatch,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ctx.signal.removeEventListener('abort', onAbort);
      reject(err);
    };
    const timer = setTimeout(() => {
      killProcessTree(child.pid);
      try { child.kill('SIGKILL'); } catch {}
      finishErr(new Error(`Claude Code CLI timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    const onAbort = () => {
      killProcessTree(child.pid);
      try { child.kill('SIGKILL'); } catch {}
      finishErr(new Error('Claude Code CLI execution aborted'));
    };
    if (ctx.signal.aborted) { onAbort(); return; }
    ctx.signal.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', (chunk: Buffer) => {
      const t = chunk.toString('utf8');
      stdout += t;
      for (const ln of t.split(/\r?\n/)) { if (ln.trim()) ctx.onLog?.('stdout', ln); }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      const t = chunk.toString('utf8');
      stderr += t;
      for (const ln of t.split(/\r?\n/)) { if (ln.trim()) ctx.onLog?.('stderr', ln); }
    });
    child.on('error', (err) => finishErr(new Error(`Failed to spawn "${claudeExe}": ${err.message}`)));
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ctx.signal.removeEventListener('abort', onAbort);
      resolve({ code, stdout, stderr });
    });
    child.stdin.write(prompt, 'utf8');
    child.stdin.end();
  });

  if (res.code !== 0) {
    const detail = res.stderr.trim() || res.stdout.trim();
    throw new Error(
      `Claude Code CLI exited with code ${res.code}${detail ? `: ${detail.slice(0, 800)}` : ''}`
    );
  }

  let content = res.stdout.trim();
  let capturedSessionId = sessionId;
  let capturedUsage: { inputTokens?: number; outputTokens?: number; totalTokens?: number } | undefined;
  let reportedModel = model || undefined;
  try {
    const parsed = JSON.parse(res.stdout.trim()) as {
      result?: string;
      is_error?: boolean;
      session_id?: string;
      model?: string;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    if (parsed.is_error) {
      throw new Error(`Claude Code CLI error: ${String(parsed.result || 'unknown error').slice(0, 500)}`);
    }
    if (typeof parsed.result === 'string' && parsed.result.trim()) {
      content = parsed.result.trim();
    }
    if (parsed.session_id) capturedSessionId = parsed.session_id;
    if (parsed.model) reportedModel = parsed.model;
    if (parsed.usage) {
      capturedUsage = {
        inputTokens: parsed.usage.input_tokens,
        outputTokens: parsed.usage.output_tokens,
        totalTokens: (parsed.usage.input_tokens || 0) + (parsed.usage.output_tokens || 0),
      };
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Claude Code CLI error:')) throw err;
    // Plain-text fallback when CLI emits raw text
  }

  if (!content) {
    throw new Error('Claude Code CLI returned empty output');
  }

  return {
    content,
    metadata: {
      adapter: 'cli',
      cliPreset: 'claude',
      executablePath: claudeExe,
      cwd,
      permissionMode: permMode,
      model: reportedModel || 'claude-cli-default',
      authSource: 'Claude Code CLI 独立授权',
      billingSource: 'Claude Code 官方客户端独立计费',
      sessionId: capturedSessionId,
      usage: capturedUsage,
      exitCode: res.code,
    },
  };
}

export async function runCliAdapter(
  agent: AgentConfig,
  prompt: string,
  ctx: AdapterContext
): Promise<{ content: string; metadata?: Record<string, unknown> }> {
  const preset = agent.config.cliPreset || 'generic';
  if (preset === 'dsh') {
    return runDshCli(agent, prompt, ctx);
  }
  if (preset === 'codex') {
    return runCodexCli(agent, prompt, ctx);
  }
  if (preset === 'claude') {
    return runClaudeCli(agent, prompt, ctx);
  }
  return runGenericCli(agent, prompt, ctx);
}
