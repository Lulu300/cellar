import { describe, expect, it } from 'vitest';
import { db } from '#lib/server/db/index.js';
import { origins, storageCases, storageContainers } from '#lib/server/db/schema.js';
import { fakeEvent } from '../../../../test/event';
import { insertBottles, insertWineDefinition } from '../../../../test/wine';
import { GET } from './+server';

describe('GET /api/admin/wine-bottles', () => {
    it('lists every bottle, newest first, with the names of its wine and format', async () => {
        const definitionId = await insertWineDefinition();
        await insertBottles(definitionId, [
            { id: 'old', createdAt: new Date('2026-01-01'), vintage: 2015, barcode: 'CEL-1' },
            { id: 'new', createdAt: new Date('2026-02-01'), availability: 'consumed' }
        ]);

        const response = await GET(
            fakeEvent<Parameters<typeof GET>[0]>({ path: '/api/admin/wine-bottles' })
        );

        expect(response.status).toBe(200);
        const bottles = await response.json();
        expect(bottles.map((row: { id: string }) => row.id)).toEqual(['new', 'old']);
        expect(bottles[1]).toMatchObject({
            definitionId,
            wineName: 'Château Margaux',
            appellationName: 'Margaux',
            countryName: 'France',
            typeName: 'Still',
            colorName: 'Red',
            formatName: 'Bottle',
            vintage: 2015,
            barcode: 'CEL-1',
            availability: 'available',
            originName: null,
            storageCaseName: null,
            createdAt: '2026-01-01T00:00:00.000Z'
        });
        expect(bottles[0].availability).toBe('consumed');
    });

    it('gives every field of a bottle, with its origin and its case', async () => {
        db.insert(origins).values({ id: 'shop', name: 'Shop' }).run();
        db.insert(storageContainers).values({ id: 'rack', name: 'Rack' }).run();
        db.insert(storageCases)
            .values({ id: 'top', name: 'Top', containerId: 'rack', capacity: 6, position: 1 })
            .run();
        const createdAt = '2026-03-01T00:00:00.000Z';
        const day = (month: number) => `2025-0${month}-01T00:00:00.000Z`;
        const fields = {
            id: 'full',
            vintage: 2016,
            optimum: 2030,
            drinkFrom: '2027-01',
            drinkBefore: '2035-12',
            originId: 'shop',
            barcode: 'CEL-2',
            purchasePrice: 12.5,
            currentValue: 20,
            storageCaseId: 'top',
            notes: 'A gift',
            availability: 'out_of_cellar' as const
        };
        await insertBottles('margaux', [
            {
                ...fields,
                purchaseDate: new Date(day(1)),
                currentValueDate: new Date(day(2)),
                consumedDate: new Date(day(3)),
                createdAt: new Date(createdAt),
                updatedAt: new Date(createdAt)
            }
        ]);

        const response = await GET(
            fakeEvent<Parameters<typeof GET>[0]>({ path: '/api/admin/wine-bottles' })
        );

        const [bottle] = await response.json();
        expect(bottle).toEqual({
            ...fields,
            definitionId: 'margaux',
            wineName: 'Château Margaux',
            producer: null,
            appellationName: 'Margaux',
            regionName: 'Bordeaux',
            countryName: 'France',
            typeName: 'Still',
            colorName: 'Red',
            originName: 'Shop',
            formatId: 'bottle',
            formatName: 'Bottle',
            purchaseDate: day(1),
            currentValueDate: day(2),
            storageCaseName: 'Top',
            consumedDate: day(3),
            createdAt,
            updatedAt: createdAt
        });
    });
});
