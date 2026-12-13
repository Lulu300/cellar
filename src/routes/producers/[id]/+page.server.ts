import { error } from '@sveltejs/kit';
import { imageUrlsForIds } from '#lib/server/features/images/service.js';
import { getProducerDetails } from '#lib/server/features/producers/service.js';
import { NotFoundError } from '#lib/server/http/errors.js';
import { CELLAR } from '#lib/shared/dependencies.js';
import type { PageServerLoad } from './$types';

// Public data only, as GET /api/producers/{id} and /api/images give it.
export const load: PageServerLoad = ({ params, depends }) => {
    depends(CELLAR);
    try {
        const producer = getProducerDetails(params.id);
        return {
            producer,
            imageUrls: imageUrlsForIds([
                producer.imageId,
                ...producer.wines.map((wine) => wine.imageId)
            ])
        };
    } catch (cause) {
        if (cause instanceof NotFoundError) error(404, cause.message);
        throw cause;
    }
};
