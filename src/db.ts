import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { dataDir } from './paths.ts';
import { JOB_STATUSES, type Area, type Job, type JobStatus, type RunReport, type Workplace, type SourceName } from './types.ts';

let db: DatabaseSync | null = null;

export function openDb(file?: string): DatabaseSync {
  if (db) return db;
  db = new DatabaseSync(file ?? path.join(dataDir(), 'jobs.db'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      company TEXT NOT NULL,
      title TEXT NOT NULL,
      location TEXT NOT NULL,
      area TEXT NOT NULL,
      workplace TEXT NOT NULL,
      url TEXT NOT NULL,
      apply_url TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      salary TEXT,
      posted_at TEXT,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      dedupe_key TEXT NOT NULL,
      keyword_score INTEGER NOT NULL DEFAULT 0,
      ai_score INTEGER,
      ai_reason TEXT,
      ai_matches TEXT,
      ai_gaps TEXT,
      status TEXT NOT NULL DEFAULT 'new',
      notes TEXT NOT NULL DEFAULT '',
      follow_up TEXT,
      applied_at TEXT
    );
    CREATE INDEX IF NOT EXISTS jobs_dedupe ON jobs(dedupe_key);
    UPDATE jobs SET area = 'texas' WHERE area = 'dfw';
    CREATE TABLE IF NOT EXISTS runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      started_at TEXT NOT NULL,
      report TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS apply_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL,
      at TEXT NOT NULL,
      summary TEXT NOT NULL
    );
  `);
  return db;
}

export function closeDb(): void {
  db?.close();
  db = null;
}

export interface NewJob {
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
  dedupe_key: string;
  keyword_score: number;
}

/** Returns 'new', 'seen' (same id, refreshed) or 'duplicate' (same job from another source). */
export function upsertJob(j: NewJob, now = new Date().toISOString()): 'new' | 'seen' | 'duplicate' {
  const d = openDb();
  const existing = d.prepare('SELECT id FROM jobs WHERE id = ?').get(j.id) as { id: string } | undefined;
  if (existing) {
    d.prepare(
      `UPDATE jobs SET title=?, location=?, area=?, workplace=?, url=?, apply_url=?, description=?, salary=?,
       posted_at=COALESCE(?, posted_at), last_seen_at=?, keyword_score=? WHERE id=?`,
    ).run(j.title, j.location, j.area, j.workplace, j.url, j.apply_url, j.description, j.salary, j.posted_at, now, j.keyword_score, j.id);
    return 'seen';
  }
  const dup = d.prepare('SELECT id FROM jobs WHERE dedupe_key = ? LIMIT 1').get(j.dedupe_key) as { id: string } | undefined;
  if (dup) {
    d.prepare('UPDATE jobs SET last_seen_at=? WHERE id=?').run(now, dup.id);
    return 'duplicate';
  }
  d.prepare(
    `INSERT INTO jobs (id, source, company, title, location, area, workplace, url, apply_url, description, salary,
     posted_at, first_seen_at, last_seen_at, dedupe_key, keyword_score)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(j.id, j.source, j.company, j.title, j.location, j.area, j.workplace, j.url, j.apply_url, j.description, j.salary,
    j.posted_at, now, now, j.dedupe_key, j.keyword_score);
  return 'new';
}

export interface JobQuery {
  status?: string;
  area?: string;
  minScore?: number;
  q?: string;
  limit?: number;
  /** Leave out the description (the dashboard loads it per job). */
  slim?: boolean;
}

const SLIM_COLUMNS = `id, source, company, title, location, area, workplace, url, apply_url, '' AS description, salary, posted_at,
  first_seen_at, last_seen_at, dedupe_key, keyword_score, ai_score, ai_reason, ai_matches, ai_gaps, status, notes, follow_up, applied_at`;

export function listJobs(q: JobQuery = {}): Job[] {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (q.status === 'active') where.push(`status IN ('new','saved')`);
  else if (q.status && q.status !== 'all') {
    where.push('status = ?');
    args.push(q.status);
  }
  if (q.area === 'remote' || q.area === 'texas' || q.area === 'us') {
    where.push('area = ?');
    args.push(q.area);
  }
  if (q.minScore) {
    where.push('COALESCE(ai_score, keyword_score) >= ?');
    args.push(q.minScore);
  }
  if (q.q?.trim()) {
    where.push('(title LIKE ? OR company LIKE ? OR location LIKE ?)');
    const like = `%${q.q.trim()}%`;
    args.push(like, like, like);
  }
  const sql = `SELECT ${q.slim ? SLIM_COLUMNS : '*'} FROM jobs ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY CASE area WHEN 'remote' THEN 0 WHEN 'texas' THEN 1 ELSE 2 END,
      COALESCE(ai_score, keyword_score) DESC, COALESCE(posted_at, first_seen_at) DESC LIMIT ?`;
  args.push(q.limit ?? 1500);
  return openDb().prepare(sql).all(...args) as unknown as Job[];
}

export function getJob(id: string): Job | undefined {
  return openDb().prepare('SELECT * FROM jobs WHERE id = ?').get(id) as unknown as Job | undefined;
}

export function updateJob(id: string, patch: { status?: string; notes?: string; follow_up?: string | null; apply_url?: string }): Job | undefined {
  const job = getJob(id);
  if (!job) return undefined;
  const d = openDb();
  if (patch.status !== undefined) {
    if (!(JOB_STATUSES as readonly string[]).includes(patch.status)) throw new Error(`unknown status ${patch.status}`);
    const appliedAt = patch.status === 'applied' && !job.applied_at ? new Date().toISOString() : job.applied_at;
    d.prepare('UPDATE jobs SET status=?, applied_at=? WHERE id=?').run(patch.status, appliedAt, id);
  }
  if (patch.notes !== undefined) d.prepare('UPDATE jobs SET notes=? WHERE id=?').run(patch.notes.slice(0, 5000), id);
  if (patch.follow_up !== undefined) d.prepare('UPDATE jobs SET follow_up=? WHERE id=?').run(patch.follow_up || null, id);
  if (patch.apply_url !== undefined) {
    const u = patch.apply_url.trim();
    if (!/^https?:\/\/[^\s]+$/i.test(u)) throw new Error('The application link must start with http:// or https://');
    d.prepare('UPDATE jobs SET apply_url=? WHERE id=?').run(u.slice(0, 2000), id);
  }
  return getJob(id);
}

export function markApplied(id: string): void {
  const job = getJob(id);
  if (job && job.status !== 'applied' && !['interview', 'offer'].includes(job.status)) {
    updateJob(id, { status: 'applied' satisfies JobStatus });
  }
}

export function jobsNeedingAiScore(limit: number): Job[] {
  return openDb()
    .prepare(`SELECT * FROM jobs WHERE ai_score IS NULL AND status IN ('new','saved') ORDER BY keyword_score DESC, first_seen_at DESC LIMIT ?`)
    .all(limit) as unknown as Job[];
}

export function setAiScore(id: string, s: { score: number; reason: string; matches: string[]; gaps: string[] }): void {
  openDb()
    .prepare('UPDATE jobs SET ai_score=?, ai_reason=?, ai_matches=?, ai_gaps=? WHERE id=?')
    .run(Math.round(s.score), s.reason, JSON.stringify(s.matches), JSON.stringify(s.gaps), id);
}

export function saveRun(report: RunReport): void {
  openDb().prepare('INSERT INTO runs (started_at, report) VALUES (?, ?)').run(report.startedAt, JSON.stringify(report));
}

export function lastRun(): RunReport | null {
  const row = openDb().prepare('SELECT report FROM runs ORDER BY id DESC LIMIT 1').get() as { report: string } | undefined;
  return row ? (JSON.parse(row.report) as RunReport) : null;
}

export function getMeta(key: string): string | null {
  const row = openDb().prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setMeta(key: string, value: string): void {
  openDb().prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

export function logApply(jobId: string, summary: unknown): void {
  openDb().prepare('INSERT INTO apply_log (job_id, at, summary) VALUES (?, ?, ?)').run(jobId, new Date().toISOString(), JSON.stringify(summary));
}

export function counts(): Record<string, number> {
  const rows = openDb().prepare('SELECT status, COUNT(*) AS n FROM jobs GROUP BY status').all() as { status: string; n: number }[];
  return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
}
