import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import type { DrinkSoonDTO } from '#lib/shared/dto.js';
import { useLocale } from '../../../test/locale';
import DrinkSoonBanner from './DrinkSoonBanner.svelte';

const bannerOf = (summary: DrinkSoonDTO) => render(DrinkSoonBanner, { props: { summary } }).body;

// FEAT-19: « Prête » is listed on the page « À boire » only.
describe('DrinkSoonBanner', () => {
    it('counts the ranks of FEAT-05 only, never the ready bottles', () => {
        useLocale('fr');
        const body = bannerOf({
            total: 2,
            counts: [{ rank: 'optimum_reached', count: 1 }],
            bottles: []
        });

        expect(body).toContain('1 à l’apogée');
        expect(body).not.toMatch(/prête/i);
    });

    it('is hidden when only ready bottles are listed', () => {
        useLocale('fr');
        expect(bannerOf({ total: 2, counts: [], bottles: [] })).not.toContain('À boire bientôt');
    });
});
