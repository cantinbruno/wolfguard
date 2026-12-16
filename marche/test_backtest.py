from backtest import FEE, run

prices = [('2020-01-%02d' % (i + 1), c) for i, c in enumerate([100, 100, 200, 100])]
# Buy and hold: ends where it started, minus the two fees.
assert run(prices, '2020', '2021', None) == {'final': round(1000 * (1 - FEE) ** 2), 'drop': 50, 'orders': 2}
# The signal of the jump (day 3) only counts from day 4: the rise is missed, the fall is not.
assert run(prices, '2020', '2021', (1, 2))['final'] < 500
print('ok')
