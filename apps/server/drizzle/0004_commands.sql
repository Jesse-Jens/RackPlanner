CREATE TABLE `applied_commands` (
	`customer_id` text NOT NULL,
	`drawing_id` text NOT NULL,
	`command_id` text NOT NULL,
	`at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`result` text NOT NULL,
	PRIMARY KEY(`customer_id`, `drawing_id`, `command_id`),
	FOREIGN KEY (`customer_id`,`drawing_id`) REFERENCES `drawings`(`customer_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `applied_commands_by_date` ON `applied_commands` (`at`);--> statement-breakpoint
ALTER TABLE `drawings` ADD `changed_at` text DEFAULT '1970-01-01T00:00:00.000Z' NOT NULL;