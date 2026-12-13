import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { fakeEvent } from '../../../test/event';

describe('GET /api/openapi.json', () => {
    it('builds the document lazily once, caches it with an ETag, and answers 304 on If-None-Match', async () => {
        vi.resetModules();
        const openapi = await import('#lib/server/openapi.js');
        const spy = vi.spyOn(openapi, 'openApiDocument');
        const { GET } = await import('./+server');

        // Importing the route must not build the OpenAPI document eagerly.
        expect(spy).not.toHaveBeenCalled();

        const first = await GET(
            fakeEvent<Parameters<typeof GET>[0]>({ path: '/api/openapi.json' })
        );
        expect(spy).toHaveBeenCalledTimes(1);
        expect(first.status).toBe(200);
        expect(first.headers.get('content-type')).toBe('application/json');
        expect(first.headers.get('cache-control')).toBe('public, no-cache');
        expect(first.headers.get('vary')).toBe('Accept-Encoding');
        const etag = first.headers.get('etag');
        expect(etag).toMatch(/^W\/"[A-Za-z0-9_-]+"$/);
        const expected = JSON.parse(readFileSync('docs/openapi.json', 'utf8'));
        expect(await first.json()).toEqual(expected);

        // A second request reuses the cached JSON without rebuilding the document.
        const second = await GET(
            fakeEvent<Parameters<typeof GET>[0]>({ path: '/api/openapi.json' })
        );
        expect(spy).toHaveBeenCalledTimes(1);
        expect(second.status).toBe(200);
        expect(second.headers.get('etag')).toBe(etag);
        expect(await second.json()).toEqual(expected);

        // Matching weak or strong If-None-Match returns 304 with no body and the same ETag/Vary.
        for (const tag of [etag!, etag!.replace(/^W\//, '')]) {
            const notModified = await GET(
                fakeEvent<Parameters<typeof GET>[0]>({
                    path: '/api/openapi.json',
                    headers: { 'if-none-match': tag }
                })
            );
            expect(notModified.status, tag).toBe(304);
            expect(notModified.headers.get('etag'), tag).toBe(etag);
            expect(notModified.headers.get('cache-control'), tag).toBe('public, no-cache');
            expect(notModified.headers.get('vary'), tag).toBe('Accept-Encoding');
            expect(await notModified.text(), tag).toBe('');
        }

        // A stale ETag returns the full 200 JSON again.
        const stale = await GET(
            fakeEvent<Parameters<typeof GET>[0]>({
                path: '/api/openapi.json',
                headers: { 'if-none-match': '"stale"' }
            })
        );
        expect(stale.status).toBe(200);
        expect(await stale.json()).toEqual(expected);
        expect(spy).toHaveBeenCalledTimes(1);

        spy.mockRestore();
    });
});
