import { execFileSync, spawnSync } from 'node:child_process';
import {
    appendFileSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { throwawayDataPaths } from './throwaway-data.mjs';

const cwd = mkdtempSync(path.join(tmpdir(), 'cellar-check-migrations-'));
const file = (name: string) => path.join(cwd, name);
// Never inherit a hook's Git index, signing preferences or working tree.
const env = {
    PATH: process.env.PATH,
    HOME: cwd,
    GIT_CONFIG_NOSYSTEM: '1',
    ...throwawayDataPaths(cwd)
};
const git = (...args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8' });
const generate = (name: string) =>
    execFileSync('node_modules/.bin/drizzle-kit', ['generate', '--name', name], { cwd, env });
const journal = file('drizzle/meta/_journal.json');

function check(base?: string) {
    return spawnSync(process.execPath, [path.resolve('scripts/check-migrations.mjs')], {
        cwd,
        env: { ...env, MIGRATION_BASE: base },
        encoding: 'utf8'
    });
}

beforeAll(() => {
    mkdirSync(file('src'));
    git('init', '-q', '-b', 'develop');
    symlinkSync(path.resolve('node_modules'), file('node_modules'));
    writeFileSync(
        file('drizzle.config.ts'),
        `export default { dialect: 'sqlite', schema: './src/schema.ts', out: './drizzle' };`
    );
    writeFileSync(
        file('src/schema.ts'),
        `import { sqliteTable, integer } from 'drizzle-orm/sqlite-core';
export const bottles = sqliteTable('bottles', { id: integer('id') });`
    );
    generate('first');
    git('add', 'drizzle', 'src/schema.ts');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'initial');
});

afterEach(() => {
    rmSync(file('drizzle'), { recursive: true, force: true });
    git('restore', 'drizzle', 'src');
});

afterAll(() => rmSync(cwd, { recursive: true, force: true }));

describe('migration checks', () => {
    it.each(['0000_first.sql', 'meta/0000_snapshot.json'])('rejects a rewrite of %s', (name) => {
        const filename = 'drizzle/' + name;
        appendFileSync(file(filename), ' ');
        expect(check().stderr).toContain(filename);
    });

    it('protects the old journal entries', () => {
        const history = JSON.parse(readFileSync(journal, 'utf8'));
        history.entries[0].when--;
        writeFileSync(journal, JSON.stringify(history));
        expect(check().stderr).toContain('_journal.json');
    });

    it('rejects a migration that installed databases would skip', () => {
        const history = JSON.parse(readFileSync(journal, 'utf8'));
        history.entries.push({ ...history.entries[0], idx: 1, tag: '0001_late' });
        writeFileSync(journal, JSON.stringify(history));
        expect(check().stderr).toContain('timestamp');
    });

    it('rejects an untracked migration absent from the journal', () => {
        const orphan = file('drizzle/0001_orphan.sql');
        writeFileSync(orphan, 'SELECT 1;');
        expect(check().stderr).toContain('0001_orphan.sql');
    });

    it('fails when an explicit base cannot be resolved', () => {
        expect(check('missing').stderr).toContain('MIGRATION_BASE');
    });

    it('fails without prompting when Drizzle needs a rename decision', () => {
        const schema = file('src/schema.ts');
        writeFileSync(schema, readFileSync(schema, 'utf8').replaceAll('bottles', 'wines'));
        const result = check();
        expect(result.status).toBe(1);
        expect(result.stderr).toContain('non-interactively');
    });

    it('detects a schema change without changing the worktree and accepts the generated addition', () => {
        appendFileSync(
            file('src/schema.ts'),
            `\nexport const wines = sqliteTable('wines', { id: integer('id') });`
        );
        const before = git('status', '--porcelain', '-uall');
        const result = check();
        expect(result.status).toBe(1);
        expect(result.stderr).toContain('pnpm db:generate');
        expect(git('status', '--porcelain', '-uall')).toBe(before);
        generate('second');
        writeFileSync(file('drizzle/.DS_Store'), 'Finder metadata');
        const valid = check();
        expect(valid.status, valid.stderr).toBe(0);
    });
});
