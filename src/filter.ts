import { daysAgo, escapeRegex, hasPhrase, normalizeText } from './util.ts';
import type { Area, RawJob, SearchConfig, Workplace } from './types.ts';

/**
 * Software-testing titles are always kept. General QA/test titles ("QA Analyst", "Test Engineer", "Tester")
 * are kept only when the description shows it's software work, so call-center or factory QA stays out.
 */
export function titleMatches(title: string, cfg: SearchConfig['titles'], description = ''): boolean {
  const t = normalizeText(title);
  if (cfg.exclude.some((p) => hasPhrase(t, normalizeText(p)))) return false;
  if (cfg.always.some((p) => hasPhrase(t, normalizeText(p)))) return true;
  if (!cfg.ifSoftware.some((p) => hasPhrase(t, normalizeText(p)))) return false;
  const d = normalizeText(description);
  const hits = cfg.softwareSignals.filter((w) => hasPhrase(d, normalizeText(w))).length;
  return hits >= (d.length < 1000 ? 1 : 2);
}

const NON_US = [
  'canada', 'toronto', 'vancouver', 'montreal', 'ontario', 'quebec', 'british columbia', 'alberta', 'mexico',
  'brazil', 'argentina', 'colombia', 'chile', 'peru', 'costa rica', 'uruguay', 'united kingdom', 'england',
  'scotland', 'london', 'ireland', 'dublin', 'germany', 'berlin', 'munich', 'france', 'paris', 'spain', 'madrid',
  'barcelona', 'poland', 'warsaw', 'krakow', 'portugal', 'lisbon', 'netherlands', 'amsterdam', 'belgium',
  'switzerland', 'zurich', 'austria', 'italy', 'milan', 'sweden', 'stockholm', 'denmark', 'norway', 'finland',
  'czech', 'prague', 'hungary', 'romania', 'bulgaria', 'ukraine', 'serbia', 'croatia', 'greece', 'estonia',
  'lithuania', 'latvia', 'india', 'bangalore', 'bengaluru', 'hyderabad', 'pune', 'chennai', 'noida', 'gurgaon',
  'gurugram', 'mumbai', 'delhi', 'philippines', 'manila', 'singapore', 'malaysia', 'indonesia', 'vietnam',
  'thailand', 'australia', 'sydney', 'melbourne', 'new zealand', 'japan', 'tokyo', 'korea', 'seoul', 'china',
  'shanghai', 'beijing', 'hong kong', 'taiwan', 'israel', 'tel aviv', 'turkey', 'istanbul', 'egypt', 'nigeria',
  'kenya', 'south africa', 'pakistan', 'bangladesh', 'sri lanka', 'dubai', 'saudi', 'qatar', 'emea', 'apac',
  'latam', 'latin america', 'south america', 'central america', 'europe', 'uk', 'uae', 'eu',
];
const NON_US_RE = new RegExp(`(^|[^a-z])(${NON_US.map(escapeRegex).join('|')})($|[^a-z])`, 'i');

const US_STATES = [
  'alabama', 'alaska', 'arizona', 'arkansas', 'california', 'colorado', 'connecticut', 'delaware', 'florida',
  'georgia', 'hawaii', 'idaho', 'illinois', 'indiana', 'iowa', 'kansas', 'kentucky', 'louisiana', 'maine',
  'maryland', 'massachusetts', 'michigan', 'minnesota', 'mississippi', 'missouri', 'montana', 'nebraska',
  'nevada', 'new hampshire', 'new jersey', 'new mexico', 'new york', 'north carolina', 'north dakota', 'ohio',
  'oklahoma', 'oregon', 'pennsylvania', 'rhode island', 'south carolina', 'south dakota', 'tennessee', 'texas',
  'utah', 'vermont', 'virginia', 'washington', 'west virginia', 'wisconsin', 'wyoming',
];
const US_ABBR = 'al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy|dc';
const US_RE = new RegExp(
  `(united states|\\busa\\b|\\bu\\.s\\.?|\\bus\\b|north america|${US_STATES.join('|')}|,\\s*(${US_ABBR})\\b)`,
  'i',
);
const BARE_US_RE = /^(united states( of america)?|usa|us|u\.s\.?a?\.?|north america|anywhere in (the )?(us|u\.s\.|united states))$/i;
const REMOTE_RE = /\b(remote|anywhere|work from home|wfh|distributed|virtual|telecommute)\b/i;
const US_COUNTRY_RE = /^(us|usa|united states|united states of america|u\.s\.)$/i;

export interface LocationVerdict {
  ok: boolean;
  area?: Area;
  workplace: Workplace;
  display: string;
  reason?: string;
  /** Set when the job counted as remote only because its location said "United States". */
  assumedRemote?: boolean;
}

function workplaceFromText(t: string, hint?: Workplace): Workplace {
  if (/\bhybrid\b/i.test(t)) return 'hybrid';
  if (REMOTE_RE.test(t)) return 'remote';
  if (/on-?site|in office|in-office/i.test(t)) return 'onsite';
  return hint ?? 'unknown';
}

const wordsRe = (list: string[]) => new RegExp(`(^|[^a-z])(${list.map((c) => escapeRegex(c.toLowerCase())).join('|')})($|[^a-z])`, 'i');
const TEXAS_RE = /\btexas\b|,\s*tx\b|^tx$|\btx\s*\d{5}\b/i;

/**
 * Sorts a job into remote (US), Texas or other US. Jobs outside the US, or whose location can't be placed, are dropped.
 */
export function classifyLocation(job: Pick<RawJob, 'locations' | 'workplaceHint' | 'countryHint'>, cfg: SearchConfig['locations']): LocationVerdict {
  const parts = job.locations.map((l) => l.trim()).filter(Boolean);
  const display = parts.join(' · ') || (job.workplaceHint === 'remote' ? 'Remote' : '');
  const countryIsUS = job.countryHint ? US_COUNTRY_RE.test(job.countryHint.trim()) : undefined;
  const texasCity = wordsRe(cfg.texasCities);
  const usCity = wordsRe(cfg.usCities);

  let remote = false;
  let assumedRemote = false;
  let texas: Workplace | null = null;
  let us: Workplace | null = null;
  let lastReason = parts.length ? "can't tell if it's in the US" : 'no location given';

  for (const raw of parts) {
    const p = raw.toLowerCase().replace(/\s+/g, ' ');
    const isRemote = REMOTE_RE.test(p);
    const nonUS = NON_US_RE.test(p);
    const usMark = US_RE.test(p);
    const inTexas = TEXAS_RE.test(p) || (texasCity.test(p) && !nonUS);
    if (isRemote) {
      if ((nonUS && !usMark && !inTexas) || (!usMark && !inTexas && countryIsUS === false)) {
        lastReason = 'remote, but outside the US';
        continue;
      }
      remote = true;
      continue;
    }
    if (BARE_US_RE.test(p.replace(/[()]/g, '').trim())) {
      remote = true;
      assumedRemote = true;
      continue;
    }
    if (inTexas) {
      texas = workplaceFromText(p, job.workplaceHint);
      continue;
    }
    if (nonUS && !usMark) {
      lastReason = 'outside the US';
      continue;
    }
    if (usMark || usCity.test(p) || countryIsUS === true) {
      us = workplaceFromText(p, job.workplaceHint);
      continue;
    }
  }

  // The source says remote even though the location text is a city (e.g. Lever "San Francisco" + workplaceType remote).
  if (!remote && job.workplaceHint === 'remote') {
    const anyNonUS = parts.some((p) => NON_US_RE.test(p) && !US_RE.test(p));
    if (countryIsUS === true || (countryIsUS === undefined && !anyNonUS)) remote = true;
  }

  const g = cfg.groups;
  if (remote && g.remote) return { ok: true, area: 'remote', workplace: 'remote', display: display || 'Remote', assumedRemote };
  if (texas !== null && g.texas) return { ok: true, area: 'texas', workplace: texas, display };
  if (us !== null && g.otherUS) return { ok: true, area: 'us', workplace: us, display };
  if (remote || texas !== null || us !== null) lastReason = 'that group is turned off in config/search.json';
  return { ok: false, workplace: workplaceFromText(parts.join(' '), job.workplaceHint), display, reason: lastReason };
}

export function tooOld(postedAt: string | undefined, maxAgeDays: number, now = Date.now()): boolean {
  const age = daysAgo(postedAt, now);
  return age !== null && age > maxAgeDays;
}
