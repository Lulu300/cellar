import { readFileSync } from 'node:fs';
import pkg from '../package.json' with { type: 'json' };

const node = readFileSync('.nvmrc', 'utf8').trim();
if (process.versions.node !== node) {
    throw new Error(`Use Node ${node} (.nvmrc), found ${process.versions.node}.`);
}

const manager = process.env.npm_config_user_agent?.split(' ')[0]?.replace('/', '@');
if (manager !== pkg.packageManager) {
    throw new Error(
        `Run via ${pkg.packageManager} (package.json), found ${manager ?? 'no package manager'}.`
    );
}

const dockerfile = readFileSync('Dockerfile', 'utf8');
const pnpmVersion = dockerfile.match(/^ARG PNPM_VERSION=([\d.]+)$/m)?.[1];
if (`pnpm@${pnpmVersion}` !== pkg.packageManager) {
    throw new Error(
        `Pin ARG PNPM_VERSION in Dockerfile to ${pkg.packageManager} (package.json), found ${pnpmVersion ? `pnpm@${pnpmVersion}` : 'none'}.`
    );
}
