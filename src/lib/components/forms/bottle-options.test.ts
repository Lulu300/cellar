import { describe, expect, it } from 'vitest';
import { wineOptions, caseFilterAfterLoad } from './bottle-options.js';

describe('wines in the bottle form', () => {
    const red = {
        id: 'red',
        name: 'Tradition',
        producer: 'Domaine',
        color: 'Rouge',
        appellationName: 'Loire'
    };
    const white = { ...red, id: 'white', color: 'Blanc' };

    it('adds colour and appellation only when name and producer are ambiguous', () => {
        const other = { ...red, id: 'other', producer: 'Clos' };
        const choices = wineOptions([red, white, other]);
        expect(choices.map(({ name }) => name)).toEqual([
            'Tradition - Domaine · Rouge · Loire',
            'Tradition - Domaine · Blanc · Loire',
            'Tradition - Clos'
        ]);
    });

    it('distinguishes two otherwise identical wines by id even when the ids start alike', () => {
        const choices = wineOptions([
            { ...red, id: '12345678a' },
            { ...red, id: '12345678b' }
        ]);
        expect(choices[0].name).toContain('12345678a');
        expect(choices[1].name).toContain('12345678b');
    });
});

describe('case filter after moving a bottle', () => {
    it('resets the emptied case and keeps other filters that still apply', () => {
        const cases = [{ id: 'b' }];
        expect(caseFilterAfterLoad('a', cases)).toBe('all');
        expect(caseFilterAfterLoad('b', cases)).toBe('b');
        expect(caseFilterAfterLoad('none', cases)).toBe('none');
    });
});
