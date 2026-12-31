import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({JSON, Array, String, Object, Math, Number, Intl, RegExp});
vm.runInContext(readFileSync(new URL('../../app/js/data/workspace-weight.js', import.meta.url), 'utf8') + '\nthis.weight=workspaceWeight;this.format=formatWeight;', context);
const plain = value => JSON.parse(JSON.stringify(value));
const image = 'data:image/png;base64,' + 'A'.repeat(3000);

test('the weight is split between text, images, history, vault, activity and folders', () => {
  const items = [
    {id: 'a', type: 'memo', title: 'Fiche légère', content: '<p>court</p>', history: []},
    {id: 'b', type: 'memo', title: 'Fiche avec image', content: '<p>x</p><img src="' + image + '">', history: []},
    {id: 'c', type: 'memo', title: 'Fiche à l’historique lourd', content: '<p>actuel</p>', history: Array.from({length: 5}, (_, i) => ({at: 'x', title: 't', content: 'v' + i + 'z'.repeat(2000)}))},
    {id: 'd', type: 'vault', title: 'Secret', vaultBlobEnc: 'q'.repeat(500)}
  ];
  const result = plain(context.weight({items, folders: [{id: 'f', name: 'Dossier'}], activity: [{id: 'l', itemId: 'a'}], settings: [{key: 'k', value: 1}]}));
  const by = Object.fromEntries(result.categories.map(row => [row.id, row.bytes]));
  assert.ok(by.images >= 3000 && by.images < 3100, 'embedded image counted on its own: ' + by.images);
  assert.ok(by.history > 10000, 'history counted on its own: ' + by.history);
  assert.ok(by.vault >= 500, 'vault items counted on their own');
  assert.ok(by.text > 0 && by.text < 1000, 'text excludes image and history');
  assert.equal(result.categories.reduce((sum, row) => sum + row.bytes, 0), result.total, 'the parts add up to the total');
  assert.equal(result.items, 4);
});

test('the heaviest fiches come first with their share of history and images', () => {
  const items = Array.from({length: 15}, (_, i) => ({id: 'i' + i, type: 'memo', title: 'Fiche ' + i, content: 'x'.repeat(100 * (i + 1)), history: []}));
  items[3].history = [{at: 'x', title: 't', content: 'y'.repeat(9000)}];
  const result = plain(context.weight({items}));
  assert.equal(result.top.length, 10);
  assert.equal(result.top[0].id, 'i3');
  assert.ok(result.top[0].history > 9000);
  assert.equal(result.top[0].versions, 1);
  assert.ok(result.top[1].bytes >= result.top[2].bytes);
});

test('sizes are written in Ko or Mo', () => {
  assert.equal(context.format(500), '1 Ko');
  assert.equal(context.format(2048), '2 Ko');
  assert.match(context.format(3.5 * 1048576), /^3,5 Mo$/);
});

test('an empty workspace weighs almost nothing and does not fail', () => {
  const result = plain(context.weight({}));
  assert.equal(result.items, 0);
  assert.deepEqual(result.top, []);
});
