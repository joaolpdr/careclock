CREATE TABLE `app_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
ALTER TABLE `medications` ADD `active_ingredient` text;--> statement-breakpoint
ALTER TABLE `medications` ADD `catalog_id` text;--> statement-breakpoint
ALTER TABLE `medications` ADD `stock_known` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `medications` ADD `ended_on` text;