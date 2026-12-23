import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import setup, { REQUESTS_FILE } from './global-setup';

const VARIABLES = ['DATA_DIR', 'DATABASE_PATH', 'UPLOADS_DIR', 'CSV_IMPORTS_DIR'];

/** The guard, set up on variables that this test restores, and its folder. */
function guard() {
    for (const name of [...VARIABLES, REQUESTS_FILE]) vi.stubEnv(name, '/real/data');
    const teardown = setup();
    return { teardown, root: path.dirname(process.env.DATA_DIR!) };
}

afterEach(() => {
    vi.unstubAllEnvs();
});

describe('the guard of the component tests', () => {
    it('moves every folder of the app to a throwaway one, removed at the end', () => {
        const { teardown, root } = guard();

        for (const name of VARIABLES) {
            expect(process.env[name]!.startsWith(root + path.sep)).toBe(true);
        }
        teardown();
        expect(existsSync(root)).toBe(false);
    });

    it('fails the run once the app has opened its database', () => {
        const { teardown, root } = guard();
        mkdirSync(process.env.DATA_DIR!);
        writeFileSync(process.env.DATABASE_PATH!, '');

        expect(teardown).toThrow('made the app open its database');
        expect(existsSync(root)).toBe(false);
    });

    it('fails the run and names the requests that no test answered', () => {
        const { teardown, root } = guard();
        writeFileSync(process.env[REQUESTS_FILE]!, 'GET /api/wines\n');

        expect(teardown).toThrow('GET /api/wines');
        expect(existsSync(root)).toBe(false);
    });
});
