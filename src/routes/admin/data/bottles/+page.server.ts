import { listBottlesForAdmin } from '#lib/server/features/bottles/service.js';
import { redirectWithoutSession } from '#lib/server/session.js';
import { ADMIN_DATA } from '#lib/shared/dependencies.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ depends, locals }) => {
    // Not only the layout's: SvelteKit can run a page load without it.
    redirectWithoutSession(locals);
    depends(ADMIN_DATA);
    // Formats come from the root layout's references; send only the columns the table displays.
    const items = listBottlesForAdmin().map(
        ({
            id,
            wineName,
            producer,
            vintage,
            appellationName,
            regionName,
            countryName,
            barcode,
            formatId,
            formatName,
            availability,
            originName,
            storageCaseName
        }) => ({
            id,
            wineName,
            producer,
            vintage,
            appellationName,
            regionName,
            countryName,
            barcode,
            formatId,
            formatName,
            availability,
            originName,
            storageCaseName
        })
    );
    return { items };
};
