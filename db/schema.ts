import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

// Containers that keep their index in a `moov` box, which the stream route may reorder.
export const MOOV_MIME_TYPES = [
  "video/mp4",
  "video/quicktime",
  "video/x-m4v",
  "audio/mp4",
  "audio/x-m4a",
  "audio/m4a",
];

// The rows that still need a layout. A query uses this exact text, so SQLite's planner can match
// it to the partial index idx_di_layout_pending.
export const LAYOUT_PENDING = `media_layout IS NULL AND size > 0 AND mime_type IN (${MOOV_MIME_TYPES.map((type) => `'${type}'`).join(", ")})`;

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
    // How the stream route serves an MP4 or QuickTime file, as JSON (src/server/media/media-layout.ts).
    // Null until a layouts pass or a first view probes the file, and again once its size,
    // modification time or type changes.
    mediaLayout: text("media_layout"),
  },
  (t) => [
    uniqueIndex("idx_di_drive_id").on(t.driveIdx, t.id),
    index("idx_di_siblings").on(t.driveIdx, t.parentId, t.name),
    // Only files that still need a layout have an entry, so the index stays small and a file
    // leaves it with the write that stores its layout.
    index("idx_di_layout_pending").on(t.driveIdx, t.seq).where(sql.raw(LAYOUT_PENDING)),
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

// The stable short link of one Drive object. This is app-owned state, not part of the index: a
// code is never reused or rewritten, so it survives the file's renames, moves and index rebuilds.
// The composite unique key gives one link per object; the primary key makes a collision refuse the
// insert. Its migration makes the table WITHOUT ROWID, which drizzle cannot declare.
export const shareLinks = sqliteTable(
  "share_links",
  {
    code: text("code").primaryKey(),
    driveIdx: integer("drive_idx").notNull(),
    fileId: text("file_id").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [uniqueIndex("idx_sl_drive_file").on(t.driveIdx, t.fileId)],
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
