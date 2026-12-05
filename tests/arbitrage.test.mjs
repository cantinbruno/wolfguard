import assert from 'node:assert/strict';
import test from 'node:test';
import { handleArbitrageAPI } from '../server/lib/wolfguard/service.mjs';

const env = row => ({ DB: { prepare: () => ({ first: async () => row }) } });
const fail = status => { throw Object.assign(new Error('refused'), { status }); };
const call = (role, row, method = 'GET') =>
  handleArbitrageAPI({ method }, env(row), 0, { user: { role, permissions: { admin: true } } }, { fail, json: value => value });

test('arbitrage summary is read by the owner only', async () => {
  assert.deepEqual(await call('admin', { data: '{"days":1}' }), { summary: { days: 1 } });
  assert.deepEqual(await call('admin', null), { summary: null });
  await assert.rejects(call('user', null), { status: 403 });
  await assert.rejects(call('admin', null, 'POST'), { status: 404 });
});
