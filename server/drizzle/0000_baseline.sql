-- Baseline: the whole schema as left by migrations 0000 to 0043, already applied to production.
-- Used to build a new or test database. Never run it on the production database; new changes go in 0044 and after.

CREATE TABLE `rotations` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`pin_salt` text NOT NULL,
	`pin_hash` text NOT NULL,
	`generation` integer NOT NULL,
	`version` integer NOT NULL,
	`expires_at` integer NOT NULL
);
CREATE TABLE `sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`generation` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`active_at` integer NOT NULL
, `user_id` text, `user_version` integer DEFAULT 0 NOT NULL, `token_cipher` text, `created_at` integer);
CREATE TABLE `vault` (
	`id` integer PRIMARY KEY NOT NULL,
	`pin_salt` text NOT NULL,
	`pin_hash` text NOT NULL,
	`generation` integer NOT NULL,
	`version` integer NOT NULL,
	`object_key` text,
	`failures` integer NOT NULL,
	`blocked_until` integer NOT NULL,
	`lease` text,
	`lease_until` integer NOT NULL
, `users_enabled` integer DEFAULT 0 NOT NULL, `workspace_key_cipher` text, `owner_user_id` text, `remote_paused_at` integer);
CREATE TABLE `scan_agents` (
	`id` text PRIMARY KEY NOT NULL,
	`name_cipher` text NOT NULL,
	`token_hash` text NOT NULL,
	`generation` integer NOT NULL,
	`created_at` integer NOT NULL,
	`last_seen` integer NOT NULL,
	`revoked_at` integer
, `restricted` integer DEFAULT 0 NOT NULL);
CREATE TABLE `scan_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`agent_id` text NOT NULL,
	`generation` integer NOT NULL,
	`strategy` text NOT NULL,
	`status` text NOT NULL,
	`spec_cipher` text NOT NULL,
	`result_cipher` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`revision` integer NOT NULL,
	`completed` integer NOT NULL,
	`total` integer NOT NULL,
	`lease_hash` text,
	`lease_until` integer NOT NULL
, `created_by` text);
CREATE TABLE `scan_pairings` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`generation` integer NOT NULL,
	`expires_at` integer NOT NULL
);
CREATE TABLE `remote_inputs` (
	`session_id` text NOT NULL,
	`seq` integer NOT NULL,
	`created_at` integer NOT NULL,
	`input_cipher` text NOT NULL,
	PRIMARY KEY(`session_id`, `seq`)
);
CREATE TABLE `remote_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`agent_id` text NOT NULL,
	`generation` integer NOT NULL,
	`owner_hash` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`viewer_until` integer NOT NULL,
	`agent_until` integer NOT NULL,
	`lease_hash` text,
	`frame_revision` integer DEFAULT 0 NOT NULL,
	`input_seq` integer DEFAULT 0 NOT NULL,
	`input_ack` integer DEFAULT 0 NOT NULL,
	`message_cipher` text
, `mode` text DEFAULT 'desktop' NOT NULL, `terminal_cipher` text, `transfer_seq` integer DEFAULT 0 NOT NULL, `who_cipher` text);
CREATE TABLE `access_blocks` (
	`id` text PRIMARY KEY NOT NULL,
	`ip_hash` text NOT NULL,
	`ip_cipher` text NOT NULL,
	`created_at` integer NOT NULL
);
CREATE TABLE `access_connections` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`id` text NOT NULL,
	`created_at` integer NOT NULL,
	`ip_hash` text,
	`ip_cipher` text,
	`device_cipher` text NOT NULL
);
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`name_hash` text NOT NULL,
	`name_cipher` text NOT NULL,
	`role` text NOT NULL,
	`pin_salt` text NOT NULL,
	`pin_hash` text NOT NULL,
	`code_version` integer DEFAULT 1 NOT NULL,
	`disabled_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`last_login` integer
, `credential_pending` integer DEFAULT 0 NOT NULL, `invite_hash` text, `invite_expires_at` integer, `pin_lookup` text, `otp_secret_cipher` text, `otp_pending_cipher` text, `otp_pending_until` integer, `otp_last_step` integer DEFAULT -1 NOT NULL, `otp_recovery_cipher` text, `permissions_cipher` text, `permission_revision` integer DEFAULT 1 NOT NULL);
CREATE TABLE `user_invitations` (
	`id` text PRIMARY KEY NOT NULL,
	`ticket_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL
, `permissions_cipher` text);
CREATE TABLE `scan_intelligence` (
	`job_id` text PRIMARY KEY NOT NULL,
	`report_revision` integer NOT NULL,
	`result_cipher` text NOT NULL,
	`checked_at` integer NOT NULL
);
CREATE TABLE `terminal_commands` (
	`session_id` text NOT NULL,
	`seq` integer NOT NULL,
	`created_at` integer NOT NULL,
	`status` text NOT NULL,
	`spec_cipher` text NOT NULL,
	`result_cipher` text,
	`revision` integer DEFAULT 0 NOT NULL,
	`cancel_requested` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`session_id`, `seq`)
);
CREATE TABLE `permission_audit` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`details_cipher` text NOT NULL
);
CREATE TABLE `endpoint_commands` (
	`id` text PRIMARY KEY NOT NULL,
	`agent_id` text NOT NULL,
	`generation` integer NOT NULL,
	`requested_by` text NOT NULL,
	`user_version` integer NOT NULL,
	`action` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`lease_hash` text,
	`result_cipher` text,
	FOREIGN KEY (`agent_id`) REFERENCES `scan_agents`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE TABLE `endpoint_events` (
	`agent_id` text NOT NULL,
	`event_key` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`received_at` integer NOT NULL,
	`status` text NOT NULL,
	`severity` text NOT NULL,
	`event_cipher` text NOT NULL,
	`acknowledged_at` integer,
	`acknowledged_by` text,
	PRIMARY KEY(`agent_id`, `event_key`),
	FOREIGN KEY (`agent_id`) REFERENCES `scan_agents`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE TABLE `endpoint_states` (
	`agent_id` text PRIMARY KEY NOT NULL,
	`generation` integer NOT NULL,
	`collected_at` integer NOT NULL,
	`received_at` integer NOT NULL,
	`snapshot_cipher` text NOT NULL,
	FOREIGN KEY (`agent_id`) REFERENCES `scan_agents`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE TABLE `remote_file_commands` (
	`session_id` text NOT NULL,
	`seq` integer NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`spec_cipher` text NOT NULL,
	`result_cipher` text,
	PRIMARY KEY(`session_id`, `seq`)
);
CREATE TABLE `fleet_groups` (
	`id` integer PRIMARY KEY NOT NULL,
	`generation` integer NOT NULL,
	`revision` integer NOT NULL,
	`config_cipher` text NOT NULL,
	`updated_at` integer NOT NULL
);
CREATE TABLE `access_groups` (
	`id` integer PRIMARY KEY NOT NULL,
	`generation` integer NOT NULL,
	`revision` integer NOT NULL,
	`config_cipher` text NOT NULL,
	`updated_at` integer NOT NULL
);
CREATE TABLE `app_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`level` text NOT NULL,
	`kind` text NOT NULL,
	`details_cipher` text NOT NULL
, `seq` integer, `mac` text);
CREATE TABLE `login_throttle` (
	`key` text PRIMARY KEY NOT NULL,
	`failures` integer DEFAULT 0 NOT NULL,
	`blocked_until` integer DEFAULT 0 NOT NULL,
	`lease` text,
	`lease_until` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL
);
CREATE TABLE `shared_secrets` (
	`id_hash` text PRIMARY KEY NOT NULL,
	`cipher` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL
);
CREATE TABLE `object_chunks` (
	`key` text NOT NULL,
	`rev` text NOT NULL,
	`idx` integer NOT NULL,
	`data` text NOT NULL,
	PRIMARY KEY(`key`, `rev`, `idx`)
);
CREATE TABLE `objects` (
	`key` text PRIMARY KEY NOT NULL,
	`rev` text NOT NULL,
	`size` integer NOT NULL,
	`meta_json` text NOT NULL,
	`created_at` integer NOT NULL
);
CREATE TABLE `vault_journal` (
	`version` integer PRIMARY KEY NOT NULL,
	`base_key` text NOT NULL,
	`data` text NOT NULL,
	`bytes` integer NOT NULL,
	`created_at` integer NOT NULL
);
CREATE TABLE `endpoint_software` (
	`agent_id` text PRIMARY KEY NOT NULL,
	`generation` integer NOT NULL,
	`collected_at` integer NOT NULL,
	`received_at` integer NOT NULL,
	`fingerprint` text NOT NULL,
	`software_cipher` text NOT NULL,
	FOREIGN KEY (`agent_id`) REFERENCES `scan_agents`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE TABLE `endpoint_vulnerabilities` (
	`agent_id` text PRIMARY KEY NOT NULL,
	`fingerprint` text NOT NULL,
	`checked_at` integer NOT NULL,
	`result_cipher` text NOT NULL,
	FOREIGN KEY (`agent_id`) REFERENCES `scan_agents`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE TABLE `endpoint_ignore_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`agent_id` text NOT NULL,
	`fingerprint` text NOT NULL,
	`label_cipher` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL
);
CREATE TABLE `endpoint_global_policy` (
	`id` integer PRIMARY KEY NOT NULL,
	`revision` integer NOT NULL,
	`policy_cipher` text NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL
);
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
CREATE TABLE `site_hits` (
	`day` text NOT NULL,
	`path` text NOT NULL,
	`ref` text NOT NULL,
	`country` text NOT NULL,
	`hits` integer NOT NULL,
	PRIMARY KEY(`day`, `path`, `ref`, `country`)
);
CREATE TABLE `site_origins` (
	`origin` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL
);
CREATE TABLE `backup_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`at` integer NOT NULL,
	`ok` integer NOT NULL,
	`bytes` integer NOT NULL,
	`verified` integer NOT NULL,
	`message` text NOT NULL
);
CREATE TABLE `endpoint_filter_off` (
	`agent_id` text PRIMARY KEY NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL
);
CREATE TABLE `endpoint_protection_off` (
	`agent_id` text PRIMARY KEY NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL
);
CREATE TABLE `endpoint_asr_off` (
	`agent_id` text PRIMARY KEY NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL
);
CREATE TABLE `marche_summary` (
	`id` integer PRIMARY KEY NOT NULL,
	`data` text NOT NULL
);
CREATE TABLE `endpoint_function_off` (
	`agent_id` text NOT NULL,
	`name` text NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY (`agent_id`, `name`)
);
CREATE TABLE `endpoint_recovery_keys` (
	`agent_id` text PRIMARY KEY NOT NULL,
	`received_at` integer NOT NULL,
	`keys_cipher` text NOT NULL,
	FOREIGN KEY (`agent_id`) REFERENCES `scan_agents`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `scan_agents_token_hash_unique` ON `scan_agents` (`token_hash`);
CREATE UNIQUE INDEX `scan_jobs_one_active_agent` ON `scan_jobs` (`agent_id`) WHERE "scan_jobs"."status" IN ('queued','running');
CREATE UNIQUE INDEX `remote_one_active_agent` ON `remote_sessions` (`agent_id`) WHERE "remote_sessions"."status" IN ('requested','preparing','active');
CREATE UNIQUE INDEX `access_blocks_ip_hash_unique` ON `access_blocks` (`ip_hash`);
CREATE UNIQUE INDEX `access_connections_id_unique` ON `access_connections` (`id`);
CREATE UNIQUE INDEX `users_name_hash_unique` ON `users` (`name_hash`);
CREATE UNIQUE INDEX `user_invitations_ticket_hash_unique` ON `user_invitations` (`ticket_hash`);
CREATE UNIQUE INDEX `terminal_one_pending_command` ON `terminal_commands` (`session_id`) WHERE "terminal_commands"."status" IN ('queued','running');
CREATE INDEX `endpoint_commands_agent_status` ON `endpoint_commands` (`agent_id`,`status`);
CREATE INDEX `endpoint_events_agent_time` ON `endpoint_events` (`agent_id`,`occurred_at`);
CREATE INDEX `endpoint_events_open` ON `endpoint_events` (`agent_id`,`status`,`acknowledged_at`);
CREATE UNIQUE INDEX `remote_files_one_pending` ON `remote_file_commands` (`session_id`) WHERE "remote_file_commands"."status" IN ('queued','running');
CREATE INDEX `users_pin_lookup_index` ON `users` (`pin_lookup`);
CREATE UNIQUE INDEX `sessions_one_account` ON `sessions` (`user_id`) WHERE "sessions"."user_id" IS NOT NULL;
CREATE INDEX `app_logs_time` ON `app_logs` (`created_at`);
CREATE INDEX `shared_secrets_owner` ON `shared_secrets` (`created_by`,`expires_at`);
CREATE INDEX `shared_secrets_expiry` ON `shared_secrets` (`expires_at`);
CREATE INDEX `objects_created` ON `objects` (`created_at`);
CREATE INDEX `vault_journal_base` ON `vault_journal` (`base_key`,`version`);
CREATE UNIQUE INDEX `endpoint_ignore_rules_unique` ON `endpoint_ignore_rules` (`agent_id`,`fingerprint`);
CREATE INDEX `scan_enroll_requests_expires` ON `scan_enroll_requests` (`expires_at`);
CREATE UNIQUE INDEX `app_logs_seq` ON `app_logs` (`seq`);
