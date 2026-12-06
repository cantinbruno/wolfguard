import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

// The Worker imports fees.json the way the bundler allows; Node needs the data inlined.
const source = readFileSync(new URL('../marche/cloud/worker.mjs', import.meta.url), 'utf8');
const fees = readFileSync(new URL('../marche/fees.json', import.meta.url), 'utf8');
const { cross, convert, record, gaps, keepBest } = await import('data:text/javascript,' + encodeURIComponent(source.replace("import fees from '../fees.json';", 'const fees = ' + fees + ';')));

test('same arithmetic as book.py', () => {
  assert.equal(cross([[100, 1]], [[110, 1]], 0, 0, 1000), 10);
  assert.equal(cross([[100, 1], [120, 1]], [[110, 5]], 0, 0, 1000), 10);
  assert.equal(cross([[100, 1]], [[101, 1]], 0.01, 0.01, 1000), 0);
  assert.equal(cross([[100, 50]], [[110, 50]], 0, 0, 1000), 100);
  assert.equal(convert(100, [[50, 10]], 0, true), 2);
  assert.equal(convert(1000, [[50, 1]], 0, true), null);
});

test('same verdict rule as report.py', () => {
  const run = (days, count, step) => {
    const state = {};
    let summary;
    for (let d = 1; d <= days; d++)
      for (let i = 0; i < count; i++) summary = record(state, ['cross USDC a>b'], Date.UTC(2026, 11, d) + i * step * 1000, 0, {});
    return summary;
  };
  assert.deepEqual(run(3, 50, 60).routes, []);
  assert.deepEqual(run(3, 25, 120).routes, ['cross USDC a>b']);
  assert.deepEqual(run(2, 25, 120).routes, []);
});

test('every route is shown with its gap before and after fees', () => {
  const book = (bid, ask) => ({ bids: [[bid, 1]], asks: [[ask, 1]], at: 0 });
  const rows = gaps({ 'kraken BTC EUR': book(99, 100), 'okx BTC EUR': book(100.5, 102) });
  const [, gross, net] = rows.find(row => row[0] === 'cross BTC kraken>okx');
  assert.ok(Math.abs(gross - 0.5) < 1e-9 && net < 0);
  const state = {};
  keepBest(state, rows, Date.UTC(2026, 11, 6));
  assert.equal(keepBest(state, [['cross BTC kraken>okx', 0, -50]], Date.UTC(2026, 11, 6))[0].routes[0].route, 'cross BTC kraken>okx');
});
