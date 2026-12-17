import test from 'node:test';
import assert from 'node:assert/strict';
import { paper, FEE, START, DAYS } from '../marche/cloud/worker.mjs';
import { handleMarcheAPI } from '../server/lib/wolfguard/service.mjs';

const day = i => new Date(Date.parse(START) + i * 86400000).toISOString().slice(0, 10);
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

test('paper trading follows yesterday’s signal and counts fees', () => {
  const past = Array.from({ length: DAYS }, (_, i) => [day(i - DAYS), 100]);
  // Jump on the first day: not seen before the close, so only the holder gets it. Then the fall hits the rule.
  const result = paper([...past, [day(0), 200], [day(1), 100]]);
  assert.equal(result.hold, Math.round(1000 * (1 - FEE)));
  assert.equal(result.value, Math.round(1000 * (1 - FEE) * 0.5));
  assert.deepEqual([result.orders, result.days, result.invested], [1, 2, false]);
  assert.deepEqual(result.history.at(-1), [day(1), result.value, result.hold]);
  assert.deepEqual(result.trades, [{ day: day(0), buy: true, price: 200, amount: 1000, fee: 8 }]);
  assert.deepEqual([result.fees, result.coins], [8, 4.96]);
  const { curve, ...flat } = paper(past);
  assert.deepEqual(curve, [[day(-1), 100, 100]]);
  assert.deepEqual(flat, { fees: 0, coins: 0, value: 1000, hold: 1000, orders: 0, days: 0, invested: false, price: 100, average: 100, trades: [], history: [] });
});

test('the paper account is read with the Marché right only', async () => {
  const env = { DB: { prepare: () => ({ first: async () => ({ data: '{"start":"x"}' }) }) } };
  const ask = user => handleMarcheAPI({ method: 'GET' }, env, 0, { user }, { fail, json: value => value });
  await assert.rejects(ask({ role: 'user' }), { status: 403 });
  assert.deepEqual(await ask({ role: 'admin', permissions: { admin: true } }), { summary: { start: 'x' } });
});
