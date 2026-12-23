import { appendFileSync } from 'node:fs';
import tailwindcss from '@tailwindcss/vite';
import { playwright } from '@vitest/browser-playwright';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { browserCoverage } from './coverage.config.js';
import app from './vite.config.js';
import { REQUESTS_FILE } from './src/test/browser/global-setup.js';

const PIXEL = Buffer.from('R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==', 'base64');

/**
 * Answers what the page asks for past the stubbed fetch (src/test/browser/requests.ts), such as an
 * <img> or a link, in place of the app, which would open its database. A stored photo is a pixel.
 * Anything else fails the run, once src/test/browser/global-setup.ts reads it.
 */
function inPlaceOfTheApp(): Plugin {
    return {
        name: 'cellar:in-place-of-the-app',
        configureServer(server) {
            // Before Vite serves static/, which holds the real photos of a developer
            server.middlewares.use('/uploads/', (_request, response) => {
                response.setHeader('Content-Type', 'image/gif').end(PIXEL);
            });
            // The barcode reader, which SvelteKit would serve: it takes over Vite's static files
            server.middlewares.use((request, _response, next) => {
                if (request.url?.endsWith('.wasm') && !request.url.startsWith('/@fs/'))
                    request.url = `/@fs${server.config.root}${request.url}`;
                next();
            });
            // After Vite has served its own files, and before SvelteKit
            return () => {
                server.middlewares.use((request, response) => {
                    const sent = `${request.method} ${request.originalUrl}`;
                    const from = request.headers.referer ?? 'an unknown page';
                    appendFileSync(process.env[REQUESTS_FILE]!, `${sent} from ${from}\n`);
                    response.statusCode = 500;
                    response.end(`No app here for ${sent}`);
                });
            };
        }
    };
}

// `pnpm test:components`: the *.browser.test.ts files, in the Chromium of Playwright. Apart from
// `pnpm test`, which needs no browser.
export default defineConfig({
    ...app,
    // The tests see the page as a user does: styled, so that a hidden or covered button fails them.
    plugins: [inPlaceOfTheApp(), tailwindcss(), app.plugins],
    test: {
        allowOnly: false,
        silent: 'passed-only',
        coverage: browserCoverage,
        include: ['src/**/*.browser.test.ts'],
        globalSetup: ['src/test/browser/global-setup.ts'],
        setupFiles: ['src/test/browser/setup.ts'],
        // As long as an assertion of the journeys waits (playwright.config.ts)
        expect: { poll: { timeout: 5000 } },
        browser: {
            enabled: true,
            headless: true,
            provider: playwright({ contextOptions: { locale: 'en-US' }, actionTimeout: 5000 }),
            instances: [{ browser: 'chromium' }],
            viewport: { width: 1280, height: 720 },
            screenshotFailures: false
        }
    }
});
