import { listBottlesToDrink } from '#lib/server/features/bottles/service.js';
import { CELLAR } from '#lib/shared/dependencies.js';
import type { PageServerLoad } from './$types';

type ToDrink = ReturnType<typeof listBottlesToDrink>;

/**
 * The same bottles, those of one wine or one case holding one object for it: SvelteKit writes an
 * object held twice only once in the data of the page, which the browser gets back shared.
 */
function sharingWinesAndCases(bottles: ToDrink): ToDrink {
    const wines = new Map(bottles.map(({ definition }) => [definition.id, definition]));
    const cases = new Map(bottles.map(({ storageCase }) => [storageCase?.id, storageCase]));
    return bottles.map((bottle) => ({
        ...bottle,
        definition: wines.get(bottle.definition.id)!,
        storageCase: cases.get(bottle.storageCase?.id) ?? null
    }));
}

// Public data only, as GET /api/bottles/to-drink gives it: every bottle to drink soon, the most
// urgent first. The page filters, sorts, groups and pages them itself, from its URL: the banner of
// the wine list loads the same list whole.
export const load: PageServerLoad = ({ depends }) => {
    depends(CELLAR);
    return { bottles: sharingWinesAndCases(listBottlesToDrink()) };
};
