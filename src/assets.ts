import fs from 'node:fs';
import path from 'node:path';
import { EMBEDDED_ASSETS } from './generated/assets';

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
