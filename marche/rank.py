"""Proposes the best markets of the moment, and checks what that ranking was worth before. Simulation only.

python marche/rank.py          today's ranking, with the setting chosen on 2012-2019 (see optimise)
python marche/rank.py test     each month since 2012: hold the five first, against holding every market
python marche/rank.py optimise try 48 settings on 2012-2019, keep the best, judge it on 2020 onwards

Rule fixed before the first backtest: only markets above their 200-day average and up over 6 months, ordered by
that move divided by how much the price shakes. The list holds names that are large today, which the past did not
know: the backtest is therefore optimistic.
"""
import bisect, datetime, itertools, math, sys

from trend import fetch

MARKETS = [('Actions monde', 'CW8.PA'), ('Actions USA', 'PE500.PA'), ('Actions émergentes', 'AEEM.PA'),
           ('Nasdaq 100', 'PANX.PA'), ('Or', '4GLD.DE'), ('Obligations euro', 'EUNH.DE'), ('Bitcoin', 'BTC-EUR'),
           ('Ether', 'ETH-EUR'), ('Solana', 'SOL-EUR'), ('Airbus', 'AIR.PA'), ('LVMH', 'MC.PA'), ('TotalEnergies', 'TTE.PA'),
           ('Schneider', 'SU.PA'), ('L’Oréal', 'OR.PA'), ('Sanofi', 'SAN.PA'), ('BNP Paribas', 'BNP.PA'),
           ('Air Liquide', 'AI.PA'), ('Safran', 'SAF.PA'), ('Hermès', 'RMS.PA'), ('ASML', 'ASML.AS'), ('SAP', 'SAP.DE'),
           ('Siemens', 'SIE.DE')]
TOP = 5
COST = 0.002  # per euro bought or sold (a fixed 1 € fee costs much more on a small account)
# The setting fixed first: days of the move, days of the average, markets held, move divided by shaking.
FIRST = (182, 200, TOP, True)
# Kept by optimise on 22 December 2026. Do not change it on the results of 2020 onwards.
SETTING = (273, 200, 8, True)
GRID = list(itertools.product((91, 182, 273, 365), (100, 200), (3, 5, 8), (True, False)))


def date(day):
    return datetime.date.fromisoformat(day)


def measure(days, closes, today, back=182, average=200):
    """days, closes: oldest first, nothing after today. None without 200 closes or with a price over 10 days old."""
    if len(closes) < 200 or (date(today) - date(days[-1])).days > 10:
        return None
    end, price = date(days[-1]), closes[-1]
    since = lambda n: closes[max(0, bisect.bisect_right(days, (end - datetime.timedelta(n)).isoformat()) - 1)]
    moves = [closes[i] / closes[i - 1] - 1 for i in range(len(closes) - 60, len(closes))]
    mean = sum(moves) / len(moves)
    per_year = len(days) - bisect.bisect_right(days, (end - datetime.timedelta(365)).isoformat())
    return {'six': price / since(back) - 1, 'shake': math.sqrt(sum((m - mean) ** 2 for m in moves) / len(moves) * per_year),
            'up': price > sum(closes[-average:]) / average, 'high': price / max(closes[-per_year:]) - 1}


def rank(rows, adjusted=True):
    """The rising markets, best first."""
    rising = [r for r in rows if r['up'] and r['six'] > 0]
    return sorted(rising, key=lambda r: r['six'] / (r['shake'] or 1) if adjusted else r['six'], reverse=True)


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


def play(data, setting, first, last):
    """Each month from first to last: hold the first markets of the ranking, and every market."""
    back, average, top, adjusted = setting
    months = [m for m in sorted({d[:7] for d in data[0][1]})[:-1] if first <= m <= last]  # current month unfinished
    chosen_returns, all_returns, held, orders = [], [], set(), 0
    for month, following in zip(months, months[1:]):
        rows = []
        for name, days, closes in data:
            i, j = bisect.bisect_right(days, month + '-31'), bisect.bisect_right(days, following + '-31')
            found = measure(days[:i], closes[:i], month + '-28', back, average)
            if found:
                rows.append({'name': name, 'after': closes[j - 1] / closes[i - 1] - 1, **found})
        chosen = rank(rows, adjusted)[:top]
        names = {r['name'] for r in chosen}
        changed = len(names ^ held)
        held, orders = names, orders + changed
        chosen_returns.append(sum(r['after'] for r in chosen) / top - changed / top * COST)
        all_returns.append(sum(r['after'] for r in rows) / len(rows))
    return chosen_returns, all_returns, orders / len(chosen_returns)


def summary(returns):
    value = peak = 1.0
    drop = 0.0
    for r in returns:
        value *= 1 + r
        peak = max(peak, value)
        drop = max(drop, 1 - value / peak)
    mean = sum(returns) / len(returns)
    deviation = math.sqrt(sum((r - mean) ** 2 for r in returns) / len(returns))
    return {'final': value, 'monthly': value ** (1 / len(returns)) - 1, 'drop': drop,
            'quality': mean / deviation * math.sqrt(12) if deviation else 0.0}  # gain per unit of shaking


def show(label, returns):
    s = summary(returns)
    print(f"{label:34}1 000 € -> {1000 * s['final']:7.0f} €   par mois {s['monthly']:.2%}   pire baisse {-s['drop']:.0%}   qualité {s['quality']:.2f}")


def test(data):
    chosen, every, orders = play(data, FIRST, '2012-01', '9999-12')
    print(f'{len(chosen)} mois depuis 2012, avant impôt')
    show('Les 5 premiers du classement', chosen)
    show('Tous les marchés', every)
    print(f'mois où le classement fait mieux : {sum(a > b for a, b in zip(chosen, every)) / len(chosen):.0%} | ordres par mois : {orders:.1f}')


def optimise(data):
    learned = {setting: summary(play(data, setting, '2012-01', '2019-12')[0])['quality'] for setting in GRID}
    best = max(learned, key=learned.get)
    print(f'{len(GRID)} réglages essayés sur 2012-2019. Meilleur : mouvement sur {best[0]} jours, moyenne {best[1]} jours, '
          f"{best[2]} marchés, {'divisé par' if best[3] else 'sans tenir compte de'} l’agitation")
    for title, first, last in (('2012-2019 (sert à choisir)', '2012-01', '2019-12'), ('2020 à aujourd’hui (jamais vu)', '2019-12', '9999-12')):
        print('\n' + title)
        chosen, every, orders = play(data, best, first, last)
        show('  Réglage optimisé', chosen)
        show('  Réglage de départ', play(data, FIRST, first, last)[0])
        show('  Tous les marchés gardés', every)
        print(f'  ordres par mois (optimisé) : {orders:.1f}')


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    data = load()
    if sys.argv[1:] == ['test']:
        return test(data)
    if sys.argv[1:] == ['optimise']:
        return optimise(data)
    today = datetime.date.today().isoformat()
    back, average, top, adjusted = SETTING
    rows = [{'name': name, **found} for name, days, closes in data
            if (found := measure(days, closes, today, back, average))]
    assert len(rows) > len(MARKETS) / 2, 'too many markets missing: no ranking'
    print(f'Meilleurs marchés au {today} ({len(rows)} analysés)')
    for place, r in enumerate(rank(rows, adjusted)[:top], 1):
        print(f"{place}. {r['name']:20} 9 mois {r['six']:+.0%}   agitation {r['shake']:.0%}   sous le haut {r['high']:.0%}")
    if not rank(rows, adjusted):
        print('Aucun marché en hausse : rester en euros.')


if __name__ == '__main__':
    main()
