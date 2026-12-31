-- Nothing could store a photo before this version, so there is nothing to keep.
DROP TABLE `photos`;
--> statement-breakpoint
CREATE TABLE `photos` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`rack_id` text NOT NULL,
	`side` text NOT NULL,
	`taken_at` text NOT NULL,
	`added_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`added_by` text NOT NULL,
	`shown_at` text,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "photos_side" CHECK("photos"."side" in ('front', 'rear'))
);
--> statement-breakpoint
CREATE INDEX `photos_rack` ON `photos` (`customer_id`,`rack_id`);
--> statement-breakpoint
ALTER TABLE `rooms` ADD `label_code` text DEFAULT '' NOT NULL;
