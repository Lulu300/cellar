import { symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isHttpError } from '@sveltejs/kit';
import { beforeAll, describe, expect, it } from 'vitest';
import { DATA_DIR, IMAGES_DIR } from '#lib/server/paths.js';
import { fakeEvent } from '../../../test/event';
import { jpegBytes } from '../../../test/image';
import { GET, HEAD } from './+server';

/** The answer to GET or HEAD /uploads/<urlPath>, with the parameter decoded as SvelteKit gives it. */
async function call(
    method: 'GET' | 'HEAD',
    urlPath: string,
    headers: Record<string, string> = {}
): Promise<Response> {
    const handler = method === 'HEAD' ? HEAD : GET;
    try {
        return await handler(
            fakeEvent<Parameters<typeof GET>[0]>({
                method,
                path: `/uploads/${urlPath}`,
                routeId: '/uploads/[...path]',
                params: { path: urlPath },
                headers
            })
        );
    } catch (error) {
        // error(404) throws
        if (isHttpError(error)) return new Response(null, { status: error.status });
        throw error;
    }
}

const get = (urlPath: string, headers?: Record<string, string>) => call('GET', urlPath, headers);
const head = (urlPath: string, headers?: Record<string, string>) => call('HEAD', urlPath, headers);

describe('GET and HEAD /uploads/wines/<name>', () => {
    beforeAll(() => {
        writeFileSync(path.join(IMAGES_DIR, 'label.jpg'), jpegBytes('label'));
        writeFileSync(path.join(IMAGES_DIR, 'Château #1?.PNG'), 'png');
        writeFileSync(path.join(IMAGES_DIR, 'old.bmp'), 'BM');
        writeFileSync(path.join(DATA_DIR, 'secret.txt'), 'secret');
        symlinkSync(path.join(DATA_DIR, 'secret.txt'), path.join(IMAGES_DIR, 'link.jpg'));
    });

    it('serves the image with its type, size, ETag and caching, never to be sniffed', async () => {
        const response = await get('wines/label.jpg');

        expect(response.status).toBe(200);
        expect(Object.fromEntries(response.headers)).toMatchObject({
            'content-type': 'image/jpeg',
            'content-length': String(jpegBytes('label').length),
            'cache-control': 'public, max-age=31536000',
            'x-content-type-options': 'nosniff'
        });
        expect(response.headers.get('last-modified')).toBeTruthy();
        expect(response.headers.get('etag')).toMatch(/^W\/"[0-9a-f]+-[0-9a-f]+"$/);
        expect(Buffer.from(await response.arrayBuffer())).toEqual(jpegBytes('label'));
    });

    it('answers HEAD with headers and an empty body', async () => {
        const response = await head('wines/label.jpg');

        expect(response.status).toBe(200);
        expect(Object.fromEntries(response.headers)).toMatchObject({
            'content-type': 'image/jpeg',
            'content-length': String(jpegBytes('label').length),
            'cache-control': 'public, max-age=31536000',
            'x-content-type-options': 'nosniff'
        });
        expect(response.headers.get('last-modified')).toBeTruthy();
        expect(response.headers.get('etag')).toMatch(/^W\/"[0-9a-f]+-[0-9a-f]+"$/);
        expect((await response.arrayBuffer()).byteLength).toBe(0);
    });

    it('answers 304 Not Modified on matching If-None-Match or If-Modified-Since', async () => {
        const initial = await get('wines/label.jpg');
        const etag = initial.headers.get('etag')!;
        const lastModified = initial.headers.get('last-modified')!;

        const byEtag = await get('wines/label.jpg', { 'if-none-match': etag });
        expect(byEtag.status).toBe(304);
        expect(byEtag.headers.get('etag')).toBe(etag);
        expect(byEtag.headers.get('cache-control')).toBe('public, max-age=31536000');
        expect((await byEtag.arrayBuffer()).byteLength).toBe(0);

        const byList = await get('wines/label.jpg', {
            'if-none-match': `"other", ${etag.replace(/^W\//, '')}`
        });
        expect(byList.status).toBe(304);

        const headNotModified = await head('wines/label.jpg', { 'if-none-match': etag });
        expect(headNotModified.status).toBe(304);

        const byModifiedSince = await get('wines/label.jpg', {
            'if-modified-since': lastModified
        });
        expect(byModifiedSince.status).toBe(304);

        // RFC 9110 §13.1.3: a mismatching If-None-Match takes precedence over If-Modified-Since.
        const mismatch = await get('wines/label.jpg', {
            'if-none-match': '"stale"',
            'if-modified-since': lastModified
        });
        expect(mismatch.status).toBe(200);

        const older = await get('wines/label.jpg', {
            'if-modified-since': 'Thu, 01 Jan 1970 00:00:00 GMT'
        });
        expect(older.status).toBe(200);
    });

    it('serves a name holding a space, an accent, `#` and `?`, by its extension in any case', async () => {
        const response = await get('wines/Château #1?.PNG');

        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toBe('image/png');
    });

    it('serves a file of another format, such as BMP, as bytes rather than an image', async () => {
        const response = await get('wines/old.bmp');

        expect(response.headers.get('content-type')).toBe('application/octet-stream');
    });

    it.each([
        ['a missing file', 'wines/missing.jpg'],
        ['a parent folder', 'wines/../../data/secret.txt'],
        ['`..` itself', 'wines/..'],
        ['a hidden file', 'wines/.label.jpg'],
        ['a sub-folder', 'wines/sub/label.jpg'],
        ['a symlink', 'wines/link.jpg'],
        ['a folder other than wines/', 'label.jpg']
    ])('answers 404 to %s', async (_case, urlPath) => {
        expect((await get(urlPath)).status).toBe(404);
        expect((await head(urlPath)).status).toBe(404);
    });
});
