import { getTableColumns } from "drizzle-orm";
import { type Compilable, type Insertable } from "kysely";
import type { CloudEnv } from "void";

import { queues } from "void/queues";

import { driveItems } from "#db/schema";
import { getDrive } from "#src/config";
import { all, batch, db, type Database } from "#src/db";
import {
  fetchChanges,
  getStartPageToken,
  listDriveFolder,
  FOLDER_MIME,
  PASSWORD_FILE,
  type DriveFile,
} from "#src/integrations/google-drive";

type ItemInsert = Insertable<Database["driveItems"]>;

// D1 rejects statements with more than 100 bound parameters.
// A multi-row insert binds one parameter per column in each row.
const ROWS_PER_INSERT = Math.floor(100 / Object.keys(getTableColumns(driveItems)).length);

const ROWS_PER_BATCH = 100;

// A removal outlives any crawl that could still write the file back: a crawl reads its listing
// and writes it within one queue message.
const REMOVAL_TTL_MS = 60 * 60 * 1000;

// D1 binds at most 100 parameters, and a delete by ID also binds the drive, the parent and the
// counter.
const IDS_PER_DELETE = 90;

// A pending folder binds two parameters.
const PENDING_PER_INSERT = 50;

// An init that has not stored a page token this long after it was queued is presumed lost.
const INIT_STALE_MS = 60 * 60 * 1000;

function chunks<T>(rows: T[], size: number): T[][] {
  const out: T[][] = [];

  for (let start = 0; start < rows.length; start += size) {
    out.push(rows.slice(start, start + size));
  }

  return out;
}

function feedSeqOf(driveIdx: number) {
  return db.selectFrom("syncState").select("feedSeq").where("driveIdx", "=", driveIdx);
}

async function readFeedSeq(env: CloudEnv["Bindings"], driveIdx: number): Promise<number> {
  const [state] = await all(env.DB, feedSeqOf(driveIdx));

  return state?.feedSeq ?? 0;
}

// A row holds what Drive says about one file: its own name, not the name its URL uses. A shortcut
// keeps its own ID and takes the mime type of its target.
function itemRow(driveIdx: number, parentId: string | null, file: DriveFile) {
  return {
    id: file.id,
    driveIdx,
    parentId,
    name: file.name,
    mimeType: file.shortcutDetails?.targetMimeType ?? file.mimeType,
    size: file.size ?? null,
    modifiedTime: file.modifiedTime ? new Date(file.modifiedTime).getTime() : null,
    shortcutTargetId: file.shortcutDetails?.targetId ?? null,
  } satisfies ItemInsert;
}

function setSyncStatus(driveIdx: number, status: "syncing" | "idle" | "error") {
  return db.updateTable("syncState").set({ status }).where("driveIdx", "=", driveIdx);
}

async function claimInit(driveIdx: number, env: CloudEnv["Bindings"]): Promise<boolean> {
  const now = Date.now();
  const claimed = await all(
    env.DB,
    db
      .insertInto("syncState")
      .values({ driveIdx, status: "crawling", crawlRequestedAt: now })
      .onConflict((oc) =>
        oc
          .column("driveIdx")
          .doUpdateSet({ status: "crawling", crawlRequestedAt: now })
          .where("pageToken", "is", null)
          .where((eb) =>
            eb.or([
              eb("status", "!=", "crawling"),
              eb("crawlRequestedAt", "is", null),
              eb("crawlRequestedAt", "<=", now - INIT_STALE_MS),
            ]),
          ),
      )
      .returning("driveIdx"),
  );

  return claimed.length > 0;
}

export async function syncDrive(driveIdx: number, env: CloudEnv["Bindings"]): Promise<void> {
  if (!getDrive(driveIdx, env)) {
    return;
  }

  if (await runIncrementalSync(driveIdx, env)) {
    return;
  }

  if (!(await claimInit(driveIdx, env))) {
    return;
  }

  try {
    await queues.crawl.send({ type: "init", driveIdx });
  } catch (error) {
    // Without this the failed send would hold the claim for the full stale window.
    await all(
      env.DB,
      db
        .updateTable("syncState")
        .set({ status: "idle", crawlRequestedAt: null })
        .where("driveIdx", "=", driveIdx)
        .where("pageToken", "is", null),
    );

    throw error;
  }
}

function deleteItem(driveIdx: number, id: string) {
  return db.deleteFrom("driveItems").where("driveIdx", "=", driveIdx).where("id", "=", id);
}

export async function runIncrementalSync(
  driveIdx: number,
  env: CloudEnv["Bindings"],
): Promise<boolean> {
  const [state] = await all(
    env.DB,
    db.selectFrom("syncState").select("pageToken").where("driveIdx", "=", driveIdx),
  );

  if (!state?.pageToken) {
    return false;
  }

  await all(env.DB, setSyncStatus(driveIdx, "syncing"));

  let pageToken = state.pageToken;

  try {
    while (true) {
      const result = await fetchChanges(driveIdx, pageToken, env);
      const statements: Compilable[] = [];
      const now = Date.now();

      for (const change of result.changes) {
        if (change.removed || change.file?.trashed) {
          statements.push(
            deleteItem(driveIdx, change.fileId),
            db
              .insertInto("driveRemovals")
              .values({ id: change.fileId, driveIdx, feedSeq: feedSeqOf(driveIdx), removedAt: now })
              .onConflict((oc) =>
                oc
                  .columns(["driveIdx", "id"])
                  .doUpdateSet({ feedSeq: feedSeqOf(driveIdx), removedAt: now }),
              ),
          );

          continue;
        }

        if (!change.file) {
          continue;
        }

        // A file renamed to the password name leaves the index, as listings hide it.
        if (change.file.name === PASSWORD_FILE) {
          statements.push(deleteItem(driveIdx, change.file.id));

          continue;
        }

        const {
          id,
          driveIdx: _,
          ...fields
        } = itemRow(driveIdx, change.file.parents?.[0] ?? null, change.file);
        const update = { ...fields, feedSeq: feedSeqOf(driveIdx) };

        statements.push(
          db.deleteFrom("driveRemovals").where("driveIdx", "=", driveIdx).where("id", "=", id),
          db
            .insertInto("driveItems")
            .values({ id, driveIdx, ...update })
            .onConflict((oc) => oc.columns(["driveIdx", "id"]).doUpdateSet(update)),
        );
      }

      if (statements.length > 0) {
        await batch(env.DB, [
          db
            .updateTable("syncState")
            .set((eb) => ({ feedSeq: eb("feedSeq", "+", 1) }))
            .where("driveIdx", "=", driveIdx),
          ...statements,
          db
            .deleteFrom("driveRemovals")
            .where("driveIdx", "=", driveIdx)
            .where("removedAt", "<", now - REMOVAL_TTL_MS),
        ]);
      }

      if (result.newStartPageToken) {
        pageToken = result.newStartPageToken;
        break;
      }

      if (!result.nextPageToken) {
        break;
      }

      pageToken = result.nextPageToken;
    }

    await all(
      env.DB,
      db
        .updateTable("syncState")
        .set({ pageToken, lastSyncedAt: Date.now(), status: "idle" })
        .where("driveIdx", "=", driveIdx),
    );

    return true;
  } catch (error) {
    await all(env.DB, setSyncStatus(driveIdx, "error"));

    throw error;
  }
}

// Writes a folder's listing. A row the feed stamped after the counter was read keeps its values:
// the listing may be older than that change. `last` runs after the inserts of every batch, in the
// same transaction.
async function writeListing(
  env: CloudEnv["Bindings"],
  rows: ItemInsert[],
  feedSeq: number,
  last: Compilable,
): Promise<void> {
  for (const group of chunks(rows, ROWS_PER_BATCH)) {
    await batch(env.DB, [
      ...chunks(group, ROWS_PER_INSERT).map((chunk) =>
        db
          .insertInto("driveItems")
          .values(chunk)
          .onConflict((oc) =>
            oc
              .columns(["driveIdx", "id"])
              .doUpdateSet((eb) => ({
                parentId: eb.ref("excluded.parentId"),
                name: eb.ref("excluded.name"),
                mimeType: eb.ref("excluded.mimeType"),
                size: eb.ref("excluded.size"),
                modifiedTime: eb.ref("excluded.modifiedTime"),
                shortcutTargetId: eb.ref("excluded.shortcutTargetId"),
              }))
              .where((eb) =>
                eb.or([
                  eb("driveItems.feedSeq", "is", null),
                  eb("driveItems.feedSeq", "<=", feedSeq),
                ]),
              ),
          ),
      ),
      last,
    ]);
  }
}

// Deletes the rows of a folder that its listing lacks. A row the feed stamped after the counter was
// read stays: the listing may be older than that change, and the feed is ahead of it.
async function deleteAbsent(
  env: CloudEnv["Bindings"],
  driveIdx: number,
  folderId: string,
  listed: DriveFile[],
  feedSeq: number,
): Promise<void> {
  const present = new Set(listed.map((file) => file.id));
  const rows = await all(
    env.DB,
    db
      .selectFrom("driveItems")
      .select("id")
      .where("driveIdx", "=", driveIdx)
      .where("parentId", "=", folderId),
  );
  const absent = rows.map((row) => row.id).filter((id) => !present.has(id));

  await batch(
    env.DB,
    chunks(absent, IDS_PER_DELETE).map((ids) =>
      db
        .deleteFrom("driveItems")
        .where("driveIdx", "=", driveIdx)
        .where("parentId", "=", folderId)
        .where("id", "in", ids)
        .where((eb) => eb.or([eb("feedSeq", "is", null), eb("feedSeq", "<=", feedSeq)])),
    ),
  );
}

export async function crawlFolder(
  driveIdx: number,
  folderId: string,
  env: CloudEnv["Bindings"],
): Promise<{
  fileCount: number;
  folderIds: string[];
}> {
  // Read the counter before listing, so a change the feed applies after the read outranks the listing.
  const feedSeq = await readFeedSeq(env, driveIdx);
  const files = await listDriveFolder(driveIdx, folderId, env);

  await writeListing(
    env,
    files.map((file) => itemRow(driveIdx, folderId, file)),
    feedSeq,
    // A file the feed removed after the counter was read may still be in the listing.
    db
      .deleteFrom("driveItems")
      .where("driveIdx", "=", driveIdx)
      .where("id", "in", (eb) =>
        eb
          .selectFrom("driveRemovals")
          .select("id")
          .where("driveIdx", "=", driveIdx)
          .where("feedSeq", ">", feedSeq),
      ),
  );

  await deleteAbsent(env, driveIdx, folderId, files, feedSeq);

  // A shortcut to a folder is not a folder here: its target is read where the target lives, and a
  // shortcut that points back up the tree would otherwise send the crawl round in circles.
  const folderIds = files.filter((file) => file.mimeType === FOLDER_MIME).map((file) => file.id);

  await markCrawled(env, driveIdx, folderId, folderIds);

  return { fileCount: files.length - folderIds.length, folderIds };
}

// Takes a folder off the pending list and puts its subfolders on it in one transaction, so the list
// is empty only when no folder is read or queued. `crawled_at` is set in that same batch.
async function markCrawled(
  env: CloudEnv["Bindings"],
  driveIdx: number,
  folderId: string,
  subfolderIds: string[],
): Promise<void> {
  await batch(env.DB, [
    db.deleteFrom("crawlPending").where("driveIdx", "=", driveIdx).where("folderId", "=", folderId),
    ...chunks(subfolderIds, PENDING_PER_INSERT).map((ids) =>
      db
        .insertInto("crawlPending")
        .values(ids.map((id) => ({ driveIdx, folderId: id })))
        .onConflict((oc) => oc.doNothing()),
    ),
    db
      .updateTable("syncState")
      .set({ crawledAt: Date.now() })
      .where("driveIdx", "=", driveIdx)
      .where("crawledAt", "is", null)
      .where((eb) =>
        eb.not(
          eb.exists(
            eb.selectFrom("crawlPending").select("folderId").where("driveIdx", "=", driveIdx),
          ),
        ),
      ),
  ]);
}

// A drive starts over: the crawl begins at the root and no page lists the drive until it ends.
// `rootId` is the real ID, which pages read in place of the `root` alias.
export async function initializeSyncState(
  driveIdx: number,
  rootId: string,
  env: CloudEnv["Bindings"],
): Promise<void> {
  const pageToken = await getStartPageToken(driveIdx, env);
  const state = {
    pageToken,
    rootId,
    lastSyncedAt: Date.now(),
    crawledAt: null,
    crawlRequestedAt: null,
    status: "crawling" as const,
  };

  await batch(env.DB, [
    db
      .insertInto("syncState")
      .values({ driveIdx, ...state })
      .onConflict((oc) => oc.column("driveIdx").doUpdateSet(state)),
    db.deleteFrom("crawlPending").where("driveIdx", "=", driveIdx),
    db.insertInto("crawlPending").values({ driveIdx, folderId: rootId }),
  ]);
}
