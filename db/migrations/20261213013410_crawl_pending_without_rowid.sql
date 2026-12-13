-- void:allow-destructive
-- The rows are copied before the drop. D1 bills a write per b-tree entry. With a rowid, inserting a pending folder writes the table and
-- its primary key index; WITHOUT ROWID keeps both in one b-tree, so the insert costs one write.
CREATE TABLE `crawl_pending_new` (
	`drive_idx` integer NOT NULL,
	`folder_id` text NOT NULL,
	PRIMARY KEY(`drive_idx`, `folder_id`)
) WITHOUT ROWID;
--> statement-breakpoint
INSERT INTO `crawl_pending_new` SELECT `drive_idx`, `folder_id` FROM `crawl_pending`;
--> statement-breakpoint
DROP TABLE `crawl_pending`;
--> statement-breakpoint
ALTER TABLE `crawl_pending_new` RENAME TO `crawl_pending`;
