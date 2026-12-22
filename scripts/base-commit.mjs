import { spawnSync } from 'node:child_process';

/** The commit that the checks of a branch compare it with: MIGRATION_BASE, as CI sets it, or develop. */
export function baseCommit() {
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
