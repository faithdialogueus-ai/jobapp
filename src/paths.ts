import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

/** Project root (the folder with package.json). */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const ENV_PATH = path.join(ROOT, '.env');
export const CONFIG_DIR = path.join(ROOT, 'config');
export const PUBLIC_DIR = path.join(ROOT, 'public');
export const PROFILE_DIR = process.env.JOBAPP_PROFILE_DIR || path.join(ROOT, 'profile');

/** Where the database and browser profile live. DATA_DIR in .env can point it at a synced folder. */
export function dataDir(): string {
  const custom = process.env.DATA_DIR?.trim();
  const dir = custom ? path.resolve(ROOT, custom) : path.join(ROOT, 'data');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
