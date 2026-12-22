import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    EMPTY_ADMIN_BOTTLE_QUERY,
    type AdminBottleQuery
} from '#lib/shared/schemas/bottle-list.js';
import { BottleCollection } from './bottle-collection.svelte';

const showTablePage = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('#lib/utils/table-navigation.js', () => ({ showTablePage }));
vi.mock('$app/navigation', () => ({ invalidate: () => Promise.resolve() }));

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
    showTablePage.mockClear();
});

const queryOf = (changes: Partial<AdminBottleQuery> = {}) => ({
    ...EMPTY_ADMIN_BOTTLE_QUERY,
    ...changes
});

function collection(changes: Partial<AdminBottleQuery> = {}, total = 25) {
    const data = {
        query: queryOf(changes),
        items: [{ id: 'a' }],
        page: 2,
        total,
        totalBottles: 25
    };
    return new BottleCollection(() => data);
}

const noParams = { search: null, format: null, vintage: null, availability: null, page: null };

describe('BottleCollection', () => {
    it('shows the page that the server gives', () => {
        const list = collection({ search: 'château', vintage: '2015' }, 12);

        expect(list.query).toBe('château');
        expect(list.filters.vintage).toBe('2015');
        expect(list.paged).toEqual([{ id: 'a' }]);
        expect(list).toMatchObject({ page: 2, total: 12, isFiltered: true });
        expect(collection().isFiltered).toBe(false);
    });

    it('shows the typing at once, and searches from the first page once it pauses', () => {
        const list = collection({ vintage: '2015' });

        list.search('chat');
        list.search('château');

        expect(list.query).toBe('château');
        expect(showTablePage).not.toHaveBeenCalled();
        vi.runAllTimers();
        expect(showTablePage).toHaveBeenCalledExactlyOnceWith({
            ...noParams,
            search: 'château',
            vintage: '2015'
        });
    });

    it('keeps the search and filters on another page', () => {
        const list = collection({ search: 'château', availability: 'consumed' });

        list.page = 3;

        expect(showTablePage).toHaveBeenCalledExactlyOnceWith({
            ...noParams,
            search: 'château',
            availability: 'consumed',
            page: 3
        });
    });

    // The first navigation, overtaken by the second, never reaches the URL.
    it('loses no choice made before the page of the previous one arrives', () => {
        const list = collection();

        list.search('margaux');
        list.filter({ format: 'magnum' });
        expect(list.filters.format).toBe('magnum');
        vi.runAllTimers();
        list.filter({ availability: 'consumed' });

        expect(showTablePage).toHaveBeenLastCalledWith({
            ...noParams,
            search: 'margaux',
            format: 'magnum',
            availability: 'consumed'
        });
    });

    it('takes the query of a link to the page, and drops the typing not yet searched', () => {
        const list = collection({ search: 'margaux', format: 'magnum' });
        list.search('margaux 2015');

        list.follow(queryOf());
        vi.runAllTimers();

        expect(list.query).toBe('');
        expect(list.filters).toEqual(queryOf());
        expect(showTablePage).not.toHaveBeenCalled();
    });

    it('searches nothing once the page is left', () => {
        const list = collection();
        list.search('margaux');

        list.stop();
        vi.runAllTimers();

        expect(showTablePage).not.toHaveBeenCalled();
    });
});
