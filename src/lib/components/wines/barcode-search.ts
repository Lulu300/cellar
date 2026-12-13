import { searchBarcode } from '#lib/shared/barcode.js';

export function barcodeSearch<B extends { barcode: string }>(
    bottles: B[],
    term: string,
    source: 'keyboard' | 'camera'
) {
    const matches = searchBarcode(bottles, term);
    // searchBarcode tries whole codes first, ignoring case only if needed. If the first
    // match is partial, all results are partial and a camera reading needs confirmation.
    const partial = matches.length > 0 && matches[0].barcode.toLowerCase() !== term.toLowerCase();
    const selected =
        matches.length === 1 && (!partial || source === 'keyboard') ? matches[0] : null;
    return { matches, selected, partial };
}
