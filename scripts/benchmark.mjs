// Run with benchmark.sh. Keep the HTTP client out of the server's CPU and memory measurements.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createWriteStream, mkdtempSync, openAsBlob, readFileSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { gzipSync } from 'node:zlib';

const origin = 'http://localhost:3000';
const MiB = 1024 ** 2;
/** The session cookie of the benchmark, once logged in. */
let cookie = '';

assert.ok(process.env.CELLAR_BENCHMARK_IMAGE, 'Use scripts/benchmark.sh');
if (process.send) {
    process.on('message', () => {
        const { user, system } = process.cpuUsage();
        process.send?.({ cpu: user + system, peak: process.resourceUsage().maxRSS });
    });
    // The launcher runs from the image's application directory, with this script in /tmp.
    await import(`${process.cwd()}/server.js`);
} else {
    const root = mkdtempSync('/tmp/cellar-');
    const server = fork(import.meta.filename, [], {
        stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
        env: {
            ...process.env,
            HOST: '127.0.0.1',
            PORT: '3000',
            ORIGIN: origin,
            // Keep these four paths in sync with throwaway-data.mjs, absent from the image.
            DATA_DIR: root,
            DATABASE_PATH: root + '/cellar.db',
            UPLOADS_DIR: root + '/uploads',
            CSV_IMPORTS_DIR: root + '/csv-imports'
        }
    });
    /** @param {number | null} code @param {NodeJS.Signals | null} signal */
    function unexpectedExit(code, signal) {
        console.error('Cellar exited during the benchmark', signal ?? code);
        process.exitCode = 1;
    }
    server.once('exit', unexpectedExit);
    try {
        await benchmark(server, root);
    } finally {
        server.off('exit', unexpectedExit);
        if (server.exitCode === null && server.signalCode === null) {
            server.kill('SIGKILL');
            await once(server, 'exit');
        }
    }
}

/** @typedef {Record<string, unknown> | FormData | Blob} Payload */

/** @param {string} path @param {Payload} [data] */
async function request(path, data) {
    const headers = new Headers({
        origin,
        cookie,
        'accept-encoding': 'identity',
        'accept-language': 'fr'
    });
    let body;
    if (data instanceof FormData || data instanceof Blob) {
        body = data;
    } else if (data) {
        headers.set('content-type', 'application/json');
        body = JSON.stringify(data);
    }
    const res = await fetch(origin + path, {
        method: data ? 'POST' : 'GET',
        headers,
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(120000)
    });
    if (!res.ok) throw new Error(`${path} returned ${res.status}`);
    return res;
}

/** @param {string} path @param {Payload} [data] */
async function api(path, data) {
    return (await request('/api/' + path, data)).json();
}

/**
 * Waits for Cellar to start on its empty database, then logs in with a new access code.
 *
 * @param {import('node:child_process').ChildProcess} server
 */
async function logIn(server) {
    assert.ok(server.stdout);
    let output = '';
    /** @type {string | undefined} */
    let setupToken;
    server.stdout.setEncoding('utf8').on('data', (text) => {
        if (setupToken) return;
        output += text;
        setupToken = output.match(
            /Setup token to choose the first access code: ([A-Z0-9-]+) /
        )?.[1];
    });

    const deadline = Date.now() + 120000;
    for (;;) {
        if (Date.now() > deadline) throw new Error('Timed out waiting for a fresh Cellar database');
        if (!server.connected) throw new Error('Cellar stopped during startup');
        const ready = await fetch(origin + '/api/access-code', {
            signal: AbortSignal.timeout(2000)
        }).then(
            (response) => response.ok,
            () => false
        );
        if (ready && setupToken) break;
        await delay(200);
    }
    const login = await request('/api/access-code', { newCode: randomUUID(), setupToken });
    assert.ok((await login.json()).valid);
    const session = login.headers.get('set-cookie');
    assert.ok(session);
    cookie = session.split(';')[0];
}

/**
 * Adds `count` wines, each with 5 bottles.
 *
 * @param {number} count
 */
async function addWines(count) {
    const [appellationId, typeId, colorId, formatId] = await Promise.all(
        ['appellations', 'wine-types', 'wine-colors', 'wine-formats'].map(
            async (name) => (await api(name))[0].id
        )
    );
    for (let i = 1; i <= count; i++) {
        const wine = await api('definitions', {
            name: 'Wine ' + i,
            appellationId,
            typeId,
            colorId
        });
        const batch = await api('bottles', {
            definitionId: wine.id,
            formatId,
            quantity: 5,
            vintage: 2019,
            drinkBefore: '2025',
            purchasePrice: 12,
            notes: 'Synthetic tasting notes'
        });
        assert.equal(batch.count, 5);
    }
}

/**
 * Uploads 10 images of 5 MiB and downloads them, for a zip with Cellar's own format and names.
 *
 * @param {string} root
 */
async function zipOfImages(root) {
    const imageIds = [];
    for (let i = 0; i < 10; i++) {
        // The image route checks the signature only.
        const bytes = randomBytes(5 * MiB);
        bytes.set([0xff, 0xd8, 0xff]);
        const data = new FormData();
        data.append('image', new Blob([bytes], { type: 'image/jpeg' }), `${i}.jpg`);
        const upload = await api('admin/upload-image', data);
        imageIds.push(upload.successful[0].imageId);
    }
    const zip = root + '/test.zip';
    const download = await request('/api/admin/download-images', { imageIds });
    assert.ok(download.body);
    await pipeline(download.body, createWriteStream(zip));
    return { blob: await openAsBlob(zip, { type: 'application/zip' }), count: imageIds.length };
}

/** @param {import('node:child_process').ChildProcess} server */
async function stats(server) {
    server.send('stats');
    const [result] = await once(server, 'message', { signal: AbortSignal.timeout(15000) });
    return result;
}

/**
 * Runs `run` `count` times: its last result, and the median of its time and of the server's CPU.
 *
 * @template T
 * @param {import('node:child_process').ChildProcess} server
 * @param {() => Promise<T>} run
 * @param {number} count
 */
async function measure(server, run, count) {
    const times = [],
        cpu = [];
    let result, after;
    for (let i = 0; i < count; i++) {
        const before = await stats(server);
        const start = performance.now();
        result = await run();
        times.push(performance.now() - start);
        after = await stats(server);
        cpu.push((after.cpu - before.cpu) / 1000);
    }
    /** @param {number[]} values */
    const median = (values) =>
        Number(values.sort((a, b) => a - b)[Math.floor(count / 2)].toFixed(1));
    return {
        result,
        ms: median(times),
        cpuMs: median(cpu),
        peakMiB: Math.round(after.peak / 1024)
    };
}

/**
 * @param {import('node:child_process').ChildProcess} server
 * @param {string} root
 */
async function benchmark(server, root) {
    await logIn(server);
    const wines = 1000;
    await addWines(wines);

    const page = async () => (await request('/wines')).bytes();
    await page();
    await page();
    const { result: html, ...list } = await measure(server, page, 7);
    assert.ok(html);
    assert.ok(Buffer.from(html).includes('Wine 1000'));

    const { blob, count } = await zipOfImages(root);
    const importImages = async () => {
        const report = await api('admin/import-images-zip', blob);
        assert.equal(report.successful, count);
        assert.equal(report.errors, 0);
    };
    await importImages();
    const images = await measure(server, importImages, 3);

    const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
    console.log(
        JSON.stringify({
            image: process.env.CELLAR_BENCHMARK_IMAGE,
            version,
            arch: process.arch,
            node: process.version,
            wines,
            bottles: wines * 5,
            list: { ...list, bytes: html.length, gzipBytes: gzipSync(html).length },
            images: { ...images, zipBytes: blob.size }
        })
    );
}
