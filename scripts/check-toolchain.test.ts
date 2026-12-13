import { spawnSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import pkg from '../package.json' with { type: 'json' };

const read = (file: string) => readFileSync(file, 'utf8');
const node = read('.nvmrc').trim();

it('rejects a shell with the wrong runtime, even after an install', () => {
    const agent = pkg.packageManager.replace('@', '/') + ' npm/? node/?';
    const cwd = process.env.DATA_DIR!;
    const check = (manager: string) =>
        spawnSync(process.execPath, [resolve('scripts/check-toolchain.mjs')], {
            cwd,
            encoding: 'utf8',
            env: { npm_config_user_agent: manager }
        });
    writeFileSync(join(cwd, '.nvmrc'), process.versions.node);
    expect(check(agent).status).toBe(0);
    expect(check('pnpm/0.0.0').stderr).toContain(pkg.packageManager);
    writeFileSync(join(cwd, '.nvmrc'), '0.0.0');
    expect(check(agent).stderr).toContain('Use Node 0.0.0');
});

it('pins the production image by digest to the Node release tested in CI', () => {
    const image = read('Dockerfile').match(
        /^ARG NODE_IMAGE=node:([\d.]+)-alpine\d+\.\d+@sha256:[a-f0-9]{64}$/m
    );
    expect(image?.[1]).toBe(node);
});

it('pins each external GitHub action to one revision across workflows', () => {
    const pinned = new Map<string, string>();
    for (const name of readdirSync('.github/workflows').filter((name) => /\.ya?ml$/.test(name))) {
        const workflow = read(`.github/workflows/${name}`);
        for (const [, value] of workflow.matchAll(/^ *(?:- +)?uses: *(.+)$/gm)) {
            if (value.startsWith('./')) continue;
            const action = value.match(/^([\w./-]+)@[a-f0-9]{40} +# v\d+\.\d+\.\d+$/);
            expect(action, name + ': ' + value).not.toBeNull();
            const id = action![1];
            expect(value).toBe(pinned.get(id) ?? value);
            pinned.set(id, value);
        }
    }
});
