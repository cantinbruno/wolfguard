"""Trend following over four markets with euro funds, against simply holding them. Simulation only.

python marche/trend.py

Settings fixed before the first run; do not tune them on the results. Looked at once a month: each market above its
200-day average gets a share that is smaller when it shakes more; the others wait in euros (no interest counted).
Orders are filled at the close of the day after the decision. Tax: flat tax on realised gains, losses carried forward,
everything sold at the end. Fractions of shares assumed.
"""
import datetime, json, math, sys, urllib.request

FUNDS = [('Actions monde', 'CW8.PA'), ('Actions émergentes', 'AEEM.PA'), ('Or', '4GLD.DE'), ('Obligations euro', 'EUNH.DE')]
ORDER_FEE = 1.0     # euros per order (cheap broker)
SPREAD = 0.0005
TAX = 0.314
CAPITAL = 1000.0
MIN_ORDER = 0.05    # no order under 5 % of the account
AVERAGE, VOL = 200, 60


def fetch(symbol, limit=0.25, live=False):
    url = f'https://query1.finance.yahoo.com/v8/finance/chart/{symbol}?period1=0&period2=4000000000&interval=1d'
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'}), timeout=30) as response:
        result = json.load(response)['chart']['result'][0]
    today = datetime.date.today().isoformat()
    prices = {datetime.date.fromtimestamp(t).isoformat(): c
              for t, c in zip(result['timestamp'], result['indicators']['adjclose'][0]['adjclose']) if c}
    if not live:
        prices.pop(today, None)  # unfinished day
    days = sorted(prices)
    assert all(abs(prices[b] / prices[a] - 1) < limit for a, b in zip(days, days[1:])), 'suspicious price: ' + symbol
    return prices


def trend(history):
    """history: one list of closes per market. Returns the share of the account for each."""
    weights = []
    for c in history:
        r = [c[i] / c[i - 1] - 1 for i in range(len(c) - VOL, len(c))]
        m = sum(r) / VOL
        weights.append(1 / (math.sqrt(sum((x - m) ** 2 for x in r) / VOL) or 1))
    total = sum(weights)
    return [w / total if c[-1] > sum(c[-AVERAGE:]) / AVERAGE else 0.0 for w, c in zip(weights, history)]


def world(history):
    return [1.0] + [0.0] * (len(history) - 1)


def equal(history):
    return [1 / len(history)] * len(history)


# (name, shares, rebalanced every month or bought once)
ROBOTS = [('Actions monde, sans rien toucher', world, False), ('Les 4 marchés, sans rien toucher', equal, False),
          ('Robot tendance (4 marchés)', trend, True)]


def run(days, closes, strategy, monthly, start):
    """closes: one list per market, aligned with days. Returns [(day, value after tax if sold that day)] and the orders."""
    n = len(closes)
    cash, units, cost = CAPITAL, [0.0] * n, [0.0] * n
    gains, losses, curve, orders, target, bought = 0.0, 0.0, [], [], None, False
    for i in range(AVERAGE + 1, len(days)):
        if days[i] < start:
            continue
        price = [c[i] for c in closes]
        new_month = days[i][:7] != days[i - 1][:7]
        if target is None or (monthly and new_month):
            target = strategy([c[i - AVERAGE:i] for c in closes])  # up to yesterday
        if not bought or (monthly and new_month):
            bought = True
            value = cash + sum(u * p for u, p in zip(units, price))
            wanted = [t * value for t in target]
            moves = [w - u * p for w, u, p in zip(wanted, units, price)]
            # Sales first: they pay for the purchases.
            for k in sorted(range(n), key=lambda k: moves[k]):
                leaving = target[k] == 0 and units[k] > 0
                # A tiny account: an order smaller than its fee is never sent.
                if not leaving and abs(moves[k]) < max(MIN_ORDER * value, ORDER_FEE) or moves[k] < 0 and units[k] * price[k] <= ORDER_FEE:
                    continue
                if moves[k] < 0:
                    amount = min(-moves[k], units[k] * price[k])
                    part = amount / (units[k] * price[k])
                    gains += amount * (1 - SPREAD) - ORDER_FEE - cost[k] * part
                    cost[k] *= 1 - part
                    units[k] = 0.0 if leaving else units[k] * (1 - part)
                    cash += amount * (1 - SPREAD) - ORDER_FEE
                else:
                    amount = min(moves[k], (cash - ORDER_FEE) / (1 + SPREAD))
                    if amount <= 0:
                        continue
                    spent = amount * (1 + SPREAD) + ORDER_FEE
                    cash -= spent
                    cost[k] += spent
                    units[k] += amount / price[k]
                orders.append((days[i], k, moves[k] > 0, amount))
        value = cash + sum(u * p for u, p in zip(units, price))
        if i + 1 == len(days) or days[i + 1][:4] != days[i][:4]:  # tax of the year
            taxable = max(0.0, gains - losses)
            losses = max(0.0, losses - gains)
            cash -= TAX * taxable
            value -= TAX * taxable
            gains = 0.0
        latent = sum(u * p for u, p in zip(units, price)) - sum(cost) + gains - losses
        curve.append((days[i], value - TAX * max(0.0, latent)))
    return curve, orders


def stats(curve):
    months, last, peak, drop = {}, CAPITAL, CAPITAL, 0.0
    for day, value in curve:
        months.setdefault(day[:7], [last, last])[1] = value
        last, peak = value, max(peak, value)
        drop = max(drop, 1 - value / peak)
    returns = [b / a - 1 for a, b in months.values()]
    return {'final': last, 'per_month': (last / CAPITAL) ** (1 / len(returns)) - 1, 'drop': drop,
            'worst': min(returns), 'up': sum(r > 0 for r in returns) / len(returns)}


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    prices = [fetch(symbol) for _, symbol in FUNDS]
    # A day one exchange was closed keeps its last price.
    first = max(min(p) for p in prices)
    days = sorted(d for d in set().union(*prices) if d >= first)
    closes = []
    for p in prices:
        series, last = [], p[max(d for d in p if d <= first)]
        for d in days:
            last = p.get(d, last)
            series.append(last)
        closes.append(series)
    for start in (days[AVERAGE + 1], '2019-01-01'):
        print(f'\nDepuis le {start} jusqu’au {days[-1]} : {CAPITAL:.0f} €, après frais et impôt')
        print(f"{'stratégie':36}{'à la fin':>10}{'par mois':>10}{'pire baisse':>13}{'pire mois':>11}{'mois +':>8}{'ordres':>8}")
        for name, strategy, monthly in ROBOTS:
            curve, orders = run(days, closes, strategy, monthly, start)
            s = stats(curve)
            print(f"{name:36}{s['final']:10.0f}{s['per_month']:10.2%}{-s['drop']:13.0%}{s['worst']:11.0%}{s['up']:8.0%}{len(orders):8}")
    month = days[-22]
    print(f'\nDernier mois, depuis le {month}')
    for name, strategy, monthly in ROBOTS:
        curve, orders = run(days, closes, strategy, monthly, month)
        print(f'{name:36}{curve[-1][1]:10.2f} €  ({curve[-1][1] - CAPITAL:+.2f} €)')
    print('\nAujourd’hui, le robot garderait :')
    for (name, _), share in zip(FUNDS, trend([c[-AVERAGE:] for c in closes])):
        print(f'    {name:22}{share:5.0%}')


if __name__ == '__main__':
    main()
