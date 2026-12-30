CREATE TABLE `share_links` (
	`code` text PRIMARY KEY NOT NULL,
	`drive_idx` integer NOT NULL,
	`file_id` text NOT NULL,
	`created_at` integer NOT NULL
) WITHOUT ROWID;
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_sl_drive_file` ON `share_links` (`drive_idx`,`file_id`);