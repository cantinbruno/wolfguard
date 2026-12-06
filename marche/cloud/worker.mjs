// The measurement on Cloudflare: one round a minute from public order books. No key, no order, no money.
// shortcut: binary floats here (errors far below a cent on 1 000 EUR); an engine that trades must use exact decimals.
import fees from '../fees.json';

const UNTIL = '2026-12-12', CAPITAL = 1000, MAX_SKEW = 1000, EPISODES = 20, DAYS = 3, GAP = 90e3; // GAP: a round a minute, with cron jitter
const ASSETS = ['BTC', 'ETH', 'SOL', 'XRP', 'USDC'], CROSSES = ['ETH', 'SOL', 'XRP'];
const kraken = code => (code === 'BTC' ? 'XBT' : code);
export const VENUES = {
  kraken: [(b, q) => `https://api.kraken.com/0/public/Depth?pair=${kraken(b)}${kraken(q)}&count=50`, d => Object.values(d.result)[0]],
  coinbase: [(b, q) => `https://api.exchange.coinbase.com/products/${b}-${q}/book?level=2`, d => d],
  bitstamp: [(b, q) => `https://www.bitstamp.net/api/v2/order_book/${(b + q).toLowerCase()}/`, d => d],
  bitvavo: [(b, q) => `https://api.bitvavo.com/v2/${b}-${q}/book?depth=50`, d => d],
  okx: [(b, q) => `https://www.okx.com/api/v5/market/books?instId=${b}-${q}&sz=50`, d => d.data[0]],
  bybit_eu: [(b, q) => `https://api.bybit.eu/v5/market/orderbook?category=spot&symbol=${b}${q}&limit=50`, d => ({ bids: d.result.b, asks: d.result.a })]
};

// Net euros from buying on asks and selling on bids, every level pair that stays profitable after both fees.
export function cross(asks, bids, buyFee, sellFee, max) {
  let net = 0, spent = 0, i = 0, j = 0, a = asks[0]?.[1], b = bids[0]?.[1];
  while (i < asks.length && j < bids.length && spent < max) {
    const cost = asks[i][0] * (1 + buyFee), gain = bids[j][0] * (1 - sellFee) - cost;
    if (gain <= 0) break;
    const size = Math.min(a, b, (max - spent) / cost);
    net += size * gain;
    spent += size * cost;
    a -= size;
    b -= size;
    if (a <= 1e-12) a = asks[++i]?.[1];
    if (b <= 1e-12) b = bids[++j]?.[1];
  }
  return net;
}
// Spends amount through one book; null when the visible depth cannot absorb it.
export function convert(amount, levels, fee, buying) {
  let out = 0;
  for (const [price, size] of levels) {
    const take = Math.min(amount, buying ? size * price : size);
    out += buying ? take / price : take * price;
    amount -= take;
    if (amount <= 1e-9) return out * (1 - fee);
  }
  return null;
}
const chain = (capital, fee, ...steps) => {
  let amount = capital;
  for (const [levels, buying] of steps) if ((amount = convert(amount, levels, fee, buying)) === null) return null;
  return amount - capital;
};

async function fetchBook(venue, base, quote) {
  const [url, shape] = VENUES[venue], started = Date.now();
  const response = await fetch(url(base, quote), { headers: { 'User-Agent': 'orderbook-measure' }, signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const book = shape(await response.json());
  const side = rows => rows.slice(0, 50).map(row => [Number(row[0]), Number(row[1])]);
  const bids = side(book.bids), asks = side(book.asks);
  // A crossed or empty book is wrong data: never compute with it.
  if (!(bids[0]?.[0] < asks[0]?.[0])) throw new Error('crossed or empty book');
  return { bids, asks, at: (started + Date.now()) / 2 };
}

const fee = (venue, asset) => Number((asset === 'USDC' && fees.stable?.[venue]) || fees.taker[venue]);

// Routes with a gain at the published fees, and the venues that answered.
export function evaluate(books) {
  const found = [], venues = Object.keys(VENUES);
  for (const asset of ASSETS)
    for (const buy of venues)
      for (const sell of venues) {
        const a = books[`${buy} ${asset} EUR`], b = books[`${sell} ${asset} EUR`];
        if (buy === sell || !a || !b || Math.abs(a.at - b.at) > MAX_SKEW) continue;
        if (cross(a.asks, b.bids, fee(buy, asset), fee(sell, asset), CAPITAL) > 0) found.push(`cross ${asset} ${buy}>${sell}`);
      }
  for (const venue of venues)
    for (const asset of CROSSES) {
      const three = [books[`${venue} BTC EUR`], books[`${venue} ${asset} BTC`], books[`${venue} ${asset} EUR`]];
      if (!three.every(Boolean)) continue;
      const times = three.map(t => t.at);
      if (Math.max(...times) - Math.min(...times) > 5 * MAX_SKEW) continue;
      const [first, middle, second] = three, rate = fee(venue, asset);
      if (chain(CAPITAL, rate, [first.asks, true], [middle.asks, true], [second.bids, false]) > 0) found.push(`triangle ${venue} EUR>BTC>${asset}>EUR`);
      if (chain(CAPITAL, rate, [second.asks, true], [middle.bids, false], [first.bids, false]) > 0) found.push(`triangle ${venue} EUR>${asset}>BTC>EUR`);
    }
  return found;
}

// Every route compared this round, profitable or not: [route, gap before fees %, gap after fees %].
export function gaps(books) {
  const rows = [], venues = Object.keys(VENUES), percent = value => value * 100;
  for (const asset of ASSETS)
    for (const buy of venues)
      for (const sell of venues) {
        const a = books[`${buy} ${asset} EUR`], b = books[`${sell} ${asset} EUR`];
        if (buy === sell || !a || !b || Math.abs(a.at - b.at) > MAX_SKEW) continue;
        const gross = b.bids[0][0] / a.asks[0][0];
        rows.push([`cross ${asset} ${buy}>${sell}`, percent(gross - 1), percent((gross * (1 - fee(sell, asset))) / (1 + fee(buy, asset)) - 1)]);
      }
  for (const venue of venues)
    for (const asset of CROSSES) {
      const three = [books[`${venue} BTC EUR`], books[`${venue} ${asset} BTC`], books[`${venue} ${asset} EUR`]];
      if (!three.every(Boolean)) continue;
      const times = three.map(t => t.at);
      if (Math.max(...times) - Math.min(...times) > 5 * MAX_SKEW) continue;
      const [first, middle, second] = three;
      for (const [name, ...steps] of [
        [`triangle ${venue} EUR>BTC>${asset}>EUR`, [first.asks, true], [middle.asks, true], [second.bids, false]],
        [`triangle ${venue} EUR>${asset}>BTC>EUR`, [second.asks, true], [middle.bids, false], [first.bids, false]]
      ]) {
        const gross = chain(CAPITAL, 0, ...steps), net = chain(CAPITAL, fee(venue, asset), ...steps);
        if (net !== null) rows.push([name, percent(gross / CAPITAL), percent(net / CAPITAL)]);
      }
    }
  return rows;
}
// Keeps the best moment of each route for each day; the summary carries the ten best of each of the last seven days.
export function keepBest(state, rows, now) {
  const day = new Date(now).toISOString().slice(0, 10), best = ((state.best ||= {})[day] ||= {}), round = value => Math.round(value * 1000) / 1000;
  for (const [route, gross, net] of rows) if (!best[route] || net > best[route][1]) best[route] = [round(gross), round(net)];
  return Object.keys(state.best).sort().reverse().slice(0, 7).map(date => ({
    day: date,
    routes: Object.entries(state.best[date]).sort((a, b) => b[1][1] - a[1][1]).slice(0, 10)
      .map(([route, [gross, net]]) => ({ route, gross, net, times: state.days?.[date]?.[route] || 0 }))
  }));
}

// Adds one round to the state and returns the summary shown in WolfGuard. Same rule as report.py.
export function record(state, found, now, errors, answered) {
  const day = new Date(now).toISOString().slice(0, 10);
  state.rounds = (state.rounds || 0) + 1;
  state.errors = errors;
  state.answered = answered;
  const today = ((state.days ||= {})[day] ||= {});
  state.last ||= {};
  for (const route of found) {
    if (!state.last[route] || now - state.last[route] > GAP) today[route] = (today[route] || 0) + 1;
    state.last[route] = now;
  }
  const good = {};
  for (const routes of Object.values(state.days))
    for (const [route, count] of Object.entries(routes)) if (count >= EPISODES) good[route] = (good[route] || 0) + 1;
  return {
    at: new Date(now).toISOString(),
    days: Object.keys(state.days).length,
    rounds: state.rounds,
    routes: Object.keys(good).filter(route => good[route] >= DAYS),
    verified: (fees.verified || []).length,
    venues: Object.keys(fees.taker).length
  };
}

export default {
  async scheduled(event, env) {
    if (new Date(event.scheduledTime).toISOString().slice(0, 10) > UNTIL) return;
    const books = {}, answered = {};
    let errors = 0;
    // One market at a time across venues: books compared together are taken together.
    for (const market of [...ASSETS.map(a => [a, 'EUR']), ...CROSSES.map(a => [a, 'BTC'])])
      await Promise.all(Object.keys(VENUES).map(async venue => {
        try {
          books[`${venue} ${market[0]} ${market[1]}`] = await fetchBook(venue, ...market);
          answered[venue] = (answered[venue] || 0) + 1;
        } catch {
          errors++;
        }
      }));
    // Nothing answered: not a round, so it cannot count as a measured day.
    if (!Object.keys(answered).length) return;
    const row = await env.DB.prepare('SELECT data FROM marche_summary WHERE id=2').first();
    const state = row ? JSON.parse(row.data) : {};
    const summary = record(state, evaluate(books), event.scheduledTime, errors, answered);
    summary.daily = keepBest(state, gaps(books), event.scheduledTime);
    const save = env.DB.prepare('INSERT OR REPLACE INTO marche_summary(id,data) VALUES(?,?)');
    await env.DB.batch([save.bind(1, JSON.stringify(summary)), save.bind(2, JSON.stringify(state))]);
  }
};
