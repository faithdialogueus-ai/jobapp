import { daysAgo, escapeRegex, hasPhrase, normalizeText } from './util.ts';
import type { Area, RawJob, SearchConfig, Workplace } from './types.ts';

export function titleMatches(title: string, cfg: SearchConfig['titles']): boolean {
  const t = normalizeText(title);
  if (!cfg.include.some((p) => hasPhrase(t, normalizeText(p)))) return false;
  return !cfg.exclude.some((p) => hasPhrase(t, normalizeText(p)));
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

export function classifyLocation(job: Pick<RawJob, 'locations' | 'workplaceHint' | 'countryHint'>, cfg: SearchConfig['locations']): LocationVerdict {
  const parts = job.locations.map((l) => l.trim()).filter(Boolean);
  const display = parts.join(' · ') || (job.workplaceHint === 'remote' ? 'Remote' : '');
  const countryIsUS = job.countryHint ? US_COUNTRY_RE.test(job.countryHint.trim()) : undefined;
  const dfwRe = new RegExp(`(^|[^a-z])(${cfg.dfwCities.map((c) => escapeRegex(c.toLowerCase())).join('|')}|dallas[- ]fort worth)($|[^a-z])`, 'i');

  let dfw: Workplace | null = null;
  let remote = false;
  let assumedRemote = false;
  let lastReason = parts.length ? 'not in DFW and not remote (US)' : 'no location given';

  for (const raw of parts) {
    const p = raw.toLowerCase().replace(/\s+/g, ' ');
    if (dfwRe.test(p)) {
      dfw = workplaceFromText(p, job.workplaceHint);
      continue;
    }
    const isRemote = REMOTE_RE.test(p);
    const nonUS = NON_US_RE.test(p);
    const us = US_RE.test(p);
    if (isRemote) {
      if (nonUS && !us) {
        lastReason = 'remote, but outside the US';
        continue;
      }
      if (!us && countryIsUS === false) {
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
    if (nonUS) lastReason = 'outside the US';
  }

  // The source says remote even though the location text is a city (e.g. Lever "San Francisco" + workplaceType remote).
  if (!remote && dfw === null && job.workplaceHint === 'remote') {
    const anyNonUS = parts.some((p) => NON_US_RE.test(p) && !US_RE.test(p));
    if (countryIsUS === true || (countryIsUS === undefined && !anyNonUS)) remote = true;
    else lastReason = 'remote, but outside the US';
  }

  if (dfw !== null) {
    const allowed = dfw === 'remote' ? cfg.allowRemote : dfw === 'hybrid' ? cfg.allowHybrid : cfg.allowOnsite || dfw === 'unknown';
    if (allowed) return { ok: true, area: 'dfw', workplace: dfw, display };
    lastReason = `DFW ${dfw} roles are turned off`;
  }
  if (remote) {
    if (!cfg.allowRemote) return { ok: false, workplace: 'remote', display, reason: 'remote roles are turned off' };
    return { ok: true, area: 'remote', workplace: 'remote', display: display || 'Remote', assumedRemote };
  }
  return { ok: false, workplace: workplaceFromText(parts.join(' '), job.workplaceHint), display, reason: lastReason };
}

export function tooOld(postedAt: string | undefined, maxAgeDays: number, now = Date.now()): boolean {
  const age = daysAgo(postedAt, now);
  return age !== null && age > maxAgeDays;
}
