import { sql, type Compilable, type Expression, type SqlBool } from "kysely";
import type { CloudEnv } from "void";

import { queues } from "void/queues";

import { getDrive } from "#src/config";
import { all, batch, db } from "#src/db";
import {
  fetchChanges,
  getStartPageToken,
  listChildren,
  resolveFolderId,
  FOLDER_MIME,
  PASSWORD_FILE,
  type DriveFile,
} from "#src/integrations/google-drive";

export type CrawlMessage = { type: "start"; driveIdx: number } | CrawlStep;

export type CrawlStep = { type: "step"; driveIdx: number; epoch: number };

// The folders one crawl step lists with a single Drive query.
const FOLDERS_PER_STEP = 20;

// Rows one insert carries as a JSON parameter. It keeps each statement well under D1's 2 MB value
// limit.
const ROWS_PER_INSERT = 200;

// A crawl step runs in seconds. A crawl with no step for this long has lost its message.
const CRAWL_STALE_MS = 15 * 60 * 1000;

type ItemRow = ReturnType<typeof itemRow>;

function chunks<T>(rows: T[], size: number): T[][] {
  const out: T[][] = [];

  for (let start = 0; start < rows.length; start += size) {
    out.push(rows.slice(start, start + size));
  }

  return out;
}

// A row holds what Drive says about one file: its own name, not the name its URL uses. A shortcut
// keeps its own ID and takes the mime type of its target.
function itemRow(parentId: string | null, file: DriveFile) {
  return {
    id: file.id,
    parentId,
    name: file.name,
    mimeType: file.shortcutDetails?.targetMimeType ?? file.mimeType,
    size: file.size ?? null,
    modifiedTime: file.modifiedTime ? new Date(file.modifiedTime).getTime() : null,
    shortcutTargetId: file.shortcutDetails?.targetId ?? null,
  };
}

// True while the drive's state still matches what the writer read. A D1 batch runs every statement
// even when one matches no row, so each write in it carries this condition.
type Guard = Expression<SqlBool>;

function stateStill(
  driveIdx: number,
  match: { pageToken: string; status: "syncing" } | { epoch: number; status: "crawling" },
): Guard {
  let query = db
    .selectFrom("syncState")
    .select("driveIdx")
    .where("driveIdx", "=", driveIdx)
    .where("status", "=", match.status);

  query =
    "pageToken" in match
      ? query.where("pageToken", "=", match.pageToken)
      : query.where("epoch", "=", match.epoch);

  // Kysely puts a subquery in parentheses itself.
  return sql<SqlBool>`exists ${query}`;
}

const ITEM_FIELDS = [
  "parentId",
  "name",
  "mimeType",
  "size",
  "modifiedTime",
  "shortcutTargetId",
] as const;

// Writes the rows in one statement. They travel as one JSON parameter, as D1 binds at most 100
// parameters to a statement. A row that matches the stored one is left alone: D1 bills every row
// written, an index entry included, and most rows a crawl lists have not changed.
function upsertItems(driveIdx: number, rows: ItemRow[], guard: Guard) {
  const field = (name: keyof ItemRow) => sql.raw(`j.value ->> '${name}'`);

  return db
    .insertInto("driveItems")
    .columns(["id", "driveIdx", ...ITEM_FIELDS])
    .expression(
      db
        .selectFrom(sql<{ value: string }>`json_each(${JSON.stringify(rows)})`.as("j"))
        .select([
          field("id").as("id"),
          sql`${driveIdx}`.as("driveIdx"),
          field("parentId").as("parentId"),
          field("name").as("name"),
          field("mimeType").as("mimeType"),
          field("size").as("size"),
          field("modifiedTime").as("modifiedTime"),
          field("shortcutTargetId").as("shortcutTargetId"),
        ])
        // SQLite also needs a WHERE before ON CONFLICT to parse an INSERT from a SELECT.
        .where(guard),
    )
    .onConflict((oc) =>
      oc
        .columns(["driveIdx", "id"])
        .doUpdateSet((eb) =>
          Object.fromEntries(ITEM_FIELDS.map((name) => [name, eb.ref(`excluded.${name}`)])),
        )
        .where((eb) =>
          eb.or(
            ITEM_FIELDS.map((name) =>
              eb(`driveItems.${name}`, "is not", eb.ref(`excluded.${name}`)),
            ),
          ),
        ),
    );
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
      db
        .selectFrom(
          sql<{ value: string }>`json_each(${JSON.stringify(files.map((f) => f.id))})`.as("j"),
        )
        .select(sql<string>`j.value`.as("id")),
    )
    .where(guard);
}

function deleteItem(driveIdx: number, id: string, guard: Guard) {
  return db
    .deleteFrom("driveItems")
    .where("driveIdx", "=", driveIdx)
    .where("id", "=", id)
    .where(guard);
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
function changeStatements(
  driveIdx: number,
  changes: Awaited<ReturnType<typeof fetchChanges>>["changes"],
  guard: Guard,
): Compilable[] {
  const rows: ItemRow[] = [];
  const statements: Compilable[] = [];

  for (const change of changes) {
    if (!change.fileId) {
      continue;
    }

    if (change.removed || change.file?.trashed) {
      statements.push(deleteItem(driveIdx, change.fileId, guard));
    } else if (change.file?.name === PASSWORD_FILE) {
      // A file renamed to the password name leaves the index, as listings hide it.
      statements.push(deleteItem(driveIdx, change.file.id, guard));
    } else if (change.file) {
      rows.push(itemRow(change.file.parents?.[0] ?? null, change.file));
    }
  }

  return [
    ...chunks(rows, ROWS_PER_INSERT).map((chunk) => upsertItems(driveIdx, chunk, guard)),
    ...statements,
  ];
}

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
    ...chunks(rows, ROWS_PER_INSERT).map((chunk) => upsertItems(driveIdx, chunk, guard)),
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
                .selectFrom(
                  sql<{ value: string }>`json_each(${JSON.stringify(subfolderIds)})`.as("j"),
                )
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
