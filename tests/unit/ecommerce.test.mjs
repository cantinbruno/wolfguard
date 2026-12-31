import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({window: {}, localStorage: {}, crypto});
vm.runInContext(readFileSync(new URL('../../app/js/views/site/ecommerce.js', import.meta.url), 'utf8'), context);
const {within, compute, daily, toCsv, fromCsv, fromStripe, DEFAULTS} = context.window.ecommerceWorkspace;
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
  assert.throws(() => fromCsv('nom;prix\nx;1'), /export des ventes/);
});

const plain = value => JSON.parse(JSON.stringify(value));
test('a Stripe payments export adds orders and refunds to the product named in the description, once', () => {
  const csv = 'id,Description,Created (UTC),Amount,Amount Refunded,Status\n'
    + 'ch_1,Lampe Lune,2026-12-10 09:00:00,29.90,0.00,Paid\nch_2,Lampe Lune,2026-12-10 11:00:00,29.90,29.90,Paid\n'
    + 'ch_3,Lampe Lune,2026-12-11 08:00:00,29.90,0.00,Failed\nch_4,Autre chose,2026-12-11 08:00:00,10.00,0.00,Paid\n';
  const products = [{id: 'a', name: 'Lampe Lune', cost: 8, price: 29.9, days: {}}];
  const first = fromStripe(csv, products);
  assert.deepEqual(plain(first.products[0].days), {'2026-12-10': [2, 1, 0]});
  assert.deepEqual([first.orders, first.refunds, first.unmatched, first.skipped], [2, 1, 1, 1]);
  assert.deepEqual(plain(products[0].days), {}, 'the products given are not changed');
  const again = fromStripe(csv, first.products);
  assert.deepEqual(plain(again.products[0].days), {'2026-12-10': [2, 1, 0]}, 'reading the file twice counts nothing twice');
  assert.throws(() => fromStripe('a,b\n1,2', products), /Stripe/);
  const french = fromStripe('id;Description;Créé (UTC);Montant;Montant remboursé;Statut\nch_9;Lampe Lune;2026-12-12 10:00;29,90;0,00;Payé', products);
  assert.deepEqual(plain(french.products[0].days), {'2026-12-12': [1, 0, 0]});
});

test('a period keeps only its last days', () => {
  const p = {days: {'2026-12-17': [1, 0, 0], '2026-12-11': [2, 0, 0], '2026-12-10': [4, 0, 0]}};
  assert.deepEqual(Object.keys(within(p, 7, '2026-12-17').days), ['2026-12-17', '2026-12-11']);
  assert.equal(within(p, 0), p);
});

const {assess, figures, waiting} = context.window.ecommerceWorkspace;
test('a candidate is judged on the room left for ads and on its risks', () => {
  const good = assess({cost: 8, price: 40, delivery: 10}, bare);
  assert.equal(good.verdict[1], 'À tester');
  assert.ok(Math.abs(good.maxAd - (good.unit - 10)) < 1e-9);
  assert.equal(assess({cost: 8, price: 40, delivery: 20, norms: true}, bare).verdict[1], 'Risqué');
  assert.equal(assess({cost: 20, price: 30, delivery: 40}, bare).verdict[1], 'À éviter');
});

test('the month gives the turnover to declare and the contributions to set aside', () => {
  const p = {cost: 10, price: 30, days: {'2026-12-02': [3, 1, 0], '2026-11-02': [5, 0, 0]}};
  const month = figures([p], {...DEFAULTS, cotis: 10}, '2026-12');
  assert.deepEqual([month.turnover, month.year], [60, 210]);
  assert.ok(Math.abs(month.contributions - 6) < 1e-9);
});

test('an order turns late after 30 days, unless delivered', () => {
  assert.equal(waiting({date: '2026-11-01', status: 1}, '2026-12-02').tone, 'bad');
  assert.equal(waiting({date: '2026-12-01', status: 0}, '2026-12-22').tone, 'warn');
  assert.equal(waiting({date: '2026-11-01', status: 3}, '2026-12-22').tone, 'good');
});

test('a Stripe import lists the paid, not refunded, orders to handle', () => {
  const csv = 'id,Description,Created (UTC),Amount,Amount Refunded,Status\nch_1,Lampe,2026-12-10,29,0,Paid\nch_2,Lampe,2026-12-10,29,29,Paid\n';
  assert.deepEqual(plain(fromStripe(csv, [{id: 'a', name: 'Lampe', days: {}}]).todo), [{id: 'ch_1', name: 'Lampe', date: '2026-12-10', status: 0}]);
});

test('a supplier link is kept only when it is https', () => {
  context.URL = URL;
  const {supplierURL} = context.window.ecommerceWorkspace;
  assert.equal(supplierURL(' https://supplier.example/p/1 '), 'https://supplier.example/p/1');
  assert.equal(supplierURL('javascript:alert(1)'), '');
  assert.equal(supplierURL('http://supplier.example'), '');
});

const {tiktokStats, todo, handle} = context.window.ecommerceWorkspace;
test('TikTok figures count published videos only, and the week', () => {
  const videos = [{status: 2, date: '2026-12-25', views: 100}, {status: 2, date: '2026-12-10', views: 900, title: 'b'}, {status: 0, date: '2026-12-25', views: 0}];
  const stats = tiktokStats(videos, '2026-12-25');
  assert.deepEqual([stats.published, stats.week, stats.views, stats.average, stats.best.title], [2, 1, 1000, 500, 'b']);
});

test('the to-do list puts late orders first, then purchases and videos', () => {
  const lines = todo({orders: [{status: 0, date: '2026-11-01'}], videos: [{status: 1, date: '2026-12-25'}]}, '2026-12-25');
  assert.deepEqual(plain(lines.map(line => line[0])), ['bad', 'warn', 'warn']);
  assert.equal(todo({orders: [], videos: []}, '2026-12-25')[0][0], 'info');
});

test('a TikTok account name is taken from a name or an address, nothing else', () => {
  assert.equal(handle('@wave_tools'), 'wave_tools');
  assert.equal(handle('https://www.tiktok.com/@wave.tools?lang=fr'), 'wave.tools');
  assert.equal(handle('javascript:alert(1)'), '');
});
