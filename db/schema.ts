import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

// A file ID is unique only within a drive: two configured drives may overlap, as when one drive is a
// folder inside another. `seq` is the stable integer key the search index `drive_items_fts` points
// at; SQLite may renumber an implicit rowid.
export const driveItems = sqliteTable(
  "drive_items",
  {
    seq: integer("seq").primaryKey(),
    id: text("id").notNull(),
    driveIdx: integer("drive_idx").notNull(),
    parentId: text("parent_id"),
    name: text("name").notNull(),
    mimeType: text("mime_type").notNull(),
    size: integer("size"),
    modifiedTime: integer("modified_time"),
    // The file a shortcut points at. `mimeType` holds the mime type of that target, so a shortcut to
    // a folder is listed and opened as a folder.
    shortcutTargetId: text("shortcut_target_id"),
  },
  (t) => [
    uniqueIndex("idx_di_drive_id").on(t.driveIdx, t.id),
    index("idx_di_siblings").on(t.driveIdx, t.parentId, t.name),
  ],
);

// The PBKDF2 hash that locks a folder and everything below it. `folderId` is the ID as configured,
// so a My Drive root locked as a whole is stored under `root`.
export const folderPasswords = sqliteTable(
  "folder_passwords",
  {
    driveIdx: integer("drive_idx").notNull(),
    folderId: text("folder_id").notNull(),
    hash: text("hash").notNull(),
  },
  (t) => [primaryKey({ columns: [t.driveIdx, t.folderId] })],
);

// A folder the crawl has found and not yet listed. The crawl of a drive is complete when none is left.
// Migration 20261213013410 makes the table WITHOUT ROWID, which drizzle cannot declare: a
// migration that rebuilds it must keep that, or each insert costs D1 two billed writes.
export const crawlPending = sqliteTable(
  "crawl_pending",
  {
    driveIdx: integer("drive_idx").notNull(),
    folderId: text("folder_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.driveIdx, t.folderId] })],
);

export const syncState = sqliteTable("sync_state", {
  driveIdx: integer("drive_idx").primaryKey(),
  // The real ID of the drive's root, which the rows' parent IDs use. A crawl's start stores it,
  // asking Google when the drive is configured with the `root` alias.
  rootId: text("root_id"),
  pageToken: text("page_token"),
  lastSyncedAt: integer("last_synced_at"),
  // Set when a crawl has listed every folder. Pages list a drive only after it is set.
  crawledAt: integer("crawled_at"),
  // The number of the drive's latest crawl. A crawl's messages and writes carry it, so a step of
  // an older crawl writes nothing.
  epoch: integer("epoch").notNull().default(0),
  // When a crawl was last claimed, started or advanced. A crawl silent for long has lost its message.
  crawlTouchedAt: integer("crawl_touched_at"),
  status: text("status")
    .$type<"idle" | "crawling" | "syncing" | "error">()
    .notNull()
    .default("idle"),
});
