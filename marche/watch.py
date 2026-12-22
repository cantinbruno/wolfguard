"""What has just happened on each curve, and what followed the same event before. Simulation only.

python marche/watch.py

Compares the latest price (live during the session) with the close before it. "Ensuite" is the average move over
the 20 days after the past occurrences on the same market, against any day. An event with few occurrences says
little, and none of this is a forecast.
"""
import sys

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
    lines, read = [], 0
    for name, symbol in MARKETS:
        try:
            prices = fetch(symbol, limit=1.0, live=True)
        except Exception as error:  # one missing market does not stop the watch
            print('indisponible :', name, error)
            continue
        read += 1
        days = sorted(prices)
        c = [prices[d] for d in days]
        for event, when in events(c).items() if len(c) > 260 else ():
            if when[-1] != len(c) - 1:
                continue
            move, up, count = after(c, when[:-1])
            usual, usual_up, _ = after(c, range(200, len(c)))
            past = f'ensuite {move:+.1%} en 20 j ({up:.0%} de hausses, {count} fois) contre {usual:+.1%} d’ordinaire' if count else 'jamais vu avant'
            lines.append(f'{name} ({days[-1]}) : {event}\n    {past}')
    assert read > len(MARKETS) / 2, 'too many markets missing'
    print(f'Événements sur {read} marchés')
    print('\n'.join(lines) or 'Rien de notable.')


if __name__ == '__main__':
    main()
