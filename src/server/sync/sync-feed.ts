import { sql, type Compilable } from "kysely";
import type { CloudEnv } from "void";

import { FOLDER_MIME, PASSWORD_FILE } from "#src/shared/drive";
import { getDrive, realRootId } from "#src/server/platform/config";
import { all, batch, db } from "#src/server/platform/db";
import { queues } from "void/queues";

import { fetchChanges, type DriveChange } from "#src/server/integrations/google-drive";

import {
  deleteSubtrees,
  itemRow,
  jsonRows,
  stateStill,
  upsertItems,
  type Guard,
  type ItemRow,
} from "./sync-rows";
import { subtreeSteps } from "./sync-subtree";

// A queue takes at most 100 messages in one send.
const MESSAGES_PER_BATCH = 100;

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
      const kept = inScope(result.changes, new Set(rootId ? [rootId, ...indexed] : indexed));
      const arrived = await newFolders(driveIdx, result.changes, kept, env);
      const written = await batch(env.DB, [
        ...changeStatements(driveIdx, result.changes, kept, guard),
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

      await queueSubtrees(driveIdx, arrived, next, env);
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

// The page that names the folders is already written, so a lost send would leave them empty for
// good. A failed send drops the change token instead, and the next sync crawls the whole drive.
async function queueSubtrees(
  driveIdx: number,
  folderIds: string[],
  pageToken: string,
  env: CloudEnv["Bindings"],
) {
  const steps = subtreeSteps(driveIdx, folderIds);

  try {
    for (let start = 0; start < steps.length; start += MESSAGES_PER_BATCH) {
      await queues.crawl.sendBatch(
        steps.slice(start, start + MESSAGES_PER_BATCH).map((body) => ({ body })),
      );
    }
  } catch (error) {
    await all(
      env.DB,
      db
        .updateTable("syncState")
        .set({ pageToken: null })
        .where("driveIdx", "=", driveIdx)
        .where("pageToken", "=", pageToken),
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
  kept: Set<string>,
  guard: Guard,
): Compilable[] {
  const rows: ItemRow[] = [];
  const deletes: string[] = [];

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
      deletes.push(change.fileId);
    } else {
      rows.push(itemRow(change.file.parents?.[0] ?? null, change.file));
    }
  }

  // The deletes run after the writes, so a file moved out of a folder that left the drive in the
  // same page is already filed under its new folder.
  return [
    ...upsertItems(driveIdx, rows, guard),
    ...(deletes.length > 0 ? [deleteSubtrees(driveIdx, deletes, guard)] : []),
  ];
}

// The kept folders the index did not hold before this page: their contents never appear in the
// feed, so they are listed after the page is written.
async function newFolders(
  driveIdx: number,
  changes: DriveChange[],
  kept: Set<string>,
  env: CloudEnv["Bindings"],
): Promise<string[]> {
  const folders = changes.flatMap(({ file }) =>
    file && file.mimeType === FOLDER_MIME && kept.has(file.id) && !file.trashed ? [file.id] : [],
  );

  if (folders.length === 0) {
    return [];
  }

  const held = await all(
    env.DB,
    db
      .selectFrom("driveItems")
      .select("id")
      .where("driveIdx", "=", driveIdx)
      .where("id", "in", db.selectFrom(jsonRows(folders)).select(sql<string>`j.value`.as("id"))),
  );
  const heldIds = new Set(held.map((row) => row.id));

  return folders.filter((id) => !heldIds.has(id));
}
