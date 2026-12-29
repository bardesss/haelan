CREATE TABLE `session_sets` (
	`session_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`exercise_ordinal` integer NOT NULL,
	`exercise_name` text NOT NULL,
	`exercise_external_id` text,
	`muscles` text,
	`exercise_note` text,
	`set_number` integer NOT NULL,
	`side` text,
	`kind` text,
	`kg` real,
	`reps` integer,
	`seconds` real,
	`rpe` real,
	`rir` real,
	PRIMARY KEY(`session_id`, `ordinal`),
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
