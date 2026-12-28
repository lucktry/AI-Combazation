import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();

const assetFiles = [
  'web/index.html',
  'web/styles.css',
  'web/ai-avatars.js',
  'web/workflow-canvas.js',
  'web/group-chat.js',
  'web/run-replay.js',
  'web/observability.js',
  'web/app.js',
  'bridge/combazation-bridge.user.js',
  'bridge/extension/manifest.json',
  'bridge/extension/content.js',
  'bridge/extension/popup.html',
];

const EXPECTED_AI_GIRLS_PREVIEWS = [
  { key: 'gpt', file: 'gpt.jpg', mime: 'image/jpeg', displayName: 'GPT / Codex 娘' },
  { key: 'gemini', file: 'gemini.jpg', mime: 'image/jpeg', displayName: 'Gemini 娘' },
  { key: 'claude', file: 'claude.jpg', mime: 'image/jpeg', displayName: 'Claude 娘' },
  { key: 'deepseek', file: 'deepseek.jpg', mime: 'image/jpeg', displayName: 'DeepSeek 娘' },
  { key: 'glm', file: 'glm.jpg', mime: 'image/jpeg', displayName: 'GLM 娘' },
  { key: 'grok', file: 'grok.jpg', mime: 'image/jpeg', displayName: 'Grok 娘' },
  { key: 'kimi', file: 'kimi.jpg', mime: 'image/jpeg', displayName: 'Kimi 娘' },
  { key: 'llama', file: 'llama.webp', mime: 'image/webp', displayName: 'Llama 娘' },
  { key: 'minimax', file: 'minimax.webp', mime: 'image/webp', displayName: 'MiniMax 娘' },
  { key: 'qwen', file: 'qwen.jpg', mime: 'image/jpeg', displayName: 'Qwen 娘' },
  { key: 'seed', file: 'seed.jpg', mime: 'image/jpeg', displayName: 'Seed / 豆包娘' },
];

function parseAiGirlsDir(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--ai-girls-dir' && argv[i + 1]) {
      return argv[i + 1].trim();
    }
    if (argv[i].startsWith('--ai-girls-dir=')) {
      return argv[i].slice('--ai-girls-dir='.length).trim();
    }
  }
  return (process.env.AI_GIRLS_ATLAS_DIR || '').trim();
}

function loadOptionalAiGirlsPack(atlasDirRaw) {
  if (!atlasDirRaw) {
    return {
      binary: {},
      manifest: {
        enabled: false,
        count: 0,
        disclaimer: '当前为普通离线构建，未内嵌第三方实图素材，默认使用项目原创离线 SVG 拟人头像。',
        noticesHeader: '',
        items: [],
      },
    };
  }

  const atlasDir = path.resolve(atlasDirRaw);
  const previewsDir = path.join(atlasDir, 'assets', 'previews');
  const assetsJsonPath = path.join(atlasDir, 'data', 'assets.json');
  const noticesPath = path.join(atlasDir, 'THIRD_PARTY_NOTICES.md');

  if (!fs.existsSync(previewsDir) || !fs.existsSync(assetsJsonPath) || !fs.existsSync(noticesPath)) {
    throw new Error(
      `[embed-assets] Invalid --ai-girls-dir: expected assets/previews, data/assets.json, and THIRD_PARTY_NOTICES.md`
    );
  }

  const assetsJson = JSON.parse(fs.readFileSync(assetsJsonPath, 'utf8'));
  const assetRecords = Array.isArray(assetsJson?.assets) ? assetsJson.assets : [];
  const noticesText = fs.readFileSync(noticesPath, 'utf8');
  const noticesHeader = noticesText
    .split(/\r?\n/)
    .slice(0, 4)
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n');

  const binary = {};
  const items = [];

  for (const spec of EXPECTED_AI_GIRLS_PREVIEWS) {
    const filePath = path.join(previewsDir, spec.file);
    if (!fs.existsSync(filePath)) {
      throw new Error(`[embed-assets] Missing required preview image: assets/previews/${spec.file}`);
    }
    const raw = fs.readFileSync(filePath);
    const sha256 = crypto.createHash('sha256').update(raw).digest('hex');
    const relPreviewPath = `assets/previews/${spec.file}`;
    const rec = assetRecords.find(
      (a) => a?.preview === relPreviewPath || a?.preview_receipt?.path === relPreviewPath
    );
    if (!rec) {
      throw new Error(`[embed-assets] Missing data/assets.json attribution record for ${relPreviewPath}`);
    }
    const expectedSha = String(rec?.preview_receipt?.sha256 || '').toLowerCase();
    if (!expectedSha || expectedSha !== sha256) {
      throw new Error(
        `[embed-assets] SHA-256 mismatch for ${relPreviewPath}: actual=${sha256}, expected=${expectedSha}`
      );
    }
    if (!noticesText.toLowerCase().includes(sha256)) {
      throw new Error(`[embed-assets] THIRD_PARTY_NOTICES.md does not list preview SHA-256 for ${relPreviewPath}`);
    }

    binary[spec.key] = {
      mime: spec.mime,
      sha256,
      base64: raw.toString('base64'),
    };
    items.push({
      key: spec.key,
      file: spec.file,
      url: `/assets/ai-girls/${spec.key}`,
      displayName: spec.displayName,
      characterId: rec.character_id || spec.key,
      title: rec.title || '',
      mime: spec.mime,
      bytes: raw.length,
      sha256,
      creators: Array.isArray(rec.creators) ? rec.creators : [],
      sourceUrl: rec.source_url || '',
      supplier: rec.supplier || '',
      supplierTreeSha: rec.supplier_tree_sha || '',
      licenseStatus: rec.license?.status || '',
      licenseIdentifier: rec.license?.identifier || null,
      licenseEvidenceUrl: rec.license?.evidence_url || '',
      licenseNote: rec.license?.note || '',
      modifications: rec.preview_receipt?.modifications || rec.modifications || '',
      originalPath: rec.path || '',
      originalSha256: rec.sha256 || '',
      previewPath: relPreviewPath,
    });
  }

  return {
    binary,
    manifest: {
      enabled: true,
      count: items.length,
      disclaimer:
        '以下第三方 AI 拟人立绘仅限用户本地离线自用，保留原始文件字节、原作者署名、来源与许可条件，不按本项目 MIT 许可处理。',
      noticesHeader,
      items,
    },
  };
}

const REQUIRED_ORIGINAL_FIELDS = [
  'role',
  'motivation',
  'tension',
  'speech',
  'workflow',
  'clarification',
  'correction',
  'care',
];

function loadOptionalAiGirlsPersonas(atlasDirRaw) {
  const baseMeta = {
    attribution: 'HABAI182 / AI Girls Atlas',
    license: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  };
  if (!atlasDirRaw) {
    return {
      enabled: false,
      count: 0,
      checkedOn: '',
      settingId: '',
      ...baseMeta,
      scopeNote: '当前为无图集普通构建，未内嵌 AI 娘人设资料，不影响正常使用。',
      dialogueOrigin: '',
      adaptationNote: '',
      items: [],
    };
  }

  const atlasDir = path.resolve(atlasDirRaw);
  const personasPath = path.join(atlasDir, 'data', 'personas.json');
  if (!fs.existsSync(personasPath)) {
    throw new Error(`[embed-assets] Missing required personas file: data/personas.json`);
  }

  const rawJson = JSON.parse(fs.readFileSync(personasPath, 'utf8'));
  const profiles = Array.isArray(rawJson?.profiles) ? rawJson.profiles : [];
  const items = [];

  for (const spec of EXPECTED_AI_GIRLS_PREVIEWS) {
    const rec = profiles.find((p) => p && p.character_id === spec.key);
    if (!rec) {
      throw new Error(`[embed-assets] Missing personas.json profile for character_id="${spec.key}"`);
    }
    const orig = rec.original;
    if (!orig || typeof orig !== 'object') {
      throw new Error(`[embed-assets] Missing original block for character_id="${spec.key}"`);
    }
    const cleanedOriginal = {};
    for (const field of REQUIRED_ORIGINAL_FIELDS) {
      if (typeof orig[field] !== 'string' || !orig[field].trim()) {
        throw new Error(`[embed-assets] Missing original.${field} for character_id="${spec.key}"`);
      }
      cleanedOriginal[field] = orig[field].trim();
    }
    const dialogues = Array.isArray(rec.original_dialogues)
      ? rec.original_dialogues
          .filter((d) => d && typeof d.text === 'string' && d.text.trim())
          .map((d) => ({
            sceneId: String(d.scene_id || ''),
            text: d.text.trim(),
            origin: String(d.origin || 'atlas_original'),
            modelOutput: false,
          }))
      : [];
    items.push({
      key: spec.key,
      id: String(rec.id || `persona-atlas-${spec.key}`),
      name: String(rec.name || spec.displayName),
      displayName: spec.displayName,
      pagePath: String(rec.page_path || ''),
      settingId: String(rec.setting_id || rawJson.setting_id || ''),
      originalStatus: String(rec.original_status || 'editorial_draft'),
      original: cleanedOriginal,
      dialogues,
      evidenceGap: typeof rec.evidence_gap === 'string' ? rec.evidence_gap.trim() : '',
    });
  }

  return {
    enabled: true,
    count: items.length,
    checkedOn: String(rawJson.checked_on || ''),
    settingId: String(rawJson.setting_id || ''),
    ...baseMeta,
    scopeNote:
      typeof rawJson.scope === 'string' && rawJson.scope.trim()
        ? rawJson.scope.trim()
        : '创作设定、社区印象与真实产品模型能力分开标注。',
    dialogueOrigin:
      typeof rawJson.dialogue_origin === 'string' && rawJson.dialogue_origin.trim()
        ? rawJson.dialogue_origin.trim()
        : '示范对白均为原创风格示范，非真实模型实测结果。',
    adaptationNote:
      'AI Combazation 从 AI Girls Atlas (data/personas.json) 摘取 11 位与头像对齐的 original 设定字段，适配为可选群聊角色卡与工作流沟通风格提示；保留原署名与 CC BY 4.0 许可边界，不改变第三方图像独立许可。',
    items,
  };
}

const assets = {};
for (const relPath of assetFiles) {
  const fullPath = path.join(rootDir, relPath);
  if (fs.existsSync(fullPath)) {
    assets[relPath] = fs.readFileSync(fullPath, 'utf8');
  } else {
    assets[relPath] = '';
  }
}

const aiGirlsDir = parseAiGirlsDir(process.argv.slice(2));
const aiGirlsPack = loadOptionalAiGirlsPack(aiGirlsDir);
const aiGirlsPersonas = loadOptionalAiGirlsPersonas(aiGirlsDir);

const outDir = path.join(rootDir, 'src', 'generated');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'assets.ts');

const content = `// Auto-generated by scripts/embed-assets.mjs - do not edit manually.
export interface EmbeddedAiGirlBinary {
  mime: string;
  sha256: string;
  base64: string;
}

export interface EmbeddedAiGirlItem {
  key: string;
  file: string;
  url: string;
  displayName: string;
  characterId: string;
  title: string;
  mime: string;
  bytes: number;
  sha256: string;
  creators: string[];
  sourceUrl: string;
  supplier: string;
  supplierTreeSha: string;
  licenseStatus: string;
  licenseIdentifier: string | null;
  licenseEvidenceUrl: string;
  licenseNote: string;
  modifications: string;
  originalPath: string;
  originalSha256: string;
  previewPath: string;
}

export interface EmbeddedAiGirlsManifest {
  enabled: boolean;
  count: number;
  disclaimer: string;
  noticesHeader: string;
  items: EmbeddedAiGirlItem[];
}

export interface EmbeddedAiGirlPersonaDialogue {
  sceneId: string;
  text: string;
  origin: string;
  modelOutput: boolean;
}

export interface EmbeddedAiGirlPersonaOriginal {
  role: string;
  motivation: string;
  tension: string;
  speech: string;
  workflow: string;
  clarification: string;
  correction: string;
  care: string;
}

export interface EmbeddedAiGirlPersonaItem {
  key: string;
  id: string;
  name: string;
  displayName: string;
  pagePath: string;
  settingId: string;
  originalStatus: string;
  original: EmbeddedAiGirlPersonaOriginal;
  dialogues: EmbeddedAiGirlPersonaDialogue[];
  evidenceGap: string;
}

export interface EmbeddedAiGirlsPersonasManifest {
  enabled: boolean;
  count: number;
  checkedOn: string;
  settingId: string;
  attribution: string;
  license: string;
  licenseUrl: string;
  scopeNote: string;
  dialogueOrigin: string;
  adaptationNote: string;
  items: EmbeddedAiGirlPersonaItem[];
}

export const EMBEDDED_ASSETS: Record<string, string> = ${JSON.stringify(assets, null, 2)};

export const EMBEDDED_AI_GIRLS_MANIFEST: EmbeddedAiGirlsManifest = ${JSON.stringify(aiGirlsPack.manifest, null, 2)};

export const EMBEDDED_AI_GIRLS_PERSONAS: EmbeddedAiGirlsPersonasManifest = ${JSON.stringify(aiGirlsPersonas, null, 2)};

export const EMBEDDED_AI_GIRLS_BINARY: Record<string, EmbeddedAiGirlBinary> = ${JSON.stringify(aiGirlsPack.binary)};
`;

fs.writeFileSync(outFile, content, 'utf8');
console.log(
  `[embed-assets] Embedded ${Object.keys(assets).length} web/bridge asset(s) + ${aiGirlsPack.manifest.count} local AI-girl artwork(s) + ${aiGirlsPersonas.count} persona profile(s) into src/generated/assets.ts`
);
