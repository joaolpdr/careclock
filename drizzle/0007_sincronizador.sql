CREATE TABLE `dose_conflicts` (
	`uid` text PRIMARY KEY NOT NULL,
	`medication_id` integer NOT NULL,
	`dose_log_uid` text NOT NULL,
	`status` text NOT NULL,
	`amount` real NOT NULL,
	`taken_at` integer,
	`note` text,
	`recorded_at` integer NOT NULL,
	`recorded_by_member` text NOT NULL,
	`resolution` text,
	`replaced` text,
	`resolved_by_member` text,
	`resolved_at` integer,
	FOREIGN KEY (`medication_id`) REFERENCES `medications`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `dose_conflicts_log_idx` ON `dose_conflicts` (`dose_log_uid`);--> statement-breakpoint
CREATE INDEX `dose_conflicts_medication_idx` ON `dose_conflicts` (`medication_id`);--> statement-breakpoint
CREATE TABLE `members` (
	`uid` text PRIMARY KEY NOT NULL,
	`profile_id` integer NOT NULL,
	`role` text NOT NULL,
	`display_name` text NOT NULL,
	`removed_at` integer,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `members_profile_idx` ON `members` (`profile_id`);--> statement-breakpoint
CREATE TABLE `outbox` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`patient_uid` text NOT NULL,
	`operation` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `outbox_patient_idx` ON `outbox` (`patient_uid`,`id`);--> statement-breakpoint
CREATE TABLE `sync_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`patient_uid` text NOT NULL,
	`kind` text NOT NULL,
	`payload` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sync_patients` (
	`patient_uid` text PRIMARY KEY NOT NULL,
	`member_uid` text,
	`role` text NOT NULL,
	`cursor` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE `dose_logs` ADD `recorded_by_member` text;--> statement-breakpoint
ALTER TABLE `dose_logs` ADD `stock_uid` text;--> statement-breakpoint
ALTER TABLE `dose_logs` ADD `stock_clock` integer;--> statement-breakpoint
ALTER TABLE `dose_logs` ADD `version` integer;--> statement-breakpoint
ALTER TABLE `medications` ADD `version` integer;--> statement-breakpoint
ALTER TABLE `prescriptions` ADD `photo_path` text;--> statement-breakpoint
ALTER TABLE `prescriptions` ADD `version` integer;--> statement-breakpoint
ALTER TABLE `stock_movements` ADD `version` integer;