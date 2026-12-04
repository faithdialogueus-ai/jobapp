/** Choosing the right option in a dropdown or radio group for an answer. */

const DECLINE_RE = /decline|don.?t wish|do not wish|prefer not|not (to )?(answer|disclose|say|specify|self.?identify)|choose not|i don.?t want|do not want|rather not/i;

function norm(s: string): string {
  return s.toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9+' ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function words(s: string): string[] {
  return norm(s).split(' ').filter((w) => w.length > 1);
}

/** Parses "5-7 years", "7+ years", "Less than 1 year", "10 or more" into a range. */
export function parseRange(label: string): { min: number; max: number } | null {
  const s = norm(label);
  let m = /(\d+)\s*(?:-|to)\s*(\d+)/.exec(label.toLowerCase().replace(/[–—]/g, '-'));
  if (m) return { min: Number(m[1]), max: Number(m[2]) };
  m = /(\d+)\s*(?:\+|or more|plus)/.exec(label.toLowerCase());
  if (m) return { min: Number(m[1]), max: Infinity };
  m = /(?:more than|over|at least)\s*(\d+)/.exec(s);
  if (m) return { min: Number(m[1]) + (/(more than|over)/.test(s) ? 0.01 : 0), max: Infinity };
  m = /(?:less than|under|fewer than)\s*(\d+)/.exec(s);
  if (m) return { min: 0, max: Number(m[1]) - 0.01 };
  m = /^(\d+)\s*(years?)?$/.exec(s);
  if (m) return { min: Number(m[1]), max: Number(m[1]) };
  return null;
}

/**
 * Returns the index of the option that best matches `answer`, or -1 when no option is a safe match.
 * Never guesses: a wrong pick on an application is worse than leaving the field for the user.
 */
export function pickOption(options: string[], answer: string): number {
  const a = norm(answer);
  if (!a || !options.length) return -1;
  const opts = options.map(norm);

  // Exact
  let i = opts.indexOf(a);
  if (i >= 0) return i;

  // "Decline to self-identify" and its many spellings
  if (DECLINE_RE.test(answer)) return options.findIndex((o) => DECLINE_RE.test(o));

  // Yes / No: options often read "Yes, I will require sponsorship" or "No - I am authorized"
  if (a === 'yes' || a === 'no') {
    const hits = opts.map((o, idx) => ({ o, idx })).filter(({ o }) => o === a || o.startsWith(a + ' '));
    return hits.length === 1 ? hits[0].idx : -1;
  }

  // Numbers: years of experience into ranges
  if (/^\d+(\.\d+)?$/.test(a)) {
    const n = Number(a);
    const fits = options.map((o, idx) => ({ r: parseRange(o), idx })).filter(({ r }) => r && n >= r.min && n <= r.max);
    if (fits.length === 1) return fits[0].idx;
    if (fits.length > 1) return fits.sort((x, y) => (x.r!.max - x.r!.min) - (y.r!.max - y.r!.min))[0].idx;
    return -1;
  }

  // Option starts with the answer, or the answer starts with the option
  const starts = opts.map((o, idx) => ({ o, idx })).filter(({ o }) => o.startsWith(a) || a.startsWith(o));
  if (starts.length === 1) return starts[0].idx;

  // Whole-word containment
  const contains = opts.map((o, idx) => ({ o, idx })).filter(({ o }) => new RegExp(`(^| )${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`).test(o));
  if (contains.length === 1) return contains[0].idx;

  // Word overlap: most of the answer's words appear in exactly one best option
  const aw = words(answer);
  if (aw.length) {
    const scored = options.map((o, idx) => {
      const ow = new Set(words(o));
      return { idx, s: aw.filter((w) => ow.has(w)).length / aw.length };
    });
    const best = Math.max(...scored.map((x) => x.s));
    const top = scored.filter((x) => x.s === best);
    if (best >= 0.6 && top.length === 1) return top[0].idx;
  }
  i = -1;
  return i;
}

const STATES: Record<string, string> = {
  al: 'alabama', ak: 'alaska', az: 'arizona', ar: 'arkansas', ca: 'california', co: 'colorado', ct: 'connecticut',
  de: 'delaware', fl: 'florida', ga: 'georgia', hi: 'hawaii', id: 'idaho', il: 'illinois', in: 'indiana', ia: 'iowa',
  ks: 'kansas', ky: 'kentucky', la: 'louisiana', me: 'maine', md: 'maryland', ma: 'massachusetts', mi: 'michigan',
  mn: 'minnesota', ms: 'mississippi', mo: 'missouri', mt: 'montana', ne: 'nebraska', nv: 'nevada', nh: 'new hampshire',
  nj: 'new jersey', nm: 'new mexico', ny: 'new york', nc: 'north carolina', nd: 'north dakota', oh: 'ohio', ok: 'oklahoma',
  or: 'oregon', pa: 'pennsylvania', ri: 'rhode island', sc: 'south carolina', sd: 'south dakota', tn: 'tennessee',
  tx: 'texas', ut: 'utah', vt: 'vermont', va: 'virginia', wa: 'washington', wv: 'west virginia', wi: 'wisconsin',
  wy: 'wyoming', dc: 'district of columbia',
};

/**
 * For place suggestions ("Plano, TX" → "Plano, Texas, United States"): the option must start with the city,
 * and when several do, the one in the same state wins. Returns -1 if no option starts with the city.
 */
export function pickPlace(options: string[], value: string): number {
  const exact = pickOption(options, value);
  if (exact >= 0) return exact;
  const [city, ...rest] = value.split(',').map((x) => x.trim().toLowerCase());
  if (!city) return -1;
  const candidates = options.map((o, idx) => ({ o: o.toLowerCase(), idx })).filter(({ o }) => o.startsWith(city));
  if (!candidates.length) return -1;
  const st = (rest[0] ?? '').replace(/\./g, '');
  const stateName = STATES[st] ?? st;
  if (stateName) {
    const inState = candidates.find(({ o }) => o.includes(stateName) || new RegExp(`(^|[^a-z])${st}([^a-z]|$)`).test(o));
    if (inState) return inState.idx;
  }
  return candidates.length === 1 || !stateName ? candidates[0].idx : -1;
}
