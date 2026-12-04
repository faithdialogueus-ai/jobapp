import path from 'node:path';
import { chromium, type BrowserContext } from 'playwright';
import { dataDir } from '../paths.ts';

type Channel = 'msedge' | 'chrome' | 'chromium';

function channelsToTry(pref: string): Channel[] {
  if (pref === 'msedge' || pref === 'chrome' || pref === 'chromium') return [pref];
  // Edge comes with every Windows PC; on a Mac, Chrome is the usual one.
  return process.platform === 'win32' ? ['msedge', 'chrome', 'chromium'] : ['chrome', 'msedge', 'chromium'];
}

/**
 * Opens a visible browser with its own profile in data/, so sign-ins you make there
 * (for example a Workday account) are remembered next time. Your everyday browser profile isn't touched.
 */
export async function launchAssistantBrowser(pref: string): Promise<BrowserContext> {
  const headless = process.env.JOBAPP_HEADLESS === '1';
  const executablePath = process.env.JOBAPP_BROWSER_PATH || undefined;
  let lastError: unknown;
  for (const channel of executablePath ? (['chromium'] as Channel[]) : channelsToTry(pref)) {
    try {
      return await chromium.launchPersistentContext(path.join(dataDir(), `browser-profile-${channel}`), {
        headless,
        executablePath,
        channel: channel === 'chromium' ? undefined : channel,
        viewport: null,
        args: headless ? [] : ['--start-maximized'],
      });
    } catch (e) {
      lastError = e;
    }
  }
  const first = String((lastError as Error)?.message ?? lastError).split('\n')[0];
  throw new Error(`Couldn't open a browser for the assistant. Install Google Chrome, or run "npm run setup-browser" once. (${first})`);
}
