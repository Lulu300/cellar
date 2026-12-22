import { MAX_BOTTLES_PER_LOOKUP } from '#lib/shared/bottle-lookup.js';
import type { BottleWithDefinitionDTO, Jsonified } from '#lib/shared/dto.js';
import { request } from './client.js';

export type FoundBottle = Jsonified<BottleWithDefinitionDTO>;

/**
 * The bottles with these ids or these full barcodes, as they are now, consumed ones too. Throws
 * when any part of a long list cannot be read, rather than give some of the bottles.
 */
export async function findBottles(
    key: 'id' | 'barcode',
    values: string[],
    get: <T>(url: string) => Promise<T> = request
): Promise<FoundBottle[]> {
    const parts: Promise<FoundBottle[]>[] = [];
    for (let i = 0; i < values.length; i += MAX_BOTTLES_PER_LOOKUP) {
        const chunk = values.slice(i, i + MAX_BOTTLES_PER_LOOKUP);
        const query = chunk.map((value) => `${key}=${encodeURIComponent(value)}`).join('&');
        parts.push(get<FoundBottle[]>(`/api/bottles?${query}`));
    }
    return (await Promise.all(parts)).flat();
}
