// End-to-end check of the apply assistant against local copies of typical application forms.
// Needs a Chrome/Chromium on this machine; set JOBAPP_BROWSER_PATH if it isn't found.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jobapp-test-'));
process.env.DATA_DIR = path.join(tmp, 'data');
process.env.JOBAPP_PROFILE_DIR = path.join(tmp, 'profile');
process.env.JOBAPP_HEADLESS = '1';
process.env.ANTHROPIC_API_KEY = 'test-key';

const chrome = process.env.JOBAPP_BROWSER_PATH
  || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => fs.existsSync(p));
if (chrome) process.env.JOBAPP_BROWSER_PATH = chrome;
const skip = chrome ? false : 'no Chrome found (set JOBAPP_BROWSER_PATH)';

// Fake Claude API: answers every question with "DRAFT <key>".
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  if (String(url).includes('api.anthropic.com')) {
    const body = JSON.parse(String(init?.body ?? '{}')) as { messages: { content: string }[] };
    const keys = [...body.messages[0].content.matchAll(/"key": "([^"]+)"/g)].map((m) => m[1]);
    const text = JSON.stringify({ answers: keys.map((key) => ({ key, answer: `DRAFT ${key}` })) });
    return new Response(JSON.stringify({ content: [{ type: 'text', text }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return realFetch(url, init);
}) as typeof fetch;

let server: http.Server;
let base = '';
type Assistant = typeof import('../src/apply/assistant.ts');
type Db = typeof import('../src/db.ts');
let A: Assistant;
let db: Db;

before(async () => {
  server = http.createServer((req, res) => {
    const name = (req.url ?? '/').split('?')[0].replace(/^\//, '') || 'greenhouse.html';
    const file = path.join(HERE, 'fixtures', name === 'thanks' ? 'thanks.html' : name);
    if (!fs.existsSync(file)) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(fs.readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const profile = await import('../src/profile.ts');
  profile.saveProfile({
    firstName: 'Alex', lastName: 'Tester', email: 'alex@example.com', phone: '214-555-0100', location: 'Plano, TX',
    city: 'Plano', state: 'TX', linkedin: 'https://www.linkedin.com/in/alex-tester', github: 'https://github.com/alex-tester',
    country: 'United States', currentCompany: 'Example Corp', yearsExperience: '9', workAuthorized: 'Yes', needsSponsorship: 'No',
    salaryExpectation: '$140,000', openToHybrid: 'Yes', resumeText: 'Senior SDET. Playwright, TypeScript, Java.',
  });
  profile.saveResumeFile('Alex Tester Resume.pdf', Buffer.from('%PDF-1.4\n% test resume\n'));

  db = await import('../src/db.ts');
  const job = (id: string, page: string) => db.upsertJob({
    id, source: 'greenhouse', company: 'Acme', title: 'Senior SDET', location: 'Plano, TX', area: 'texas', workplace: 'hybrid',
    url: `${base}/${page}`, apply_url: `${base}/${page}`, description: 'Playwright and TypeScript.', salary: null, posted_at: null,
    dedupe_key: id, keyword_score: 80,
  });
  job('t:gh', 'greenhouse.html');
  job('t:lever', 'lever.html');
  job('t:ashby', 'ashby.html');
  job('t:embed', 'embedded.html');
  job('t:workday', 'workday.html');
  A = await import('../src/apply/assistant.ts');
});

after(async () => {
  await A?.closeAssistant();
  server?.close();
  db?.closeDb();
  globalThis.fetch = realFetch;
});

async function waitFor(check: () => boolean | Promise<boolean>, ms = 8000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

test('Greenhouse-style form: fills from profile, drafts open questions, leaves consent alone, never submits', { skip }, async () => {
  const r = await A.startApply('t:gh');
  assert.equal(r.ok, true, r.message);
  const page = A.pageFor('t:gh')!;
  const v = (sel: string) => page.inputValue(sel);
  assert.equal(await v('#first_name'), 'Alex');
  assert.equal(await v('#last_name'), 'Tester');
  assert.equal(await v('#preferred_name'), 'Alex');
  assert.equal(await v('#email'), 'alex@example.com');
  assert.equal(await v('#phone'), '214-555-0100');
  assert.equal(await page.evaluate('window.__locationPicked'), 'Plano, Texas, United States');
  assert.equal(await page.evaluate("document.getElementById('resume').files.length"), 1);
  assert.equal(await page.evaluate("document.getElementById('resume').files[0].name"), 'Alex Tester Resume.pdf');
  assert.equal(await page.evaluate("document.getElementById('cover_letter').files.length"), 0);
  assert.equal(await v('#question_1'), 'https://www.linkedin.com/in/alex-tester');
  assert.equal(await v('#question_2'), '1', 'authorized: Yes');
  assert.equal(await v('#question_3'), '0', 'sponsorship: No');
  assert.match(await v('#question_4'), /^DRAFT /);
  assert.equal(await v('#question_5'), 'Company Website');
  assert.equal(await v('#question_6'), '', 'referral left empty');
  assert.equal(await v('#question_7'), '$140,000');
  assert.equal(await v('#gender'), '3');
  assert.equal(await v('#veteran_status'), '3');
  assert.equal(await v('#disability_status'), '3');
  assert.equal(await page.isChecked('#privacy'), false, 'consent is never ticked');
  assert.ok(!(await page.evaluate('window.__submitted')), 'must not submit');
  assert.ok(r.summary!.needs.some((n) => /privacy/i.test(n.label)), 'consent listed for the user');
  assert.ok(r.summary!.ai.some((n) => /why do you want/i.test(n.label)));
  assert.equal(await page.evaluate("Boolean(document.getElementById('jobapp-panel'))"), true, 'panel shown');

  // The user submits → the dashboard marks it applied.
  await page.check('#privacy');
  await page.click('#submit_app');
  assert.ok(await waitFor(() => db.getJob('t:gh')?.status === 'applied'), 'marked applied after submit');
});

test('Lever-style form: full name, radios, specific-tool question, checkboxes left for the user', { skip }, async () => {
  const r = await A.startApply('t:lever');
  assert.equal(r.ok, true, r.message);
  const page = A.pageFor('t:lever')!;
  const v = (name: string) => page.inputValue(`[name="${name}"]`);
  assert.equal(await page.evaluate(`document.querySelector('[name="resume"]').files.length`), 1);
  assert.equal(await v('name'), 'Alex Tester');
  assert.equal(await v('email'), 'alex@example.com');
  assert.equal(await v('org'), 'Example Corp');
  assert.equal(await v('urls[LinkedIn]'), 'https://www.linkedin.com/in/alex-tester');
  assert.equal(await v('urls[GitHub]'), 'https://github.com/alex-tester');
  assert.equal(await page.isChecked('[name="cards[abc][field0]"][value="Yes"]'), true, 'hybrid: Yes');
  assert.match(await v('cards[abc][field1]'), /^DRAFT /, 'tool-specific years go to an AI draft');
  assert.equal(await page.isChecked('[name="cards[abc][field2]"][value="Selenium"]'), false);
  assert.equal(await page.inputValue('[name="eeo[gender]"]'), 'Decline to self-identify');
  assert.equal(await page.inputValue('[name="eeo[race]"]'), 'Decline to self-identify');
  assert.equal(await page.inputValue('[name="comments"]'), '');
  assert.ok(!(await page.evaluate('window.__submitted')));

  await page.click('.template-btn-submit');
  assert.ok(await waitFor(() => db.getJob('t:lever')?.status === 'applied'), 'thanks page detected');
});

test('Ashby-style form: hidden file input, Yes/No buttons, ranges, signature left for the user', { skip }, async () => {
  const r = await A.startApply('t:ashby');
  assert.equal(r.ok, true, r.message);
  const page = A.pageFor('t:ashby')!;
  assert.equal(await page.inputValue('#_systemfield_name'), 'Alex Tester');
  assert.equal(await page.inputValue('#_systemfield_email'), 'alex@example.com');
  assert.equal(await page.evaluate("document.getElementById('_systemfield_resume').files.length"), 1);
  assert.equal(await page.inputValue('#q_years'), '6-9 years');
  assert.equal(await page.evaluate('window.__sponsorNo'), true, 'clicked No for sponsorship');
  assert.match(await page.inputValue('#q_story'), /^DRAFT /);
  assert.equal(await page.inputValue('#q_sign'), '', 'signature is the user\'s');
  assert.ok(r.summary!.needs.some((n) => /signature/i.test(n.label)));
  assert.ok(!(await page.evaluate('window.__submitted')));
  await page.close();
});

test('Form inside an iframe on a company careers page', { skip }, async () => {
  const r = await A.startApply('t:embed');
  assert.equal(r.ok, true, r.message);
  const page = A.pageFor('t:embed')!;
  const frame = page.frameLocator('#grnhse_iframe');
  assert.equal(await frame.locator('#first_name').inputValue(), 'Alex');
  assert.equal(await frame.locator('#email').inputValue(), 'alex@example.com');
  assert.equal(await page.inputValue('input[type=search]'), '', 'site search box untouched');
  await page.close();
});

test('Missing profile details stop the assistant with a clear message', { skip }, async () => {
  const profile = await import('../src/profile.ts');
  const saved = profile.loadProfile();
  profile.saveProfile({ phone: '' });
  const r = await A.startApply('t:gh2-missing');
  assert.equal(r.ok, false);
  db.upsertJob({ id: 't:gh3', source: 'greenhouse', company: 'Acme', title: 'SDET', location: 'Remote', area: 'remote', workplace: 'remote',
    url: `${base}/greenhouse.html`, apply_url: `${base}/greenhouse.html`, description: '', salary: null, posted_at: null, dedupe_key: 't:gh3', keyword_score: 50 });
  const r2 = await A.startApply('t:gh3');
  assert.equal(r2.ok, false);
  assert.match(r2.message, /phone/);
  profile.saveProfile({ phone: saved.phone });
});

test('Workday-style page: button dropdowns, given/family name, never presses Save and Continue', { skip }, async () => {
  const r = await A.startApply('t:workday');
  assert.equal(r.ok, true, r.message);
  const page = A.pageFor('t:workday')!;
  assert.equal(await page.textContent('#input-1'), 'Company Website', 'how did you hear');
  assert.equal(await page.textContent('#input-2'), 'United States of America', 'country');
  assert.equal(await page.inputValue('#input-3'), 'Alex');
  assert.equal(await page.inputValue('#input-4'), 'Tester');
  assert.equal(await page.inputValue('#input-5'), 'alex@example.com');
  assert.equal(await page.inputValue('#input-7'), '214-555-0100');
  assert.equal(await page.textContent('#input-6'), 'Select One', 'phone type is not in the profile, so it is left for the user');
  assert.ok(r.summary!.needs.some((n) => /phone device type/i.test(n.label)));
  assert.ok(r.summary!.needs.some((n) => /previously worked/i.test(n.label)), 'only the user knows this');
  assert.ok(!(await page.evaluate('window.__next')), 'never moves to the next step');
  await page.close();
});
