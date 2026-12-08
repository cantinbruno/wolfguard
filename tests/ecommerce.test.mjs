import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({window: {}, localStorage: {}, crypto});
vm.runInContext(readFileSync(new URL('../app/js/views/ecommerce.js', import.meta.url), 'utf8'), context);
const {compute, daily, toCsv, fromCsv, DEFAULTS} = context.window.ecommerceWorkspace;
const bare = {...DEFAULTS, cotis: 0};
const product = (extra = {}) => ({cost: 10, price: 30, orders: 0, refunds: 0, ads: 0, ...extra});

test('profit counts the payment fee, the ads, and the cost of refunded orders', () => {
  const result = compute(product({orders: 10, refunds: 1, ads: 20}), bare);
  const fee = 30 * 0.03 + 0.3;
  assert.ok(Math.abs(result.profit - (9 * (30 - 10 - fee) - 1 * (10 + fee) - 20)) < 1e-9);
  assert.equal(result.verdict[0], 'good');
});

test('contributions and VAT come out of each sale', () => {
  const unit = compute(product(), {...DEFAULTS, cotis: 12.3, vat: 20}).unit;
  assert.ok(Math.abs(unit - (25 - 10 - (0.9 + 0.3) - 25 * 0.123)) < 1e-9);
});

test('a product is stopped above 1 refund in 10, or when each sale loses money', () => {
  assert.equal(compute(product({orders: 10, refunds: 2})).verdict[1], 'Arrêter : plus de 1 vente sur 10 remboursée');
  assert.equal(compute(product({orders: 2, refunds: 2})).verdict[0] === 'bad', false, 'too few orders to judge the refund rate');
  assert.equal(compute(product({price: 10, orders: 3})).verdict[0], 'bad');
  assert.equal(compute(product()).verdict[1], 'À tester');
  assert.equal(compute(product({ads: 5})).verdict[1], 'Pas encore de vente');
});

test('the suggested price keeps the wanted margin and the break-even counts sales', () => {
  const c = compute(product({ads: 50}), bare);
  const atSuggested = compute({cost: 10, price: c.suggested, orders: 0, refunds: 0, ads: 0}, bare);
  assert.ok(Math.abs(atSuggested.unit - c.suggested * 0.25) < 1e-9);
  assert.equal(c.breakEven, Math.ceil(50 / c.unit));
});

test('days add up, the curve is cumulative, and the CSV round-trips', () => {
  const p = {id: 'a', name: 'Lampe; "LED"', cost: 10, price: 30, days: {'2026-12-01': [2, 0, 5], '2026-12-02': [1, 1, 0]}};
  const c = compute(p, bare);
  assert.equal(c.orders, 3); assert.equal(c.refunds, 1); assert.equal(c.ads, 5);
  const points = daily([p], bare);
  assert.equal(points.length, 2);
  assert.ok(Math.abs(points[1][1] - c.profit) < 1e-9);
  const [back] = fromCsv(toCsv([p]));
  assert.equal(back.name, p.name);
  assert.deepEqual(JSON.parse(JSON.stringify(back.days)), p.days);
  assert.throws(() => fromCsv('nom;prix\nx;1'), /export E-commerce/);
});
