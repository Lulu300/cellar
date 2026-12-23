// `pnpm coverage`: which lines of the Svelte components the tests run, all together: those of
// `pnpm test`, of `pnpm test:components` and the journeys, per area and per component.
//
//   pnpm coverage                      everything; the journeys build the app first
//   pnpm coverage --no-journeys        without the build and the journeys
//   pnpm coverage producers ZipImport  also the lines that nothing runs in these components
//
// The lines are those of a component compiled for the browser, whichever tests run them. `pnpm test`
// renders the components for the server, where Svelte leaves out their event handlers: its own
// percentage is that of fewer lines. The shadcn primitives (ui/) are left out.
//
// The component tests also check the minimum of the interface (coverage.config.ts): under it, the
// report still comes, and the command fails.
import { spawnSync } from 'node:child_process';
import {
    existsSync,
    globSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { createBuilder, parseAstAsync } from 'vite';

// The converter and the merge that Vitest itself uses, from its own copies
const vitestCoverage = createRequire(createRequire(import.meta.url).resolve('@vitest/coverage-v8'));
const { mergeScriptCovs } = vitestCoverage('@bcoe/v8-coverage');
const { createCoverageMap } = vitestCoverage('@vitest/istanbul-lib-coverage');

const root = process.cwd();
const client = path.join(root, 'build/client');

/** @typedef {Record<string, number>} Lines how often each line ran */
/** @typedef {Map<string, Lines>} Coverage by component, from src/ */
/**
 * What this script uses of Istanbul's map.
 * @typedef {{ files(): string[], fileCoverageFor(file: string): { getLineCoverage(): Lines } }} CoverageMap
 */

/** @param {string} name */
const isCounted = (name) =>
    name.startsWith('src/') &&
    name.endsWith('.svelte') &&
    !name.startsWith('src/lib/components/ui/');

/**
 * @param {CoverageMap} map
 * @returns {Coverage}
 */
function linesOf(map) {
    return new Map(
        map
            .files()
            .map((file) => /** @type {const} */ ([path.relative(root, file), file]))
            .filter(([name]) => isCounted(name))
            .map(([name, file]) => [name, map.fileCoverageFor(file).getLineCoverage()])
    );
}

/**
 * Runs a tool of node_modules/.bin, which pnpm puts in the path of the scripts.
 * @param {string} tool
 * @param {string[]} args
 * @param {NodeJS.ProcessEnv} [env]
 * @returns whether it passed
 */
function run(tool, args, env) {
    const { status, error } = spawnSync(tool, args, {
        stdio: ['ignore', 'inherit', 'inherit'],
        env: { ...process.env, ...env }
    });
    if (error) throw error;
    return status === 0;
}

/**
 * @param {string} directory
 * @param {string[]} args
 */
function vitestLines(directory, ...args) {
    const passed = run('vitest', [
        'run',
        '--coverage',
        '--coverage.reporter=json',
        `--coverage.reportsDirectory=${directory}`,
        ...args
    ]);
    const report = path.join(directory, 'coverage-final.json');
    // Vitest writes no report when a test fails, but does under a minimum, or after an error outside
    // the tests. The command then fails once it has printed its report.
    if (!existsSync(report)) throw new Error('The tests failed: no coverage without them');
    if (!passed) process.exitCode = 1;
    return linesOf(createCoverageMap(JSON.parse(readFileSync(report, 'utf8'))));
}

/**
 * Builds the app with source maps, runs the journeys on it, and brings what the browser ran back to
 * the components.
 * @param {string} directory
 */
async function journeyLines(directory) {
    mkdirSync(directory);
    // Nobody must serve this build, whose maps hold the sources. Also after a Ctrl+C.
    process.on('exit', () => {
        for (const output of ['build', '.svelte-kit/output']) {
            rmSync(path.join(root, output), { recursive: true, force: true });
        }
    });
    const builder = await createBuilder({
        logLevel: 'warn',
        build: { sourcemap: true, minify: false }
    });
    await builder.buildApp();
    if (!run('playwright', ['test'], { JOURNEY_COVERAGE: directory })) {
        throw new Error('The journeys failed: no coverage without them');
    }
    const lines = linesOf(await convertChunks(readScripts(directory)));
    if (lines.size === 0) throw new Error('No component in the source maps of the build');
    return lines;
}

/**
 * What the pages of the journeys ran, by chunk of the build.
 * @param {string} directory
 */
function readScripts(directory) {
    const scripts = readdirSync(directory).flatMap((file) =>
        JSON.parse(readFileSync(path.join(directory, file), 'utf8'))
    );
    if (scripts.length === 0) throw new Error('The journeys recorded nothing (e2e/test.ts)');
    return Map.groupBy(scripts, ({ url }) => new URL(url).pathname.slice(1));
}

/**
 * @param {Map<string, { functions: unknown[] }[]>} scripts
 */
async function convertChunks(scripts) {
    const { default: convert } = await import(
        pathToFileURL(vitestCoverage.resolve('ast-v8-to-istanbul')).href
    );
    const map = createCoverageMap({});
    // A chunk without a map holds no source of the app.
    for (const sourceMapFile of globSync('_app/**/*.js.map', { cwd: client })) {
        const chunk = sourceMapFile.slice(0, -'.map'.length);
        const file = path.join(client, chunk);
        const code = readFileSync(file, 'utf8');
        const sourceMap = JSON.parse(readFileSync(`${file}.map`, 'utf8'));
        if (!sourceMap.sources.some((/** @type {string} */ name) => name.endsWith('.svelte'))) {
            continue;
        }
        const ran = scripts.get(chunk);
        const url = pathToFileURL(file).href;
        map.merge(
            await convert({
                code,
                sourceMap,
                ast: await parseAstAsync(code),
                // A chunk that no page loaded still tells the lines to count.
                coverage: { url, functions: ran ? mergeScriptCovs(ran).functions : [] }
            })
        );
    }
    return map;
}

/** @param {string} name */
function areaOf(name) {
    const [, , folder, area] = name.split('/');
    return name.startsWith('src/routes/') ? 'pages' : folder === 'components' ? area : folder;
}

/** @param {number[]} lines sorted */
function ranges(lines) {
    /** @type {number[][]} */
    const found = [];
    for (const line of lines) {
        const last = found.at(-1);
        if (last && line === last[1] + 1) last[1] = line;
        else found.push([line, line]);
    }
    return found.map(([from, to]) => (from === to ? from : `${from}-${to}`)).join(', ');
}

/**
 * One row per component: its lines, how many of them each suite runs, and those that none does.
 * @param {Coverage} server
 * @param {Coverage[]} browser
 */
function componentRows(server, browser) {
    const names = [...new Set(browser.flatMap((coverage) => [...coverage.keys()]))];
    return names.map((name) => {
        const inBrowser = browser.map((coverage) => coverage.get(name) ?? {});
        const lines = [...new Set(inBrowser.flatMap((ran) => Object.keys(ran)))];
        const suites = [server.get(name) ?? {}, ...inBrowser];
        const missing = lines.filter((line) => !suites.some((ran) => ran[line]));
        return {
            name,
            lines: lines.length,
            covered: suites.map((ran) => lines.filter((line) => ran[line]).length),
            all: lines.length - missing.length,
            missing: missing.map(Number).sort((a, b) => a - b)
        };
    });
}

/** @typedef {ReturnType<typeof componentRows>[number]} Row */

/**
 * @param {string} name
 * @param {Row[]} rows
 */
function printRow(name, rows) {
    /** @param {(row: Row) => number} count */
    const sum = (count) => rows.reduce((total, row) => total + count(row), 0);
    const lines = sum((row) => row.lines);
    const counts = [
        sum((row) => row.all),
        ...rows[0].covered.map((_, i) => sum((row) => row.covered[i]))
    ];
    const percents = counts.map((count) =>
        `${((100 * count) / (lines || 1)).toFixed(1)}`.padStart(11)
    );
    console.log(`${name.padEnd(62)}${String(lines).padStart(6)}${percents.join('')}`);
}

/**
 * @param {Row[]} rows
 * @param {string[]} suites
 * @param {string[]} wanted parts of the names of the components whose missing lines to list
 */
function report(rows, suites, wanted) {
    const heading = ['together', ...suites].map((title) => title.padStart(11)).join('');
    const title = (/** @type {string} */ name) =>
        console.log(`\n${name.padEnd(62)} lines${heading}`);

    title('Component, by lines that nothing runs');
    rows.sort((a, b) => b.missing.length - a.missing.length);
    for (const row of rows) printRow(row.name.replace(/^src\/(lib\/components\/)?/, ''), [row]);

    title('Area, in % of the lines');
    const areas = Object.entries(Object.groupBy(rows, ({ name }) => areaOf(name)));
    for (const [area, ofArea] of areas.sort()) printRow(area, ofArea ?? []);
    printRow('All', rows);

    for (const { name, missing } of rows) {
        if (missing.length > 0 && wanted.some((part) => name.includes(part))) {
            console.log(`\n${name}\n  ${ranges(missing)}`);
        }
    }
}

const args = process.argv.slice(2);
const withJourneys = !args.includes('--no-journeys');
const directory = mkdtempSync(path.join(tmpdir(), 'cellar-coverage-'));
process.on('exit', () => rmSync(directory, { recursive: true, force: true }));
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(1));

// The config of `pnpm test` counts no component: they belong to the component tests.
const server = vitestLines(path.join(directory, 'server'), '--coverage.include=src/**/*.svelte');
const browser = [vitestLines(path.join(directory, 'browser'), '--config=vitest.browser.config.ts')];
if (withJourneys) browser.push(await journeyLines(path.join(directory, 'journeys')));
report(
    componentRows(server, browser),
    ['server', 'components', ...(withJourneys ? ['journeys'] : [])],
    args.filter((arg) => !arg.startsWith('--'))
);
