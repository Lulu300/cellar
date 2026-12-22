import { describe, expect, it } from 'vitest';
import { MAX_BOTTLES_PER_LOOKUP } from '#lib/shared/bottle-lookup.js';
import { CaseInventory } from './case-inventory.svelte.js';

const bottle = (id: string, storageCaseId: string | null = 'A', barcode: string | null = id) => ({
    id,
    storageCaseId,
    availability: 'available',
    barcode,
    vintage: null,
    format: 'Bottle',
    storageCase: storageCaseId === null ? null : { id: storageCaseId, name: storageCaseId },
    definition: { name: 'Wine', producer: null, color: 'Red' }
});
const place = (id: string) => ({ storageCaseId: id, storageCase: { id, name: id } });
type Bottle = ReturnType<typeof bottle>;

/** The bottle as the count knows it by its label alone. */
const label = (bottle: Bottle) => ({ ...bottle, id: null, idEnd: bottle.id.slice(-4) });

/** The requests of the count, answered from `stock` as the API does. */
function answer(stock: Bottle[], url: string): unknown {
    const { pathname, searchParams } = new URL(url, 'http://localhost');
    if (pathname === '/api/bottles') {
        // As bottleLookupQuery does
        for (const key of ['id', 'barcode']) {
            if (searchParams.getAll(key).length > MAX_BOTTLES_PER_LOOKUP) throw new Error('422');
        }
        return stock.filter(
            ({ id, barcode }) =>
                searchParams.getAll('id').includes(id) ||
                searchParams.getAll('barcode').includes(barcode ?? '')
        );
    }
    const held = (b: Bottle) => b.storageCaseId === 'A' && b.availability === 'available';
    const others = stock.filter((b) => b.barcode && !held(b));
    return {
        bottles: stock.filter(held),
        labels: others.map((b, i) => [
            b.barcode,
            b.id.slice(-4),
            b.vintage,
            i,
            b.format,
            b.storageCase && i,
            b.availability
        ]),
        wines: others.map((b) => b.definition),
        cases: others.map((b) => b.storageCase)
    };
}

/** A count of the case A; `refresh` loads it again with another stock. */
async function count(bottles: Bottle[]) {
    let stock = bottles;
    const inventory = new CaseInventory('A', async <T>(url: string) => answer(stock, url) as T);
    await inventory.load();
    const refresh = (bottles: Bottle[]) => {
        stock = bottles;
        return inventory.load();
    };
    return { inventory, refresh };
}

describe('counting a storage case', () => {
    it('reconciles twelve expected bottles without counting a repeat or changing the stock', async () => {
        const expected = Array.from({ length: 12 }, (_, i) => bottle('CV' + i));
        const other = bottle('CV12', 'B');
        const { inventory } = await count([...expected, other]);
        for (const item of expected.slice(1)) inventory.scan(item.id);
        inventory.scan('CV12');
        inventory.scan(' CV1 ');
        inventory.scan('12');
        expect(inventory.results).toEqual({
            found: expected.slice(1),
            missing: [expected[0]],
            unexpected: [label(other)],
            unknown: ['12'],
            duplicates: [{ code: 'CV1', count: 1 }],
            repeats: 1
        });
        expect(other.storageCaseId).toBe('B');
        expect(expected[0].availability).toBe('available');
    });

    it('distinguishes unlabelled bottles and lets the user correct manual and scanned readings', async () => {
        const first = bottle('a', 'A', null);
        const second = bottle('b', 'A', null);
        const labelled = bottle('c');
        const { inventory } = await count([first, second, labelled]);
        inventory.toggle(second);
        inventory.toggle(labelled);
        inventory.scan('c');
        inventory.scan('c');
        inventory.scan('mistake');
        expect(inventory.results.repeats).toBe(2);
        inventory.dismissDuplicates('c');
        inventory.remove('mistake');
        expect(inventory.results).toMatchObject({
            found: [second, labelled],
            missing: [first],
            duplicates: [],
            unknown: []
        });
        inventory.toggle(second);
        inventory.toggle(labelled);
        expect(inventory.results.found).toEqual([]);
    });

    it('keeps a manual check on the bottle when its label is reassigned', async () => {
        const first = bottle('first', 'A', 'CV1');
        const other = bottle('second', 'A', null);
        const { inventory, refresh } = await count([first, other]);
        inventory.toggle(first);
        const relabelled = { ...first, barcode: 'CV2' };
        const reassigned = { ...other, barcode: 'CV1' };
        await refresh([relabelled, reassigned]);
        expect(inventory.results).toMatchObject({ found: [relabelled], missing: [reassigned] });
        inventory.scan('CV1');
        expect(inventory.results).toMatchObject({ found: [relabelled, reassigned], repeats: 0 });
    });

    it('discards all repeated scans of a manually checked bottle without losing its check', async () => {
        const first = bottle('first', 'A', 'CV1');
        const { inventory, refresh } = await count([first]);
        inventory.toggle(first);
        inventory.scan('CV1');
        inventory.scan('CV1');
        expect(inventory.results.duplicates).toEqual([{ code: 'CV1', count: 2 }]);
        inventory.dismissDuplicates('CV1');
        const relabelled = { ...first, barcode: null };
        await refresh([relabelled]);
        expect(inventory.results).toMatchObject({ found: [relabelled], unknown: [], repeats: 0 });
    });

    it('retains a manual reading when a bottle moves elsewhere during the count', async () => {
        const first = bottle('a', 'A', null);
        const { inventory, refresh } = await count([first]);
        inventory.toggle(first);
        const moved = { ...first, ...place('B') };
        await refresh([moved]);
        expect(inventory.results).toMatchObject({ found: [], unexpected: [moved] });
        inventory.toggle(moved);
        expect(inventory.results.unexpected).toEqual([]);
    });

    it('counts an empty case, distinguishes former occupants and keeps scans across a move', async () => {
        const absent = { ...bottle('AA'), availability: 'out_of_cellar' };
        const consumed = { ...bottle('aa'), availability: 'consumed' };
        const loose = bottle('other', null);
        const { inventory, refresh } = await count([absent, consumed, loose]);
        for (const code of ['AA', 'aa', 'Aa', '', 'other']) inventory.scan(code);
        expect(inventory.results).toMatchObject({
            missing: [],
            found: [],
            unexpected: [absent, consumed, loose].map(label),
            unknown: ['Aa']
        });
        const moved = { ...loose, ...place('A') };
        await refresh([absent, consumed, moved]);
        expect(inventory.results).toMatchObject({
            found: [moved],
            unexpected: [absent, consumed].map(label),
            unknown: ['Aa']
        });
    });

    it('keeps every tick when more bottles than one request names left the case', async () => {
        const ticked = Array.from({ length: MAX_BOTTLES_PER_LOOKUP + 1 }, (_, i) =>
            bottle('b' + i, 'A', null)
        );
        const { inventory, refresh } = await count(ticked);
        for (const item of ticked) inventory.toggle(item);
        await refresh(ticked.map((item) => ({ ...item, ...place('B') })));
        expect(inventory.results.unexpected.map(({ id }) => id)).toEqual(ticked.map((b) => b.id));
    });

    it('leaves the count as it was when one of its requests fails', async () => {
        const first = bottle('a', 'A', null);
        const second = bottle('b');
        let failing = '';
        let stock = [first, second];
        const inventory = new CaseInventory('A', async <T>(url: string) => {
            if (failing && url.startsWith(failing)) throw new Error('No answer');
            return answer(stock, url) as T;
        });
        await inventory.load();
        inventory.toggle(first);
        inventory.scan('b');
        const before = inventory.results;
        stock = [{ ...first, ...place('B') }];
        for (failing of ['/api/storage-cases', '/api/bottles']) {
            await expect(inventory.load()).rejects.toThrow('No answer');
            expect(inventory.results).toEqual(before);
        }
    });

    it('refuses to move a bottle that changes while the count loads again', async () => {
        const other = bottle('CV1', 'B');
        let stock = [other];
        let change = () => {};
        const inventory = new CaseInventory('A', async <T>(url: string) => {
            const body = answer(stock, url) as T;
            if (url.startsWith('/api/storage-cases')) change();
            return body;
        });
        await inventory.load();
        inventory.scan('CV1');
        const [scanned] = inventory.results.unexpected;
        expect(await inventory.recheck(scanned)).toEqual(other);
        change = () => (stock = [{ ...other, ...place('C') }]);
        expect(await inventory.recheck(scanned)).toBeNull();
        expect(inventory.results.unexpected).toEqual([label({ ...other, ...place('C') })]);
    });
});
