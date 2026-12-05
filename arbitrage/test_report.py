from report import summarise
hit = {'kind': 'cross', 'route': 'USDC a>b', 'net': 1.0}
def day(d, count, step):
    return [{'at': f'2026-12-0{d}T{(i*step)//3600:02d}:{(i*step)//60%60:02d}:{(i*step)%60:02d}+00:00', 'errors': 0, 'counts': {}, 'best': {}, 'found': [hit]} for i in range(count)]
# Back-to-back observations are one episode; separate ones on three days qualify the route.
assert summarise(day(1, 50, 15) + day(2, 50, 15) + day(3, 50, 15))['qualifying_routes'] == []
assert summarise(day(1, 25, 120) + day(2, 25, 120) + day(3, 25, 120))['qualifying_routes'] == ['cross USDC a>b']
assert summarise(day(1, 25, 120) + day(2, 25, 120))['qualifying_routes'] == []
print('PASS: verdict rule')
