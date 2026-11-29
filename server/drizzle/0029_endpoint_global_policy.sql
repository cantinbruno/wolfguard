CREATE TABLE `endpoint_global_policy` (
	`id` integer PRIMARY KEY NOT NULL,
	`revision` integer NOT NULL,
	`policy_cipher` text NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL
);
