import { z } from 'zod';
import { maxLength } from './common.js';

/** The most characters of the name of an MCP token. */
export const MCP_TOKEN_NAME_MAX_LENGTH = 100;

/** The most MCP tokens at once: each one opens the cellar, so the owner must know them all. */
export const MAX_MCP_TOKENS = 20;

const name = z.string().trim().min(1).check(maxLength(MCP_TOKEN_NAME_MAX_LENGTH));

/** A new token: read-only unless the request says otherwise. */
export const newMcpTokenSchema = z.strictObject({ name, write: z.boolean().default(false) });

export type NewMcpToken = z.output<typeof newMcpTokenSchema>;

/**
 * A PATCH changes only the fields it names: renaming a token from a page loaded earlier must not
 * give back a right removed since.
 */
export const mcpTokenChangesSchema = z.strictObject({ name, write: z.boolean() }).partial();

export type McpTokenChanges = z.output<typeof mcpTokenChangesSchema>;
