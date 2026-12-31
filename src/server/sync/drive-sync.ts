import type { CloudEnv } from "void";

import { queues } from "void/queues";

import { getDrive } from "#src/server/platform/config";
import { all, db } from "#src/server/platform/db";

import type { CrawlMessage } from "./sync-crawl";
import { runIncrementalSync } from "./sync-feed";

// A crawl step runs in seconds. A crawl with no step for this long has lost its message.
const CRAWL_STALE_MS = 15 * 60 * 1000;

// The entry point of the cron and the webhook. A drive without a change token starts a crawl. A
// drive in a crawl waits for it, as the crawl replays the change feed when it ends.
export async function syncDrive(driveIdx: number, env: CloudEnv["Bindings"]): Promise<void> {
  if (!getDrive(driveIdx, env)) {
    return;
  }

  const [state] = await all(
    env.DB,
    db
      .selectFrom("syncState")
      .select(["pageToken", "status", "crawlTouchedAt"])
      .where("driveIdx", "=", driveIdx),
  );

  if (state?.status === "crawling") {
    if (state.crawlTouchedAt !== null && state.crawlTouchedAt > Date.now() - CRAWL_STALE_MS) {
      return;
    }
  } else if (state?.pageToken) {
    await runIncrementalSync(driveIdx, env);

    return;
  }

  const claim = await claimCrawl(driveIdx, env);

  if (!claim) {
    return;
  }

  const message: CrawlMessage = claim.pageToken
    ? { type: "step", driveIdx, epoch: claim.epoch }
    : { type: "start", driveIdx };

  try {
    await queues.crawl.send(message);
  } catch (error) {
    // Without this the failed send would hold the claim for the full stale window.
    await all(
      env.DB,
      db.updateTable("syncState").set({ crawlTouchedAt: null }).where("driveIdx", "=", driveIdx),
    );

    throw error;
  }
}

// Claims the right to queue a crawl message: a start for a drive without a change token, or the
// next step of a crawl that has gone silent. The claim stamps `crawl_touched_at`, so a second
// caller in the same window gets nothing.
async function claimCrawl(driveIdx: number, env: CloudEnv["Bindings"]) {
  const now = Date.now();
  const [claim] = await all(
    env.DB,
    db
      .insertInto("syncState")
      .values({ driveIdx, status: "crawling", crawlTouchedAt: now })
      .onConflict((oc) =>
        oc
          .column("driveIdx")
          .doUpdateSet({ status: "crawling", crawlTouchedAt: now })
          .where((eb) =>
            eb.or([
              eb.and([eb("status", "!=", "crawling"), eb("pageToken", "is", null)]),
              eb.and([
                eb("status", "=", "crawling"),
                eb.or([
                  eb("crawlTouchedAt", "is", null),
                  eb("crawlTouchedAt", "<=", now - CRAWL_STALE_MS),
                ]),
              ]),
            ]),
          ),
      )
      .returning(["pageToken", "epoch"]),
  );

  return claim;
}
