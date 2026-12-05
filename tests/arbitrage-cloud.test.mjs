import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

// The Worker imports fees.json the way the bundler allows; Node needs the data inlined.
const source = readFileSync(new URL('../arbitrage/cloud/worker.mjs', import.meta.url), 'utf8');
const fees = readFileSync(new URL('../arbitrage/fees.json', import.meta.url), 'utf8');
const { cross, convert, record } = await import('data:text/javascript,' + encodeURIComponent(source.replace("import fees from '../fees.json';", 'const fees = ' + fees + ';')));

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
