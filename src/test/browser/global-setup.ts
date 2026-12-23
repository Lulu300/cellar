import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { throwawayDataPaths } from '../../../scripts/throwaway-data.mjs';

/** The variable that names the file where vitest.browser.config.ts writes the stray requests. */
export const REQUESTS_FILE = 'CELLAR_STRAY_REQUESTS';

/**
 * Keeps the component tests off the developer's data. Vitest serves them from a Vite server that
 * could also run the app, which would then open data/cellar.db. vitest.browser.config.ts keeps their
 * requests from it. Should one get through, the app finds throwaway folders. Either way, the run
 * fails.
 */
export default function setup() {
    const root = mkdtempSync(path.join(tmpdir(), 'cellar-components-'));
    const paths = throwawayDataPaths(root);
    const requestsFile = path.join(root, 'requests.txt');
    Object.assign(process.env, paths, { [REQUESTS_FILE]: requestsFile });

    return function teardown() {
        const requests = existsSync(requestsFile) ? readFileSync(requestsFile, 'utf8').trim() : '';
        const opened = existsSync(paths.DATABASE_PATH);
        rmSync(root, { recursive: true, force: true });
        if (opened) throw new Error('A component test made the app open its database.');
        if (requests) {
            throw new Error(
                `Component tests sent requests past answerRequests() (src/test/browser/requests.ts):\n${requests}`
            );
        }
    };
}
