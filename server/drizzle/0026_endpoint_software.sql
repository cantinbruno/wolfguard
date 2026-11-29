CREATE TABLE `endpoint_software` (
	`agent_id` text PRIMARY KEY NOT NULL,
	`generation` integer NOT NULL,
	`collected_at` integer NOT NULL,
	`received_at` integer NOT NULL,
	`fingerprint` text NOT NULL,
	`software_cipher` text NOT NULL,
	FOREIGN KEY (`agent_id`) REFERENCES `scan_agents`(`id`) ON UPDATE no action ON DELETE cascade
);
