import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { PUBLIC_DIR } from './paths.ts';
import { counts, getJob, lastRun, listJobs, updateJob } from './db.ts';
import { explainReport, isRunning, runSearch } from './search.ts';
import { loadProfile, missingForApply, saveProfile, saveResumeFile } from './profile.ts';
import { KEY_NAMES, hasKey, saveKeys, type KeyName } from './envfile.ts';
import { loadSearchConfig } from './config.ts';
import { applyStatus, startApply } from './apply/assistant.ts';
import { applyInfo } from './sources/aggregators.ts';
import type { Job } from './types.ts';

const withApply = (j: Job) => {
  const a = applyInfo(j.apply_url || j.url);
  return { ...j, apply_host: a.host, fillable: a.fillable, board: a.board };
};
import { dataDir } from './paths.ts';

const STATIC: Record<string, string> = {
  '/': 'index.html',
  '/index.html': 'index.html',
  '/app.js': 'app.js',
  '/styles.css': 'styles.css',
};
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

class BadRequest extends Error {}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new BadRequest('Request too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson<T>(req: http.IncomingMessage): Promise<T> {
  const buf = await readBody(req, 1_000_000);
  try {
    return JSON.parse(buf.toString('utf8') || '{}') as T;
  } catch {
    throw new BadRequest('Invalid JSON');
  }
}

export function startServer(port: number): Promise<http.Server> {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const host = (req.headers.host ?? '').split(':')[0];
      // Only this computer's browser may talk to the app (blocks DNS-rebinding tricks).
      if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) return send(res, 403, { error: 'Forbidden host' });

      const staticFile = STATIC[url.pathname];
      if (req.method === 'GET' && staticFile) {
        const file = path.join(PUBLIC_DIR, staticFile);
        res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'text/plain', 'cache-control': 'no-store' });
        res.end(fs.readFileSync(file));
        return;
      }
      if (!url.pathname.startsWith('/api/')) return send(res, 404, { error: 'Not found' });
      // Other websites can't send this header without a preflight we never approve, so they can't change anything here.
      if (req.method !== 'GET' && req.headers['x-jobapp'] !== '1') return send(res, 403, { error: 'Missing x-jobapp header' });

      const route = `${req.method} ${url.pathname}`;
      const jobMatch = /^\/api\/jobs\/([^/]+)(\/apply)?$/.exec(url.pathname);

      if (route === 'GET /api/jobs') {
        const jobs = listJobs({
          status: url.searchParams.get('status') ?? 'active',
          area: url.searchParams.get('area') ?? '',
          minScore: Number(url.searchParams.get('minScore') ?? 0) || 0,
          q: url.searchParams.get('q') ?? '',
          slim: url.searchParams.get('slim') === '1',
          limit: Math.min(Number(url.searchParams.get('limit') ?? 1500) || 1500, 5000),
        });
        return send(res, 200, { jobs: jobs.map(withApply), counts: counts() });
      }
      if (jobMatch && req.method === 'GET' && !jobMatch[2]) {
        const job = getJob(decodeURIComponent(jobMatch[1]));
        return job ? send(res, 200, { job: withApply(job) }) : send(res, 404, { error: 'Job not found' });
      }
      if (jobMatch && req.method === 'PATCH' && !jobMatch[2]) {
        const body = await readJson<{ status?: string; notes?: string; follow_up?: string | null; apply_url?: string }>(req);
        const job = updateJob(decodeURIComponent(jobMatch[1]), body);
        return job ? send(res, 200, { job: withApply(job) }) : send(res, 404, { error: 'Job not found' });
      }
      if (jobMatch && req.method === 'POST' && jobMatch[2]) {
        const id = decodeURIComponent(jobMatch[1]);
        if (!getJob(id)) return send(res, 404, { error: 'Job not found' });
        const result = await startApply(id);
        return send(res, result.ok ? 200 : 400, result);
      }
      if (route === 'GET /api/apply/status') return send(res, 200, { sessions: applyStatus() });

      if (route === 'POST /api/search/run') {
        if (!isRunning()) runSearch({ forceJSearch: url.searchParams.get('forceJSearch') === '1' }).catch((e) => console.error('Search failed:', e));
        return send(res, 202, { running: true });
      }
      if (route === 'GET /api/search/status') {
        const last = lastRun();
        return send(res, 200, { running: isRunning(), last, explain: last ? explainReport(last) : [] });
      }

      if (route === 'GET /api/settings') {
        const keys = Object.fromEntries(KEY_NAMES.map((k) => [k, hasKey(k)]));
        return send(res, 200, { config: loadSearchConfig(), keys, dataDir: dataDir(), platform: process.platform });
      }
      if (route === 'POST /api/keys') {
        const body = await readJson<Partial<Record<KeyName, string>>>(req);
        const saved = saveKeys(body);
        return send(res, 200, { saved, keys: Object.fromEntries(KEY_NAMES.map((k) => [k, hasKey(k)])) });
      }

      if (route === 'GET /api/profile') {
        const p = loadProfile();
        return send(res, 200, { profile: p, missing: missingForApply(p) });
      }
      if (route === 'PUT /api/profile') {
        const p = saveProfile(await readJson(req));
        return send(res, 200, { profile: p, missing: missingForApply(p) });
      }
      if (route === 'POST /api/profile/resume') {
        const name = url.searchParams.get('name') ?? '';
        const bytes = await readBody(req, 11 * 1024 * 1024);
        const p = saveResumeFile(name, bytes);
        return send(res, 200, { profile: p, missing: missingForApply(p) });
      }
      return send(res, 404, { error: 'Not found' });
    } catch (e) {
      const status = e instanceof BadRequest || /must be|must start|larger than|unknown status/.test((e as Error).message) ? 400 : 500;
      if (status === 500) console.error(e);
      send(res, status, { error: (e as Error).message });
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
