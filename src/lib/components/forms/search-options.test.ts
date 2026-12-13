import { describe, expect, it } from 'vitest';
import { dropdownPosition, typedChoice } from './search-options.js';

describe('Enter in a searchable select without an active option', () => {
    const first = { id: 'one', name: 'Château' };
    const second = { id: 'two', name: 'Chateau' };
    const longer = { id: 'other', name: 'Château Margaux' };

    it('requires an explicit choice between exact matches, accents and case aside', () => {
        expect(typedChoice([first, second, longer], 'chateau')).toBeUndefined();
        expect(typedChoice([second, first], 'CHÂTEAU')).toBeUndefined();
    });

    it('accepts a single exact match or the only search result', () => {
        expect(typedChoice([first, longer], 'CHATEAU')).toBe(first);
        expect(typedChoice([longer], 'margaux')).toBe(longer);
    });
});

describe('search results over a virtual keyboard', () => {
    const viewport = { offsetTop: 100, height: 350 };

    it('uses the space above a low field, within the visible area', () => {
        expect(dropdownPosition({ top: 320, bottom: 356 }, viewport)).toEqual({
            above: true,
            top: 316,
            maxHeight: 216
        });
    });

    it('keeps the list below a high field', () => {
        expect(dropdownPosition({ top: 130, bottom: 166 }, viewport)).toEqual({
            above: false,
            top: 170,
            maxHeight: 240
        });
    });
});
