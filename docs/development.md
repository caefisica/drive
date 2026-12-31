# Development

## Setup

```sh
mise install          # installs the pinned Bun and Node versions
bun install --frozen-lockfile  # runs `vp config`, which installs the git hook
bun run dev
```

`.env` needs `DRIVES`, `STREAM_SECRET` and `UNLOCK_SECRET`. Void reads no other
dotenv file. See [Configuration](configuration.md). `bun run dev` applies the D1
migrations to a local database and serves on the port it prints.

## Layout

| Path          | Holds                                                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `pages/`      | Vue pages with a `.server.ts` loader each.                                                                                |
| `routes/`     | HTTP handlers under `/api`.                                                                                               |
| `middleware/` | Request middleware that runs before every page and route.                                                                 |
| `crons/`      | Scheduled jobs.                                                                                                           |
| `queues/`     | Queue consumers.                                                                                                          |
| `src/shared/` | Runtime-agnostic constants, URL rules, file kinds, formatting and page view models.                                       |
| `src/client/` | Vue components grouped by ownership: design system, browse, viewers, access and share.                                    |
| `src/server/` | Application modules grouped by ownership: catalog, browse, search, share, access, media, sync, platform and integrations. |
| `db/`         | Drizzle schema and SQL migrations.                                                                                        |
| `scripts/`    | Operator scripts run with Bun.                                                                                            |
| `tests/`      | Tests and their support code, outside the production and framework directories.                                           |

[Architecture](architecture.md) describes how they fit together and the import
boundaries lint enforces.

## Checks

```sh
bun run check  # build, lint, typecheck, test and smoke. Writes no tracked file
bun run fix    # build, apply safe lint fixes and format every file
```

`check` runs `build`, `lint`, `typecheck`, `test` and `smoke`, each also a
script of its own. `build` comes first because it generates the
`.void/tsconfig.json` that type-checking reads, so a fresh clone needs no extra
step. Run `bun run build` before `typecheck` or `test` alone.

`smoke` ([scripts/smoke.ts](../scripts/smoke.ts)) serves the build with
`vp preview` on port 8790 and fails when the home page or a file it links under
`/assets/` answers other than 200 or comes without immutable caching.
`bun run smoke URL` checks a deployed app instead.

`mise run check:browser` starts `bun run dev` and loads the home page in Chrome
with `cap browser check`. It fails on a failed request, a console error, an
uncaught exception, horizontal scroll at 390 px or an axe violation. The task
sets placeholder secrets, so it needs no `.env`. A failed module request there
usually means the client did not hydrate.

The pre-commit hook runs `vp staged`, which runs `vp check --fix` on staged
files ([vite.config.ts](../vite.config.ts)).

Tests live under `tests/`, outside `src/` and the framework-owned `pages/` and
`routes/` trees. `tests/unit/` holds pure unit tests, `tests/render/` renders
components from view models, `tests/bindings/` holds tests that need D1 or KV,
`tests/scripts/` runs operator scripts, and `tests/support/` holds the helpers
they share. The binding project is selected by directory in
[vite.config.ts](../vite.config.ts), so a new `tests/bindings/**/*.test.ts` file
joins it without a manual list.

Binding tests run against the local D1 database and KV that `createTestEnv` from
`void/testing` boots, migrates and resets between files. The rate-limit
bindings, which `void/testing` does not provide, are fixed-window stubs in
[tests/support/platform.ts](../tests/support/platform.ts). The Drive is either
mocked or the in-memory [fake Drive](../tests/support/fake-drive.ts).
[tests/bindings/flows/index-urls.test.ts](../tests/bindings/flows/index-urls.test.ts)
runs the crawl consumer, the cron, the webhook, the page loaders and search
together against the fake Drive, with the writers interleaved.
[tests/bindings/performance/read-cost.test.ts](../tests/bindings/performance/read-cost.test.ts)
counts the rows D1 reports read for each hot request. A query that scans the
drive fails it. [tests/render/pages.test.ts](../tests/render/pages.test.ts)
renders the browse and search pages to HTML with Vue's server renderer, from a
view model, with no D1.
[tests/scripts/set-password.test.ts](../tests/scripts/set-password.test.ts) runs
the script itself, so `bun` must be on the `PATH`. The script tests apply the
migrations to a local D1 database in a temporary directory through Miniflare.

## Database changes

Edit [db/schema.ts](../db/schema.ts), then generate a migration:

```sh
bun run db:generate
```

Commit the new SQL file and its `meta` snapshot with the schema change.

`void deploy` refuses a migration that drops or deletes data unless its first
line is `-- void:allow-destructive`. Add it only when the data can be lost: the
D1 tables are an index of Google Drive, and the crawl rebuilds them.

## Documentation

`bun run lint` checks Markdown at 80 columns with prose wrapped, from the `fmt`
override in [vite.config.ts](../vite.config.ts). Rewrite the files with:

```sh
bun run fix
```
