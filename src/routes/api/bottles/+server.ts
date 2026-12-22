import type { RequestHandler } from './$types';
import {
    createBottles,
    findBottlesWithDefinitions,
    listBottlesWithDefinitions,
    updateBottles
} from '#lib/server/features/bottles/service.js';
import { parseBody, parseWith } from '#lib/server/http/body.js';
import { apiHandler } from '#lib/server/http/handler.js';
import {
    bottleLookupQuery,
    bulkBottleChangesSchema,
    newBottlesSchema
} from '#lib/shared/schemas/bottle.js';

// Every bottle, or only those that the query names
export const GET: RequestHandler = apiHandler(({ url }) => {
    const { id, barcode } = parseWith(bottleLookupQuery, {
        id: url.searchParams.getAll('id'),
        barcode: url.searchParams.getAll('barcode')
    });
    return Response.json(
        id.length + barcode.length > 0
            ? findBottlesWithDefinitions(id, barcode)
            : listBottlesWithDefinitions()
    );
});

// 409 (CaseFullError) when the case has no room for them
export const POST: RequestHandler = apiHandler(async ({ request }) => {
    const { quantity, allocations, ...bottle } = await parseBody(request, newBottlesSchema);
    const bottles = createBottles(bottle, quantity, allocations);
    return Response.json({ bottles, count: bottles.length }, { status: 201 });
});

// All or nothing: 404 naming the bottles that do not exist, 409 (CaseFullError) when a case has
// no room for them.
export const PATCH: RequestHandler = apiHandler(async ({ request }) => {
    const { ids, changes, addedNote } = await parseBody(request, bulkBottleChangesSchema);
    return Response.json({ bottles: updateBottles(ids, changes, addedNote) });
});
