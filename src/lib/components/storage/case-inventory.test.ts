import { describe, expect, it } from 'vitest';
import { CaseInventory } from './case-inventory.svelte.js';

const bottle = (id: string, storageCaseId: string | null = 'A', barcode: string | null = id) => ({
    id,
    storageCaseId,
    availability: 'available',
    barcode
});

function count(bottles: ReturnType<typeof bottle>[]) {
    const inventory = new CaseInventory<ReturnType<typeof bottle>>('A');
    inventory.refresh(bottles);
    return inventory;
}

describe('counting a storage case', () => {
    it('reconciles twelve expected bottles without counting a repeat or changing the stock', () => {
        const expected = Array.from({ length: 12 }, (_, i) => bottle('CV' + i));
        const other = bottle('CV12', 'B');
        const inventory = count([...expected, other]);
        for (const item of expected.slice(1)) inventory.scan(item.id);
        inventory.scan('CV12');
        inventory.scan(' CV1 ');
        inventory.scan('12');
        expect(inventory.results).toEqual({
            found: expected.slice(1),
            missing: [expected[0]],
            unexpected: [other],
            unknown: ['12'],
            duplicates: [{ code: 'CV1', count: 1 }],
            repeats: 1
        });
        expect(other.storageCaseId).toBe('B');
        expect(expected[0].availability).toBe('available');
    });

    it('distinguishes unlabelled bottles and lets the user correct manual and scanned readings', () => {
        const first = bottle('a', 'A', null);
        const second = bottle('b', 'A', null);
        const labelled = bottle('c');
        const inventory = count([first, second, labelled]);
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

    it('keeps a manual check on the bottle when its label is reassigned', () => {
        const first = bottle('first', 'A', 'CV1');
        const other = bottle('second', 'A', null);
        const inventory = count([first, other]);
        inventory.toggle(first);
        const relabelled = { ...first, barcode: 'CV2' };
        const reassigned = { ...other, barcode: 'CV1' };
        inventory.refresh([relabelled, reassigned]);
        expect(inventory.results).toMatchObject({ found: [relabelled], missing: [reassigned] });
        inventory.scan('CV1');
        expect(inventory.results).toMatchObject({ found: [relabelled, reassigned], repeats: 0 });
    });

    it('discards all repeated scans of a manually checked bottle without losing its check', () => {
        const first = bottle('first', 'A', 'CV1');
        const inventory = count([first]);
        inventory.toggle(first);
        inventory.scan('CV1');
        inventory.scan('CV1');
        expect(inventory.results.duplicates).toEqual([{ code: 'CV1', count: 2 }]);
        inventory.dismissDuplicates('CV1');
        const relabelled = { ...first, barcode: null };
        inventory.refresh([relabelled]);
        expect(inventory.results).toMatchObject({ found: [relabelled], unknown: [], repeats: 0 });
    });

    it('retains a manual reading when a bottle moves elsewhere during the count', () => {
        const first = bottle('a', 'A', null);
        const inventory = count([first]);
        inventory.toggle(first);
        const moved = { ...first, storageCaseId: 'B' };
        inventory.refresh([moved]);
        expect(inventory.results).toMatchObject({ found: [], unexpected: [moved] });
        inventory.toggle(moved);
        expect(inventory.results.unexpected).toEqual([]);
    });

    it('counts an empty case, distinguishes former occupants and keeps scans across a move', () => {
        const absent = { ...bottle('AA'), availability: 'out_of_cellar' };
        const consumed = { ...bottle('aa'), availability: 'consumed' };
        const loose = bottle('other', null);
        const inventory = count([absent, consumed, loose]);
        for (const code of ['AA', 'aa', 'Aa', '', 'other']) inventory.scan(code);
        expect(inventory.results).toMatchObject({
            missing: [],
            found: [],
            unexpected: [absent, consumed, loose],
            unknown: ['Aa']
        });
        const moved = { ...loose, storageCaseId: 'A' };
        inventory.refresh([absent, consumed, moved]);
        expect(inventory.results).toMatchObject({
            found: [moved],
            unexpected: [absent, consumed],
            unknown: ['Aa']
        });
    });
});
