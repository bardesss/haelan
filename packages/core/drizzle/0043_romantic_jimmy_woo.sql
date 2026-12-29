CREATE TABLE `workout_merges` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text NOT NULL,
	`first_source_id` text NOT NULL,
	`first_external_id` text NOT NULL,
	`second_source_id` text NOT NULL,
	`second_external_id` text NOT NULL,
	`created_at_ms` integer NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workout_merges_pair` ON `workout_merges` (`person_id`,`first_source_id`,`first_external_id`,`second_source_id`,`second_external_id`);