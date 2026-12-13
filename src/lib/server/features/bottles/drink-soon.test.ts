import { describe, expect, it } from 'vitest';
import { BottleAvailability } from '#lib/shared/bottle-availability.js';
import { listWines } from '#lib/server/features/catalog/service.js';
import { insertBottles, insertWineDefinition } from '../../../../test/wine';
import { listBottlesToDrink } from './service';
import { drinkSoon } from './drink-soon';

describe('the wine list preview', () => {
    it('agrees with the full order, counts every rank and keeps at most eight actionable bottles', async () => {
        const now = { year: 2026, month: 11 };
        const definitionId = await insertWineDefinition();
        const summary = () => drinkSoon(listWines({ ownedOnly: true }), now);
        expect(summary()).toEqual({ total: 0, counts: [], bottles: [] });
        await insertBottles(definitionId, [
            { drinkBefore: '2027-01' },
            { drinkBefore: '2025', availability: BottleAvailability.OUT_OF_CELLAR },
            { drinkBefore: '2025', availability: BottleAvailability.CONSUMED },
            { drinkFrom: '2024' },
            { drinkBefore: '2026-11' },
            { optimum: 2024 },
            ...Array.from({ length: 6 }, () => ({ drinkBefore: '2026', vintage: 2015 }))
        ]);
        expect(summary().bottles).toHaveLength(8);
        await insertBottles(definitionId, [
            ...Array.from({ length: 90 }, () => ({ drinkBefore: '2026', vintage: 2014 })),
            { drinkBefore: '2024-12' }
        ]);
        const full = listBottlesToDrink(now);
        const { total, counts, bottles } = summary();
        expect(total).toBe(full.length);
        expect(total).toBe(100);
        expect(counts).toEqual([
            { rank: 'late', count: 1 },
            { rank: 'this_month', count: 1 },
            { rank: 'this_year', count: 96 },
            { rank: 'optimum_reached', count: 1 }
        ]);
        expect(bottles.map(({ id }) => id)).toEqual(full.slice(0, 8).map(({ id }) => id));
        expect(bottles[0]).toMatchObject({
            formatId: 'bottle',
            definition: { id: definitionId },
            rank: 'late'
        });
    });
});
