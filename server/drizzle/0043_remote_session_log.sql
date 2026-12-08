-- Who opened a remote session and on which poste (encrypted), written to the journal with its length when it ends.
ALTER TABLE `remote_sessions` ADD `who_cipher` text;
