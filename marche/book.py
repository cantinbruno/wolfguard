"""Executable profit of buying on one order book and selling on another, from real depth, in exact decimals."""
from decimal import Decimal as D

def cross(asks, bids, buy_fee, sell_fee, max_quote):
    """asks and bids are [(price, size)], best first; fees are fractions. Takes every level pair that stays
    profitable after both fees, within max_quote of capital. Returns (net, spent, quantity)."""
    asks, bids = [list(level) for level in asks], [list(level) for level in bids]
    net = spent = quantity = D(0)
    i = j = 0
    while i < len(asks) and j < len(bids) and spent < max_quote:
        ask, bid = asks[i][0], bids[j][0]
        unit_cost = ask * (1 + buy_fee)
        unit_gain = bid * (1 - sell_fee) - unit_cost
        if unit_gain <= 0:
            break
        size = min(asks[i][1], bids[j][1], (max_quote - spent) / unit_cost)
        net += size * unit_gain
        spent += size * unit_cost
        quantity += size
        asks[i][1] -= size
        bids[j][1] -= size
        if asks[i][1] <= 0:
            i += 1
        if bids[j][1] <= 0:
            j += 1
    return net, spent, quantity

def gross_spread(asks, bids):
    """Best bid of the selling venue over best ask of the buying venue, in basis points, before any cost."""
    return (bids[0][0] / asks[0][0] - 1) * 10000

def convert(amount, levels, fee, buying):
    """Spends amount through one book: quote into base when buying (asks), base into quote when selling (bids).
    The fee is taken from what is received. None when the visible depth cannot absorb the whole amount."""
    out = D(0)
    for price, size in levels:
        take = min(amount, size * price if buying else size)
        out += take / price if buying else take * price
        amount -= take
        if amount <= 0:
            return out * (1 - fee)
    return None

def triangle(capital, first, cross_book, second, fee):
    """EUR -> A -> B -> EUR: first is A/EUR, cross_book is B/A, second is B/EUR. Net in euros, or None."""
    a = convert(capital, first['asks'], fee, True)
    b = a and convert(a, cross_book['asks'], fee, True)
    end = b and convert(b, second['bids'], fee, False)
    return None if end is None else end - capital

def triangle_reverse(capital, first, cross_book, second, fee):
    """EUR -> B -> A -> EUR with the same three books."""
    b = convert(capital, second['asks'], fee, True)
    a = b and convert(b, cross_book['bids'], fee, False)
    end = a and convert(a, first['bids'], fee, False)
    return None if end is None else end - capital
