import fs from 'node:fs';
import path from 'node:path';
import { CONFIG_DIR } from './paths.ts';
import type { CompaniesConfig, SearchConfig } from './types.ts';

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(path.join(CONFIG_DIR, file), 'utf8')) as T;
}

export function loadSearchConfig(): SearchConfig {
  return readJson<SearchConfig>('search.json');
}

export function loadCompanies(): CompaniesConfig {
  const c = readJson<Partial<CompaniesConfig>>('companies.json');
  return { greenhouse: c.greenhouse ?? [], lever: c.lever ?? [], ashby: c.ashby ?? [] };
}
