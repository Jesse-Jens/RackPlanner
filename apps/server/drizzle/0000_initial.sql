CREATE TABLE `audit_events` (
	`id` text PRIMARY KEY NOT NULL,
	`at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`customer_id` text,
	`actor_id` text NOT NULL,
	`actor_name` text NOT NULL,
	`action` text NOT NULL,
	`object_type` text NOT NULL,
	`object_id` text NOT NULL,
	`before` text,
	`after` text
);
--> statement-breakpoint
CREATE INDEX `audit_events_by_customer` ON `audit_events` (`customer_id`,`at`);--> statement-breakpoint
CREATE TABLE `cable_ends` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`drawing_id` text NOT NULL,
	`cable_id` text NOT NULL,
	`side` text NOT NULL,
	`lane` integer DEFAULT 1 NOT NULL,
	`port_id` text,
	FOREIGN KEY (`customer_id`,`drawing_id`,`cable_id`) REFERENCES `cables`(`customer_id`,`drawing_id`,`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`customer_id`,`drawing_id`,`port_id`) REFERENCES `ports`(`customer_id`,`drawing_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "cable_ends_side" CHECK("cable_ends"."side" in ('A', 'B')),
	CONSTRAINT "cable_ends_lanes" CHECK("cable_ends"."lane" between 1 and 8 and ("cable_ends"."side" = 'B' or "cable_ends"."lane" = 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cable_ends_one_cable_per_port` ON `cable_ends` (`port_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `cable_ends_lane` ON `cable_ends` (`cable_id`,`side`,`lane`);--> statement-breakpoint
CREATE TABLE `cables` (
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
	CONSTRAINT "cables_kind" CHECK("cables"."kind" in ('cat5e', 'cat6', 'cat6a', 'fiber-om3', 'fiber-om4', 'fiber-os2', 'dac', 'dac-breakout', 'console', 'usb', 'power-c13-c14', 'power-c19-c20', 'power-schuko-c13', 'other')),
	CONSTRAINT "cables_status" CHECK("cables"."status" in ('planned', 'connected', 'tested', 'unknown')),
	CONSTRAINT "cables_length_source" CHECK("cables"."length_source" in ('measured', 'calculated', 'unknown')),
	CONSTRAINT "cables_length" CHECK(("cables"."length_mm" is null) = ("cables"."length_source" = 'unknown'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cables_scope` ON `cables` (`customer_id`,`drawing_id`,`id`);--> statement-breakpoint
CREATE TABLE `customers` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`short_code` text NOT NULL,
	`internal_notes` text DEFAULT '' NOT NULL,
	`show_ip` integer DEFAULT false NOT NULL,
	`show_mac` integer DEFAULT false NOT NULL,
	`show_serial` integer DEFAULT false NOT NULL,
	`show_photos` integer DEFAULT false NOT NULL,
	`show_vlans` integer DEFAULT true NOT NULL,
	`show_port_config` integer DEFAULT true NOT NULL,
	`show_endpoints` integer DEFAULT true NOT NULL,
	`allow_pdf` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `customers_short_code_unique` ON `customers` (`short_code`);--> statement-breakpoint
CREATE TABLE `device_models` (
	`id` text PRIMARY KEY NOT NULL,
	`is_template` integer NOT NULL,
	`vendor` text NOT NULL,
	`model` text NOT NULL,
	`category` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`layout_status` text NOT NULL,
	`source` text,
	`definition` text NOT NULL,
	CONSTRAINT "device_models_category" CHECK("device_models"."category" in ('switch', 'gateway', 'router', 'server', 'storage', 'patch_panel', 'fiber_panel', 'cable_manager', 'brush_panel', 'blank', 'shelf', 'drawer', 'pdu', 'ups', 'chassis', 'other')),
	CONSTRAINT "device_models_status" CHECK("device_models"."layout_status" in ('verified', 'approximate'))
);
--> statement-breakpoint
CREATE TABLE `devices` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`drawing_id` text NOT NULL,
	`origin_id` text,
	`rack_id` text NOT NULL,
	`model_id` text,
	`name` text NOT NULL,
	`mount` text NOT NULL,
	`position_u` integer,
	`shelf_device_id` text,
	`x_mm` real,
	`mac` text,
	`serial` text,
	`external_id` text,
	`management_ip` text,
	`notes` text DEFAULT '' NOT NULL,
	`model_snapshot` text NOT NULL,
	FOREIGN KEY (`model_id`) REFERENCES `device_models`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`customer_id`,`drawing_id`,`rack_id`) REFERENCES `racks`(`customer_id`,`drawing_id`,`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`customer_id`,`drawing_id`,`rack_id`,`shelf_device_id`) REFERENCES `devices`(`customer_id`,`drawing_id`,`rack_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "devices_mount" CHECK("devices"."mount" in ('front', 'rear', 'both', 'shelf', 'vertical_rear')),
	CONSTRAINT "devices_position" CHECK("devices"."position_u" between 1 and 52 or ("devices"."position_u" is null and "devices"."mount" = 'vertical_rear')),
	CONSTRAINT "devices_shelf" CHECK(("devices"."mount" = 'shelf') = ("devices"."shelf_device_id" is not null))
);
--> statement-breakpoint
CREATE INDEX `devices_by_rack` ON `devices` (`rack_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `devices_scope` ON `devices` (`customer_id`,`drawing_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `devices_rack` ON `devices` (`customer_id`,`drawing_id`,`rack_id`,`id`);--> statement-breakpoint
CREATE TABLE `drawings` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`based_on_id` text,
	`archived_at` text,
	`revision` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`customer_id`,`based_on_id`) REFERENCES `drawings`(`customer_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "drawings_kind" CHECK("drawings"."kind" in ('existing', 'design'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `drawings_scope` ON `drawings` (`customer_id`,`id`);--> statement-breakpoint
CREATE TABLE `endpoints` (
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
	CONSTRAINT "endpoints_kind" CHECK("endpoints"."kind" in ('wall_outlet', 'workstation', 'phone', 'access_point', 'camera', 'printer', 'server', 'iot', 'provider', 'mains', 'other'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `endpoints_scope` ON `endpoints` (`customer_id`,`drawing_id`,`id`);--> statement-breakpoint
CREATE TABLE `photos` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`drawing_id` text NOT NULL,
	`origin_id` text,
	`rack_id` text NOT NULL,
	`side` text NOT NULL,
	`taken_at` text NOT NULL,
	`visible_to_customer` integer DEFAULT false NOT NULL,
	`file_key` text NOT NULL,
	FOREIGN KEY (`customer_id`,`drawing_id`,`rack_id`) REFERENCES `racks`(`customer_id`,`drawing_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "photos_side" CHECK("photos"."side" in ('front', 'rear'))
);
--> statement-breakpoint
CREATE TABLE `port_allowed_vlans` (
	`customer_id` text NOT NULL,
	`drawing_id` text NOT NULL,
	`port_id` text NOT NULL,
	`vlan_id` text NOT NULL,
	PRIMARY KEY(`port_id`, `vlan_id`),
	FOREIGN KEY (`customer_id`,`drawing_id`,`port_id`) REFERENCES `port_configs`(`customer_id`,`drawing_id`,`port_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`customer_id`,`drawing_id`,`vlan_id`) REFERENCES `vlans`(`customer_id`,`drawing_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `port_configs` (
	`port_id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`drawing_id` text NOT NULL,
	`admin_state` text DEFAULT 'unknown' NOT NULL,
	`mode` text DEFAULT 'unknown' NOT NULL,
	`native_vlan_id` text,
	`allowed_vlan_mode` text DEFAULT 'unknown' NOT NULL,
	`speed_mbps` integer,
	`poe` text DEFAULT 'unknown' NOT NULL,
	`lag_group` text,
	`dot1x` text DEFAULT 'unknown' NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`customer_id`,`drawing_id`,`port_id`) REFERENCES `ports`(`customer_id`,`drawing_id`,`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`customer_id`,`drawing_id`,`native_vlan_id`) REFERENCES `vlans`(`customer_id`,`drawing_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "port_configs_states" CHECK("port_configs"."admin_state" in ('on', 'off', 'unknown') and "port_configs"."poe" in ('on', 'off', 'unknown') and "port_configs"."dot1x" in ('on', 'off', 'unknown')),
	CONSTRAINT "port_configs_mode" CHECK("port_configs"."mode" in ('access', 'trunk', 'routed', 'unknown')),
	CONSTRAINT "port_configs_allowed" CHECK("port_configs"."allowed_vlan_mode" in ('all', 'list', 'unknown'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `port_configs_scope` ON `port_configs` (`customer_id`,`drawing_id`,`port_id`);--> statement-breakpoint
CREATE TABLE `ports` (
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
	CONSTRAINT "ports_owner" CHECK(("ports"."device_id" is null) <> ("ports"."endpoint_id" is null)),
	CONSTRAINT "ports_type" CHECK("ports"."port_type" in ('rj45', 'sfp', 'sfp+', 'sfp28', 'qsfp+', 'qsfp28', 'lc-duplex', 'sc', 'st', 'idc', 'console-rj45', 'console-usb', 'usb-a', 'usb-c', 'c13', 'c14', 'c19', 'c20', 'schuko')),
	CONSTRAINT "ports_function" CHECK("ports"."function" in ('network', 'passthrough', 'power_in', 'power_out', 'console', 'other')),
	CONSTRAINT "ports_pair_function" CHECK("ports"."paired_port_id" is null or "ports"."function" = 'passthrough'),
	CONSTRAINT "ports_not_own_pair" CHECK("ports"."paired_port_id" is null or "ports"."paired_port_id" <> "ports"."id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ports_scope` ON `ports` (`customer_id`,`drawing_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `ports_device_key` ON `ports` (`device_id`,`model_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `ports_endpoint_key` ON `ports` (`endpoint_id`,`model_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `ports_pair` ON `ports` (`paired_port_id`);--> statement-breakpoint
CREATE TABLE `rack_rows` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`drawing_id` text NOT NULL,
	`origin_id` text,
	`site_id` text NOT NULL,
	`room_id` text NOT NULL,
	`name` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`customer_id`,`drawing_id`,`site_id`,`room_id`) REFERENCES `rooms`(`customer_id`,`drawing_id`,`site_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rack_rows_site` ON `rack_rows` (`customer_id`,`drawing_id`,`site_id`,`id`);--> statement-breakpoint
CREATE TABLE `racks` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`drawing_id` text NOT NULL,
	`origin_id` text,
	`site_id` text NOT NULL,
	`row_id` text NOT NULL,
	`name` text NOT NULL,
	`position_in_row` integer NOT NULL,
	`height_u` integer NOT NULL,
	`type` text NOT NULL,
	`width_mm` real NOT NULL,
	`outer_depth_mm` real NOT NULL,
	`rail_distance_mm` real NOT NULL,
	`front_rail_to_door_mm` real,
	`rear_rail_to_door_mm` real,
	`cable_clearance_mm` real DEFAULT 100 NOT NULL,
	`numbering` text DEFAULT 'bottom_up' NOT NULL,
	`last_checked_at` text,
	`last_checked_by` text,
	`revision` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`customer_id`,`drawing_id`,`site_id`,`row_id`) REFERENCES `rack_rows`(`customer_id`,`drawing_id`,`site_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "racks_height" CHECK("racks"."height_u" between 1 and 52),
	CONSTRAINT "racks_type" CHECK("racks"."type" in ('wall', 'cabinet', 'open_frame')),
	CONSTRAINT "racks_numbering" CHECK("racks"."numbering" in ('bottom_up', 'top_down')),
	CONSTRAINT "racks_sizes" CHECK("racks"."rail_distance_mm" > 0 and "racks"."outer_depth_mm" > 0 and "racks"."width_mm" >= 482.6)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `racks_name_per_site` ON `racks` (`drawing_id`,`site_id`,lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX `racks_scope` ON `racks` (`customer_id`,`drawing_id`,`id`);--> statement-breakpoint
CREATE TABLE `rooms` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`drawing_id` text NOT NULL,
	`origin_id` text,
	`site_id` text NOT NULL,
	`name` text NOT NULL,
	`floor` text DEFAULT '' NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`customer_id`,`drawing_id`,`site_id`) REFERENCES `sites`(`customer_id`,`drawing_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rooms_scope` ON `rooms` (`customer_id`,`drawing_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `rooms_site` ON `rooms` (`customer_id`,`drawing_id`,`site_id`,`id`);--> statement-breakpoint
CREATE TABLE `sites` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`drawing_id` text NOT NULL,
	`origin_id` text,
	`name` text NOT NULL,
	`address` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`customer_id`,`drawing_id`) REFERENCES `drawings`(`customer_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sites_scope` ON `sites` (`customer_id`,`drawing_id`,`id`);--> statement-breakpoint
CREATE TABLE `transceivers` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`drawing_id` text NOT NULL,
	`origin_id` text,
	`port_id` text NOT NULL,
	`kind` text NOT NULL,
	`connector` text NOT NULL,
	`speed_mbps` integer,
	FOREIGN KEY (`customer_id`,`drawing_id`,`port_id`) REFERENCES `ports`(`customer_id`,`drawing_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "transceivers_kind" CHECK("transceivers"."kind" in ('sr', 'lr', 'bx-u', 'bx-d', 'rj45')),
	CONSTRAINT "transceivers_connector" CHECK("transceivers"."connector" in ('lc-duplex', 'lc-simplex', 'rj45'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `transceivers_port_id_unique` ON `transceivers` (`port_id`);--> statement-breakpoint
CREATE TABLE `vlans` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`drawing_id` text NOT NULL,
	`origin_id` text,
	`vid` integer NOT NULL,
	`name` text NOT NULL,
	`subnet` text,
	`color` text NOT NULL,
	`purpose` text NOT NULL,
	FOREIGN KEY (`customer_id`,`drawing_id`) REFERENCES `drawings`(`customer_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "vlans_vid_range" CHECK("vlans"."vid" between 1 and 4094),
	CONSTRAINT "vlans_purpose" CHECK("vlans"."purpose" in ('management', 'users', 'guest', 'voice', 'iot', 'camera', 'other'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `vlans_scope` ON `vlans` (`customer_id`,`drawing_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `vlans_vid` ON `vlans` (`drawing_id`,`vid`);