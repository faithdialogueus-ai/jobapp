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

const SW = 'We test web applications and APIs. Write test cases, log defects in JIRA, regression testing in an Agile team.';
const CALL = 'Monitor customer calls and score agent performance. Coach representatives on call quality.';
const FACTORY = 'Inspect parts on the production line, maintain ISO 9001 records and run gauge studies for our plant.';

test('titles: software testing titles always in', () => {
  for (const t of ['Senior SDET', 'Software Development Engineer in Test II', 'QA Automation Engineer', 'Sr. Software Engineer, Test',
    'Test Automation Lead', 'Software QA Engineer', 'SQA Analyst', 'Software Tester', 'Playwright Automation Engineer']) {
    assert.ok(titleMatches(t, cfg.titles, ''), t);
  }
});

test('titles: general QA/test titles in only when the job is software', () => {
  for (const t of ['QA Analyst', 'Manual QA Tester', 'QA Engineer', 'Quality Assurance Analyst', 'UAT Tester', 'Test Engineer',
    'Senior Quality Engineer', 'QA Lead', 'Automation Engineer', 'Test Analyst']) {
    assert.ok(titleMatches(t, cfg.titles, SW), `${t} (software)`);
  }
  assert.ok(!titleMatches('Quality Assurance Specialist', cfg.titles, CALL), 'call-center QA');
  assert.ok(!titleMatches('Quality Engineer', cfg.titles, FACTORY), 'factory quality engineer');
  assert.ok(!titleMatches('Test Engineer', cfg.titles, FACTORY), 'hardware test engineer');
});

test('titles: unrelated roles stay out', () => {
  for (const t of ['Marketing Automation Engineer', 'Hardware Test Engineer', 'QA Intern', 'Director of Quality Engineering',
    'Manufacturing Test Technician', 'Senior Software Engineer', 'Network Automation Engineer', 'Penetration Tester', 'QA Nurse']) {
    assert.ok(!titleMatches(t, cfg.titles, SW), t);
  }
});

test('locations: remote (US) group', () => {
  assert.equal(loc(['Remote - US']).area, 'remote');
  assert.equal(loc(['Remote (United States)']).area, 'remote');
  assert.equal(loc(['US-Remote']).area, 'remote');
  assert.equal(loc(['Anywhere']).area, 'remote');
  assert.equal(loc(['Remote - Texas']).area, 'remote');
  assert.equal(loc(['Dallas, TX', 'Remote, US']).area, 'remote', 'remote wins when a job lists both');
});

test('locations: "United States" alone counts as likely remote', () => {
  const v = loc(['United States']);
  assert.equal(v.area, 'remote');
  assert.equal(v.assumedRemote, true);
});

test('locations: Texas group', () => {
  assert.equal(loc(['Plano, TX']).area, 'texas');
  assert.equal(loc(['Dallas, Texas, United States']).area, 'texas');
  assert.equal(loc(['Austin, TX']).area, 'texas');
  assert.equal(loc(['Houston']).area, 'texas');
  assert.equal(loc(['Hybrid - Irving, TX']).workplace, 'hybrid');
  assert.equal(loc(splitLocations('San Francisco, CA | Dallas, TX')).area, 'texas');
});

test('locations: other US group', () => {
  assert.equal(loc(['New York, NY']).area, 'us');
  assert.equal(loc(['San Francisco, CA, United States']).area, 'us');
  assert.equal(loc(['Seattle']).area, 'us');
  assert.equal(loc(['Maryland · Washington, DC']).area, 'us');
  assert.equal(loc(['Springfield'], { countryHint: 'US' }).area, 'us', 'country from the source');
  assert.equal(loc(splitLocations('Toronto, ON; New York, NY')).area, 'us');
});

test('locations: outside the US or unclear is dropped', () => {
  assert.equal(loc(['Remote - Canada']).ok, false);
  assert.equal(loc(['Remote, India']).ok, false);
  assert.equal(loc(['Remote - EMEA']).ok, false);
  assert.equal(loc(['Toronto, ON']).ok, false);
  assert.equal(loc(['Bengaluru']).ok, false);
  assert.equal(loc(['Remote - Latin America']).ok, false);
  assert.equal(loc(['Springfield']).ok, false, 'no state, no country');
  assert.equal(loc([]).ok, false);
});

test('locations: source says remote + US even when the text is a city', () => {
  assert.equal(loc(['San Francisco, CA'], { workplaceHint: 'remote', countryHint: 'US' }).area, 'remote');
  assert.equal(loc(['London'], { workplaceHint: 'remote', countryHint: 'GB' }).ok, false);
});

test('locations: a group can be turned off', () => {
  const off = { ...cfg.locations, groups: { remote: true, texas: true, otherUS: false } };
  assert.equal(classifyLocation({ locations: ['New York, NY'] }, off).ok, false);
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
  const weak = keywordScore({ title: 'QA Analyst', description: 'Test cases in Excel', area: 'us' }, cfg.skills);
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

test('search: "(Remote)" in the title puts a job in the remote group', async () => {
  const os = await import('node:os');
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jobapp-search-'));
  const boards = await import('../src/sources/boards.ts');
  const db = await import('../src/db.ts');
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ jobs: [
    { id: 1, title: 'Senior QA Engineer (Remote)', absolute_url: 'https://x/1', location: { name: 'Dallas, TX' }, content: 'Selenium, API testing, JIRA, regression, Agile', updated_at: new Date().toISOString() },
    { id: 2, title: 'QA Engineer', absolute_url: 'https://x/2', location: { name: 'Plano, TX' }, content: 'Selenium, API testing, JIRA, regression, Agile', updated_at: new Date().toISOString() },
    { id: 3, title: 'QA Analyst', absolute_url: 'https://x/3', location: { name: 'Chicago, IL' }, content: 'Test cases, defects, JIRA, SQL, Agile, web applications', updated_at: new Date().toISOString() },
  ] }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch;
  try {
    const jobs = await boards.fetchGreenhouse({ token: 'acme', name: 'Acme' });
    assert.equal(jobs.length, 3);
    const { runSearch } = await import('../src/search.ts');
    const fsMod = await import('node:fs');
    const cfgPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'config', 'companies.json');
    const saved = fsMod.readFileSync(cfgPath, 'utf8');
    fsMod.writeFileSync(cfgPath, JSON.stringify({ greenhouse: [{ token: 'acme', name: 'Acme' }], lever: [], ashby: [] }));
    try {
      const report = await runSearch();
      assert.equal(report.kept, 3);
      const byTitle = Object.fromEntries(db.listJobs({ status: 'all' }).map((j) => [j.title, j.area]));
      assert.deepEqual(byTitle, { 'Senior QA Engineer (Remote)': 'remote', 'QA Engineer': 'texas', 'QA Analyst': 'us' });
      assert.deepEqual(db.listJobs({ status: 'all' }).map((j) => j.area), ['remote', 'texas', 'us'], 'grouped order');
    } finally {
      fsMod.writeFileSync(cfgPath, saved);
    }
  } finally {
    globalThis.fetch = realFetch;
    db.closeDb();
  }
});

test('apply links: company pages are filled, job boards open in the normal browser', async () => {
  const { applyInfo } = await import('../src/sources/aggregators.ts');
  assert.equal(applyInfo('https://boards.greenhouse.io/acme/jobs/1').fillable, true);
  assert.equal(applyInfo('https://irhythmtech.wd5.myworkdayjobs.com/en-US/iRhythm/job/x').fillable, true);
  assert.equal(applyInfo('https://careers-inc.nttdata.com/job/123').fillable, true);
  assert.deepEqual(applyInfo('https://www.ziprecruiter.com/c/x'), { host: 'www.ziprecruiter.com', fillable: false, board: 'ZipRecruiter' });
  assert.equal(applyInfo('https://www.jobleads.com/us/job/x').board, 'JobLeads');
  assert.equal(applyInfo('https://www.linkedin.com/jobs/view/1').board, 'LinkedIn');
});
