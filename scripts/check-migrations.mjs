// Run from the repository root. Read the worktree, including additions not yet staged.
import { execFileSync, spawnSync } from 'node:child_process';
import {
    cpSync,
    lstatSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    symlinkSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { throwawayDataPaths } from './throwaway-data.mjs';

const journal = 'drizzle/meta/_journal.json';

function migrationBase() {
    const refs = process.env.MIGRATION_BASE
        ? [process.env.MIGRATION_BASE]
        : ['develop', 'origin/develop'];
    for (const ref of refs) {
        const result = spawnSync(
            'git',
            ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`],
            { encoding: 'utf8' }
        );
        if (result.status === 0) return result.stdout.trim();
    }
    throw new Error(
        `Cannot find ${refs.join(' or ')}. Fetch develop or set MIGRATION_BASE to an available base commit.`
    );
}

/** @param {ReturnType<typeof inventory>} files */
function checkHistory(files) {
    const base = migrationBase();
    const changed = execFileSync(
        'git',
        [
            'diff',
            '--name-only',
            '--no-renames',
            '--diff-filter=a',
            base,
            '--',
            'drizzle/',
            `:(exclude)${journal}`
        ],
        { encoding: 'utf8' }
    );
    if (changed) {
        throw new Error(`Already integrated migrations changed since ${base}:\n${changed}`);
    }

    const previous = JSON.parse(
        execFileSync('git', ['show', `${base}:${journal}`], { encoding: 'utf8' })
    );
    const current = JSON.parse(readFileSync(journal, 'utf8'));
    if (!isDeepStrictEqual(previous.entries, current.entries.slice(0, previous.entries.length))) {
        throw new Error(`${journal} must preserve all entries from ${base} in order.`);
    }

    checkJournal(current.entries, files);
}

/** @param {{idx: number, tag: string, when: number}[]} entries
 * @param {ReturnType<typeof inventory>} files */
function checkJournal(entries, files) {
    const expected = new Set([journal]);
    for (const [index, entry] of entries.entries()) {
        const number = String(index).padStart(4, '0');
        if (
            entry.idx !== index ||
            !entry.tag.startsWith(number + '_') ||
            !Number.isSafeInteger(entry.when) ||
            (index > 0 && entry.when <= entries[index - 1].when)
        ) {
            throw new Error(`Invalid migration number or timestamp at ${journal} entry ${index}.`);
        }
        expected.add(`drizzle/${entry.tag}.sql`);
        expected.add(`drizzle/meta/${number}_snapshot.json`);
    }
    for (const file of files.keys()) {
        if (path.basename(file) === '.DS_Store') continue;
        if (!expected.delete(file)) throw new Error(`${file} has no matching entry in ${journal}.`);
    }
    if (expected.size)
        throw new Error(`Missing files from ${journal}: ${[...expected].join(', ')}`);
}

/** @param {string} folder */
function inventory(folder) {
    if (!lstatSync(folder).isDirectory())
        throw new Error(`Expected a migration directory: ${folder}`);
    const files = new Map();
    for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
        if (entry.isDirectory()) continue;
        const file = path.join(entry.parentPath, entry.name);
        if (!entry.isFile()) throw new Error(`Expected a regular migration file: ${file}`);
        files.set(path.join('drizzle', path.relative(folder, file)), readFileSync(file));
    }
    return files;
}

/** @param {ReturnType<typeof inventory>} before */
function checkSchema(before) {
    const cwd = mkdtempSync(path.join(tmpdir(), 'cellar-migrations-'));
    try {
        for (const name of ['src', 'drizzle.config.ts', 'node_modules']) {
            symlinkSync(path.resolve(name), path.join(cwd, name));
        }
        const copy = path.join(cwd, 'drizzle');
        cpSync('drizzle', copy, { recursive: true });
        const result = spawnSync('node_modules/.bin/drizzle-kit', ['generate'], {
            cwd,
            env: { ...process.env, ...throwawayDataPaths(cwd) },
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            timeout: 30000
        });
        if (result.error) throw result.error;
        if (!isDeepStrictEqual(before, inventory(copy))) {
            throw new Error(
                'Migrations do not match schema.ts. Run pnpm db:generate and review the result.'
            );
        }
        // Drizzle Kit can exit successfully after an error or an unanswered rename prompt.
        if (result.status !== 0 || !result.stdout.includes('No schema changes')) {
            throw new Error(
                `Drizzle could not verify schema.ts non-interactively.\n${result.stdout}${result.stderr}`
            );
        }
    } finally {
        rmSync(cwd, { recursive: true, force: true });
    }
}

const files = inventory('drizzle');
checkHistory(files);
checkSchema(files);
