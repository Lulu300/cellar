import { listImagesWithStats } from '#lib/server/features/images/service.js';
import { redirectWithoutSession } from '#lib/server/session.js';
import { ADMIN_IMAGES } from '#lib/shared/dependencies.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ depends, locals }) => {
    // Not only the layout's: SvelteKit can run a page load without it.
    redirectWithoutSession(locals);
    depends(ADMIN_IMAGES);
    return { images: await listImagesWithStats() };
};
