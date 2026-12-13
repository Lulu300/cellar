// Starts the built app (`node server.js`): adapter-node's build/index.js, plus the ORIGIN variable,
// the headers that forbid framing and a longer time for an upload to arrive.
//
// adapter-node 6 no longer reads ORIGIN. The origin it trusts, `paths.origin`, is fixed when the app
// is built, but one Docker image serves every installation. Without it, adapter-node takes the
// origin from the Host header and assumes https, so on a plain http address every write fails
// SvelteKit's CSRF check (403). ORIGIN therefore goes through adapter-node's PROTOCOL_HEADER and
// HOST_HEADER: this file sets those two headers on every request from ORIGIN, overwriting whatever
// the client sent. As with adapter-node 5, ORIGIN wins over the reverse-proxy variables.
import { constants as fsConstants } from 'node:fs';
import { open as openFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { pipeline } from 'node:stream';
import zlib from 'node:zlib';

const PROTOCOL_HEADER = 'x-cellar-origin-protocol';
const HOST_HEADER = 'x-cellar-origin-host';

/** Same checks and messages as adapter-node 5, which README-Docker.md refers to. */
function parseOrigin(value) {
    let url;
    try {
        url = new URL(value.trim());
    } catch (error) {
        throw new Error(
            `Invalid ORIGIN: '${value}'. ORIGIN must be a valid URL with http:// or https:// protocol. For example: 'http://localhost:3000' or 'https://my.site'`,
            { cause: error }
        );
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error(
            `Invalid ORIGIN: '${value}'. Only http:// and https:// protocols are supported. Received protocol: ${url.protocol}`
        );
    }
    return url;
}

const origin = process.env.ORIGIN === undefined ? null : parseOrigin(process.env.ORIGIN);

if (origin) {
    // adapter-node reads these when build/index.js loads, so they are set before the import. No
    // prefix: vite.config.ts gives adapter-node an empty envPrefix.
    process.env.PROTOCOL_HEADER = PROTOCOL_HEADER;
    process.env.HOST_HEADER = HOST_HEADER;
    delete process.env.PORT_HEADER;
}

const { server } = await import('./build/index.js');

// Node answers 408 to a request that has not fully arrived after 5 minutes: a restore or a ZIP
// import of up to 512 MB over slow Wi-Fi needs longer. 30 minutes let it arrive at 0.3 MB/s. Not 0,
// which would let a client hold a connection forever without finishing its request. Node reads it
// at each of its periodic checks, so it applies although the server already listens. The headers
// keep Node's 60 seconds.
server.requestTimeout = 30 * 60 * 1000;

const ROOT_HTML = Buffer.from(
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
        '<meta http-equiv="refresh" content="0; url=/wines">' +
        '<title>Cellar</title></head>' +
        '<body><p><a href="/wines">Cellar</a></p></body></html>\n'
);

const IMAGES_URL_PATH = '/uploads/wines/';
const OPEN_NO_FOLLOW = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
// Same plain-filename rules as resolveInDir in src/lib/server/paths.ts.
// eslint-disable-next-line no-control-regex -- rejecting control characters is the point
const ALLOWED_IMAGE_NAME = /^[^.\x00-\x1f\x7f/\\][^\x00-\x1f\x7f/\\]*$/;

// Same extension map as imageContentType in src/lib/server/upload.ts.
const IMAGE_CONTENT_TYPES = new Map([
    ['.jpg', 'image/jpeg'],
    ['.jpeg', 'image/jpeg'],
    ['.png', 'image/png'],
    ['.gif', 'image/gif'],
    ['.webp', 'image/webp']
]);

function imageContentType(filePath) {
    return (
        IMAGE_CONTENT_TYPES.get(path.extname(filePath).toLowerCase()) ?? 'application/octet-stream'
    );
}

function fileEtag(size, mtimeMs) {
    return `W/"${size.toString(16)}-${Math.trunc(mtimeMs).toString(16)}"`;
}

function etagMatches(header, etag) {
    const trimmed = header.trim();
    if (trimmed === '*') return true;
    const target = etag.replace(/^W\//, '');
    return trimmed.split(',').some((tag) => tag.trim().replace(/^W\//, '') === target);
}

function isNotModified(req, etag, mtimeMs) {
    const ifNoneMatch = req.headers['if-none-match'];
    if (typeof ifNoneMatch === 'string') return etagMatches(ifNoneMatch, etag);
    const ifModifiedSince = req.headers['if-modified-since'];
    if (typeof ifModifiedSince !== 'string' || !ifModifiedSince) return false;
    const since = Date.parse(ifModifiedSince);
    if (Number.isNaN(since)) return false;
    return Math.floor(mtimeMs / 1000) * 1000 <= since;
}

function resolveUploadedImage(rawName) {
    let name;
    try {
        name = decodeURIComponent(rawName);
    } catch {
        return null;
    }
    if (!ALLOWED_IMAGE_NAME.test(name)) return null;
    const uploadsDir = process.env.UPLOADS_DIR || './static/uploads';
    const imagesDir = path.resolve(uploadsDir, 'wines');
    const resolved = path.resolve(imagesDir, name);
    return path.dirname(resolved) === imagesDir ? resolved : null;
}

function sendUploadNotFound(req, res) {
    if (res.headersSent || res.destroyed || res.writableEnded) return;
    res.writeHead(404, {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff'
    });
    res.end(req.method === 'HEAD' ? undefined : 'File not found');
}

async function serveUploadedImage(req, res, pathname) {
    const filePath = resolveUploadedImage(pathname.slice(IMAGES_URL_PATH.length));
    if (!filePath) {
        sendUploadNotFound(req, res);
        return;
    }

    let handle;
    try {
        handle = await openFile(filePath, OPEN_NO_FOLLOW);
    } catch {
        sendUploadNotFound(req, res);
        return;
    }

    let handedToStream = false;
    try {
        const stats = await handle.stat();
        if (!stats.isFile()) {
            sendUploadNotFound(req, res);
            return;
        }

        const etag = fileEtag(stats.size, stats.mtimeMs);
        const cacheHeaders = {
            'Cache-Control': 'public, max-age=31536000',
            'Last-Modified': stats.mtime.toUTCString(),
            ETag: etag,
            'X-Content-Type-Options': 'nosniff'
        };

        if (res.destroyed || res.writableEnded) return;

        if (isNotModified(req, etag, stats.mtimeMs)) {
            res.writeHead(304, cacheHeaders);
            res.end();
            return;
        }

        const headers = {
            'Content-Type': imageContentType(filePath),
            'Content-Length': String(stats.size),
            ...cacheHeaders
        };

        if (req.method === 'HEAD') {
            res.writeHead(200, headers);
            res.end();
            return;
        }

        // Stream directly to Node's ServerResponse via pipeline so large images are never buffered
        // in RAM and a dropped client connection closes the file cleanly without an uncaught error.
        res.writeHead(200, headers);
        const stream = handle.createReadStream();
        handedToStream = true;
        pipeline(stream, res, () => {});
    } finally {
        if (!handedToStream) {
            await handle.close().catch(() => {});
        }
    }
}

/** Extracts the raw pathname from `req.url`, ignoring any query string. */
function requestPathname(url) {
    if (!url) return '';
    const queryIndex = url.indexOf('?');
    return queryIndex === -1 ? url : url.slice(0, queryIndex);
}

const MIN_COMPRESS_BYTES = 1024;
const COMPRESSIBLE_TYPES = new Set([
    'application/json',
    'application/javascript',
    'application/manifest+json',
    'application/xml',
    'image/svg+xml'
]);

/** Negotiates `br` or `gzip` from `Accept-Encoding`, respecting `q` weights and preferring `br` on ties. */
function negotiateEncoding(header) {
    if (typeof header !== 'string' || !header) return null;
    const weights = new Map();
    for (const part of header.toLowerCase().split(',')) {
        const [rawCoding, ...params] = part.split(';');
        const coding = rawCoding.trim();
        if (!coding) continue;
        let weight = 1;
        for (const param of params) {
            const [name, value] = param.split('=');
            if (name?.trim() === 'q') {
                const parsed = Number.parseFloat(value);
                weight = Number.isNaN(parsed) ? 0 : parsed;
            }
        }
        weights.set(coding, weight);
    }
    const br = weights.get('br') ?? 0;
    const gzip = weights.get('gzip') ?? weights.get('*') ?? 0;
    if (br > 0 && br >= gzip) return 'br';
    if (gzip > 0) return 'gzip';
    return null;
}

function isCompressibleContentType(header) {
    if (header === undefined) return false;
    const raw = Array.isArray(header) ? header[0] : String(header);
    const mime = raw.split(';', 1)[0].trim().toLowerCase();
    if (!mime || mime === 'text/event-stream') return false;
    return mime.startsWith('text/') || COMPRESSIBLE_TYPES.has(mime);
}

function appendVary(res, token) {
    const current = res.getHeader('vary');
    if (current === undefined) {
        res.setHeader('Vary', token);
        return;
    }
    const raw = Array.isArray(current) ? current.join(', ') : String(current);
    const parts = raw
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
    if (parts.some((part) => part === '*' || part.toLowerCase() === token.toLowerCase())) return;
    res.setHeader('Vary', [...parts, token].join(', '));
}

function applyHeaders(res, headers) {
    if (!headers) return;
    if (Array.isArray(headers)) {
        const seen = new Set();
        for (let i = 0; i + 1 < headers.length; i += 2) {
            const name = String(headers[i]);
            const key = name.toLowerCase();
            if (seen.has(key)) {
                res.appendHeader(name, headers[i + 1]);
            } else {
                seen.add(key);
                res.setHeader(name, headers[i + 1]);
            }
        }
        return;
    }
    for (const [key, value] of Object.entries(headers)) {
        if (value !== undefined) res.setHeader(key, value);
    }
}

function parseWriteArgs(chunk, encoding, cb) {
    if (typeof chunk === 'function') return { chunk: undefined, encoding: undefined, cb: chunk };
    if (typeof encoding === 'function') return { chunk, encoding: undefined, cb: encoding };
    return { chunk, encoding, cb };
}

function chunkByteLength(chunk, encoding) {
    if (chunk === undefined || chunk === null) return 0;
    if (typeof chunk === 'string') return Buffer.byteLength(chunk, encoding || 'utf8');
    if (ArrayBuffer.isView(chunk)) return chunk.byteLength;
    return Buffer.byteLength(chunk);
}

function shouldCompressResponse(res, knownLength) {
    const status = res.statusCode;
    if (status < 200 || status === 204 || status === 206 || status === 304) return false;
    if (res.getHeader('content-encoding') || res.getHeader('content-range')) return false;
    const cacheControl = res.getHeader('cache-control');
    if (cacheControl && /(?:^|,)\s*no-transform\b/i.test(String(cacheControl))) return false;
    if (!isCompressibleContentType(res.getHeader('content-type'))) return false;
    if (knownLength !== null) return knownLength >= MIN_COMPRESS_BYTES;
    const contentLengthHeader = res.getHeader('content-length');
    if (contentLengthHeader !== undefined) {
        const parsed = Number(contentLengthHeader);
        if (!Number.isNaN(parsed)) return parsed >= MIN_COMPRESS_BYTES;
    }
    return true;
}

function createCompressor(encoding) {
    if (encoding === 'br') {
        return zlib.createBrotliCompress({
            params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 }
        });
    }
    return zlib.createGzip({ level: 5 });
}

/**
 * Wraps `res` to dynamically compress eligible text/JSON responses without buffering SSE, `/mcp`,
 * binary payloads, precompressed static assets, or small single-chunk answers.
 */
function attachCompression(req, res, pathname) {
    if (req.method === 'HEAD') return;
    if (pathname === '/mcp' || pathname.startsWith('/mcp/')) return;
    const encoding = negotiateEncoding(req.headers['accept-encoding']);
    if (!encoding) return;

    const origWriteHead = res.writeHead.bind(res);
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    const origFlushHeaders = res.flushHeaders.bind(res);

    let writeHeadCalled = false;
    let pendingStatus = 200;
    let pendingMessage;
    let decided = false;
    let ended = false;
    let forwardingDrain = false;
    let compressor = null;

    function flushPendingHead() {
        if (!writeHeadCalled) return;
        writeHeadCalled = false;
        if (pendingMessage !== undefined) origWriteHead(pendingStatus, pendingMessage);
        else origWriteHead(pendingStatus);
    }

    function decide(knownLength) {
        if (decided) return;
        decided = true;

        if (res.destroyed || res.writableEnded) return;

        if (!shouldCompressResponse(res, knownLength)) {
            flushPendingHead();
            return;
        }

        res.setHeader('Content-Encoding', encoding);
        res.removeHeader('Content-Length');
        appendVary(res, 'Accept-Encoding');

        // A strong ETag no longer represents the exact byte sequence once dynamically compressed.
        const etag = res.getHeader('etag');
        if (typeof etag === 'string' && etag.startsWith('"')) {
            res.setHeader('ETag', `W/${etag}`);
        }

        flushPendingHead();

        const stream = createCompressor(encoding);
        compressor = stream;

        stream.on('data', (chunk) => {
            if (res.destroyed) {
                stream.destroy();
                return;
            }
            if (!origWrite(chunk)) stream.pause();
        });
        res.on('drain', () => {
            if (!forwardingDrain && !res.writableNeedDrain) stream.resume();
        });
        stream.on('drain', () => {
            forwardingDrain = true;
            try {
                res.emit('drain');
            } finally {
                forwardingDrain = false;
            }
        });
        stream.on('end', () => {
            if (!res.destroyed && !res.writableEnded) origEnd();
        });
        stream.on('error', () => res.destroy());
        res.once('close', () => {
            if (!res.writableEnded) stream.destroy();
        });
    }

    res.writeHead = function writeHead(statusCode, statusMessage, headers) {
        if (statusCode < 200) {
            return origWriteHead(statusCode, statusMessage, headers);
        }
        if (decided) {
            return origWriteHead(statusCode, statusMessage, headers);
        }
        res.statusCode = statusCode;
        pendingStatus = statusCode;
        if (typeof statusMessage === 'string') {
            pendingMessage = statusMessage;
            applyHeaders(res, headers);
        } else {
            pendingMessage = undefined;
            applyHeaders(res, statusMessage);
        }
        writeHeadCalled = true;
        if (!shouldCompressResponse(res, null)) {
            decide(null);
        }
        return res;
    };

    res.flushHeaders = function flushHeaders() {
        if (!decided) {
            decided = true;
            flushPendingHead();
        }
        origFlushHeaders();
    };

    res.write = function write(rawChunk, rawEncoding, rawCb) {
        if (res.destroyed) return false;
        const { chunk, encoding: chunkEncoding, cb } = parseWriteArgs(rawChunk, rawEncoding, rawCb);
        if (!decided) decide(null);
        if (!compressor) {
            if (res.destroyed) return false;
            if (chunkEncoding !== undefined) return origWrite(chunk, chunkEncoding, cb);
            return origWrite(chunk, cb);
        }
        if (compressor.destroyed || res.destroyed || ended) return false;
        if (chunkEncoding !== undefined) return compressor.write(chunk, chunkEncoding, cb);
        return compressor.write(chunk, cb);
    };

    res.end = function end(rawChunk, rawEncoding, rawCb) {
        if (res.destroyed) return res;
        const { chunk, encoding: chunkEncoding, cb } = parseWriteArgs(rawChunk, rawEncoding, rawCb);
        const hasChunk = chunk !== undefined && chunk !== null;
        if (!decided) {
            decide(hasChunk ? chunkByteLength(chunk, chunkEncoding) : 0);
        }
        if (!compressor) {
            if (res.destroyed) return res;
            if (!hasChunk) return origEnd(cb);
            if (chunkEncoding !== undefined) return origEnd(chunk, chunkEncoding, cb);
            return origEnd(chunk, cb);
        }
        if (compressor.destroyed || res.destroyed) return res;
        if (ended) {
            if (cb) {
                if (res.writableFinished) queueMicrotask(cb);
                else res.once('finish', cb);
            }
            return res;
        }
        ended = true;
        if (cb) res.once('finish', cb);
        if (!hasChunk) compressor.end();
        else if (chunkEncoding !== undefined) compressor.end(chunk, chunkEncoding);
        else compressor.end(chunk);
        return res;
    };
}

const originProtocol = origin ? origin.protocol.slice(0, -1) : null;
const existingListeners = server.listeners('request');
server.removeAllListeners('request');

// Intercept every request before adapter-node runs so we can:
// 1. Set framing headers on every answer (static files, short-circuited routes, SvelteKit and
//    adapter-node errors alike).
// 2. Apply ORIGIN headers before adapter-node reads them.
// 3. Short-circuit lightweight endpoints (GET/HEAD / and GET/HEAD /uploads/wines/*) without
//    invoking SvelteKit SSR or touching SQLite.
// 4. Dynamically compress eligible text/JSON responses for clients advertising Accept-Encoding.
server.on('request', (req, res) => {
    // No other site may show Cellar in a frame: a page of another app on the same NAS would get the
    // admin with its session, and could hide it under a decoy to make the user click "Wipe all data".
    // Cellar never frames itself. X-Frame-Options is for older browsers. A response that sets its
    // own Content-Security-Policy replaces this one: it must keep frame-ancestors 'none'.
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    res.setHeader('X-Frame-Options', 'DENY');

    if (origin) {
        req.headers[PROTOCOL_HEADER] = originProtocol;
        req.headers[HOST_HEADER] = origin.host;
    }

    const pathname = requestPathname(req.url);
    const isSafeRead = req.method === 'GET' || req.method === 'HEAD';

    if (isSafeRead && pathname === '/') {
        res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Length': String(ROOT_HTML.byteLength),
            'Cache-Control': 'no-store'
        });
        res.end(req.method === 'HEAD' ? undefined : ROOT_HTML);
        return;
    }

    if (isSafeRead && pathname.startsWith(IMAGES_URL_PATH)) {
        serveUploadedImage(req, res, pathname).catch(() => {
            if (!res.headersSent && !res.destroyed && !res.writableEnded) {
                res.writeHead(500).end(req.method === 'HEAD' ? undefined : 'Internal Server Error');
            } else {
                res.destroy();
            }
        });
        return;
    }

    attachCompression(req, res, pathname);

    for (const listener of existingListeners) {
        listener.call(server, req, res);
    }
});
