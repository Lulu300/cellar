// Checks the messages of the commits that develop does not have yet: git-cliff (cliff.toml) sorts
// them into the changelog by their type. Merge commits are left out.
import { execFileSync } from 'node:child_process';
import { baseCommit } from './base-commit.mjs';

const types = 'build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test';
const conventional = new RegExp(`^(${types})(\\([\\w.,/-]+\\))?!?: \\S`);
// The subject that git revert writes, also for the revert of a revert.
const reverted = /^(Revert|Reapply) ".+"$/;

const base = baseCommit();
const commits = execFileSync(
    'git',
    ['log', '-z', '--no-merges', '--no-show-signature', '--format=%h %B', `${base}..HEAD`],
    { encoding: 'utf8' }
)
    .split('\0')
    .filter(Boolean);

const errors = commits.flatMap((commit) => {
    const [, hash, message] = /** @type {RegExpMatchArray} */ (commit.match(/^(\w+) ([^]*)$/));
    const [subject, secondLine] = message.split('\n');
    const name = `${hash} ${JSON.stringify(subject)}`;
    if (!conventional.test(subject) && !reverted.test(subject)) {
        return [`${name}: write "type(scope): summary", with a type among ${types}.`];
    }
    // Without it, git-cliff does not read the type and prints the subject as it is.
    if (secondLine) return [`${name}: leave the second line blank.`];
    return [];
});

if (errors.length) {
    console.error(`Reword these commits (README.md, "Verification"):\n  ${errors.join('\n  ')}`);
    process.exitCode = 1;
} else {
    console.log(`Commit messages: ${commits.length} checked since ${base.slice(0, 8)}.`);
}
