# Cellar

Follow [Development](README.md#development) and the [roadmap decisions](docs/roadmap/ROADMAP.md#décisions-prises).
Use `node docs/roadmap/build.mjs --show <task-or-topic>` for context.

One lead and one isolated worktree per task, based on `develop`. Never stash.
Never touch real data. Override all four data paths with throwaway paths (see `throwawayDataPaths` in `scripts/throwaway-data.mjs`), including
`DATABASE_PATH` for Drizzle. Set `ORIGIN=http://localhost:3000` for `node server.js`.
Stop and verify shutdown of servers you start. Never edit committed migrations.
Validate inputs server-side. Never render database values as HTML.

Run `pnpm run verify:commit` before each atomic Conventional Commit.
Get independent read-only review, address findings, rebase on `develop`, run `pnpm run verify`
and report. Stop unless the maintainer delegated merging. Follow [Delivery](README.md#delivery)
for review and authorized merges. Never push `main` or tags.
