import {test} from 'node:test';
import assert from 'node:assert/strict';
import {request as httpRequest} from 'node:http';
import {create, workspaceMaterial} from '../browser/crypto.js';
import {createTestServer, testLogin, TARGET} from '../scripts/migration-test/server.mjs';

const ENTRY = 'a'.repeat(64), TOKEN = 'b'.repeat(64);
async function fixture({loginFailure = false, vaultFailure = false} = {}) {
  const encrypted = await create({items: [{id: 'synthetic'}], folders: [], settings: [], activity: []}, '12345678');
  const material = await workspaceMaterial('12345678', encrypted.salt);
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({url, options});
    assert.ok(url.startsWith(TARGET + '/api/'));
    assert.equal(options.redirect, 'error');
    if (url.endsWith('/login')) {
      const data = JSON.parse(options.body);
      assert.equal(data.entry, ENTRY); assert.equal(data.otp, '123456');
      return loginFailure ? Response.json({error: 'SYNTHETIC PRIVATE DETAIL'}, {status: 401}) :
        Response.json({token: TOKEN, version: 1024, exists: true, workspace: material, user: {mfa: {authenticator: true}}});
    }
    assert.equal(options.headers.Authorization, 'Bearer ' + TOKEN);
    if (url.endsWith('/vault')) return vaultFailure ? Response.json({}, {status: 503}) :
      Response.json(encrypted.envelope, {headers: {'X-WG-Version': '1024'}});
    if (url.endsWith('/logout')) return Response.json({ok: true});
    assert.fail('Unexpected API route');
  };
  return {calls, fetchImpl};
}
test('manual test authenticates, decrypts and logs out without returning credentials or records', async () => {
  const f = await fixture(), credentials = {code: '12345678', otp: '123456'};
  const result = await testLogin(credentials, {entryKey: ENTRY, fetchImpl: f.fetchImpl});
  assert.equal(result.passed, true); assert.equal(result.snapshotDecrypted, true);
  assert.equal(result.items, 1); assert.equal(result.folders, 0); assert.equal(result.vaultVersion, 1024);
  assert.equal(result.sessionClosed, true); assert.deepEqual(credentials, {code: '', otp: '', username: ''});
  for (const secret of [ENTRY, TOKEN, '12345678', '123456', 'synthetic']) assert.ok(!JSON.stringify(result).includes(secret));
  assert.deepEqual(f.calls.map(c => new URL(c.url).pathname), ['/api/login', '/api/vault', '/api/logout']);
  assert.ok(f.calls.every(c => c.options.method !== 'PUT'));
});
test('bad MFA does not read data; a failed data read still closes the authenticated session', async () => {
  for (const options of [{loginFailure: true}, {vaultFailure: true}]) {
    const f = await fixture(options);
    await assert.rejects(testLogin({code: '12345678', otp: '123456'}, {entryKey: ENTRY, fetchImpl: f.fetchImpl}),
      error => !error.message.includes('SYNTHETIC PRIVATE DETAIL'));
    assert.equal(f.calls.some(c => c.url.endsWith('/vault')), !options.loginFailure);
    assert.equal(f.calls.some(c => c.url.endsWith('/logout')), !options.loginFailure);
  }
});
test('loopback test blocks CSRF, forged hosts, general proxy routes and unauthenticated submissions', async () => {
  const f = await fixture(); let receipt;
  const {server, capability} = createTestServer({fetchImpl: f.fetchImpl, getEntry: () => ENTRY, onResult: r => {receipt = r;}});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const body = JSON.stringify({code: '12345678', otp: '123456'});
  const headers = {Origin: origin, 'X-Local-Test': capability, 'Content-Type': 'application/json'};
  try {
    const page = await fetch(origin);
    assert.equal(page.status, 200); assert.equal(page.headers.get('Cache-Control'), 'no-store');
    assert.ok(!page.headers.has('Access-Control-Allow-Origin'));
    assert.ok(!(await page.text()).includes(ENTRY));
    for (const forged of [{...headers, Origin: 'https://evil.invalid'}, {...headers, 'X-Local-Test': 'wrong'}]) {
      assert.equal((await fetch(origin + '/test', {method: 'POST', headers: forged, body})).status, 403);
    }
    const forgedHostStatus = await new Promise((resolve, reject) => {
      const request = httpRequest(origin + '/test', {method: 'POST', headers: {...headers, Host: 'evil.invalid'}}, response => {
        response.resume(); response.on('end', () => resolve(response.statusCode));
      });
      request.on('error', reject); request.end(body);
    });
    assert.equal(forgedHostStatus, 403);
    assert.equal((await fetch(origin + '/proxy', {method: 'POST', headers, body})).status, 404);
    assert.equal(f.calls.length, 0);
    assert.equal((await fetch(origin + '/test', {method: 'POST', headers, body: 'null'})).status, 400);
    const result = await fetch(origin + '/test', {method: 'POST', headers, body});
    assert.equal(result.status, 200); assert.equal((await result.json()).passed, true);
    assert.equal(receipt.snapshotDecrypted, true);
  } finally {await new Promise(resolve => server.close(resolve));}
});
