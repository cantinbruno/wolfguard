"""Automatic trader, simulation only: trend + risk control, and a small learning model, on daily BTC/ETH.

python marche/robot.py

Every setting below was fixed before the first run. Do not tune them on the results: the past would look better and the future would not.
Buys and sells only (no leverage, no short). A decision uses closes up to yesterday and is filled at yesterday's close.
"""
import math
import sys
from decimal import Decimal

from backtest import fetch

FEE = 0.008        # Kraken Pro entry taker fee, per order
SLIP = 0.001       # spread and slippage, per order
TAX = 0.314        # French flat tax on crypto gains, 2026
START = '2018-01-01'
TARGET_VOL = 0.30  # yearly volatility aimed at: the part invested shrinks when the market shakes
STEP = 0.10        # no order under 10 points of change: fees eat small adjustments
MONTH_STOP = 0.08  # lose 8 % in a calendar month: back to euros until the next one


def vol(closes, days=20):
    r = [closes[i] / closes[i - 1] - 1 for i in range(len(closes) - days, len(closes))]
    m = sum(r) / days
    return math.sqrt(sum((x - m) ** 2 for x in r) / days * 365)


def sma(closes, days):
    return sum(closes[-days:]) / days


def features(c):
    """c: closes up to the decision day (at least 200)."""
    return ([c[-1] / c[-1 - n] - 1 for n in (1, 5, 20, 60)]
            + [c[-1] / sma(c, n) - 1 for n in (50, 200)] + [vol(c)])


def fit(x, y, steps=200, rate=0.3, ridge=0.01):
    """Logistic regression by gradient descent, standard library only. Returns a probability function."""
    n, k = len(x), len(x[0])
    mean = [sum(r[j] for r in x) / n for j in range(k)]
    dev = [math.sqrt(sum((r[j] - mean[j]) ** 2 for r in x) / n) or 1 for j in range(k)]
    scale = lambda r: [1.0] + [(r[j] - mean[j]) / dev[j] for j in range(k)]
    rows = [scale(r) for r in x]
    prob = lambda w, r: 1 / (1 + math.exp(-max(-30, min(30, sum(a * b for a, b in zip(w, r))))))
    w = [0.0] * (k + 1)
    for _ in range(steps):
        errors = [prob(w, r) - t for r, t in zip(rows, y)]
        w = [w[j] - rate * (sum(e * r[j] for e, r in zip(errors, rows)) / n + (ridge * w[j] if j else 0)) for j in range(k + 1)]
    return lambda r: prob(w, scale(r))


def hold(c, state):
    return 1.0


def sma50(c, state):
    return 1.0 if c[-1] > sma(c, 50) else 0.0


def prudent(c, state):
    trend = sum(c[-1] > sma(c, n) for n in (20, 50, 100, 200)) / 4
    return trend * min(1.0, TARGET_VOL / (vol(c) or 1))


def learner(c, state, horizon=10):
    """Retrained every 30 days on the past only: will the price be higher, fees paid, in 10 days?"""
    if state.get('age', 30) >= 30:
        cost = 2 * (FEE + SLIP)
        x, y = [], []
        for t in range(max(200, len(c) - 1100), len(c) - horizon):
            x.append(features(c[:t + 1]))
            y.append(1.0 if c[t + horizon] / c[t] - 1 > cost else 0.0)
        if len(x) < 200:
            return 0.0  # too little history to learn from: stay out
        state['model'], state['age'] = fit(x, y), 0
    state['age'] += 1
    p = state['model'](features(c))
    return min(1.0, TARGET_VOL / (vol(c) or 1)) if p > 0.55 else 0.0


ROBOTS = [('Acheter et ne rien toucher', hold, False), ('Moyenne 50 jours (test en cours)', sma50, False),
          ('Robot prudent', prudent, True), ('Robot IA', learner, True)]


def run(prices, strategy, stop, start=START):
    """Returns [(day, account value)] from 1, and the orders [(day, buy, euros, fee)]."""
    closes = [c for _, c in prices]
    cash, coins = Decimal(1), Decimal(0)
    fee_rate = Decimal(str(FEE)) + Decimal(str(SLIP))
    state, curve, orders = {}, [], []
    month, month_value, stopped = '', Decimal(1), False
    for i in range(201, len(prices)):
        day = prices[i][0]
        if day < start:
            continue
        price = Decimal(str(closes[i - 1]))
        value = cash + coins * price
        if day[:7] != month:
            month, month_value, stopped = day[:7], value, False
        stopped = stopped or (stop and value < month_value * Decimal(str(1 - MONTH_STOP)))
        want = 0.0 if stopped else strategy(closes[max(0, i - 1400):i], state)
        have = float(coins * price / value)
        if abs(want - have) >= STEP or (want == 0 and coins):
            amount = Decimal(str(want)) * value - coins * price  # > 0 buys
            amount = min(amount, cash / (1 + fee_rate))
            fee = abs(amount) * fee_rate
            cash -= amount + fee
            coins = coins + amount / price if want else Decimal(0)
            orders.append((prices[i - 1][0], amount > 0, abs(amount), fee))
        curve.append((day, float(cash + coins * Decimal(str(closes[i])))))
    return curve, orders


def stats(curve):
    months, years, last, peak, drop = {}, {}, 1.0, 1.0, 0.0
    for day, value in curve:
        months.setdefault(day[:7], [last, last])[1] = value
        years.setdefault(day[:4], [last, last])[1] = value
        last, peak = value, max(peak, value)
        drop = max(drop, 1 - value / peak)
    returns = [b / a - 1 for a, b in months.values()]
    net = 1.0
    for a, b in years.values():
        gain = b / a - 1
        net *= 1 + (gain * (1 - TAX) if gain > 0 else gain)  # crypto losses do not carry over to the next year
    count = len(returns)
    return {'final': last, 'net': net, 'per_month': net ** (1 / count) - 1, 'drop': drop, 'worst': min(returns),
            'ten': sum(r >= 0.10 for r in returns) / count, 'up': sum(r > 0 for r in returns) / count}


def combine(curves):
    """Half the money on each market, never rebalanced between them."""
    return [(day, sum(c[i][1] for c in curves) / len(curves)) for i, (day, _) in enumerate(curves[0])]


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    data = [(name, fetch(pair)) for name, pair in (('Bitcoin', 'btceur'), ('Ether', 'etheur'))]
    days = set.intersection(*(set(d for d, _ in prices) for _, prices in data))
    data = [(name, [p for p in prices if p[0] in days]) for name, prices in data]
    last = data[0][1][-1][0]
    month_start = data[0][1][-30][0]
    print('Prix jusqu’au', last, '| frais', FEE, '+ écart', SLIP, '| impôt', TAX)
    for label, first in (('Depuis 2018', '2018-01-01'), ('Depuis 2023', '2023-01-01')):
        real = run(data[0][1], hold, False, first)[0][0][0]
        print('\n' + label + ' (à partir du ' + real + ') : 1 000 € (moitié Bitcoin, moitié Ether)')
        print(f"{'robot':34}{'av. impôt':>9}{'net impôt':>11}{'par mois':>10}{'pire baisse':>13}{'pire mois':>11}{'mois +':>8}{'mois ≥10%':>11}")
        for name, strategy, stop in ROBOTS:
            s = stats(combine([run(prices, strategy, stop, first)[0] for _, prices in data]))
            print(f"{name:34}{1000 * s['final']:9.0f}{1000 * s['net']:11.0f}{s['per_month']:10.2%}{-s['drop']:13.0%}{s['worst']:11.0%}{s['up']:8.0%}{s['ten']:11.0%}")
    print(f'\nDernier mois rejoué, du {month_start} au {last}, 1 000 €')
    for name, strategy, stop in ROBOTS:
        total = fees = 0.0
        lines = []
        for market, prices in data:
            curve, orders = run(prices, strategy, stop, month_start)
            total += 500 * curve[-1][1]
            fees += 500 * float(sum(o[3] for o in orders))
            lines += [f"    {day} {market:8}{'achat' if buy else 'vente':6}{500 * float(amount):8.2f} € frais {500 * float(fee):.2f} €" for day, buy, amount, fee in orders]
        tax = max(0.0, total - 1000) * TAX
        print(f"{name:34}{total:8.2f} €  gain {total - 1000:+8.2f} €  frais {fees:6.2f} €  impôt {tax:6.2f} €")
        if stop:
            print('\n'.join(sorted(lines)) or '    aucun ordre')


if __name__ == '__main__':
    main()
