import { defineScheduled } from "void";

import { getDrives } from "#src/config";
import { syncDrive } from "#src/services/drive-sync";

export const cron = "*/15 * * * *";

// Every drive syncs even when another fails. A failure then fails the invocation, so Cloudflare
// counts the tick as an error instead of a success.
export default defineScheduled(async (_, env) => {
  const drives = getDrives(env);
  const results = await Promise.allSettled(drives.map((drive) => syncDrive(drive.idx, env)));
  const failed = drives.flatMap((drive, i) => {
    const result = results[i];

    return result.status === "rejected" ? [{ idx: drive.idx, reason: result.reason }] : [];
  });

  if (failed.length > 0) {
    // Void logs only the stack of the thrown error, which drops an AggregateError's causes.
    for (const failure of failed) {
      console.error(`sync failed for drive ${failure.idx}`, failure.reason);
    }

    throw new AggregateError(
      failed.map((failure) => failure.reason),
      `sync failed for drive ${failed.map((failure) => failure.idx).join(", ")}`,
    );
  }
});
