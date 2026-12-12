ALTER TABLE `dose_logs` ADD `taken_at` integer;--> statement-breakpoint
ALTER TABLE `dose_logs` ADD `snoozed_until` integer;--> statement-breakpoint
ALTER TABLE `dose_logs` ADD `note` text;--> statement-breakpoint
ALTER TABLE `dose_logs` ADD `recorded_by_profile_id` integer;