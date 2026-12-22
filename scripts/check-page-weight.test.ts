import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { checkPages } from './check-page-weight.mjs';

let root: string;
beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'cellar-page-weight-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function write(file: string, content: string | Buffer) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
}

const node = (n: number) => `.svelte-kit/generated/build/client-optimized/nodes/${n}.js`;

type Chunk = { kB: number; name?: string; imports?: string[]; dynamicImports?: string[] };

/**
 * The parts of a build that the check reads. The page /wines has the layouts 0 and 2 and is node 4,
 * which imports the scanner on demand, and node 3 is another page. Everything the page loads at
 * first view weighs 100 kB.
 */
function build(chunks: Record<string, Chunk> = {}) {
    const all: Record<string, Chunk> = {
        'kit/entry.js': { kB: 7, imports: ['_shared.js'], dynamicImports: ['kit/client-entry.js'] },
        // SvelteKit's runtime, which the entry always loads
        'kit/client-entry.js': { kB: 3 },
        'client-optimized/app.js': { kB: 5, dynamicImports: [0, 1, 2, 3, 4].map(node) },
        [node(0)]: { kB: 10, imports: ['_shared.js'] },
        [node(1)]: { kB: 1 },
        [node(2)]: { kB: 4 },
        [node(3)]: { kB: 500 },
        [node(4)]: { kB: 20, imports: ['_table.js'], dynamicImports: ['scanner.js'] },
        // Import each other, and the first is imported twice
        '_shared.js': { kB: 15, name: 'shared', imports: ['_table.js'] },
        '_table.js': { kB: 30, name: 'table', imports: ['_shared.js'] },
        'scanner.js': { kB: 16, name: 'scanner' },
        ...chunks
    };
    const file = (key: string) => `_app/${key.replace(/.*\/nodes\//, 'nodes/')}`;
    const manifest = Object.entries(all).map(([key, { kB, ...chunk }]) => {
        write(`build/client/${file(key)}.gz`, Buffer.alloc(kB * 1000));
        return [key, { file: file(key), ...chunk, ...(key === '_table.js' && { css: ['t.css'] }) }];
    });
    write('build/client/t.css.gz', Buffer.alloc(5000));
    write(
        '.svelte-kit/output/client/.vite/manifest.json',
        JSON.stringify(Object.fromEntries(manifest))
    );
    const entry = ['kit/entry.js', 'kit/client-entry.js', 'client-optimized/app.js', '_shared.js'];
    write('.svelte-kit/output/package.json', '{ "type": "module" }');
    write(
        '.svelte-kit/output/server/manifest.js',
        `export const manifest = {
            client: { imports: ${JSON.stringify(entry.map(file))} },
            routes: [
                { id: '/api/wines', page: null },
                { id: '/wines', page: { layouts: [0,,2,], errors: [1,,], leaf: 4 } }
            ]
        };`
    );
}

it('weighs once each file of the entry, the layouts and the page, without the code loaded on demand', async () => {
    build();
    expect(await checkPages(root, { '/wines': 95 })).toEqual([
        { page: '/wines', ok: true, text: '/wines: 100.0 kB gzipped (limit 95 + 5 kB)' }
    ]);
});

it('fails with the page, the sizes and the largest files above the limit', async () => {
    build();
    const [{ ok, text }] = await checkPages(root, { '/wines': 94 });
    expect(ok).toBe(false);
    expect(text).toContain('/wines: 100.0 kB gzipped (limit 94 + 5 kB)');
    expect(text).toContain('JavaScript 95.0 kB, CSS 5.0 kB, in 10 files');
    expect(text).toMatch(/30\.0 kB _app\/_table\.js \(table\)\n.*20\.0 kB _app\/nodes\/4\.js/);
    expect(text).not.toContain('scanner');
});

it('tells to lower the size of a page that became lighter', async () => {
    build();
    const texts = (await checkPages(root, { '/wines': 102 })).concat(
        await checkPages(root, { '/wines': 103 })
    );
    expect(texts.map(({ ok, text }) => [ok, text])).toEqual([
        [true, '/wines: 100.0 kB gzipped (limit 102 + 5 kB)'],
        [true, '/wines: 100.0 kB gzipped (limit 103 + 5 kB), lower its size to 100']
    ]);
});

it('fails when code loaded on demand becomes a static import', async () => {
    build({ [node(4)]: { kB: 20, imports: ['_table.js', 'scanner.js'] } });
    const [{ ok, text }] = await checkPages(root, { '/wines': 100 });
    expect(ok).toBe(false);
    expect(text).toContain('/wines: 116.0 kB');
    expect(text).toContain('(scanner)');
});

it('refuses a page or a node that the build does not have, instead of weighing less', async () => {
    build();
    await expect(checkPages(root, { '/bottles': 100 })).rejects.toThrow('No page /bottles');
    await expect(checkPages(root, { '/api/wines': 100 })).rejects.toThrow('No page /api/wines');
    const file = '.svelte-kit/output/client/.vite/manifest.json';
    const chunks = JSON.parse(readFileSync(path.join(root, file), 'utf8'));
    for (const missing of ['kit/client-entry.js', node(4)]) {
        write(file, JSON.stringify({ ...chunks, [missing]: undefined }));
        await expect(checkPages(root, { '/wines': 100 })).rejects.toThrow('Cannot find the entry');
    }
});
