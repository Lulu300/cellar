import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '#lib/server/db/index.js';
import { origins, wineDefinitions, wineImages } from '#lib/server/db/schema.js';
import { createContainer } from '#lib/server/features/storage/service.js';
import { BottleAvailability } from '#lib/shared/bottle-availability.js';
import { barcodedBottles } from '#lib/components/barcode/bulk-barcode.js';
import { filterWines, readWineListQuery } from '#lib/utils/wine-filters.js';
import { insertBottles, insertProducer, insertWineDefinition } from '../../test/wine';
import type { PageServerData } from './$types';
import { load } from './+page.server';

const loadWines = async () =>
    (await load({ depends: () => {} } as Parameters<typeof load>[0])) as PageServerData;

describe('the load of /wines', () => {
    let wine: string;
    beforeAll(async () => {
        wine = await insertWineDefinition();
    });

    // Each field is sent once per wine: the forms load the others when they open.
    it('sends of a wine only what the list shows, searches, filters and sorts by', async () => {
        await db.insert(wineImages).values({ id: 'label', filename: 'Château 1.jpg' });
        await db
            .update(wineDefinitions)
            .set({
                producerId: await insertProducer('Château Margaux'),
                rating: 4,
                website: 'https://margaux.example',
                grapeVarieties: ['Merlot'],
                targetQuantity: 6,
                description: 'Violets and cedar',
                imageId: 'label'
            })
            .where(eq(wineDefinitions.id, wine));

        const [{ definition }] = (await loadWines()).wines;

        expect(definition).toEqual({
            id: wine,
            name: 'Château Margaux',
            producerId: expect.any(String),
            producer: 'Château Margaux',
            typeId: 'still',
            type: 'Still',
            colorId: 'red',
            color: 'Red',
            colorHex: '#9ca3af',
            classification: null,
            appellationName: 'Margaux',
            regionId: 'bdx',
            region: 'Bordeaux',
            countryId: 'fr',
            country: 'France',
            rating: 4,
            description: 'Violets and cedar',
            imageUrl: '/uploads/wines/Ch%C3%A2teau%201.jpg'
        });
        const found = (query: string) =>
            filterWines(
                [{ definition, bottles: [] }],
                readWineListQuery(new URLSearchParams(query))
            ).length;
        expect(found('region=bdx&country=fr&type=still&color=red&search=chateau')).toBe(1);
        expect(found('country=it')).toBe(0);
    });

    it('gives a replaced photo a new address, so that browsers load it again', async () => {
        await db.insert(wineImages).values({
            id: 'replaced',
            filename: 'replaced.jpg',
            createdAt: new Date('2026-01-01T00:00:00Z'),
            updatedAt: new Date('2026-01-01T00:00:05Z')
        });
        await db
            .update(wineDefinitions)
            .set({ imageId: 'replaced' })
            .where(eq(wineDefinitions.id, wine));

        const [{ definition }] = (await loadWines()).wines;

        expect(definition.imageUrl).toBe('/uploads/wines/replaced.jpg?v=1767225605');
    });

    it('sends the start of a long description, between two characters', async () => {
        const describeWine = (description: string | null) =>
            db.update(wineDefinitions).set({ description }).where(eq(wineDefinitions.id, wine));
        const shown = async () => (await loadWines()).wines[0].definition.description;

        await describeWine(null);
        expect(await shown()).toBeNull();
        await describeWine('🍷'.repeat(300));
        expect(await shown()).toBe('🍷'.repeat(300));
        await describeWine('🍷'.repeat(301));
        expect(await shown()).toBe('🍷'.repeat(300) + '…');
    });

    it('sends details only for the banner and keeps the fields for filters and barcodes', async () => {
        const {
            cases: [rack]
        } = createContainer({ name: 'Cellar', cases: ['A'], caseCapacities: [10] });
        await db.insert(origins).values({ id: 'gift', name: 'Gift' });
        await insertBottles(wine, [
            {
                barcode: 'FROM-2021',
                vintage: 2021,
                originId: 'gift',
                storageCaseId: rack.id,
                notes: 'Only in details'
            },
            { barcode: 'ZERO', vintage: 2021, originId: 'gift', currentValue: 0 },
            { barcode: 'SOON', drinkBefore: '2000', notes: 'For the banner' },
            { barcode: 'OUT', availability: BottleAvailability.OUT_OF_CELLAR },
            { barcode: 'DRUNK', availability: BottleAvailability.CONSUMED }
        ]);

        const { wines, toDrink } = await loadWines();
        expect(wines[0].bottles).toHaveLength(4);
        // The id of a bottle hardly compresses: a barcode names the bottle too.
        for (const bottle of wines[0].bottles)
            expect(Object.keys(bottle).sort()).toEqual([
                'availability',
                'barcode',
                'currentValue',
                'originId',
                'purchasePrice',
                'storageCase',
                'vintage'
            ]);
        expect(toDrink.bottles).toMatchObject([{ barcode: 'SOON', notes: 'For the banner' }]);
        const query = readWineListQuery(
            new URLSearchParams('origin=gift&from=2021&vintage=range&valuation=missing')
        );
        expect(filterWines(wines, query)).toMatchObject([{ matchCount: 1 }]);
        expect(barcodedBottles(wines)).toContainEqual(
            expect.objectContaining({
                barcode: 'FROM-2021',
                storageCase: expect.objectContaining({
                    id: rack.id,
                    name: rack.name,
                    container: expect.objectContaining({ name: 'Cellar' })
                })
            })
        );
    });
});
