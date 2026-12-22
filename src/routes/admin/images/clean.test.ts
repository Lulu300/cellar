import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanImages } from './clean';

const answer = (processed: number, next: string | null, left: string[] = []) =>
    Response.json({
        cleaned: 1,
        left: left.map((filename) => ({ filename, reason: 'damaged' })),
        processed,
        total: 3,
        next
    });

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('the cleaning of the stored images', () => {
    it('asks for the next images until none is left, and totals the answers', async () => {
        const fetch = vi
            .fn()
            .mockResolvedValueOnce(answer(2, 'b.jpg', ['a.jpg']))
            .mockResolvedValueOnce(answer(3, null, ['c.jpg']));
        vi.stubGlobal('fetch', fetch);
        const progress = vi.fn();

        const left = await cleanImages(progress);

        expect(fetch.mock.calls.map(([, { body }]) => JSON.parse(body))).toEqual([
            {},
            { after: 'b.jpg' }
        ]);
        expect(left.map(({ filename }) => filename)).toEqual(['a.jpg', 'c.jpg']);
        expect(progress.mock.calls).toEqual([
            [{ processed: 2, total: 3, cleaned: 1 }],
            [{ processed: 3, total: 3, cleaned: 2 }]
        ]);
    });

    it('stops at a request that fails, keeping the progress before it', async () => {
        const fetch = vi
            .fn()
            .mockResolvedValueOnce(answer(2, 'b.jpg'))
            .mockRejectedValueOnce(new Error('offline'));
        vi.stubGlobal('fetch', fetch);
        const progress = vi.fn();

        await expect(cleanImages(progress)).rejects.toThrow();
        expect(progress).toHaveBeenCalledTimes(1);
        expect(fetch).toHaveBeenCalledTimes(2);
    });
});
