import type { RequestHandler } from './$types';
import { cleanStoredImages } from '#lib/server/features/images/stored-metadata.js';
import { parseBody } from '#lib/server/http/body.js';
import { apiHandler } from '#lib/server/http/handler.js';
import { imagesCleanRequest } from '#lib/server/http/request-schemas.js';

export const POST: RequestHandler = apiHandler(async ({ request }) => {
    const { after } = await parseBody(request, imagesCleanRequest);
    return Response.json(await cleanStoredImages(after));
});
