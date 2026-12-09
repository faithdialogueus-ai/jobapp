# Job Search

A personal job-search app that runs on your own computer (Windows or Mac):

1. **Collects jobs** every morning: software QA and testing roles anywhere in the US — SDET, QA automation, QA engineer, manual QA, QA analyst, tester, SQA — from company job boards (Greenhouse, Lever, Ashby), Adzuna, and JSearch (Google for Jobs: LinkedIn, Indeed, Glassdoor and more). The dashboard groups them: **Remote (US)** first, then **Texas**, then **other US**.
2. **Scores them** against your resume — by keywords, or with Claude if you add an API key.
3. **Fills in applications** for you. "Fill application" opens the company's form in a separate browser window, fills it from your profile, uploads your resume and drafts answers to open questions. **It never clicks Submit.** You check the form and submit it yourself; the app notices and marks the job "applied".
4. **Tracks** each job: new → saved → applied → interview → offer, with notes and follow-up dates.

## Setup (once per computer)

You need **Node.js 22.13 or newer** (the LTS version) and **Git**.

### Windows

1. Install Node.js LTS from <https://nodejs.org> and Git from <https://git-scm.com/download/win> (or in PowerShell: `winget install OpenJS.NodeJS.LTS Git.Git`). Close and reopen PowerShell afterwards.
2. In PowerShell:

   ```powershell
   cd $HOME\Documents
   git clone https://github.com/faithdialogueus-ai/jobapp.git
   cd jobapp
   npm install
   npm start
   ```

The assistant uses Microsoft Edge, which every Windows PC already has.

### Mac

1. Install Node.js LTS from <https://nodejs.org>. Git comes with the Xcode command line tools (`xcode-select --install`).
2. In Terminal:

   ```bash
   cd ~/Documents
   git clone https://github.com/faithdialogueus-ai/jobapp.git
   cd jobapp
   npm install
   npm start
   ```

The assistant uses Google Chrome. Without Chrome, run `npm run setup-browser` once.

If the repository is private, `git clone` asks you to sign in to GitHub the first time.

## Every day

Double-click **Start Job Search (Windows).bat** or **Start Job Search (Mac).command** in the app folder. Or, in a terminal in the app folder:

```
npm start
```

The dashboard opens at <http://localhost:4300>. Leave the window running: it searches every morning (07:00 by default) and shows a desktop notification for strong matches. Press **Ctrl+C** to stop.

**Getting updates:** stop the app, then `git pull`, `npm install`, `npm start`.

## First run

1. **My profile** — fill in your details, the standard questions (work authorization, sponsorship, salary…), upload your resume file and paste your resume text. Blank answers are left for you on each form.
2. **Settings** — paste your keys:
   - **JSearch** (most jobs; free plan, used at most once a day): <https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch>
   - **Adzuna** (free): <https://developer.adzuna.com>
   - **Claude API** (AI scores and draft answers; billed separately from a Claude subscription): <https://platform.claude.com>
3. **Jobs** → **Search now**.

Without keys the app only checks the company boards in `config/companies.json`, which have few QA roles. JSearch returns 10 jobs per request and its free plan has a monthly request limit, so most of the volume comes from Adzuna (50 jobs per request).

## How the apply assistant behaves

| Color on the form | Meaning |
| --- | --- |
| Green | Filled from your profile |
| Yellow | AI draft — read and edit it |
| Red | For you: consent boxes, signatures, "who referred you", anything it doesn't know |
| Dashed orange | It tried but couldn't — check it |

- Works on Greenhouse, Lever and Ashby forms, and on most company career pages. For multi-page forms (e.g. Workday), sign in yourself, go to each page and press **Fill this page** in the assistant panel.
- **Never** clicks Submit, ticks agreement boxes, or types a signature.
- LinkedIn and Indeed pages open in your normal browser and aren't filled: those sites forbid automation and can restrict your account.
- Stops at CAPTCHAs; you solve them.
- The assistant browser has its own profile in `data/`, so sign-ins you make there (Workday accounts and so on) are remembered. Your everyday browser isn't touched.
- AI drafts only use facts from your resume. Where something is missing they write `[ADD: …]` for you to fill in.
- **Saved answers** (My profile) let you answer recurring questions once, e.g. "clearance" → "No".

## Using it on two computers

The code is the same everywhere through GitHub. Your profile (`profile/`), keys (`.env`) and job database (`data/`) stay on each computer and never go to GitHub.

To see the **same job list** on both computers, point `DATA_DIR` in `.env` at a synced folder, for example:

```
DATA_DIR=C:\Users\you\OneDrive\jobapp-data
```

Run the app on **one computer at a time** when sharing the database this way. To move your profile, copy the `profile/` folder.

## Changing the search

Edit `config/search.json` and restart the app:

- `titles.always` — titles that are always kept (SDET, QA automation, software tester…).
- `titles.ifSoftware` — general titles (QA analyst, test engineer, tester, UAT…) kept only when the description shows software work, so call-center or factory QA stays out. `titles.exclude` wins over both.
- `locations.groups` — turn Remote (US), Texas or Other US off.
- `adzuna.queries`, `jsearch.queries` — what the job sites are asked for.
- `maxAgeDays`, `dailyRunTime`, `skills` (keyword scoring), `ai` models.

`config/companies.json` lists the company boards.

`npm run check-companies` shows which company boards work.
`npm run search` runs one search in the terminal and explains what was kept and dropped.

## For developers

TypeScript on Node.js, no build step (`tsx`). SQLite via the built-in `node:sqlite`. Playwright for the browser. The dashboard is plain HTML/JS in `public/`.

```
src/
  sources/        Greenhouse, Lever, Ashby, Adzuna, JSearch → one RawJob shape
  filter.ts       title, location (remote US / Texas / other US) and age filters
  score.ts        dedupe key, keyword score, Claude score
  search.ts       one search run + the report shown when nothing matches
  apply/
    inpage/       scripts that run inside the form page (field finder, panel)
    plan.ts       decides what goes in each field (pure, unit-tested)
    options.ts    picks dropdown / radio options safely
    assistant.ts  opens the browser, fills, highlights, notices submission
  server.ts       local API for the dashboard (localhost only)
  cli.ts          serve | search | check-companies
test/             unit tests + end-to-end tests on local copies of typical forms
```

```
npm test           # needs Chrome/Chromium for the end-to-end tests (set JOBAPP_BROWSER_PATH if not found)
npm run typecheck
```
