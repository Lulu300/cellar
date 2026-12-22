import { describe, expect, it } from 'vitest';
import { parsePageQuery, readAdminBottleQuery } from './bottle-list';

const columns = ['definition', 'purchaseDate', 'barcode'] as const;
const parse = (query: string) =>
    parsePageQuery(new URLSearchParams(query), columns, 'purchaseDate');

describe('parsePageQuery', () => {
    it('reads the sort, the direction, the page and the page size', () => {
        expect(parse('sort=barcode&dir=desc&page=3&perPage=25')).toEqual({
            sort: 'barcode',
            direction: 'desc',
            page: 3,
            perPage: 25
        });
    });

    it('gives the defaults for a missing query, a date sorting the newest first', () => {
        expect(parse('')).toEqual({
            sort: 'purchaseDate',
            direction: 'desc',
            page: 1,
            perPage: 50
        });
        expect(parse('sort=definition')).toMatchObject({ sort: 'definition', direction: 'asc' });
    });

    it('replaces each invalid value with its default rather than failing', () => {
        expect(parse('sort=notes&dir=up&page=-2&perPage=1000')).toEqual({
            sort: 'purchaseDate',
            direction: 'desc',
            page: 1,
            perPage: 50
        });
        expect(parse('page=1.5&perPage=abc')).toMatchObject({ page: 1, perPage: 50 });
        expect(parse('page=1e30')).toMatchObject({ page: 1 });
    });

    it('accepts only the columns that the table shows', () => {
        // availability is a column of another table
        expect(parse('sort=availability').sort).toBe('purchaseDate');
    });

    it('gives the default sort its own direction when the column asked is not shown', () => {
        // The consumption date of the history, kept in the URL on a list that has no such column
        expect(parse('sort=consumedDate&dir=asc')).toMatchObject({
            sort: 'purchaseDate',
            direction: 'desc'
        });
    });
});

describe('readAdminBottleQuery', () => {
    const read = (query: string) => readAdminBottleQuery(new URLSearchParams(query));

    it('reads the search, the filters and the page', () => {
        expect(
            read('search=Ch%C3%A2teau&format=f1&vintage=2015&availability=consumed&page=3')
        ).toEqual({
            query: { search: 'Château', format: 'f1', vintage: '2015', availability: 'consumed' },
            page: 3
        });
    });

    it('replaces each missing or invalid value with its default rather than failing', () => {
        const all = { search: '', format: '', vintage: '', availability: '' };
        expect(read('')).toEqual({ query: all, page: 1 });
        for (const vintage of ['', 'old', '2015.5', '02015', ' 2015', '1e3', 'NaN', '1e30']) {
            expect(read(`vintage=${vintage}&availability=drunk&page=-1`), vintage).toEqual({
                query: all,
                page: 1
            });
        }
    });
});
