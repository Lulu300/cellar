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
        const stream = handle.createReadStream();
        handedToStream = true;
        res.writeHead(200, headers);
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

const originProtocol = origin ? origin.protocol.slice(0, -1) : null;
const existingListeners = server.listeners('request');
server.removeAllListeners('request');

// Intercept every request before adapter-node runs so we can:
// 1. Set framing headers on every answer (static files, short-circuited routes, SvelteKit and
//    adapter-node errors alike).
// 2. Apply ORIGIN headers before adapter-node reads them.
// 3. Short-circuit lightweight endpoints (GET/HEAD / and GET/HEAD /uploads/wines/*) without
//    invoking SvelteKit SSR or touching SQLite.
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
                res.writeHead(500).end('Internal Server Error');
            } else {
                res.destroy();
            }
        });
        return;
    }

    for (const listener of existingListeners) {
        listener.call(server, req, res);
    }
});
