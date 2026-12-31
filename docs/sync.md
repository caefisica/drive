# Sync

Folder pages and search read the `drive_items` table in D1
([db/schema.ts](../db/schema.ts)). Two paths write to it:
[src/server/sync/sync-crawl.ts](../src/server/sync/sync-crawl.ts) and
[src/server/sync/sync-feed.ts](../src/server/sync/sync-feed.ts). Both write rows
through [src/server/sync/sync-rows.ts](../src/server/sync/sync-rows.ts). The
`sync_state` table holds one row per drive;
[Architecture](architecture.md#sync_state) describes its columns and statuses.

| Path        | Trigger                        | Writes                                  |
| ----------- | ------------------------------ | --------------------------------------- |
| Crawl queue | A message on the `crawl` queue | Rows for every folder of a drive.       |
| Incremental | Cron, or a Drive webhook       | Files that changed since the last sync. |

The rows hold no URL. See
[what the index stores](architecture.md#what-the-index-stores). The paths may
run concurrently. The [concurrency rule](architecture.md#concurrency-rule)
describes how they avoid conflicting writes.

A new drive needs no setup. The first cron tick or webhook for it queues a crawl
that indexes every folder, and later ticks apply only what changed. Until the
crawl has read every folder, the drive's home and folder pages answer 503 with
an error page that asks the visitor to come back in a few minutes
([listing.ts](../src/server/catalog/listing.ts)).

## Crawl queue

[queues/crawl.ts](../queues/crawl.ts) consumes the `crawl` queue one message at
a time and retries a failed message 3 times. A crawl is a chain of messages for
one drive: one `start`, then one `step` at a time. The feed queues `subtree`
messages for folders it brings in (see [Incremental sync](#incremental-sync)),
and the cron queues `layouts` messages (see [Layouts pass](#layouts-pass)). Each
message queues the next before it is acknowledged. A message of any other shape
is acknowledged and dropped.

```json
{ "type": "start", "driveIdx": 0 }
{ "type": "step", "driveIdx": 0, "epoch": 1 }
{ "type": "subtree", "driveIdx": 0, "folderIds": ["1AbC…"] }
{ "type": "layouts", "driveIdx": 0, "after": 0, "left": 10 }
```

- `start` looks up the drive's root, so a My Drive configured as `root` starts
  at its real ID ([`sync_state.root_id`](architecture.md#sync_state)), and takes
  Drive's current change token. One batch stores both, raises the drive's
  `epoch` by one and puts the root alone on the `crawl_pending` list.
- `step` lists the children of up to 20 pending folders with one Drive query.
  One batch deletes the stored children of those folders that the listing lacks,
  inserts new children and updates the rows that differ from the listing, takes
  the listed folders off the list and puts their subfolders on it. A child that
  matches its row writes nothing, so a crawl of an unchanged drive writes only
  its own progress. A step whose `epoch` is not the drive's current one does
  nothing.
- The step that finds the list empty ends the crawl. It deletes the rows the
  root no longer reaches, such as the contents of a folder a step found deleted,
  sets `crawled_at` and replays the change feed from the token the start took.

`syncDrive` queues `start` for a drive that has no change token. The
[conditions](architecture.md#when-a-crawl-message-is-queued) keep overlapping
ticks and webhooks from queuing it twice and resume a crawl whose message was
lost.

Crawl a drive again by clearing its change token. The next cron tick queues
`start`. `0` is the drive's index:

```sh
vp exec void db execute --remote "UPDATE sync_state SET page_token = NULL WHERE drive_idx = 0"
```

Pages keep serving the drive while a crawl runs, and each folder shows its new
listing once a step has listed it. The change feed waits while a crawl runs, so
changes made meanwhile show when the crawl ends.

## Layouts pass

The stream route serves an MP4 with `moov` at the end as its
[faststart view](architecture.md#viewing-a-path), which needs the file's layout.
The layouts pass stores each layout in `drive_items.media_layout` before anyone
views the file ([media-layouts.ts](../src/server/media/media-layouts.ts)).

- After `syncDrive`, each cron tick checks the partial index
  `idx_di_layout_pending` for an MP4, QuickTime or M4A row of the drive with no
  layout. When it finds one, it queues `layouts` with `left: 10`. Only the cron
  queues a pass, so a burst of webhooks does not start passes that probe the
  same files.
- A `layouts` step takes up to 20 pending rows with `seq` above `after`, probes
  them with at most 40 Drive reads, and stores their layouts in one batch. It
  queues the next step, with `after` set to the last row it probed, while rows
  may remain and `left` is above 1.
- A file whose probe fails is stored as `unknown`. No pass probes it again; its
  next view does. A file that needs more reads than a whole step is stored as
  `passthrough` and served as stored.
- A store lands only while the row's size and modification time match the probed
  version and its layout is still missing or `unknown`.

A step of 20 files reads about 40 rows and writes 20. The upsert clears a layout
when the file's type, size, modification time or shortcut target changes, and
the next tick probes the file again.

## Incremental sync

`syncDrive(driveIdx, env)` is what the cron job and the webhook call. When the
drive has a stored token and no crawl runs, it runs `runIncrementalSync`, which
reads Drive's change feed from that token page by page. For each change it
deletes the row of a removed or trashed file and every row stored under it, and
inserts or updates the row of any other file with its name and parent as Drive
reports them. Unless the drive is a shared drive, the feed covers the whole
Google account, so a file is stored only when its parent is the drive's root, a
folder the index holds, or a folder the same page brings in. Any other file is
deleted from the index with its subtree, which also drops a folder moved out of
the drive. A file whose folder arrives only in a later page stays out until the
next crawl. A renamed or moved folder is one row change, and the URLs below it
follow. Each page is one D1 batch that writes the changes and moves the token to
the next page. After the last page it sets the status to `idle`. On an error it
sets the status to `error` and rethrows, and the next tick resumes from the last
stored token.

The feed names a folder moved into the drive, but none of the files already
inside it. After a page is written, the feed queues one `subtree` message per 20
folders the page stored that the index did not hold before
([sync-subtree.ts](../src/server/sync/sync-subtree.ts)). A `subtree` step lists
those folders with one Drive query, writes their children, and queues `subtree`
messages for the subfolders it found, so the folder fills one level a step. A
step writes nothing while a crawl runs, since the crawl lists the same folders,
nor for a folder that left the index before the step ran. When the send fails,
the feed drops the change token, and the next tick crawls the whole drive.

### Cron

[crons/sync.ts](../crons/sync.ts) runs every 15 minutes (`*/15 * * * *`). It
calls `syncDrive` for every configured drive in parallel, then queues a
[layouts pass](#layouts-pass) for each drive that needs one. Every drive runs to
the end, and when any of them fails the handler throws, so Cloudflare records
the tick as an error. A drive's `status` cannot show a failure that blocks D1
writes, such as the daily write limit, because writing `error` fails too.

### Webhook

`POST /api/webhook/<driveIdx>` calls `syncDrive` right away
([routes/api/webhook/[driveIdx].ts](../routes/api/webhook/[driveIdx].ts)). It
answers 403 unless the `X-Goog-Channel-Token` header equals `WEBHOOK_SECRET`,
compared in constant time, so the route is off while that variable is unset. It
answers 400 when the drive id is not a plain non-negative integer. Otherwise it
answers 200 and syncs after the response.

The app does not register the watch. Register it once per drive with the Drive
API, using an access token for that drive. `token` must equal `WEBHOOK_SECRET`:

```sh
curl -X POST \
  "https://www.googleapis.com/drive/v3/changes/watch?pageToken=<token>&supportsAllDrives=true" \
  -H "Authorization: Bearer <access token>" \
  -H "Content-Type: application/json" \
  -d '{
    "id": "<unique channel id>",
    "type": "web_hook",
    "address": "https://<your host>/api/webhook/0",
    "token": "<WEBHOOK_SECRET>"
  }'
```

Get `<token>` from `changes/startPageToken`. Add `driveId=<id>` to both calls
for a `shared_drive`. A watch channel expires, and the app does not renew it.
The cron job keeps the index current when a channel lapses.
