import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

let cwd: string;
let bin: string;
const gitPath = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();

/** Put a stand-in for a tool on the PATH: the real ones may not be installed here. */
function install(tool: string, status = 0) {
    const script = `#!/bin/sh\necho "${tool}:" "$@"\nexit ${status}\n`;
    writeFileSync(join(bin, tool), script, { mode: 0o755 });
}

function check(env: Record<string, string> = {}) {
    return spawnSync(process.execPath, [resolve('scripts/check-shell.mjs')], {
        cwd,
        // Only the stand-ins and Git: Ubuntu keeps ShellCheck beside Git.
        env: { PATH: bin, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1', ...env },
        encoding: 'utf8'
    });
}

beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), 'cellar-check-shell-'));
    bin = join(cwd, 'bin');
    mkdirSync(bin);
    symlinkSync(gitPath, join(bin, 'git'));
    execFileSync('git', ['init', '--quiet'], { cwd, env: { PATH: process.env.PATH, HOME: cwd } });
    mkdirSync(join(cwd, '.githooks'));
    mkdirSync(join(cwd, 'scripts'));
    writeFileSync(join(cwd, '.githooks/pre-commit'), '#!/bin/sh\n');
    writeFileSync(join(cwd, 'scripts/new script.sh'), '#!/bin/sh\n');
});

afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
});

it('checks the workflows, the hooks and the scripts, even those not yet staged', () => {
    install('actionlint');
    install('shellcheck');
    const { status, stdout, stderr } = check({ CI: 'true' });
    expect(stdout).toBe('actionlint:\nshellcheck: .githooks/pre-commit scripts/new script.sh\n');
    expect(stderr).toBe('');
    expect(status).toBe(0);
});

it.each(['actionlint', 'shellcheck'])('fails when %s finds a mistake', (tool) => {
    install('actionlint');
    install('shellcheck');
    install(tool, 1);
    expect(check().status).toBe(1);
});

it.each([
    ['actionlint', 'shellcheck'],
    ['shellcheck', 'actionlint']
])('says that it skips a missing %s, still runs %s, and fails in CI', (missing, installed) => {
    install(installed);
    const local = check();
    expect(local.stderr).toContain(`SKIPPED: ${missing} is not installed`);
    expect(local.stdout).toContain(`${installed}:`);
    expect(local.status).toBe(0);
    const ci = check({ CI: 'true' });
    expect(ci.stderr).toContain(`${missing} is not installed`);
    expect(ci.status).toBe(1);
});
