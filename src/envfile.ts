import fs from 'node:fs';
import { ENV_PATH } from './paths.ts';

export const KEY_NAMES = ['JSEARCH_KEY', 'ADZUNA_APP_ID', 'ADZUNA_APP_KEY', 'ANTHROPIC_API_KEY', 'DATA_DIR'] as const;
export type KeyName = (typeof KEY_NAMES)[number];

export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

/** Loads .env into process.env (values already in the environment win). */
export function loadEnv(file = ENV_PATH): void {
  if (!fs.existsSync(file)) return;
  const vars = parseEnv(fs.readFileSync(file, 'utf8'));
  for (const [k, v] of Object.entries(vars)) {
    if (process.env[k] === undefined || process.env[k] === '') process.env[k] = v;
  }
}

/**
 * Writes the given keys into .env, keeping every other line as it is.
 * Empty values are ignored, so saving the form with a blank field never erases a key.
 */
export function saveKeys(updates: Partial<Record<KeyName, string>>, file = ENV_PATH): KeyName[] {
  const clean: Partial<Record<KeyName, string>> = {};
  for (const name of KEY_NAMES) {
    const v = updates[name]?.trim();
    if (v) clean[name] = v.replace(/[\r\n]/g, '');
  }
  const saved = Object.keys(clean) as KeyName[];
  if (!saved.length) return [];

  const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/) : [];
  const done = new Set<string>();
  const next = lines.map((line) => {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=/.exec(line);
    if (m && m[1] in clean) {
      done.add(m[1]);
      return `${m[1]}=${clean[m[1] as KeyName]}`;
    }
    return line;
  });
  for (const name of saved) if (!done.has(name)) next.push(`${name}=${clean[name]}`);
  while (next.length && next[next.length - 1] === '') next.pop();
  fs.writeFileSync(file, next.join('\n') + '\n', 'utf8');
  for (const name of saved) process.env[name] = clean[name];
  return saved;
}

export function hasKey(name: KeyName): boolean {
  return Boolean(process.env[name]?.trim());
}
