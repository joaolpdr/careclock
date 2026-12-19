CREATE TABLE `catalog_barcodes` (
	`code` text NOT NULL,
	`version` text NOT NULL,
	`entry_id` text NOT NULL,
	PRIMARY KEY(`code`, `version`, `entry_id`)
);
--> statement-breakpoint
CREATE TABLE `catalog_entries` (
	`version` text NOT NULL,
	`id` text NOT NULL,
	`brand` text NOT NULL,
	`active_ingredient` text NOT NULL,
	`strength` text NOT NULL,
	`form` text NOT NULL,
	`unit` text NOT NULL,
	`package_size` real,
	`package_label` text NOT NULL,
	`manufacturer` text NOT NULL,
	`generic` integer NOT NULL,
	`prescription_type` text NOT NULL,
	`stripe` text,
	`barcodes` text NOT NULL,
	`kind` text NOT NULL,
	`search_text` text NOT NULL,
	`ingredient_key` text NOT NULL,
	`strength_order` real,
	PRIMARY KEY(`version`, `id`)
);
--> statement-breakpoint
CREATE INDEX `catalog_entries_ingredient_idx` ON `catalog_entries` (`version`,`ingredient_key`);