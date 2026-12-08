// Rescue copy for when this PC dies. The backup key and the agent signing key are protected by Windows DPAPI, which
// only this Windows account can open: copied as they are, they are useless on another PC. This script puts them,
// the private link key and the latest encrypted backups in one file protected by a password, to keep on a USB key.
//
//   node scripts/secours.mjs export <dossier>     write wolfguard-secours-<date>.wgs into <dossier> (a USB key)
//   node scripts/secours.mjs restore <fichier>    on a new PC: put the keys and backups back in place
import {createCipheriv, createDecipheriv, randomBytes, scryptSync} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {privateDirectory, siteAccessFile} from './private-paths.mjs';

const backups = path.join(path.dirname(privateDirectory), 'backups');
const MAGIC = 'WGS1', SCRYPT = {N: 1 << 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024};

export function seal(payload, password) {
  const salt = randomBytes(16), iv = randomBytes(12), key = scryptSync(password, salt, 32, SCRYPT);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final()]);
  return Buffer.concat([Buffer.from(MAGIC), salt, iv, cipher.getAuthTag(), body]);
}
export function unseal(data, password) {
  if (data.subarray(0, 4).toString() !== MAGIC) throw new Error('Ce fichier n’est pas une copie de secours WolfGuard.');
  const key = scryptSync(password, data.subarray(4, 20), 32, SCRYPT);
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(20, 32));
  decipher.setAuthTag(data.subarray(32, 48));
  try {
    return JSON.parse(Buffer.concat([decipher.update(data.subarray(48)), decipher.final()]).toString('utf8'));
  } catch {
    throw new Error('Mot de passe incorrect ou fichier abîmé.');
  }
}

// DPAPI files hold base64 text; their content is base64 too.
function dpapi(mode, base64) {
  const script = `$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$d=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${mode === 'protect' ? 'Protect' : 'Unprotect'}($d,$null,'CurrentUser'))`;
  return execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {input: base64, encoding: 'utf8', windowsHide: true}).trim();
}
const readKey = name => (existsSync(path.join(privateDirectory, name)) ? dpapi('unprotect', readFileSync(path.join(privateDirectory, name), 'utf8').trim()) : null);

function ask(question) {
  const rl = createInterface({input: process.stdin, output: process.stdout, terminal: true});
  rl._writeToOutput = text => rl.output.write(text.startsWith(question) ? text : '*'.repeat(text.length ? 1 : 0));
  return new Promise(resolve => rl.question(question, answer => (rl.close(), process.stdout.write('\n'), resolve(answer))));
}

async function main([command, target]) {
  if (command === 'export' && target) {
    const password = await ask('Mot de passe de la copie (12 caractères ou plus) : ');
    if (password.length < 12) throw new Error('Mot de passe trop court.');
    if ((await ask('Retape-le : ')) !== password) throw new Error('Les deux mots de passe diffèrent.');
    const names = existsSync(backups) ? readdirSync(backups).filter(name => /^wolfguard-db-\d{8}-\d{6}\.sql\.enc$/.test(name)).sort().slice(-2) : [];
    const payload = {
      createdAt: new Date().toISOString(),
      backupKey: readKey('backup-key.dpapi'),
      signingKey: readKey('agent-release-key.dpapi'),
      siteAccess: existsSync(siteAccessFile) ? readFileSync(siteAccessFile, 'utf8') : null,
      backups: Object.fromEntries(names.map(name => [name, readFileSync(path.join(backups, name)).toString('base64')]))
    };
    if (!payload.signingKey) throw new Error('Clé de signature des agents introuvable dans ' + privateDirectory);
    mkdirSync(target, {recursive: true});
    const file = path.join(target, 'wolfguard-secours-' + payload.createdAt.slice(0, 10) + '.wgs');
    const sealed = seal(payload, password);
    unseal(sealed, password); // the copy opens before it is trusted
    writeFileSync(file, sealed);
    console.log('Copie de secours écrite : ' + file + ' (' + names.length + ' sauvegardes, clé de signature' + (payload.backupKey ? ', clé des sauvegardes' : '') + (payload.siteAccess ? ', lien privé' : '') + ').');
    console.log('Range la clé USB hors de chez toi si possible, et note le mot de passe ailleurs que sur ce PC.');
  } else if (command === 'restore' && target) {
    const payload = unseal(readFileSync(target), await ask('Mot de passe de la copie : '));
    mkdirSync(privateDirectory, {recursive: true});
    mkdirSync(backups, {recursive: true});
    const put = (name, value) => {
      const file = path.join(privateDirectory, name);
      if (existsSync(file)) return console.log('Déjà présent, gardé tel quel : ' + file);
      writeFileSync(file, value, {mode: 0o600});
    };
    put('agent-release-key.dpapi', dpapi('protect', payload.signingKey));
    if (payload.backupKey) put('backup-key.dpapi', dpapi('protect', payload.backupKey));
    if (payload.siteAccess) put(path.basename(siteAccessFile), payload.siteAccess);
    for (const [name, base64] of Object.entries(payload.backups || {})) if (/^wolfguard-db-\d{8}-\d{6}\.sql\.enc$/.test(name)) writeFileSync(path.join(backups, name), Buffer.from(base64, 'base64'));
    console.log('Clés et sauvegardes remises en place (copie du ' + payload.createdAt.slice(0, 10) + '). Vérifie avec : node scripts/backup-d1.mjs verify');
  } else {
    console.error('Usage : node scripts/secours.mjs export <dossier> | restore <fichier.wgs>');
    process.exitCode = 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
