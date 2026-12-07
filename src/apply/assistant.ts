import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { BrowserContext, Frame, Locator, Page } from 'playwright';
import { launchAssistantBrowser } from './browser.ts';
import { planField, type FieldPlan, type FormField } from './plan.ts';
import { pickOption, pickPlace } from './options.ts';
import { draftAnswers } from './drafts.ts';
import { loadProfile, missingForApply, resumePath } from '../profile.ts';
import { getJob, logApply, markApplied } from '../db.ts';
import { loadSearchConfig } from '../config.ts';
import { hostOf, NO_AUTOFILL_HOSTS } from '../sources/aggregators.ts';
import { openInDefaultBrowser } from '../desktop.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXTRACT_JS = fs.readFileSync(path.join(HERE, 'inpage', 'extract.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '').trim();
export const PANEL_JS = fs.readFileSync(path.join(HERE, 'inpage', 'panel.js'), 'utf8');

const HIGHLIGHT_CSS = `
[data-jobapp-state="profile"]{outline:2px solid #16a34a !important;outline-offset:2px !important}
[data-jobapp-state="ai"]{outline:3px solid #eab308 !important;outline-offset:2px !important;background-color:#fefce8 !important}
[data-jobapp-state="needs"]{outline:3px solid #dc2626 !important;outline-offset:2px !important}
[data-jobapp-state="check"]{outline:3px dashed #ea580c !important;outline-offset:2px !important}`;

/** Text a site shows after an application goes through. */
const SUBMITTED_TEXT = /thanks? (you )?for (applying|your application|submitting)|application (has been |was )?(submitted|received)|we('ve| have) received your application|your application (has been|was) (submitted|sent|received)|successfully (applied|submitted)/i;
const SUBMITTED_URL = /confirmation|thank|submitted|success/i;
/** Never touch CAPTCHA widgets. */
const CAPTCHA_FRAME = /recaptcha|hcaptcha|challenges\.cloudflare|arkoselabs|funcaptcha/i;

export interface FillItem {
  key: string;
  label: string;
  why?: string;
}

export interface FillSummary {
  status: 'done';
  url: string;
  fieldCount: number;
  filled: FillItem[];
  ai: FillItem[];
  needs: FillItem[];
  check: FillItem[];
  note?: string;
}

interface Session {
  jobId: string;
  page: Page;
  summary?: FillSummary;
  applied: boolean;
  baselineSubmitted: boolean;
  timer?: ReturnType<typeof setInterval>;
  startedAt: string;
}

let context: BrowserContext | null = null;
let launching: Promise<BrowserContext> | null = null;
const sessions = new Map<string, Session>();
const pageJob = new WeakMap<Page, string>();

async function getContext(): Promise<BrowserContext> {
  if (context) return context;
  if (!launching) {
    launching = (async () => {
      const ctx = await launchAssistantBrowser(loadSearchConfig().browser);
      await ctx.addInitScript({ content: PANEL_JS });
      await ctx.exposeBinding('jobappFill', async ({ page }) => {
        await fillPage(page, pageJob.get(page) ?? null).catch((e) => render(page, { status: 'done', url: page.url(), fieldCount: 0, filled: [], ai: [], needs: [], check: [], note: `Something went wrong: ${(e as Error).message}` }));
      });
      await ctx.exposeBinding('jobappFocus', async ({ page }, key: unknown) => focusField(page, String(key)));
      // A form that opens in a new tab ("Apply" → new window) belongs to the same job.
      ctx.on('page', async (p) => {
        const opener = await p.opener().catch(() => null);
        if (opener && pageJob.has(opener)) pageJob.set(p, pageJob.get(opener)!);
      });
      ctx.on('close', () => {
        context = null;
        for (const s of sessions.values()) clearInterval(s.timer);
        sessions.clear();
      });
      context = ctx;
      return ctx;
    })().finally(() => {
      launching = null;
    });
  }
  return launching;
}

export interface StartResult {
  ok: boolean;
  mode: 'fill' | 'external';
  message: string;
  summary?: FillSummary;
}

export async function startApply(jobId: string): Promise<StartResult> {
  const job = getJob(jobId);
  if (!job) return { ok: false, mode: 'fill', message: 'Job not found.' };
  const url = job.apply_url || job.url;
  if (NO_AUTOFILL_HOSTS.test(hostOf(url))) {
    openInDefaultBrowser(url);
    return { ok: true, mode: 'external', message: `${hostOf(url)} doesn't allow automated form filling, so the posting opened in your normal browser. Apply there yourself.` };
  }
  const profile = loadProfile();
  const missing = missingForApply(profile);
  if (missing.length) return { ok: false, mode: 'fill', message: `Fill in My profile first: ${missing.join(', ')}.` };

  const existing = sessions.get(jobId);
  if (existing && !existing.page.isClosed()) {
    await existing.page.bringToFront();
    return { ok: true, mode: 'fill', message: 'This application is already open in the assistant window.', summary: existing.summary };
  }

  const ctx = await getContext();
  const blank = ctx.pages().find((p) => p.url() === 'about:blank' && !pageJob.has(p));
  const page = blank ?? (await ctx.newPage());
  pageJob.set(page, jobId);
  const session: Session = { jobId, page, applied: false, baselineSubmitted: false, startedAt: new Date().toISOString() };
  sessions.set(jobId, session);
  page.on('close', () => {
    clearInterval(session.timer);
    if (sessions.get(jobId) === session) sessions.delete(jobId);
  });

  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await settle(page);
  // Redirect links (e.g. Adzuna) can land on a job board the assistant doesn't fill: hand it to the normal browser.
  if (NO_AUTOFILL_HOSTS.test(hostOf(page.url()))) {
    const landed = page.url();
    await page.close().catch(() => {});
    openInDefaultBrowser(landed);
    return { ok: true, mode: 'external', message: `The link led to ${hostOf(landed)}, which the assistant doesn't fill. It opened in your normal browser; apply there yourself.` };
  }
  let summary = await fillPage(page, jobId);
  // The form page didn't have a form (moved, or the company wraps it): try the posting page instead.
  if (summary.fieldCount < 2 && job.url && job.url !== url && !NO_AUTOFILL_HOSTS.test(hostOf(job.url)) && !/(^|\.)google\./.test(hostOf(job.url))) {
    await page.goto(job.url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await settle(page);
    summary = await fillPage(page, jobId);
  }
  watchForSubmit(session);
  await page.bringToFront().catch(() => {});
  return { ok: true, mode: 'fill', message: describe(summary), summary };
}

export function describe(s: FillSummary): string {
  if (!s.fieldCount) return 'That page shows the job, not the form yet. In the assistant window, click the site\'s Apply button (on Workday: Apply, then Apply Manually, and sign in), then press "Fill this page" in the panel.';
  return `Filled ${s.filled.length} fields from your profile, wrote ${s.ai.length} AI drafts, and left ${s.needs.length} for you. Check everything in the assistant window, then click Submit yourself.`;
}

export function applyStatus(): { jobId: string; open: boolean; applied: boolean; startedAt: string; summary?: FillSummary }[] {
  return [...sessions.values()].map((s) => ({ jobId: s.jobId, open: !s.page.isClosed(), applied: s.applied, startedAt: s.startedAt, summary: s.summary }));
}

/** For tests: the browser tab of a job's application. */
export function pageFor(jobId: string): Page | undefined {
  return sessions.get(jobId)?.page;
}

export async function closeAssistant(): Promise<void> {
  const ctx = context;
  context = null;
  await ctx?.close().catch(() => {});
}

/* ---------------- filling ---------------- */

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await page.waitForSelector('input:not([type=hidden]), textarea, select', { timeout: 5000 }).catch(() => {});
}

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);
}

function usableFrames(page: Page): Frame[] {
  return page.frames().filter((f) => !f.isDetached() && !CAPTCHA_FRAME.test(f.url()));
}

async function scanAll(page: Page): Promise<{ frame: Frame; fields: FormField[] }[]> {
  const out: { frame: Frame; fields: FormField[] }[] = [];
  for (const frame of usableFrames(page)) {
    const prefix = `k${randomBytes(3).toString('hex')}_`;
    const fields = await withTimeout(
      frame.evaluate(`(${EXTRACT_JS})(${JSON.stringify(prefix)})`).then((r) => r as FormField[]).catch(() => [] as FormField[]),
      8000,
      [] as FormField[],
    );
    if (fields.length) {
      await frame.evaluate(`(() => { if (!document.getElementById('jobapp-style')) { const s = document.createElement('style'); s.id = 'jobapp-style'; s.textContent = ${JSON.stringify(HIGHLIGHT_CSS)}; (document.head || document.documentElement).append(s); } })()`).catch(() => {});
      out.push({ frame, fields });
    }
  }
  return out;
}

const sel = (key: string) => `[data-jobapp-key="${key.replace(/[^a-zA-Z0-9_]/g, '')}"]`;
const loc = (frame: Frame, key: string): Locator => frame.locator(sel(key)).first();

async function mark(frame: Frame, key: string, state: 'profile' | 'ai' | 'needs' | 'check'): Promise<void> {
  await frame
    .evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel(key))}); if (e) e.setAttribute('data-jobapp-state', ${JSON.stringify(state)}); })()`)
    .catch(() => {});
}

/** While the assistant types, a form submit (e.g. from an Enter key a site maps to submit) is blocked. */
async function guard(frame: Frame, on: boolean): Promise<void> {
  const js = on
    ? `(() => { window.__jobappFilling = true; if (!window.__jobappGuard) { window.__jobappGuard = (e) => { if (window.__jobappFilling) { e.preventDefault(); e.stopImmediatePropagation(); } }; document.addEventListener('submit', window.__jobappGuard, true); } })()`
    : `(() => { window.__jobappFilling = false; })()`;
  await frame.evaluate(js).catch(() => {});
}

async function render(page: Page, state: unknown): Promise<void> {
  const payload = JSON.stringify(state);
  await page
    .evaluate(`(() => { if (!window.__jobappRender) { ${PANEL_JS} } window.__jobappRender(${payload}); })()`)
    .catch(() => {});
}

async function focusField(page: Page, key: string): Promise<void> {
  for (const frame of usableFrames(page)) {
    const l = frame.locator(sel(key));
    if (await l.count().catch(() => 0)) {
      await l.first().scrollIntoViewIfNeeded().catch(() => {});
      await l.first().focus().catch(() => {});
      return;
    }
  }
}

async function fillText(frame: Frame, f: FormField, value: string, place = false): Promise<'ok' | string> {
  const l = loc(frame, f.key);
  if (f.kind === 'dropdown') {
    // Button that opens a list: open it and click the matching choice.
    await l.click({ timeout: 5000 });
    const choices = frame.locator('[role="option"]:visible');
    try {
      await choices.first().waitFor({ state: 'visible', timeout: 3000 });
    } catch {
      await l.press('Escape').catch(() => {});
      return 'no choices appeared — pick it yourself';
    }
    const texts = (await choices.allInnerTexts()).map((t) => t.trim());
    const i = place ? pickPlace(texts, value) : pickOption(texts, value);
    if (i < 0) {
      await l.press('Escape').catch(() => {});
      return `no choice matches "${value}" — pick it yourself`;
    }
    await choices.nth(i).click({ timeout: 3000 });
    return 'ok';
  }
  if (f.kind !== 'combobox') {
    await l.fill(value, { timeout: 5000 });
    await l.dispatchEvent('blur').catch(() => {});
    return 'ok';
  }
  // Searchable dropdown: type, then click the matching choice. Never presses Enter.
  await l.click({ timeout: 5000 });
  await l.fill(value, { timeout: 5000 });
  const options = frame.locator('[role="option"]:visible');
  try {
    await options.first().waitFor({ state: 'visible', timeout: 3000 });
  } catch {
    await l.press('Escape').catch(() => {});
    await l.fill('').catch(() => {});
    return 'no matching choice — pick it yourself';
  }
  const texts = (await options.allInnerTexts()).map((t) => t.trim());
  const idx = place ? pickPlace(texts, value) : pickOption(texts, value);
  if (idx < 0) {
    await l.press('Escape').catch(() => {});
    await l.fill('').catch(() => {});
    return 'no matching choice — pick it yourself';
  }
  await options.nth(idx).click({ timeout: 3000 });
  return 'ok';
}

async function choose(frame: Frame, f: FormField, idx: number): Promise<void> {
  const opt = f.options![idx];
  if (f.kind === 'select') {
    await loc(frame, f.key).selectOption(opt.value ? { value: opt.value } : { label: opt.label }, { timeout: 5000 });
    return;
  }
  const o = loc(frame, opt.key!);
  if (f.kind === 'radio') {
    try {
      await o.check({ force: true, timeout: 3000 });
    } catch {
      await o.evaluate('(el) => ((el.labels && el.labels[0]) || el).click()');
    }
    return;
  }
  await o.click({ timeout: 3000 });
}

export async function fillPage(page: Page, jobId: string | null): Promise<FillSummary> {
  await render(page, { status: 'filling' });
  const profile = loadProfile();
  const job = jobId ? getJob(jobId) : undefined;
  const resume = resumePath(profile);
  const summary: FillSummary = { status: 'done', url: page.url(), fieldCount: 0, filled: [], ai: [], needs: [], check: [] };
  const item = (f: FormField, why?: string): FillItem => ({ key: f.key, label: f.label || f.name || '(unlabeled field)', ...(why ? { why } : {}) });

  // 1. Resume first: many forms read it and fill name and email themselves.
  let scans = await scanAll(page);
  let uploaded = false;
  for (const { frame, fields } of scans) {
    for (const f of fields) {
      if (f.kind !== 'file' || planField(f, profile).action.do !== 'upload' || !resume) continue;
      try {
        await loc(frame, f.key).setInputFiles(resume, { timeout: 8000 });
        uploaded = true;
        await mark(frame, f.key, 'profile');
        summary.filled.push(item(f));
      } catch {
        await mark(frame, f.key, 'check');
        summary.check.push(item(f, 'upload failed — attach your resume yourself'));
      }
    }
  }
  if (uploaded) {
    await page.waitForTimeout(2500);
    scans = await scanAll(page);
  }

  // 2. Plan the rest.
  const plans: { frame: Frame; plan: FieldPlan }[] = [];
  for (const { frame, fields } of scans) {
    summary.fieldCount += fields.length;
    for (const f of fields) {
      if (f.kind === 'file') {
        const p = planField(f, profile);
        if (p.action.do === 'ask') {
          await mark(frame, f.key, 'needs');
          summary.needs.push(item(f, p.action.why));
        }
        continue;
      }
      plans.push({ frame, plan: planField(f, profile) });
    }
  }

  // 3. Draft answers to open questions in one request.
  const toDraft = plans.filter((x) => x.plan.action.do === 'draft');
  let drafts = new Map<string, string>();
  if (toDraft.length) {
    const key = process.env.ANTHROPIC_API_KEY?.trim();
    if (!key) summary.note = 'Add a Claude API key on the Settings page to get draft answers for open questions.';
    else if (!profile.resumeText.trim()) summary.note = 'Paste your resume text on My profile to get draft answers for open questions.';
    else {
      try {
        drafts = await draftAnswers(
          {
            apiKey: key,
            model: loadSearchConfig().ai.draftModel,
            resume: profile.resumeText,
            jobTitle: job?.title ?? (await page.title()),
            company: job?.company ?? hostOf(page.url()),
            jobDescription: job?.description ?? '',
          },
          toDraft.map(({ plan }) => ({
            key: plan.field.key,
            question: plan.field.label,
            short: plan.action.do === 'draft' && plan.action.short,
            maxLength: plan.field.maxLength,
          })),
        );
      } catch (e) {
        summary.note = `AI drafts failed: ${(e as Error).message}`;
      }
    }
  }

  // 4. Fill.
  const frames = new Set(plans.map((p) => p.frame));
  for (const frame of frames) await guard(frame, true);
  for (const { frame, plan } of plans) {
    const f = plan.field;
    const a = plan.action;
    try {
      if (a.do === 'fill') {
        const r = await fillText(frame, f, a.value, plan.topic === 'city' || plan.topic === 'location');
        if (r === 'ok') {
          await mark(frame, f.key, 'profile');
          summary.filled.push(item(f));
        } else {
          await mark(frame, f.key, 'needs');
          summary.needs.push(item(f, r));
        }
      } else if (a.do === 'choose') {
        await choose(frame, f, a.option);
        await mark(frame, f.key, 'profile');
        summary.filled.push(item(f));
      } else if (a.do === 'draft') {
        const text = drafts.get(f.key);
        if (text) {
          await loc(frame, f.key).fill(text, { timeout: 5000 });
          await mark(frame, f.key, 'ai');
          summary.ai.push(item(f, /\[ADD:/.test(text) ? 'has [ADD: …] for you to complete' : undefined));
        } else if (f.required) {
          await mark(frame, f.key, 'needs');
          summary.needs.push(item(f, 'open question'));
        }
      } else if (a.do === 'ask') {
        await mark(frame, f.key, 'needs');
        summary.needs.push(item(f, a.why));
      }
    } catch {
      await mark(frame, f.key, 'check');
      summary.check.push(item(f, 'couldn\'t fill it automatically'));
    }
  }
  for (const frame of frames) await guard(frame, false);

  await render(page, summary);
  if (jobId) {
    logApply(jobId, { url: summary.url, fields: summary.fieldCount, filled: summary.filled.length, ai: summary.ai.length, needs: summary.needs.length, check: summary.check.length });
    const s = sessions.get(jobId);
    if (s && s.page === page) {
      s.summary = summary;
      s.baselineSubmitted = await looksSubmitted(page);
    }
  }
  return summary;
}

/* ---------------- noticing that you submitted ---------------- */

async function looksSubmitted(page: Page): Promise<boolean> {
  if (page.isClosed()) return false;
  let where = '';
  try {
    const u = new URL(page.url());
    where = u.pathname + u.search;
  } catch {
    /* ignore */
  }
  if (SUBMITTED_URL.test(where)) return true;
  for (const frame of usableFrames(page)) {
    const text = await withTimeout(
      frame.evaluate('document.body ? document.body.innerText.slice(0, 30000) : ""').then(String).catch(() => ''),
      3000,
      '',
    );
    if (SUBMITTED_TEXT.test(text)) return true;
  }
  return false;
}

function watchForSubmit(session: Session): void {
  let busy = false;
  session.timer = setInterval(async () => {
    if (busy) return;
    if (session.page.isClosed() || session.applied) {
      clearInterval(session.timer);
      return;
    }
    busy = true;
    try {
      if ((await looksSubmitted(session.page)) && !session.baselineSubmitted) {
        session.applied = true;
        markApplied(session.jobId);
        await render(session.page, { status: 'applied' });
        clearInterval(session.timer);
      }
    } finally {
      busy = false;
    }
  }, 2000);
}
