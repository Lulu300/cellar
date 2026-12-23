import type { Tx } from '#lib/server/db/connection.js';
import { db } from '#lib/server/db/index.js';
import { randomToken } from '#lib/server/bearer-token.js';
import { deleteAppSetting } from '#lib/server/features/settings/repository.js';
import { ConflictError, NotFoundError } from '#lib/server/http/errors.js';
import { hashToken } from '#lib/server/session.js';
import {
    MAX_MCP_TOKENS,
    type McpTokenChanges,
    type NewMcpToken
} from '#lib/shared/schemas/mcp-token.js';
import {
    countTokens,
    deleteToken,
    getToken,
    insertToken,
    listTokens as listMcpTokens,
    updateToken
} from './repository';

export { listMcpTokens };

/**
 * The id of the one token that the route /api/admin/mcp-token manages (single-token.ts). Migration
 * 0028 gives it to the token of the versions before 1.15.0. The other tokens have random ids.
 */
export const SINGLE_TOKEN_ID = 'mcp-token';

/** Whether the next token of the route /api/admin/mcp-token may write, while it has none. */
export const SINGLE_TOKEN_WRITE_KEY = 'mcp_write_allowed';

const notFound = () => new NotFoundError('MCP token not found');

/** A new token, shown once, and what is stored of it. */
export function newSecret() {
    const token = randomToken();
    return { token, stored: { hash: hashToken(token), sample: token.slice(-4) } };
}

/** Throws a ConflictError (too_many_mcp_tokens) when there is no room for one more token. */
export function assertRoomForToken(tx: Tx): void {
    if (countTokens(tx) < MAX_MCP_TOKENS) return;
    throw new ConflictError(
        'too_many_mcp_tokens',
        `There are ${MAX_MCP_TOKENS} MCP tokens already, the most that Cellar keeps: revoke one first`,
        { max: MAX_MCP_TOKENS }
    );
}

/**
 * Creates a token and returns it with its secret, `token`, this once: only its hash and its last
 * characters are stored. Throws a ConflictError: too_many_mcp_tokens, or duplicate_name for a name
 * that another token has.
 */
export function createMcpToken({ name, write }: NewMcpToken) {
    const { token, stored } = newSecret();
    return db.transaction((tx) => {
        assertRoomForToken(tx);
        return { ...insertToken({ name, write, ...stored }, tx), token };
    });
}

/**
 * Changes the fields given; the rights apply to the next request of the assistant. Throws a
 * NotFoundError, or a ConflictError (duplicate_name) for a name that another token has.
 */
export function updateMcpToken(id: string, changes: McpTokenChanges) {
    // An UPDATE needs a column to set.
    const saved = Object.keys(changes).length > 0 ? updateToken(id, changes) : getToken(id);
    if (!saved) throw notFound();
    return saved;
}

/**
 * Revokes a token: its next request to /mcp is refused. Revoked by the owner, the token of the route
 * /api/admin/mcp-token leaves no right behind: the next one of that route is read-only.
 */
export function revokeMcpToken(id: string): void {
    db.transaction((tx) => {
        if (!deleteToken(id, tx)) throw notFound();
        if (id === SINGLE_TOKEN_ID) deleteAppSetting(SINGLE_TOKEN_WRITE_KEY, tx);
    });
}
