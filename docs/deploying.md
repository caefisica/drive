# Deploying

The app deploys to your own Cloudflare account with the Void CLI, which the
scripts in [package.json](../package.json) wrap:

| Script                      | Runs                       | Does                                                                       |
| --------------------------- | -------------------------- | -------------------------------------------------------------------------- |
| `bun run release:app`       | `void deploy`              | Builds, creates missing resources, applies migrations, deploys the Worker. |
| `bun run db:migrate`        | `void db migrate`          | Applies pending migrations to the local database.                          |
| `bun run db:migrate:remote` | `void db migrate --remote` | Applies pending migrations to the production database without a deploy.    |

A change to [db/schema.ts](../db/schema.ts) needs a
[new migration](development.md#database-changes) before the deploy.
`void deploy` stops when the schema has changes without one.

## First deploy

1. Choose Cloudflare as the destination and sign in. A browser window opens:

   ```sh
   bun run release:connect
   ```

2. Set the production secrets. `DRIVES` holds OAuth credentials, so it is a
   secret like the rest. Each command reads the value from stdin:

   ```sh
   bun run release:secret DRIVES
   bun run release:secret STREAM_SECRET
   bun run release:secret UNLOCK_SECRET
   bun run release:secret WEBHOOK_SECRET   # optional
   ```

   See [Configuration](configuration.md) for what each variable holds. Void
   never uploads the local `.env`. The first `void deploy` stops and lists the
   required secrets that are still unset, so you can also run it first.

3. Run `bun run release:app`, then commit the `void.lock.json` it writes. The
   app is served at `https://drive.<your workers.dev subdomain>.workers.dev`.

In CI, or any shell without a browser, set `CLOUDFLARE_API_TOKEN` (and
`CLOUDFLARE_ACCOUNT_ID`) instead of running `void connect`, and write
`{ "platform": "cloudflare" }` to `.void/project.json` so `void secret` targets
Cloudflare. If a deploy stops with "no preview URL", set
`CLOUDFLARE_WORKERS_SUBDOMAIN` to your account's workers.dev subdomain and rerun
it.

`void deploy` registers the cron job in [crons/sync.ts](../crons/sync.ts) and
the `crawl` queue in [queues/crawl.ts](../queues/crawl.ts), and creates the D1
database and KV namespace that [void.config.ts](../void.config.ts) infers. It
records their IDs in `void.lock.json`. The same file declares the
`UNLOCK_LIMITER` rate limit that `/api/unlock` uses, which needs no resource of
its own.

The first cron tick after the deploy starts indexing each drive; see
[Sync](sync.md). Until a drive's crawl ends, its pages answer 503 with "not
indexed yet". Optionally [register the webhook](sync.md#webhook).

## Updating

A push to `master` deploys. [deploy.yml](../.github/workflows/deploy.yml) runs
`bun run check`, then `void deploy` with the `CLOUDFLARE_API_TOKEN` secret, then
`bun run smoke` against the live app. Run it again from the Actions tab to
redeploy the same commit. The run fails when `void deploy` changed
`void.lock.json`, which means it provisioned a resource; deploy locally and
commit the new file.

`void deploy` applies pending migrations before it deploys. The index is
disposable: a migration that changes what the crawl stores deletes every row of
`drive_items`, `crawl_pending` and `sync_state`. The first cron tick after the
deploy crawls every drive again. Pages answer 503 until each crawl ends, and
search finds nothing in a drive until the crawl has indexed it. To apply
migrations without a deploy, run `bun run db:migrate:remote`.
