CREATE TABLE `source_group_joins` (
	`person_id` text NOT NULL,
	`key` text NOT NULL,
	`into_key` text NOT NULL,
	`updated_at_ms` integer NOT NULL,
	PRIMARY KEY(`person_id`, `key`),
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `source_group_names` (
	`person_id` text NOT NULL,
	`key` text NOT NULL,
	`name` text NOT NULL,
	`updated_at_ms` integer NOT NULL,
	PRIMARY KEY(`person_id`, `key`),
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action
);
