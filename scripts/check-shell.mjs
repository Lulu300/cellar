// Checks the GitHub workflows with actionlint and the shell scripts with ShellCheck. Neither is an
// npm package: without them a local run says what it skips, while CI, which sets CI=true, fails.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

/** Run a tool, or report that it is missing.
 * @param {string} tool @param {string[]} args @param {string} subject */
function lint(tool, args, subject) {
    const { error, status } = spawnSync(tool, args, { stdio: 'inherit' });
    if (!error) {
        if (status !== 0) process.exitCode = 1;
        return;
    }
    if (!('code' in error) || error.code !== 'ENOENT') throw error;
    if (process.env.CI) {
        console.error(`${tool} is not installed: cannot check ${subject}.`);
        process.exitCode = 1;
    } else {
        console.warn(
            `SKIPPED: ${tool} is not installed, so ${subject} were not checked. CI will check them.`
        );
    }
}

// Also reads the "run" steps with ShellCheck, when it is installed.
lint('actionlint', [], 'the GitHub workflows');

const scripts = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.sh', '.githooks'],
    { encoding: 'utf8' }
)
    .split('\0')
    .filter((file) => file && existsSync(file));
lint('shellcheck', scripts, 'the shell scripts');
