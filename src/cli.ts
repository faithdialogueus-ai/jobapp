import { loadEnv } from './envfile.ts';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`This app needs Node.js 22.13 or newer (you have ${process.versions.node}). Install the LTS version from https://nodejs.org and try again.`);
  process.exit(1);
}
loadEnv();

const { loadCompanies, loadSearchConfig } = await import('./config.ts');
const { explainReport, runSearch } = await import('./search.ts');
const { closeDb, lastRun, openDb } = await import('./db.ts');
const { openInDefaultBrowser } = await import('./desktop.ts');
const { fetchAshby, fetchGreenhouse, fetchLever } = await import('./sources/boards.ts');

const command = process.argv[2] ?? 'serve';

function msUntil(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  const next = new Date();
  next.setHours(h || 0, m || 0, 0, 0);
  if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
  return next.getTime() - Date.now();
}

async function serve(): Promise<void> {
  const { startServer } = await import('./server.ts');
  const { closeAssistant } = await import('./apply/assistant.ts');
  const cfg = loadSearchConfig();
  openDb();
  let server;
  try {
    server = await startServer(cfg.port);
  } catch (e) {
    if ((e as { code?: string }).code === 'EADDRINUSE') {
      console.log(`The app is already running. Open http://localhost:${cfg.port}`);
      openInDefaultBrowser(`http://localhost:${cfg.port}`);
      process.exit(0);
    }
    throw e;
  }
  const url = `http://localhost:${cfg.port}`;
  console.log(`\nJob Search is running: ${url}\nLeave this window open. Press Ctrl+C to stop.\n`);
  if (!process.argv.includes('--no-open')) openInDefaultBrowser(url);

  const log = (m: string) => console.log(`[${new Date().toLocaleTimeString()}] ${m}`);
  const scheduleDaily = () => {
    setTimeout(async () => {
      await runSearch({ log }).catch((e) => console.error('Daily search failed:', e));
      scheduleDaily();
    }, msUntil(cfg.dailyRunTime));
  };
  scheduleDaily();
  // If the last search is more than 20 hours old, run one now.
  const last = lastRun();
  if (!last || Date.now() - Date.parse(last.finishedAt) > 20 * 3_600_000) {
    setTimeout(() => runSearch({ log }).catch((e) => console.error('Search failed:', e)), 3000);
  }

  const stop = async () => {
    console.log('\nStopping…');
    await closeAssistant();
    server.close();
    closeDb();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

async function search(): Promise<void> {
  const report = await runSearch({ log: (m) => console.log(m), forceJSearch: process.argv.includes('--force-jsearch') });
  console.log('\n' + explainReport(report).join('\n'));
  if (!report.kept && report.nearMisses.length) {
    console.log('\nClose matches that were dropped:');
    for (const n of report.nearMisses.slice(0, 10)) console.log(`  - ${n.title} at ${n.company} (${n.location}): ${n.reason}`);
  }
  closeDb();
}

async function checkCompanies(): Promise<void> {
  const c = loadCompanies();
  const all = [
    ...c.greenhouse.map((b) => ['Greenhouse', b, fetchGreenhouse] as const),
    ...c.lever.map((b) => ['Lever', b, fetchLever] as const),
    ...c.ashby.map((b) => ['Ashby', b, fetchAshby] as const),
  ];
  let bad = 0;
  for (const [kind, board, fn] of all) {
    try {
      const jobs = await fn(board);
      console.log(`ok    ${kind.padEnd(10)} ${board.token.padEnd(20)} ${jobs.length} jobs`);
    } catch (e) {
      bad++;
      console.log(`FAIL  ${kind.padEnd(10)} ${board.token.padEnd(20)} ${(e as Error).message.slice(0, 80)}`);
    }
  }
  console.log(`\n${all.length - bad} of ${all.length} boards work. Remove or fix the FAIL lines in config/companies.json.`);
}

if (command === 'serve') await serve();
else if (command === 'search') await search();
else if (command === 'check-companies') await checkCompanies();
else {
  console.log('Usage: npm start | npm run search | npm run check-companies');
  process.exit(1);
}
