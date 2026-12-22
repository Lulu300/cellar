import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

const cwd = mkdtempSync(join(tmpdir(), 'cellar-check-commits-'));
// Never inherit a hook's Git index, signing preferences or working tree.
const env = { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' };
const identity = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com'];
const git = (...args: string[]) => execFileSync('git', [...identity, ...args], { cwd, env });
const commit = (message: string) => git('commit', '--quiet', '--allow-empty', '-m', message);
const check = (base?: string) =>
    spawnSync(process.execPath, [resolve('scripts/check-commits.mjs')], {
        cwd,
        env: { ...env, MIGRATION_BASE: base },
        encoding: 'utf8'
    });

beforeAll(() => {
    git('init', '--quiet', '-b', 'develop');
    commit('a message older than the check');
});

beforeEach(() => {
    git('switch', '--quiet', '-C', 'task', 'develop');
});

afterAll(() => {
    rmSync(cwd, { recursive: true, force: true });
});

it('accepts conventional commits, releases and reverts, and never reads the history', () => {
    commit('feat: add a cellar');
    commit('fix(csv-import)!: refuse an empty file\n\nBREAKING CHANGE: fill it.');
    commit('test(docker,test): share a fixture');
    commit('chore(release): 1.14.0-rc.0');
    writeFileSync(join(cwd, 'file'), 'content');
    git('add', 'file');
    commit('chore(release): start 1.14.0-rc.1');
    git('revert', '--no-edit', 'HEAD');
    git('revert', '--no-edit', 'HEAD');
    const { status, stdout } = check();
    expect(stdout).toContain('7 checked');
    expect(status).toBe(0);
});

it('reads a signed commit when Git is set to show signatures', () => {
    const key = join(cwd, 'key');
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key]);
    git('config', 'log.showSignature', 'true');
    git('config', 'gpg.format', 'ssh');
    git('config', 'user.signingKey', key);
    git('commit', '--quiet', '--allow-empty', '-S', '-m', 'feat: add a cellar');
    const { status, stdout } = check();
    expect(stdout).toContain('1 checked');
    expect(status).toBe(0);
});

it('leaves out a merge commit, but not the commits that it brings', () => {
    commit('feat: add a cellar');
    git('switch', '--quiet', '-c', 'other', 'develop');
    commit('fix: keep the vintage');
    git('merge', '--quiet', '--no-ff', '-m', "Merge branch 'task'", 'task');
    expect(check().status).toBe(0);
    git('switch', '--quiet', 'task');
    commit('oops');
    git('switch', '--quiet', 'other');
    git('merge', '--quiet', '--no-ff', '-m', "Merge branch 'task' again", 'task');
    const { status, stderr } = check();
    expect(status).toBe(1);
    expect(stderr).toContain('"oops"');
    expect(stderr).not.toContain('Merge branch');
});

it.each([
    'add a cellar',
    'feta: add a cellar',
    'Feat: add a cellar',
    'feat:add a cellar',
    'feat (wines): add a cellar',
    'feat(): add a cellar',
    'fixup! feat: add a cellar',
    'feat: add a cellar\nwithout a blank line'
])('refuses %j, even below a good commit', (message) => {
    commit(message);
    commit('feat: add a wine');
    const { status, stderr } = check();
    expect(status).toBe(1);
    expect(stderr).toContain(JSON.stringify(message.split('\n')[0]));
    expect(stderr).not.toContain('add a wine');
});

it('starts from the base that CI gives, and fails without one', () => {
    commit('oops');
    commit('feat: add a wine');
    expect(check('HEAD^').status).toBe(0);
    expect(check('HEAD^^').status).toBe(1);
    expect(check('missing').status).toBe(1);
});
