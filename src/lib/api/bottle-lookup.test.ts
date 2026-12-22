import { expect, it } from 'vitest';
import { checkCodes } from '#lib/components/barcode/bulk-barcode.js';
import { MAX_BOTTLES_PER_LOOKUP } from '#lib/shared/bottle-lookup.js';
import { findBottles } from './bottle-lookup';

const codes = Array.from({ length: MAX_BOTTLES_PER_LOOKUP + 1 }, (_, i) => `CEL & ${1000 + i}`);

/** GET /api/bottles, which refuses more than MAX_BOTTLES_PER_LOOKUP barcodes. */
async function answer(url: string) {
    const barcodes = new URL(url, 'http://cellar').searchParams.getAll('barcode');
    if (barcodes.length > MAX_BOTTLES_PER_LOOKUP) throw new Error('422');
    return barcodes.map((barcode) => ({
        id: `id of ${barcode}`,
        barcode,
        availability: 'available'
    }));
}

const check = (get: (url: string) => Promise<unknown>) =>
    checkCodes(
        codes,
        codes.map((barcode) => ({ barcode })),
        (barcodes) => findBottles('barcode', barcodes, get as <T>(url: string) => Promise<T>)
    );

it('finds every bottle of a list longer than one request takes, in its order', async () => {
    const lines = await check(answer);

    expect(lines.map(({ chosenId }) => chosenId)).toEqual(codes.map((code) => `id of ${code}`));
});

it('fails as a whole when one request of a long list fails', async () => {
    let requests = 0;
    const failingLast = (url: string): Promise<unknown> =>
        ++requests === 2 ? Promise.reject(new Error('offline')) : answer(url);

    await expect(check(failingLast)).rejects.toThrow('offline');
    expect(requests).toBe(2);
});
