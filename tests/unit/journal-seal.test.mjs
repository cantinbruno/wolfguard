import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync, readdirSync} from 'node:fs';
import {logEvent, verifyJournal} from '../../server/lib/wolfguard/journal.mjs';

class D1 {
  constructor() { this.db = new DatabaseSync(':memory:'); for (const name of readdirSync(new URL('../../server/drizzle/', import.meta.url)).filter(name => name.endsWith('.sql')).sort()) this.db.exec(readFileSync(new URL('../../server/drizzle/' + name, import.meta.url), 'utf8')); }
  prepare(sql) { const statement = this.db.prepare(sql); let args = []; return {bind(...values) { args = values; return this; }, async first() { return statement.get(...args) || null; }, async all() { return {results: statement.all(...args)}; }, async run() { return {meta: {changes: Number(statement.run(...args).changes)}}; }}; }
}

test('the journal shows an edited entry and an entry deleted in the middle, not the retention purge', async () => {
  const env = {DB: new D1(), STORAGE_KEY: '2'.repeat(64)};
  for (let i = 0; i < 5; i++) assert.ok(await logEvent(env, 1000 + i, {kind: 'login', details: {n: i}}));
  assert.deepEqual(await verifyJournal(env), {checked: 5, altered: 0, missing: 0, ok: true});
  env.DB.db.exec('DELETE FROM app_logs WHERE seq=1');
  assert.equal((await verifyJournal(env)).ok, true, 'the oldest entries may leave');
  env.DB.db.exec('DELETE FROM app_logs WHERE seq=3');
  env.DB.db.exec("UPDATE app_logs SET kind='logout' WHERE seq=4");
  assert.deepEqual(await verifyJournal(env), {checked: 3, altered: 1, missing: 1, ok: false});
});
