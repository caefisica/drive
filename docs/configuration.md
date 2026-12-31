# Configuration

The app reads five variables, declared in [env.ts](../env.ts). For local
development put them in `.env`, the only dotenv file Void reads. For production
see [Deploying](deploying.md).

| Variable         | Required | Purpose                                                                                           |
| ---------------- | -------- | ------------------------------------------------------------------------------------------------- |
| `DRIVES`         | yes      | JSON array of drives to serve.                                                                    |
| `STREAM_SECRET`  | yes      | HMAC key for stream and export links. See [signed links](folder-passwords.md#signed-links).       |
| `UNLOCK_SECRET`  | yes      | HMAC key for the folder-unlock cookie. See [unlock](folder-passwords.md#unlock).                  |
| `WEBHOOK_SECRET` | no       | Token Google sends to `/api/webhook/<id>`. See [webhook](sync.md#webhook).                        |
| `CONTRIBUTE_URL` | no       | An https link shown as "Aportar material" above each folder. See [contributions](#contributions). |

Generate each secret with `openssl rand -base64 32`. A `.env` looks like this:

```sh
DRIVES='[{"name":"My Drive","kind":"my_drive","rootId":"root","clientId":"…","clientSecret":"…","refreshToken":"…"}]'
STREAM_SECRET=<openssl rand -base64 32>
UNLOCK_SECRET=<openssl rand -base64 32>
# WEBHOOK_SECRET=<openssl rand -base64 32>
# CONTRIBUTE_URL=https://forms.gle/…
```

## Contributions

Set `CONTRIBUTE_URL` to collect material from visitors. Point it at a Google
Form with a file-upload question, or at a Drive folder visitors can upload to
that is not one of the served drives. To publish a file, move it into a served
folder. The next sync lists it. Any value other than an `https://` URL shows no
link.

## DRIVES

`DRIVES` is a JSON array. Each entry describes one drive. The type is
`DriveConfig` in
[src/server/platform/config.ts](../src/server/platform/config.ts).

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
| `id`           | Optional. See [drive id](#drive-id).                       |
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
([src/server/integrations/google-drive.ts](../src/server/integrations/google-drive.ts)).

The app only reads from Drive. Authorize the refresh token with a read-only
scope such as `https://www.googleapis.com/auth/drive.readonly`.

### Drive id

`id` is a non-negative integer that names the drive in page URLs
(`/<id>/<folder>/…`) and keys its rows in D1 and KV, its folder passwords, the
webhook path and the `d` parameter of the API routes. Without an `id`, a drive
takes its position in the array. Changing a drive's id breaks its old links and
detaches it from its stored rows, so the next crawl rebuilds them. Give a new
drive an explicit id when you reorder the list.

[src/server/platform/config.ts](../src/server/platform/config.ts) rejects the
list when an id is not a whole number or two drives share one. Every request
that reads `DRIVES` then answers 500, and the log names the reason.

Page URLs and the API routes accept only a plain non-negative integer id, with
no sign, leading zero or fraction. A page answers 404 to another form, and an
API route answers 400.

If `DRIVES` is not valid JSON the app behaves as if no drive is configured and
the home page says so.
