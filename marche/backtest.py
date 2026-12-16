"""Simple fixed rules on daily BTC/ETH prices, fees included, against buy and hold. Simulation only.

python marche/backtest.py   writes app/js/data/marche-results.js
"""
import datetime, json, pathlib, time, urllib.request

FEE = 0.008  # Kraken Pro entry taker fee, per order
PERIODS = [('2018 à 2022', '2018-01-01', '2022-12-31'), ('2023 à aujourd’hui', '2023-01-01', '9999-12-31')]
# Fixed before looking at the results.
RULES = [('Acheter et ne rien toucher', None), ('Au-dessus de la moyenne 50 jours', (1, 50)),
         ('Au-dessus de la moyenne 200 jours', (1, 200)), ('Moyenne 20 jours au-dessus de la 100', (20, 100))]


def mean(values):
    return sum(values) / len(values)


def run(prices, first, last, rule):
    """prices: [(day, close)]. A signal read at one close is applied to the following day, never the same one."""
    closes = [c for _, c in prices]
    money, peak, drop, held, orders = 1.0, 1.0, 0.0, False, 0
    for i in range(1, len(prices)):
        if not first <= prices[i][0] <= last:
            continue
        want = True
        if rule:
            short, long = rule
            want = i >= long and mean(closes[i - short:i]) > mean(closes[i - long:i])
        if want != held:
            money *= 1 - FEE
            held, orders = want, orders + 1
        if held:
            money *= closes[i] / closes[i - 1]
        peak = max(peak, money)
        drop = max(drop, 1 - money / peak)
    if held:
        money *= 1 - FEE
        orders += 1
    return {'final': round(1000 * money), 'drop': round(100 * drop), 'orders': orders}


def fetch(pair):
    rows, start = {}, int(datetime.datetime(2017, 1, 1, tzinfo=datetime.timezone.utc).timestamp())
    today = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    while True:
        url = f'https://www.bitstamp.net/api/v2/ohlc/{pair}/?step=86400&limit=1000&start={start}'
        request = urllib.request.Request(url, headers={'User-Agent': 'price-history'})
        with urllib.request.urlopen(request, timeout=30) as response:
            batch = json.load(response)['data']['ohlc']
        for row in batch:
            day = datetime.datetime.fromtimestamp(int(row['timestamp']), datetime.timezone.utc).date().isoformat()
            if day < today and float(row['close']) > 0:
                rows[day] = float(row['close'])
        following = int(batch[-1]['timestamp']) + 86400 if batch else start
        # A page can be short before the end (listing date): stop only when it brings nothing newer.
        if following <= start or following >= time.time() - 86400:
            assert rows and max(rows) >= (datetime.date.fromisoformat(today) - datetime.timedelta(days=3)).isoformat(), 'history incomplete: ' + pair
            return sorted(rows.items())
        start = following
        time.sleep(1)


def main():
    markets = []
    for name, pair in (('Bitcoin', 'btceur'), ('Ether', 'etheur')):
        prices = fetch(pair)
        markets.append({'name': name, 'until': prices[-1][0], 'periods': [
            {'label': label, 'rows': [{'rule': text, **run(prices, first, last, rule)} for text, rule in RULES]}
            for label, first, last in PERIODS]})
    data = {'fee': FEE, 'markets': markets}
    out = pathlib.Path(__file__).parent.parent / 'app/js/data/marche-results.js'
    out.write_text("'use strict';\n// Written by marche/backtest.py.\nwindow.marcheResults = "
                   + json.dumps(data, ensure_ascii=False) + ';\n', encoding='utf-8')
    print(json.dumps(data, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    main()
