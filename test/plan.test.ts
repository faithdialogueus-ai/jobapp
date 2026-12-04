import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { identify, planField, type FormField } from '../src/apply/plan.ts';
import { parseRange, pickOption, pickPlace } from '../src/apply/options.ts';
import { emptyProfile, type Profile } from '../src/profile.ts';
import { parseEnv, saveKeys } from '../src/envfile.ts';

const profile: Profile = {
  ...emptyProfile(),
  firstName: 'Alex', lastName: 'Tester', email: 'a@example.com', phone: '1', location: 'Plano, TX', city: 'Plano', state: 'TX',
  workAuthorized: 'Yes', needsSponsorship: 'No', yearsExperience: '9', salaryExpectation: '$140,000',
  savedAnswers: [{ match: 'security clearance', answer: 'No' }],
};
const f = (label: string, kind: FormField['kind'] = 'text', extra: Partial<FormField> = {}): FormField => ({ key: 'k1', kind, label, required: false, ...extra });
const opts = (...labels: string[]) => labels.map((label, i) => ({ key: `o${i}`, label }));

test('identifies common questions', () => {
  const cases: [string, string | null][] = [
    ['First Name', 'firstName'], ['Last Name', 'lastName'], ['Full name', 'fullName'], ['Email', 'email'],
    ['Phone', 'phone'], ['LinkedIn Profile', 'linkedin'], ['Are you legally authorized to work in the United States?', 'workAuthorized'],
    ['Will you now or in the future require sponsorship for employment visa status?', 'needsSponsorship'],
    ['What are your salary expectations?', 'salary'], ['How did you hear about this job?', 'hearAbout'],
    ['Location (City)', 'city'], ['Gender', 'eeoGender'], ['Veteran Status', 'eeoVeteran'], ['Are you Hispanic/Latino?', 'eeoHispanic'],
    ['Company name', 'currentCompany'], ['Name of your school', 'school'], ['Who referred you?', 'referral'], ['Why do you want to work here?', null],
  ];
  for (const [label, topic] of cases) assert.equal(identify(f(label)), topic, label);
});

test('Yes/No dropdowns pick the right option, including long option text', () => {
  const p = planField(f('Will you require visa sponsorship?', 'select', { options: opts('Yes, I will require sponsorship', 'No, I will not') }), profile);
  assert.deepEqual(p.action, { do: 'choose', option: 1, value: 'No, I will not' });
});

test('EEO defaults to decline in its many spellings', () => {
  for (const decline of ['Decline To Self Identify', "I don't wish to answer", 'I do not want to answer', 'Prefer not to say']) {
    const p = planField(f('Gender', 'select', { options: opts('Male', 'Female', decline) }), profile);
    assert.equal(p.action.do === 'choose' && p.action.option, 2, decline);
  }
});

test('consent, signatures and referrals are always left for the user', () => {
  assert.equal(planField(f('I agree to the privacy policy', 'checkbox', { required: true }), profile).action.do, 'ask');
  assert.equal(planField(f('Electronic signature', 'text', { required: true }), profile).action.do, 'ask');
  assert.equal(planField(f('Who referred you?', 'text', { required: true }), profile).action.do, 'ask');
  assert.equal(planField(f('Who referred you?', 'text'), profile).action.do, 'skip');
});

test('open questions go to AI drafts; optional extras are skipped', () => {
  assert.deepEqual(planField(f('Why do you want to work at Acme?', 'textarea', { required: true }), profile).action, { do: 'draft', short: false });
  assert.equal(planField(f('Additional information', 'textarea'), profile).action.do, 'skip');
  assert.deepEqual(planField(f('How many years of experience do you have with Playwright?', 'text', { required: true }), profile).action, { do: 'draft', short: true });
  assert.deepEqual(planField(f('How many years of experience do you have?', 'text'), profile).action, { do: 'fill', value: '9' });
});

test('saved answers win', () => {
  const p = planField(f('Do you have an active security clearance?', 'select', { options: opts('Yes', 'No') }), profile);
  assert.equal(p.source, 'saved');
  assert.equal(p.action.do === 'choose' && p.action.option, 1);
});

test('blank profile answers are left to the user when required', () => {
  const p = planField(f('Are you willing to relocate?', 'select', { required: true, options: opts('Yes', 'No') }), profile);
  assert.equal(p.action.do, 'ask');
});

test('filled fields are not overwritten', () => {
  assert.equal(planField(f('Email', 'email', { value: 'other@example.com' }), profile).action.do, 'skip');
});

test('resume goes to resume inputs, never to cover letter or transcript inputs', () => {
  assert.equal(planField(f('Resume/CV', 'file'), profile).action.do, 'upload');
  assert.equal(planField(f('Cover Letter', 'file'), profile).action.do, 'skip');
  assert.equal(planField(f('Transcript', 'file', { required: true }), profile).action.do, 'ask');
});

test('option picking', () => {
  assert.equal(pickOption(['0-2 years', '3-5 years', '6-9 years', '10+ years'], '9'), 2);
  assert.equal(pickOption(['Less than 5', '5 or more'], '9'), 1);
  assert.equal(pickOption(['LinkedIn', 'Company Website', 'Other'], 'Company website'), 1);
  assert.equal(pickOption(['Red', 'Blue'], 'Green'), -1);
  assert.equal(pickOption(['Yes', 'Yes, but later', 'No'], 'Yes'), 0);
  assert.deepEqual(parseRange('7+ years'), { min: 7, max: Infinity });
  assert.equal(pickPlace(['Plano, Illinois, United States', 'Plano, Texas, United States'], 'Plano, TX'), 1);
  assert.equal(pickPlace(['Dallas, Texas'], 'Plano, TX'), -1);
});

test('.env saving keeps other lines and never erases a key with a blank', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobapp-env-'));
  const file = path.join(dir, '.env');
  fs.writeFileSync(file, '# my keys\nADZUNA_APP_ID=abc\nOTHER=1\n');
  saveKeys({ JSEARCH_KEY: 'js-123', ADZUNA_APP_ID: '' }, file);
  const vars = parseEnv(fs.readFileSync(file, 'utf8'));
  assert.equal(vars.JSEARCH_KEY, 'js-123');
  assert.equal(vars.ADZUNA_APP_ID, 'abc');
  assert.equal(vars.OTHER, '1');
  assert.match(fs.readFileSync(file, 'utf8'), /^# my keys/);
});
