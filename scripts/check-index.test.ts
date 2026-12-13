import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

it('allows seeded CSV files but blocks even a forced data file already removed from disk', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'cellar-check-index-'));
    try {
        // Never inherit a hook's Git index or working tree.
        const env = { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' };
        const git = (...args: string[]) => execFileSync('git', args, { cwd, env });
        const check = () =>
            spawnSync(process.execPath, [resolve('scripts/check-index.mjs')], {
                cwd,
                env,
                encoding: 'utf8'
            });
        git('init', '--quiet');
        mkdirSync(join(cwd, 'scripts/data'), { recursive: true });
        writeFileSync(join(cwd, 'scripts/data/seed.csv'), 'name');
        git('add', 'scripts');
        expect(check().status).toBe(0);
        for (const folder of ['data', 'docker-data', 'static/uploads', 'csv-imports']) {
            const file = folder + '/nested/notes.txt';
            mkdirSync(join(cwd, folder, 'nested'), { recursive: true });
            writeFileSync(join(cwd, file), 'example');
            git('add', '-f', file);
            unlinkSync(join(cwd, file));
            const result = check();
            expect(result.status).toBe(1);
            expect(result.stderr).toContain(file);
            git('rm', '--cached', file);
        }
    } finally {
        rmSync(cwd, { recursive: true, force: true });
    }
});
