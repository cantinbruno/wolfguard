CREATE TABLE `site_hits` (
	`day` text NOT NULL,
	`path` text NOT NULL,
	`ref` text NOT NULL,
	`country` text NOT NULL,
	`hits` integer NOT NULL,
	PRIMARY KEY(`day`, `path`, `ref`, `country`)
);
--> statement-breakpoint
CREATE TABLE `site_origins` (
	`origin` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL
);
