import { describe, expect, it } from 'vitest';
import { db } from '#lib/server/db/index.js';
import { origins } from '#lib/server/db/schema.js';
import { createContainer } from '#lib/server/features/storage/service.js';
import { BottleAvailability } from '#lib/shared/bottle-availability.js';
import { barcodedBottles } from '#lib/components/barcode/bulk-barcode.js';
import { filterWines, readWineListQuery } from '#lib/utils/wine-filters.js';
import { insertBottles, insertWineDefinition } from '../../test/wine';
import type { PageServerData } from './$types';
import { load } from './+page.server';

describe('the load of /wines', () => {
    it('sends details only for the banner and keeps the fields for filters and barcodes', async () => {
        const wine = await insertWineDefinition();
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

        const { wines, toDrink } = (await load({ depends: () => {} } as Parameters<
            typeof load
        >[0])) as PageServerData;
        expect(wines[0].bottles).toHaveLength(4);
        expect(JSON.stringify(wines)).not.toContain('notes');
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
