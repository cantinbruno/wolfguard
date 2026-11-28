import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({String, Array, Number, Math, Set, Map, Object});
vm.runInContext(readFileSync(new URL('../app/js/data/memo-tags.js', import.meta.url), 'utf8') + '\nthis.normalize=normalizeMemoTags;this.color=memoTagColor;this.collect=collectMemoTags;this.retag=retagMemos;this.COLORS=MEMO_TAG_COLORS;', context);
const plain = value => JSON.parse(JSON.stringify(value));

test('typed tags are trimmed, unique ignoring case, bounded in number and length', () => {
  assert.deepEqual(plain(context.normalize('réseau, Urgent ,RÉSEAU; client\n  ')), ['réseau', 'Urgent', 'client']);
  assert.equal(context.normalize(Array.from({length: 30}, (_, i) => 'tag' + i)).length, 12);
  assert.equal(context.normalize('x'.repeat(80))[0].length, 32);
  assert.deepEqual(plain(context.normalize('')), []);
});

test('a tag colour is stable, chosen by the user when set, and always one of the palette', () => {
  assert.equal(context.color('réseau'), context.color('RÉSEAU'));
  assert.ok(context.COLORS.includes(context.color('n’importe quoi')));
  assert.equal(context.color('réseau', {réseau: 'red'}), 'red');
  assert.ok(context.COLORS.includes(context.color('réseau', {réseau: 'inconnue'})), 'an unknown colour falls back to the stable one');
});

test('tags in use are counted, most used first, ignoring deleted memos and vault items', () => {
  const items = [{tags: ['a', 'b']}, {tags: ['b']}, {tags: ['b', 'c'], deletedAt: 'x'}, {type: 'vault', tags: ['a']}, {}];
  assert.deepEqual(plain(context.collect(items)), [{tag: 'b', count: 2}, {tag: 'a', count: 1}]);
});

test('renaming merges into an existing tag and removing leaves the memos in place', () => {
  const items = [{id: '1', tags: ['a', 'b']}, {id: '2', tags: ['a']}, {id: '3', tags: ['b']}];
  assert.deepEqual(plain(context.retag(items, 'a', 'b')).map(item => [item.id, item.tags]), [['1', ['b']], ['2', ['b']]]);
  assert.deepEqual(plain(context.retag(items, 'a', 'z')).map(item => [item.id, item.tags]), [['1', ['z', 'b']], ['2', ['z']]]);
  assert.deepEqual(plain(context.retag(items, 'b', '')).map(item => [item.id, item.tags]), [['1', ['a']], ['3', []]]);
  assert.deepEqual(plain(context.retag(items, 'inconnue', 'x')), []);
});
