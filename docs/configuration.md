# Configuration

The app reads four variables, declared in [env.ts](../env.ts). For local
development put them in `.env`, the only dotenv file Void reads. For production
see [Deploying](deploying.md).

| Variable         | Required | Purpose                                                                                     |
| ---------------- | -------- | ------------------------------------------------------------------------------------------- |
| `DRIVES`         | yes      | JSON array of drives to serve.                                                              |
| `STREAM_SECRET`  | yes      | HMAC key for stream and export links. See [signed links](folder-passwords.md#signed-links). |
| `UNLOCK_SECRET`  | yes      | HMAC key for the folder-unlock cookie. See [unlock](folder-passwords.md#unlock).            |
| `WEBHOOK_SECRET` | no       | Token Google sends to `/api/webhook/<index>`. See [webhook](sync.md#webhook).               |

Generate each secret with `openssl rand -base64 32`. A `.env` looks like this:

```sh
DRIVES='[{"name":"My Drive","kind":"my_drive","rootId":"root","clientId":"…","clientSecret":"…","refreshToken":"…"}]'
STREAM_SECRET=<openssl rand -base64 32>
UNLOCK_SECRET=<openssl rand -base64 32>
# WEBHOOK_SECRET=<openssl rand -base64 32>
```

## DRIVES

`DRIVES` is a JSON array. Each entry describes one drive. The type is
`DriveConfig` in [src/config.ts](../src/config.ts).

```json
[
  {
    "name": "My Drive",
    "kind": "my_drive",
    "rootId": "root",
    "clientId": "…apps.googleusercontent.com",
    "clientSecret": "…",
    "refreshToken": "…"
  },
  {
    "name": "Physics Dept",
    "kind": "shared_drive",
    "rootId": "<shared drive id>",
    "clientId": "…",
    "clientSecret": "…",
    "refreshToken": "…"
  },
  {
    "name": "Shared Docs",
    "kind": "folder",
    "rootId": "<folder id>",
    "clientId": "…",
    "clientSecret": "…",
    "refreshToken": "…"
  }
]
```

| Field          | Meaning                                                    |
| -------------- | ---------------------------------------------------------- |
| `name`         | Label on the drive tab and in search results.              |
| `id`           | Optional. See [drive id and slug](#drive-id-and-slug).     |
| `slug`         | Optional. See [drive id and slug](#drive-id-and-slug).     |
| `kind`         | `my_drive` (default), `shared_drive` or `folder`.          |
| `rootId`       | The folder the drive starts at. Depends on `kind`.         |
| `clientId`     | OAuth client ID from Google Cloud.                         |
| `clientSecret` | OAuth client secret.                                       |
| `refreshToken` | Refresh token for a Google account that can read the root. |

`kind` selects how `rootId` is read:

| `kind`         | `rootId`                                                   |
| -------------- | ---------------------------------------------------------- |
| `my_drive`     | `root`, or the ID of any folder in your own Drive.         |
| `shared_drive` | The ID of the shared (Team) drive itself, not a folder.    |
| `folder`       | The ID of a folder someone shared with the Google account. |

For a `shared_drive`, listing, change and start-token requests carry the drive
ID, so Google scopes them to that drive
([src/integrations/google-drive.ts](../src/integrations/google-drive.ts)).

The app only reads from Drive. Authorize the refresh token with a read-only
scope such as `https://www.googleapis.com/auth/drive.readonly`.

### Drive id and slug

`id` is a non-negative integer that keys the drive's rows in D1 and KV, its
folder passwords, the webhook path and the `d` parameter of `/api/stream`,
`/api/export` and `/api/unlock`. Without an `id`, a drive takes its position in
the array. Changing a drive's id detaches it from its stored rows, so the next
crawl rebuilds them. Give a new drive an explicit id when you reorder the list.

`slug` names the drive in page URLs: `/<slug>/<folder>/…`. Without a `slug`, it
is the name in lower case, with accents, dots and apostrophes removed and every
other run of characters turned into `-`, so `E.P. de Física` becomes
`ep-de-fisica`. A slug can change freely: links in old pages break, and nothing
stored changes.

[src/config.ts](../src/config.ts) rejects the list when two drives share an id
or a slug, when a slug holds anything but `a-z`, `0-9` and `-`, when it is all
digits, or when it is `api`, `assets` or `search`. Every request that reads
`DRIVES` then answers 500, and the log names the reason.

The API routes accept only a plain non-negative integer id, with no sign,
leading zero or fraction, and answer 400 to another form. `/api/search` also
accepts a slug.

If `DRIVES` is not valid JSON the app behaves as if no drive is configured and
the home page says so.
