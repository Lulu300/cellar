import { count, eq, sql } from 'drizzle-orm';
import type { Tx } from '#lib/server/db/connection.js';
import { db } from '#lib/server/db/index.js';
import { mcpTokens, type McpToken } from '#lib/server/db/schema.js';

/** What the API and the pages may show of a token: every column but its hash. */
const shown = {
    id: mcpTokens.id,
    name: mcpTokens.name,
    sample: mcpTokens.sample,
    write: mcpTokens.write,
    createdAt: mcpTokens.createdAt,
    lastUsedAt: mcpTokens.lastUsedAt
};

/** The tokens, the oldest first: an order that a new name does not change. */
export function listTokens(tx: Tx = db) {
    return tx
        .select(shown)
        .from(mcpTokens)
        .orderBy(mcpTokens.createdAt, sql`rowid`)
        .all();
}

export function getToken(id: string, tx: Tx = db) {
    return tx.select(shown).from(mcpTokens).where(eq(mcpTokens.id, id)).get();
}

/**
 * The token whose hash is `hash`. Looked up by the hash rather than compared: how long the search
 * takes tells nothing about a token, since nobody can choose the hash of what they send.
 */
export function findTokenByHash(hash: string) {
    return db.select(shown).from(mcpTokens).where(eq(mcpTokens.hash, hash)).get();
}

export const countTokens = (tx: Tx) =>
    tx.select({ tokens: count() }).from(mcpTokens).get()?.tokens ?? 0;

export function insertToken(token: typeof mcpTokens.$inferInsert, tx: Tx) {
    return tx.insert(mcpTokens).values(token).returning(shown).get();
}

/** Undefined when there is no such token. */
export function updateToken(id: string, changes: Partial<Omit<McpToken, 'id'>>, tx: Tx = db) {
    return tx.update(mcpTokens).set(changes).where(eq(mcpTokens.id, id)).returning(shown).get();
}

/** Returns whether there was such a token. */
export function deleteToken(id: string, tx: Tx = db): boolean {
    return tx.delete(mcpTokens).where(eq(mcpTokens.id, id)).run().changes > 0;
}

/** Every token with its hash, for a restore to put back: never to be answered or exported. */
export function storedTokens(): McpToken[] {
    return db.select().from(mcpTokens).all();
}

/** Replaces every token of `staged` with `tokens`. */
export function replaceTokens(staged: Tx, tokens: McpToken[]): void {
    staged.delete(mcpTokens).run();
    if (tokens.length > 0) staged.insert(mcpTokens).values(tokens).run();
}
