# Architecture

One Cloudflare Worker, built with Void. It serves Vue pages, a small JSON and
HTML API, a cron job and a queue consumer. Google Drive is the source of files.
D1 holds the index of every file, its search index, folder password hashes,
short-link mappings and each drive's sync state. KV holds access tokens,
rendered previews and cache copies of short-link mappings. Only the crawl and
the change feed read Google's folder listings.

```text
browser ── pages/ ── server/browse/page.ts ── server/catalog/listing.ts ── D1
        ── routes/api/* ───────────────────── server/search/search.ts ──┤
        ── routes/s ───────────────── server/share/share-links.ts ──────┘
                                                  └──── target cache ── KV

cron ── crons/sync.ts ───────┐
Drive ── routes/api/webhook ─┴── server/sync/drive-sync.ts ── sync-feed.ts ──┐
queue ── queues/crawl.ts ───── server/sync/sync-crawl.ts, sync-subtree.ts ───┤
                                                                             ├── sync-rows.ts ── D1
                                                                             └── google-drive.ts ── Google Drive
```

## Code map

| Path                                      | Responsibility                                                                                                                                          |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `env.ts`, `src/bindings.d.ts`             | The five environment variables and their types.                                                                                                         |
| `src/shared/drive.ts`                     | Drive-wide constants and the small public description of a configured drive.                                                                            |
| `src/shared/view-models.ts`               | The loader contracts the browser renders: `ListedFile`, directory, file, locked and embed pages.                                                        |
| `src/shared/file-kind.ts`                 | Maps a mime type to the kind a page shows: its viewer or its icon.                                                                                      |
| `src/shared/kind-display.ts`              | The one table of each kind's icon and label, used by listings, file pages and search.                                                                   |
| `src/shared/format.ts`                    | Size and date formatting shared by server rendering and hydration.                                                                                      |
| `src/shared/url-names.ts`                 | Turns file names into URL names and raw browse paths back into names.                                                                                   |
| `src/shared/share-code.ts`                | The one definition of a short code's alphabet, length, typing aliases and random generation.                                                            |
| `src/client/design-system/`               | The shared controls and surfaces: actions, fields, page headers, list panels and status states.                                                         |
| `src/client/browse/`                      | The browse view: directory, file, navigation, tabs and breadcrumbs.                                                                                     |
| `src/client/viewers/`                     | Image, media, PDF and Office viewers.                                                                                                                   |
| `src/client/access/`, `src/client/share/` | The password gate and copy-link control.                                                                                                                |
| `src/client/runtime/stale-chunks.ts`      | Reloads a tab whose old build cannot load the destination page.                                                                                         |
| `src/client/styles/app.css`               | Tokens, browser defaults, focus outlines and scrollbars. It holds no page layout; a component's scoped style owns its own.                              |
| `src/server/platform/config.ts`           | Parses and checks `DRIVES` into `DriveConfig`: each drive's id, which keys its rows and URLs.                                                           |
| `src/server/platform/db.ts`               | The Kysely query builder over the schema's tables, and `all` and `batch`, which run its queries on D1. [Data access](#data-access) covers it.           |
| `src/server/integrations/google-drive.ts` | Every Google API call: tokens, the crawl's folder listing, the My Drive root ID, changes, file bytes and Workspace exports.                             |
| `src/server/catalog/listing.ts`           | Reads `drive_items` for pages with `readPath`: the crawl state, the walk from URL names to a file, and a folder's listing.                              |
| `src/server/catalog/item-urls.ts`         | Derives the URL of indexed files from their chain of parents.                                                                                           |
| `src/server/catalog/file-link.ts`         | Resolves a Drive object ID to its current browse path for `/id/`, embeds and short links, applying the visitor's folder locks.                          |
| `src/server/browse/page.ts`               | Reads a browse URL's drive and names, and builds its page view model.                                                                                   |
| `src/server/browse/page-meta.ts`          | Titles, descriptions and OpenGraph metadata of browse pages.                                                                                            |
| `src/server/browse/preview.ts`            | Renders a code or Markdown file to HTML for its page and caches the HTML in KV.                                                                         |
| `src/server/browse/embed.ts`              | Builds the `/embed/<id>` page or sends Google's player.                                                                                                 |
| `src/server/search/search.ts`             | Name search through `drive_items_fts`, minus the contents of folders the visitor has not unlocked.                                                      |
| `src/server/share/share-links.ts`         | Creates and reads `/s/<code>` links and owns their D1, KV and per-isolate caches.                                                                       |
| `src/server/access/crypto.ts`             | HMAC signing of stream tokens and unlock cookies, PBKDF2 passwords.                                                                                     |
| `src/server/access/folder-access.ts`      | The password check against `folder_passwords`, the unlock cookie, and the lock checks shared by the page service, `/api/unlock` and search.             |
| `src/server/media/media-stream.ts`        | Serves a file's bytes for `/api/stream`: an MP4 with `moov` at the end as its faststart view, anything else as Drive stores it.                         |
| `src/server/media/media-layout.ts`        | Reads an MP4's top-level boxes, patches the chunk offsets in `moov`, and maps a byte range of the faststart view to ranges of the stored file.          |
| `src/server/media/media-layouts.ts`       | Stores each MP4's layout in `drive_items.media_layout`: the probe of one file, and the layouts pass that probes a drive's pending files ahead of views. |
| `src/server/sync/drive-sync.ts`           | `syncDrive`: runs the change feed, or claims a crawl and queues its next message.                                                                       |
| `src/server/sync/sync-feed.ts`            | The change feed: applies Google's changes from the stored page token.                                                                                   |
| `src/server/sync/sync-crawl.ts`           | The crawl's start and steps, and its end, which deletes unreachable rows and replays the feed.                                                          |
| `src/server/sync/sync-subtree.ts`         | Lists the contents of folders the feed brought in, one level a step.                                                                                    |
| `src/server/sync/sync-rows.ts`            | The statements the writers share: the guarded upsert of `drive_items` rows and the deletes of unlisted rows and subtrees.                               |
| `db/schema.ts`, `db/migrations/`          | The D1 schema and its migrations. Void generates the migrations from the drizzle schema.                                                                |
| `pages/index.*`, `pages/[...path].*`      | `/` loads the first drive's root. Every `/<id>/<path>` URL goes through `routePage`, then `loadPage`, which sets the status from its result.            |
| `pages/search.*`                          | The `/search?q=` page. Its loader runs `searchIndex` and lists the results as links.                                                                    |
| `pages/embed/[fileId].*`                  | The `/embed/<id>` player for another site's frame, with no layout.                                                                                      |
| `pages/layout.vue`                        | Page chrome and the search box.                                                                                                                         |
| `routes/api/stream/[fileId].ts`           | Checks the stream token and hands the request to `streamMedia`.                                                                                         |
| `routes/api/export/[fileId].ts`           | Exports a Google Docs, Sheets, Slides or Drawing file. `as=pdf` serves a PDF inline for the viewer.                                                     |
| `routes/api/search.ts`                    | Returns the results of `searchIndex` as JSON.                                                                                                           |
| `routes/api/share.ts`                     | Validates the object against the index and the visitor's locks, then creates or returns its short-link code.                                            |
| `routes/s/[code].ts`                      | Rate-limits a short-link open, reads its immutable target and redirects to the target's current location.                                               |
| `routes/id/[fileId].ts`                   | Redirects a Drive ID to the path `fileLink` reads from the file's chain, or to Google.                                                                  |
| `routes/robots.txt.ts`                    | Serves `/robots.txt`: AI crawlers are shut out, and every crawler stays off `/api/`.                                                                    |
| `routes/api/unlock.ts`                    | Rate-limits attempts, verifies a folder password and sets the unlock cookie.                                                                            |
| `routes/api/webhook/[driveIdx].ts`        | Receives Drive change notifications and calls `syncDrive`.                                                                                              |
| `crons/sync.ts`                           | Calls `syncDrive` for every drive on a schedule, then queues a layouts pass for a drive with MP4s that have no layout.                                  |
| `queues/crawl.ts`                         | Full crawl of a drive, the feed's subtree steps and the layouts pass.                                                                                   |
| `scripts/set-password.ts`                 | CLI that hashes a folder password and stores it in D1 through `scripts/store-password.ts`.                                                              |
| `tests/`                                  | Unit, render, binding, script and end-to-end-flow tests. `tests/support/` holds the in-memory Drive, the `void/testing` platform and table helpers.     |

## A page read

`pages/[...path].server.ts` hands the raw URL path to `routePage` in
[src/server/browse/page.ts](../src/server/browse/page.ts), which reads the drive
id and passes the names to `loadPage`. One D1 batch reads the drive's crawl
state, walks the names to Drive IDs with a recursive query, finds which folders
on the walk hold a row in `folder_passwords`, and lists a folder: the one a URL
that ends in `/` names, or else the one that holds the file. The walk applies
the [URL rule](browsing.md#duplicate-names) the listing applies, so a URL and
the listing that produced it agree; both go through `src/shared/url-names.ts`,
the one implementation of the rule. The page answers 503 until the drive's first
crawl ends. If a folder on the walk holds a password the `drive_unlock` cookie
does not cover, the page shows the password form. Otherwise it shows the
listing, or takes a file's metadata from its index row, signs a stream token,
and picks the previous and next file of its kind from the listing. A page makes
one D1 round trip, writes nothing, and never asks Google for a listing.

Pages and search read D1 through `reader`, a session that lets D1 answer from
the nearest read replica. Such a read may trail the primary by a moment. The
index already trails Drive by up to one cron tick, so this adds no new kind of
staleness.

A stream token is valid until the end of the next whole hour. Every page view of
a file in the same hour gets the same token, so its stream URL stays the same
and the browser can reuse what it cached. File bytes reach the browser through
`/api/stream/<fileId>?d=<drive>&t=<token>`, which verifies the token and fetches
the bytes with the drive's access token. An MP4 whose `moov` box sits after its
media data is served as its faststart view:
[src/server/media/media-layout.ts](../src/server/media/media-layout.ts) owns the
layout, the probe and the range mapping.

A loader returns exactly one prop, `page`, whose `type` says what to show. Void
declares a page component's props from the keys of the first props it renders,
once per Worker isolate and once per browser session, so a loader whose answers
had different keys would break a later page's render. The props reach the
browser as JSON, so they carry only each drive's `idx`, `name` and `kind`, never
its credentials.

A deploy leaves open tabs on the old build. Void reloads a tab whose next visit
is answered by another build. When the visit's page file is gone instead,
[src/client/runtime/stale-chunks.ts](../src/client/runtime/stale-chunks.ts)
loads the destination as a new document, once per destination in 30 seconds.

## Short links

`share_links` is app-owned state, not part of the rebuildable index: a code is
never reused or rewritten, so it survives the file's renames, moves and index
rebuilds. The destination is never stored in the link. Opening one resolves the
object through `findFile` at open time, so folder locks apply to the visitor
then, and a rename or move changes only where the redirect leads. The target
lookup layers an isolate LRU, KV and the D1 row;
[src/server/share/share-links.ts](../src/server/share/share-links.ts) owns all
three. [Browsing](browsing.md#sharing) covers the visitor side.

## Writing the index

Only the sync modules write `drive_items`. [Sync](sync.md) owns the crawl, the
feed, the `sync_state` columns and statuses, and the concurrency rule that keeps
the cron, the webhook and the queue from conflicting. What a row holds, and what
it never holds, is in [what the index stores](sync.md#what-the-index-stores).

## Data access

Executable queries are written with Kysely and run on D1 by
[src/server/platform/db.ts](../src/server/platform/db.ts). Kysely only compiles
them: its driver is a dummy, and `all` and `batch` hand the SQL and parameters
to D1. `batch` sends several statements in one round trip, which D1 runs as one
transaction. The camel-case plugin maps `driveIdx` to `drive_idx`.

Drizzle is not a second query builder here. `db/schema.ts` uses it because Void
generates migrations from that schema, and `src/server/platform/db.ts` is the
one application module that imports Drizzle types, to derive the Kysely table
types. Lint forbids every other application import of Drizzle.

D1 bills and caps the rows a query reads, and it keeps no table statistics. The
planner therefore guesses a join order. A guess that put `drive_items` in the
outer loop of the path walk read the whole drive on every page view. A join
whose order matters is written as a `CROSS JOIN`, which SQLite never reorders.
[tests/bindings/performance/read-cost.test.ts](../tests/bindings/performance/read-cost.test.ts)
holds the page, search and crawl paths to a budget of rows read on a 3,100-file
drive.

A module imports another folder's module through the aliases in `package.json`
`imports`, `#src/*`, `#db/*` and `#test/*`, and a sibling with `./`. They live
there and not in `tsconfig.json` `paths`, because Void writes its own `paths`
and a project's `paths` would replace them.

## KV keys

KV holds no folder listing and no file metadata: Cloudflare limits the puts a
day, and D1 holds that data already. A failed put costs only the cache: the page
still shows what it rendered, and the short link still resolves through D1.

| Key                                 | Value                               | Written by                           | Ends when                                    |
| ----------------------------------- | ----------------------------------- | ------------------------------------ | -------------------------------------------- |
| `auth:<drive>:token`                | Access token and its expiry         | `getAccessToken` on a miss           | Expires a minute before Google's token does. |
| `preview:<drive>:<file>:<modified>` | The rendered HTML of a preview      | `renderPreview` on a miss            | Seven days after it is written.              |
| `share:<code>`                      | The drive and object the code names | `createShareLink` or a D1 cache fill | Never expires; the D1 row is authoritative.  |

## Boundaries

- `src/shared/` is runtime-agnostic. It imports neither client nor server code.
- `src/client/` imports shared contracts and other client modules only. It never
  imports `src/server/`, even type-only. Loader contracts such as `ListedFile`,
  `DirectoryPage` and `FilePage` live in `src/shared/view-models.ts` so the two
  sides can share them without sharing implementation.
- `src/server/` never imports Vue or `src/client/`.
- Routes, page loaders, crons and queue consumers are adapters. They parse the
  request and shape the response. The reads, writes and checks they need live in
  the owning module under `src/server/`; a page's view model is built in
  `src/server/browse/page.ts`, not in its loader.
- Every request to Google goes through
  `src/server/integrations/google-drive.ts`. Routes and loaders call it; they
  build no Google URL.
- Only the sync modules write `drive_items`, through the shared statements of
  `src/server/sync/sync-rows.ts`. The upsert writes only each file's own fields.
  The catalog, search and media modules only read it.
- Signing, verifying and password hashing live in `src/server/access/crypto.ts`.
  Reading a folder's password hash lives in
  `src/server/access/folder-access.ts`. Only `scripts/store-password.ts` writes
  `folder_passwords`.
- `src/server/share/share-links.ts` owns `share_links` and every `share:` KV
  key. Routes validate and authenticate requests; they do not build or parse the
  mapping.
- D1 binds at most 100 parameters to a statement. `src/server/sync/sync-rows.ts`
  passes the rows of an insert as one JSON parameter, read with `json_each`, up
  to 200 rows a statement.
- A page assembles the design-system components; it does not restyle them
  through a global selector.

The first three boundaries and the database-tool boundary are enforced by
`no-restricted-imports` in [vite.config.ts](../vite.config.ts).
