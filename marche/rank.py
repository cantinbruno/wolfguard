"""Proposes the best markets of the moment, and checks what that ranking was worth before. Simulation only.

python marche/rank.py          today's ranking
python marche/rank.py test     each month since 2012: hold the five first, against holding every market

Rule fixed before the first backtest: only markets above their 200-day average and up over 6 months, ordered by
that move divided by how much the price shakes. The list holds names that are large today, which the past did not
know: the backtest is therefore optimistic.
"""
import bisect, datetime, math, sys

from trend import fetch

MARKETS = [('Actions monde', 'CW8.PA'), ('Actions USA', 'PE500.PA'), ('Actions émergentes', 'AEEM.PA'),
           ('Nasdaq 100', 'PANX.PA'), ('Or', '4GLD.DE'), ('Obligations euro', 'EUNH.DE'), ('Bitcoin', 'BTC-EUR'),
           ('Ether', 'ETH-EUR'), ('Solana', 'SOL-EUR'), ('Airbus', 'AIR.PA'), ('LVMH', 'MC.PA'), ('TotalEnergies', 'TTE.PA'),
           ('Schneider', 'SU.PA'), ('L’Oréal', 'OR.PA'), ('Sanofi', 'SAN.PA'), ('BNP Paribas', 'BNP.PA'),
           ('Air Liquide', 'AI.PA'), ('Safran', 'SAF.PA'), ('Hermès', 'RMS.PA'), ('ASML', 'ASML.AS'), ('SAP', 'SAP.DE'),
           ('Siemens', 'SIE.DE')]
TOP = 5
COST = 0.002  # per euro bought or sold (a fixed 1 € fee costs much more on a small account)


def date(day):
    return datetime.date.fromisoformat(day)


def measure(days, closes, today):
    """days, closes: oldest first, nothing after today. None without 200 closes or with a price over 10 days old."""
    if len(closes) < 200 or (date(today) - date(days[-1])).days > 10:
        return None
    end, price = date(days[-1]), closes[-1]
    since = lambda n: closes[max(0, bisect.bisect_right(days, (end - datetime.timedelta(n)).isoformat()) - 1)]
    moves = [closes[i] / closes[i - 1] - 1 for i in range(len(closes) - 60, len(closes))]
    mean = sum(moves) / len(moves)
    per_year = len(days) - bisect.bisect_right(days, (end - datetime.timedelta(365)).isoformat())
    return {'six': price / since(182) - 1, 'shake': math.sqrt(sum((m - mean) ** 2 for m in moves) / len(moves) * per_year),
            'up': price > sum(closes[-200:]) / 200, 'high': price / max(closes[-per_year:]) - 1}


def rank(rows):
    """The rising markets, best first."""
    rising = [r for r in rows if r['up'] and r['six'] > 0]
    return sorted(rising, key=lambda r: r['six'] / (r['shake'] or 1), reverse=True)


def load():
    data = []
    for name, symbol in MARKETS:
        try:
            prices = fetch(symbol, limit=1.0)
        except Exception as error:  # one missing market does not stop the ranking
            print('indisponible :', name, error)
            continue
        days = sorted(prices)
        data.append((name, days, [prices[d] for d in days]))
    return data


def test(data):
    months = sorted({d[:7] for d in data[0][1] if d >= '2012'})[:-1]  # the current month is unfinished
    best = every = peak_best = peak_every = 1.0
    drop_best = drop_every = orders = wins = 0
    held = set()
    for month, following in zip(months, months[1:]):
        rows = []
        for name, days, closes in data:
            i, j = bisect.bisect_right(days, month + '-31'), bisect.bisect_right(days, following + '-31')
            found = measure(days[:i], closes[:i], month + '-28')
            if found:
                rows.append({'name': name, 'after': closes[j - 1] / closes[i - 1] - 1, **found})
        chosen = rank(rows)[:TOP]
        names = {r['name'] for r in chosen}
        changed = len(names ^ held)
        held, orders = names, orders + changed
        gain = sum(r['after'] for r in chosen) / TOP - changed / TOP * COST
        mean = sum(r['after'] for r in rows) / len(rows)
        best, every, wins = best * (1 + gain), every * (1 + mean), wins + (gain > mean)
        peak_best, peak_every = max(peak_best, best), max(peak_every, every)
        drop_best, drop_every = max(drop_best, 1 - best / peak_best), max(drop_every, 1 - every / peak_every)
    count = len(months) - 1
    print(f'{count} mois depuis {months[0]}, avant impôt')
    for label, value, drop in (('Les 5 premiers du classement', best, drop_best), ('Tous les marchés', every, drop_every)):
        print(f'{label:30}1 000 € -> {1000 * value:7.0f} €   par mois {value ** (1 / count) - 1:.2%}   pire baisse {-drop:.0%}')
    print(f'mois où le classement fait mieux : {wins / count:.0%} | ordres par mois : {orders / count:.1f}')


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    data = load()
    if sys.argv[1:] == ['test']:
        return test(data)
    today = datetime.date.today().isoformat()
    rows = [{'name': name, **found} for name, days, closes in data if (found := measure(days, closes, today))]
    print(f'Meilleurs marchés au {today} ({len(rows)} analysés)')
    for place, r in enumerate(rank(rows)[:TOP], 1):
        print(f"{place}. {r['name']:20} 6 mois {r['six']:+.0%}   agitation {r['shake']:.0%}   sous le haut {r['high']:.0%}")
    if not rank(rows):
        print('Aucun marché en hausse : rester en euros.')


if __name__ == '__main__':
    main()
