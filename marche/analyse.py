"""Reads the curves of a few stocks and cryptos like a chartist, and checks what each reading was worth before.

python marche/analyse.py [symbol ...]     (Yahoo symbols: BTC-EUR, CW8.PA, AIR.PA …)

Four usual signals, settings fixed: trend (price above its 200-day average), momentum (50-day above 200-day),
MACD above its signal line, RSI under 70 (not overheated). "Ensuite" is what the price did over the 20 days after
past days with the same score, against any day. No order, no advice to buy: a reading.
"""
import sys

from trend import fetch

MARKETS = ['BTC-EUR', 'ETH-EUR', 'CW8.PA', '4GLD.DE', 'AIR.PA', 'MC.PA', 'TTE.PA', 'SU.PA']
AHEAD = 20


def average(values, days):
    """Simple moving average; None until there is enough history."""
    out, total = [], 0.0
    for i, v in enumerate(values):
        total += v - (values[i - days] if i >= days else 0)
        out.append(total / days if i >= days - 1 else None)
    return out


def smooth(values, days, weight=None):
    """Exponential average."""
    weight, out = weight or 2 / (days + 1), [values[0]]
    for v in values[1:]:
        out.append(out[-1] + weight * (v - out[-1]))
    return out


def rsi(c, days=14):
    moves = [0.0] + [b - a for a, b in zip(c, c[1:])]
    up = smooth([max(m, 0) for m in moves], days, 1 / days)
    down = smooth([max(-m, 0) for m in moves], days, 1 / days)
    return [100 * u / (u + d) if u + d else 50.0 for u, d in zip(up, down)]


def signals(c):
    """For each day from the 200th: (trend, momentum, macd, calm), from closes up to that day only."""
    short, long = average(c, 50), average(c, 200)
    macd = [a - b for a, b in zip(smooth(c, 12), smooth(c, 26))]
    line, strength = smooth(macd, 9), rsi(c)
    return {i: (c[i] > long[i], short[i] > long[i], macd[i] > line[i], strength[i] < 70) for i in range(199, len(c))}


def after(c, days):
    """Average move and share of rises over the following AHEAD days."""
    moves = [c[i + AHEAD] / c[i] - 1 for i in days if i + AHEAD < len(c)]
    return (sum(moves) / len(moves), sum(m > 0 for m in moves) / len(moves), len(moves)) if moves else (0.0, 0.0, 0)


def read(c):
    found = signals(c)
    today = found[len(c) - 1]
    score = sum(today)
    same = after(c, [i for i, s in found.items() if sum(s) == score])
    return {'score': score, 'signals': today, 'rsi': rsi(c)[-1], 'from_high': c[-1] / max(c[-365:]) - 1,
            'same': same, 'any': after(c, list(found))}


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    print(f"{'marché':10}{'prix':>11}{'score':>7}{'tendance':>10}{'RSI':>5}{'sous le haut':>14}{'ensuite (20 j)':>16}{'hausse':>8}{'n’importe quand':>17}")
    for symbol in sys.argv[1:] or MARKETS:
        prices = fetch(symbol, limit=0.6)
        c = [prices[d] for d in sorted(prices)]
        r = read(c)
        print(f"{symbol:10}{c[-1]:11.2f}{r['score']:>5}/4{'hausse' if r['signals'][0] else 'baisse':>10}{r['rsi']:5.0f}"
              f"{r['from_high']:14.0%}{r['same'][0]:16.1%}{r['same'][1]:8.0%}{r['any'][0]:10.1%} / {r['any'][1]:.0%}")


if __name__ == '__main__':
    main()
