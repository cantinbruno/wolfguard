// Local access to the memos for the assistant, through the owner's own session (never stored in the repository).
//   node scripts/memo.mjs login      the owner types the private-link key, code and MFA code; only the session token is kept
//   node scripts/memo.mjs logout     forgets the token and closes the session on the server
//   node scripts/memo.mjs list [text]            memos (id, folder, title), optionally filtered
//   node scripts/memo.mjs get <id>               one memo as JSON
//   node scripts/memo.mjs set <id> <file.json>   replace fields of a memo (title, content…) from a JSON file
//   node scripts/memo.mjs new <title> <file.json> create a memo in the root, with the fields of the file
// Only items of type "memo" are read or written: the Coffre-fort is never touched. The token is encrypted with Windows DPAPI.
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync} from 'node:fs';
import {createInterface} from 'node:readline/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {diffWorkspace} from '../browser/shared-workspace.js';
import * as crypt from '../browser/crypto.js';

const API = 'https://wolfguard-api.wgapi-k4x7q2.workers.dev/api/';
const directory = path.join(process.env.LOCALAPPDATA || '.', 'WolfGuardWeb', 'private');
const file = path.join(directory, 'assistant-session.dpapi');

function dpapi(mode, input) {
  const op = mode === 'protect' ? 'Protect' : 'Unprotect';
  const script = `$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$d=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${op}($d,$null,'CurrentUser'))`;
  return Buffer.from(execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {input: Buffer.from(input).toString('base64'), encoding: 'utf8', windowsHide: true}).trim(), 'base64');
}
async function call(token, route, {method = 'GET', body, headers = {}} = {}) {
  const response = await fetch(API + route, {method, headers: {...(token ? {Authorization: 'Bearer ' + token} : {}), ...(body === undefined ? {} : {'Content-Type': 'application/json'}), ...headers}, body, redirect: 'error'});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || 'Erreur ' + response.status), {status: response.status});
  return {data, headers: response.headers};
}
async function ask(question) {
  const rl = createInterface({input: process.stdin, output: process.stdout});
  try { return (await rl.question(question)).trim(); } finally { rl.close(); }
}
async function login() {
  const entry = await ask('Clé du lien privé (64 caractères après #access=) : '), code = await ask('Ton code : ');
  let data = (await call('', 'login', {method: 'POST', body: JSON.stringify({code, entry})})).data, username;
  if (data.accountSelection) { username = (await ask('Adresse e-mail du compte : ')).toLowerCase(); data = (await call('', 'login', {method: 'POST', body: JSON.stringify({code, entry, username})})).data; }
  if (data.otpRequired) data = (await call('', 'login', {method: 'POST', body: JSON.stringify({code, entry, ...(username ? {username} : {}), otp: await ask('Code MFA : ')})})).data;
  if (!data.token) throw new Error('Connexion incomplète : ouvre le site pour finir la configuration MFA.');
  mkdirSync(directory, {recursive: true});
  writeFileSync(file, dpapi('protect', data.token).toString('base64'), {mode: 0o600});
  console.log('Session enregistrée pour cet utilisateur Windows. `node scripts/memo.mjs logout` la ferme.');
}
async function logout() {
  if (!existsSync(file)) return console.log('Aucune session.');
  const token = dpapi('unprotect', Buffer.from(readFileSync(file, 'utf8'), 'base64')).toString();
  await call(token, 'logout', {method: 'POST'}).catch(() => {});
  unlinkSync(file); console.log('Session fermée.');
}
export async function workspace() {
  if (!existsSync(file)) throw new Error('Pas de session : lance `node scripts/memo.mjs login`.');
  const token = dpapi('unprotect', Buffer.from(readFileSync(file, 'utf8'), 'base64')).toString();
  const {data: me} = await call(token, 'me?workspace=1');
  if (!me.workspace) throw new Error('Cette session n’ouvre pas l’espace (compte sans droit sur les données).');
  const material = await crypt.importWorkspaceMaterial(me.workspace);
  const read = async () => {
    const {data, headers} = await call(token, 'vault');
    return {opened: await crypt.openWithKey(data, material.key, material.salt), version: Number(headers.get('X-WG-Version'))};
  };
  return {token, material, read};
}
const isMemo = item => item?.type === 'memo' && !item.deletedAt;
export async function save({token, material}, before, after, opened, version) {
  const patch = diffWorkspace(before, after);
  if (!patch) return console.log('Rien à changer.');
  const body = JSON.stringify(await crypt.seal(patch, material.key, material.salt, opened.envelope.revision + 1));
  await call(token, 'vault?patch=1', {method: 'PUT', body, headers: {'X-WG-Version': String(version), 'X-WG-Size': String(Buffer.byteLength(body))}});
  console.log('Enregistré.');
}
export async function main([command, ...args]) {
  if (command === 'login') return login();
  if (command === 'logout') return logout();
  const space = await workspace(), {opened, version} = await space.read(), payload = opened.payload, memos = payload.items.filter(isMemo);
  if (command === 'list') {
    const filter = (args[0] || '').toLowerCase(), folders = new Map(payload.folders.map(folder => [folder.id, folder.name]));
    for (const item of memos) if (!filter || JSON.stringify(item).toLowerCase().includes(filter)) console.log(item.id + '\t' + (folders.get(item.folderId) || '-') + '\t' + (item.title || ''));
  } else if (command === 'get') {
    const item = memos.find(row => row.id === args[0]); if (!item) throw new Error('Mémo introuvable.');
    console.log(JSON.stringify(item, null, 2));
  } else if (command === 'set' || command === 'new') {
    const fields = JSON.parse(readFileSync(args[1], 'utf8')), next = structuredClone(payload), now = new Date().toISOString();
    if (fields.type && fields.type !== 'memo') throw new Error('Seuls les mémos sont modifiables.');
    delete fields.id; delete fields.type;
    if (command === 'set') {
      const index = next.items.findIndex(row => row.id === args[0] && isMemo(row)); if (index < 0) throw new Error('Mémo introuvable.');
      next.items[index] = {...next.items[index], ...fields, updatedAt: now};
    } else next.items.push({id: 'memo-' + crypto.randomUUID(), type: 'memo', originalType: 'memo', documentType: 'memo', unifiedDocument: true, unifiedDocumentVersion: 2, title: args[0], createdAt: now, updatedAt: now, ...fields});
    await save(space, payload, next, opened, version);
  } else console.log('Commandes : login, logout, list [texte], get <id>, set <id> <fichier.json>, new <titre> <fichier.json>');
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).catch(error => { console.error('Erreur : ' + error.message); process.exitCode = 1; });
