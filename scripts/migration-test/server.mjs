// Loopback-only manual login test for the restored Cloudflare API.
// Credentials, tokens, workspace keys and decrypted records stay in memory.
import {createServer} from 'node:http';
import {randomBytes, timingSafeEqual} from 'node:crypto';
import {readFileSync, mkdirSync, writeFileSync} from 'node:fs';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';
import {siteAccessFile} from '../private-paths.mjs';
import {importWorkspaceMaterial, openWithKey, open} from '../../browser/crypto.js';

export const TARGET = 'https://wolfguard-api.wgapi-k4x7q2.workers.dev';
const ASSETS = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/client.js', ['client.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']]
]);
const HEADERS = {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"};
class TestFailure extends Error {
  constructor(message, status = 400) {super(message); this.status = status;}
}
async function boundedJSON(stream, limit) {
  const parts = []; let length = 0;
  for await (const part of stream) {
    length += part.length;
    if (length > limit) throw new TestFailure('Réponse ou formulaire trop volumineux.');
    parts.push(Buffer.from(part));
  }
  const bytes = Buffer.concat(parts);
  try {return JSON.parse(bytes.toString('utf8'));}
  catch {throw new TestFailure('Réponse ou formulaire invalide.');}
  finally {bytes.fill(0);}
}
export async function testLogin(credentials, {fetchImpl = fetch, entryKey}) {
  if (typeof credentials?.code !== 'string' || typeof credentials?.otp !== 'string' || !/^[0-9]{8}$/.test(credentials.code) || !/^[0-9]{6}$/.test(credentials.otp))
    throw new TestFailure('Saisissez le code personnel de 8 chiffres et le code Authenticator de 6 chiffres.');
  if (credentials.username !== undefined && (typeof credentials.username !== 'string' || credentials.username.length > 254))
    throw new TestFailure('Adresse e-mail invalide.');
  if (!/^[a-f0-9]{64}$/.test(entryKey || '')) throw new TestFailure('Le lien privé local est absent ou invalide.', 503);
  let token = '', login;
  const remote = async (route, method = 'GET', data) => {
    const response = await fetchImpl(TARGET + '/api/' + route, {method, redirect: 'error',
      signal: AbortSignal.timeout(60000), headers: {Origin: TARGET,
        ...(data ? {'Content-Type': 'application/json'} : {}), ...(token ? {Authorization: 'Bearer ' + token} : {})},
      ...(data ? {body: JSON.stringify(data)} : {})});
    if (!response.ok) {
      await response.body?.cancel();
      const message = response.status === 429 ? 'Trop de tentatives. Patientez avant de réessayer.' :
        route === 'login' ? 'Connexion refusée. Vérifiez votre code personnel et un nouveau code Authenticator.' :
          'La connexion a réussi, mais la lecture des données a échoué.';
      throw new TestFailure(message, response.status === 429 ? 429 : 400);
    }
    return {data: await boundedJSON(response.body, 70 * 1024 * 1024), headers: response.headers};
  };
  let result;
  try {
    login = (await remote('login', 'POST', {code: credentials.code, otp: credentials.otp, entry: entryKey,
      ...(credentials.username?.trim() ? {username: credentials.username.trim().toLowerCase()} : {})})).data;
    if (login.accountSelection) throw new TestFailure('Renseignez aussi votre adresse e-mail pour identifier le compte.');
    if (login.otpRequired || login.otpSetupRequired) throw new TestFailure('La copie ne valide pas la MFA actuelle. Aucune réinitialisation n’a été effectuée.');
    if (!/^[a-f0-9]{64}$/.test(login.token || '')) throw new TestFailure('La nouvelle API n’a pas fourni de session valide.');
    token = login.token;
    if (!login.user?.mfa?.authenticator) throw new TestFailure('Ce compte ne confirme pas une MFA Authenticator active sur la copie.');
    if (!login.exists) throw new TestFailure('Le compte est reconnu, mais son espace de données est absent.');
    const snapshot = await remote('vault');
    let opened;
    if (login.workspace) {
      const material = await importWorkspaceMaterial(login.workspace);
      login.workspace.key = '';
      opened = await openWithKey(snapshot.data, material.key, material.salt);
    } else opened = await open(snapshot.data, credentials.code);
    const payload = opened.payload;
    if (!Array.isArray(payload?.items) || !Array.isArray(payload?.folders)) throw new TestFailure('Les données déchiffrées ont un format inattendu.');
    result = {passed: true, testedAt: new Date().toISOString(), apiOrigin: TARGET,
      authenticated: true, snapshotDecrypted: true, items: payload.items.length, folders: payload.folders.length,
      vaultVersion: Number(snapshot.headers.get('X-WG-Version')) || login.version};
  } catch (error) {
    if (error instanceof TestFailure) throw error;
    throw new TestFailure('Le test a échoué pendant la connexion ou le déchiffrement. Les données existantes sont conservées.', 502);
  } finally {
    if (token) {
      try {await remote('logout', 'POST', {}); if (result) result.sessionClosed = true;}
      catch {if (result) result.sessionClosed = false;}
    }
    if (login) {login.token = ''; if (login.workspace) login.workspace.key = '';}
    credentials.code = ''; credentials.otp = ''; credentials.username = '';
    entryKey = ''; token = '';
  }
  return result;
}
export function createTestServer({fetchImpl = fetch, getEntry = () => JSON.parse(readFileSync(siteAccessFile, 'utf8')).key,
  onResult = () => {}} = {}) {
  const capability = randomBytes(32).toString('hex');
  let busy = false;
  const server = createServer(async (request, response) => {
    const reply = (status, data, type = 'application/json; charset=utf-8') => {
      response.writeHead(status, {...HEADERS, 'Content-Type': type});
      response.end(type.startsWith('application/json') ? JSON.stringify(data) : data);
    };
    const origin = 'http://127.0.0.1:' + server.address().port;
    if (request.headers.host !== new URL(origin).host) return reply(403, {error: 'Adresse locale refusée.'});
    if (request.method === 'GET' && ASSETS.has(request.url)) {
      const [file, type] = ASSETS.get(request.url);
      return reply(200, readFileSync(new URL(file, import.meta.url)), type);
    }
    const supplied = Buffer.from(request.headers['x-local-test'] || '');
    const allowed = request.headers.origin === origin && supplied.length === capability.length &&
      timingSafeEqual(supplied, Buffer.from(capability)) &&
      (!request.headers['sec-fetch-site'] || request.headers['sec-fetch-site'] === 'same-origin');
    if (request.method !== 'POST' || !allowed) return reply(403, {error: 'Ouvrez le lien local fourni pour ce test.'});
    if (request.url === '/close') {reply(200, {closed: true}); server.close(); return;}
    if (request.url !== '/test') return reply(404, {error: 'Adresse inconnue.'});
    if (busy) return reply(409, {error: 'Un test est déjà en cours.'});
    if (!request.headers['content-type']?.startsWith('application/json')) return reply(415, {error: 'Formulaire invalide.'});
    busy = true;
    let credentials;
    try {
      credentials = await boundedJSON(request, 2048);
      if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)) throw new TestFailure('Formulaire invalide.');
      const result = await testLogin(credentials, {fetchImpl, entryKey: getEntry()});
      await onResult(result);
      reply(200, result);
    } catch (error) {
      reply(error instanceof TestFailure ? error.status : 503, {error: error instanceof TestFailure ? error.message : 'Test indisponible. Vérifiez la configuration locale.'});
    } finally {
      if (credentials && typeof credentials === 'object') {credentials.code = ''; credentials.otp = '';}
      busy = false;
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  return {server, capability};
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  // Validate privately before presenting the form; never print this file's content.
  let entry;
  try {entry = JSON.parse(readFileSync(siteAccessFile, 'utf8')).key;} catch {}
  if (!/^[a-f0-9]{64}$/.test(entry || '')) throw new Error('Configuration privée locale absente ou invalide (contenu masqué).');
  entry = '';
  const {server, capability} = createTestServer({onResult(result) {
    const output = fileURLToPath(new URL('../../.cache/migration-handoff/new-api-login-test.json', import.meta.url));
    mkdirSync(path.dirname(output), {recursive: true});
    writeFileSync(output, JSON.stringify(result, null, 2) + '\n', {mode: 0o600});
    console.log('Connexion et déchiffrement validés sur la nouvelle API ; reçu sans identifiants enregistré.');
  }});
  server.listen(0, '127.0.0.1', () => console.log('Test local : http://127.0.0.1:' + server.address().port + '/#' + capability));
  const expiry = setTimeout(() => server.close(), 60 * 60 * 1000);
  expiry.unref();
  server.on('close', () => clearTimeout(expiry));
}
