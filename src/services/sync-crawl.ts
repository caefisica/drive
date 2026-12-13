import { sql, type SqlBool } from "kysely";
import type { CloudEnv } from "void";

import { getDrive } from "#src/config";
import { all, batch, db } from "#src/db";
import {
  getStartPageToken,
  listChildren,
  resolveFolderId,
  FOLDER_MIME,
  type DriveFile,
} from "#src/integrations/google-drive";

import { runIncrementalSync } from "./sync-feed";
import { itemRow, jsonRows, stateStill, upsertItems, type Guard } from "./sync-rows";

export type CrawlMessage = { type: "start"; driveIdx: number } | CrawlStep;

export type CrawlStep = { type: "step"; driveIdx: number; epoch: number };

// The folders one crawl step lists with a single Drive query.
const FOLDERS_PER_STEP = 20;

// Starts a crawl at the root. It takes the change token first, so the replay at the end covers
// every change made while the crawl ran. Pages keep serving the previous crawl's rows meanwhile.
// `rootId` is the real ID, which pages read in place of the `root` alias.
export async function startCrawl(
  driveIdx: number,
  env: CloudEnv["Bindings"],
): Promise<CrawlStep | null> {
  const drive = getDrive(driveIdx, env);
  const [state] = await all(
    env.DB,
    db.selectFrom("syncState").select(["status", "pageToken"]).where("driveIdx", "=", driveIdx),
  );

  if (!drive || state?.status !== "crawling" || state.pageToken) {
    return null;
  }

  const rootId = await resolveFolderId(driveIdx, drive.rootId, env);
  const pageToken = await getStartPageToken(driveIdx, env);
  const [started] = await batch(env.DB, [
    db
      .updateTable("syncState")
      .set((eb) => ({
        pageToken,
        rootId,
        epoch: eb("epoch", "+", 1),
        crawlTouchedAt: Date.now(),
      }))
      .where("driveIdx", "=", driveIdx)
      .where("status", "=", "crawling")
      .where("pageToken", "is", null)
      .returning("epoch"),
    db.deleteFrom("crawlPending").where("driveIdx", "=", driveIdx),
    db.insertInto("crawlPending").values({ driveIdx, folderId: rootId }),
  ]);

  return started[0] ? { type: "step", driveIdx, epoch: started[0].epoch } : null;
}

// Lists the children of the next pending folders and writes them in one transaction: the rows that
// changed, the deletion of the children no longer listed, the folders off the pending list and
// their subfolders onto it.
// The list is empty only when every folder is listed, and then the crawl ends. Returns the next
// step, or null when the crawl ended or the message belongs to an older crawl.
export async function crawlStep(
  { driveIdx, epoch }: CrawlStep,
  env: CloudEnv["Bindings"],
): Promise<CrawlStep | null> {
  const [state, pending] = await batch(env.DB, [
    db.selectFrom("syncState").select(["status", "epoch"]).where("driveIdx", "=", driveIdx),
    db
      .selectFrom("crawlPending")
      .select("folderId")
      .where("driveIdx", "=", driveIdx)
      .limit(FOLDERS_PER_STEP),
  ]);

  if (state[0]?.status !== "crawling" || state[0].epoch !== epoch) {
    return null;
  }

  if (pending.length === 0) {
    await finishCrawl(driveIdx, epoch, env);

    return null;
  }

  const folderIds = pending.map((row) => row.folderId);
  const listed = new Set(folderIds);
  const files = await listChildren(driveIdx, folderIds, env);
  const rows = files.map((file) =>
    itemRow(file.parents.find((parent) => listed.has(parent)) ?? file.parents[0] ?? null, file),
  );

  // A shortcut to a folder is not a folder here: its target is read where the target lives, and a
  // shortcut that points back up the tree would otherwise send the crawl round in circles.
  const subfolderIds = files.filter((file) => file.mimeType === FOLDER_MIME).map((file) => file.id);

  // A newer crawl may have started while this step listed: then nothing here is written.
  const guard = stateStill(driveIdx, { epoch, status: "crawling" });

  await batch(env.DB, [
    deleteUnlisted(driveIdx, folderIds, files, guard),
    ...upsertItems(driveIdx, rows, guard),
    db
      .deleteFrom("crawlPending")
      .where("driveIdx", "=", driveIdx)
      .where("folderId", "in", folderIds)
      .where(guard),
    ...(subfolderIds.length > 0
      ? [
          db
            .insertInto("crawlPending")
            .columns(["driveIdx", "folderId"])
            .expression(
              db
                .selectFrom(jsonRows(subfolderIds))
                .select([sql`${driveIdx}`.as("driveIdx"), sql`j.value`.as("folderId")])
                .where(guard),
            )
            .onConflict((oc) => oc.doNothing()),
        ]
      : []),
    db
      .updateTable("syncState")
      .set({ crawlTouchedAt: Date.now() })
      .where("driveIdx", "=", driveIdx)
      .where(guard),
  ]);

  return { type: "step", driveIdx, epoch };
}

// Deletes the children of the listed folders that the listing no longer holds: they were deleted,
// trashed or moved out of the drive's tree. A child moved within the tree is written again where
// it was listed.
function deleteUnlisted(driveIdx: number, folderIds: string[], files: DriveFile[], guard: Guard) {
  return db
    .deleteFrom("driveItems")
    .where("driveIdx", "=", driveIdx)
    .where("parentId", "in", folderIds)
    .where(
      "id",
      "not in",
      db.selectFrom(jsonRows(files.map((f) => f.id))).select(sql<string>`j.value`.as("id")),
    )
    .where(guard);
}

// Ends the crawl once no folder is pending: deletes what the root no longer reaches, marks the
// drive crawled and replays the change feed from the token the crawl started at. Only the current
// crawl can end, so a late step of an older one deletes nothing.
async function finishCrawl(driveIdx: number, epoch: number, env: CloudEnv["Bindings"]) {
  const [ended] = await batch(env.DB, [
    db
      .updateTable("syncState")
      .set({ status: "idle", crawledAt: Date.now(), crawlTouchedAt: null })
      .where("driveIdx", "=", driveIdx)
      .where("status", "=", "crawling")
      .where("epoch", "=", epoch)
      .where((eb) =>
        eb.not(
          eb.exists(
            eb.selectFrom("crawlPending").select("folderId").where("driveIdx", "=", driveIdx),
          ),
        ),
      )
      .returning("driveIdx"),
    deleteUnreachable(
      driveIdx,
      sql<SqlBool>`exists ${db
        .selectFrom("syncState")
        .select("driveIdx")
        .where("driveIdx", "=", driveIdx)
        .where("epoch", "=", epoch)
        .where("status", "=", "idle")
        .where("rootId", "is not", null)}`,
    ),
  ]);

  if (ended.length > 0) {
    await runIncrementalSync(driveIdx, env);
  }
}

// Deletes the rows the root no longer reaches: the subtree of a folder a step found deleted, which
// no step lists, and files the change feed wrote outside the root.
function deleteUnreachable(driveIdx: number, guard: Guard) {
  return db
    .withRecursive("live(id)", (qb) =>
      qb
        .selectFrom("syncState")
        .select("rootId as id")
        .where("driveIdx", "=", driveIdx)
        .union(
          // CROSS JOIN fixes live as the outer loop, so each reached folder looks up its children
          // through idx_di_siblings. With an inner join SQLite scans the whole drive per folder.
          qb
            .selectFrom("live")
            .crossJoin("driveItems")
            .select("driveItems.id")
            .where("driveItems.driveIdx", "=", driveIdx)
            .whereRef("driveItems.parentId", "=", "live.id"),
        ),
    )
    .deleteFrom("driveItems")
    .where("driveIdx", "=", driveIdx)
    .where("id", "not in", (eb) => eb.selectFrom("live").select("live.id"))
    .where(guard);
}
