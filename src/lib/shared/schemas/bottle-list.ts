import { BottleAvailability } from '#lib/shared/bottle-availability.js';

/** The columns that the bottle tables sort on. */
export type BottleSortColumn =
    | 'definition'
    | 'location'
    | 'origin'
    | 'availability'
    | 'format'
    | 'barcode'
    | 'purchasePrice'
    | 'purchaseDate'
    | 'consumedDate';
export type SortDirection = 'asc' | 'desc';

/** The numbers of bottles that a page of a bottle table can show. */
export const PAGE_SIZES = [25, 50, 75, 100] as const;
const DEFAULT_PAGE_SIZE = 50;

/** The query of a URL, as `URL.searchParams` and the page state of SvelteKit give it. */
export type QueryParams = Pick<URLSearchParams, 'get'> & Iterable<[string, string]>;

/** Returns `raw` when it is one of `allowed`, or `fallback` otherwise. */
export function pickEnum<T extends string>(
    raw: string | undefined,
    allowed: readonly T[],
    fallback: T
): T {
    return raw !== undefined && (allowed as readonly string[]).includes(raw)
        ? (raw as T)
        : fallback;
}

/** Shared by the wine list and the bottle tables. */
export function parsePagination(entries: Record<string, string | undefined>): {
    page: number;
    perPage: number;
} {
    const rawPage = entries.page;
    const parsedPage = rawPage !== undefined && rawPage.trim() !== '' ? Number(rawPage) : NaN;
    const page = Number.isSafeInteger(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

    const rawPerPage = entries.perPage;
    const parsedPerPage =
        rawPerPage !== undefined && rawPerPage.trim() !== '' ? Number(rawPerPage) : NaN;
    const perPage = (PAGE_SIZES as readonly number[]).includes(parsedPerPage)
        ? parsedPerPage
        : DEFAULT_PAGE_SIZE;

    return { page, perPage };
}

/** A date sorts the newest first, any other column from its lowest value. */
export function defaultDirection(column: string): SortDirection {
    return column === 'purchaseDate' || column === 'consumedDate' ? 'desc' : 'asc';
}

/**
 * Reads the sort, page and page size of a table, such as a bottle table, from its URL:
 * `?sort=&dir=&page=&perPage=`.
 * A missing or invalid value gives its default, so that any URL shows a page rather than an
 * error. Only `columns`, those the table shows, are accepted for the sort; the direction asked
 * goes with the column asked, so the default sort takes its own direction, also when the URL gives
 * `dir` without `sort`.
 */
export function parsePageQuery<Column extends string>(
    params: QueryParams,
    columns: readonly [Column, ...Column[]],
    defaultSort: Column
) {
    const entries = Object.fromEntries(params);
    const sort = pickEnum(entries.sort, columns, defaultSort);
    const dir =
        entries.dir === 'asc' || entries.dir === 'desc'
            ? (entries.dir as SortDirection)
            : undefined;
    const { page, perPage } = parsePagination(entries);
    const direction = (params.get('sort') === sort && dir) || defaultDirection(sort);
    return { sort, direction, page, perPage };
}

/** The search and filters of the admin table of bottles, each empty for every bottle. */
export type AdminBottleQuery = {
    search: string;
    /** The id of a format. */
    format: string;
    vintage: string;
    availability: '' | BottleAvailability;
};

export const EMPTY_ADMIN_BOTTLE_QUERY: AdminBottleQuery = {
    search: '',
    format: '',
    vintage: '',
    availability: ''
};

const ADMIN_AVAILABILITIES = ['', ...Object.values(BottleAvailability)] as const;

/**
 * Reads the search, filters and page of the admin table of bottles from its URL:
 * `?search=&format=<id>&vintage=2015&availability=consumed&page=2`. A missing or invalid value
 * gives its default.
 */
export function readAdminBottleQuery(params: QueryParams) {
    const entries = Object.fromEntries(params);
    const vintage = Number(entries.vintage);
    const query: AdminBottleQuery = {
        search: entries.search ?? '',
        format: entries.format ?? '',
        vintage:
            Number.isSafeInteger(vintage) && String(vintage) === entries.vintage
                ? entries.vintage
                : '',
        availability: pickEnum(entries.availability, ADMIN_AVAILABILITIES, '')
    };
    return { query, page: parsePagination(entries).page };
}
