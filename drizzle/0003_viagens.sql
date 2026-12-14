CREATE TABLE `trip_packed` (
	`trip_id` integer NOT NULL,
	`medication_id` integer NOT NULL,
	PRIMARY KEY(`trip_id`, `medication_id`),
	FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`medication_id`) REFERENCES `medications`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `trip_profiles` (
	`trip_id` integer NOT NULL,
	`profile_id` integer NOT NULL,
	PRIMARY KEY(`trip_id`, `profile_id`),
	FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `trips` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`destination` text,
	`departure_on` text NOT NULL,
	`return_on` text NOT NULL,
	`margin_days` integer DEFAULT 2 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
