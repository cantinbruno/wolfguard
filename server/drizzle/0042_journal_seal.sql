ALTER TABLE `app_logs` ADD `seq` integer;--> statement-breakpoint
ALTER TABLE `app_logs` ADD `mac` text;--> statement-breakpoint
CREATE UNIQUE INDEX `app_logs_seq` ON `app_logs` (`seq`);
