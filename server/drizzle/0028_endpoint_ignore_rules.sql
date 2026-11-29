CREATE TABLE `endpoint_ignore_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`agent_id` text NOT NULL,
	`fingerprint` text NOT NULL,
	`label_cipher` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL
);
CREATE UNIQUE INDEX `endpoint_ignore_rules_unique` ON `endpoint_ignore_rules` (`agent_id`,`fingerprint`);
