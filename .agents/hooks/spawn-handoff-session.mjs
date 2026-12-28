import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_CONFIG = {
  handoffFile: 'HANDOFF.md',
  newSessionModel: 'pro',
  newSessionPrompt: '读取HANDOFF.md',
  newSessionTags: ['auto-handoff'],
};

function parseArgs(argv) {
  const args = {
    dryRun: false,
    force: false,
    title: '',
    model: '',
    prompt: '',
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      args.dryRun = true;
    } else if (arg === '--force') {
      args.force = true;
    } else if (arg === '--title' && i + 1 < argv.length) {
      args.title = argv[++i];
    } else if (arg.startsWith('--title=')) {
      args.title = arg.slice('--title='.length);
    } else if (arg === '--model' && i + 1 < argv.length) {
      args.model = argv[++i];
    } else if (arg.startsWith('--model=')) {
      args.model = arg.slice('--model='.length);
    } else if (arg === '--prompt' && i + 1 < argv.length) {
      args.prompt = argv[++i];
    } else if (arg.startsWith('--prompt=')) {
      args.prompt = arg.slice('--prompt='.length);
    }
  }

  return args;
}

function loadConfig(repoRoot) {
  const configPath = path.join(repoRoot, '.agents', 'handoff-config.json');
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

  return {
    handoffFile:
      typeof fileCfg.handoffFile === 'string' && fileCfg.handoffFile.trim()
        ? fileCfg.handoffFile.trim()
        : DEFAULT_CONFIG.handoffFile,
    newSessionModel:
      typeof fileCfg.newSessionModel === 'string' && fileCfg.newSessionModel.trim()
        ? fileCfg.newSessionModel.trim()
        : DEFAULT_CONFIG.newSessionModel,
    newSessionPrompt:
      typeof fileCfg.newSessionPrompt === 'string' && fileCfg.newSessionPrompt.trim()
        ? fileCfg.newSessionPrompt.trim()
        : DEFAULT_CONFIG.newSessionPrompt,
    newSessionTags: Array.isArray(fileCfg.newSessionTags)
      ? fileCfg.newSessionTags.filter((t) => typeof t === 'string' && t.trim())
      : DEFAULT_CONFIG.newSessionTags,
  };
}

function getStateFilePath(appDataDir, conversationId) {
  if (!appDataDir || !conversationId) {
    return null;
  }
  return path.join(appDataDir, 'brain', conversationId, 'scratch', '.auto_handoff_state.json');
}

function readState(statePath) {
  if (!statePath) {
    return { conversations: {} };
  }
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
    // Start fresh if unreadable
  }
  return { conversations: {} };
}

function writeState(statePath, state) {
  if (!statePath) {
    return;
  }
  const dir = path.dirname(statePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${statePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmpPath, statePath);
}

function formatLocalTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const y = date.getFullYear();
  const m = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  const h = pad(date.getHours());
  const min = pad(date.getMinutes());
  return `${y}-${m}-${d} ${h}:${min}`;
}

async function resolveProjectId({ lsAddress, csrfToken, conversationId, envProjectId }) {
  if (envProjectId && envProjectId.trim()) {
    return envProjectId.trim();
  }

  if (lsAddress && csrfToken && conversationId) {
    const url = `http://${lsAddress}/product.v1.ConversationService/GetConversation`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrfToken,
      },
      body: JSON.stringify({ conversationId }),
    });
    if (res.ok) {
      const data = await res.json();
      const pid = data?.metadata?.projectId || data?.conversation?.metadata?.projectId;
      if (typeof pid === 'string' && pid.trim()) {
        return pid.trim();
      }
    } else {
      const errText = await res.text().catch(() => '');
      throw new Error(
        `Failed to resolve projectId via GetConversation (${res.status}): ${errText || res.statusText}`
      );
    }
  }

  return '';
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(__dirname, '../..');
  const config = loadConfig(repoRoot);

  const handoffPath = path.join(repoRoot, config.handoffFile);
  if (!fs.existsSync(handoffPath)) {
    console.error(`Error: handoff file not found: ${handoffPath}`);
    process.exit(1);
  }
  const handoffContent = fs.readFileSync(handoffPath, 'utf8');
  if (!handoffContent.trim()) {
    console.error(`Error: handoff file is empty: ${handoffPath}`);
    process.exit(1);
  }

  const lsAddress = (process.env.ANTIGRAVITY_LS_ADDRESS || '').trim();
  const csrfToken = (process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
  const envProjectId = (process.env.ANTIGRAVITY_PROJECT_ID || '').trim();
  const conversationId = (process.env.ANTIGRAVITY_CONVERSATION_ID || '').trim();
  const appDataDir = (process.env.ANTIGRAVITY_APP_DATA_DIR || '').trim();

  const statePath = getStateFilePath(appDataDir, conversationId);
  const state = readState(statePath);

  if (!args.dryRun && !args.force && conversationId) {
    const existingId = state.conversations[conversationId]?.spawnedConversationId;
    if (typeof existingId === 'string' && existingId.trim()) {
      console.log(
        JSON.stringify(
          {
            alreadySpawned: true,
            conversationId: existingId.trim(),
            link: `[新会话](conversation://${existingId.trim()})`,
          },
          null,
          2
        )
      );
      return;
    }
  }

  const projectId = await resolveProjectId({
    lsAddress,
    csrfToken,
    conversationId,
    envProjectId,
  });

  if (!projectId) {
    console.error(
      'Error: could not determine current projectId. Ensure ANTIGRAVITY_PROJECT_ID is set or GetConversation succeeds.'
    );
    process.exit(1);
  }

  const title = args.title.trim() || `Handoff 接续会话 ${formatLocalTimestamp()}`;
  const model = args.model.trim() || config.newSessionModel;
  const promptText = args.prompt.trim() || config.newSessionPrompt;
  const url = `http://${lsAddress || '<ANTIGRAVITY_LS_ADDRESS>'}/product.v1.ConversationService/CreateConversation`;

  const payload = {
    projectId,
    title,
    model,
    tags: config.newSessionTags,
    prompt: [{ text: promptText }],
  };

  if (args.dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          url,
          projectId,
          payload,
        },
        null,
        2
      )
    );
    return;
  }

  if (!lsAddress || !csrfToken) {
    console.error(
      'Error: ANTIGRAVITY_LS_ADDRESS and ANTIGRAVITY_CSRF_TOKEN are required to create a new conversation.'
    );
    process.exit(1);
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
      'x-antigravity-csrf-token': csrfToken,
    },
    body: JSON.stringify(payload),
  });

  const bodyText = await res.text();
  if (!res.ok) {
    console.error(`Error: CreateConversation failed (${res.status}): ${bodyText || res.statusText}`);
    process.exit(1);
  }

  let respData;
  try {
    respData = JSON.parse(bodyText);
  } catch {
    console.error(`Error: CreateConversation returned invalid JSON: ${bodyText}`);
    process.exit(1);
  }

  const newId = respData?.conversation?.id || respData?.id || '';
  if (!newId) {
    console.error(`Error: CreateConversation response missing conversation id: ${bodyText}`);
    process.exit(1);
  }

  if (statePath && conversationId) {
    const existing =
      state.conversations[conversationId] && typeof state.conversations[conversationId] === 'object'
        ? state.conversations[conversationId]
        : {};
    state.conversations[conversationId] = {
      ...existing,
      spawnedConversationId: newId,
      spawnedAt: new Date().toISOString(),
      spawnedProjectId: projectId,
      spawnedTitle: title,
    };
    writeState(statePath, state);
  }

  console.log(
    JSON.stringify(
      {
        conversationId: newId,
        projectId,
        title,
        link: `[新会话](conversation://${newId})`,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
