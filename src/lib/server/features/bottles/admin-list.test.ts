import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '#lib/server/db/index.js';
import { wineBottles, wineDefinitions, wineFormats } from '#lib/server/db/schema.js';
import { anyHolds } from '#lib/shared/names.js';
import {
    EMPTY_ADMIN_BOTTLE_QUERY,
    type AdminBottleQuery
} from '#lib/shared/schemas/bottle-list.js';
import { insertBottles, insertProducer, insertWineDefinition } from '../../../../test/wine';
import { deleteWineBottle, listAdminBottlePage, listBottlesForAdmin } from './service';

const PER_PAGE = 10;
let margaux: string;

beforeAll(async () => {
    margaux = await insertWineDefinition();
    const producerId = await insertProducer('Émile Lefèvre');
    const wine = { appellationId: 'mgx', typeId: 'still', colorId: 'red' };
    await db.insert(wineDefinitions).values([
        { id: 'yquem', name: 'Château d’Yquem', ...wine },
        { id: 'cuvee', name: 'Cuvée 2015', producerId, ...wine }
    ]);
    await db.insert(wineFormats).values({ id: 'magnum', name: 'Magnum' });
});

beforeEach(async () => {
    await db.delete(wineBottles);
});

const ids = (bottles: { id: string }[]) => bottles.map(({ id }) => id);
const page = (query: Partial<AdminBottleQuery> = {}, number = 1) =>
    listAdminBottlePage({ ...EMPTY_ADMIN_BOTTLE_QUERY, ...query }, number);

/** The ids of every page, one after the other. */
function allPages(query: Partial<AdminBottleQuery>) {
    const { total } = page(query);
    const pages = Math.max(1, Math.ceil(total / PER_PAGE));
    return Array.from({ length: pages }, (_, i) => ids(page(query, i + 1).items)).flat();
}

/** 60 bottles of three wines, in batches of four created at the same second. */
async function insertCellar() {
    const wines = [margaux, 'yquem', 'cuvee'];
    const statuses = ['available', 'consumed', 'out_of_cellar'] as const;
    const rows = Array.from({ length: 60 }, (_, i) => ({
        id: `b${(i * 37) % 60}`,
        definitionId: wines[i % 3],
        vintage: i % 7 === 0 ? null : 2010 + (i % 6),
        formatId: i % 5 === 0 ? 'magnum' : 'bottle',
        barcode: i % 4 === 0 ? null : `${i % 2 ? 'Étiq' : 'CEL'}-${2000 + i}`,
        availability: statuses[Math.floor(i / 2) % 3],
        createdAt: new Date(Date.UTC(2020, 0, 1 + ((Math.floor(i / 4) * 7) % 15)))
    }));
    await insertBottles(margaux, rows);
    // The newest first; bottles created at the same second in the order they were added.
    return ids(rows.toSorted((a, b) => Number(b.createdAt) - Number(a.createdAt)));
}

describe('listAdminBottlePage', () => {
    it('gives, over its pages, what the search and filters found in the whole list', async () => {
        const order = await insertCellar();
        const bottles = new Map(listBottlesForAdmin().map((bottle) => [bottle.id, bottle]));
        const queries: Partial<AdminBottleQuery>[] = [
            {},
            ...['chateau', ' CHÂTEAU ', "d'yquem", 'lefevre', 'emile', 'bordeaux', 'FRANCE'].map(
                (search) => ({ search })
            ),
            // In a vintage, a barcode and the name of a wine; in accented barcodes; nowhere
            ...['2015', '01', 'etiq-20', 'cel', 'zzz', '%', '_', '   '].map((search) => ({
                search
            })),
            { format: 'magnum' },
            { vintage: '2012' },
            { availability: 'consumed' },
            { availability: 'out_of_cellar' },
            { search: 'chateau', format: 'bottle', vintage: '2011', availability: 'available' },
            { format: 'unknown' }
        ];

        for (const query of queries) {
            const { search, format, vintage, availability } = {
                ...EMPTY_ADMIN_BOTTLE_QUERY,
                ...query
            };
            const expected = order.filter((id) => {
                const bottle = bottles.get(id)!;
                return (
                    anyHolds(
                        [
                            bottle.wineName,
                            bottle.producer,
                            bottle.vintage?.toString(),
                            bottle.appellationName,
                            bottle.regionName,
                            bottle.countryName,
                            bottle.barcode
                        ],
                        search
                    ) &&
                    (!format || bottle.formatId === format) &&
                    (!vintage || bottle.vintage?.toString() === vintage) &&
                    (!availability || bottle.availability === availability)
                );
            });

            expect(allPages(query), JSON.stringify(query)).toEqual(expected);
            expect(page(query)).toMatchObject({ total: expected.length, totalBottles: 60 });
        }
    });

    it('sends one page of bottles, with only what the table shows', async () => {
        await insertCellar();

        const { items, vintages } = page({ search: 'cuvee' }, 2);

        expect(items).toHaveLength(PER_PAGE);
        expect(Object.keys(items[0]).sort()).toEqual([
            'appellationName',
            'availability',
            'barcode',
            'countryName',
            'formatName',
            'id',
            'originName',
            'producer',
            'regionName',
            'storageCaseName',
            'vintage',
            'wineName'
        ]);
        expect(items[0]).toMatchObject({ wineName: 'Cuvée 2015', producer: 'Émile Lefèvre' });
        // Every vintage, whatever the search leaves
        expect(vintages).toEqual([2015, 2014, 2013, 2012, 2011, 2010]);
    });

    it('gives the last page left once a deletion empties the last one', async () => {
        await insertBottles(
            margaux,
            Array.from({ length: PER_PAGE + 1 }, (_, i) => ({ id: `b${i}` }))
        );
        const last = page({}, 2);
        expect(ids(last.items)).toEqual(['b10']);

        deleteWineBottle('b10');

        expect(page({}, 2)).toMatchObject({ page: 1, total: PER_PAGE });
        expect(page({}, 2).items).toHaveLength(PER_PAGE);
        expect(page({ search: 'margaux' }, 99)).toMatchObject({ page: 1, total: PER_PAGE });
    });

    it('gives one empty page of an empty cellar', () => {
        expect(page()).toEqual({ items: [], page: 1, total: 0, totalBottles: 0, vintages: [] });
    });
});
