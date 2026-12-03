// Signing key of the agent releases (Ed25519). The private key never leaves this PC: it is stored encrypted with
// Windows DPAPI (current user) in the private folder, outside the repository. The public key is written to
// agent/release-key.mjs, which every agent embeds and uses to verify a release before installing it.
//
//   node scripts/agent-release-key.mjs init           create the key pair once (refuses to replace an existing key)
//   node scripts/agent-release-key.mjs sign <file>     print the signature of the release JSON in <file>
//   node scripts/agent-release-key.mjs verify <file>   exit 0 when the release in <file> carries a valid signature
import {createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {privateDirectory} from './private-paths.mjs';
import {releaseMessage} from '../agent/release-key.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const keyFile = path.join(privateDirectory, 'agent-release-key.dpapi');
const publicFile = path.join(root, 'agent', 'release-key.mjs');

function dpapi(mode, input) {
  const script = `$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$data=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());` +
    (mode === 'protect'
      ? `[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($data,$null,'CurrentUser'))`
      : `[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect($data,$null,'CurrentUser'))`);
  return execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {input: input.toString('base64'), encoding: 'utf8', windowsHide: true}).trim();
}

function publicSource(spki) {
  const current = readFileSync(publicFile, 'utf8');
  return current.replace(/export const RELEASE_PUBLIC_KEY = '[^']*';/, `export const RELEASE_PUBLIC_KEY = '${spki}';`);
}

const [command, file] = process.argv.slice(2);
if (command === 'init') {
  if (existsSync(keyFile)) throw new Error('Une clé de signature existe déjà : ' + keyFile);
  const {publicKey, privateKey} = generateKeyPairSync('ed25519');
  mkdirSync(privateDirectory, {recursive: true});
  writeFileSync(keyFile, dpapi('protect', privateKey.export({type: 'pkcs8', format: 'der'})), {mode: 0o600});
  writeFileSync(publicFile, publicSource(publicKey.export({type: 'spki', format: 'der'}).toString('base64')));
  console.log('Clé de signature des agents créée. Clé privée chiffrée : ' + keyFile);
} else if (command === 'sign') {
  if (!existsSync(keyFile)) throw new Error('Clé de signature absente : ' + keyFile + ' (node scripts/agent-release-key.mjs init).');
  const key = createPrivateKey({key: Buffer.from(dpapi('unprotect', Buffer.from(readFileSync(keyFile, 'utf8'), 'base64')), 'base64'), format: 'der', type: 'pkcs8'});
  process.stdout.write(sign(null, Buffer.from(releaseMessage(JSON.parse(readFileSync(file, 'utf8')))), key).toString('base64'));
} else if (command === 'verify') {
  const {RELEASE_PUBLIC_KEY} = await import('../agent/release-key.mjs?' + Date.now());
  const release = JSON.parse(readFileSync(file, 'utf8'));
  const key = createPublicKey({key: Buffer.from(RELEASE_PUBLIC_KEY, 'base64'), format: 'der', type: 'spki'});
  process.exitCode = typeof release.signature === 'string' && verify(null, Buffer.from(releaseMessage(release)), key, Buffer.from(release.signature, 'base64')) ? 0 : 1;
} else {
  console.error('Usage : node scripts/agent-release-key.mjs init | sign <fichier> | verify <fichier>');
  process.exitCode = 2;
}
