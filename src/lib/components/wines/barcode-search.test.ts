import { describe, expect, it } from 'vitest';
import { barcodeSearch } from './barcode-search.js';

const bottle = { barcode: 'CV00000042' };
const bottles = [bottle, { barcode: 'CV00000043' }];

describe('the barcode search in the wine list', () => {
    it('opens a complete scan even when a longer code contains it', () => {
        expect(
            barcodeSearch([...bottles, { barcode: 'CV000000420' }], 'CV00000042', 'camera')
        ).toMatchObject({ selected: bottle, partial: false });
    });

    it('requires a choice for a partial scan, but accepts a unique keyboard shortcut', () => {
        expect(barcodeSearch(bottles, '0042', 'camera')).toMatchObject({
            selected: null,
            partial: true,
            matches: [bottle]
        });
        expect(barcodeSearch(bottles, '0042', 'keyboard')).toMatchObject({
            selected: bottle,
            partial: true
        });
    });

    it('never selects an ambiguous or unknown code', () => {
        expect(barcodeSearch(bottles, '000', 'keyboard')).toMatchObject({
            selected: null,
            partial: true,
            matches: bottles
        });
        expect(barcodeSearch(bottles, 'unknown', 'camera')).toMatchObject({
            selected: null,
            matches: []
        });
    });
});
