from trend import CAPITAL, ORDER_FEE, SPREAD, TAX, run, trend, world

days = ['2020-%02d-%02d' % (1 + i // 28, 1 + i % 28) for i in range(230)]
flat = [[100.0] * 230]
# Flat market: one purchase, its cost is the only loss.
curve, orders = run(days, flat, world, False, '2020')
assert len(orders) == 1 and abs(curve[-1][1] - (CAPITAL - ORDER_FEE) / (1 + SPREAD)) < 1e-6
# A doubling on the last day is taxed on the gain only.
curve, _ = run(days, [[100.0] * 229 + [200.0]], world, False, '2020')
invested = (CAPITAL - ORDER_FEE) / (1 + SPREAD)
assert abs(curve[-1][1] - (2 * invested - TAX * (2 * invested - CAPITAL))) < 1e-6
# Trend: a falling market gets nothing, the calmer of two rising ones gets more.
rise = [100 + i + (i % 2) for i in range(200)]
wild = [100 + i + 20 * (i % 2) for i in range(200)]
fall = [400 - i for i in range(200)]
calm, shaky, out = trend([rise, wild, fall])
assert out == 0 and calm > shaky > 0 and calm + shaky < 1
print('ok')
