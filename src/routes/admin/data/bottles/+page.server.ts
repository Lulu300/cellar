import { listAdminBottlePage } from '#lib/server/features/bottles/service.js';
import { redirectWithoutSession } from '#lib/server/session.js';
import { ADMIN_DATA } from '#lib/shared/dependencies.js';
import { readAdminBottleQuery } from '#lib/shared/schemas/bottle-list.js';
import type { PageServerLoad } from './$types';

// Searched, filtered and paged here rather than in the browser: the table lists the consumed
// bottles too, and sending them all would weigh more each year.
export const load: PageServerLoad = ({ depends, locals, url }) => {
    // Not only the layout's: SvelteKit can run a page load without it.
    redirectWithoutSession(locals);
    depends(ADMIN_DATA);
    const { query, page } = readAdminBottleQuery(url.searchParams);
    // Formats come from the root layout's references.
    return { query, ...listAdminBottlePage(query, page) };
};
