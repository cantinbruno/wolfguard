CREATE TABLE `endpoint_recovery_keys` (
	`agent_id` text PRIMARY KEY NOT NULL,
	`received_at` integer NOT NULL,
	`keys_cipher` text NOT NULL,
	FOREIGN KEY (`agent_id`) REFERENCES `scan_agents`(`id`) ON UPDATE no action ON DELETE cascade
);
