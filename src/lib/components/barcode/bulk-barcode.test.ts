import { describe, expect, it } from 'vitest';
import {
    barcodedBottles,
    checkCodes,
    computeRows,
    movedBottles,
    type BulkBottle,
    type Line
} from './bulk-barcode';

const bottle = (fields: Partial<BulkBottle> = {}): BulkBottle => ({
    id: 'b1',
    availability: 'available',
    storageCaseId: 'case-a',
    ...fields
});

/** A line whose code found `checked`, the bottle as it was when the code was checked. */
const line = (checked: BulkBottle): Line<BulkBottle> => ({
    code: '0001',
    matches: [checked],
    chosenId: checked.id,
    included: true
});

const byId = (...bottles: BulkBottle[]) => new Map(bottles.map((b) => [b.id, b]));

describe('checkCodes', () => {
    // The wine list, loaded before the bottles changed
    const labelled = ['CEL0001', 'CEL0002', 'CEL0011', 'CEL0003'].map((barcode) => ({ barcode }));
    const now = [
        { ...bottle({ id: 'one' }), barcode: 'CEL0001' },
        { ...bottle({ id: 'eleven', availability: 'out_of_cellar' }), barcode: 'CEL0011' },
        { ...bottle({ id: 'drunk', availability: 'consumed' }), barcode: 'CEL0003' }
    ];
    const lookUp = async (barcodes: string[]) =>
        now.filter((found) => barcodes.includes(found.barcode));
    const ids = (lines: Line<BulkBottle>[]) => lines.map((l) => l.matches.map(({ id }) => id));

    it('reads the labelled bottles once each, and chooses the only match of a code', async () => {
        const asked: string[][] = [];
        const lines = await checkCodes(['cel0011', '1', 'none', '0011'], labelled, (barcodes) => {
            asked.push(barcodes);
            return lookUp(barcodes);
        });

        expect(asked).toEqual([['CEL0011', 'CEL0001']]);
        expect(ids(lines)).toEqual([['eleven'], ['one', 'eleven'], [], ['eleven']]);
        expect(lines.map(({ chosenId }) => chosenId)).toEqual(['eleven', '', '', 'eleven']);
        expect(lines.every(({ included }) => included)).toBe(true);
    });

    it('does not find a bottle drunk or relabelled since the list was loaded', async () => {
        expect(ids(await checkCodes(['CEL0002', 'CEL0003'], labelled, lookUp))).toEqual([[], []]);
    });
});

describe('computeRows', () => {
    it('does not change again a bottle that already has the target status since a reload', () => {
        const checked = bottle();
        const reloaded = bottle({ availability: 'consumed', storageCaseId: null });

        const [row] = computeRows([line(checked)], byId(reloaded), 'consumed', '');

        expect(row.willChange).toBe(false);
        expect(row.bottle).toBe(reloaded);
    });

    it('compares the target case with the case the bottle has since a reload', () => {
        const checked = bottle({ storageCaseId: 'case-a' });

        expect(
            computeRows([line(checked)], byId(bottle({ storageCaseId: 'case-b' })), '', 'case-b')
        ).toMatchObject([{ willChange: false }]);
        expect(
            computeRows([line(checked)], byId(bottle({ storageCaseId: 'case-b' })), '', 'case-a')
        ).toMatchObject([{ willChange: true }]);
    });

    it('keeps the bottle read when checking when the reload no longer has it', () => {
        const checked = bottle();

        expect(computeRows([line(checked)], byId(), 'consumed', '')).toMatchObject([
            { state: 'found', bottle: checked, willChange: true }
        ]);
    });
});

// The case picker counts what comes into a case from these (FEAT-04).
describe('movedBottles', () => {
    const lines = [
        line(bottle({ id: 'stored' })),
        line(bottle({ id: 'out', availability: 'out_of_cellar', storageCaseId: 'case-b' })),
        line(bottle({ id: 'drunk', availability: 'consumed', storageCaseId: null })),
        { ...line(bottle({ id: 'left-out', storageCaseId: null })), included: false }
    ];
    const rows = computeRows(lines, byId(), '', '');

    it('gives the kept bottles with their case, in the cellar now and after the action', () => {
        expect(movedBottles(rows, '')).toEqual([
            { caseId: 'case-a', inCellar: true, inCellarAfter: true },
            { caseId: 'case-b', inCellar: false, inCellarAfter: false },
            { caseId: null, inCellar: false, inCellarAfter: false }
        ]);
    });

    it('puts in the cellar the bottles that the action puts back', () => {
        expect(movedBottles(rows, 'available').map((moved) => moved.inCellarAfter)).toEqual([
            true,
            true,
            true
        ]);
    });
});

describe('barcodedBottles', () => {
    it('gives each bottle with a barcode its wine', () => {
        const wines = [
            {
                definition: { id: 'w1' },
                bottles: [
                    { id: 'b1', barcode: 'CV1' },
                    { id: 'b2', barcode: null }
                ]
            },
            { definition: { id: 'w2' }, bottles: [{ id: 'b3', barcode: 'CV3' }] }
        ];

        expect(barcodedBottles(wines)).toEqual([
            { id: 'b1', barcode: 'CV1', definition: { id: 'w1' } },
            { id: 'b3', barcode: 'CV3', definition: { id: 'w2' } }
        ]);
    });
});
