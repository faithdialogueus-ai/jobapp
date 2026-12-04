import { fetchJson, htmlToText } from '../util.ts';
import type { CompanyBoard, RawJob, Workplace } from '../types.ts';

/* ---------- Greenhouse: https://developers.greenhouse.io/job-board.html ---------- */

interface GhJob {
  id: number;
  title: string;
  absolute_url: string;
  location?: { name?: string };
  updated_at?: string;
  first_published?: string;
  content?: string;
  company_name?: string;
}

export async function fetchGreenhouse(board: CompanyBoard): Promise<RawJob[]> {
  const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board.token)}/jobs?content=true`;
  const data = await fetchJson<{ jobs?: GhJob[] }>(url);
  return (data.jobs ?? []).map((j) => ({
    source: 'greenhouse' as const,
    externalId: `${board.token}:${j.id}`,
    company: board.name || j.company_name || board.token,
    title: j.title ?? '',
    locations: splitLocations(j.location?.name ?? ''),
    url: j.absolute_url,
    // The embeddable form shows the application on its own, which is the easiest page to fill.
    applyUrl: `https://boards.greenhouse.io/embed/job_app?for=${encodeURIComponent(board.token)}&token=${j.id}`,
    description: htmlToText(j.content ?? ''),
    postedAt: j.first_published ?? j.updated_at,
  }));
}

/* ---------- Lever: https://github.com/lever/postings-api ---------- */

interface LeverJob {
  id: string;
  text: string;
  hostedUrl: string;
  applyUrl?: string;
  createdAt?: number;
  categories?: { location?: string; allLocations?: string[]; commitment?: string };
  workplaceType?: string;
  country?: string;
  descriptionPlain?: string;
  additionalPlain?: string;
  lists?: { text?: string; content?: string }[];
  salaryRange?: { min?: number; max?: number; currency?: string; interval?: string };
}

export async function fetchLever(board: CompanyBoard): Promise<RawJob[]> {
  const url = `https://api.lever.co/v0/postings/${encodeURIComponent(board.token)}?mode=json`;
  const data = await fetchJson<LeverJob[]>(url);
  return (Array.isArray(data) ? data : []).map((j) => {
    const lists = (j.lists ?? []).map((l) => `${l.text ?? ''}\n${htmlToText(l.content ?? '')}`).join('\n\n');
    const locs = j.categories?.allLocations?.length ? j.categories.allLocations : splitLocations(j.categories?.location ?? '');
    const sr = j.salaryRange;
    return {
      source: 'lever' as const,
      externalId: `${board.token}:${j.id}`,
      company: board.name || board.token,
      title: j.text ?? '',
      locations: locs,
      workplaceHint: leverWorkplace(j.workplaceType),
      countryHint: j.country,
      url: j.hostedUrl,
      applyUrl: j.applyUrl || `${j.hostedUrl}/apply`,
      description: [j.descriptionPlain ?? '', lists, j.additionalPlain ?? ''].join('\n\n').trim(),
      salary: sr?.min ? `${sr.currency ?? ''} ${sr.min.toLocaleString()}–${(sr.max ?? sr.min).toLocaleString()} ${sr.interval ?? ''}`.trim() : undefined,
      postedAt: j.createdAt ? new Date(j.createdAt).toISOString() : undefined,
    };
  });
}

function leverWorkplace(w?: string): Workplace | undefined {
  if (w === 'remote') return 'remote';
  if (w === 'hybrid') return 'hybrid';
  if (w === 'on-site' || w === 'onsite') return 'onsite';
  return undefined;
}

/* ---------- Ashby: https://developers.ashbyhq.com/docs/public-job-posting-api ---------- */

interface AshbyJob {
  id?: string;
  title: string;
  location?: string;
  secondaryLocations?: { location?: string }[];
  isRemote?: boolean;
  workplaceType?: string;
  isListed?: boolean;
  publishedAt?: string;
  jobUrl: string;
  applyUrl?: string;
  descriptionPlain?: string;
  descriptionHtml?: string;
  address?: { postalAddress?: { addressCountry?: string } };
  compensation?: { compensationTierSummary?: string };
}

export async function fetchAshby(board: CompanyBoard): Promise<RawJob[]> {
  const url = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board.token)}?includeCompensation=true`;
  const data = await fetchJson<{ jobs?: AshbyJob[] }>(url);
  return (data.jobs ?? [])
    .filter((j) => j.isListed !== false)
    .map((j) => {
      const wt = (j.workplaceType ?? '').toLowerCase();
      const workplaceHint: Workplace | undefined = j.isRemote || wt === 'remote' ? 'remote' : wt === 'hybrid' ? 'hybrid' : wt === 'onsite' ? 'onsite' : undefined;
      const id = j.id ?? j.jobUrl.split('/').filter(Boolean).pop() ?? j.title;
      return {
        source: 'ashby' as const,
        externalId: `${board.token}:${id}`,
        company: board.name || board.token,
        title: j.title ?? '',
        locations: [j.location ?? '', ...(j.secondaryLocations ?? []).map((s) => s.location ?? '')].filter(Boolean),
        workplaceHint,
        countryHint: j.address?.postalAddress?.addressCountry,
        url: j.jobUrl,
        applyUrl: j.applyUrl || `${j.jobUrl.replace(/\/$/, '')}/application`,
        description: j.descriptionPlain || htmlToText(j.descriptionHtml ?? ''),
        salary: j.compensation?.compensationTierSummary,
        postedAt: j.publishedAt,
      };
    });
}

/** "Dallas, TX; Remote - US" or "Dallas, TX | Austin, TX" → separate entries. */
export function splitLocations(s: string): string[] {
  return s
    .split(/\s*(?:;|\||\/|\bor\b|•)\s*/i)
    .map((x) => x.trim())
    .filter(Boolean);
}
