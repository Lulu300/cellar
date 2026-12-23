import adapter from '@sveltejs/adapter-node';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { configDefaults, defineConfig } from 'vitest/config';
import type { Adapter } from '@sveltejs/kit';
import { createRequire } from 'node:module';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { nodeCoverage } from './coverage.config.js';
import pkg from './package.json' with { type: 'json' };

// The scanner serves zxing-wasm's .wasm itself (src/lib/utils/barcode-scanner.ts). It must be the
// copy that barcode-detector depends on, which only barcode-detector can resolve.
const zxingReaderWasm = createRequire(
    createRequire(import.meta.url).resolve('barcode-detector')
).resolve('zxing-wasm/reader/zxing_reader.wasm');

/**
 * adapter-node without the uploaded images. By default they live in static/uploads, which the
 * build copies into build/ like any static file: a build outside Docker would ship them, and serve
 * those copies, frozen at build time, instead of the uploads route. (.dockerignore keeps them out of
 * the image build.) SvelteKit's own manifest still lists them, which only matters to a server-side
 * fetch of /uploads/ in a load function: there is none.
 * Relies on adapter-node 6 building the table of the static files it serves from the list that
 * builder.writeClient returns, which vite.config.test.ts checks. `out`: for that test.
 */
export function adapterWithoutUploads(out = 'build'): Adapter {
    const nodeAdapter = adapter({ out, precompress: true, envPrefix: '' });
    return {
        ...nodeAdapter,
        async adapt(builder) {
            const writeClient = builder.writeClient.bind(builder);
            builder.writeClient = (dest) => {
                const files = writeClient(dest);
                rmSync(`${dest}/uploads`, { recursive: true, force: true });
                return files.filter((file) => !file.startsWith('uploads/'));
            };
            await nodeAdapter.adapt(builder);
            // Vite emits ?url assets into both client and SSR builds. The server only embeds the
            // URL string and never serves the duplicate zxing_reader.wasm from build/server.
            const serverAssets = path.join(
                out,
                'server',
                builder.getAppPath(),
                'immutable',
                'assets'
            );
            if (existsSync(serverAssets)) {
                for (const file of readdirSync(serverAssets)) {
                    if (/^zxing_reader\..*\.wasm$/.test(file)) {
                        rmSync(path.join(serverAssets, file), { force: true });
                    }
                }
            }
        }
    };
}

const allTests = [
    'src/**/*.test.ts',
    'scripts/**/*.test.ts',
    'vite.config.test.ts',
    'server.test.ts'
];

// Pure, client, and script tests that never touch SQLite or app data paths.
const unitTests = [
    'src/lib/utils/**/*.test.ts',
    'src/lib/shared/**/*.test.ts',
    'src/lib/stores/**/*.test.ts',
    'src/lib/components/**/*.test.ts',
    'src/lib/api/**/*.test.ts',
    'src/lib/i18n/**/*.test.ts',
    'src/readme.test.ts',
    'scripts/**/*.test.ts',
    'vite.config.test.ts',
    'server.test.ts'
];

// The components in a browser, which vitest.browser.config.ts runs.
const browserTests = 'src/**/*.browser.test.ts';

// Pure tests that mutate process.env.TZ, which Node only applies in forked processes.
const forkedUnitTests = ['src/lib/utils/format.test.ts'];

export default defineConfig({
    plugins: [
        // No test imports CSS through Vite; the CSS tests read src/app.css directly.
        ...(process.env.VITEST ? [] : [tailwindcss()]),
        // Writes the runtime into src/lib/paraglide and serves the messages as virtual modules
        // (options in project.inlang/paraglide.config.js)
        paraglideVitePlugin({ project: './project.inlang' }),
        sveltekit({
            preprocess: vitePreprocess(),
            adapter: adapterWithoutUploads()
            // No `paths.origin`: it is fixed at build time, and one Docker image serves every URL.
            // server.js turns the ORIGIN variable into the request origin at startup instead.
            // SvelteKit's CSRF check (always on) compares the browser Origin with that origin for
            // POST, PUT, PATCH and DELETE with a form content type or none; src/lib/server/csrf.ts
            // extends it to every write.
        })
    ],
    // Inlined at build time, so the running app never reads package.json.
    define: {
        __APP_VERSION__: JSON.stringify(pkg.version)
    },
    // node server.js runs without --enable-source-maps, so SSR .js.map files are dead weight in
    // the Docker image; client sourcemaps are already off by default.
    build: {
        sourcemap: false
    },
    resolve: {
        // A pattern, so that the import keeps its ?url suffix
        alias: [{ find: /^zxing-wasm\/reader\/zxing_reader\.wasm/, replacement: zxingReaderWasm }]
    },
    test: {
        allowOnly: false,
        // The server code logs a lot; show it only for the tests that fail.
        silent: 'passed-only',
        coverage: nodeCoverage,
        projects: [
            {
                extends: true,
                test: {
                    name: 'unit',
                    include: unitTests,
                    exclude: [...configDefaults.exclude, browserTests, ...forkedUnitTests],
                    pool: 'threads'
                }
            },
            {
                extends: true,
                test: {
                    name: 'unit-forks',
                    include: forkedUnitTests,
                    pool: 'forks'
                }
            },
            {
                extends: true,
                test: {
                    name: 'server',
                    include: allTests,
                    exclude: [...configDefaults.exclude, browserTests, ...unitTests],
                    globalSetup: ['src/test/global-setup.ts'],
                    setupFiles: ['src/test/setup.ts']
                }
            }
        ]
    }
});
