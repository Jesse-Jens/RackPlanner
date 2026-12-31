CREATE TABLE `acceptances` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`drawing_id` text NOT NULL,
	`origin_id` text,
	`finding_key` text NOT NULL,
	`reason` text NOT NULL,
	`accepted_by` text NOT NULL,
	`accepted_at` text NOT NULL,
	FOREIGN KEY (`customer_id`,`drawing_id`) REFERENCES `drawings`(`customer_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `acceptances_finding` ON `acceptances` (`drawing_id`,`finding_key`);--> statement-breakpoint
CREATE TABLE `solved_findings` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`drawing_id` text NOT NULL,
	`at` text NOT NULL,
	`solved_by` text NOT NULL,
	`finding` text NOT NULL,
	FOREIGN KEY (`customer_id`,`drawing_id`) REFERENCES `drawings`(`customer_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `solved_findings_by_date` ON `solved_findings` (`drawing_id`,`at`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_endpoints` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`drawing_id` text NOT NULL,
	`origin_id` text,
	`room_id` text,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`mac` text,
	`ip` text,
	`poe_watts` real,
	FOREIGN KEY (`customer_id`,`drawing_id`) REFERENCES `drawings`(`customer_id`,`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`customer_id`,`drawing_id`,`room_id`) REFERENCES `rooms`(`customer_id`,`drawing_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "endpoints_kind" CHECK("__new_endpoints"."kind" in ('wall_outlet', 'workstation', 'phone', 'access_point', 'camera', 'printer', 'server', 'iot', 'guest', 'provider', 'mains', 'other'))
);
--> statement-breakpoint
INSERT INTO `__new_endpoints`("id", "customer_id", "drawing_id", "origin_id", "room_id", "name", "kind", "mac", "ip", "poe_watts") SELECT "id", "customer_id", "drawing_id", "origin_id", "room_id", "name", "kind", "mac", "ip", "poe_watts" FROM `endpoints`;--> statement-breakpoint
DROP TABLE `endpoints`;--> statement-breakpoint
ALTER TABLE `__new_endpoints` RENAME TO `endpoints`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `endpoints_scope` ON `endpoints` (`customer_id`,`drawing_id`,`id`);