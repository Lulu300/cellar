import { describe, expect, it } from 'vitest';
import { sharedNameIds } from './compare';

describe('sharedNameIds', () => {
    const regions = [
        { id: 'fr', name: 'Bourgogne' },
        { id: 'es', name: 'bourgogne' },
        { id: 'it', name: 'Bourgogné' },
        { id: 'bx', name: 'Bordeaux' }
    ];
    const shared = sharedNameIds(regions, (row) => row.name);

    it('finds another item of the same name, capitals and accents aside', () => {
        expect(shared.has('fr')).toBe(true);
        expect(shared.has('es')).toBe(true);
        expect(shared.has('it')).toBe(true);
    });

    it('does not count the item itself', () => {
        expect(shared.has('bx')).toBe(false);
    });
});
