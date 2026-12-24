import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {checkCatalogue} from '../boutique/build.mjs';

const context = vm.createContext({window: {addEventListener() {}}});
vm.runInContext(readFileSync(new URL('../app/js/views/website.js', import.meta.url), 'utf8'), context);
const {shopProblems} = context.window.websiteWorkspace;

test('the editor refuses what the shop build would refuse, and accepts the current catalogue', () => {
  const current = JSON.parse(readFileSync(new URL('../boutique/products.json', import.meta.url), 'utf8'));
  assert.equal(shopProblems(current).length, 0);
  const bad = {name: 'B', products: [{id: 'a', name: 'A', price: 10, link: 'https://evil.example', image: 'http://x'}]};
  assert.equal(shopProblems(bad).length, 2);
  assert.throws(() => checkCatalogue(bad));
  assert.equal(shopProblems({name: 'B', products: [{id: 'a', name: 'A', price: 10, draft: true}]}).length, 0);
});
