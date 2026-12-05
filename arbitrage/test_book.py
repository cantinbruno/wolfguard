from decimal import Decimal as D
from book import cross, gross_spread

L = lambda *rows: [(D(p), D(s)) for p, s in rows]

# Depth is walked level by level and stops where fees eat the spread.
net, spent, quantity = cross(L(('100', '1'), ('101', '1'), ('110', '5')), L(('105', '1.5'), ('103', '10')), D(0), D(0), D(10000))
assert (net, quantity) == (D(8), D(2)), (net, quantity)
assert spent == D(201)
# Fees turn a 50 bp gross spread into no trade.
assert cross(L(('100', '1')), L(('100.5', '1')), D('0.004'), D('0.004'), D(1000)) == (0, 0, 0)
# Capital caps the size, fee included.
net, spent, quantity = cross(L(('100', '10')), L(('110', '10')), D('0.01'), D(0), D(202))
assert (spent, quantity, net) == (D(202), D(2), D(18))
assert gross_spread(L(('100', '1')), L(('101', '1'))) == D(100)
print('PASS: book arithmetic')
