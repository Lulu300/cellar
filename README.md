# Cellar

Cellar is a self-hosted wine cellar manager. It runs as a Docker container, for example on a home NAS, and is meant for a home network or a VPN: do not expose it directly to the Internet.

- **Install:** [Installation](#installation) below; [README-Docker.md](README-Docker.md) gives every detail.
- **Upgrade:** read [UPGRADING.md](UPGRADING.md) for every version between yours and the new one, then follow [Updating](README-Docker.md#updating). [CHANGELOG.md](CHANGELOG.md) lists the changes of each version.
- **API:** your own scripts can read and change the cellar through the HTTP API that the app uses, described in [docs/API.md](https://github.com/Lulu300/cellar/blob/main/docs/API.md). The admin page links to it too. For tools, [docs/openapi.json](https://github.com/Lulu300/cellar/blob/main/docs/openapi.json) describes the same API in OpenAPI 3.1, and Cellar serves, at `/api/openapi.json`, the description of the version it runs.
- **AI assistants:** an assistant on your network (Claude Code, a desktop app, a local model) can read your cellar through Cellar's MCP server; see [AI assistants (MCP)](README-Docker.md#ai-assistants-mcp).

## Features

- **Wines and bottles:** wine definitions (producer, appellation, type, color, classification, grape varieties, rating, image) and their bottles (vintage, format, drinking year, origin, purchase date and price, current value, storage case, notes). Search and filter the list, or find a bottle by its barcode.
- **Bottle status:** a bottle is available, out of the cellar or consumed. The "Out of cellar" page lists the bottles taken out, and the history page lists every bottle purchased and consumed.
- **Storage:** containers divided into cases, each with a capacity, and their occupancy.
- **Wine shortage:** wines with fewer available bottles than their target quantity.
- **Statistics:** collection value, bottle status, and distribution by type, color, country, producer, region and vintage.
- **Barcodes and labels:** sequential codes with a prefix, generated automatically or assigned by hand. Export a range of codes, or the bottles that have one, as CSV, and print PDF label sheets with Code 128 barcodes or QR codes, with saved label presets.
- **Scanner:** scan codes with the device camera to find a bottle, or scan, type or paste several codes to consume, take out, put back or move many bottles at once. The browser only gives the page the camera over HTTPS or on `localhost`, for example [behind a reverse proxy](README-Docker.md#behind-a-reverse-proxy); typing or pasting codes works everywhere.
- **Backups:** ZIP backups of the database and the images, on demand or on a schedule, and restore from them. Full export and import of the data with the images.
- **CSV:** export tables to CSV, import wine data from CSV, and import the matching images from a ZIP file.
- **Administration:** reference data (countries, regions, appellations, origins, wine types, colors, formats, classifications), images, and settings.
- **Access code:** anyone on the network can browse the cellar; changes and the admin pages need the access code ([details](README-Docker.md#access-code)).
- **Interface:** English and French, light and dark modes, and several color schemes.

## Installation

Cellar runs from its published image, `ghcr.io/lulu300/cellar`, with Docker and its Compose plugin. The image is public: pulling it needs no login. On the machine that will run Cellar:

1. Create a folder for Cellar, and in it a file named `docker-compose.yml`:

   ```yaml
   services:
     cellar:
       image: ghcr.io/lulu300/cellar:latest
       container_name: wine-cellar
       restart: unless-stopped
       ports:
         - '3005:3000'
       environment:
         - NODE_ENV=production
         - PORT=3000
         - HOST=0.0.0.0
         - ORIGIN=${ORIGIN:?Set ORIGIN in .env to the URL used in the browser, e.g. http://192.168.1.20:3005}
       volumes:
         - ./docker-data/data:/app/data
         - ./docker-data/uploads:/app/static/uploads
         - ./docker-data/csv-imports:/app/csv-imports
   ```

2. Next to it, create a file named `.env` that sets `ORIGIN` to the exact URL you will type in the browser: scheme, address of the machine and port `3005`. Cellar refuses changes sent from any other URL ([details](README-Docker.md#application-url-origin)).

   ```sh
   ORIGIN=http://192.168.1.20:3005
   ```

3. Create the data folders. The container runs as uid `1000`, which must own them (without `sudo`, or to run it as another user, see [Data ownership](README-Docker.md#data-ownership)):

   ```sh
   mkdir -p docker-data/data docker-data/uploads docker-data/csv-imports
   sudo chown -R 1000:1000 docker-data
   ```

4. Download the image and start Cellar in the background:

   ```sh
   docker compose pull
   docker compose up -d
   ```

5. Open the URL set in `ORIGIN`, and choose an access code. The app asks for a setup token, which the logs show:

   ```sh
   docker compose logs cellar | grep "Setup token"
   ```

[README-Docker.md](README-Docker.md) covers the rest, such as [updating](README-Docker.md#updating), serving Cellar over HTTPS [behind a reverse proxy](README-Docker.md#behind-a-reverse-proxy), and [backups](README-Docker.md#backup).

## Tracking work

See [issues, project views, review and scheduled audits](docs/workflow.md).

## Development

Use the Node version in `.nvmrc` and the pnpm version pinned by `packageManager` in `package.json`. Without pnpm, use `npx -y "$(node -p "require('./package.json').packageManager")" …` from the checkout.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

The development server creates its database in `data/cellar.db`, relative to the working directory (`DATA_DIR` or `DATABASE_PATH` move it). To save changes, choose an access code first: the app asks for the setup token that the `pnpm dev` terminal prints.

### Verification

- Before each commit, stage the changes and run `pnpm run verify:commit`. It checks the tool versions, Git index, workflows and shell scripts, duplication, types, import cycles, formatting and lint. Only the data check reads the index. The other checks see the files in the worktree.
- [actionlint](https://github.com/rhysd/actionlint) checks the workflows and [ShellCheck](https://www.shellcheck.net) the shell scripts and `.githooks/`. Install both (`brew install actionlint shellcheck`) to see their findings before CI. Without them, `node scripts/check-shell.mjs` prints `SKIPPED` and the local verification goes on; in CI, a missing tool is a failure. CI runs ShellCheck 0.9.0, older than Homebrew's, which may report more than your version.
- Before handing off the rebased branch, run `pnpm run verify`. Install Chromium once with `pnpm exec playwright install chromium`. The two built-server checks need free ports 3999 and 4421. Both use temporary data.
- `pnpm run verify` first checks the messages of the commits that `develop` does not have, because the changelog sorts them by type: `type(scope): summary`, with an optional scope, `!` before the colon for a breaking change, a blank line before any body, and `build`, `chore`, `ci`, `docs`, `feat`, `fix`, `perf`, `refactor`, `revert`, `style` or `test` as the type. The subjects that `git revert` writes pass, and merge commits are not checked. Run `node scripts/check-commits.mjs` alone after rewording a commit.
- The journeys run one after the other on one server. `E2E_WORKERS=2 pnpm test:e2e` (up to 4) runs them on as many workers, each with its own server, port and temporary data: faster, for more memory. Set the number with that variable, not `--workers`.
- `pnpm test:components` runs the [component tests](#component-tests), which `pnpm test` leaves out. `pnpm run verify` and CI run both with `--coverage`, which also fails under a [minimum coverage](#minimum-coverage).
- After the build, `node scripts/check-page-weight.mjs` limits the compressed JavaScript and CSS that each main page loads at first view. Code behind an `import()` does not count. When a page grows for a good reason, raise its size at the top of that script, in the same commit.
- CI runs the same checks as the local verification in independent, parallel jobs: `verify:quality` in one, the component tests in another, the page weight, origin and end-to-end checks of one built server in a third. A fourth job checks the Docker image's health. See [the workflow](.github/workflows/ci.yml) and [package scripts](package.json). Run an individual failing step again by name. Use `pnpm format` to apply Prettier.

`knip --cycles` refuses files that import each other in a circle, unless an `import()` closes it. The one accepted cycle, in the shadcn dialog, is listed in `knip.config.ts`. TypeScript's `noImplicitReturns` refuses a function that returns a value on some paths only.

For application code and scripts, `pnpm lint:duplicates` checks for new copies of 12 lines and 80 tokens or more, ignoring comments. ESLint limits each function to a modified cyclomatic complexity of 20, four levels of nesting, eight parameters and 80 lines, and each file to 500 lines, without blank lines and comments. Both checks skip tests, generated code and the shadcn primitives. A Svelte component counts as one file: script, markup and style. Its HTML and CSS comments do count, only JavaScript comments are left out. Prefer a shared helper or a smaller decision over a new exception. The baseline keeps earlier copies out of the way. After removing old ones, review the output of `pnpm exec jscpd` before shrinking `.jscpd-baseline.json` with `pnpm exec jscpd --update-baseline`. A file or function that is clearer whole than split says why in an `eslint-disable` comment, as the table of routes in `src/lib/server/openapi.ts` does. Lint does not notice when it grows further, so check that in review.

In components, `.svelte.ts` files and server code, ESLint refuses a promise that nobody awaits: in the browser its failure would go unseen, and on the server it would stop Node. Await it, or write `void` before a call that handles its own failures. SvelteKit handles a failed `goto` or `invalidate` itself, with an error page or by loading the page again, so `void goto(…)` is fine. In server code, ESLint also refuses an async callback where nothing awaits it, such as in `setTimeout`. No rule sees the promise that an event handler or a callback prop returns in the markup, such as `onclick={() => save()}`.

ESLint uses the Svelte parser’s experimental TypeScript hook to reuse component types during a run. It keeps type-aware rules enabled and writes no cache. To compare diagnostics without the hook, set `SVELTE_ESLINT_PARSER_EXPERIMENTAL_TS_SYS_HOOK` to `0` in your environment and run `pnpm lint`.

For an optional local safeguard, `git -c core.hooksPath=.githooks commit` runs the data check on that commit. To enable it for this checkout, use `git config --local core.hooksPath .githooks` **only if you have no existing hooks**. This setting applies to all linked worktrees. Remove it with `git config --local --unset core.hooksPath`. The hook does not run lint a second time.

Start the built server with `ORIGIN=http://localhost:3000 BODY_SIZE_LIMIT=512M node server.js`. `node build` alone ignores `ORIGIN`, so every save would fail with 403, sends no header that forbids framing, and cuts an upload that takes more than 5 minutes. Without `BODY_SIZE_LIMIT`, which the Docker image sets to `512M`, the server refuses any request body over 512 KB with 413, such as a backup to restore, a ZIP to import or an image to upload.

### Component tests

A `*.browser.test.ts` file beside a component shows it alone in Playwright's Chromium, styled, and uses it as a user does: clicks, keyboard, focus. Write one for what a component does with an answer of the server, above all when it writes or deletes: success, refusal, lost network. For what crosses screens, or needs the real server, extend a journey. For a rule without a page, test its module in Node.

```sh
pnpm test:components                 # all of them
pnpm test:components ProducerForm    # the files whose path contains it
pnpm coverage                        # the lines of the components that all the tests run, journeys included
pnpm coverage --no-journeys producers    # faster; lists the lines not run in the components of that name
```

`src/test/browser/` holds what they share. `show` (`render.svelte.ts`) mounts the component with the toasts and the confirmation dialog of the root layout. `answerRequests` (`requests.ts`) gives the answers of the next requests, `'lost'` for a cut network, and returns the requests sent: a request without an answer fails the test, and so does an answer that nothing asked for. `downloads` lists the files that the browser would have saved. `chooseFiles` (`files.ts`) clicks a button and gives files to the chooser that it opens. `camera.ts` stands in for the camera and the barcode reader: `answerCamera(camera().stream)` allows one, and `reader.inView` puts a code before it. `sveltekit.svelte.ts` stands in for `$app/state` and `$app/navigation`, `enhance.ts` for `$app/forms`. `ProducerForm.browser.test.ts` shows a form, `ImageDeleteDialog.browser.test.ts` a dialog. `show` also takes a page, but not the root layout, which the journeys cover.

Vitest's server could run the app too, and so open `data/`. `vitest.browser.config.ts` keeps the requests from it, and `global-setup.ts` would give it throwaway folders. A request that escapes `answerRequests`, such as that of a link, fails the run. Never remove either of them. A stored photo (`/uploads/…`) shows as a pixel.

`pnpm coverage` builds the app with source maps, then deletes `build/`: run `pnpm build` again before `node server.js`. The journeys need port 4421.

### Minimum coverage

`coverage.config.ts` sets the lowest share of lines that the tests may run, per area. Each file counts in one suite, so that one CI job can tell. A module beside a component counts in the interface, even when `pnpm test` is what tests it. The journeys do not count.

| Area        | Files                                                             | Checked by                        |
| ----------- | ----------------------------------------------------------------- | --------------------------------- |
| Server      | `src/lib/server/`, `src/hooks.server.ts`                          | `pnpm test --coverage`            |
| Routes      | the `.ts` files of `src/routes/`                                  | `pnpm test --coverage`            |
| Shared code | the other `.ts` files of `src/lib/`, such as those of `shared/`   | `pnpm test --coverage`            |
| Interface   | the pages, `src/lib/components/` without `ui/`, `src/lib/stores/` | `pnpm test:components --coverage` |

Each component, page, API route and server file also has a floor of its own: a new one without tests is too small to show in its area. The file names the few without a floor and what covers them. The other `.ts` files of the routes, such as the loads of the pages, and the modules of the shared code and of the interface have none.

Without `--coverage`, the suites check no minimum: use them so while you work. With it, run the whole suite: a part of it fails, because the other files count as not run. When it fails, the message gives the area or the file, its figure and the minimum. To find the lines that no test runs:

```sh
pnpm coverage --no-journeys ProducerForm    # in a component
pnpm test --coverage --coverage.include='src/routes/**/*.ts' --coverage.reporter=text    # in an area, with its figure
```

Write the missing test rather than one that only runs the lines: the figure says what no test runs, not what the tests assert.

- **To raise a minimum**, take the figure of the area minus one point, rounded down, in the commit that adds the tests. This point leaves room for a refactoring.
- **To lower one**, or to leave a component out of the floor, say why in the commit. Good reasons: tested code was deleted, tests moved to the other suite or to a journey, or Vitest counts lines in another way after an update. Code that is hard to test is not one.

### Working on Cellar

- Use branches named `p<phase>/<task-id>`, `feat/…`, `fix/…` or `docs/…`. Keep changes small, readable and free of duplication. Use English outside `docs/roadmap/`. Packages, Actions and images must be at least seven days old unless the maintainer approves an exception.
- Routes use domain services under `src/lib/server/features/`. Only server code accesses SQLite. Use `#lib` imports with file extensions and the shared `db`. Keep request schemas shared by forms in `src/lib/shared/schemas/`. Server diagnostics use `debugLogger` for opt-in details.
- Use Svelte 5 runes, place components under their domain in `src/lib/components/` and reserve `ui/` for the shadcn CLI. Put flat ICU messages in both files under `src/lib/i18n/locales/`. Reuse common messages and call `m['literal.key']()` from `#lib/paraglide/messages.js`. Run `pnpm i18n:check` for diagnostics.
- Test business rules and security. Reproduce each bug with a failing test before fixing it. Record unrelated bugs with `it.fails` and a roadmap ID. Put Vitest tests beside the code, those of a component [in the browser](#component-tests). Each server test file gets a migrated temporary database via `src/test/setup.ts`. Extend the existing journeys in `e2e/` for cross-screen behaviour. After a step that shows a new page, dialog, menu or error, call `expectAccessible` there (`e2e/accessibility.ts`): it runs axe in both themes, at the desktop and the phone width. Run a focused suite with `pnpm exec vitest run <path>`.
- After changing `src/lib/server/db/schema.ts`, run `pnpm db:generate` and commit the new migration with the schema. Verification regenerates in a temporary directory, compares existing migrations with `develop` or `origin/develop` and accepts an explicit `MIGRATION_BASE` revision in CI. Before starting the planned `feat/tasting` integration branch, configure its pull requests to compare against `develop` so that only its provisional migrations can be regenerated (roadmap P20).
- For API changes update `docs/API.md` and the operations in `src/lib/server/openapi.ts` when request schemas, statuses or response formats change. Run `pnpm openapi` and compare the real responses with the documented contract in the route tests. Update relevant MCP tools and docs or explain why. If upgrading needs a manual step, include a `BREAKING CHANGE:` footer and record the step in `releases.json` (see [Releasing](RELEASING.md)).
- Look up a roadmap task, phase or topic with `node docs/roadmap/build.mjs --show FEAT-15` (or `P20`, or a quoted phrase). For roadmap work read the phase, dependencies, task and cited sources. Edit `tasks.mjs` and regenerate with `node docs/roadmap/build.mjs`. Change status with `status.mjs`. Never edit generated Markdown. Check generated text without writing files with `node docs/roadmap/build.mjs --check`.

### Delivery

Give a fresh read-only review agent only the task, acceptance criteria and diff. Address each finding or explain its rejection. Repeat review after behavior changes. For automated PRs, the [two-review limit](docs/workflow.md#maintainer-review) applies. Follow [Verification](#verification) and report the branch, changes, acceptance evidence, checks, review and open points.

Only merge when the maintainer delegates it. For roadmap tasks, mark the task done with `node docs/roadmap/status.mjs <id> done "<commit range>"` in a final docs commit. Keep `main` for [releases](RELEASING.md).

A delegated merge lets the agent push the task branch, open its pull request and push `develop`. Without one, an agent pushes nothing, except for the [single automated review correction](docs/workflow.md#maintainer-review).

GitHub refuses a commit on `develop`, from administrators too, until the CI jobs `verify`, `components`, `image` and `e2e` are green on it. A pull request runs them, then `develop` moves to that same commit. From the task branch, rebased on `develop`:

```sh
gh repo set-default Lulu300/cellar        # once per clone
git push -u origin feat/my-task
gh pr create --draft --base develop --fill-verbose
gh pr checks --watch --required           # "no required checks reported" at first: run it again
git push origin feat/my-task:develop      # only once they are green
gh pr view --json state                   # MERGED, by itself, after a few seconds
git push origin --delete feat/my-task     # only then: before, it would close the pull request
```

In the worktree that has `develop`, run `git merge --ff-only feat/my-task`. Then remove the task worktree and the local branch.

- For an issue, add `--body-file` with the evidence for each criterion.
- Create the pull request as a draft. A ready one asks for the [automated review](docs/workflow.md#maintainer-review). CI runs on both.
- Never use the merge button: it writes other commits than the one that CI checked.
- If `develop` has moved meanwhile, rebase, push the branch with `--force-with-lease` and wait for the checks again.
- Several finished branches can share one pull request, once rebased into one line. GitHub looks at the checks of the last commit only.

The same goes for roadmap, documentation and release commits. How the rule is set, and what to do when GitHub Actions is down: [Protection of develop](docs/workflow.md#protection-of-develop).
