# Architecture

One Cloudflare Worker, built with Void. It serves Vue pages, a small JSON and
HTML API, a cron job and a queue consumer. Google Drive is the source of files.
D1 holds the index of every file, its search index, folder password hashes,
short-link mappings and each drive's sync state, which pages and search read. KV
holds access tokens, rendered previews and cache copies of short-link mappings.
Only the crawl and the change feed read Google's folder listings.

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

| Path                                      | Responsibility                                                                                                                                              |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `env.ts`, `src/bindings.d.ts`             | The four environment variables and their types.                                                                                                             |
| `src/shared/drive.ts`                     | Drive-wide constants and the small public description of a configured drive.                                                                                |
| `src/shared/view-models.ts`               | The loader contracts the browser renders: `ListedFile`, directory, file, locked and embed pages.                                                            |
| `src/shared/file-kind.ts`                 | Maps a mime type to the kind a page shows: its viewer or its icon.                                                                                          |
| `src/shared/kind-display.ts`              | The one table of each kind's icon and label, used by listings, file pages and search.                                                                       |
| `src/shared/format.ts`                    | Size and date formatting shared by server rendering and hydration.                                                                                          |
| `src/shared/url-names.ts`                 | Turns file names into URL names and raw browse paths back into names. [URL names](#url-names) describes the code path.                                      |
| `src/shared/share-code.ts`                | The one definition of a short code's alphabet, length, typing aliases and random generation, shared by the Worker and the copy button.                      |
| `src/client/design-system/`               | The shared controls and surfaces: actions, fields, page headers, list panels and status states.                                                             |
| `src/client/browse/`                      | The browse view: directory, file, navigation, tabs and breadcrumbs.                                                                                         |
| `src/client/viewers/`                     | Image, media, PDF and Office viewers.                                                                                                                       |
| `src/client/access/`, `src/client/share/` | The password gate and copy-link control.                                                                                                                    |
| `src/client/runtime/stale-chunks.ts`      | Reloads a tab whose old build cannot load the destination page.                                                                                             |
| `src/client/styles/app.css`               | Tokens, browser defaults, focus outlines and scrollbars.                                                                                                    |
| `src/server/platform/config.ts`           | Parses and checks `DRIVES` into `DriveConfig`: each drive's id, which keys its rows and URLs.                                                               |
| `src/server/platform/db.ts`               | The Kysely query builder over the schema's tables, and `all` and `batch`, which run its queries on D1. [Queries](#queries) covers it.                       |
| `src/server/integrations/google-drive.ts` | Every Google API call: tokens, the crawl's folder listing, the My Drive root ID, changes, file bytes and Workspace exports. The token's [KV key](#kv-keys). |
| `src/server/catalog/listing.ts`           | Reads `drive_items` for pages with `readPath`: whether a drive's crawl is done, the walk from URL names to a file, and a folder's listing in Drive's order. |
| `src/server/catalog/item-urls.ts`         | Derives the URL of indexed files from their chain of parents, with every segment named by ID.                                                               |
| `src/server/catalog/file-link.ts`         | Resolves a Drive object ID to its current browse path for `/id/`, embeds and short links, applying the visitor's folder locks.                              |
| `src/server/browse/page.ts`               | Reads a browse URL's drive and names, and builds its page view model.                                                                                       |
| `src/server/browse/page-meta.ts`          | Titles, descriptions and OpenGraph metadata of browse pages.                                                                                                |
| `src/server/browse/preview.ts`            | Renders a code or Markdown file to HTML for its page, up to 1 MB, and caches the HTML in KV.                                                                |
| `src/server/browse/embed.ts`              | Builds the `/embed/<id>` page or sends Google's player.                                                                                                     |
| `src/server/search/search.ts`             | Name search through `drive_items_fts`, minus the contents of folders the visitor has not unlocked. [Search](#search) covers it.                             |
| `src/server/share/share-links.ts`         | Creates and reads `/s/<code>` links and owns their D1, KV and per-isolate caches. [Short links](#short-links) covers the flow.                              |
| `src/server/access/crypto.ts`             | HMAC signing of stream tokens and unlock cookies, PBKDF2 passwords.                                                                                         |
| `src/server/access/folder-access.ts`      | The password check against `folder_passwords`, the unlock cookie, and the lock checks shared by the page service, `/api/unlock` and search.                 |
| `src/server/media/media-stream.ts`        | Serves a file's bytes for `/api/stream`: an MP4 with `moov` at the end as its faststart view, anything else as Drive stores it.                             |
| `src/server/media/media-layout.ts`        | Reads an MP4's top-level boxes, patches the chunk offsets in `moov`, and maps a byte range of the faststart view to ranges of the stored file.              |
| `src/server/media/media-layouts.ts`       | Stores each MP4's layout in `drive_items.media_layout`: the probe of one file, and the layouts pass that probes a drive's pending files ahead of views.     |
| `src/server/sync/drive-sync.ts`           | `syncDrive`: runs the change feed, or claims a crawl and queues its next message.                                                                           |
| `src/server/sync/sync-feed.ts`            | The change feed: applies Google's changes from the stored page token.                                                                                       |
| `src/server/sync/sync-crawl.ts`           | The crawl's start and steps, and its end, which deletes unreachable rows and replays the feed.                                                              |
| `src/server/sync/sync-subtree.ts`         | Lists the contents of folders the feed brought in, one level a step.                                                                                        |
| `src/server/sync/sync-rows.ts`            | The statements the writers share: the guarded upsert of `drive_items` rows and the deletes of unlisted rows and subtrees.                                   |
| `db/schema.ts`, `db/migrations/`          | The D1 schema and its migrations. Void generates the migrations from the drizzle schema.                                                                    |
| `pages/index.*`, `pages/[...path].*`      | `/` loads the first drive's root. Every `/<id>/<path>` URL goes through `routePage`, then `loadPage`, which sets the status from its result.                |
| `pages/search.*`                          | The `/search?q=` page. Its loader runs `searchIndex` and lists the results as links.                                                                        |
| `pages/embed/[fileId].*`                  | The `/embed/<id>` player for another site's frame, with no layout.                                                                                          |
| `pages/layout.vue`                        | Page chrome and the search box.                                                                                                                             |
| `routes/api/stream/[fileId].ts`           | Checks the stream token and hands the request to `streamMedia`.                                                                                             |
| `routes/api/export/[fileId].ts`           | Exports a Google Docs, Sheets, Slides or Drawing file. `as=pdf` serves a PDF inline for the viewer.                                                         |
| `routes/api/search.ts`                    | Returns the results of `searchIndex` as JSON.                                                                                                               |
| `routes/api/share.ts`                     | Validates the object against the index and the visitor's locks, then creates or returns its short-link code.                                                |
| `routes/s/[code].ts`                      | Rate-limits a short-link open, reads its immutable target and redirects to the target's current location.                                                   |
| `routes/id/[fileId].ts`                   | Redirects a Drive ID to the path `fileLink` reads from the file's chain, or to Google.                                                                      |
| `routes/robots.txt.ts`                    | Serves `/robots.txt`: AI crawlers are shut out, and every crawler stays off `/api/`. Their crawls of folder pages used most of the D1 row reads.            |
| `routes/api/unlock.ts`                    | Rate-limits attempts, verifies a folder password and sets the unlock cookie.                                                                                |
| `routes/api/webhook/[driveIdx].ts`        | Receives Drive change notifications and calls `syncDrive`.                                                                                                  |
| `crons/sync.ts`                           | Calls `syncDrive` for every drive on a schedule, then queues a layouts pass for a drive with MP4s that have no layout.                                      |
| `queues/crawl.ts`                         | Full crawl of a drive (a start, then steps of up to 20 folders, each queuing the next), the feed's subtree steps and the layouts pass.                      |
| `scripts/set-password.ts`                 | CLI that hashes a folder password and stores it in D1 through `scripts/store-password.ts`.                                                                  |
| `tests/`                                  | Unit, render, binding, script and end-to-end-flow tests. `tests/support/` holds the in-memory Drive, the `void/testing` platform and table helpers.         |

## Viewing a path

`pages/[...path].server.ts` hands the raw URL path to `routePage` in
`src/server/browse/page.ts`. `src/shared/url-names.ts` parses it by the
[URL rule](browsing.md#urls); `routePage` reads the drive id and passes the
names to `loadPage`. One D1 batch reads the drive's crawl state, walks the names
to Drive IDs with a recursive query, finds which folders on the walk hold a row
in `folder_passwords`, and lists a folder: the one a URL that ends in `/` names,
or else the one that holds the file. The page answers 503 until the drive's
first crawl ends, whatever the depth of the path. If a folder on the walk holds
a password and the `drive_unlock` cookie does not cover it, the page shows the
password form. Otherwise it shows the listing, or takes a file's metadata from
its index row, signs a stream token, and picks the previous and next file of its
kind from its folder's listing. A page makes one D1 round trip, writes nothing,
and never asks Google for a listing.

Pages and search read D1 through `reader`, a session that lets D1 answer from
the nearest read replica. Such a read may trail the primary by a moment. The
index already trails Drive by up to one cron tick, so this adds no new kind of
staleness.

A stream token is valid until the end of the next whole hour. Every page view of
a file in the same hour gets the same token, so its stream URL stays the same
and the browser can reuse what it cached.

A code or Markdown file of up to 1 MB also gets a preview. `renderPreview` first
reads `preview:<drive>:<file>:<modifiedTime>` from KV. On a miss it fetches the
bytes from Drive, renders them and stores the HTML for seven days. An edit
changes the modified time, so it reads a new key. Shiki loads each language's
grammar on first use and runs on its JavaScript regex engine, so the Worker
ships no Oniguruma WASM. A larger file is offered only as a download.

The loader's props reach the browser as JSON, so they carry only each drive's
`idx`, `name` and `kind`, never its credentials.

A page loader returns exactly one prop, `page`, whose `type` says what to show.
Void declares a page component's props from the keys of the first props it
renders, once per Worker isolate and once per browser session. A loader whose
answers had different keys would push a later page's props into attributes and
break its render. A missing path renders `pages/_not-found.vue`, and a drive
without a finished crawl renders `pages/_error.vue` with status 503 and
`Retry-After: 300`.

A deploy leaves open tabs on the old build. Void reloads a tab whose next visit
is answered by another build. When the visit's page file is gone instead,
[src/client/runtime/stale-chunks.ts](../src/client/runtime/stale-chunks.ts)
loads the destination as a new document, once per destination in 30 seconds.

File bytes reach the browser through `/api/stream/<fileId>?d=<drive>&t=<token>`,
which verifies the token and fetches the bytes with the drive's access token.
`d` must be a non-negative integer, or the route answers 400.

A player shows no frame until it has read the `moov` box, the file's index. An
MP4 saved with `moov` after its media data makes the player read the start, seek
to the end and come back. `src/server/media/media-stream.ts` serves such a file
as its faststart view instead, without writing to Drive:

1. It reads the file's size, modification time, type and stored layout from
   `drive_items`. Files that are not MP4, QuickTime or M4A, and files missing
   from the index, are proxied as stored, `Range` included.
2. The layout comes from `drive_items.media_layout`. The cron's
   [layouts pass](sync.md#layouts-pass) fills it ahead of views, so a view
   usually finds it. A file with no layout yet, or one the pass could not read,
   is probed by the view, which stores the result. `probeLayout` reads the
   top-level boxes with range requests: the first 64 KB, then the rest of the
   file in one read when that rest is at most 16 MB plus 64 KB, or else each box
   header on its own. A file whose `moov` follows the first `mdat` gets the
   layout `moov-end`, with the offset of that `mdat` and the position of `moov`.
   Every other file, including fragmented ones, gets `passthrough`.
3. The view is the bytes before the first `mdat`, then `moov` with every `stco`
   and `co64` chunk offset shifted by the size of `moov`, then the rest of the
   file without the old `moov`. It has the size of the stored file.
4. A request's range maps to at most four parts. The route fetches the stored
   parts from Drive with one range request each, and `moov` whole when the range
   covers it. The request that ran the probe reuses the `moov` the probe read.
   It answers 200 or 206 with its own `Content-Range` and no `ETag`.

A 32-bit chunk offset that would overflow, a `moov` larger than 16 MB, or a read
that fails during the probe leaves the file served as stored.

## Short links

`share_links` is app-owned state, not part of the rebuildable index. A row is an
eight-character random Crockford-base32 `code`, the `(drive_idx, file_id)` it
names and its creation time. The primary key makes one object of one code, and
the unique `(drive_idx, file_id)` key makes one code of one object. Nothing
updates or deletes a row: a link is immutable, and a rename or move changes only
the destination resolved from the index.

`POST /api/share` first validates the drive and object ID, then resolves the
object through `findFile` with the visitor's unlock cookie. Missing, unreachable
or hidden objects answer 404 before any write. Creation sends one random-code
insert with `ON CONFLICT DO NOTHING` and a select of the object's code in one D1
batch. The unique keys decide a concurrent create: both callers return the code
that exists. A random collision against another object leaves nothing to select,
so another random code is tried. The returned mapping is then written to KV.

`GET /s/<code>` normalizes a typed Crockford code (case and the `o`/`i`/`l`
aliases), rejects anything else, and applies `SHARE_LIMITER`, 30 opens or
creates per minute for one visitor IP and action. Its target lookup has three
layers:

1. an LRU in the Worker isolate, because the mapping is immutable;
2. KV key `share:<code>`, an immutable shared copy;
3. the primary-key lookup in D1, with concurrent misses in one isolate joined by
   a single-flight promise.

A cold open therefore costs one indexed lookup plus `findFile`'s one D1 batch,
while a hot open in one isolate costs no D1 row. A miss is not cached. KV has no
compare-and-set, so a negative entry could hide a link created just after it;
the rate limit is the correct protection against repeated invented codes.

The destination is never stored in the link. `shareDestination` calls `findFile`
scoped to the mapping's drive, so folder locks are enforced for the visitor at
open time. An object missing from the index, detached from its root or hidden
from the visitor falls back to its Google Drive URL. The response is always
`302` and `Cache-Control: no-store`.

A protected object is resolved for every visitor. A public object's browse path
is visitor-independent, so its destination may stay in the isolate LRU for five
seconds. That bound serves a viral link without a D1 read on every open. Within
it, a rename can redirect to the old location; if a lock appears, the browse
page still enforces it. The staleness is the same kind the D1 read replicas and
the sync already allow.

## URL names

A URL is a drive id and one URL name per folder on the way down.
[Browsing](browsing.md#duplicate-names) states the rule. The code applies it in
one place, `src/shared/url-names.ts`, and every listing and lookup goes through
it:

- A listing from `readPath` holds the whole folder, because whether a name is
  shared depends on every other file of the folder. Folder pages list through
  it. It orders folders first, then names without regard to case, then the
  newest file.
- The walk in `readPath` is the lookup for the same rule. A plain segment
  matches a file only when no sibling shares its name, so a URL and the listing
  that produced it agree.
- Search derives each result's link from its chain of parents in `drive_items`,
  up to the drive's root, which for a My Drive is `sync_state.root_id`. The
  matches and their chains come from one statement. For each folder on the
  chain, the statement also asks the index whether a sibling shares its name,
  through `idx_di_siblings`. That is the test the walk makes, so a result link
  carries the URL names the folders list. A file whose chain does not reach the
  root, because a folder on the way is not indexed, links to the drive.

### What the index stores

A `drive_items` row holds only what Drive says about one file: its ID, parent,
raw name, kind, size and modification time. An MP4's row also holds its
`media_layout`, which the upsert clears when the file's type, size, modification
time or shortcut target changes, and keeps through a rename or a move. No row
holds a URL, a path or a suffix. The path of a file below a folder that was
renamed or moved is correct the moment that folder's row changes.

A shortcut has a row of its own. Its `mime_type` is its target's, and
`shortcut_target_id` holds the target's ID. A listing shows the shortcut as its
target and links to it by its own name. Opening it shows the target's content,
and a shortcut to a folder lists the target's files. The crawl does not follow a
shortcut, so a target outside the drive's tree lists nothing unless the crawl
reaches it through its own parents.

### Concurrency rule

Three writers touch `drive_items`: the cron, the webhook and the crawl queue.
The cron and the webhook both run the change feed. Each writer inserts or
updates a row as a function of one file, takes nothing from any other row, and
computes no URL. Whichever order they interleave in, no two files get the same
URL name and no file gets another file's URL.

The feed and the crawl never write at the same time. `sync_state.status` holds
which one runs, and the feed does not start while it is `crawling`. A crawl
takes the change token before it lists any folder and replays the feed from it
when it ends. A change made while the crawl ran is therefore applied after every
listing, however late a step wrote its folder, and a move or a removal wins
without comparing times.

Each write checks, in the statement itself, that the drive's state is still the
one its writer read: the same `page_token` while `syncing`, or the same `epoch`
while `crawling`. A D1 batch runs every statement even when an earlier one
matched no row, so a check in one statement would not stop the rest. A feed page
that a new crawl overtook, or a step of a crawl that a new one replaced, writes
nothing.

Each crawl raises `sync_state.epoch`, and its messages carry that number. A step
deletes the children of the folders it listed that the listing lacks: files
deleted, trashed or moved out of the tree. When the crawl ends it deletes the
rows the root no longer reaches, which are the contents of deleted folders and
files the feed wrote outside the root. Both the crawl and the feed update a row
only when a field differs, because D1 bills every row written.

The feed deletes the row of a removed or trashed file, with the rows stored
under it. It also deletes a row whose file is now named `.password`, and writes
no row for such a file, because listings and search hide it.

A folder page shows a change once the feed has applied it: at the next cron tick
(every 15 minutes), or at once when a webhook arrives.

## Indexing

Each configured drive has one `sync_state` row. A drive is indexed in two
phases: an initial crawl that walks every folder, then incremental syncs that
apply Google's change feed from a stored page token.

`syncDrive` ([src/server/sync/drive-sync.ts](../src/server/sync/drive-sync.ts))
is the entry point for both. The cron (`crons/sync.ts`) and the webhook
(`routes/api/webhook/[driveIdx].ts`) call it. It runs an incremental sync when
the drive has a page token and no crawl runs. Otherwise it queues the crawl's
`start` message, or the next `step` of a crawl that went silent. [Sync](sync.md)
covers the behavior of each path.

## sync_state

| Column             | Meaning                                                                  |
| ------------------ | ------------------------------------------------------------------------ |
| `page_token`       | Cursor into the change feed. Null until a crawl has started.             |
| `last_synced_at`   | When an incremental sync last finished.                                  |
| `crawled_at`       | When a crawl last ended. Null until the first one has.                   |
| `epoch`            | The number of the drive's latest crawl. See the concurrency rule.        |
| `crawl_touched_at` | When a crawl was last claimed, started or advanced. Null when none runs. |
| `root_id`          | The real ID of the drive's root, stored by the crawl's `start`.          |
| `status`           | One of the values below.                                                 |

`root_id` exists because Google reports a My Drive's real root ID, not the
`root` alias, as the parent of its top-level files, and `drive_items` rows match
on the real ID. The crawl's `start` asks Google for it with `resolveFolderId`
and stores it with the crawl's first state. Pages and search read it with the
rest of the drive's state and never ask Google. A drive whose row lacks it
answers as not crawled. A shared drive's `rootId` is its real ID already. If the
refresh token at a drive id is replaced by one for a different account, re-crawl
the drive: the stored root and every indexed row belong to the old account.

`crawled_at` decides what a page does. While it is null, folder pages answer 503
with a message, because the index is partial. A later crawl leaves it set, so
pages keep serving the previous crawl's rows until it ends. The crawl keeps one
`crawl_pending` row per folder still to list. The `start` inserts the root. A
`step` removes the folders it listed and inserts their subfolders in one batch.

### Statuses

| Status     | Written by                                                       | Meaning                                                  |
| ---------- | ---------------------------------------------------------------- | -------------------------------------------------------- |
| `idle`     | Column default. `runIncrementalSync` when it finishes.           | No work in progress.                                     |
| `crawling` | `syncDrive` when it claims a crawl. Kept until the crawl ends.   | A crawl is queued or running.                            |
| `syncing`  | `runIncrementalSync` when it starts, also at the end of a crawl. | An incremental sync is applying changes.                 |
| `error`    | `runIncrementalSync` when it throws.                             | The last incremental sync failed. The next tick retries. |

### When a crawl message is queued

`syncDrive` claims a crawl in one SQL statement, so overlapping ticks and
webhooks queue one message. It claims when the drive is in `DRIVES` and either:

1. The drive has no `page_token` and no crawl runs. It queues `start`.
2. A crawl runs and `crawl_touched_at` is missing or at least 15 minutes old,
   because a message failed 3 times or was lost. It queues `start` if the crawl
   has no token yet, or else a `step` of the current `epoch`, which resumes from
   the folders still pending.

Every start and step touches `crawl_touched_at`, so a crawl that moves is never
claimed twice. If the queue send fails, the claim is released and the next tick
retries.

## Search

`drive_items_fts` is an FTS5 table over `drive_items.name` with the trigram
tokenizer and diacritics removed. Its rowid is `drive_items.seq`, and triggers
on `drive_items` keep it current, so the sync code never writes it.

A query splits into phrases at whitespace. The trigram tokenizer matches nothing
shorter than three characters, so a shorter word joins the phrase before it, or
the word after it when it comes first: `física 3` is one phrase. Each phrase is
quoted, so its punctuation and FTS operators match literally, and a name must
hold every phrase, in any order. `/api/search` and `/search` refuse a query with
no phrase of three characters.

`searchIndex` reads the 200 matches FTS5 ranks first, with their parent chains,
the stored root IDs and every folder that holds a password, in one D1 batch. It
drops each match below a folder the visitor has not unlocked. It orders the rest
by the number of phrases that start a word in the name, then by shorter name,
and returns the first 50. Each hit carries `folder`, the names of the folders
above it. `more` is true when matches were left out, which includes a search
that reached the 200-match read.

## Password rows

`folder_passwords` holds one PBKDF2 hash per `(drive_idx, folder_id)`. The
folder ID is the one the operator gave `scripts/set-password.ts`, so a locked My
Drive root is stored under `root`, and the unlock cookie names it the same way.
Search maps `root` to the stored root ID. A drive with a `root` password and no
stored root hides all its files from search.

`/api/unlock` allows 10 attempts a minute for one visitor IP, drive and folder,
through the `UNLOCK_LIMITER` rate-limit binding, and answers 429 beyond that.
Each PBKDF2 check costs real CPU, so the limit is what keeps password guessing
from spending the Worker's CPU time.

## KV keys

KV holds no folder listing and no file metadata: Cloudflare limits the puts a
day, and D1 holds that data already. The token and preview entries expire. A
share entry has no expiry because its mapping is immutable, but it is only a
cache copy and can be rebuilt from `share_links`.

| Key                                 | Value                               | Written by                           | Ends when                                    |
| ----------------------------------- | ----------------------------------- | ------------------------------------ | -------------------------------------------- |
| `auth:<drive>:token`                | Access token and its expiry         | `getAccessToken` on a miss           | Expires a minute before Google's token does. |
| `preview:<drive>:<file>:<modified>` | The rendered HTML of a preview      | `renderPreview` on a miss            | Seven days after it is written.              |
| `share:<code>`                      | The drive and object the code names | `createShareLink` or a D1 cache fill | Never expires; the D1 row is authoritative.  |

A drive writes one `auth:` put each time its token has expired and a request
needs it, which is every 3,540 seconds at the most often: 25 puts a day. Several
requests that find the token expired at the same moment on different isolates
each write it. A preview writes one put per previewable file and version a week.
A share writes one put per shared object, plus one after a rare KV loss or a
cold isolate whose KV read failed. A failed put, such as one past the daily
write limit, costs only the cache: the page still shows the preview it rendered,
and the short link still resolves through D1.

## Browser views

`src/client/styles/app.css` holds the color and font tokens, browser defaults,
focus outlines and scrollbars. It holds no page layout. A Vue component's scoped
`<style>` owns the layout and appearance of that component. `ActionControl` and
`TextField` size the shared actions and fields, `PageHeader` sets the title
hierarchy, and `ListPanel` and `StatusState` shape the list and status surfaces.
A page assembles those components; it does not restyle them through a global
selector.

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
- Only the sync modules write `drive_items`. `src/server/sync/sync-rows.ts`
  holds the upsert and deletes that the crawl, the feed and the subtree steps
  share, and `src/server/sync/sync-crawl.ts` adds the crawl's delete of
  unreachable rows. The upsert writes only each file's own fields.
  `src/server/catalog/listing.ts`, `src/server/catalog/item-urls.ts`,
  `src/server/search/search.ts` and `src/server/media/media-stream.ts` only read
  it.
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

The first three boundaries and the database-tool boundary below are enforced by
`no-restricted-imports` in [vite.config.ts](../vite.config.ts).

## Queries

Executable queries are written with Kysely and run on D1 by
`src/server/platform/db.ts`. Kysely only compiles them: its driver is a dummy,
and `all` and `batch` hand the SQL and parameters to D1. `batch` sends several
statements in one round trip, which D1 runs as one transaction.

Drizzle is not a second query builder here. `db/schema.ts` uses it because Void
generates migrations from that schema. `src/server/platform/db.ts` is the one
application module that imports Drizzle types, to derive the Kysely table types
from the schema. Application modules write queries with Kysely, so recursive
CTEs, `CROSS JOIN` ordering and JSON parameters stay type-checked instead of
becoming SQL fragments. The camel-case plugin maps `driveIdx` to `drive_idx`.

`void/db`, the default, is a schema-aware Drizzle client. Void's own D1 guide
documents Kysely over the raw binding as an alternative query layer, so this is
a documented choice, not a departure. It was re-evaluated in December 2026
against the installed `void/db`, and the reasons hold:

- Round trips are not one of them. Drizzle's D1 `batch` is a real single-round
  trip batch over typed results, and `void/db` manages session bookmarks. The
  one-round-trip page read would survive adoption.
- Types are. Drizzle models plain CTEs but has no recursive CTE support, so the
  path walk would become unchecked `sql` text. Kysely type-checks it against the
  schema today, column references included. The write path is in the same
  position: `json_each` bulk inserts under the 100-parameter cap, guarded writes
  and the conditional upsert that preserves a media layout are D1-specific SQL
  that Drizzle would hold as unchecked text too.
- Materialized paths do not change the answer. An ancestor-ID column would turn
  the upward chain into one `IN` lookup and the subtree delete into a prefix
  delete, but a folder move would then rewrite every descendant's row, an
  unbounded billed write where the index now writes one row. And the downward
  walk still cannot use it: resolving URL segments without recursion means
  reading every same-named row in the drive and finishing in JavaScript, which
  breaks the read-cost budget on the hot path, or constraining rows by depth,
  which a shortcut crossing breaks. The walk is recursive because path
  resolution is recursive.

Re-evaluate if Drizzle models recursive CTEs. Until then the choice is the
type-safe and cost-safe option.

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
