from watch import events

calm = [100 + (i % 2) for i in range(300)]
found = events(calm + [150])
for name in ('plus haut depuis un an', 'forte hausse du jour'):
    assert found[name][-1] == 300
assert events(calm + [60])['casse sa moyenne 200 jours'][-1] == 300
# Nothing is read from the future: adding a day changes no past event.
assert all([d for d in found[n] if d < 300] == [d for d in events(calm)[n]] for n in events(calm))
print('ok')
