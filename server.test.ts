import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import http, { type Server } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const largeJsonPayload = JSON.stringify({
    wines: Array.from({ length: 40 }, (_, i) => ({
        id: `wine-${i}`,
        name: `Chateau Example Reserve ${i}`,
        region: 'Bordeaux'
    }))
});
const largeHtmlPayload = `<!doctype html><html><body>${'<p>Cellar wine entry</p>'.repeat(120)}</body></html>`;
const largeSvgPayload = `<svg xmlns="http://www.w3.org/2000/svg">${'<rect width="10" height="10"/>'.repeat(80)}</svg>`;
const smallJsonPayload = JSON.stringify({ ok: true });

// server.js starts build/index.js, which only a build writes. This one stands in for it: it
// answers the way each part of the built app does, without going through hooks.server.ts.
const stubBuild = `
import http from 'node:http';
import zlib from 'node:zlib';
export const seenRequests = [];
export const endCallbacks = [];
export let disconnectBeforeWriteDone = null;
const largeJson = ${JSON.stringify(largeJsonPayload)};
const largeHtml = ${JSON.stringify(largeHtmlPayload)};
const largeSvg = ${JSON.stringify(largeSvgPayload)};
const smallJson = ${JSON.stringify(smallJsonPayload)};
const precompressedJs = zlib.gzipSync(Buffer.from('console.log("cellar");'.repeat(150)));
const fakePdf = Buffer.from('%PDF-1.3\\n' + 'x'.repeat(2048));
const fakeWasm = Buffer.from('\\0asm' + 'y'.repeat(2048));
// Node's default of 5 minutes for a request to arrive, made 1 second, checked every 100 ms.
const options = { requestTimeout: 1000, connectionsCheckingInterval: 100 };
export const server = http.createServer(options, (req, res) => {
    seenRequests.push(\`\${req.method} \${req.url}\`);
    if (req.url === '/api/admin/restore') {
        // A route that reads the whole body before it answers.
        req.resume();
        req.on('end', () => res.writeHead(200).end());
    } else if (req.url === '/robots.txt') {
        // A static file: adapter-node's static handler passes its headers to writeHead.
        res.writeHead(200, { 'Content-Type': 'text/plain' }).end('User-agent: *');
    } else if (req.url === '/api/bottles') {
        // SvelteKit's own CSRF answer, written by setResponse: setHeader, then writeHead.
        res.setHeader('content-type', 'text/plain');
        res.writeHead(403).end('Cross-site POST form submissions are forbidden');
    } else if (req.url === '/broken') {
        // SvelteKit's answer when handle throws.
        res.setHeader('content-type', 'text/html');
        res.writeHead(500).end('Internal Error');
    } else if (req.url === '/api/large-json') {
        // Mimics SvelteKit setResponse: setHeader + writeHead + write + end.
        res.setHeader('content-type', 'application/json');
        res.setHeader('content-length', String(Buffer.byteLength(largeJson)));
        res.setHeader('vary', 'Cookie, Accept-Language');
        res.writeHead(200);
        res.write(largeJson);
        res.end();
    } else if (req.url === '/page-html') {
        res.setHeader('content-type', 'text/html; charset=utf-8');
        res.setHeader('vary', 'Cookie, Accept-Language');
        res.writeHead(200);
        res.end(largeHtml);
    } else if (req.url === '/icon.svg') {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end(largeSvg);
    } else if (req.url === '/api/small-json') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(smallJson);
    } else if (req.url === '/api/small-json-stream') {
        res.setHeader('content-type', 'application/json');
        res.setHeader('content-length', String(Buffer.byteLength(smallJson)));
        res.writeHead(200);
        res.write(smallJson);
        res.end();
    } else if (req.url === '/precompressed.js') {
        res.writeHead(200, {
            'Content-Type': 'application/javascript',
            'Content-Encoding': 'gzip',
            'Content-Length': String(precompressedJs.byteLength),
            Vary: 'Accept-Encoding'
        });
        res.end(precompressedJs);
    } else if (req.url === '/binary.pdf') {
        res.writeHead(200, { 'Content-Type': 'application/pdf' }).end(fakePdf);
    } else if (req.url === '/binary.wasm') {
        res.writeHead(200, { 'Content-Type': 'application/wasm' }).end(fakeWasm);
    } else if (req.url === '/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        res.write('data: ' + 'a'.repeat(1500) + '\\n\\n');
        res.end();
    } else if (req.url === '/mcp') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(largeJson);
    } else if (req.url === '/empty-204') {
        res.writeHead(204, { 'Content-Type': 'application/json' }).end();
    } else if (req.url === '/partial-206') {
        res.writeHead(206, {
            'Content-Type': 'text/plain',
            'Content-Range': 'bytes 0-1535/4096'
        });
        res.end('p'.repeat(1536));
    } else if (req.url === '/array-headers') {
        res.writeHead(200, [
            'Content-Type',
            'application/json',
            'Set-Cookie',
            'a=1',
            'set-cookie',
            'b=2'
        ]);
        res.end(largeJson);
    } else if (req.url === '/events-delayed') {
        // Non-compressible writeHead must forward to Node right away (headersSent === true).
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        if (!res.headersSent) throw new Error('Expected SSE headers to be sent immediately');
        res.flushHeaders();
        setTimeout(() => {
            if (!res.destroyed) res.end('data: delayed\\n\\n');
        }, 500);
    } else if (req.url === '/stream-disconnect') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        let count = 0;
        const timer = setInterval(() => {
            count++;
            res.write('chunk-'.repeat(400) + count + '\\n');
            if (count >= 6) {
                clearInterval(timer);
                res.end();
            }
        }, 15);
    } else if (req.url === '/disconnect-before-write') {
        let resolveDone;
        disconnectBeforeWriteDone = new Promise((resolve) => (resolveDone = resolve));
        res.once('close', () => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            const wrote = res.write(largeJson);
            res.end();
            resolveDone({
                destroyed: res.destroyed,
                wrote,
                headersSent: res.headersSent,
                contentEncoding: res.getHeader('content-encoding')
            });
        });
    } else if (req.url === '/repeated-end') {
        endCallbacks.length = 0;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.write(largeJson);
        res.end(null, () => endCallbacks.push('first'));
        res.end(() => endCallbacks.push('second'));
    } else {
        // adapter-node's answer to a request it cannot read.
        res.statusCode = 400;
        res.end('Invalid request body');
    }
});
server.listen(0, '127.0.0.1');
`;

let folder: string;
let base: string;
let server: Server;
let seenRequests: string[];
let endCallbacks: string[];
let buildModule: {
    server: Server;
    seenRequests: string[];
    endCallbacks: string[];
    disconnectBeforeWriteDone: Promise<{
        destroyed: boolean;
        wrote: boolean;
        headersSent: boolean;
        contentEncoding: string | number | string[] | undefined;
    }> | null;
};

beforeAll(async () => {
    folder = mkdtempSync(path.join(tmpdir(), 'cellar-server-'));
    mkdirSync(path.join(folder, 'build'));
    writeFileSync(path.join(folder, 'build', 'index.js'), stubBuild);
    copyFileSync('server.js', path.join(folder, 'server.js'));
    await import(path.join(folder, 'server.js'));
    buildModule = await import(path.join(folder, 'build', 'index.js'));
    ({ server, seenRequests, endCallbacks } = buildModule);
    if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
    const address = server.address();
    if (typeof address !== 'object' || address === null) throw new Error('Not listening');
    base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(folder, { recursive: true, force: true });
});

describe('server.js', () => {
    it.each([
        ['the root page', 'GET', '/', 200],
        ['a static file', 'GET', '/robots.txt', 200],
        ["SvelteKit's own 403", 'POST', '/api/bottles', 403],
        ['an error of handle', 'GET', '/broken', 500],
        ["adapter-node's 400", 'GET', '/unreadable', 400]
    ])('forbids every other site to frame %s', async (_, method, url, status) => {
        const response = await fetch(`${base}${url}`, { method });

        expect(response.status).toBe(status);
        expect(response.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
        expect(response.headers.get('x-frame-options')).toBe('DENY');
    });

    it('short-circuits GET / and HEAD / without reaching SvelteKit', async () => {
        seenRequests.length = 0;

        const getRes = await fetch(`${base}/`, { redirect: 'manual' });
        const body = await getRes.text();
        expect(getRes.status).toBe(200);
        expect(getRes.headers.get('content-type')).toBe('text/html; charset=utf-8');
        expect(getRes.headers.get('cache-control')).toBe('no-store');
        expect(getRes.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
        expect(getRes.headers.get('x-frame-options')).toBe('DENY');
        expect(body).toContain('<meta http-equiv="refresh" content="0; url=/wines">');
        expect(body).toContain('<a href="/wines">');

        const headRes = await fetch(`${base}/`, { method: 'HEAD', redirect: 'manual' });
        expect(headRes.status).toBe(200);
        expect(headRes.headers.get('content-type')).toBe('text/html; charset=utf-8');
        expect(headRes.headers.get('content-length')).toBe(String(Buffer.byteLength(body)));
        expect(headRes.headers.get('cache-control')).toBe('no-store');
        expect(await headRes.text()).toBe('');

        expect(seenRequests).toEqual([]);

        // Non-GET/HEAD requests still pass through to SvelteKit.
        const postRes = await fetch(`${base}/`, { method: 'POST' });
        expect(postRes.status).toBe(400);
        expect(seenRequests).toEqual(['POST /']);
    });

    it("gives an upload longer than Node's default to arrive", async () => {
        const { port } = new URL(base);
        const body = 'slow!';
        // Sends one byte every 500 ms: the body takes 2.5 s, past the stub's 1 s.
        const statusLine = await new Promise<string>((resolve, reject) => {
            const socket = connect(Number(port), '127.0.0.1');
            let sent = 0;
            const timer = setInterval(() => {
                socket.write(body[sent++]);
                if (sent === body.length) clearInterval(timer);
            }, 500);
            let answer = '';
            socket.on('data', (chunk) => (answer += chunk));
            socket.on('close', () => {
                clearInterval(timer);
                resolve(answer.split('\r\n')[0]);
            });
            socket.on('error', reject);
            socket.write(
                `POST /api/admin/restore HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n`
            );
        });

        expect(statusLine).toBe('HTTP/1.1 200 OK');
        // 0 would turn the limit off: a client could hold a connection forever.
        expect(server.requestTimeout).toBeGreaterThan(0);
    });

    describe('direct /uploads/wines/* streaming and caching', () => {
        let uploadsDir: string;
        let winesDir: string;
        let previousUploadsDir: string | undefined;

        beforeAll(() => {
            previousUploadsDir = process.env.UPLOADS_DIR;
            uploadsDir = path.join(folder, 'uploads');
            winesDir = path.join(uploadsDir, 'wines');
            mkdirSync(path.join(winesDir, 'sub'), { recursive: true });
            writeFileSync(path.join(uploadsDir, 'secret.txt'), 'secret');
            writeFileSync(path.join(winesDir, 'label.jpg'), Buffer.from('jpeg-payload-bytes'));
            writeFileSync(path.join(winesDir, 'Château #1?.PNG'), Buffer.from('png-bytes'));
            writeFileSync(path.join(winesDir, 'old.bmp'), Buffer.from('BM'));
            writeFileSync(path.join(winesDir, '.hidden.jpg'), Buffer.from('hidden'));
            writeFileSync(path.join(winesDir, 'sub', 'nested.jpg'), Buffer.from('nested'));
            symlinkSync(path.join(uploadsDir, 'secret.txt'), path.join(winesDir, 'link.jpg'));
            process.env.UPLOADS_DIR = uploadsDir;
        });

        afterAll(() => {
            if (previousUploadsDir === undefined) delete process.env.UPLOADS_DIR;
            else process.env.UPLOADS_DIR = previousUploadsDir;
        });

        /** Sends a raw HTTP request without URL path normalization (so `..` reaches server.js). */
        function rawGet(rawPath: string, method = 'GET') {
            const { port } = new URL(base);
            return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>(
                (resolve, reject) => {
                    const req = http.request(
                        { host: '127.0.0.1', port: Number(port), method, path: rawPath },
                        (res) => {
                            const chunks: Buffer[] = [];
                            res.on('data', (chunk: Buffer) => chunks.push(chunk));
                            res.on('end', () =>
                                resolve({
                                    status: res.statusCode ?? 0,
                                    headers: res.headers,
                                    body: Buffer.concat(chunks)
                                })
                            );
                        }
                    );
                    req.on('error', reject);
                    req.end();
                }
            );
        }

        it('streams GET and serves HEAD with headers, caching, and framing protection', async () => {
            seenRequests.length = 0;

            const response = await fetch(`${base}/uploads/wines/label.jpg`);
            expect(response.status).toBe(200);
            expect(response.headers.get('content-type')).toBe('image/jpeg');
            expect(response.headers.get('content-length')).toBe(
                String(Buffer.byteLength('jpeg-payload-bytes'))
            );
            expect(response.headers.get('cache-control')).toBe('public, max-age=31536000');
            expect(response.headers.get('x-content-type-options')).toBe('nosniff');
            expect(response.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
            expect(response.headers.get('x-frame-options')).toBe('DENY');
            expect(response.headers.get('last-modified')).toBeTruthy();
            const etag = response.headers.get('etag');
            expect(etag).toMatch(/^W\/"[0-9a-f]+-[0-9a-f]+"$/);
            expect(await response.text()).toBe('jpeg-payload-bytes');

            const headRes = await fetch(`${base}/uploads/wines/label.jpg`, { method: 'HEAD' });
            expect(headRes.status).toBe(200);
            expect(headRes.headers.get('content-type')).toBe('image/jpeg');
            expect(headRes.headers.get('content-length')).toBe(
                String(Buffer.byteLength('jpeg-payload-bytes'))
            );
            expect(headRes.headers.get('etag')).toBe(etag);
            expect(await headRes.text()).toBe('');

            const encoded = await fetch(
                `${base}/uploads/wines/${encodeURIComponent('Château #1?.PNG')}`
            );
            expect(encoded.status).toBe(200);
            expect(encoded.headers.get('content-type')).toBe('image/png');
            expect(await encoded.text()).toBe('png-bytes');

            const fallback = await fetch(`${base}/uploads/wines/old.bmp`);
            expect(fallback.status).toBe(200);
            expect(fallback.headers.get('content-type')).toBe('application/octet-stream');

            // Never invoked SvelteKit.
            expect(seenRequests).toEqual([]);
        });

        it('returns 304 on matching If-None-Match or If-Modified-Since', async () => {
            const initial = await fetch(`${base}/uploads/wines/label.jpg`);
            const etag = initial.headers.get('etag')!;
            const lastModified = initial.headers.get('last-modified')!;

            const byEtag = await fetch(`${base}/uploads/wines/label.jpg`, {
                headers: { 'If-None-Match': etag }
            });
            expect(byEtag.status).toBe(304);
            expect(byEtag.headers.get('etag')).toBe(etag);
            expect(await byEtag.text()).toBe('');

            const byModifiedSince = await fetch(`${base}/uploads/wines/label.jpg`, {
                headers: { 'If-Modified-Since': lastModified }
            });
            expect(byModifiedSince.status).toBe(304);
            expect(await byModifiedSince.text()).toBe('');

            // Stale If-None-Match overrides fresh If-Modified-Since.
            const mismatch = await fetch(`${base}/uploads/wines/label.jpg`, {
                headers: {
                    'If-None-Match': '"stale"',
                    'If-Modified-Since': lastModified
                }
            });
            expect(mismatch.status).toBe(200);
        });

        it.each([
            ['missing file', '/uploads/wines/missing.jpg'],
            ['dot-dot', '/uploads/wines/..'],
            ['parent traversal', '/uploads/wines/../secret.txt'],
            ['encoded slash traversal', '/uploads/wines/..%2Fsecret.txt'],
            ['encoded backslash', '/uploads/wines/..%5Csecret.txt'],
            ['nested subdir', '/uploads/wines/sub/nested.jpg'],
            ['hidden dotfile', '/uploads/wines/.hidden.jpg'],
            ['symlink', '/uploads/wines/link.jpg'],
            ['malformed percent encoding', '/uploads/wines/%E0%A4%A.jpg']
        ])('returns 404 for %s without reaching SvelteKit', async (_label, rawPath) => {
            seenRequests.length = 0;

            const response = await rawGet(rawPath);
            expect(response.status).toBe(404);
            expect(response.headers['x-content-type-options']).toBe('nosniff');
            expect(response.headers['content-security-policy']).toBe("frame-ancestors 'none'");
            expect(seenRequests).toEqual([]);
        });

        it('honours UPLOADS_DIR overrides dynamically', async () => {
            const altUploads = path.join(folder, 'alt-uploads');
            mkdirSync(path.join(altUploads, 'wines'), { recursive: true });
            writeFileSync(path.join(altUploads, 'wines', 'alt.webp'), Buffer.from('webp-bytes'));
            process.env.UPLOADS_DIR = altUploads;
            try {
                const response = await fetch(`${base}/uploads/wines/alt.webp`);
                expect(response.status).toBe(200);
                expect(response.headers.get('content-type')).toBe('image/webp');
                expect(await response.text()).toBe('webp-bytes');
                expect((await fetch(`${base}/uploads/wines/label.jpg`)).status).toBe(404);
            } finally {
                process.env.UPLOADS_DIR = uploadsDir;
            }
        });
    });

    describe('dynamic HTTP compression', () => {
        function requestRaw(
            rawPath: string,
            {
                method = 'GET',
                headers = {}
            }: { method?: string; headers?: Record<string, string> } = {}
        ) {
            const { port } = new URL(base);
            return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>(
                (resolve, reject) => {
                    const req = http.request(
                        { host: '127.0.0.1', port: Number(port), method, path: rawPath, headers },
                        (res) => {
                            const chunks: Buffer[] = [];
                            res.on('data', (chunk: Buffer) => chunks.push(chunk));
                            res.on('end', () =>
                                resolve({
                                    status: res.statusCode ?? 0,
                                    headers: res.headers,
                                    body: Buffer.concat(chunks)
                                })
                            );
                        }
                    );
                    req.on('error', reject);
                    req.end();
                }
            );
        }

        it('compresses JSON, HTML and SVG with brotli or gzip and preserves Vary', async () => {
            const brJson = await requestRaw('/api/large-json', {
                headers: { 'Accept-Encoding': 'gzip, deflate, br' }
            });
            expect(brJson.status).toBe(200);
            expect(brJson.headers['content-encoding']).toBe('br');
            expect(brJson.headers['content-length']).toBeUndefined();
            expect(brJson.headers.vary).toBe('Cookie, Accept-Language, Accept-Encoding');
            expect(brJson.body.byteLength).toBeLessThan(Buffer.byteLength(largeJsonPayload));
            expect(zlib.brotliDecompressSync(brJson.body).toString('utf8')).toBe(largeJsonPayload);

            const gzHtml = await requestRaw('/page-html', {
                headers: { 'Accept-Encoding': 'gzip' }
            });
            expect(gzHtml.status).toBe(200);
            expect(gzHtml.headers['content-encoding']).toBe('gzip');
            expect(gzHtml.headers.vary).toBe('Cookie, Accept-Language, Accept-Encoding');
            expect(gzHtml.body.byteLength).toBeLessThan(Buffer.byteLength(largeHtmlPayload));
            expect(zlib.gunzipSync(gzHtml.body).toString('utf8')).toBe(largeHtmlPayload);

            const brSvg = await requestRaw('/icon.svg', {
                headers: { 'Accept-Encoding': 'br' }
            });
            expect(brSvg.status).toBe(200);
            expect(brSvg.headers['content-encoding']).toBe('br');
            expect(brSvg.headers.vary).toBe('Accept-Encoding');
            expect(zlib.brotliDecompressSync(brSvg.body).toString('utf8')).toBe(largeSvgPayload);

            // Respects quality weights when gzip is preferred over br.
            const preferredGz = await requestRaw('/api/large-json', {
                headers: { 'Accept-Encoding': 'br;q=0.5, gzip;q=1.0' }
            });
            expect(preferredGz.headers['content-encoding']).toBe('gzip');
            expect(zlib.gunzipSync(preferredGz.body).toString('utf8')).toBe(largeJsonPayload);
        });

        it('skips compression for small payloads, HEAD, 204, or absent Accept-Encoding', async () => {
            for (const route of ['/api/small-json', '/api/small-json-stream']) {
                const res = await requestRaw(route, {
                    headers: { 'Accept-Encoding': 'br, gzip' }
                });
                expect(res.status, route).toBe(200);
                expect(res.headers['content-encoding'], route).toBeUndefined();
                expect(res.body.toString('utf8'), route).toBe(smallJsonPayload);
            }

            const noAccept = await requestRaw('/api/large-json');
            expect(noAccept.headers['content-encoding']).toBeUndefined();
            expect(noAccept.body.toString('utf8')).toBe(largeJsonPayload);

            const head = await requestRaw('/api/large-json', {
                method: 'HEAD',
                headers: { 'Accept-Encoding': 'br, gzip' }
            });
            expect(head.headers['content-encoding']).toBeUndefined();

            const empty = await requestRaw('/empty-204', {
                headers: { 'Accept-Encoding': 'br, gzip' }
            });
            expect(empty.status).toBe(204);
            expect(empty.headers['content-encoding']).toBeUndefined();
        });

        it('never double-compresses or compresses binary, SSE, or /mcp responses', async () => {
            const precompressed = await requestRaw('/precompressed.js', {
                headers: { 'Accept-Encoding': 'br, gzip' }
            });
            expect(precompressed.headers['content-encoding']).toBe('gzip');
            expect(precompressed.headers.vary).toBe('Accept-Encoding');
            expect(zlib.gunzipSync(precompressed.body).toString('utf8')).toBe(
                'console.log("cellar");'.repeat(150)
            );

            for (const route of ['/binary.pdf', '/binary.wasm', '/events', '/mcp']) {
                const res = await requestRaw(route, {
                    headers: { 'Accept-Encoding': 'br, gzip' }
                });
                expect(res.status, route).toBe(200);
                expect(res.headers['content-encoding'], route).toBeUndefined();
            }

            const partial = await requestRaw('/partial-206', {
                headers: { 'Accept-Encoding': 'br, gzip' }
            });
            expect(partial.status).toBe(206);
            expect(partial.headers['content-encoding']).toBeUndefined();
            expect(partial.body.byteLength).toBe(1536);
        });

        it('preserves duplicate array-form writeHead headers and flushes SSE headers immediately', async () => {
            const arrayRes = await requestRaw('/array-headers', {
                headers: { 'Accept-Encoding': 'gzip' }
            });
            expect(arrayRes.status).toBe(200);
            expect(arrayRes.headers['content-encoding']).toBe('gzip');
            expect(arrayRes.headers['set-cookie']).toEqual(['a=1', 'b=2']);
            expect(zlib.gunzipSync(arrayRes.body).toString('utf8')).toBe(largeJsonPayload);

            // SSE headers must arrive right away without waiting for the 500 ms body chunk.
            const { port } = new URL(base);
            const headersElapsedMs = await new Promise<number>((resolve, reject) => {
                const started = Date.now();
                const req = http.request(
                    {
                        host: '127.0.0.1',
                        port: Number(port),
                        path: '/events-delayed',
                        headers: { 'Accept-Encoding': 'br, gzip' }
                    },
                    (res) => {
                        const elapsed = Date.now() - started;
                        expect(res.statusCode).toBe(200);
                        expect(res.headers['content-encoding']).toBeUndefined();
                        res.destroy();
                        resolve(elapsed);
                    }
                );
                req.on('error', reject);
                req.end();
            });
            expect(headersElapsedMs).toBeLessThan(300);
        });

        it('handles abrupt client disconnects mid-stream and repeated res.end() calls safely', async () => {
            const { port } = new URL(base);
            await new Promise<void>((resolve, reject) => {
                const req = http.request(
                    {
                        host: '127.0.0.1',
                        port: Number(port),
                        path: '/stream-disconnect',
                        headers: { 'Accept-Encoding': 'gzip' }
                    },
                    (res) => {
                        res.once('data', () => {
                            req.destroy();
                            resolve();
                        });
                    }
                );
                req.on('error', (err: NodeJS.ErrnoException) => {
                    if (err.code === 'ECONNRESET') resolve();
                    else reject(err);
                });
                req.end();
            });

            // Give the stub interval time to finish writing after the client disconnected.
            await new Promise((resolve) => setTimeout(resolve, 150));

            // Server stays alive and serves subsequent compressed requests cleanly.
            const repeated = await requestRaw('/repeated-end', {
                headers: { 'Accept-Encoding': 'gzip' }
            });
            expect(repeated.status).toBe(200);
            expect(repeated.headers['content-encoding']).toBe('gzip');
            expect(zlib.gunzipSync(repeated.body).toString('utf8')).toBe(largeJsonPayload);
            expect(endCallbacks).toEqual(['first', 'second']);
        });

        it('does not allocate a compressor when a client disconnects before the first write', async () => {
            const brotliSpy = vi.spyOn(zlib, 'createBrotliCompress');
            try {
                const { port } = new URL(base);
                await new Promise<void>((resolve) => {
                    const socket = connect(Number(port), '127.0.0.1', () => {
                        socket.write(
                            'GET /disconnect-before-write HTTP/1.1\r\nHost: 127.0.0.1\r\nAccept-Encoding: br\r\n\r\n'
                        );
                        setTimeout(() => {
                            socket.destroy();
                            resolve();
                        }, 30);
                    });
                });

                const result = await buildModule.disconnectBeforeWriteDone;
                expect(result).toEqual({
                    destroyed: true,
                    wrote: false,
                    headersSent: false,
                    contentEncoding: undefined
                });
                expect(brotliSpy).not.toHaveBeenCalled();

                // Server stays healthy and allocates a compressor on a subsequent live request.
                const ok = await requestRaw('/api/large-json', {
                    headers: { 'Accept-Encoding': 'br' }
                });
                expect(ok.status).toBe(200);
                expect(ok.headers['content-encoding']).toBe('br');
                expect(zlib.brotliDecompressSync(ok.body).toString('utf8')).toBe(largeJsonPayload);
                expect(brotliSpy).toHaveBeenCalledTimes(1);
            } finally {
                brotliSpy.mockRestore();
            }
        });
    });
});
