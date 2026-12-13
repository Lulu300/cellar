import { error } from '@sveltejs/kit';
import { listBottlesWithDefinitions } from '#lib/server/features/bottles/service.js';
import { getDefinitionDetails } from '#lib/server/features/catalog/service.js';
import { listWinePhotos } from '#lib/server/features/images/service.js';
import { NotFoundError } from '#lib/server/http/errors.js';
import { BottleAvailability } from '#lib/shared/bottle-availability.js';
import { CELLAR } from '#lib/shared/dependencies.js';
import type { PageServerLoad } from './$types';

// Public data only, as GET /api/definitions/{id}, /api/bottles, its photos and
// /api/wine-shortage give it.
export const load: PageServerLoad = async ({ params, depends }) => {
    depends(CELLAR);
    const wineDefinition = wineOr404(params.id);
    const bottles = listBottlesWithDefinitions(params.id);
    const availableCount = bottles.filter(
        (bottle) => bottle.availability === BottleAvailability.AVAILABLE
    ).length;
    return {
        wineDefinition,
        bottles,
        photos: listWinePhotos(params.id),
        // The page offers to remove the target quantity only while the wine is short of it.
        inShortage:
            wineDefinition.targetQuantity !== null &&
            wineDefinition.targetQuantity > 0 &&
            availableCount < wineDefinition.targetQuantity
    };
};

function wineOr404(id: string) {
    try {
        return getDefinitionDetails(id);
    } catch (cause) {
        if (cause instanceof NotFoundError) error(404, cause.message);
        throw cause;
    }
}
