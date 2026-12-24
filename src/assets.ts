import fs from 'node:fs';
import path from 'node:path';
import {
  EMBEDDED_AI_GIRLS_BINARY,
  EMBEDDED_AI_GIRLS_MANIFEST,
  EMBEDDED_AI_GIRLS_PERSONAS,
  EMBEDDED_ASSETS,
  type EmbeddedAiGirlsManifest,
  type EmbeddedAiGirlsPersonasManifest,
} from './generated/assets';

const decodedAiGirlCache = new Map<string, { buffer: Buffer; mime: string; sha256: string }>();

export function getAssetText(relPath: string): string | null {
  if (process.env.AI_COMBAZATION_SEA !== '1') {
    const diskPath = path.join(process.cwd(), relPath);
    if (fs.existsSync(diskPath)) {
      return fs.readFileSync(diskPath, 'utf8');
    }
  }
  const embedded = EMBEDDED_ASSETS[relPath];
  if (typeof embedded === 'string' && embedded.length > 0) {
    return embedded;
  }
  const fallbackDisk = path.join(process.cwd(), relPath);
  if (fs.existsSync(fallbackDisk)) {
    return fs.readFileSync(fallbackDisk, 'utf8');
  }
  return null;
}

export function getEmbeddedAiGirlsManifest(): EmbeddedAiGirlsManifest {
  return EMBEDDED_AI_GIRLS_MANIFEST;
}

export function getEmbeddedAiGirlsPersonasManifest(): EmbeddedAiGirlsPersonasManifest {
  return EMBEDDED_AI_GIRLS_PERSONAS;
}

export function getEmbeddedAiGirlsManifestScript(): string {
  return `window.__AI_GIRLS_PACK__ = ${JSON.stringify(EMBEDDED_AI_GIRLS_MANIFEST)};\nwindow.__AI_GIRLS_PERSONAS__ = ${JSON.stringify(EMBEDDED_AI_GIRLS_PERSONAS)};\n`;
}

export function getEmbeddedAiGirlAsset(key: string): { buffer: Buffer; mime: string; sha256: string } | null {
  if (!/^[a-z0-9_-]{1,24}$/.test(key)) return null;
  const cached = decodedAiGirlCache.get(key);
  if (cached) return cached;
  const entry = EMBEDDED_AI_GIRLS_BINARY[key];
  if (!entry || !entry.base64) return null;
  const decoded = {
    buffer: Buffer.from(entry.base64, 'base64'),
    mime: entry.mime,
    sha256: entry.sha256,
  };
  decodedAiGirlCache.set(key, decoded);
  return decoded;
}
