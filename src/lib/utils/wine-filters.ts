import { BottleAvailability } from '#lib/shared/bottle-availability.js';
import { parsePagination, pickEnum, type SortDirection } from '#lib/shared/schemas/bottle-list.js';
import { anyHolds } from '#lib/shared/names.js';
import { changedParams } from '#lib/utils/pagination.js';
import { ownedBottles, WINE_GROUP_SORT_KEYS } from '#lib/utils/wine-group-sort.js';

/** The fields of a bottle that the filters of the wine list read. */
interface FilterBottle {
    availability?: string | null;
    vintage?: number | null;
    purchasePrice?: number | null;
    currentValue?: number | null;
    origin?: { id: string } | null;
}

// Like the card, which counts, dates and prices only the bottles still owned, each filter reads
// only those. The wine list already loads only those; GET /api/wines keeps the consumed ones.

const BOTTLE_COUNT_MODES = ['', 'none', 'exact', 'at_least', 'less_than'] as const;
export type BottleCountMode = (typeof BOTTLE_COUNT_MODES)[number];

const WINE_LIST_VIEWS = ['cards', 'list'] as const;
export type WineListView = (typeof WINE_LIST_VIEWS)[number];

const VINTAGE_MODES = ['', 'no_vintage', 'range'] as const;
export type VintageMode = (typeof VINTAGE_MODES)[number];

/** Whether the number of bottles still owned passes the bottle-count filter. */
export function matchesBottleCount(
    bottles: FilterBottle[],
    mode: BottleCountMode,
    count: number
): boolean {
    const owned = ownedBottles(bottles).length;
    switch (mode) {
        case 'none':
            return owned === 0;
        case 'exact':
            return owned === count;
        case 'at_least':
            return owned >= count;
        case 'less_than':
            return owned < count;
        default:
            return true;
    }
}

/**
 * The search, filters, sort and view of the wine list, as its URL holds them
 * (`?search=&region=&sort=` and so on): a missing or invalid value gives its default, so that any
 * URL shows the list. The references are ids, so that two regions of the same name in two
 * countries stay apart. Without a view chosen on the page (''), the preference gives it.
 */
const VALUATIONS = ['', 'missing'] as const;
const DIRECTIONS = ['asc', 'desc'] as const;
const VIEWS = ['', ...WINE_LIST_VIEWS] as const;

export type WineFilters = {
    search: string;
    type: string;
    color: string;
    region: string;
    country: string;
    origin: string;
    valuation: (typeof VALUATIONS)[number];
    vintage: VintageMode;
    from: string;
    to: string;
    bottles: BottleCountMode;
    count: string;
};

export type WineListQuery = WineFilters & {
    sort: (typeof WINE_GROUP_SORT_KEYS)[number];
    dir: SortDirection;
    view: (typeof VIEWS)[number];
};

export const emptyWineFilters: WineFilters = {
    search: '',
    type: '',
    color: '',
    region: '',
    country: '',
    origin: '',
    valuation: '',
    vintage: '',
    from: '',
    to: '',
    bottles: '',
    count: '1'
};

const DEFAULT_QUERY: WineListQuery = {
    ...emptyWineFilters,
    sort: 'name',
    dir: 'asc',
    view: ''
};

export function readWineListQuery(params: Iterable<[string, string]>) {
    const entries = Object.fromEntries(params);
    return {
        search: entries.search ?? '',
        type: entries.type ?? '',
        color: entries.color ?? '',
        region: entries.region ?? '',
        country: entries.country ?? '',
        origin: entries.origin ?? '',
        valuation: pickEnum(entries.valuation, VALUATIONS, ''),
        vintage: pickEnum(entries.vintage, VINTAGE_MODES, ''),
        from: entries.from ?? '',
        to: entries.to ?? '',
        bottles: pickEnum(entries.bottles, BOTTLE_COUNT_MODES, ''),
        count: entries.count ?? '1',
        sort: pickEnum(entries.sort, WINE_GROUP_SORT_KEYS, 'name'),
        dir: pickEnum(entries.dir, DIRECTIONS, 'asc'),
        view: pickEnum(entries.view, VIEWS, ''),
        ...parsePagination(entries)
    };
}

/** The URL parameters of these changes: a value back to its default leaves the URL. */
export function wineListParams(changes: Partial<WineListQuery>) {
    const params = changedParams(changes, DEFAULT_QUERY);
    // A view change shows the same rows. A new search or sort starts at the top.
    if (Object.keys(params).some((key) => key !== 'view')) params.page = null;
    return params;
}

/** The fields of a wine that the filters of the wine list read. */
interface FilterWine {
    definition: {
        name: string;
        producer: string | null;
        appellationName: string;
        typeId: string;
        colorId: string;
        appellation: { regionId: string; region: { countryId: string } | null } | null;
    };
    bottles: FilterBottle[];
}

/** Null leaves every wine eligible, including those with no bottles. Otherwise each
 * matching bottle must pass every condition, even in a wine with several vintages.
 */
export function matchingBottles<B extends FilterBottle>(
    bottles: B[],
    query: WineFilters
): B[] | null {
    const from = query.vintage === 'range' ? parseInt(query.from, 10) || null : null;
    const to = query.vintage === 'range' ? parseInt(query.to, 10) || null : null;
    if (
        !query.origin &&
        !query.valuation &&
        query.vintage !== 'no_vintage' &&
        from === null &&
        to === null
    )
        return null;

    return ownedBottles(bottles).filter(
        ({ origin, vintage, availability, purchasePrice, currentValue }) => {
            if (
                query.valuation === 'missing' &&
                (availability !== BottleAvailability.AVAILABLE ||
                    purchasePrice != null ||
                    currentValue != null)
            )
                return false;
            if (query.origin && origin?.id !== query.origin) return false;
            if (query.vintage === 'no_vintage') return vintage == null;
            return (
                (from === null || (vintage != null && vintage >= from)) &&
                (to === null || (vintage != null && vintage <= to))
            );
        }
    );
}

/** Keep all bottles for the count filter, sorting, facts and details of the wine. */
export function filterWines<W extends FilterWine>(wines: W[], query: WineFilters) {
    const count = parseInt(query.count, 10) || 0;

    return wines.flatMap((group) => {
        const { definition: wine, bottles } = group;
        if (
            !anyHolds([wine.name, wine.producer, wine.appellationName], query.search) ||
            (query.type && wine.typeId !== query.type) ||
            (query.color && wine.colorId !== query.color) ||
            (query.region && wine.appellation?.regionId !== query.region) ||
            (query.country && wine.appellation?.region?.countryId !== query.country) ||
            (query.bottles && !matchesBottleCount(bottles, query.bottles, count))
        )
            return [];

        const matchCount = matchingBottles(bottles, query)?.length ?? null;
        return matchCount === 0 ? [] : [{ ...group, matchCount }];
    });
}
