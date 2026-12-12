-- void:allow-destructive
DROP TABLE `drive_removals`;--> statement-breakpoint
ALTER TABLE `drive_items` ADD `epoch` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `drive_items` DROP COLUMN `feed_seq`;--> statement-breakpoint
ALTER TABLE `sync_state` ADD `epoch` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `sync_state` ADD `crawl_touched_at` integer;--> statement-breakpoint
ALTER TABLE `sync_state` DROP COLUMN `crawl_requested_at`;--> statement-breakpoint
ALTER TABLE `sync_state` DROP COLUMN `feed_seq`;--> statement-breakpoint
DROP TRIGGER `drive_items_fts_update`;--> statement-breakpoint
CREATE TRIGGER `drive_items_fts_update` AFTER UPDATE OF name ON `drive_items` WHEN old.name IS NOT new.name BEGIN
	INSERT INTO `drive_items_fts`(`drive_items_fts`, rowid, name) VALUES ('delete', old.seq, old.name);
	INSERT INTO `drive_items_fts`(rowid, name) VALUES (new.seq, new.name);
END;--> statement-breakpoint
DELETE FROM `crawl_pending`;--> statement-breakpoint
UPDATE `sync_state` SET `page_token` = NULL, `status` = 'idle' WHERE `status` = 'crawling';