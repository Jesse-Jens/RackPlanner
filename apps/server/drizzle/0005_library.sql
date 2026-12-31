-- Triggers are kept in src/db/rules.sql from here on; they would be in the way of rebuilding the tables.
DROP TRIGGER `ports_id_is_permanent`;--> statement-breakpoint
DROP TRIGGER `ports_pair_insert`;--> statement-breakpoint
DROP TRIGGER `ports_pair_insert_late`;--> statement-breakpoint
DROP TRIGGER `ports_pair_update`;--> statement-breakpoint
DROP TRIGGER `ports_unpair`;--> statement-breakpoint
DROP TRIGGER `cable_ends_breakout_insert`;--> statement-breakpoint
DROP TRIGGER `cable_ends_breakout_update`;--> statement-breakpoint
DROP TRIGGER `cables_keep_breakout`;--> statement-breakpoint
DROP TRIGGER `audit_events_no_update`;--> statement-breakpoint
DROP TRIGGER `audit_events_no_delete`;--> statement-breakpoint
CREATE TABLE `module_types` (
	`id` text PRIMARY KEY NOT NULL,
	`origin` text NOT NULL,
	`vendor` text NOT NULL,
	`model` text NOT NULL,
	`definition` text NOT NULL,
	CONSTRAINT "module_types_origin" CHECK("module_types"."origin" in ('template', 'netbox', 'own'))
);
--> statement-breakpoint
CREATE INDEX `module_types_by_vendor` ON `module_types` (`vendor`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_cables` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`drawing_id` text NOT NULL,
	`origin_id` text,
	`label` text DEFAULT '' NOT NULL,
	`kind` text NOT NULL,
	`color` text NOT NULL,
	`length_mm` integer,
	`length_source` text DEFAULT 'unknown' NOT NULL,
	`status` text DEFAULT 'unknown' NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`customer_id`,`drawing_id`) REFERENCES `drawings`(`customer_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "cables_kind" CHECK("__new_cables"."kind" in ('cat5e', 'cat6', 'cat6a', 'fiber-om3', 'fiber-om4', 'fiber-os2', 'dac', 'dac-breakout', 'console', 'usb', 'power-c13-c14', 'power-c19-c20', 'power-schuko-c13', 'power-other', 'other')),
	CONSTRAINT "cables_status" CHECK("__new_cables"."status" in ('planned', 'connected', 'tested', 'unknown')),
	CONSTRAINT "cables_length_source" CHECK("__new_cables"."length_source" in ('measured', 'calculated', 'unknown')),
	CONSTRAINT "cables_length" CHECK(("__new_cables"."length_mm" is null) = ("__new_cables"."length_source" = 'unknown'))
);
--> statement-breakpoint
INSERT INTO `__new_cables`("id", "customer_id", "drawing_id", "origin_id", "label", "kind", "color", "length_mm", "length_source", "status", "note") SELECT "id", "customer_id", "drawing_id", "origin_id", "label", "kind", "color", "length_mm", "length_source", "status", "note" FROM `cables`;--> statement-breakpoint
DROP TABLE `cables`;--> statement-breakpoint
ALTER TABLE `__new_cables` RENAME TO `cables`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `cables_scope` ON `cables` (`customer_id`,`drawing_id`,`id`);--> statement-breakpoint
CREATE TABLE `__new_ports` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`drawing_id` text NOT NULL,
	`origin_id` text,
	`device_id` text,
	`endpoint_id` text,
	`model_key` text NOT NULL,
	`name` text NOT NULL,
	`port_type` text NOT NULL,
	`function` text NOT NULL,
	`paired_port_id` text,
	FOREIGN KEY (`customer_id`,`drawing_id`,`device_id`) REFERENCES `devices`(`customer_id`,`drawing_id`,`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`customer_id`,`drawing_id`,`endpoint_id`) REFERENCES `endpoints`(`customer_id`,`drawing_id`,`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`customer_id`,`drawing_id`,`paired_port_id`) REFERENCES `ports`(`customer_id`,`drawing_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ports_owner" CHECK(("__new_ports"."device_id" is null) <> ("__new_ports"."endpoint_id" is null)),
	CONSTRAINT "ports_type" CHECK("__new_ports"."port_type" in ('rj45', 'sfp', 'sfp+', 'sfp28', 'sfp56', 'qsfp+', 'qsfp28', 'qsfp56', 'qsfp-dd', 'osfp', 'lc-duplex', 'sc', 'st', 'idc', 'console-rj45', 'console-usb', 'usb-a', 'usb-c', 'c13', 'c14', 'c19', 'c20', 'schuko', 'dc', 'power-other', 'other')),
	CONSTRAINT "ports_function" CHECK("__new_ports"."function" in ('network', 'passthrough', 'power_in', 'power_out', 'console', 'other')),
	CONSTRAINT "ports_pair_function" CHECK("__new_ports"."paired_port_id" is null or "__new_ports"."function" = 'passthrough'),
	CONSTRAINT "ports_not_own_pair" CHECK("__new_ports"."paired_port_id" is null or "__new_ports"."paired_port_id" <> "__new_ports"."id")
);
--> statement-breakpoint
INSERT INTO `__new_ports`("id", "customer_id", "drawing_id", "origin_id", "device_id", "endpoint_id", "model_key", "name", "port_type", "function", "paired_port_id") SELECT "id", "customer_id", "drawing_id", "origin_id", "device_id", "endpoint_id", "model_key", "name", "port_type", "function", "paired_port_id" FROM `ports`;--> statement-breakpoint
DROP TABLE `ports`;--> statement-breakpoint
ALTER TABLE `__new_ports` RENAME TO `ports`;--> statement-breakpoint
CREATE UNIQUE INDEX `ports_scope` ON `ports` (`customer_id`,`drawing_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `ports_device_key` ON `ports` (`device_id`,`model_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `ports_endpoint_key` ON `ports` (`endpoint_id`,`model_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `ports_pair` ON `ports` (`paired_port_id`);--> statement-breakpoint
CREATE TABLE `__new_device_models` (
	`id` text PRIMARY KEY NOT NULL,
	`origin` text NOT NULL,
	`vendor` text NOT NULL,
	`model` text NOT NULL,
	`category` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`modified` integer DEFAULT false NOT NULL,
	`layout_status` text NOT NULL,
	`source` text DEFAULT '' NOT NULL,
	`definition` text NOT NULL,
	`summary` text NOT NULL,
	CONSTRAINT "device_models_origin" CHECK("__new_device_models"."origin" in ('template', 'netbox', 'own')),
	CONSTRAINT "device_models_category" CHECK("__new_device_models"."category" in ('switch', 'gateway', 'router', 'server', 'storage', 'patch_panel', 'fiber_panel', 'cable_manager', 'brush_panel', 'blank', 'shelf', 'drawer', 'pdu', 'ups', 'chassis', 'other')),
	CONSTRAINT "device_models_status" CHECK("__new_device_models"."layout_status" in ('verified', 'approximate'))
);
--> statement-breakpoint
-- Until now there were only templates. Their definitions and summaries are written again at every start.
INSERT INTO `__new_device_models`("id", "origin", "vendor", "model", "category", "version", "layout_status", "source", "definition", "summary") SELECT "id", 'template', "vendor", "model", "category", "version", "layout_status", coalesce("source", ''), "definition", '{}' FROM `device_models`;--> statement-breakpoint
DROP TABLE `device_models`;--> statement-breakpoint
ALTER TABLE `__new_device_models` RENAME TO `device_models`;