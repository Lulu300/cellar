import { defineConfig, devices } from '@playwright/test';
import { e2eServers } from './e2e/servers.js';

// Serial by default. E2E_WORKERS=2 runs the journeys on two workers, each on a server of its own.
const { workers, baseURL, webServer } = await e2eServers();

export default defineConfig({
    testDir: 'e2e',
    workers,
    // The longest journey takes about 30 s, Playwright's default, on the runners of CI. Each
    // assertion still has 5 s.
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
