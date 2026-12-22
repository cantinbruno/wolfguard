from robot import FEE, SLIP, fit, hold, run, stats

prices = [('2020-%02d-%02d' % (1 + i // 28, 1 + i % 28), 100.0) for i in range(230)]
# Flat market: one purchase, its cost is the only loss.
curve, orders = run(prices, hold, False, '2020')
assert len(orders) == 1 and abs(curve[-1][1] - 1 / (1 + FEE + SLIP)) < 1e-9
# The decision is filled at yesterday's close: the last day's jump is earned only by money already in.
jump = prices[:-1] + [(prices[-1][0], 200.0)]
assert run(jump, lambda c, s: 1.0 if c[-1] > 150 else 0.0, False, '2020')[0][-1][1] == 1
assert run(jump, hold, False, '2020')[0][-1][1] > 1.9
# Monthly stop: a 20 % fall sends the account back to euros until the next month.
fall = prices[:205] + [(d, 80.0) for d, _ in prices[205:]]
assert [o[1] for o in run(fall, hold, True, '2020')[1]][:2] == [True, False]
# The model learns an obvious link.
model = fit([[-1.0], [-0.5], [0.5], [1.0]], [0, 0, 1, 1])
assert model([1.0]) > 0.8 and model([-1.0]) < 0.2
# Tax is taken on winning years only.
s = stats([('2020-12-31', 2.0), ('2021-12-31', 1.0)])
assert abs(s['net'] - (1 + 1 * (1 - 0.314)) * 0.5) < 1e-9
print('ok')
