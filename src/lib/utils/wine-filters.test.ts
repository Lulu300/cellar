import { describe, expect, it } from 'vitest';
import {
    filterWines,
    matchesBottleCount,
    matchingBottles,
    emptyWineFilters,
    readWineListQuery,
    wineListParams
} from './wine-filters';

const owned = (vintage: number | null, originId = 'cellar-shop') => ({
    availability: 'available',
    vintage,
    origin: { id: originId }
});
const consumed = (vintage: number | null, originId = 'cellar-shop') => ({
    ...owned(vintage, originId),
    availability: 'consumed'
});

describe('the filters of the wine list', () => {
    const matches = (bottles: ReturnType<typeof owned>[], query: string) =>
        matchingBottles(bottles, readWineListQuery(new URLSearchParams(query)))?.length ?? null;

    it('match a vintage only on a bottle still owned', () => {
        const bottles = [owned(2015), consumed(2010)];
        expect(matches(bottles, 'vintage=range&from=2014&to=2016')).toBe(1);
        expect(matches(bottles, 'vintage=range&from=2009&to=2011')).toBe(0);
        expect(matches([owned(2015), consumed(null)], 'vintage=no_vintage')).toBe(0);
    });

    it('leave an open range bound open', () => {
        expect(matches([owned(2015)], 'vintage=range&to=2016')).toBe(1);
        expect(matches([owned(2015)], 'vintage=range&from=2016')).toBe(0);
        expect(matches([owned(null)], 'vintage=range')).toBeNull();
        expect(matches([], 'vintage=range')).toBeNull();
    });

    it('match an origin on any bottle still owned, not only the first one', () => {
        const bottles = [owned(2015, 'market'), owned(2016, 'auction'), consumed(2017, 'gift')];
        expect(matches(bottles, 'origin=auction')).toBe(1);
        expect(matches(bottles, 'origin=gift')).toBe(0);
    });

    it('count only the bottles still owned', () => {
        const bottles = [owned(2015), consumed(2010), consumed(2011)];
        expect(matchesBottleCount(bottles, 'exact', 1)).toBe(true);
        expect(matchesBottleCount(bottles, 'at_least', 2)).toBe(false);
        expect(matchesBottleCount([consumed(2010)], 'none', 0)).toBe(true);
    });
});

describe('the URL of the wine list', () => {
    it('gives each missing or invalid value its default', () => {
        const query = readWineListQuery(
            new URLSearchParams('search=Bug04&region=r1&sort=nowhere&dir=up&vintage=old&view=grid')
        );
        expect(query).toMatchObject({ search: 'Bug04', region: 'r1', vintage: '', count: '1' });
        expect(query).toMatchObject({ sort: 'name', dir: 'asc', view: '' });
        expect(
            readWineListQuery(new URLSearchParams('sort=price&dir=desc&view=list'))
        ).toMatchObject({ sort: 'price', dir: 'desc', view: 'list' });
    });

    it('bounds pagination and keeps a page only for a change of view', () => {
        expect(readWineListQuery(new URLSearchParams('page=-2&perPage=50000'))).toMatchObject({
            page: 1,
            perPage: 50
        });
        expect(readWineListQuery(new URLSearchParams('page=3&perPage=25'))).toMatchObject({
            page: 3,
            perPage: 25
        });
        expect(wineListParams({ view: 'list' })).toEqual({ view: 'list' });
        expect(wineListParams({ search: 'rouge' })).toEqual({ search: 'rouge', page: null });
    });

    it('clears every filter and returns to page one without changing the sort, view or page size', () => {
        const params = wineListParams(emptyWineFilters);
        expect(params).toMatchObject({
            search: null,
            origin: null,
            vintage: null,
            from: null,
            to: null,
            bottles: null,
            count: null,
            valuation: null,
            page: null
        });
        for (const key of ['view', 'sort', 'dir', 'perPage'])
            expect(params).not.toHaveProperty(key);
    });

    it('leaves out of the URL a value back to its default', () => {
        expect(wineListParams({ search: 'Bug04', type: '', sort: 'name', dir: 'desc' })).toEqual({
            search: 'Bug04',
            page: null,
            type: null,
            sort: null,
            dir: 'desc'
        });
    });
});

describe('filterWines', () => {
    const wine = (id: string, regionId: string, countryId: string, fields = {}) => ({
        definition: {
            id,
            name: `Wine ${id}`,
            producer: null,
            appellationName: 'Somewhere',
            typeId: 'still',
            colorId: 'red',
            appellation: { regionId, region: { countryId } },
            ...fields
        },
        bottles: [owned(2015)]
    });
    // Two regions of the same name, Bourgogne, in two countries
    const wines = [wine('french', 'bourgogne-fr', 'fr'), wine('other', 'bourgogne-xx', 'xx')];
    const ids = (query: string) =>
        filterWines(wines, readWineListQuery(new URLSearchParams(query))).map(
            (shown) => shown.definition.id
        );

    it('tells apart two regions of the same name, and their countries, by their ids', () => {
        expect(ids('region=bourgogne-fr')).toEqual(['french']);
        expect(ids('region=bourgogne-xx')).toEqual(['other']);
        expect(ids('country=xx')).toEqual(['other']);
        expect(ids('')).toEqual(['french', 'other']);
    });

    it('searches the name, the producer and the appellation, capitals and accents aside', () => {
        const searched = [
            wine('a', 'r', 'c', { name: 'Bug04 Wine' }),
            wine('b', 'r', 'c', { producer: 'Maison BUG04' }),
            wine('c', 'r', 'c'),
            wine('d', 'r', 'c', { name: 'Château Bug04' }),
            wine('e', 'r', 'c', { appellationName: 'Côte-Rôtie' })
        ];
        const found = (search: string) =>
            filterWines(searched, readWineListQuery(new URLSearchParams({ search }))).map(
                (shown) => shown.definition.id
            );
        expect(found('bug04 ')).toEqual(['a', 'b', 'd']);
        // UI-38
        expect(found('chateau')).toEqual(['d']);
        expect(found('cote-rotie')).toEqual(['e']);
    });

    it('requires the same owned bottle to match the origin and the vintage', () => {
        const bottles = [owned(2018), owned(2022, 'fair'), consumed(2022)];
        const find = (origin: string) =>
            filterWines(
                [{ ...wines[0], bottles }],
                readWineListQuery(new URLSearchParams({ origin, vintage: 'range', from: '2022' }))
            );

        expect(find('cellar-shop')).toEqual([]);
        expect(find('fair')).toMatchObject([{ matchCount: 1, bottles }]);
    });

    it('keeps the count filter on the whole wine when only one bottle matches', () => {
        const bottles = [owned(null), owned(2022)];
        const [result] = filterWines(
            [{ ...wines[0], bottles }],
            readWineListQuery(new URLSearchParams('vintage=no_vintage&bottles=exact&count=2'))
        );
        expect(result).toMatchObject({ matchCount: 1, bottles });
    });

    it('finds only bottles in the cellar with neither price, keeping zero as a price', () => {
        const bottles = [
            { ...owned(2018), purchasePrice: null, currentValue: null },
            { ...owned(2022), purchasePrice: 0, currentValue: null },
            { ...owned(2022), purchasePrice: null, currentValue: 0 },
            {
                ...owned(2022),
                availability: 'out_of_cellar',
                purchasePrice: null,
                currentValue: null
            }
        ];
        const find = (params: string) =>
            filterWines(
                [{ ...wines[0], bottles }],
                readWineListQuery(new URLSearchParams('valuation=missing' + params))
            );
        expect(find('')).toMatchObject([{ matchCount: 1, bottles }]);
        expect(find('&vintage=range&from=2022')).toEqual([]);
    });

    it('combines the filters', () => {
        expect(ids('country=fr&type=still&bottles=exact&count=1')).toEqual(['french']);
        expect(ids('country=fr&vintage=range&from=2016')).toEqual([]);
    });
});
