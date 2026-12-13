import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Builder } from '@sveltejs/kit';
import { afterEach, describe, expect, it } from 'vitest';
import { adapterWithoutUploads } from './vite.config';

const folders: string[] = [];
afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function walkFiles(dir: string, prefix = ''): string[] {
    if (!existsSync(dir)) return [];
    const results: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) results.push(...walkFiles(path.join(dir, entry.name), relative));
        else results.push(relative);
    }
    return results;
}

/**
 * The part of SvelteKit's builder that adapter-node 6 calls, for a build whose static folder holds
 * `files`. Should adapter-node call more of it, the test fails: check then that the build still
 * leaves the uploads out.
 */
function builderWithStaticFiles(
    root: string,
    files: string[],
    serverFiles: string[] = []
): Builder {
    const serverDir = path.join(root, 'server-output');
    mkdirSync(serverDir);
    for (const file of serverFiles) {
        mkdirSync(path.dirname(path.join(serverDir, file)), { recursive: true });
        writeFileSync(path.join(serverDir, file), file);
    }
    return {
        config: { paths: { base: '', origin: '' } },
        log: { minor: () => {} },
        prerendered: { paths: [] },
        mimeTypes: {},
        writeClient(dest: string) {
            for (const file of files) {
                mkdirSync(path.dirname(path.join(dest, file)), { recursive: true });
                writeFileSync(path.join(dest, file), file);
            }
            return files;
        },
        writePrerendered: () => [],
        async compress(dir: string) {
            const compressed = walkFiles(dir);
            for (const file of compressed) {
                const abs = path.join(dir, file);
                writeFileSync(`${abs}.gz`, `gz:${file}`);
                writeFileSync(`${abs}.br`, `br:${file}`);
            }
            return compressed;
        },
        getServerDirectory: () => serverDir,
        generateServerInstance: () => {},
        hasServerInstrumentationFile: () => false,
        copy(from: string, to: string) {
            cpSync(from, to, { recursive: true });
            return [];
        },
        getAppPath: () => '_app'
    } as unknown as Builder;
}

describe('adapterWithoutUploads', () => {
    // static/uploads holds the uploaded images when the app runs outside Docker.
    it('leaves static/uploads out of the build and precompresses static client assets', async () => {
        const root = mkdtempSync(path.join(tmpdir(), 'cellar-adapter-'));
        folders.push(root);
        const out = path.join(root, 'build');
        const builder = builderWithStaticFiles(root, ['robots.txt', 'uploads/wines/wine-a.jpg']);

        await adapterWithoutUploads(out).adapt(builder);

        expect(existsSync(path.join(out, 'client', 'robots.txt'))).toBe(true);
        expect(existsSync(path.join(out, 'client', 'robots.txt.gz'))).toBe(true);
        expect(existsSync(path.join(out, 'client', 'robots.txt.br'))).toBe(true);
        expect(existsSync(path.join(out, 'client', 'uploads'))).toBe(false);
        const servedFiles = readFileSync(path.join(out, 'adapter-node.js'), 'utf8');
        expect(servedFiles).toContain('robots.txt');
        expect(servedFiles).toContain('\\"gz\\":');
        expect(servedFiles).toContain('\\"br\\":');
        expect(servedFiles).not.toContain('uploads/');
    });

    it('drops the duplicate zxing_reader.wasm from build/server while keeping the client copy', async () => {
        const root = mkdtempSync(path.join(tmpdir(), 'cellar-adapter-'));
        folders.push(root);
        const out = path.join(root, 'build');
        const wasm = '_app/immutable/assets/zxing_reader.test1234.wasm';
        const css = '_app/immutable/assets/_layout.test1234.css';
        const builder = builderWithStaticFiles(root, [wasm], [wasm, css]);

        await adapterWithoutUploads(out).adapt(builder);

        expect(existsSync(path.join(out, 'client', wasm))).toBe(true);
        expect(existsSync(path.join(out, 'server', wasm))).toBe(false);
        expect(existsSync(path.join(out, 'server', css))).toBe(true);
    });
});
