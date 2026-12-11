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
    feedSeq: integer("feed_seq"),
    // The file a shortcut points at. `mimeType` holds the mime type of that target, so a shortcut to
    // a folder is listed and opened as a folder.
    shortcutTargetId: text("shortcut_target_id"),
  },
  (t) => [
    uniqueIndex("idx_di_drive_id").on(t.driveIdx, t.id),
    index("idx_di_siblings").on(t.driveIdx, t.parentId, t.name),
  ],
);

// A file the change feed removed, kept briefly so that a crawl listing read before the removal
// cannot write the file back. `feedSeq` is the number of the batch that removed it.
export const driveRemovals = sqliteTable(
  "drive_removals",
  {
    id: text("id").notNull(),
    driveIdx: integer("drive_idx").notNull(),
    feedSeq: integer("feed_seq").notNull(),
    removedAt: integer("removed_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.driveIdx, t.id] }),
    index("idx_dr_drive_seq").on(t.driveIdx, t.feedSeq),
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

// A folder the crawl has queued and not yet read. The crawl of a drive is complete when none is left.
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
  // The real ID of the drive's root, which the rows' parent IDs use. The init stores it, asking
  // Google when the drive is configured with the `root` alias.
  rootId: text("root_id"),
  pageToken: text("page_token"),
  lastSyncedAt: integer("last_synced_at"),
  // Set when the crawl has read every folder. Pages list a drive only after it is set.
  crawledAt: integer("crawled_at"),
  crawlRequestedAt: integer("crawl_requested_at"),
  feedSeq: integer("feed_seq").notNull().default(0),
  status: text("status")
    .$type<"idle" | "crawling" | "syncing" | "error">()
    .notNull()
    .default("idle"),
});
