CREATE TABLE `deletions` (
	`uid` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`deleted_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
