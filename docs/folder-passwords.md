# Folder passwords

A folder or drive root can require a password. A visitor who opens its page, or
a page under it, sees a password form. A correct password sets a cookie that
unlocks that folder for 24 hours.

## Set a password

[scripts/set-password.ts](../scripts/set-password.ts) hashes a password with
PBKDF2 and stores the hash in the `folder_passwords` table of D1. It reads
`DRIVES` from `.env`, which Bun loads, and exits when the drive is not in it.
The logic is in [scripts/store-password.ts](../scripts/store-password.ts).

Set a password on a deployed app with `--remote`. The script runs `cf d1 query`
on the database that [void.lock.json](../void.lock.json) names. `cf` is pinned
in [mise.toml](../mise.toml) and must be signed in to the Cloudflare account
(`cf auth login`), or `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` must be
set:

```sh
bun scripts/set-password.ts --drive 0 --password secret123 --remote
bun scripts/set-password.ts --drive 0 --folder-id 1BxiMVs0XRA5nFMdKvBd --password secret123 --remote
```

Without `--remote` the script writes the local database that `bun run dev`
serves, under `.void` unless `--persist-to` names another directory. Run
`bun run dev` once first, so the local database has its tables:

```sh
bun scripts/set-password.ts --drive 0 --password secret123
```

```text
Folder:  0:root
Stored in the local database.
```

The script exits without writing on any argument it does not know, on a flag
given twice, and on a flag without a value.

- `--drive` is required. It is the drive's [id](configuration.md#drive-id), a
  plain integer. The script exits without writing when it is missing or
  malformed.
- `--folder-id` is the Google Drive folder ID. It defaults to the drive's
  `rootId`, so without it the password locks the whole drive.
- `--persist-to` is the local state directory. It defaults to `.void` and cannot
  be combined with `--remote`.

The row is keyed by drive id and folder ID. Setting a password again on the same
folder replaces its hash. The app matches the rows against the IDs of every
folder on the requested path, starting at the drive's `rootId`. A password on a
folder therefore covers everything below it. A My Drive root configured as
`root` is stored under the folder ID `root`.

Delete the row to remove the password:

```sh
cf d1 query "$(jq -r '.resolved.d1_databases[0].database_id' void.lock.json)" \
  --sql "DELETE FROM folder_passwords WHERE drive_idx = 0 AND folder_id = 'root'"
```

## Unlock

[pages/[...path].server.ts](../pages/[...path].server.ts) returns the password
form for the first locked folder on the path that the visitor has not unlocked,
the drive's root included. The form posts to `POST /api/unlock`
([routes/api/unlock.ts](../routes/api/unlock.ts)):

```json
{ "driveIdx": 0, "folderId": "root", "password": "secret123" }
```

| Status | Meaning                                                                  |
| ------ | ------------------------------------------------------------------------ |
| 200    | Correct. Sets the `drive_unlock` cookie.                                 |
| 400    | The body is not JSON, or a field is missing or empty, or the wrong type. |
| 401    | Wrong password.                                                          |
| 404    | No password is set for that folder.                                      |
| 429    | More than 10 attempts in a minute from one IP on that folder.            |

Each PBKDF2 check costs real CPU, so the limit is what keeps password guessing
from spending the Worker's CPU time.

The cookie is signed with `UNLOCK_SECRET`, is `HttpOnly` and `SameSite=Lax`, and
lists every folder the visitor has unlocked. It expires 24 hours after the
latest unlock, and that expiry covers every folder it lists. Rotating
`UNLOCK_SECRET` locks everything again.

## Search

[Search](browsing.md#search) leaves out everything below a folder the visitor
has not unlocked, using the folder's password row and the cookie. The locked
folder's own name still appears. A drive whose root is locked returns no
results. Unlocking a folder brings its contents back into the visitor's results.

## Signed links

Stream and export links are signed with `STREAM_SECRET` and expire at the end of
the next whole hour, so a link lives between one and two hours. A link issued
after unlocking works until then without the cookie.

## Short links

A `/s/<code>` link is only a stable reference to the object; it grants no
access. Its destination is resolved against the folder locks whenever it opens.
A visitor without the unlock is sent to Google's page, or to the protected
folder's password form, exactly as with `/id/<Drive file ID>`. Locking a folder
therefore needs no short-link deletion or invalidation.
