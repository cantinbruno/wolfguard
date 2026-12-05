"""Read-only measurement of cross-venue and triangular spreads from public REST order books. No key, no order, no money.

    python measure.py --minutes 58                 one session
    python measure.py --minutes 58 --until 2026-12-12   does nothing after that day (for the scheduled task)

Results are appended outside the repository (see DATA); `python report.py` summarises them.
"""
import argparse, datetime, json, os, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal as D
from pathlib import Path
from book import cross, gross_spread, triangle, triangle_reverse

HERE = Path(__file__).parent
DATA = Path(os.environ.get('LOCALAPPDATA') or Path.home()) / 'WolfGuardArbitrage'
ASSETS = ['BTC', 'ETH', 'SOL', 'XRP', 'USDC']
CROSSES = ['ETH', 'SOL', 'XRP']  # traded against BTC, for the triangles
levels = lambda rows: [(D(str(row[0])), D(str(row[1]))) for row in rows]

def kraken(data):
    if data.get('error'):
        raise ValueError(data['error'])
    return next(iter(data['result'].values()))

kraken_code = lambda code: 'XBT' if code == 'BTC' else code
VENUES = {
    'kraken': (lambda b, q: f'https://api.kraken.com/0/public/Depth?pair={kraken_code(b)}{kraken_code(q)}&count=50', kraken),
    'coinbase': (lambda b, q: f'https://api.exchange.coinbase.com/products/{b}-{q}/book?level=2', lambda d: d),
    'bitstamp': (lambda b, q: f'https://www.bitstamp.net/api/v2/order_book/{b.lower()}{q.lower()}/', lambda d: d),
    'bitvavo': (lambda b, q: f'https://api.bitvavo.com/v2/{b}-{q}/book?depth=50', lambda d: d),
    'okx': (lambda b, q: f'https://www.okx.com/api/v5/market/books?instId={b}-{q}&sz=50', lambda d: d['data'][0]),
    'bybit_eu': (lambda b, q: f'https://api.bybit.eu/v5/market/orderbook?category=spot&symbol={b}{q}&limit=50', lambda d: {'bids': d['result']['b'], 'asks': d['result']['a']}),
}

def fetch(venue, base, quote='EUR'):
    url, shape = VENUES[venue]
    started = time.monotonic()
    request = urllib.request.Request(url(base, quote), headers={'User-Agent': 'orderbook-measure'})
    with urllib.request.urlopen(request, timeout=5) as response:
        book = shape(json.load(response))
    bids, asks = levels(book['bids'][:50]), levels(book['asks'][:50])
    # A crossed or empty book is wrong data: never compute with it.
    if not bids or not asks or bids[0][0] >= asks[0][0]:
        raise ValueError('crossed or empty book')
    return {'bids': bids, 'asks': asks, 'at': (started + time.monotonic()) / 2}

def scenarios(fees, venue, asset):
    taker = D(fees.get('stable', {}).get(venue, fees['taker'][venue]) if asset == 'USDC' else fees['taker'][venue])
    return {'net': taker, 'net_10bp': D('0.001'), 'net_free': D(0)}

def one_round(pool, fees, capital, max_skew):
    wanted = [(v, a, 'EUR') for v in VENUES for a in ASSETS] + [(v, a, 'BTC') for v in VENUES for a in CROSSES]
    books, errors = {}, 0
    # One market at a time across venues: books compared together are taken together, and rate limits are respected.
    for market in [(a, 'EUR') for a in ASSETS] + [(a, 'BTC') for a in CROSSES]:
        jobs = {v: pool.submit(fetch, v, *market) for v, a, q in wanted if (a, q) == market}
        for venue, job in jobs.items():
            try:
                books[(venue, *market)] = job.result()
            except Exception:
                errors += 1
        time.sleep(0.3)
    found, counts, best = [], {}, {}
    def note(kind, route, values, gross=None):
        counts[kind] = counts.get(kind, 0) + 1
        for name, value in values.items():
            key = f'{kind}.{name}'
            best[key] = max(best.get(key, -1e9), float(value))
            if value > 0:
                counts[key] = counts.get(key, 0) + 1
        if values['net_10bp'] > 0:
            found.append({'kind': kind, 'route': route, 'gross_bp': gross, **{k: round(float(v), 4) for k, v in values.items()}})
    for asset in ASSETS:
        for buy in VENUES:
            for sell in VENUES:
                a, b = books.get((buy, asset, 'EUR')), books.get((sell, asset, 'EUR'))
                if buy == sell or not a or not b or abs(a['at'] - b['at']) > max_skew:
                    continue
                buying, selling = scenarios(fees, buy, asset), scenarios(fees, sell, asset)
                note('cross', f'{asset} {buy}>{sell}', {n: cross(a['asks'], b['bids'], buying[n], selling[n], capital)[0] for n in buying},
                     round(float(gross_spread(a['asks'], b['bids'])), 1))
    for venue in VENUES:
        for asset in CROSSES:
            three = [books.get((venue, 'BTC', 'EUR')), books.get((venue, asset, 'BTC')), books.get((venue, asset, 'EUR'))]
            # The three books of a triangle are read one market apart: a wider tolerance, stated in the report.
            if not all(three) or max(t['at'] for t in three) - min(t['at'] for t in three) > 5 * max_skew:
                continue
            for label, path in ((f'EUR>BTC>{asset}>EUR', triangle), (f'EUR>{asset}>BTC>EUR', triangle_reverse)):
                values = {n: path(capital, *three, fee) for n, fee in scenarios(fees, venue, asset).items()}
                if None not in values.values():
                    note('triangle', f'{venue} {label}', values)
    return {'counts': counts, 'best': best, 'found': found, 'errors': errors}

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--minutes', type=float, default=10)
    parser.add_argument('--capital', type=D, default=D(1000), help='euros per trade')
    parser.add_argument('--max-skew', type=float, default=1.0, help='seconds between two compared books')
    parser.add_argument('--interval', type=float, default=15)
    parser.add_argument('--until', type=datetime.date.fromisoformat)
    args = parser.parse_args()
    if args.until and datetime.date.today() > args.until:
        return
    fees = json.loads((HERE / 'fees.json').read_text())
    DATA.mkdir(parents=True, exist_ok=True)
    end = time.monotonic() + args.minutes * 60
    with ThreadPoolExecutor(len(VENUES)) as pool:
        while time.monotonic() < end:
            started = time.monotonic()
            row = {'at': datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds'), **one_round(pool, fees, args.capital, args.max_skew)}
            with open(DATA / f"measures-{row['at'][:10]}.jsonl", 'a', encoding='utf-8') as file:
                file.write(json.dumps(row) + '\n')
            time.sleep(max(0, args.interval - (time.monotonic() - started)))
    # Imported here: report imports this module.
    import report
    try:
        files = sorted(DATA.glob('measures-*.jsonl'))
        report.publish(report.summarise(report.load(files)), len(files))
    except Exception as problem:  # the measurement is kept even when sending fails
        (DATA / 'publish-error.txt').write_text(repr(problem), encoding='utf-8')

if __name__ == '__main__':
    main()
