CREATE TABLE `mcp_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`hash` text NOT NULL,
	`sample` text,
	`write` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`last_used_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_tokens_name_unique` ON `mcp_tokens` (`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_tokens_hash_unique` ON `mcp_tokens` (`hash`);