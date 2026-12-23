import type { RequestHandler } from './$types';
import {
    createSingleToken,
    getSingleTokenView,
    revokeSingleToken,
    setSingleTokenWrite
} from '#lib/server/features/mcp/single-token.js';
import { parseBody } from '#lib/server/http/body.js';
import { apiHandler } from '#lib/server/http/handler.js';
import { mcpTokenRequest } from '#lib/server/http/request-schemas.js';

// Deprecated: /api/admin/mcp-tokens manages every token. Kept until 2.0 for the scripts that call
// it, it only knows the token that it manages.

/** Creates that token, replacing the earlier one, and returns it this once. */
export const POST: RequestHandler = apiHandler(() => Response.json({ token: createSingleToken() }));

export const PUT: RequestHandler = apiHandler(async ({ request }) => {
    setSingleTokenWrite((await parseBody(request, mcpTokenRequest)).write);
    return Response.json(getSingleTokenView());
});

export const DELETE: RequestHandler = apiHandler(() => {
    revokeSingleToken();
    return new Response(null, { status: 204 });
});
