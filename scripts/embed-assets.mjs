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

export const EMBEDDED_ASSETS: Record<string, string> = ${JSON.stringify(assets, null, 2)};

export const EMBEDDED_AI_GIRLS_MANIFEST: EmbeddedAiGirlsManifest = ${JSON.stringify(aiGirlsPack.manifest, null, 2)};

export const EMBEDDED_AI_GIRLS_BINARY: Record<string, EmbeddedAiGirlBinary> = ${JSON.stringify(aiGirlsPack.binary)};
`;

fs.writeFileSync(outFile, content, 'utf8');
console.log(
  `[embed-assets] Embedded ${Object.keys(assets).length} web/bridge asset(s) + ${aiGirlsPack.manifest.count} local AI-girl artwork(s) into src/generated/assets.ts`
);
