import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const data = readFileSync(new URL('../../app/data/mac-vendors.json', import.meta.url), 'utf8');
const context = vm.createContext({fetch: async () => ({ok: true, json: async () => JSON.parse(data)})});
vm.runInContext(readFileSync(new URL('../../app/js/network/mac-vendor.js', import.meta.url), 'utf8') + ';globalThis.macVendor=macVendor', context);

test('the maker comes from the first three bytes, random addresses are named as such', async () => {
  const {macVendor} = context;
  assert.equal(macVendor.label('00:00:02:aa:bb:cc'), '');
  await macVendor.load();
  assert.equal(macVendor.label('00-00-02-AA-BB-CC'), 'Xerox');
  assert.match(macVendor.label('da:a1:19:00:00:01'), /aléatoire/);
  assert.equal(macVendor.label('zz'), '');
});
