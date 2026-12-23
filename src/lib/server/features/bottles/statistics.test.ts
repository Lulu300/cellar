import { ne } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '#lib/server/db/index.js';
import {
    appellations,
    countries,
    regions,
    wineBottles,
    wineDefinitions,
    type NewWineBottle
} from '#lib/server/db/schema.js';
import { BottleAvailability } from '#lib/shared/bottle-availability.js';
import { insertBottles, insertProducer, insertWineDefinition } from '../../../../test/wine';
import { countWineShortages, getStatistics, getWineShortages } from './service';

const { AVAILABLE, OUT_OF_CELLAR, CONSUMED } = BottleAvailability;
const now = new Date();
const timestamps = { createdAt: now, updatedAt: now };

let margaux: string;

beforeAll(async () => {
    // France, Bordeaux and Margaux, then a Bourgogne in France and another in Switzerland
    margaux = await insertWineDefinition();
    await db.insert(countries).values({ id: 'ch', name: 'Switzerland', ...timestamps });
    await db.insert(regions).values([
        { id: 'bourgogne-fr', name: 'Bourgogne', countryId: 'fr', ...timestamps },
        { id: 'bourgogne-ch', name: 'Bourgogne', countryId: 'ch', ...timestamps }
    ]);
    await db.insert(appellations).values([
        { id: 'beaune', name: 'Beaune', regionId: 'bourgogne-fr', ...timestamps },
        { id: 'vaud', name: 'Vaud', regionId: 'bourgogne-ch', ...timestamps }
    ]);
});

beforeEach(async () => {
    await db.delete(wineBottles);
    await db.delete(wineDefinitions).where(ne(wineDefinitions.id, margaux));
});

/** Inserts a wine of Margaux with `fields` set; returns its id. */
async function addWine(id: string, fields: Partial<typeof wineDefinitions.$inferInsert> = {}) {
    await db.insert(wineDefinitions).values({
        id,
        name: id,
        appellationId: 'mgx',
        typeId: 'still',
        colorId: 'red',
        ...timestamps,
        ...fields
    });
    return id;
}

/** Inserts `count` bottles of `definitionId`, each with `fields`. */
function addBottles(definitionId: string, count: number, fields: Partial<NewWineBottle> = {}) {
    return insertBottles(
        definitionId,
        Array.from({ length: count }, () => ({ ...fields }))
    );
}

describe('getWineShortages', () => {
    it('counts only the available bottles against the target', async () => {
        const wine = await addWine('short', { targetQuantity: 3 });
        await addBottles(wine, 1, { availability: AVAILABLE });
        await addBottles(wine, 1, { availability: OUT_OF_CELLAR });
        await addBottles(wine, 1, { availability: CONSUMED });

        const shortages = await getWineShortages();
        expect(countWineShortages()).toBe(shortages.length);
        expect(shortages).toEqual([
            expect.objectContaining({
                id: 'short',
                currentCount: 1,
                totalCount: 3,
                shortage: 2,
                shortagePercentage: 67,
                fulfillmentPercentage: 33
            })
        ]);
    });

    it('lists a wine without bottles with its whole target, and never one without a target', async () => {
        await addWine('empty', { targetQuantity: 2 });
        await addWine('no target', { targetQuantity: null });
        await addWine('zero target', { targetQuantity: 0 });
        await addBottles(await addWine('enough', { targetQuantity: 1 }), 1);

        const shortages = await getWineShortages();
        expect(countWineShortages()).toBe(shortages.length);
        expect(shortages).toEqual([
            expect.objectContaining({
                id: 'empty',
                currentCount: 0,
                shortage: 2,
                shortagePercentage: 100,
                fulfillmentPercentage: 0
            })
        ]);
    });

    it('puts the largest shortage first, then sorts by name', async () => {
        // The ids go the other way round from the names.
        await addWine('a', { name: 'Zeta', targetQuantity: 2 });
        await addWine('b', { name: 'alpha', targetQuantity: 2 });
        await addWine('c', { name: 'Échezeaux', targetQuantity: 5 });

        const names = (await getWineShortages()).map((wine) => wine.name);

        expect(countWineShortages()).toBe(names.length);
        expect(names).toEqual(['Échezeaux', 'alpha', 'Zeta']);
    });
});

describe('getStatistics', () => {
    it('counts only the available bottles, except by status', async () => {
        await addBottles(margaux, 2, { availability: AVAILABLE, vintage: 2015 });
        await addBottles(margaux, 1, { availability: OUT_OF_CELLAR, vintage: 2015 });
        await addBottles(margaux, 3, { availability: CONSUMED, vintage: 2015 });

        const stats = await getStatistics();

        expect(stats.winesByType).toEqual([{ type: 'Still', count: 2 }]);
        expect(stats.winesByCountry).toEqual([{ country: 'France', count: 2 }]);
        expect(stats.winesByVintage).toEqual([{ vintage: 2015, count: 2 }]);
        expect(stats.bottlesByAvailability).toEqual(
            expect.arrayContaining([
                { availability: AVAILABLE, count: 2 },
                { availability: OUT_OF_CELLAR, count: 1 },
                { availability: CONSUMED, count: 3 }
            ])
        );
        expect(stats.totalStats).toEqual({
            totalDefinitions: 1,
            totalBottles: 2,
            totalConsumed: 3,
            totalOutOfCellar: 1
        });
    });

    it('leaves the bottles without a vintage out of the vintages and decades', async () => {
        await addBottles(margaux, 1, { vintage: null });
        await addBottles(margaux, 2, { vintage: 2012 });
        await addBottles(margaux, 1, { vintage: 2019 });
        await addBottles(margaux, 1, { vintage: 1998 });

        const stats = await getStatistics();

        expect(stats.winesByVintage).toEqual([
            { vintage: 1998, count: 1 },
            { vintage: 2012, count: 2 },
            { vintage: 2019, count: 1 }
        ]);
        expect(stats.winesByDecade).toEqual([
            { decade: 1990, count: 1 },
            { decade: 2010, count: 3 }
        ]);
    });

    it('counts wine definitions with zero bottles in totalStats', async () => {
        await addWine('empty-wine');

        const stats = await getStatistics();

        expect(stats.totalStats).toEqual({
            totalDefinitions: 2,
            totalBottles: 0,
            totalConsumed: 0,
            totalOutOfCellar: 0
        });
    });

    it('gives no average price when no bottle has one', async () => {
        await addBottles(margaux, 2, { purchasePrice: null, currentValue: null });

        const { valueStats } = await getStatistics();

        expect(valueStats).toMatchObject({
            totalPurchaseValue: 0,
            totalCurrentValue: 0,
            totalHybridValue: 0,
            unpricedCount: 2,
            avgPurchasePrice: null,
            avgCurrentValue: null
        });
    });

    it('counts as priced a bottle that has only a current value', async () => {
        await addBottles(margaux, 1, { purchasePrice: null, currentValue: 30 });

        expect((await getStatistics()).valueStats).toMatchObject({
            totalHybridValue: 30,
            currentValueCount: 1,
            purchasePriceOnlyCount: 0,
            unpricedCount: 0
        });
    });

    it('takes the 10 countries and the 10 regions with the most bottles, the most first', async () => {
        for (let i = 1; i <= 11; i++) {
            const place = { id: `place-${i}`, ...timestamps };
            await db.insert(countries).values({ ...place, name: `Country ${i}` });
            await db.insert(regions).values({ ...place, name: `Region ${i}`, countryId: place.id });
            await db.insert(appellations).values({ ...place, name: `A ${i}`, regionId: place.id });
            await addBottles(await addWine(`wine ${i}`, { appellationId: place.id }), i);
        }

        const { winesByCountry, winesByRegion } = await getStatistics();

        const largest = Array.from({ length: 10 }, (_, i) => 11 - i);
        expect(winesByCountry).toEqual(largest.map((i) => ({ country: `Country ${i}`, count: i })));
        expect(winesByRegion).toEqual(
            largest.map((i) => ({
                id: `place-${i}`,
                region: `Region ${i}`,
                country: `Country ${i}`,
                count: i
            }))
        );
    });

    it('keeps apart two regions of the same name in two countries', async () => {
        await addBottles(await addWine('beaune', { appellationId: 'beaune' }), 3);
        await addBottles(await addWine('vaud', { appellationId: 'vaud' }), 1);

        const { winesByRegion } = await getStatistics();

        expect(winesByRegion).toEqual([
            { id: 'bourgogne-fr', region: 'Bourgogne', country: 'France', count: 3 },
            { id: 'bourgogne-ch', region: 'Bourgogne', country: 'Switzerland', count: 1 }
        ]);
    });

    it('takes the 10 largest producers after leaving out the wines without one', async () => {
        // The wines without a producer have the most bottles.
        await addBottles(margaux, 20);
        const ids: string[] = [];
        for (let i = 1; i <= 11; i++) {
            const producerId = await insertProducer(`Producer ${i}`);
            ids[i] = producerId;
            await addBottles(await addWine(`wine ${i}`, { producerId }), i);
        }

        const { topProducers } = await getStatistics();

        expect(topProducers).toEqual(
            Array.from({ length: 10 }, (_, i) => 11 - i).map((i) => ({
                producerId: ids[i],
                producer: `Producer ${i}`,
                count: i
            }))
        );
    });
});
