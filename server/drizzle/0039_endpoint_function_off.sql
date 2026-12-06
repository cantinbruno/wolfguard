CREATE TABLE IF NOT EXISTS `endpoint_function_off` (
	`agent_id` text NOT NULL,
	`name` text NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY (`agent_id`, `name`)
);
