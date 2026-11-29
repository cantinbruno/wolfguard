CREATE TABLE `scan_enroll_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`poll_hash` text NOT NULL,
	`user_code` text NOT NULL,
	`name` text NOT NULL,
	`platform` text NOT NULL,
	`ip` text,
	`generation` integer NOT NULL,
	`status` text NOT NULL,
	`agent_id` text,
	`token_cipher` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `scan_enroll_requests_expires` ON `scan_enroll_requests` (`expires_at`);
