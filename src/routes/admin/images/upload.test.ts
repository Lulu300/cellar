import { afterEach, describe, expect, it, vi } from 'vitest';
import { uploadImageBatches } from './upload';

vi.mock('#lib/shared/images.js', () => ({ MAX_WINE_IMAGE_BYTES: 10 }));

const image = (size: number) => new File([new Uint8Array(size)], size + '.jpg');
const answer = (saved: number, failed = 0) =>
    Response.json({ successful: Array(saved).fill({}), failed: Array(failed).fill({}) });

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('admin image uploads', () => {
    it('sends one bounded batch at a time, skips oversized files and totals the replies', async () => {
        const first = Promise.withResolvers<Response>();
        const fetch = vi
            .fn<typeof globalThis.fetch>()
            .mockReturnValueOnce(first.promise)
            .mockResolvedValueOnce(answer(1));
        vi.stubGlobal('fetch', fetch);
        const progress = vi.fn();
        const uploading = uploadImageBatches([image(6), image(4), image(11), image(10)], progress);

        expect(fetch).toHaveBeenCalledTimes(1);
        first.resolve(answer(1, 1));
        await uploading;

        expect(
            fetch.mock.calls.map(([, options]) =>
                (options?.body as FormData).getAll('images').map((file) => (file as File).size)
            )
        ).toEqual([[6, 4], [10]]);
        expect(progress).toHaveBeenLastCalledWith({ saved: 2, failed: 2 });
    });

    it('keeps the previous counts if a batch fails and never sends the rest', async () => {
        const fetch = vi
            .fn()
            .mockResolvedValueOnce(answer(1, 1))
            .mockRejectedValueOnce(new Error('offline'));
        vi.stubGlobal('fetch', fetch);
        const progress = vi.fn();

        await expect(
            uploadImageBatches([image(6), image(4), image(10), image(1)], progress)
        ).rejects.toThrow();
        expect(progress).toHaveBeenLastCalledWith({ saved: 1, failed: 1 });
        expect(fetch).toHaveBeenCalledTimes(2);
    });
});
