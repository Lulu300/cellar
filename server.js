// Starts the built app (`node server.js`): adapter-node's build/index.js, plus the ORIGIN variable,
// the headers that forbid framing and a longer time for an upload to arrive.
//
// adapter-node 6 no longer reads ORIGIN. The origin it trusts, `paths.origin`, is fixed when the app
// is built, but one Docker image serves every installation. Without it, adapter-node takes the
// origin from the Host header and assumes https, so on a plain http address every write fails
// SvelteKit's CSRF check (403). ORIGIN therefore goes through adapter-node's PROTOCOL_HEADER and
// HOST_HEADER: this file sets those two headers on every request from ORIGIN, overwriting whatever
// the client sent. As with adapter-node 5, ORIGIN wins over the reverse-proxy variables.
import process from 'node:process';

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
// 3. Short-circuit lightweight endpoints (such as GET/HEAD / for healthchecks and initial visits)
//    without invoking SvelteKit SSR or touching SQLite.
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
    if (pathname === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
        res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Length': String(ROOT_HTML.byteLength),
            'Cache-Control': 'no-store'
        });
        res.end(req.method === 'HEAD' ? undefined : ROOT_HTML);
        return;
    }

    for (const listener of existingListeners) {
        listener.call(server, req, res);
    }
});
