CREATE TABLE `vault_journal` (
	`version` integer PRIMARY KEY NOT NULL,
	`base_key` text NOT NULL,
	`data` text NOT NULL,
	`bytes` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `vault_journal_base` ON `vault_journal` (`base_key`,`version`);
