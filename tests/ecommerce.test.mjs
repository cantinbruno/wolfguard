import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({window: {}, localStorage: {}});
vm.runInContext(readFileSync(new URL('../app/js/views/ecommerce.js', import.meta.url), 'utf8'), context);
const compute = context.window.ecommerceWorkspace.compute;
const product = (extra = {}) => ({cost: 10, price: 30, orders: 0, refunds: 0, ads: 0, ...extra});

test('profit counts the payment fee, the ads, and the cost of refunded orders', () => {
  const result = compute(product({orders: 10, refunds: 1, ads: 20}));
  const fee = 30 * 0.03 + 0.3;
  assert.ok(Math.abs(result.profit - (9 * (30 - 10 - fee) - 1 * (10 + fee) - 20)) < 1e-9);
  assert.equal(result.verdict[0], 'good');
});

test('a product is stopped above 1 refund in 10, or when each sale loses money', () => {
  assert.equal(compute(product({orders: 10, refunds: 2})).verdict[1], 'Arrêter : plus de 1 vente sur 10 remboursée');
  assert.equal(compute(product({orders: 2, refunds: 2})).verdict[0] === 'bad', false, 'too few orders to judge the refund rate');
  assert.equal(compute(product({price: 10, orders: 3})).verdict[0], 'bad');
  assert.equal(compute(product()).verdict[1], 'À tester');
  assert.equal(compute(product({ads: 5})).verdict[1], 'Pas encore de vente');
});
