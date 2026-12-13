import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import { readWineListQuery } from '#lib/utils/wine-filters.js';
import { useLocale } from '../../../test/locale';
import WineListToolbar from './WineListToolbar.svelte';

describe('WineListToolbar', () => {
    it('shows matching bottles as well as the total of the filtered wines', () => {
        useLocale('fr');
        const query = readWineListQuery([['origin', 'fair']]);

        const { body } = render(WineListToolbar, {
            props: {
                query,
                onChange: () => {},
                wineCount: 1,
                bottleCount: 3,
                matchCount: 1,
                outOfCellarCount: 0,
                view: 'cards',
                showImages: false
            }
        });

        expect(body).toContain('1 vin (3 bouteilles au total)');
        expect(body).toContain('1 correspondance sur 3');
    });
});
