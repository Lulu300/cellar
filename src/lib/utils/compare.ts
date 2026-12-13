import { folded } from '#lib/shared/names.js';
import type { SortDirection } from '#lib/shared/schemas/bottle-list.js';

const collator = new Intl.Collator(undefined, { sensitivity: 'base' });

/** Orders text by the rules of the language: an accent or a lowercase letter does not go after Z. */
export function compareText(a: string, b: string): number {
    return collator.compare(a, b);
}

/**
 * Orders two values of a column in `direction`: text with compareText, numbers by value. A missing
 * value (null) goes last in both directions.
 */
export function compareValues(
    a: string | number | null,
    b: string | number | null,
    direction: SortDirection
): number {
    if (a === null || b === null) return Number(a === null) - Number(b === null);
    const order =
        typeof a === 'string' && typeof b === 'string' ? compareText(a, b) : Number(a) - Number(b);
    return direction === 'asc' ? order : -order;
}

/**
 * The ids of items that share their name with another item of `items` (different id), capitals and
 * accents aside: two regions of one name in two countries then show their country.
 */
export function sharedNameIds<T extends { id: string }>(
    items: T[],
    name: (item: T) => string
): Set<string> {
    const byName = new Map<string, Set<string>>();
    for (const item of items) {
        const key = folded(name(item));
        let ids = byName.get(key);
        if (!ids) {
            ids = new Set();
            byName.set(key, ids);
        }
        ids.add(item.id);
    }
    const shared = new Set<string>();
    for (const ids of byName.values()) {
        if (ids.size > 1) {
            for (const id of ids) shared.add(id);
        }
    }
    return shared;
}
