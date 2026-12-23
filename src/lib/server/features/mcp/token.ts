import type { RequestEvent } from '@sveltejs/kit';
import { bearerTokenOf } from '#lib/server/bearer-token.js';
import type { Tx } from '#lib/server/db/connection.js';
import type { McpToken } from '#lib/server/db/schema.js';
import { getAppSetting, putBackAppSetting } from '#lib/server/features/settings/repository.js';
import { ApiError } from '#lib/server/http/errors.js';
import { apiErrorResponse } from '#lib/server/http/handler.js';
import { hashToken } from '#lib/server/session.js';
import { runAsWrite, WritesHeldError } from '#lib/server/write-gate.js';
import { findTokenByHash, replaceTokens, storedTokens, updateToken } from './repository';
import { SINGLE_TOKEN_WRITE_KEY } from './tokens';

const MCP_ROUTE = '/mcp';

/** The last use is noted to the hour: a write at each request would wear a NAS disk for nothing. */
const LAST_USE_PRECISION_MS = 60 * 60 * 1000;

/** What an MCP token lets the assistant do, for the tools of the MCP server. */
export interface McpAccess {
    /** Whether the write tools may run: not unless the admin allows it. */
    write: boolean;
}

/**
 * Notes that the token is used, once an hour at most. Not while a restore, an import or a wipe holds
 * the writes, and a failure is only logged: neither may refuse the request of the assistant.
 */
async function noteUse({ id, lastUsedAt }: Pick<McpToken, 'id' | 'lastUsedAt'>): Promise<void> {
    const now = new Date();
    if (lastUsedAt && Math.abs(now.getTime() - lastUsedAt.getTime()) < LAST_USE_PRECISION_MS)
        return;
    try {
        await runAsWrite(() => updateToken(id, { lastUsedAt: now }));
    } catch (error) {
        if (error instanceof WritesHeldError) return;
        console.error('Noting the last use of an MCP token failed:', error);
    }
}

/** Whether the request goes to the MCP server, which answers at /mcp and below. */
export function isMcpRequest({ route }: RequestEvent): boolean {
    // Widened: SvelteKit types the ids of the routes that exist, and /mcp comes with its server.
    const id: string | null = route.id;
    return id === MCP_ROUTE || id?.startsWith(`${MCP_ROUTE}/`) === true;
}

/**
 * The hook's check for a request to /mcp, whatever its method: an MCP token, sent as
 * `Authorization: Bearer <token>`, is the only way in, and fills `locals.mcpAccess`. A session
 * cookie opens nothing there, and the token opens nothing else (hooks.server.ts).
 * Returns the 401 to send when the token is missing, wrong or revoked, or null when the request may
 * proceed.
 */
export function authenticateMcp(event: RequestEvent): Response | null {
    event.locals.session = null;
    // Read at each request: a change in the admin applies to the next call of the assistant.
    const sent = bearerTokenOf(event.request);
    const token = sent && findTokenByHash(hashToken(sent));
    if (!token) {
        return apiErrorResponse(
            new ApiError(401, 'unauthenticated', 'A valid MCP token is required', undefined, {
                'WWW-Authenticate': 'Bearer'
            })
        );
    }
    void noteUse(token);
    event.locals.mcpAccess = { write: token.write };
    return null;
}

/**
 * What the request's MCP token allows, which the hook filled. Throws when it is missing: the request
 * reached the MCP server without the token check of hooks.server.ts.
 */
export function requireMcpAccess(locals: App.Locals): McpAccess {
    if (!locals.mcpAccess) throw new Error('The MCP server was reached without its token check');
    return locals.mcpAccess;
}

/** A write tool called with a read-only token: its message tells the assistant where to allow it. */
export class ReadOnlyTokenError extends Error {}

/** For each write tool of the MCP server: refuses the call when the token is read-only. */
export function assertMcpWrite(access: McpAccess): void {
    if (!access.write) {
        throw new ReadOnlyTokenError(
            'This MCP token is read-only: changes can be allowed in Cellar, under Admin › Settings › MCP access.'
        );
    }
}

/**
 * The MCP tokens as stored, for a restore to put back with putBackMcpTokens: like the cron token,
 * they belong to the instance, not to the data. The assistants keep their access after a restore,
 * and a backup cannot bring back a token revoked since. The choice that the route
 * /api/admin/mcp-token keeps for its next token goes with them.
 */
export function storedMcpTokens() {
    return { tokens: storedTokens(), nextWrite: getAppSetting(SINGLE_TOKEN_WRITE_KEY)?.value };
}

/** Puts the tokens of the instance in place of those of the backup, `staged`, once migrated. */
export function putBackMcpTokens(
    staged: Tx,
    { tokens, nextWrite }: ReturnType<typeof storedMcpTokens>
): void {
    replaceTokens(staged, tokens);
    putBackAppSetting(SINGLE_TOKEN_WRITE_KEY, nextWrite, staged);
}
