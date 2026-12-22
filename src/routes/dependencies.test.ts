import type { RequestEvent } from '@sveltejs/kit';
import { describe, expect, it } from 'vitest';
import { CELLAR, WISHLIST } from '#lib/shared/dependencies.js';
import { fakeEvent } from '../test/event';

const loaders = import.meta.glob<{ load?: (event: never) => unknown }>(
    '/src/routes/**/+{layout,page}.server.ts'
);

/** The keys that the load of `file` declares, whether it then finds its data or not. */
async function keysOf(file: string): Promise<string[]> {
    const keys: string[] = [];
    const { load } = await loaders[file]();
    try {
        await load?.({
            ...fakeEvent<RequestEvent>({ params: { id: 'missing', entity: 'countries' } }),
            depends: (...deps: string[]) => keys.push(...deps),
            parent: async () => ({}),
            isDataRequest: true
        } as never);
    } catch {
        // A redirect without a session, or a wine that does not exist: the keys come first.
    }
    return keys;
}

async function loadersOf(key: string): Promise<string[]> {
    const files = Object.keys(loaders);
    const keys = await Promise.all(files.map(keysOf));
    return files
        .filter((_, i) => keys[i].includes(key))
        .map((file) => file.replace(/^\/src\/routes\//, '').replace(/\.server\.ts$/, ''))
        .sort();
}

// A view missing here would stay out of date after a write.
describe('the loads that run again', () => {
    it('after a change of the cellar: every page that shows its data, and the root layout', async () => {
        expect(await loadersOf(CELLAR)).toEqual([
            '+layout',
            'cellar-history/+page',
            'out-of-cellar/+page',
            'producers/+page',
            'producers/[id]/+page',
            'purchases/shortage/+page',
            'purchases/wishlist/+page',
            'statistics/+page',
            'storage/+page',
            'to-drink/+page',
            'wines/+page',
            'wines/[id]/+page'
        ]);
    });

    it('after a change of the wishlist alone: the wishlist and the root layout, no list of wines', async () => {
        expect(await loadersOf(WISHLIST)).toEqual(['+layout', 'purchases/wishlist/+page']);
    });
});
