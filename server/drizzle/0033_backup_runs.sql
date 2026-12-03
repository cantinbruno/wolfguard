CREATE TABLE IF NOT EXISTS `backup_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`at` integer NOT NULL,
	`ok` integer NOT NULL,
	`bytes` integer NOT NULL,
	`verified` integer NOT NULL,
	`message` text NOT NULL
);
