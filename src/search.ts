import { loadCompanies, loadSearchConfig } from './config.ts';
import { fetchAshby, fetchGreenhouse, fetchLever } from './sources/boards.ts';
import { SPAM_HOSTS, fetchAdzuna, fetchJSearch, hostOf } from './sources/aggregators.ts';
import { classifyLocation, titleMatches, tooOld } from './filter.ts';
import { aiScore, dedupeKey, keywordScore } from './score.ts';
import { getMeta, jobsNeedingAiScore, listJobs, saveRun, setAiScore, setMeta, upsertJob } from './db.ts';
import { loadProfile } from './profile.ts';
import { hasKey } from './envfile.ts';
import { notify } from './desktop.ts';
import { HttpError, mapLimit } from './util.ts';
import type { CompanyBoard, RawJob, RunReport, SearchConfig, SourceResult, SourceName } from './types.ts';

function errorText(e: unknown, what: string): string {
  if (e instanceof HttpError) {
    if (e.status === 404) return /JSearch|Adzuna/.test(what) ? `${what}: ${e.message}` : `${what}: not found (404)`;
    if (e.status === 401 || e.status === 403) return `${what}: key rejected (${e.status}) — check the key on the Settings page and that you subscribed to the free plan (${e.message.slice(0, 160)})`;
    if (e.status === 429) return `${what}: rate limit reached (429) — try again later`;
    return `${what}: ${e.message}`;
  }
  return `${what}: ${(e as Error).message ?? String(e)}`;
}

async function collectBoards(
  source: SourceName,
  boards: CompanyBoard[],
  fetcher: (b: CompanyBoard) => Promise<RawJob[]>,
): Promise<{ jobs: RawJob[]; result: SourceResult }> {
  const errors: string[] = [];
  const lists = await mapLimit(boards, 6, async (b) => {
    try {
      return await fetcher(b);
    } catch (e) {
      errors.push(errorText(e, b.name || b.token));
      return [];
    }
  });
  const jobs = lists.flat();
  const ok = boards.length - errors.length;
  return {
    jobs,
    result: {
      source,
      label: `${source[0].toUpperCase()}${source.slice(1)} (${ok}/${boards.length} companies)`,
      state: boards.length === 0 ? 'off' : ok === 0 ? 'error' : 'ok',
      fetched: jobs.length,
      message: errors.length ? errors.slice(0, 8).join('; ') + (errors.length > 8 ? `; +${errors.length - 8} more` : '') : undefined,
    },
  };
}

export interface RunOptions {
  /** Ignore the JSearch once-a-day limit. */
  forceJSearch?: boolean;
  log?: (msg: string) => void;
}

let running: Promise<RunReport> | null = null;
export function isRunning(): boolean {
  return running !== null;
}

export function runSearch(opts: RunOptions = {}): Promise<RunReport> {
  if (!running) running = doRun(opts).finally(() => (running = null));
  return running;
}

async function doRun(opts: RunOptions): Promise<RunReport> {
  const log = opts.log ?? (() => {});
  const cfg: SearchConfig = loadSearchConfig();
  const companies = loadCompanies();
  const startedAt = new Date().toISOString();
  const sources: SourceResult[] = [];
  const raw: RawJob[] = [];

  log('Checking company job boards…');
  for (const [name, list, fn] of [
    ['greenhouse', companies.greenhouse, fetchGreenhouse],
    ['lever', companies.lever, fetchLever],
    ['ashby', companies.ashby, fetchAshby],
  ] as const) {
    const r = await collectBoards(name, list, fn);
    raw.push(...r.jobs);
    sources.push(r.result);
  }

  // Adzuna
  if (hasKey('ADZUNA_APP_ID') && hasKey('ADZUNA_APP_KEY')) {
    log('Searching Adzuna…');
    try {
      const jobs = await fetchAdzuna(cfg.adzuna, process.env.ADZUNA_APP_ID!, process.env.ADZUNA_APP_KEY!);
      raw.push(...jobs);
      sources.push({ source: 'adzuna', label: 'Adzuna', state: 'ok', fetched: jobs.length });
    } catch (e) {
      sources.push({ source: 'adzuna', label: 'Adzuna', state: 'error', fetched: 0, message: errorText(e, 'Adzuna') });
    }
  } else {
    sources.push({ source: 'adzuna', label: 'Adzuna', state: 'off', fetched: 0, message: 'No Adzuna key yet (Settings page)' });
  }

  // JSearch: the free plan has a monthly cap, so it runs at most once per window. Failed runs don't count.
  if (hasKey('JSEARCH_KEY')) {
    const last = Number(getMeta('jsearch_last_ok') ?? 0);
    const hours = (Date.now() - last) / 3_600_000;
    if (!opts.forceJSearch && hours < cfg.jsearch.minHoursBetweenRuns) {
      sources.push({
        source: 'jsearch', label: 'JSearch (LinkedIn, Indeed, Glassdoor…)', state: 'skipped', fetched: 0,
        message: `Already ran ${hours.toFixed(1)} h ago; runs once every ${cfg.jsearch.minHoursBetweenRuns} h to stay in the free plan`,
      });
    } else {
      log('Searching JSearch…');
      try {
        const jobs = await fetchJSearch(cfg.jsearch, process.env.JSEARCH_KEY!);
        raw.push(...jobs);
        setMeta('jsearch_last_ok', String(Date.now()));
        sources.push({ source: 'jsearch', label: 'JSearch (LinkedIn, Indeed, Glassdoor…)', state: 'ok', fetched: jobs.length });
      } catch (e) {
        sources.push({ source: 'jsearch', label: 'JSearch (LinkedIn, Indeed, Glassdoor…)', state: 'error', fetched: 0, message: errorText(e, 'JSearch') });
      }
    }
  } else {
    sources.push({ source: 'jsearch', label: 'JSearch (LinkedIn, Indeed, Glassdoor…)', state: 'off', fetched: 0, message: 'No JSearch key yet (Settings page)' });
  }

  log(`Filtering ${raw.length} jobs…`);
  const report: RunReport = {
    startedAt, finishedAt: '', sources, fetched: raw.length, titleMatched: 0, droppedLocation: 0, droppedAge: 0,
    duplicates: 0, kept: 0, newJobs: 0, aiScored: 0, nearMisses: [], locationReasons: {},
  };
  const newIds: string[] = [];
  const now = new Date().toISOString();

  for (const r of raw) {
    if (SPAM_HOSTS.test(hostOf(r.applyUrl || r.url))) continue;
    if (!titleMatches(r.title, cfg.titles, r.description)) continue;
    report.titleMatched++;
    // "Senior QA Engineer (Remote)" listed at a Dallas address is still a remote job.
    const remoteTitle = /\bremote\b/i.test(r.title) && !/non-?remote|not remote|hybrid/i.test(r.title);
    const loc = classifyLocation({ ...r, workplaceHint: r.workplaceHint ?? (remoteTitle ? 'remote' : undefined) }, cfg.locations);
    if (!loc.ok || !loc.area) {
      report.droppedLocation++;
      const reason = loc.reason ?? 'location';
      report.locationReasons[reason] = (report.locationReasons[reason] ?? 0) + 1;
      if (report.nearMisses.length < 25) report.nearMisses.push({ company: r.company, title: r.title, location: loc.display || '—', reason });
      continue;
    }
    if (tooOld(r.postedAt, cfg.maxAgeDays)) {
      report.droppedAge++;
      if (report.nearMisses.length < 25) report.nearMisses.push({ company: r.company, title: r.title, location: loc.display, reason: `older than ${cfg.maxAgeDays} days` });
      continue;
    }
    const location = loc.assumedRemote ? `${loc.display} (listed as United States — likely remote)` : loc.display;
    const outcome = upsertJob({
      id: `${r.source}:${r.externalId}`,
      source: r.source,
      company: r.company,
      title: r.title,
      location,
      area: loc.area,
      workplace: loc.workplace,
      url: r.url,
      apply_url: r.applyUrl || r.url,
      description: r.description.slice(0, 20000),
      salary: r.salary ?? null,
      posted_at: r.postedAt ?? null,
      dedupe_key: dedupeKey(r.company, r.title),
      keyword_score: keywordScore({ title: r.title, description: r.description, area: loc.area }, cfg.skills),
    }, now);
    if (outcome === 'duplicate') {
      report.duplicates++;
      continue;
    }
    report.kept++;
    if (outcome === 'new') {
      report.newJobs++;
      newIds.push(`${r.source}:${r.externalId}`);
    }
  }

  // AI scoring (optional)
  const profile = loadProfile();
  if (hasKey('ANTHROPIC_API_KEY') && profile.resumeText.trim()) {
    const todo = jobsNeedingAiScore(cfg.ai.maxJobsScoredPerRun);
    if (todo.length) log(`AI scoring ${todo.length} jobs…`);
    for (const job of todo) {
      try {
        setAiScore(job.id, await aiScore(job, profile.resumeText, cfg.ai.scoreModel, process.env.ANTHROPIC_API_KEY!));
        report.aiScored++;
      } catch (e) {
        report.aiError = errorText(e, 'AI scoring');
        if (e instanceof HttpError && [400, 401, 403, 404].includes(e.status)) break;
      }
    }
  }

  report.finishedAt = new Date().toISOString();
  saveRun(report);

  const hot = listJobs({ status: 'active', minScore: cfg.notifyMinScore }).filter((j) => newIds.includes(j.id));
  if (hot.length) notify('Job Search', `${hot.length} new strong match${hot.length > 1 ? 'es' : ''}: ${hot[0].title} at ${hot[0].company}`);
  log(`Done: ${report.newJobs} new, ${report.kept} matching jobs this run.`);
  return report;
}

/** One-line-per-reason explanation, used by the CLI and the dashboard's empty state. */
export function explainReport(r: RunReport): string[] {
  const lines: string[] = [];
  for (const s of r.sources) {
    lines.push(`${s.label}: ${s.state === 'ok' ? `${s.fetched} jobs` : s.state}${s.message ? ` — ${s.message}` : ''}`);
  }
  lines.push(`${r.fetched} jobs checked → ${r.titleMatched} with a software QA/test title → ${r.kept} in the US and recent enough.`);
  if (r.droppedLocation) {
    const reasons = Object.entries(r.locationReasons).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${k}`).join(', ');
    lines.push(`Dropped for location: ${reasons}.`);
  }
  if (r.droppedAge) lines.push(`Dropped as too old: ${r.droppedAge}.`);
  if (r.duplicates) lines.push(`Same job found on another site: ${r.duplicates}.`);
  if (r.aiError) lines.push(r.aiError);
  return lines;
}
