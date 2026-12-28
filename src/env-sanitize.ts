const BASE_SAFE_ENV_KEYS = new Set<string>([
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'WINDIR',
  'COMSPEC',
  'TEMP',
  'TMP',
  'TMPDIR',
  'USERPROFILE',
  'HOME',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'COMMONPROGRAMFILES',
  'COMMONPROGRAMFILES(X86)',
  'OS',
  'PROCESSOR_ARCHITECTURE',
  'NUMBER_OF_PROCESSORS',
  'SYSTEMDRIVE',
  'LANG',
  'TERM',
  'COLORTERM',
  'NO_COLOR',
  'FORCE_COLOR',
  'CI',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'ALL_PROXY',
  'NODE_EXTRA_CA_CERTS',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'GIT_EXEC_PATH',
  'GIT_TERMINAL_PROMPT',
]);

function isBaseSafeKey(key: string): boolean {
  const upper = key.toUpperCase();
  if (BASE_SAFE_ENV_KEYS.has(upper)) {
    return true;
  }
  if (upper.startsWith('LC_')) {
    return true;
  }
  return false;
}

function isAllowedCliPresetKey(key: string, cliPreset?: string): boolean {
  const upper = key.toUpperCase();
  const preset = String(cliPreset || '').trim().toLowerCase();

  if (preset === 'codex') {
    return (
      upper.startsWith('CODEX_') ||
      upper === 'OPENAI_API_KEY' ||
      upper === 'OPENAI_BASE_URL'
    );
  }
  if (preset === 'dsh') {
    return upper.startsWith('DSH_') || upper.startsWith('DEEPSEEK_');
  }
  if (preset === 'claude') {
    if (upper === 'CLAUDECODE' || upper === 'CLAUDE_CODE_ENTRYPOINT') {
      return false;
    }
    return upper.startsWith('CLAUDE_') || upper.startsWith('ANTHROPIC_');
  }
  if (preset === 'generic') {
    return upper === 'NODE_PATH';
  }
  return false;
}

export function buildMinimalSubprocessEnv(options: {
  purpose: 'cli' | 'test_command';
  cliPreset?: string;
  extraEnv?: Record<string, string | undefined>;
  baseEnv?: NodeJS.ProcessEnv;
}): Record<string, string> {
  const source = options.baseEnv ?? process.env;
  const out: Record<string, string> = {};

  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();

    if (upper.startsWith('ANTIGRAVITY_') || upper.startsWith('AI_COMBAZATION_')) {
      continue;
    }

    if (isBaseSafeKey(key)) {
      out[key] = value;
      continue;
    }

    if (options.purpose === 'test_command') {
      if (upper === 'NODE_ENV') {
        out[key] = value;
      }
      continue;
    }

    if (isAllowedCliPresetKey(key, options.cliPreset)) {
      out[key] = value;
    }
  }

  if (options.extraEnv) {
    for (const [key, value] of Object.entries(options.extraEnv)) {
      if (value === undefined || value === '') {
        delete out[key];
      } else {
        out[key] = value;
      }
    }
  }

  return out;
}
