import { defineConfig, devices } from '@playwright/test';
import { e2eServers } from './e2e/servers.js';

// Serial by default. E2E_WORKERS=2 runs the journeys on two workers, each on a server of its own.
const { workers, baseURL, webServer } = await e2eServers();

export default defineConfig({
    testDir: 'e2e',
    workers,
    // On the runners of CI, the longest journeys took 32 s (wines) and 27 s (storage), over or near
    // Playwright's default of 30 s, before the accessibility checks. On a Mac these add 3 to 6 s to
    // each, and the journey of the other pages takes 20 s. Each assertion still has 5 s.
    timeout: 60_000,
    forbidOnly: true,
    reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
    use: {
        baseURL,
        locale: 'en-US',
        trace: 'retain-on-failure'
    },
    // The journeys follow the menu of the top bar, which shows from 768 px wide with a mouse:
    // Desktop Chrome's.
    projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
    webServer
});
