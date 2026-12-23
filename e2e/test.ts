import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { test as base, type BrowserContext, type Page } from '@playwright/test';

/** Where `pnpm coverage` wants what the browser ran; not set for a normal run. */
const directory = process.env.JOURNEY_COVERAGE;

/**
 * Records the code of the app that a page runs. Chromium forgets it when the page loads another
 * document: it is read often, and before each load that the journeys ask for. What runs in the last
 * moments before a load that the app starts itself may be missed.
 */
async function record(page: Page) {
    const devtools = await page.context().newCDPSession(page);
    await devtools.send('Profiler.enable');
    await devtools.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });

    const scripts: unknown[] = [];
    const read = async () => {
        const { result } = await devtools.send('Profiler.takePreciseCoverage');
        scripts.push(...result.filter(({ url }) => url.includes('/_app/')));
    };
    // The page may close during a read, which then has nothing left to say.
    const timer = setInterval(() => void read().catch(() => {}), 300);
    const [goto, reload] = [page.goto.bind(page), page.reload.bind(page)];
    page.goto = async (...args) => {
        await read();
        return goto(...args);
    };
    page.reload = async (...args) => {
        await read();
        return reload(...args);
    };
    return async function save() {
        clearInterval(timer);
        await read().catch(() => {});
        writeFileSync(path.join(directory!, `${randomUUID()}.json`), JSON.stringify(scripts));
    };
}

/** Records the pages of `context`, until it closes. */
function recordPages(context: BrowserContext) {
    const saves: (() => Promise<void>)[] = [];
    const newPage = context.newPage.bind(context);
    context.newPage = async () => {
        const page = await newPage();
        saves.push(await record(page));
        return page;
    };
    const close = context.close.bind(context);
    context.close = async (options) => {
        for (const save of saves.splice(0)) await save();
        await close(options);
    };
}

/** Playwright's `test`, which also records the coverage of the journeys for `pnpm coverage`. */
export const test = !directory
    ? base
    : base.extend({
          // Playwright opens the context of each journey with it too.
          browser: [
              async ({ browser }, use) => {
                  const newContext = browser.newContext.bind(browser);
                  browser.newContext = async (options) => {
                      const context = await newContext(options);
                      recordPages(context);
                      return context;
                  };
                  await use(browser);
              },
              { scope: 'worker' }
          ]
      });
