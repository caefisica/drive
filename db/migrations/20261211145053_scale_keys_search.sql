-- void:allow-destructive
CREATE TABLE `folder_passwords` (
	`drive_idx` integer NOT NULL,
	`folder_id` text NOT NULL,
	`hash` text NOT NULL,
	PRIMARY KEY(`drive_idx`, `folder_id`)
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_drive_items` (
	`seq` integer PRIMARY KEY NOT NULL,
	`id` text NOT NULL,
	`drive_idx` integer NOT NULL,
	`parent_id` text,
	`name` text NOT NULL,
	`mime_type` text NOT NULL,
	`size` integer,
	`modified_time` integer,
	`feed_seq` integer,
	`shortcut_target_id` text
);
--> statement-breakpoint
INSERT INTO `__new_drive_items`("id", "drive_idx", "parent_id", "name", "mime_type", "size", "modified_time", "feed_seq", "shortcut_target_id") SELECT "id", "drive_idx", "parent_id", "name", "mime_type", "size", "modified_time", "feed_seq", "shortcut_target_id" FROM `drive_items`;--> statement-breakpoint
DROP TABLE `drive_items`;--> statement-breakpoint
ALTER TABLE `__new_drive_items` RENAME TO `drive_items`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_di_drive_id` ON `drive_items` (`drive_idx`,`id`);--> statement-breakpoint
CREATE INDEX `idx_di_siblings` ON `drive_items` (`drive_idx`,`parent_id`,`name`);--> statement-breakpoint
CREATE TABLE `__new_drive_removals` (
	`id` text NOT NULL,
	`drive_idx` integer NOT NULL,
	`feed_seq` integer NOT NULL,
	`removed_at` integer NOT NULL,
	PRIMARY KEY(`drive_idx`, `id`)
);
--> statement-breakpoint
INSERT INTO `__new_drive_removals`("id", "drive_idx", "feed_seq", "removed_at") SELECT "id", "drive_idx", "feed_seq", "removed_at" FROM `drive_removals`;--> statement-breakpoint
DROP TABLE `drive_removals`;--> statement-breakpoint
ALTER TABLE `__new_drive_removals` RENAME TO `drive_removals`;--> statement-breakpoint
CREATE INDEX `idx_dr_drive_seq` ON `drive_removals` (`drive_idx`,`feed_seq`);--> statement-breakpoint
ALTER TABLE `sync_state` ADD `root_id` text;--> statement-breakpoint
CREATE VIRTUAL TABLE `drive_items_fts` USING fts5(name, content='drive_items', content_rowid='seq', tokenize='trigram remove_diacritics 1');--> statement-breakpoint
CREATE TRIGGER `drive_items_fts_insert` AFTER INSERT ON `drive_items` BEGIN
	INSERT INTO `drive_items_fts`(rowid, name) VALUES (new.seq, new.name);
END;--> statement-breakpoint
CREATE TRIGGER `drive_items_fts_delete` AFTER DELETE ON `drive_items` BEGIN
	INSERT INTO `drive_items_fts`(`drive_items_fts`, rowid, name) VALUES ('delete', old.seq, old.name);
END;--> statement-breakpoint
CREATE TRIGGER `drive_items_fts_update` AFTER UPDATE OF name ON `drive_items` BEGIN
	INSERT INTO `drive_items_fts`(`drive_items_fts`, rowid, name) VALUES ('delete', old.seq, old.name);
	INSERT INTO `drive_items_fts`(rowid, name) VALUES (new.seq, new.name);
END;--> statement-breakpoint
INSERT INTO `drive_items_fts`(`drive_items_fts`) VALUES ('rebuild');
