// Encrypted weekly backup of the D1 database, run on the owner's PC by a Windows scheduled task.
//
//   node scripts/backup-d1.mjs            export, encrypt, keep the 4 latest copies, test a restore once a month
//   node scripts/backup-d1.mjs verify     decrypt the latest copy and restore it in memory
//   node scripts/backup-d1.mjs migrate server/drizzle/00NN_x.sql   back up first, then apply that migration to production
//   node scripts/backup-d1.mjs install    create the weekly task "WolfGuard - Sauvegarde" (Sunday 03:00, run late if missed)
//
// The export uses the Cloudflare login of this Windows account (wrangler). Each copy is encrypted with AES-256-GCM;
// its key is protected by Windows DPAPI (this account only). The copies and the key never go to Git. The agent
// release signing key is copied next to the backups, still DPAPI-protected. The result of each run is written to
// the database (table backup_runs) so that Settings > À propos shows the last backup.
import {createCipheriv, createDecipheriv, randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {privateDirectory} from './private-paths.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const standalone = path.join(root, 'server', 'standalone');
const backups = path.join(path.dirname(privateDirectory), 'backups');
const keyFile = path.join(privateDirectory, 'backup-key.dpapi');
const statusFile = path.join(backups, 'status.json');
const KEEP = 4;

function dpapi(mode, data) {
  const script = `$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$d=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${mode === 'protect' ? 'Protect' : 'Unprotect'}($d,$null,'CurrentUser'))`;
  return Buffer.from(execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {input: data.toString('base64'), encoding: 'utf8', windowsHide: true}).trim(), 'base64');
}
function backupKey() {
  if (!existsSync(keyFile)) {
    mkdirSync(privateDirectory, {recursive: true});
    writeFileSync(keyFile, dpapi('protect', randomBytes(32)).toString('base64'), {mode: 0o600});
  }
  return dpapi('unprotect', Buffer.from(readFileSync(keyFile, 'utf8'), 'base64'));
}
function wrangler(args, options = {}) {
  const command = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  return execFileSync(command, ['wrangler@latest', ...args], {cwd: standalone, encoding: 'utf8', windowsHide: true, shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024, ...options});
}
const copies = () => (existsSync(backups) ? readdirSync(backups).filter(name => /^wolfguard-db-\d{8}-\d{6}\.sql\.enc$/.test(name)).sort() : []);

function encrypt(plain, key) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('WolfGuard D1 backup v1'));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([Buffer.from('WGB1'), iv, cipher.getAuthTag(), body]);
}
function decrypt(data, key) {
  if (data.subarray(0, 4).toString() !== 'WGB1') throw new Error('Fichier de sauvegarde inconnu.');
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(4, 16));
  decipher.setAAD(Buffer.from('WolfGuard D1 backup v1'));
  decipher.setAuthTag(data.subarray(16, 32));
  return Buffer.concat([decipher.update(data.subarray(32)), decipher.final()]);
}
// Restores a copy in memory and counts its tables and rows: proof that the copy can really be restored.
function verify(file) {
  const sql = decrypt(readFileSync(file), backupKey()).toString('utf8');
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(sql);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all();
    let rows = 0;
    for (const {name} of tables) rows += db.prepare('SELECT COUNT(*) AS n FROM "' + name.replaceAll('"', '""') + '"').get().n;
    if (!tables.some(table => table.name === 'vault') || !tables.some(table => table.name === 'users')) throw new Error('Tables essentielles absentes.');
    return {tables: tables.length, rows};
  } finally {
    db.close();
  }
}
function record(ok, bytes, verified, message) {
  const sql = "INSERT INTO backup_runs(id,at,ok,bytes,verified,message) VALUES('" + randomBytes(16).toString('hex') + "'," + Date.now() + ',' + (ok ? 1 : 0) + ',' + Math.max(0, Math.round(bytes)) + ',' + (verified ? 1 : 0) + ",'" + String(message).replace(/[^\w\s.,:;()éèêàçôûîÉ'’-]/g, '').replaceAll("'", "''").slice(0, 200) + "')";
  try {
    wrangler(['d1', 'execute', 'wolfguard-db', '--remote', '--command', JSON.stringify(sql)]);
  } catch {
    /* The local status file still records the run. */
  }
}

function installTask() {
  const node = process.execPath, script = fileURLToPath(import.meta.url);
  const ps = `$ErrorActionPreference='Stop';$a=New-ScheduledTaskAction -Execute '${node.replaceAll("'", "''")}' -Argument '"${script.replaceAll("'", "''")}"' -WorkingDirectory '${root.replaceAll("'", "''")}';$t=New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At 3am;$s=New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 1) -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries;Register-ScheduledTask -TaskName 'WolfGuard - Sauvegarde' -Description 'Sauvegarde chiffrée hebdomadaire de la base WolfGuard (D1).' -Action $a -Trigger $t -Settings $s -Force | Out-Null;'ok'`;
  execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', ps], {stdio: 'inherit', windowsHide: true});
  console.log('Tâche « WolfGuard - Sauvegarde » enregistrée : chaque dimanche à 3 h, ou au prochain démarrage si le PC était éteint.');
}
function runBackup() {
  mkdirSync(backups, {recursive: true});
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15),
    temporary = path.join(backups, 'export-' + stamp + '.sql'),
    target = path.join(backups, 'wolfguard-db-' + stamp + '.sql.enc');
  let bytes = 0;
  try {
    wrangler(['d1', 'export', 'wolfguard-db', '--remote', '--output', temporary]);
    const plain = readFileSync(temporary);
    bytes = plain.length;
    if (bytes < 1000) throw new Error('Export vide.');
    writeFileSync(target, encrypt(plain, backupKey()), {mode: 0o600});
  } catch (error) {
    rmSync(temporary, {force: true});
    rmSync(target, {force: true});
    record(false, bytes, false, 'Échec : ' + error.message);
    writeFileSync(statusFile, JSON.stringify({at: Date.now(), ok: false, message: String(error.message).slice(0, 300)}));
    throw error;
  }
  rmSync(temporary, {force: true});
  const signingKey = path.join(privateDirectory, 'agent-release-key.dpapi');
  if (existsSync(signingKey)) copyFileSync(signingKey, path.join(backups, 'agent-release-key.dpapi'));
  for (const old of copies().slice(0, -KEEP)) rmSync(path.join(backups, old), {force: true});
  const previous = existsSync(statusFile) ? JSON.parse(readFileSync(statusFile, 'utf8')) : {};
  let verified = false,
    message = 'Sauvegarde chiffrée de ' + Math.round(bytes / 1024) + ' Ko, ' + copies().length + ' copies gardées.';
  // Once a month (or after a failed check) the new copy is restored in memory.
  if (!previous.verifiedAt || Date.now() - previous.verifiedAt > 28 * 86400000 || previous.verifyFailed) {
    try {
      const result = verify(target);
      verified = true;
      message += ' Restauration testée : ' + result.tables + ' tables, ' + result.rows + ' lignes.';
    } catch (error) {
      message += ' Restauration en échec : ' + error.message;
    }
  }
  writeFileSync(statusFile, JSON.stringify({at: Date.now(), ok: true, bytes, size: statSync(target).size, verifiedAt: verified ? Date.now() : previous.verifiedAt || 0, verifyFailed: !verified && message.includes('échec'), message}));
  record(true, bytes, verified, message);
  console.log(message);
}

const command = process.argv[2] || 'backup';
if (command === 'install') installTask();
else if (command === 'verify') {
  const latest = copies().at(-1);
  if (!latest) throw new Error('Aucune sauvegarde trouvée dans ' + backups);
  console.log(JSON.stringify({file: latest, ...verify(path.join(backups, latest))}));
} else if (command === 'migrate') {
  // A production migration never runs without a fresh encrypted copy taken just before it.
  const file = path.resolve(process.argv[3] || '');
  if (!/^\d{4}_[\w-]+\.sql$/.test(path.basename(file)) || path.basename(file).startsWith('0000_') || !existsSync(file)) throw new Error('Donne une migration server/drizzle/00NN_*.sql (jamais la 0000).');
  runBackup();
  wrangler(['d1', 'execute', 'wolfguard-db', '--remote', '--file', file], {stdio: 'inherit'});
  console.log('Migration appliquée après sauvegarde : ' + path.basename(file));
} else runBackup();
