import type { RequestHandler } from './$types';
import { importImagesZip } from '#lib/server/features/images/service.js';
import { parseImageZipRequest } from '#lib/server/http/body.js';
import { apiHandler } from '#lib/server/http/handler.js';
import { MAX_ZIP_UPLOAD_BYTES } from '#lib/server/zip.js';

export const POST: RequestHandler = apiHandler(async ({ request }) => {
    const upload = await parseImageZipRequest(request, MAX_ZIP_UPLOAD_BYTES);
    return Response.json(await importImagesZip(upload), { status: 201 });
});
