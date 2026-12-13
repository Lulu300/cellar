import { error } from '@sveltejs/kit';
import type { RequestEvent, RequestHandler } from './$types';
import { statImageFile } from '#lib/server/features/images/service.js';
import { isNotModified } from '#lib/server/http/cache.js';
import { IMAGES_URL_PATH } from '#lib/server/paths.js';

async function serveImage({ params, request }: RequestEvent, includeBody: boolean) {
    // Uploaded files are wine images only, served as IMAGES_URL_PATH<name>
    const urlPath = `/uploads/${params.path}`;
    const name = urlPath.startsWith(IMAGES_URL_PATH) ? urlPath.slice(IMAGES_URL_PATH.length) : null;
    const image = await statImageFile(name);

    if (!image) {
        error(404, 'File not found');
    }

    const cacheHeaders = {
        'Cache-Control': 'public, max-age=31536000', // Cache for 1 year
        'Last-Modified': image.lastModified.toUTCString(),
        ETag: image.etag,
        // An upload takes the extension of its content, but an image renamed in the admin, one
        // of an older version or of a zip import keeps the name it was given: never let the
        // browser sniff one as HTML
        'X-Content-Type-Options': 'nosniff'
    };

    if (isNotModified(request.headers, image.etag, image.lastModified)) {
        return new Response(null, { status: 304, headers: cacheHeaders });
    }

    if (!includeBody) {
        return new Response(null, {
            status: 200,
            headers: {
                // Fixed by the extension, which nosniff makes the browser trust
                'Content-Type': image.contentType,
                'Content-Length': image.size.toString(),
                ...cacheHeaders
            }
        });
    }

    const bytes = await image.readBytes().catch(() => null);
    if (!bytes) {
        error(404, 'File not found');
    }

    return new Response(bytes, {
        headers: {
            // Fixed by the extension, which nosniff makes the browser trust
            'Content-Type': image.contentType,
            'Content-Length': bytes.byteLength.toString(),
            ...cacheHeaders
        }
    });
}

export const GET: RequestHandler = (event) => serveImage(event, true);

export const HEAD: RequestHandler = (event) => serveImage(event, false);
