import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import type { DrinkSoonDTO } from '#lib/shared/dto.js';
import { useLocale } from '../../../test/locale';
import DrinkSoonBanner from './DrinkSoonBanner.svelte';

const bannerOf = (summary: DrinkSoonDTO) => render(DrinkSoonBanner, { props: { summary } }).body;

describe('DrinkSoonBanner', () => {
    it('counts urgent ranks only, but includes the ready ones in the link even when folded', () => {
        useLocale('fr');
        const body = bannerOf({
            total: 11,
            counts: [{ rank: 'optimum_reached', count: 1 }],
            bottles: []
        });

        expect(body).toContain('1 à l’apogée');
        expect(body).toContain('Voir les 11 bouteilles, dont 10 prêtes');
        expect(body.match(/href="\/to-drink"/g)).toHaveLength(1);
    });

    it('keeps a quiet link without an alert when only ready bottles are listed', () => {
        useLocale('fr');
        const body = bannerOf({ total: 1, counts: [], bottles: [] });
        expect(body).not.toContain('À boire bientôt');
        expect(body).toContain('href="/to-drink"');
        expect(body).toContain('Voir la page À boire');
    });

    it('offers no link when the list is empty', () => {
        expect(bannerOf({ total: 0, counts: [], bottles: [] })).not.toContain('/to-drink');
    });
});
