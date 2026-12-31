CREATE TABLE `logo` (
	`id` integer PRIMARY KEY NOT NULL,
	`png` blob NOT NULL,
	`hash` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	CONSTRAINT "logo_one_row" CHECK("logo"."id" = 1)
);
