CREATE TABLE `design_bases` (
	`customer_id` text NOT NULL,
	`drawing_id` text NOT NULL,
	`dossier` blob NOT NULL,
	PRIMARY KEY(`customer_id`, `drawing_id`),
	FOREIGN KEY (`customer_id`,`drawing_id`) REFERENCES `drawings`(`customer_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `drawings` ADD `based_on_revision` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `drawings_one_current` ON `drawings` (`customer_id`) WHERE kind = 'existing' and archived_at is null;