import { render } from 'svelte/server';
import { describe, expect, it, vi } from 'vitest';
import { readWineListQuery } from '#lib/utils/wine-filters.js';
import { useLocale } from '../../../test/locale';
import WineFilters from './WineFilters.svelte';

vi.mock('$app/state', () => ({
    page: {
        data: {
            references: {
                wineTypes: [],
                wineColors: [],
                regions: [],
                countries: [],
                origins: [{ id: 'fair', name: 'Salon' }]
            }
        }
    }
}));

function renderFilters(params: string) {
    useLocale('fr');
    const query = readWineListQuery(new URLSearchParams(params));
    return render(WineFilters, { props: { query, onChange: () => {} } }).body;
}

describe('WineFilters', () => {
    it('names the number field of the bottle count filter after its mode', () => {
        const body = renderFilters('bottles=at_least&count=3');
        const field = body.match(/<input[^>]*type="number"[^>]*>/)?.[0];
        expect(field).toContain('aria-label="Au moins ce nombre de bouteilles"');
    });

    it('exposes each active filter even with the controls folded, without counting sort and view', () => {
        const body = renderFilters(
            'search=Clos&origin=fair&vintage=range&from=2022&to=2023&view=list&dir=desc'
        );
        expect(body).toContain('Filtres (3)');
        expect(body).toContain('Retirer le filtre « Origine : Salon »');
        expect(body).toContain('Retirer le filtre « Millésime : 2022 – 2023 »');
        expect(body).toContain('Tout effacer');
        expect(renderFilters('valuation=missing')).toContain(
            'Retirer le filtre « En cave sans prix »'
        );
        expect(renderFilters('sort=bottles&view=list')).not.toContain('Tout effacer');
    });
});
