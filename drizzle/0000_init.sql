CREATE TABLE `dose_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`medication_id` integer NOT NULL,
	`scheduled_at` integer NOT NULL,
	`recorded_at` integer NOT NULL,
	`status` text NOT NULL,
	`amount` real NOT NULL,
	FOREIGN KEY (`medication_id`) REFERENCES `medications`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `dose_logs_unique_idx` ON `dose_logs` (`medication_id`,`scheduled_at`);--> statement-breakpoint
CREATE TABLE `medications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` integer NOT NULL,
	`name` text NOT NULL,
	`strength` text,
	`unit` text NOT NULL,
	`treatment_type` text NOT NULL,
	`prescription_type` text NOT NULL,
	`starts_at` integer NOT NULL,
	`duration_days` integer,
	`schedule_kind` text NOT NULL,
	`schedule_times` text,
	`interval_hours` real,
	`dose_amount` real NOT NULL,
	`stock_quantity` real DEFAULT 0 NOT NULL,
	`units_per_package` real,
	`low_stock_lead_days` integer DEFAULT 7 NOT NULL,
	`renewal_lead_days` integer DEFAULT 7 NOT NULL,
	`instructions` text,
	`archived` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `medications_profile_idx` ON `medications` (`profile_id`);--> statement-breakpoint
CREATE TABLE `prescriptions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`medication_id` integer NOT NULL,
	`issued_on` text NOT NULL,
	`validity_days` integer NOT NULL,
	`prescriber` text,
	`photo_uri` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`medication_id`) REFERENCES `medications`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `prescriptions_medication_idx` ON `prescriptions` (`medication_id`,`issued_on`);--> statement-breakpoint
CREATE TABLE `profiles` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`is_owner` integer DEFAULT false NOT NULL,
	`relationship` text,
	`birth_date` text,
	`color` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
