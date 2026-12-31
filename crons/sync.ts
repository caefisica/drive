import { defineScheduled } from "void";

import { getDrives } from "#src/server/platform/config";
import { syncDrive } from "#src/server/sync/drive-sync";
import { queueLayouts } from "#src/server/media/media-layouts";

export const cron = "*/15 * * * *";

// Every drive syncs even when another fails. A failure then fails the invocation, so Cloudflare
// counts the tick as an error instead of a success. Only the cron queues a layouts pass, one per
// tick; a webhook would queue one per change, and the passes would probe the same files.
export default defineScheduled(async (_, env) => {
  const drives = getDrives(env);
  const results = await Promise.allSettled(
    drives.map(async (drive) => {
      await syncDrive(drive.id, env);
      await queueLayouts(drive.id, env);
    }),
  );
  const failed = drives.flatMap((drive, i) => {
    const result = results[i];

    return result.status === "rejected" ? [{ id: drive.id, reason: result.reason }] : [];
  });

  if (failed.length > 0) {
    // Void logs only the stack of the thrown error, which drops an AggregateError's causes.
    for (const failure of failed) {
      console.error(`sync failed for drive ${failure.id}`, failure.reason);
    }

    throw new AggregateError(
      failed.map((failure) => failure.reason),
      `sync failed for drive ${failed.map((failure) => failure.id).join(", ")}`,
    );
  }
});
