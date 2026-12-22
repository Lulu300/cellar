import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { statImageFile } from '#lib/server/features/images/service.js';
import { thumbnail } from '#lib/server/features/images/thumbnails.js';
import { isNotModified } from '#lib/server/http/cache.js';
import { IMAGES_URL_PATH } from '#lib/server/paths.js';

/**
 * The thumbnail of an image, as public as the image itself (/uploads/wines/<name>), to which it
 * redirects when there is no thumbnail to give. Only the pages use it (thumbnailUrl): the API gives
 * the originals.
 */
export const GET: RequestHandler = async ({ params, request, url }) => {
    const original = await statImageFile(params.name);
    if (!original) error(404, 'File not found');

    const headers = {
        // The URL changes with the image (imageUrl)
        'Cache-Control': 'public, max-age=31536000',
        ETag: original.etag,
        'X-Content-Type-Options': 'nosniff'
    };
    if (isNotModified(request.headers, original.etag)) {
        return new Response(null, { status: 304, headers });
    }

    const bytes = await thumbnail(params.name, original);
    // An image replaced meanwhile: the browser must not keep the thumbnail of the old one
    const current = bytes && (await statImageFile(params.name));
    if (!bytes || current?.etag !== original.etag) {
        const location = `${IMAGES_URL_PATH}${encodeURIComponent(params.name)}${url.search}`;
        return new Response(null, {
            status: 302,
            headers: { Location: location, 'Cache-Control': 'no-store' }
        });
    }
    return new Response(new Uint8Array(bytes), {
        headers: {
            'Content-Type': 'image/webp',
            'Content-Length': String(bytes.length),
            ...headers
        }
    });
};
