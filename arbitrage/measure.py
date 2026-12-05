"""Read-only measurement of cross-venue spreads from public REST order books. No key, no order, no money.

    python measure.py --minutes 10
"""
import argparse, json, statistics, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal as D
from pathlib import Path
from book import cross, gross_spread

HERE = Path(__file__).parent
ASSETS = ['BTC', 'ETH', 'SOL', 'XRP', 'USDC']
levels = lambda rows: [(D(str(row[0])), D(str(row[1]))) for row in rows]

def kraken(data):
    if data.get('error'):
        raise ValueError(data['error'])
    return next(iter(data['result'].values()))

VENUES = {
    'kraken': (lambda a: f"https://api.kraken.com/0/public/Depth?pair={'XBT' if a == 'BTC' else a}EUR&count=50", kraken),
    'coinbase': (lambda a: f'https://api.exchange.coinbase.com/products/{a}-EUR/book?level=2', lambda d: d),
    'bitstamp': (lambda a: f'https://www.bitstamp.net/api/v2/order_book/{a.lower()}eur/', lambda d: d),
    'bitvavo': (lambda a: f'https://api.bitvavo.com/v2/{a}-EUR/book?depth=50', lambda d: d),
    'okx': (lambda a: f'https://www.okx.com/api/v5/market/books?instId={a}-EUR&sz=50', lambda d: d['data'][0]),
    'bybit_eu': (lambda a: f'https://api.bybit.eu/v5/market/orderbook?category=spot&symbol={a}EUR&limit=50', lambda d: {'bids': d['result']['b'], 'asks': d['result']['a']}),
}

def fetch(venue, asset):
    url, shape = VENUES[venue]
    started = time.monotonic()
    request = urllib.request.Request(url(asset), headers={'User-Agent': 'orderbook-measure'})
    with urllib.request.urlopen(request, timeout=5) as response:
        book = shape(json.load(response))
    bids, asks = levels(book['bids'][:50]), levels(book['asks'][:50])
    # A crossed or empty book is wrong data: never compute with it.
    if not bids or not asks or bids[0][0] >= asks[0][0]:
        raise ValueError('crossed or empty book')
    ended = time.monotonic()
    return {'bids': bids, 'asks': asks, 'at': (started + ended) / 2, 'latency': ended - started}

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--minutes', type=float, default=10)
    parser.add_argument('--capital', type=D, default=D(1000), help='euros per trade')
    parser.add_argument('--max-skew', type=float, default=1.0, help='seconds between the two books')
    args = parser.parse_args()
    fees = {venue: D(value) for venue, value in json.loads((HERE / 'fees.json').read_text())['taker'].items()}
    rows, latency, errors, rounds = [], {v: [] for v in VENUES}, {}, 0
    end = time.monotonic() + args.minutes * 60
    with ThreadPoolExecutor(len(VENUES)) as pool:
        while time.monotonic() < end:
            rounds += 1
            for asset in ASSETS:
                jobs = {venue: pool.submit(fetch, venue, asset) for venue in VENUES}
                books = {}
                for venue, job in jobs.items():
                    try:
                        books[venue] = job.result()
                        latency[venue].append(books[venue]['latency'])
                    except Exception as error:
                        key = f'{venue} {asset}: {type(error).__name__}'
                        errors[key] = errors.get(key, 0) + 1
                for buy, a in books.items():
                    for sell, b in books.items():
                        if buy == sell or abs(a['at'] - b['at']) > args.max_skew:
                            continue
                        result = {'asset': asset, 'buy': buy, 'sell': sell, 'gross': float(gross_spread(a['asks'], b['bids']))}
                        # Published taker fees, then two hypotheses: a high-volume tier and no fee at all.
                        for name, pair in {'net': (fees[buy], fees[sell]), 'net_10bp': (D('0.001'), D('0.001')), 'net_free': (D(0), D(0))}.items():
                            result[name] = float(cross(a['asks'], b['bids'], *pair, args.capital)[0])
                        rows.append(result)
            time.sleep(1)
    summary = {'minutes': args.minutes, 'rounds': rounds, 'capital_eur': float(args.capital), 'comparisons': len(rows),
               'latency_ms_median': {v: round(statistics.median(x) * 1000) for v, x in latency.items() if x}, 'errors': errors}
    if rows:
        gross = sorted(r['gross'] for r in rows)
        summary['gross_bp'] = {'median': round(statistics.median(gross), 1), 'p99': round(gross[int(len(gross) * .99)], 1), 'max': round(gross[-1], 1)}
        for name in ('net', 'net_10bp', 'net_free'):
            positive = [r for r in rows if r[name] > 0]
            summary[name] = {'positive': len(positive), 'best_eur': round(max(r[name] for r in rows), 2)}
        best = sorted((r for r in rows if r['net_10bp'] > 0), key=lambda r: -r['net_10bp'])[:5]
        summary['best_routes_10bp'] = [f"{r['asset']} {r['buy']}>{r['sell']} {r['net_10bp']:.2f} EUR (gross {r['gross']:.0f} bp)" for r in best]
    print(json.dumps(summary, indent=2))

if __name__ == '__main__':
    main()
