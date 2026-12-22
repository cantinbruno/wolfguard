from analyse import after, average, read, rsi

assert average([1, 2, 3, 4], 2) == [None, 1.5, 2.5, 3.5]
rising = [100 * 1.001 ** i for i in range(300)]
assert rsi(rising)[-1] == 100
r = read(rising)
# Steady rise: in trend and momentum, but overheated.
assert r['signals'][0] and r['signals'][1] and not r['signals'][3] and r['from_high'] == 0
# The last 20 days have no future: they are not counted.
assert after(rising, range(300))[2] == 280
print('ok')
