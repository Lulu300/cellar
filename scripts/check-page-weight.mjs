// Checks the JavaScript and CSS that each main page loads at first view, in the last build
// (`pnpm build` first): SvelteKit's entry and runtime, the page and its layouts, with all their
// static imports. Other code behind an import(), such as the barcode scanner, does not count until
// it becomes a static import, which this check is there to notice.
//
// The sizes are those of the .gz files that the build writes and server.js sends as they are.
// Gzip, not Brotli: browsers accept Brotli only over HTTPS, and home installs are often on plain
// HTTP. It is also the larger of the two, by about 13%.
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * What a page may gain over its size below before the check fails, in kB (1000 bytes). Keep it
 * under 6 kB: the smallest library that a page loads on demand, qrcode on /wines/[id], weighs
 * 8.8 kB, and would slip into the page within a larger margin plus the 2 kB of LIGHTER.
 */
const MARGIN = 5;

/**
 * The size of each main page in kB, gzipped. To accept a heavier page, or after making one lighter,
 * write here the size that the check prints, rounded up. Not listed: the administration, which is
 * seldom opened and loads nothing on demand, and /, which only leads to /wines.
 */
const PAGE_SIZES = {
    '/wines': 245,
    '/wines/[id]': 194,
    '/producers': 166,
    '/producers/[id]': 142,
    '/storage': 254,
    '/to-drink': 210,
    '/out-of-cellar': 181,
    '/cellar-history': 166,
    '/purchases/wishlist': 155,
    '/purchases/shortage': 143,
    '/statistics': 132,
    '/barcode': 203,
    '/preferences': 131
};

/** A page this much lighter than its size, in kB, gets a reminder to lower it. */
const LIGHTER = 2;

/** How many files to name for a page over its limit. */
const LARGEST = 5;

/** @typedef {{ file: string, name?: string, imports?: string[], css?: string[] }} Chunk */
/** @typedef {{ layouts: (number | undefined)[], leaf: number }} PageNodes */

/**
 * The files that a page loads at first view, each with the name that Vite gave its chunk.
 * @param {Record<string, Chunk>} chunks Vite's manifest of the client build
 * @param {string[]} entry The files that SvelteKit loads on every page, before the nodes of the page
 * @param {PageNodes} page
 */
function pageFiles(chunks, entry, page) {
    // SvelteKit loads the root layout (0) and the root error page (1) on every page.
    const nodes = new Set([0, 1, ...page.layouts.filter((node) => node !== undefined), page.leaf]);
    const roots = Object.keys(chunks).filter(
        (key) =>
            entry.includes(chunks[key].file) ||
            nodes.has(Number(key.match(/\/client-optimized\/nodes\/(\d+)\.js$/)?.[1]))
    );
    // A new version of SvelteKit could name them otherwise, and the sizes would silently drop.
    if (roots.length !== nodes.size + entry.length) {
        throw new Error(`Cannot find the entry and nodes ${[...nodes]} in Vite's manifest`);
    }

    /** @type {Map<string, string>} */
    const files = new Map();
    const seen = new Set(roots);
    // A Set also iterates over what is added on the way.
    for (const key of seen) {
        const { file, name = file, imports = [], css = [] } = chunks[key];
        for (const each of [file, ...css]) files.set(each, name);
        for (const each of imports) seen.add(each);
    }
    return files;
}

/** @param {number} bytes */
const kB = (bytes) => `${(bytes / 1000).toFixed(1)} kB`;

/**
 * @param {string} root The folder of the project, built
 * @param {Record<string, number>} pageSizes
 * @returns {Promise<{ page: string, ok: boolean, text: string }[]>}
 */
export async function checkPages(root, pageSizes) {
    const output = path.join(root, '.svelte-kit', 'output');
    const chunks = JSON.parse(
        readFileSync(path.join(output, 'client', '.vite', 'manifest.json'), 'utf8')
    );
    // Only lists the routes: it imports a page's server code, and so the database, on demand.
    const { manifest } = await import(
        pathToFileURL(path.join(output, 'server', 'manifest.js')).href
    );

    return Object.entries(pageSizes).map(([page, size]) => {
        /** @type {{ page?: PageNodes } | undefined} */
        const route = manifest.routes.find((/** @type {{ id: string }} */ { id }) => id === page);
        if (!route?.page) throw new Error(`No page ${page} in the build: update PAGE_SIZES`);

        const files = [...pageFiles(chunks, manifest.client.imports, route.page)].map(
            ([file, name]) => ({
                file,
                name,
                bytes: statSync(path.join(root, 'build', 'client', `${file}.gz`)).size
            })
        );
        /** @param {typeof files} some */
        const weigh = (some) => some.reduce((sum, { bytes }) => sum + bytes, 0);
        const total = weigh(files);
        const css = weigh(files.filter(({ file }) => file.endsWith('.css')));
        const ok = total <= (size + MARGIN) * 1000;

        const text =
            `${page}: ${kB(total)} gzipped (limit ${size} + ${MARGIN} kB)` +
            (total < (size - LIGHTER) * 1000
                ? `, lower its size to ${Math.ceil(total / 1000)}`
                : '');
        if (ok) return { page, ok, text };
        const largest = files.sort((a, b) => b.bytes - a.bytes).slice(0, LARGEST);
        return {
            page,
            ok,
            text: [
                text,
                `JavaScript ${kB(total - css)}, CSS ${kB(css)}, in ${files.length} files. The largest:`,
                ...largest.map(({ file, name, bytes }) => `  ${kB(bytes)} ${file} (${name})`)
            ].join('\n     ')
        };
    });
}

if (import.meta.main) {
    const results = await checkPages(path.dirname(import.meta.dirname), PAGE_SIZES);
    for (const { ok, text } of results) console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
    if (results.some(({ ok }) => !ok)) {
        console.error(
            'A page loads more code at first view. Look for an import() that became a static ' +
                'import, or a new dependency. If the weight is worth it, raise the size of the ' +
                'page in scripts/check-page-weight.mjs.'
        );
        process.exitCode = 1;
    }
}
