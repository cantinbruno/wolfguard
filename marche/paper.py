"""A virtual 130 € account that trades by itself: the first market of the ranking, one at a time. No real order.

python marche/paper.py

Looked at on the first session of each month: decided on the closes before it, filled at its close. 1 € per order.
Nothing is stored: everything is replayed from START, so a missed run changes nothing. Stops for good at 90 €.
"""
import bisect, sys

from rank import SETTING, load, measure, rank

START, CAPITAL, STOP, FEE, SPREAD = '2026-12-23', 130.0, 90.0, 1.0, 0.0005


def simulate(data, start=START):
    """data: [(name, days, closes)]. Returns the value, the market held and the orders."""
    back, average, _, adjusted = SETTING
    sessions = sorted({d for _, days, _ in data for d in days})
    markets = {name: (days, closes) for name, days, closes in data}
    cash, units, held, orders, value, month, stopped = CAPITAL, 0.0, None, [], CAPITAL, '', False

    def price(name, day):
        days, closes = markets[name]
        return closes[bisect.bisect_right(days, day) - 1]

    for i in range(bisect.bisect_left(sessions, start), len(sessions)):
        day = sessions[i]
        value = cash + (units * price(held, day) if held else 0.0)
        wanted = held
        if value <= STOP:
            stopped, wanted = True, None
        elif not stopped and day[:7] != month:
            month, rows = day[:7], []
            for name, days, closes in data:
                j = bisect.bisect_left(days, day)  # closes before today only
                found = measure(days[:j], closes[:j], sessions[i - 1], back, average)
                if found:
                    rows.append({'name': name, **found})
            best = rank(rows, adjusted)
            wanted = best[0]['name'] if best else None
        if wanted != held:
            if held:
                cash += units * price(held, day) * (1 - SPREAD) - FEE
                orders.append((day, 'vente', held))
                units = 0.0
            if wanted:
                units = (cash - FEE) / (price(wanted, day) * (1 + SPREAD))
                cash = 0.0
                orders.append((day, 'achat', wanted))
            held = wanted
            value = cash + (units * price(held, day) if held else 0.0)
    return {'value': value, 'held': held, 'orders': orders, 'stopped': stopped}


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    data = load()
    assert len(data) > 11, 'too many markets missing'
    result = simulate(data)
    print(f"Compte automatique fictif (départ {CAPITAL:.0f} € le {START}) : {result['value']:.2f} € ({result['value'] - CAPITAL:+.2f} €)")
    print('En ce moment :', result['held'] or ('arrêté à la limite de perte' if result['stopped'] else 'en euros'))
    for day, side, name in result['orders']:
        print(f'    {day} {side} {name}')


if __name__ == '__main__':
    main()
