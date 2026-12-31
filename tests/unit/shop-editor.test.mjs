import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({window: {addEventListener() {}}});
vm.runInContext(readFileSync(new URL('../../app/js/views/site/website.js', import.meta.url), 'utf8'), context);
const {shopProblems} = context.window.websiteWorkspace;

test('the editor refuses a bad payment link or photo, and lets a draft stay incomplete', () => {
  const current = {name: 'B', products: [{id: 'a', name: 'A', price: 10, link: 'https://buy.stripe.com/test_abc123'}]};
  assert.equal(shopProblems(current).length, 0);
  assert.equal(shopProblems({name: 'B', products: [{...current.products[0], link: 'price_123'}]}).length, 0);
  const bad = {name: 'B', products: [{id: 'a', name: 'A', price: 10, link: 'https://evil.example', image: 'http://x'}]};
  assert.equal(shopProblems(bad).length, 2);
  for (const [image, count] of [['photos/a-1.webp', 0], ['photos/../a.webp', 1], ['http://x.example/a.png', 1]]) assert.equal(shopProblems({name: 'B', products: [{...current.products[0], image}]}).length, count, image);

  assert.equal(shopProblems({name: 'B', products: [{id: 'a', name: 'A', price: 10, draft: true}]}).length, 0);
});
