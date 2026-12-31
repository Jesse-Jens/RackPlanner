CREATE TABLE `released_drawings` (
	`customer_id` text NOT NULL,
	`drawing_id` text NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`dossier` blob NOT NULL,
	PRIMARY KEY(`customer_id`, `drawing_id`),
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "released_drawings_kind" CHECK("released_drawings"."kind" in ('existing', 'design'))
);
--> statement-breakpoint
ALTER TABLE `customers` ADD `view_paused_at` text;--> statement-breakpoint
ALTER TABLE `drawings` ADD `shared_at` text;