CREATE TABLE `dose_snoozes` (
	`medication_id` integer NOT NULL,
	`dose_key` text NOT NULL,
	`scheduled_at` integer NOT NULL,
	`until` integer NOT NULL,
	PRIMARY KEY(`medication_id`, `dose_key`),
	FOREIGN KEY (`medication_id`) REFERENCES `medications`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `stock_movements` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`uid` text DEFAULT '' NOT NULL,
	`medication_id` integer NOT NULL,
	`kind` text NOT NULL,
	`amount` real NOT NULL,
	`clock` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`medication_id`) REFERENCES `medications`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `stock_movements_medication_idx` ON `stock_movements` (`medication_id`,`clock`);--> statement-breakpoint
CREATE UNIQUE INDEX `stock_movements_uid_idx` ON `stock_movements` (`uid`);--> statement-breakpoint
DROP INDEX `dose_logs_unique_idx`;--> statement-breakpoint
ALTER TABLE `dose_logs` ADD `uid` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `dose_logs` ADD `dose_key` text DEFAULT '' NOT NULL;--> statement-breakpoint
UPDATE `dose_logs` SET `dose_key` = CASE (SELECT `schedule_kind` FROM `medications` WHERE `medications`.`id` = `dose_logs`.`medication_id`)
	WHEN 'INTERVAL' THEN strftime('%Y-%m-%dT%H:%MZ', `scheduled_at` / 1000, 'unixepoch')
	ELSE strftime('%Y-%m-%dT%H:%M', `scheduled_at` / 1000, 'unixepoch', 'localtime') END;--> statement-breakpoint
UPDATE `dose_logs` SET `dose_key` = `dose_key` || '#' || `id` WHERE `id` NOT IN (SELECT (SELECT `k`.`id` FROM `dose_logs` `k` WHERE `k`.`medication_id` = `g`.`medication_id` AND `k`.`dose_key` = `g`.`dose_key` ORDER BY `k`.`status` = 'SNOOZED', `k`.`id` LIMIT 1) FROM `dose_logs` `g` GROUP BY `g`.`medication_id`, `g`.`dose_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `dose_logs_dose_idx` ON `dose_logs` (`medication_id`,`dose_key`);--> statement-breakpoint
CREATE INDEX `dose_logs_scheduled_idx` ON `dose_logs` (`scheduled_at`);--> statement-breakpoint
UPDATE `dose_logs` SET `uid` = lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)));--> statement-breakpoint
CREATE UNIQUE INDEX `dose_logs_uid_idx` ON `dose_logs` (`uid`);--> statement-breakpoint
ALTER TABLE `medications` ADD `uid` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `medications` ADD `time_zone` text;--> statement-breakpoint
UPDATE `medications` SET `uid` = lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)));--> statement-breakpoint
CREATE UNIQUE INDEX `medications_uid_idx` ON `medications` (`uid`);--> statement-breakpoint
ALTER TABLE `prescriptions` ADD `uid` text DEFAULT '' NOT NULL;--> statement-breakpoint
UPDATE `prescriptions` SET `uid` = lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)));--> statement-breakpoint
CREATE UNIQUE INDEX `prescriptions_uid_idx` ON `prescriptions` (`uid`);--> statement-breakpoint
ALTER TABLE `profiles` ADD `uid` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `profiles` ADD `time_zone` text;--> statement-breakpoint
UPDATE `profiles` SET `uid` = lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)));--> statement-breakpoint
CREATE UNIQUE INDEX `profiles_uid_idx` ON `profiles` (`uid`);--> statement-breakpoint
ALTER TABLE `trips` ADD `uid` text DEFAULT '' NOT NULL;--> statement-breakpoint
UPDATE `trips` SET `uid` = lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)));--> statement-breakpoint
CREATE UNIQUE INDEX `trips_uid_idx` ON `trips` (`uid`);--> statement-breakpoint
INSERT INTO `dose_snoozes` (`medication_id`, `dose_key`, `scheduled_at`, `until`)
	SELECT `medication_id`, `dose_key`, `scheduled_at`, `snoozed_until` FROM `dose_logs` WHERE `status` = 'SNOOZED' AND `snoozed_until` IS NOT NULL;--> statement-breakpoint
DELETE FROM `dose_logs` WHERE `status` = 'SNOOZED';--> statement-breakpoint
INSERT INTO `stock_movements` (`uid`, `medication_id`, `kind`, `amount`, `clock`)
	SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))), `id`, 'COUNT', `stock_quantity`, unixepoch() * 1000 FROM `medications` WHERE `stock_known` = 1;
