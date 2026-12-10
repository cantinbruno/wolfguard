import assert from 'node:assert/strict';
import test from 'node:test';
import { handleMarcheAPI } from '../server/lib/wolfguard/service.mjs';
import { normalizePolicy, PERMISSION_SECTIONS } from '../server/lib/wolfguard/permissions.mjs';

const env = row => ({ DB: { prepare: () => ({ first: async () => row }) } });
const fail = status => { throw Object.assign(new Error('refused'), { status }); };
const call = (role, row, method = 'GET') =>
  handleMarcheAPI({ method }, env(row), 0, { user: { role, permissions: role === 'admin' ? { admin: true } : undefined } }, { fail, json: value => value });

test('marche summary is read by the owner, or by a group granted Marché', async () => {
  assert.deepEqual(await call('admin', { data: '{"days":1}' }), { summary: { days: 1 } });
  assert.deepEqual(await call('admin', null), { summary: null });
  await assert.rejects(call('user', null), { status: 403 });
  const granted = { user: { role: 'user', permissions: normalizePolicy({ version: 2, admin: false, sections: Object.fromEntries(PERMISSION_SECTIONS.map(([id]) => [id, id === 'marche' ? 'read' : 'deny'])), expiresAt: null }) } };
  assert.deepEqual(await handleMarcheAPI({ method: 'GET' }, env(null), 0, granted, { fail, json: value => value }), { summary: null });
  await assert.rejects(call('admin', null, 'POST'), { status: 404 });
});
