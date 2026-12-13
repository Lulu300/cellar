# Cellar

Self-hosted SvelteKit wine cellar on a NAS. See [Development](README.md#development) for project conventions and commands.

Use `.nvmrc` and the pnpm version pinned in `package.json`. Run `pnpm install --frozen-lockfile`.
Use `node docs/roadmap/build.mjs --show <task-or-topic>` for context. Follow the decisions in `docs/roadmap/ROADMAP.md`. Read the phase, dependencies, task and cited sources for roadmap work.
Edit `tasks.mjs` and rebuild with `build.mjs`. Change status using `status.mjs`. Never edit generated Markdown.

## Safety and scope

One lead and one isolated worktree per task. Branch from `develop` using `p<phase>/<task-id>`,
`feat/`, `fix/` or `docs/`. Never stash. Never touch real data. Override all four data paths with
throwaway paths (`scripts/throwaway-data.mjs`), including `DATABASE_PATH` for Drizzle.
Set `ORIGIN=http://localhost:3000` for `node server.js`.
Stop and verify shutdown of servers you start. Never edit committed migrations.
Keep the seven-day rule for packages, Actions and images unless the maintainer approves an exception.

Use `#lib` imports with extensions and Svelte 5 runes. Keep changes small, readable and free of duplication. Use English outside `docs/roadmap` and translate UI text in en and fr.
Validate inputs server-side. Never render database values as HTML.
For API changes update `docs/API.md` and OpenAPI (`pnpm openapi`). Update relevant MCP tools
and docs or explain why. For manual upgrades include a `BREAKING CHANGE:` footer and the action
in `releases.json`. See `RELEASING.md`.

## Delivery

Keep the four existing end-to-end journeys. Test business and security behavior. Reproduce bugs with a failing test before fixing them.
Document unrelated bugs with `it.fails` and a roadmap ID.
Run `pnpm run verify:commit` before each atomic Conventional Commit.
Give a fresh read-only review agent only the task, acceptance criteria and diff.
Address findings or explain rejections. Repeat review after behavior changes.
Rebase onto `develop` and run `pnpm run verify`, including Playwright.
Report branch, changes, acceptance evidence, checks, review and open points.

Stop there unless the maintainer delegated merging. Only then mark roadmap work done
with `status.mjs` and the commit range in a final docs commit, merge with `--ff-only`
and clean up the task branch and worktree. Keep `main` for releases. Push only `develop` after an authorized merge.
Watch CI and fix failures first. Never push `main` or tags.
