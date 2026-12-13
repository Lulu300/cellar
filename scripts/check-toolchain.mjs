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
