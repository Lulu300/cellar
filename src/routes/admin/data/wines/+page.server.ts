import { listDefinitionsForAdmin } from '#lib/server/features/catalog/service.js';
import { appellationHandlers } from '#lib/server/features/geography/service.js';
import { redirectWithoutSession } from '#lib/server/session.js';
import { ADMIN_DATA } from '#lib/shared/dependencies.js';
import type { AppellationDTO } from '#lib/shared/dto.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ depends, locals }) => {
    // Not only the layout's: SvelteKit can run a page load without it.
    redirectWithoutSession(locals);
    depends(ADMIN_DATA);
    // The other filters take their lists from the root layout; send only the columns the table uses.
    const items = listDefinitionsForAdmin().map(
        ({
            id,
            name,
            producer,
            appellationId,
            appellationName,
            regionId,
            regionName,
            countryId,
            countryName,
            typeId,
            typeName,
            colorId,
            colorName,
            classificationName
        }) => ({
            id,
            name,
            producer,
            appellationId,
            appellationName,
            regionId,
            regionName,
            countryId,
            countryName,
            typeId,
            typeName,
            colorId,
            colorName,
            classificationName
        })
    );
    const appellations = (appellationHandlers.list() as AppellationDTO[]).map(
        ({ id, name, regionId }) => ({ id, name, regionId })
    );
    return { items, appellations };
};
