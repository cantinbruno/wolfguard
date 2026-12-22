import datetime

from paper import CAPITAL, FEE, SPREAD, simulate

days = [(datetime.date(2025, 1, 1) + datetime.timedelta(i)).isoformat() for i in range(420)]
rise = [100 + i + (i % 2) for i in range(420)]
fall = [600 - i for i in range(420)]
start = days[400]
result = simulate([('monte', days, rise), ('baisse', days, fall)], start)
# One purchase of the rising market, one euro of fee.
assert result['held'] == 'monte' and len(result['orders']) == 1
assert abs(result['value'] - (CAPITAL - FEE) / (rise[400] * (1 + SPREAD)) * rise[-1]) < 1e-9
# A crash after the purchase: sold at the loss limit, never bought again.
crash = rise[:405] + [rise[404] * 0.5] * 15
result = simulate([('monte', days, crash)], start)
assert result['stopped'] and result['held'] is None and [o[1] for o in result['orders']] == ['achat', 'vente']
# Nothing before the start date.
assert simulate([('monte', days, rise)], '2030-01-01') == {'value': CAPITAL, 'held': None, 'orders': [], 'stopped': False}
print('ok')
