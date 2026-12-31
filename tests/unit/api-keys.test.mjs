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
