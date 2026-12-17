// Paper trading: no order, no key, no money. The rule and the start date are fixed: never tune them on these results.
export const START = '2026-12-16', DAYS = 50, FEE = 0.008, CAPITAL = 1000;
const ASSETS = [['Bitcoin', 'btceur'], ['Ether', 'etheur']];

const average = closes => closes.slice(-DAYS).reduce((sum, c) => sum + c, 0) / DAYS;
const above = closes => closes.length >= DAYS && closes.at(-1) > average(closes);

// prices: [[day, close]] of finished days. The signal of one close applies to the following day, as in backtest.py.
// Recomputed from the start date each time: a missed run changes nothing.
export function paper(prices, start = START) {
  const closes = prices.map(p => p[1]);
  let money = CAPITAL, hold = CAPITAL, held = false, days = 0, fees = 0, coins = 0;
  const trades = [], history = [];
  for (let i = 1; i < prices.length; i++) {
    if (prices[i][0] < start) continue;
    const want = above(closes.slice(0, i));
    // An order is made at the close that gave the signal.
    if (want !== held) {
      const amount = money, fee = amount * FEE;
      money -= fee; fees += fee; held = want;
      coins = want ? money / closes[i - 1] : 0;
      trades.push({ day: prices[i - 1][0], buy: want, price: closes[i - 1], amount: Math.round(amount * 100) / 100, fee: Math.round(fee * 100) / 100 });
    }
    if (held) money *= closes[i] / closes[i - 1];
    if (!days++) hold *= 1 - FEE;
    hold *= closes[i] / closes[i - 1];
    history.push([prices[i][0], Math.round(money), Math.round(hold)]);
  }
  return { fees: Math.round(fees * 100) / 100, coins, value: Math.round(money), hold: Math.round(hold), orders: trades.length, days, invested: above(closes),
    price: closes.at(-1), average: closes.length >= DAYS ? average(closes) : null, trades: trades.slice(-20), history,
    // Last 90 days of price against its average: why the rule is in or out.
    curve: prices.map(([day, close], i) => i < DAYS - 1 ? null : [day, close, Math.round(average(closes.slice(0, i + 1)) * 100) / 100]).filter(Boolean).slice(-90) };
}

async function history(pair) {
  // shortcut: one page of 1000 days from 80 days before the start, enough until mid-2029; paginate then.
  // 80 days before the start: enough for the 50-day average, also for the replayed month.
  const start = Date.parse(START) / 1000 - 80 * 86400;
  const response = await fetch(`https://www.bitstamp.net/api/v2/ohlc/${pair}/?step=86400&limit=1000&start=${start}`,
    { headers: { 'User-Agent': 'price-history' }, signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(pair + ' HTTP ' + response.status);
  const today = new Date().toISOString().slice(0, 10);
  return (await response.json()).data.ohlc
    .map(row => [new Date(row.timestamp * 1000).toISOString().slice(0, 10), Number(row.close)])
    .filter(([day, close]) => day < today && close > 0);
}

export default {
  async scheduled(event, env) {
    const assets = [], month = [];
    // Last 30 days replayed with the same rule: the past, shown apart from the live test.
    const monthStart = new Date(event.scheduledTime - 30 * 86400000).toISOString().slice(0, 10);
    for (const [name, pair] of ASSETS) {
      const prices = await history(pair);
      assets.push({ name, until: prices.at(-1)[0], ...paper(prices) });
      month.push({ name, until: prices.at(-1)[0], ...paper(prices, monthStart) });
    }
    // Row 3: rows 1 and 2 keep the results of the finished price-gap measurement.
    await env.DB.prepare('INSERT OR REPLACE INTO marche_summary(id,data) VALUES(3,?)')
      .bind(JSON.stringify({ at: new Date(event.scheduledTime).toISOString(), start: START, assets, month: { start: monthStart, assets: month } })).run();
  }
};
