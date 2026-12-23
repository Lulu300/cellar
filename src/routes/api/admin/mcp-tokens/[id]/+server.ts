import type { RequestHandler } from './$types';
import { revokeMcpToken, updateMcpToken } from '#lib/server/features/mcp/tokens.js';
import { parseBody } from '#lib/server/http/body.js';
import { apiHandler } from '#lib/server/http/handler.js';
import { mcpTokenChangesSchema } from '#lib/shared/schemas/mcp-token.js';

// 409 for a name that another token has
export const PATCH: RequestHandler = apiHandler(async ({ params, request }) =>
    Response.json(updateMcpToken(params.id, await parseBody(request, mcpTokenChangesSchema)))
);

export const DELETE: RequestHandler = apiHandler(({ params }) => {
    revokeMcpToken(params.id);
    return new Response(null, { status: 204 });
});
