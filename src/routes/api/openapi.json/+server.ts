import { createHash } from 'node:crypto';
import type { RequestHandler } from './$types';
import { isNotModified } from '#lib/server/http/cache.js';
import { apiHandler } from '#lib/server/http/handler.js';
import { openApiDocument } from '#lib/server/openapi.js';

interface CachedOpenApi {
    body: string;
    etag: string;
}

// Built lazily on the first request rather than at module load, and made by the code that writes
// docs/openapi.json rather than read from that file, which the Docker image leaves out.
let cached: CachedOpenApi | null = null;

function getCachedOpenApi(): CachedOpenApi {
    if (!cached) {
        const body = JSON.stringify(openApiDocument());
        const hash = createHash('sha256').update(body).digest('base64url');
        // Weak ETag stays identical across compressed, uncompressed, and 304 responses.
        cached = { body, etag: `W/"${hash}"` };
    }
    return cached;
}

export const GET: RequestHandler = apiHandler(({ request }) => {
    const { body, etag } = getCachedOpenApi();
    const headers = {
        'Cache-Control': 'public, no-cache',
        ETag: etag,
        Vary: 'Accept-Encoding'
    };
    if (isNotModified(request.headers, etag)) {
        return new Response(null, { status: 304, headers });
    }
    return new Response(body, {
        status: 200,
        headers: {
            ...headers,
            'Content-Type': 'application/json'
        }
    });
});
