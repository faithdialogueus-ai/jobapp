export type SourceName = 'greenhouse' | 'lever' | 'ashby' | 'adzuna' | 'jsearch';
export type Workplace = 'remote' | 'hybrid' | 'onsite' | 'unknown';
/** Dashboard groups, in display order: remote (US), Texas, the rest of the US. */
export type Area = 'remote' | 'texas' | 'us';
export const AREAS: Area[] = ['remote', 'texas', 'us'];

export const JOB_STATUSES = ['new', 'saved', 'applied', 'interview', 'offer', 'rejected', 'skipped'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/** One job as a source returns it, before filtering. */
export interface RawJob {
  source: SourceName;
  externalId: string;
  company: string;
  title: string;
  /** Raw location strings; a source may list several. */
  locations: string[];
  /** What the source itself says about remote/hybrid/on-site, when it says anything. */
  workplaceHint?: Workplace;
  /** ISO country code or name the source gives, when it gives one. */
  countryHint?: string;
  /** The job posting page. */
  url: string;
  /** The best page for the application form. */
  applyUrl?: string;
  description: string;
  salary?: string;
  /** ISO date. */
  postedAt?: string;
}

/** A job as stored in the database. */
export interface Job {
  id: string;
  source: SourceName;
  company: string;
  title: string;
  location: string;
  area: Area;
  workplace: Workplace;
  url: string;
  apply_url: string;
  description: string;
  salary: string | null;
  posted_at: string | null;
  first_seen_at: string;
  last_seen_at: string;
  dedupe_key: string;
  keyword_score: number;
  ai_score: number | null;
  ai_reason: string | null;
  ai_matches: string | null;
  ai_gaps: string | null;
  status: JobStatus;
  notes: string;
  follow_up: string | null;
  applied_at: string | null;
}

export interface SearchConfig {
  titles: { always: string[]; ifSoftware: string[]; exclude: string[]; softwareSignals: string[] };
  locations: { groups: { remote: boolean; texas: boolean; otherUS: boolean }; texasCities: string[]; usCities: string[] };
  maxAgeDays: number;
  skills: Record<string, number>;
  adzuna: { queries: string[]; maxDaysOld: number };
  jsearch: { queries: string[]; datePosted: string; minHoursBetweenRuns: number };
  ai: { scoreModel: string; draftModel: string; maxJobsScoredPerRun: number };
  dailyRunTime: string;
  notifyMinScore: number;
  port: number;
  browser: 'auto' | 'msedge' | 'chrome' | 'chromium';
}

export interface CompanyBoard {
  token: string;
  name: string;
  note?: string;
}

export interface CompaniesConfig {
  greenhouse: CompanyBoard[];
  lever: CompanyBoard[];
  ashby: CompanyBoard[];
}

export interface SourceResult {
  source: SourceName;
  label: string;
  state: 'ok' | 'error' | 'off' | 'skipped';
  fetched: number;
  message?: string;
}

export interface RunReport {
  startedAt: string;
  finishedAt: string;
  sources: SourceResult[];
  fetched: number;
  titleMatched: number;
  droppedLocation: number;
  droppedAge: number;
  duplicates: number;
  kept: number;
  newJobs: number;
  aiScored: number;
  aiError?: string;
  /** Jobs with a matching title that were dropped, with the reason, so an empty result explains itself. */
  nearMisses: { company: string; title: string; location: string; reason: string }[];
  locationReasons: Record<string, number>;
}
