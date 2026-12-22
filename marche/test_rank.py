import datetime

from rank import measure, rank

days = [(datetime.date(2025, 1, 1) + datetime.timedelta(i)).isoformat() for i in range(400)]
rise = [100 + i + (i % 2) for i in range(400)]
fall = [600 - i for i in range(400)]
up, down = measure(days, rise, days[-1]), measure(days, fall, days[-1])
assert up['up'] and up['six'] > 0 and not down['up']
assert rank([down, up]) == [up]
# Too short or out of date: not ranked.
assert measure(days[:100], rise[:100], days[99]) is None and measure(days, rise, '2026-12-31') is None
print('ok')
