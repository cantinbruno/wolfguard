import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({window: {}});
for (const file of ['api-keys', 'schema']) vm.runInContext(readFileSync(new URL('../../app/js/views/settings/' + file + '.js', import.meta.url), 'utf8'), context);

test('a key says when it ends', () => {
  const {expiry} = context.window.workspaceApiKeys, now = Date.parse('2026-12-31T12:00:00');
  assert.equal(expiry('', now)[0], '');
  assert.equal(expiry('2026-12-30', now)[0], 'bad');
  assert.equal(expiry('2026-12-31', now)[0], 'warn');
  assert.equal(expiry('2027-06-01', now)[0], 'good');
});

test('every arrow of the schema has its marker', () => {
  const svg = context.window.workspaceSchema.svg();
  for (const [, id] of svg.matchAll(/url\(#([\w-]+)\)/g)) assert.ok(svg.includes('id="' + id + '"'), id);
  assert.ok(!svg.includes('undefined') && !svg.includes('NaN'));
});

test('the list tells a missing key from one that could not be checked', () => {
  const {inventory} = context.window.workspaceApiKeys, shop = 'cantinbruno/boutique', app = 'cantinbruno/wolfguard';
  const state = (rows, name, where) => rows.find(row => row.name === name && row.where === where)?.state;
  const rows = inventory({token: 'ok', repos: {[shop]: [{name: 'STRIPE_SECRET_KEY', updated_at: '2026-12-31T00:00:00Z'}, {name: 'BOUTIQUE_IDENTITE'}, {name: 'NOUVELLE'}], [app]: null}}, {analytics: true, ovh: false}, [{id: 'a', service: 'cj', name: 'CJ', until: '2020-01-01', at: 1}]);
  assert.equal(state(rows, 'STRIPE_SECRET_KEY', 'Dépôt boutique'), 'ok');
  assert.equal(state(rows, 'CLOUDFLARE_API_TOKEN', 'Dépôt boutique'), 'missing');
  assert.equal(state(rows, 'CLOUDFLARE_API_TOKEN', 'Dépôt wolfguard'), 'unknown');
  assert.equal(state(rows, 'CF_ANALYTICS_TOKEN', 'API WolfGuard'), 'ok');
  assert.equal(state(rows, 'OVH (3 clés)', 'API WolfGuard'), 'missing');
  assert.equal(state(rows, 'CJ', 'WolfGuard'), 'expired');
  assert.ok(rows.some(row => row.name === 'NOUVELLE') && !rows.some(row => row.name === 'BOUTIQUE_IDENTITE' || row.state === 'outside'));
  assert.ok(inventory(null, null, []).filter(row => !['cj'].includes(row.service)).every(row => row.state === 'unknown'));
});
