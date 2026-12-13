import { BottleAvailability } from '#lib/shared/bottle-availability.js';
import { bottlesInOrder } from './repository';
import {
    compareDrinking,
    drinkingRank,
    monthOf,
    SOON,
    TO_DRINK,
    type DrinkingRank,
    type DrinkingDates,
    type Month
} from '#lib/shared/drinking.js';
import { compareText } from '#lib/utils/compare.js';

type Candidate = DrinkingDates & {
    id: string;
    vintage: number | null;
    definition: { name: string };
};

/** The banner and the complete list must agree, including ties on the last row shown. */
export function compareUrgency(a: Candidate, b: Candidate, now: Month): number {
    return (
        compareDrinking(a, b, now) ||
        compareText(a.definition.name, b.definition.name) ||
        (a.vintage ?? 0) - (b.vintage ?? 0) ||
        a.id.localeCompare(b.id)
    );
}

type PreviewBottle = Candidate & { rank: DrinkingRank };
type Wine = {
    definition: Candidate['definition'];
    bottles: (Omit<Candidate, 'definition'> & { availability: BottleAvailability })[];
};

const PREVIEW_SIZE = 8;

/** Count every available bottle but keep only the first screen of the urgent ones. */
export function drinkSoon(wines: Wine[], now = monthOf(new Date())) {
    let total = 0;
    const counts = SOON.map((rank) => ({ rank, count: 0 }));
    const preview: PreviewBottle[] = [];
    for (const { definition, bottles } of wines) {
        for (const bottle of bottles) {
            if (bottle.availability !== BottleAvailability.AVAILABLE) continue;
            const rank = drinkingRank(bottle, now);
            if (!rank || !TO_DRINK.includes(rank)) continue;
            total++;
            const group = counts.find((item) => item.rank === rank);
            if (!group) continue;
            group.count++;

            const row = { ...bottle, definition, rank };
            const last = preview[PREVIEW_SIZE - 1];
            if (last && compareUrgency(row, last, now) >= 0) continue;
            preview.push(row);
            preview.sort((a, b) => compareUrgency(a, b, now));
            if (preview.length > PREVIEW_SIZE) preview.pop();
        }
    }
    // Only the eight actionable rows need the full fields for the bottle editor.
    const bottles = bottlesInOrder(preview).map((bottle, i) => ({
        ...bottle,
        rank: preview[i].rank
    }));
    return { total, counts: counts.filter(({ count }) => count > 0), bottles };
}
