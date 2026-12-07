import { fetchJson, htmlToText } from '../util.ts';
import type { RawJob, SearchConfig } from '../types.ts';
import { splitLocations } from './boards.ts';

/* ---------- Adzuna: https://developer.adzuna.com/docs/search ---------- */

interface AdzunaJob {
  id: string;
  title: string;
  description?: string;
  created?: string;
  redirect_url: string;
  company?: { display_name?: string };
  location?: { display_name?: string };
  salary_min?: number;
  salary_max?: number;
}

export async function fetchAdzuna(cfg: SearchConfig['adzuna'], appId: string, appKey: string): Promise<RawJob[]> {
  const out: RawJob[] = [];
  for (const what of cfg.queries) {
    const params = new URLSearchParams({
      app_id: appId,
      app_key: appKey,
      what,
      results_per_page: '50',
      max_days_old: String(cfg.maxDaysOld),
      sort_by: 'date',
    });
    const data = await fetchJson<{ results?: AdzunaJob[] }>(`https://api.adzuna.com/v1/api/jobs/us/search/1?${params}`);
    for (const j of data.results ?? []) {
      const text = htmlToText(j.description ?? '');
      const title = htmlToText(j.title ?? '');
      const place = j.location?.display_name ?? '';
      // Adzuna has no remote flag; trust only the title, the location or the opening lines.
      const remote = /\bremote\b|work from home|\bwfh\b/i.test(`${title} ${place} ${text.slice(0, 300)}`) && !/not remote|no remote/i.test(text);
      out.push({
        source: 'adzuna',
        externalId: String(j.id),
        company: j.company?.display_name ?? 'Unknown company',
        title,
        locations: [place, ...(remote ? ['Remote, US'] : [])].filter(Boolean),
        workplaceHint: remote ? 'remote' : undefined,
        countryHint: 'US',
        url: j.redirect_url,
        applyUrl: j.redirect_url,
        description: text,
        salary: j.salary_min ? `$${Math.round(j.salary_min).toLocaleString()}–$${Math.round(j.salary_max ?? j.salary_min).toLocaleString()}` : undefined,
        postedAt: j.created,
      });
    }
  }
  return out;
}

/* ---------- JSearch (Google for Jobs) via RapidAPI ---------- */

interface JSearchJob {
  job_id: string;
  employer_name?: string;
  job_title: string;
  job_apply_link?: string;
  apply_options?: { publisher?: string; apply_link?: string; is_direct?: boolean }[];
  job_description?: string;
  job_is_remote?: boolean;
  job_city?: string;
  job_state?: string;
  job_country?: string;
  job_location?: string;
  job_posted_at_datetime_utc?: string;
  job_min_salary?: number | null;
  job_max_salary?: number | null;
  job_salary_period?: string | null;
  job_google_link?: string;
}

/**
 * Job boards and aggregators. The app prefers the company's own page over these, and never fills forms on them:
 * LinkedIn and Indeed forbid automation, and the rest mostly re-post jobs behind their own sign-up.
 */
export const NO_AUTOFILL_HOSTS = /(^|\.)(linkedin\.com|indeed\.com|glassdoor\.com|ziprecruiter\.com|monster\.com|simplyhired\.com|dice\.com|careerbuilder\.com|talent\.com|jooble\.org|lensa\.com|jobgether\.com|builtin\.com|wellfound\.com|jobleads\.com|jobright\.ai|recruit\.net|remoterocketship\.com|career\.io|ladders\.com|snagajob\.com|whatjobs\.com|joblist\.com|learn4good\.com|getwork\.com|adzuna\.com|bebee\.com|jobilize\.com|salary\.com|teal\.com|remotive\.com|weworkremotely\.com|flexjobs\.com|hiring\.cafe|careerjet\.com|jobsora\.com|tallo\.com|workingnomads\.com|himalayas\.app|wpcomstaging\.com|notify\.careers|salutemyjob\.com|aidoos\.com|craigslist\.org|clearancejobs\.com|womenforhire\.com|simplify\.jobs|vaia\.com|fox8\.com|theladders\.com)$/i;

/** Sites that only re-post scraped jobs; their listings are dropped. */
export const SPAM_HOSTS = /(^|\.)(wpcomstaging\.com)$/i;

/** Readable name for a job board, e.g. "www.ziprecruiter.com" → "ZipRecruiter". */
const BOARD_NAMES: Record<string, string> = {
  linkedin: 'LinkedIn', indeed: 'Indeed', ziprecruiter: 'ZipRecruiter', glassdoor: 'Glassdoor', jobleads: 'JobLeads',
  dice: 'Dice', monster: 'Monster', simplyhired: 'SimplyHired', lensa: 'Lensa', jooble: 'Jooble', talent: 'Talent.com',
  jobright: 'Jobright', theladders: 'Ladders', careerbuilder: 'CareerBuilder', recruit: 'Recruit.net', jobilize: 'Jobilize',
};
export function boardName(host: string): string {
  const base = host.replace(/^www\./, '');
  return BOARD_NAMES[base.split('.')[0]] ?? base;
}

/** Whether the assistant fills this link itself (company application pages), or it opens in the normal browser. */
export function applyInfo(url: string): { host: string; fillable: boolean; board: string | null } {
  const host = hostOf(url);
  const fillable = Boolean(host) && !NO_AUTOFILL_HOSTS.test(host) && !/(^|\.)google\./.test(host);
  return { host, fillable, board: fillable ? null : boardName(host || 'the job board') };
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** Picks the company's own application page when Google lists one, so the assistant can fill it. */
export function bestApplyLink(j: Pick<JSearchJob, 'apply_options' | 'job_apply_link'>): string {
  const opts = (j.apply_options ?? []).filter((o) => o.apply_link);
  const own = opts.find((o) => o.is_direct && !NO_AUTOFILL_HOSTS.test(hostOf(o.apply_link!)));
  if (own) return own.apply_link!;
  const ats = opts.find((o) => /greenhouse\.io|lever\.co|ashbyhq\.com|myworkdayjobs\.com|smartrecruiters\.com|icims\.com|jobvite\.com|workable\.com|bamboohr\.com/i.test(o.apply_link!));
  if (ats) return ats.apply_link!;
  const notAggregator = opts.find((o) => !NO_AUTOFILL_HOSTS.test(hostOf(o.apply_link!)));
  if (notAggregator) return notAggregator.apply_link!;
  return j.job_apply_link || opts[0]?.apply_link || '';
}

/** JSearch moved its job search to /search-v2; older accounts may still have /search. */
const JSEARCH_PATHS = ['/search-v2', '/search'];
let jsearchPath: string | null = null;

/** Pulls the job list out of either response shape: { data: [...] } or { data: { jobs: [...] } }. */
export function jsearchJobs(body: unknown): JSearchJob[] {
  const d = (body as { data?: unknown })?.data;
  if (Array.isArray(d)) return d as JSearchJob[];
  const inner = d as { jobs?: unknown; data?: unknown } | undefined;
  if (Array.isArray(inner?.jobs)) return inner.jobs as JSearchJob[];
  if (Array.isArray(inner?.data)) return inner.data as JSearchJob[];
  return [];
}

async function jsearchCall(params: URLSearchParams, key: string): Promise<JSearchJob[]> {
  const headers = { 'x-rapidapi-key': key, 'x-rapidapi-host': 'jsearch.p.rapidapi.com' };
  const paths = jsearchPath ? [jsearchPath] : JSEARCH_PATHS;
  let lastError: unknown;
  for (const path of paths) {
    try {
      const body = await fetchJson<unknown>(`https://jsearch.p.rapidapi.com${path}?${params}`, { headers }, 30_000);
      jsearchPath = path;
      return jsearchJobs(body);
    } catch (e) {
      lastError = e;
      if ((e as { status?: number }).status !== 404) throw e;
    }
  }
  throw lastError;
}

export async function fetchJSearch(cfg: SearchConfig['jsearch'], key: string): Promise<RawJob[]> {
  const out: RawJob[] = [];
  let failures = 0;
  let lastError: unknown;
  for (const query of cfg.queries) {
    const params = new URLSearchParams({ query, page: '1', num_pages: '1', country: 'us', date_posted: cfg.datePosted });
    if (/\bremote\b/i.test(query)) params.set('work_from_home', 'true');
    try {
      for (const j of await jsearchCall(params, key)) {
        const place = j.job_location || [j.job_city, j.job_state].filter(Boolean).join(', ');
        const locations = splitLocations(place);
        if (j.job_is_remote) locations.push(`Remote, ${j.job_country || 'US'}`);
        const apply = bestApplyLink(j);
        out.push({
          source: 'jsearch',
          externalId: j.job_id,
          company: j.employer_name ?? 'Unknown company',
          title: j.job_title,
          locations,
          workplaceHint: j.job_is_remote ? 'remote' : undefined,
          countryHint: j.job_country,
          url: j.job_google_link || apply,
          applyUrl: apply,
          description: j.job_description ?? '',
          salary: j.job_min_salary ? `$${Math.round(j.job_min_salary).toLocaleString()}–$${Math.round(j.job_max_salary ?? j.job_min_salary).toLocaleString()}${j.job_salary_period ? ' / ' + j.job_salary_period.toLowerCase() : ''}` : undefined,
          postedAt: j.job_posted_at_datetime_utc,
        });
      }
    } catch (e) {
      failures++;
      lastError = e;
      // A rejected key or a missing endpoint fails every query the same way; stop instead of using up requests.
      if ([401, 403, 404].includes((e as { status?: number }).status ?? 0)) break;
    }
  }
  if (failures && !out.length) throw lastError;
  return out;
}
