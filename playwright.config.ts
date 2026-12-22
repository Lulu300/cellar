import { defineConfig, devices } from '@playwright/test';
import { e2eServers } from './e2e/servers.js';

// Serial by default. E2E_WORKERS=2 runs the journeys on two workers, each on a server of its own.
const { workers, baseURL, webServer } = await e2eServers();

export default defineConfig({
    testDir: 'e2e',
    workers,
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
