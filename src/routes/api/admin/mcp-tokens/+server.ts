import type { RequestHandler } from './$types';
import { createMcpToken, listMcpTokens } from '#lib/server/features/mcp/tokens.js';
import { parseBody } from '#lib/server/http/body.js';
import { apiHandler } from '#lib/server/http/handler.js';
import { newMcpTokenSchema } from '#lib/shared/schemas/mcp-token.js';

export const GET: RequestHandler = apiHandler(() => Response.json(listMcpTokens()));

// The only answer that holds the token itself; 409 past the limit, or for a name already taken
export const POST: RequestHandler = apiHandler(async ({ request }) =>
    Response.json(createMcpToken(await parseBody(request, newMcpTokenSchema)), { status: 201 })
);
