import type { Compilable } from "kysely";
import type { CloudEnv } from "void";

import { all, batch, db } from "#src/db";
import { fetchChanges, PASSWORD_FILE, type DriveChange } from "#src/integrations/google-drive";

import {
  deleteItem,
  itemRow,
  stateStill,
  upsertItems,
  type Guard,
  type ItemRow,
} from "./sync-rows";

// Applies Drive's change feed from the stored token. Each page is one transaction that also moves
// the token, so a failed run resumes where it stopped. The token moves only from the value this
// run read: a crawl that starts meanwhile replaces it, and this run stops.
export async function runIncrementalSync(
  driveIdx: number,
  env: CloudEnv["Bindings"],
): Promise<void> {
  const [claim] = await all(
    env.DB,
    db
      .updateTable("syncState")
      .set({ status: "syncing" })
      .where("driveIdx", "=", driveIdx)
      .where("status", "!=", "crawling")
      .where("pageToken", "is not", null)
      .returning("pageToken"),
  );

  if (!claim?.pageToken) {
    return;
  }

  let pageToken = claim.pageToken;

  try {
    while (true) {
      const result = await fetchChanges(driveIdx, pageToken, env);
      const next = result.newStartPageToken ?? result.nextPageToken ?? pageToken;
      const guard = stateStill(driveIdx, { pageToken, status: "syncing" });
      const written = await batch(env.DB, [
        ...changeStatements(driveIdx, result.changes, guard),
        db
          .updateTable("syncState")
          .set({ pageToken: next })
          .where("driveIdx", "=", driveIdx)
          .where("pageToken", "=", pageToken)
          .where("status", "=", "syncing")
          .returning("driveIdx"),
      ]);

      if (written.at(-1)?.length === 0) {
        return;
      }

      pageToken = next;

      if (result.newStartPageToken || !result.nextPageToken) {
        break;
      }
    }

    await all(
      env.DB,
      db
        .updateTable("syncState")
        .set({ lastSyncedAt: Date.now(), status: "idle" })
        .where("driveIdx", "=", driveIdx)
        .where("status", "=", "syncing"),
    );
  } catch (error) {
    await all(
      env.DB,
      db
        .updateTable("syncState")
        .set({ status: "error" })
        .where("driveIdx", "=", driveIdx)
        .where("status", "=", "syncing"),
    );

    throw error;
  }
}

// A change carries the file as it is now, not as it was when it changed, so replaying a change
// again or late still leaves the current state.
function changeStatements(driveIdx: number, changes: DriveChange[], guard: Guard): Compilable[] {
  const rows: ItemRow[] = [];
  const deletes: Compilable[] = [];

  for (const change of changes) {
    if (!change.fileId) {
      continue;
    }

    if (change.removed || change.file?.trashed) {
      deletes.push(deleteItem(driveIdx, change.fileId, guard));
    } else if (change.file?.name === PASSWORD_FILE) {
      // A file renamed to the password name leaves the index, as listings hide it.
      deletes.push(deleteItem(driveIdx, change.file.id, guard));
    } else if (change.file) {
      rows.push(itemRow(change.file.parents?.[0] ?? null, change.file));
    }
  }

  return [...upsertItems(driveIdx, rows, guard), ...deletes];
}
