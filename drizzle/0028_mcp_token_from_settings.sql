-- From 1.15.0 the MCP tokens are rows of `mcp_tokens` (FEAT-21): the single token of the earlier
-- versions, a hash in the settings, becomes the first one. It keeps its rights, takes a name that
-- the owner can change, and has no sample, since only its hash is known. The setting changed last
-- when the token was created. Its id is the one by which the route /api/admin/mcp-token knows the
-- token it manages (src/lib/server/features/mcp/single-token.ts).
INSERT INTO `mcp_tokens` (`id`, `name`, `hash`, `sample`, `write`, `created_at`, `last_used_at`)
SELECT
    'mcp-token',
    'MCP token',
    `value`,
    NULL,
    EXISTS (SELECT 1 FROM `app_settings` WHERE `key` = 'mcp_write_allowed' AND `value` = 'true'),
    `updated_at`,
    NULL
FROM `app_settings`
WHERE `key` = 'mcp_token_hash' AND `value` <> '';
--> statement-breakpoint
-- The write option chosen without any token stays: that route gives it to the token it creates next.
DELETE FROM `app_settings`
WHERE `key` = 'mcp_write_allowed' AND EXISTS (SELECT 1 FROM `mcp_tokens`);
--> statement-breakpoint
DELETE FROM `app_settings` WHERE `key` = 'mcp_token_hash';
