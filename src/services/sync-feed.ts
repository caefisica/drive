import { sql, type Compilable } from "kysely";
import type { CloudEnv } from "void";

import { getDrive, realRootId } from "#src/config";
import { all, batch, db } from "#src/db";
import { fetchChanges, PASSWORD_FILE, type DriveChange } from "#src/integrations/google-drive";

import {
  deleteItem,
  itemRow,
  jsonRows,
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
  const drive = getDrive(driveIdx, env);
  const [claim] = drive
    ? await all(
        env.DB,
        db
          .updateTable("syncState")
          .set({ status: "syncing" })
          .where("driveIdx", "=", driveIdx)
          .where("status", "!=", "crawling")
          .where("pageToken", "is not", null)
          .returning(["pageToken", "rootId"]),
      )
    : [];

  if (!drive || !claim?.pageToken) {
    return;
  }

  const rootId = realRootId(drive, claim.rootId);
  let pageToken = claim.pageToken;

  try {
    while (true) {
      const result = await fetchChanges(driveIdx, pageToken, env);
      const next = result.newStartPageToken ?? result.nextPageToken ?? pageToken;
      const guard = stateStill(driveIdx, { pageToken, status: "syncing" });
      const indexed = await indexedFolders(driveIdx, result.changes, env);
      const scope = new Set(rootId ? [rootId, ...indexed] : indexed);
      const written = await batch(env.DB, [
        ...changeStatements(driveIdx, result.changes, scope, guard),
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

// The parents named in the page that the index holds for this drive. One indexed lookup per
// parent, however many changes share it.
async function indexedFolders(
  driveIdx: number,
  changes: DriveChange[],
  env: CloudEnv["Bindings"],
): Promise<string[]> {
  const parents = [
    ...new Set(changes.flatMap((change) => change.file?.parents?.slice(0, 1) ?? [])),
  ];

  if (parents.length === 0) {
    return [];
  }

  const rows = await all(
    env.DB,
    db
      .selectFrom("driveItems")
      .select("id")
      .where("driveIdx", "=", driveIdx)
      .where("id", "in", db.selectFrom(jsonRows(parents)).select(sql<string>`j.value`.as("id"))),
  );

  return rows.map((row) => row.id);
}

// The change feed covers the whole account, not the drive's root, so a file is stored only under a
// folder already in scope: the root, an indexed folder, or a folder this page brings in. Any other
// file leaves the index, which also drops a file moved out of the drive. A file whose folder only
// arrives in a later page stays out until the next crawl.
function inScope(changes: DriveChange[], scope: Set<string>): Set<string> {
  const kept = new Set<string>();
  let grew = true;

  while (grew) {
    grew = false;

    for (const { file } of changes) {
      const parent = file?.parents?.[0];

      if (file && !kept.has(file.id) && parent && scope.has(parent)) {
        kept.add(file.id);
        scope.add(file.id);
        grew = true;
      }
    }
  }

  return kept;
}

// A change carries the file as it is now, not as it was when it changed, so replaying a change
// again or late still leaves the current state.
function changeStatements(
  driveIdx: number,
  changes: DriveChange[],
  scope: Set<string>,
  guard: Guard,
): Compilable[] {
  const kept = inScope(changes, scope);
  const rows: ItemRow[] = [];
  const deletes: Compilable[] = [];

  for (const change of changes) {
    if (!change.fileId) {
      continue;
    }

    if (
      !change.file ||
      change.removed ||
      change.file.trashed ||
      // A file renamed to the password name leaves the index, as listings hide it.
      change.file.name === PASSWORD_FILE ||
      !kept.has(change.file.id)
    ) {
      deletes.push(deleteItem(driveIdx, change.fileId, guard));
    } else {
      rows.push(itemRow(change.file.parents?.[0] ?? null, change.file));
    }
  }

  return [...upsertItems(driveIdx, rows, guard), ...deletes];
}
