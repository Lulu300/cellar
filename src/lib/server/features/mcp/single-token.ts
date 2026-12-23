import { db } from '#lib/server/db/index.js';
import {
    deleteAppSetting,
    getAppSetting,
    setAppSetting
} from '#lib/server/features/settings/repository.js';
import { deleteToken, getToken, insertToken, listTokens, updateToken } from './repository';
import { assertRoomForToken, newSecret, SINGLE_TOKEN_ID, SINGLE_TOKEN_WRITE_KEY } from './tokens';

// The route /api/admin/mcp-token of the versions that had a single token, for the scripts that call
// it: to be removed in 2.0. It manages one token, SINGLE_TOKEN_ID, and never touches the others. The
// choice to allow changes is that token's, or a setting while there is no such token: it could be
// made before the first token, and outlived a token revoked.

/** The name of the token that this route creates, and that migration 0028 gives the earlier one. */
const DEFAULT_NAME = 'MCP token';

/** Whether there is a token, never the token itself, and whether it may write. */
export function getSingleTokenView() {
    const token = getToken(SINGLE_TOKEN_ID);
    const write = token?.write ?? getAppSetting(SINGLE_TOKEN_WRITE_KEY)?.value === 'true';
    return { hasToken: token !== undefined, write };
}

/** DEFAULT_NAME, or the first free « MCP token (2) », « (3) »… when another token has it. */
function freeName(taken: string[]): string {
    let name = DEFAULT_NAME;
    for (let copy = 2; taken.includes(name); copy++) name = `${DEFAULT_NAME} (${copy})`;
    return name;
}

/**
 * Creates the token, or replaces it, keeping its name and its rights, and returns it: it is shown
 * once. Throws a ConflictError (too_many_mcp_tokens) when a new one finds no room.
 */
export function createSingleToken(): string {
    const { token, stored } = newSecret();
    db.transaction((tx) => {
        const replacing = { ...stored, createdAt: new Date(), lastUsedAt: null };
        if (updateToken(SINGLE_TOKEN_ID, replacing, tx)) return;
        assertRoomForToken(tx);
        const write = getAppSetting(SINGLE_TOKEN_WRITE_KEY, tx)?.value === 'true';
        const name = freeName(listTokens(tx).map((other) => other.name));
        insertToken({ id: SINGLE_TOKEN_ID, name, write, ...stored }, tx);
        deleteAppSetting(SINGLE_TOKEN_WRITE_KEY, tx);
    });
    return token;
}

export function setSingleTokenWrite(write: boolean): void {
    if (updateToken(SINGLE_TOKEN_ID, { write })) return;
    setAppSetting(SINGLE_TOKEN_WRITE_KEY, String(write));
}

/** Revokes the token, if there is one; a later one keeps the choice to allow changes. */
export function revokeSingleToken(): void {
    db.transaction((tx) => {
        const token = getToken(SINGLE_TOKEN_ID, tx);
        if (!token) return;
        deleteToken(token.id, tx);
        setAppSetting(SINGLE_TOKEN_WRITE_KEY, String(token.write), tx);
    });
}
