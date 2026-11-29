CREATE TABLE `endpoint_vulnerabilities` (
	`agent_id` text PRIMARY KEY NOT NULL,
	`fingerprint` text NOT NULL,
	`checked_at` integer NOT NULL,
	`result_cipher` text NOT NULL,
	FOREIGN KEY (`agent_id`) REFERENCES `scan_agents`(`id`) ON UPDATE no action ON DELETE cascade
);
