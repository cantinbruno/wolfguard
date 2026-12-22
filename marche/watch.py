"""What has just happened on each curve, and what followed the same event before. Simulation only.

python marche/watch.py          once
python marche/watch.py direct   again every minute, until Ctrl+C

Compares the latest price (live during the session) with the close before it. "Ensuite" is the average move over
the 20 days after the past occurrences on the same market, against any day. An event with few occurrences says
little, and none of this is a forecast.
"""
import datetime, sys, time

from analyse import after, average, rsi, smooth
from rank import MARKETS
from trend import fetch


def events(c):
    """{event: [days where it happened]} from the 200th close, each read from closes up to that day only."""
    short, long, strength = average(c, 50), average(c, 200), rsi(c)
    macd = [a - b for a, b in zip(smooth(c, 12), smooth(c, 26))]
    line = smooth(macd, 9)
    found = {}
    for i in range(200, len(c)):
        year = c[max(0, i - 252):i]
        moves = [abs(c[k] / c[k - 1] - 1) for k in range(i - 60, i)]
        usual = sum(moves) / len(moves)
        for name, happened in (
                ('passe au-dessus de sa moyenne 200 jours', c[i] > long[i] and c[i - 1] <= long[i - 1]),
                ('casse sa moyenne 200 jours', c[i] < long[i] and c[i - 1] >= long[i - 1]),
                ('moyenne 50 jours repasse au-dessus de la 200', short[i] > long[i] and short[i - 1] <= long[i - 1]),
                ('moyenne 50 jours passe sous la 200', short[i] < long[i] and short[i - 1] >= long[i - 1]),
                ('élan qui repart (MACD)', macd[i] > line[i] and macd[i - 1] <= line[i - 1]),
                ('surchauffe (RSI au-dessus de 70)', strength[i] > 70 >= strength[i - 1]),
                ('très vendu (RSI sous 30)', strength[i] < 30 <= strength[i - 1]),
                ('plus haut depuis un an', c[i] > max(year) and c[i - 1] <= max(year)),
                ('forte hausse du jour', c[i] / c[i - 1] - 1 > 3 * usual),
                ('forte chute du jour', 1 - c[i] / c[i - 1] > 3 * usual)):
            if happened:
                found.setdefault(name, []).append(i)
    return found


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    lines, prices_now, read = [], [], 0
    for name, symbol in MARKETS:
        try:
            prices = fetch(symbol, limit=1.0, live=True)
        except Exception as error:  # one missing market does not stop the watch
            print('indisponible :', name, error)
            continue
        read += 1
        days = sorted(prices)
        c = [prices[d] for d in days]
        prices_now.append(f'{name:20}{c[-1]:12.2f}{c[-1] / c[-2] - 1:+8.1%}')
        for event, when in events(c).items() if len(c) > 260 else ():
            if when[-1] != len(c) - 1:
                continue
            move, up, count = after(c, when[:-1])
            usual, usual_up, _ = after(c, range(200, len(c)))
            past = f'ensuite {move:+.1%} en 20 j ({up:.0%} de hausses, {count} fois) contre {usual:+.1%} d’ordinaire' if count else 'jamais vu avant'
            lines.append(f'{name} ({days[-1]}) : {event}\n    {past}')
    assert read > len(MARKETS) / 2, 'too many markets missing'
    print(f'{"marché":20}{"prix":>12}{"jour":>8}')
    print('\n'.join(prices_now))
    print(f'\nÉvénements sur {read} marchés')
    print('\n'.join(lines) or 'Rien de notable.')


def live():
    while True:
        print('\033[2J\033[H', end='')  # clear the window
        try:
            main()
        except Exception as error:  # a network cut must not stop the watch
            print('lecture impossible :', error)
        print(f'\nLu à {datetime.datetime.now():%H:%M:%S}. Actions : parfois 15 min de retard. Ctrl+C pour arrêter.', flush=True)
        time.sleep(60)


if __name__ == '__main__':
    live() if sys.argv[1:] == ['direct'] else main()
