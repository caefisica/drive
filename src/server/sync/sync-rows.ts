import { sql, type Expression, type SqlBool } from "kysely";

import { db } from "#src/server/platform/db";
import type { DriveFile } from "#src/server/integrations/google-drive";

// Rows one insert carries as a JSON parameter. It keeps each statement well under D1's 2 MB value
// limit.
const ROWS_PER_INSERT = 200;

// The folders one crawl or subtree step lists with a single Drive query.
export const FOLDERS_PER_STEP = 20;

export type ItemRow = ReturnType<typeof itemRow>;

// True while the drive's state still matches what the writer read. A D1 batch runs every statement
// even when one matches no row, so each write in it carries this condition.
export type Guard = Expression<SqlBool>;

// A row holds what Drive says about one file: its own name, not the name its URL uses. A shortcut
// keeps its own ID and takes the mime type of its target.
export function itemRow(parentId: string | null, file: DriveFile) {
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

export function stateStill(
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

// A JSON array as a one-column table, so a list of any length is one statement parameter: D1 binds
// at most 100 parameters to a statement.
export function jsonRows(values: unknown[]) {
  return sql<{ value: string }>`json_each(${JSON.stringify(values)})`.as("j");
}

const ITEM_FIELDS = [
  "parentId",
  "name",
  "mimeType",
  "size",
  "modifiedTime",
  "shortcutTargetId",
] as const;

// The fields that change when a file's bytes change. Its media layout holds only while they match.
const CONTENT_FIELDS = ["mimeType", "size", "modifiedTime", "shortcutTargetId"] as const;

// Writes the rows, ROWS_PER_INSERT to a statement. A row that matches the stored one is left alone:
// D1 bills every row written, an index entry included, and most rows a crawl lists have not
// changed.
export function upsertItems(driveIdx: number, rows: ItemRow[], guard: Guard) {
  const statements = [];

  for (let start = 0; start < rows.length; start += ROWS_PER_INSERT) {
    statements.push(upsertChunk(driveIdx, rows.slice(start, start + ROWS_PER_INSERT), guard));
  }

  return statements;
}

function upsertChunk(driveIdx: number, rows: ItemRow[], guard: Guard) {
  const field = (name: keyof ItemRow) => sql.raw(`j.value ->> '${name}'`);

  return db
    .insertInto("driveItems")
    .columns(["id", "driveIdx", ...ITEM_FIELDS])
    .expression(
      db
        .selectFrom(jsonRows(rows))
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
        .doUpdateSet((eb) => ({
          ...Object.fromEntries(ITEM_FIELDS.map((name) => [name, eb.ref(`excluded.${name}`)])),
          // A rename or a move keeps the bytes, and with them the layout.
          mediaLayout: eb
            .case()
            .when(
              eb.and(
                CONTENT_FIELDS.map((name) =>
                  eb(`driveItems.${name}`, "is", eb.ref(`excluded.${name}`)),
                ),
              ),
            )
            .then(eb.ref("driveItems.mediaLayout"))
            .else(null)
            .end(),
        }))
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
export function deleteUnlisted(
  driveIdx: number,
  folderIds: string[],
  files: DriveFile[],
  guard: Guard,
) {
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

// Deletes the rows and everything stored under them, so a folder that leaves the drive takes its
// subtree with it. An ID the index does not hold costs one lookup.
export function deleteSubtrees(driveIdx: number, ids: string[], guard: Guard) {
  return db
    .withRecursive("gone(id)", (qb) =>
      qb
        .selectFrom("driveItems")
        .select("id")
        .where("driveIdx", "=", driveIdx)
        .where("id", "in", qb.selectFrom(jsonRows(ids)).select(sql<string>`j.value`.as("id")))
        .union(
          // CROSS JOIN keeps gone as the outer loop, so each folder looks up its children through
          // idx_di_siblings.
          qb
            .selectFrom("gone")
            .crossJoin("driveItems")
            .select("driveItems.id")
            .where("driveItems.driveIdx", "=", driveIdx)
            .whereRef("driveItems.parentId", "=", "gone.id"),
        ),
    )
    .deleteFrom("driveItems")
    .where("driveIdx", "=", driveIdx)
    .where("id", "in", (eb) => eb.selectFrom("gone").select("gone.id"))
    .where(guard);
}
