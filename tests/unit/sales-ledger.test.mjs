import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {cjQuote, phoneAlert, phoneSettings, promoCodes, promoInput, servicesStatus} from '../../server/lib/wolfguard/outside.mjs';

const context = vm.createContext({window: {}, localStorage: {}, crypto});
for (const file of ['sales-ledger', 'ecommerce']) vm.runInContext(readFileSync(new URL('../../app/js/views/site/' + file + '.js', import.meta.url), 'utf8'), context);
const ledger = context.window.salesLedger, {fromStripe, todo} = context.window.ecommerceWorkspace, plain = value => JSON.parse(JSON.stringify(value));

test('invoice numbers follow each other, and a wrong SIRET is refused', () => {
  assert.equal(ledger.nextNumber([], '2027-01-05'), '2027-0001');
  assert.equal(ledger.nextNumber([{number: '2026-0009'}, {number: '2027-0001'}, {number: '2027-0002'}], '2027-02-01'), '2027-0003');
  assert.ok(ledger.siretOK('732 829 320 00074'));
  for (const wrong of ['732 829 320 00075', '00000000000000', '123', '']) assert.ok(!ledger.siretOK(wrong), wrong);
});

test('the Urssaf amount counts what was cashed in the period, refunds taken off', () => {
  assert.deepEqual(plain(ledger.period('2027-02-10')), {from: '2027-02-01', to: '2027-02-28', due: '2027-03-31'});
  assert.deepEqual(plain(ledger.period('2026-12-31', 'quarter')), {from: '2026-10-01', to: '2026-12-31', due: '2027-01-31'});
  const receipts = [{id: 'a', date: '2027-02-01', amount: 29.9}, {id: 'b', date: '2027-02-28', amount: 44.9}, {id: 'c', of: 'a', date: '2027-02-28', amount: -10}, {id: 'd', date: '2027-03-01', amount: 99}];
  assert.equal(ledger.turnover(receipts, ledger.period('2027-02-10')), 64.8);
  assert.equal(ledger.remaining(receipts, receipts[0]), 19.9);
});

test('the Stripe file fills the book once, and a later refund adds one negative line', () => {
  const head = 'id,Description,Created date (UTC),Amount,Amount Refunded,Refunded date (UTC),Currency,Status\n', products = [{id: '1', name: 'Lampe', cost: 5, price: 20, days: {}}];
  const first = fromStripe(head + 'py_1,Lampe,2027-01-02 10:00,"1,020.00",0.00,,eur,Paid\npy_2,Autre chose,2027-01-02 10:00,10.00,0.00,,eur,Paid\npy_3,Lampe,2027-01-02 10:00,10.00,0.00,,usd,Paid', products);
  assert.deepEqual(plain(first.receipts.map(r => [r.ref, r.amount])), [['py_1', 1020], ['py_2', 10]]);
  assert.equal(first.foreign, 1);
  const file = head + 'py_1,Lampe,2027-01-02 10:00,"1,020.00",20.00,2027-01-09 08:00,eur,Partially refunded', second = fromStripe(file, first.products, first.receipts);
  assert.deepEqual(plain(second.receipts.at(-1)), {...plain(first.receipts[0]), id: 'py_1:2', of: 'py_1', date: '2027-01-09', amount: -20});
  assert.deepEqual(plain(second.products[0].days['2027-01-09']), [0, 1, 0]);
  assert.equal(fromStripe(file, second.products, second.receipts).receipts.length, 3, 'reading the file again adds nothing');
});

test('the CSV book neutralises formulas, and CJ alerts reach the list of things to do', () => {
  const csv = ledger.registerCsv({receipts: [{id: 'a', date: '2027-01-02', ref: 'r', client: '=HYPERLINK("x")', nature: 'Lampe', amount: -5, means: 'carte'}], invoices: []});
  assert.match(csv, /"'=HYPERLINK\(""x""\)"/); assert.match(csv, /"-5,00"/);
  const p = {name: 'Lampe', sku: 'CJAB123456', cost: 10, cj: {found: true, cost: 10.4, stock: 5}};
  assert.equal(ledger.cjAlert(p), null);
  assert.equal(ledger.cjAlert({...p, cj: {...p.cj, cost: 11}})[0], 'warn');
  assert.equal(ledger.cjAlert({...p, cj: {...p.cj, stock: 0}})[0], 'bad');
  assert.ok(todo({products: [{...p, cj: {found: false}}], videos: [{status: 1, date: '2999-01-01'}]}).some(([, text]) => text.includes('introuvable')));
});

const environment = () => { const kept = new Map(); return {STORAGE_KEY: 'ab'.repeat(32), BUCKET: {get: async key => kept.has(key) ? {body: kept.get(key)} : null, put: async (key, value) => { kept.set(key, value); }}, kept}; };

test('a CJ quote keeps a carrier under 15 days, counts euros, and seals its token', async () => {
  const env = environment(), calls = [];
  const fetcher = async (url, options = {}) => {
    calls.push(url); let data;
    if (url.includes('getAccessToken')) data = {accessToken: 'jeton-secret'};
    else if (url.includes('product/query')) data = {variants: [{vid: '1', variantSku: 'A', variantKey: 'Black', variantSellPrice: 10}, {vid: '2', variantSku: 'B', variantKey: 'Red', variantSellPrice: 8}]};
    else if (url.includes('freight')) data = [{logisticPrice: 2, logisticAging: '12-50'}, {logisticPrice: 6, logisticAging: '7-12'}];
    else if (url.includes('stock')) data = [{countryCode: 'CN', totalInventoryNum: 4}, {countryCode: 'US', totalInventoryNum: 9}];
    else return Response.json({rates: {EUR: 0.5}});
    return Response.json({code: 200, data});
  };
  const quote = await cjQuote('CJAB123456 black', 'cle-de-test-1234', env, 1, fetcher, 0);
  assert.deepEqual(quote, {found: true, cost: 8, days: '7-12', stock: 4, at: 1});
  assert.ok(![...env.kept.values()].join().includes('jeton-secret'));
  await cjQuote('CJAB123456', 'cle-de-test-1234', env, 2, fetcher, 0);
  assert.equal(calls.filter(url => url.includes('getAccessToken')).length, 1);
  assert.ok(!calls.some(url => /order/i.test(url)));
  await assert.rejects(cjQuote('../x', 'cle-de-test-1234', env, 1, fetcher, 0), /invalide/);
});

test('a promotion code is checked, and a refused one leaves no coupon', async () => {
  for (const wrong of [{code: 'a', percent: 10}, {code: 'BON10', percent: 100}, {code: 'BON10', percent: 10, until: '2020-01-01'}]) assert.throws(() => promoInput(wrong));
  const calls = [], key = 'rk_test_' + 'a'.repeat(20);
  await assert.rejects(promoCodes('create', {code: 'bon10', percent: 10}, key, async (url, {method}) => { calls.push(method + ' ' + url.split('/v1/')[1]); return url.endsWith('/promotion_codes') ? Response.json({error: {message: 'exists ' + key}}, {status: 400}) : Response.json({id: 'co1'}); }), error => /exists/.test(error.message) && !error.message.includes(key));
  assert.deepEqual(calls, ['POST coupons', 'POST promotion_codes', 'DELETE coupons/co1']);
});

test('the phone alert is off by default, says nothing about the poste, and does not repeat', async () => {
  const env = environment(), sent = [], now = 1e12, fetcher = async (url, {body}) => { sent.push(body); return new Response('ok'); };
  const grave = {id: 'poste-1:e1', severity: 'critical', status: 'alert', occurredAt: now - 1000, title: 'Cheval de Troie', resource: 'C:\\secret.exe'};
  assert.equal(await phoneAlert(env, [grave], now, fetcher), false);
  const {topic} = await phoneSettings('enable', env, fetcher);
  assert.match(topic, /^wolfguard-[0-9a-f]{32}$/);
  assert.equal(await phoneAlert(env, [{...grave, severity: 'low'}], now, fetcher), false);
  assert.equal(await phoneAlert(env, [grave], now, fetcher), true);
  assert.equal(await phoneAlert(env, [grave], now + 1000000, fetcher), false);
  assert.equal(sent.length, 1); assert.ok(!/poste-1|Troie|secret/.test(sent[0]));
  await phoneSettings('disable', env, fetcher);
  assert.equal(await phoneAlert(env, [{...grave, id: 'e2'}], now + 2000, fetcher), false);
});

test('a status page that fails is unknown, not a breakdown', async () => {
  const states = await servicesStatus(async url => { if (url.includes('github')) throw new Error('x'); return Response.json({components: [{name: 'Workers', status: url.includes('cloudflare') ? 'major_outage' : 'operational'}]}); });
  assert.deepEqual(states.map(row => row.state), ['problem', 'unknown', 'ok', 'ok']);
});
