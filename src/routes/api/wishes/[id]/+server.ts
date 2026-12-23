import type { RequestHandler } from './$types';
import { changeWish, removeWish, replaceWish } from '#lib/server/features/wishlist/service.js';
import { parseBody } from '#lib/server/http/body.js';
import { apiHandler } from '#lib/server/http/handler.js';
import { wishChangesSchema, wishSchema } from '#lib/shared/schemas/wish.js';

export const PUT: RequestHandler = apiHandler(async ({ params, request }) =>
    Response.json(await replaceWish(params.id, await parseBody(request, wishSchema)))
);

// 409 wish_has_wine for the text or the photo of a wish that has its wine since
export const PATCH: RequestHandler = apiHandler(async ({ params, request }) =>
    Response.json(await changeWish(params.id, await parseBody(request, wishChangesSchema)))
);

export const DELETE: RequestHandler = apiHandler(async ({ params }) => {
    await removeWish(params.id);
    return new Response(null, { status: 204 });
});
