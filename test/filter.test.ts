import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyLocation, titleMatches, tooOld } from '../src/filter.ts';
import { dedupeKey, keywordScore } from '../src/score.ts';
import { splitLocations } from '../src/sources/boards.ts';
import { bestApplyLink } from '../src/sources/aggregators.ts';
import type { SearchConfig } from '../src/types.ts';

const cfg = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'config', 'search.json'), 'utf8')) as SearchConfig;
const loc = (locations: string[], extra: { workplaceHint?: 'remote' | 'hybrid' | 'onsite'; countryHint?: string } = {}) =>
  classifyLocation({ locations, ...extra }, cfg.locations);

test('titles: SDET/QA roles in, unrelated "automation" and hardware roles out', () => {
  for (const t of ['Senior SDET', 'Software Development Engineer in Test II', 'QA Automation Engineer', 'Sr. Software Engineer, Test',
    'Senior Quality Engineer', 'Test Automation Lead', 'Automation Engineer (Playwright)', 'Software Engineer in Test - Payments']) {
    assert.ok(titleMatches(t, cfg.titles), t);
  }
  for (const t of ['Marketing Automation Engineer', 'Hardware Test Engineer', 'QA Intern', 'Director of Quality Engineering',
    'Manufacturing Test Technician', 'Senior Software Engineer', 'Network Automation Engineer', 'Data Quality Engineer']) {
    assert.ok(!titleMatches(t, cfg.titles), t);
  }
});

test('locations: DFW cities and remote US pass', () => {
  assert.equal(loc(['Plano, TX']).area, 'dfw');
  assert.equal(loc(['Dallas, Texas, United States']).area, 'dfw');
  assert.equal(loc(['Hybrid - Irving, TX']).workplace, 'hybrid');
  assert.equal(loc(['Remote - US']).area, 'remote');
  assert.equal(loc(['Remote (United States)']).area, 'remote');
  assert.equal(loc(['US-Remote']).area, 'remote');
  assert.equal(loc(['Anywhere in the US']).area, 'remote');
});

test('locations: "United States" alone counts as likely remote (the Mac bug)', () => {
  const v = loc(['United States']);
  assert.equal(v.ok, true);
  assert.equal(v.area, 'remote');
  assert.equal(v.assumedRemote, true);
});

test('locations: lists split on semicolons and pipes (the other Mac bug)', () => {
  assert.deepEqual(splitLocations('New York, NY; Remote - US'), ['New York, NY', 'Remote - US']);
  assert.equal(loc(splitLocations('San Francisco, CA | Dallas, TX')).area, 'dfw');
  assert.equal(loc(splitLocations('Toronto, ON; Remote, USA')).area, 'remote');
});

test('locations: other US cities and non-US remote are dropped', () => {
  assert.equal(loc(['New York, NY']).ok, false);
  assert.equal(loc(['Austin, TX']).ok, false);
  assert.equal(loc(['Remote - Canada']).ok, false);
  assert.equal(loc(['Remote, India']).ok, false);
  assert.equal(loc(['Remote - EMEA']).ok, false);
  assert.equal(loc(['Toronto, ON']).ok, false);
  assert.equal(loc(['Remote - Latin America']).ok, false);
  assert.equal(loc([]).ok, false);
});

test('locations: source says remote + US even when the text is a city', () => {
  assert.equal(loc(['San Francisco, CA'], { workplaceHint: 'remote', countryHint: 'US' }).area, 'remote');
  assert.equal(loc(['London'], { workplaceHint: 'remote', countryHint: 'GB' }).ok, false);
});

test('age filter', () => {
  const now = Date.parse('2026-12-01T00:00:00Z');
  assert.equal(tooOld('2026-11-20T00:00:00Z', 30, now), false);
  assert.equal(tooOld('2026-10-01T00:00:00Z', 30, now), true);
  assert.equal(tooOld(undefined, 30, now), false);
});

test('dedupe: same job on two sites has the same key', () => {
  assert.equal(dedupeKey('Acme, Inc.', 'Sr. SDET'), dedupeKey('Acme', 'Senior SDET'));
  assert.notEqual(dedupeKey('Acme', 'SDET'), dedupeKey('Acme', 'SDET II'));
});

test('keyword score rewards the core stack and seniority', () => {
  const strong = keywordScore({ title: 'Senior SDET', description: 'Playwright, TypeScript, Java, Selenium, Jenkins, API testing', area: 'remote' }, cfg.skills);
  const weak = keywordScore({ title: 'QA Analyst', description: 'Manual test cases in Excel', area: 'remote' }, cfg.skills);
  assert.ok(strong >= 80, String(strong));
  assert.ok(weak < 40, String(weak));
});

test('JSearch: prefer the company\'s own application page over LinkedIn/Indeed', () => {
  assert.equal(bestApplyLink({
    job_apply_link: 'https://www.linkedin.com/jobs/view/1',
    apply_options: [
      { publisher: 'LinkedIn', apply_link: 'https://www.linkedin.com/jobs/view/1', is_direct: false },
      { publisher: 'Acme', apply_link: 'https://boards.greenhouse.io/acme/jobs/9', is_direct: true },
    ],
  }), 'https://boards.greenhouse.io/acme/jobs/9');
  assert.equal(bestApplyLink({ job_apply_link: 'https://www.indeed.com/x', apply_options: [] }), 'https://www.indeed.com/x');
});

test('JSearch: reads both response shapes and falls back from /search-v2 to /search', async () => {
  const { jsearchJobs, fetchJSearch } = await import('../src/sources/aggregators.ts');
  const job = { job_id: 'j1', job_title: 'Senior SDET', employer_name: 'Acme', job_city: 'Plano', job_state: 'TX', job_country: 'US', job_apply_link: 'https://boards.greenhouse.io/acme/jobs/1' };
  assert.equal(jsearchJobs({ data: [job] }).length, 1);
  assert.equal(jsearchJobs({ status: 'OK', data: { jobs: [job], cursor: 'x' } }).length, 1);
  assert.equal(jsearchJobs({ status: 'ERROR' }).length, 0);

  const realFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (url: string | URL | Request) => {
    const u = String(url);
    calls.push(new URL(u).pathname);
    if (u.includes('/search-v2')) return new Response('{"message":"Endpoint does not exist"}', { status: 404 });
    return new Response(JSON.stringify({ data: [job] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    const jobs = await fetchJSearch({ queries: ['SDET in Dallas, TX', 'SDET remote'], datePosted: 'week', minHoursBetweenRuns: 20 }, 'k');
    assert.equal(jobs.length, 2);
    assert.equal(jobs[0].company, 'Acme');
    assert.deepEqual(calls, ['/search-v2', '/search', '/search'], 'remembers the working path');
  } finally {
    globalThis.fetch = realFetch;
  }
});
