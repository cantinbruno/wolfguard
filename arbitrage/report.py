"""Summary of the recorded measurements, and the rule that decides whether an engine is worth building."""
import datetime, json
from collections import defaultdict
from measure import DATA

# Rule fixed before looking at the results: with the published fees, one same route must be positive in at least
# 20 separate episodes a day, on at least 3 different days.
EPISODES, DAYS, GAP = 20, 3, 60

def summarise(rows):
    totals, best, episodes, last = defaultdict(int), defaultdict(lambda: -1e9), defaultdict(int), {}
    for row in rows:
        at = datetime.datetime.fromisoformat(row['at'])
        totals['rounds'] += 1
        totals['errors'] += row['errors']
        for key, value in row['counts'].items():
            totals[key] += value
        for key, value in row['best'].items():
            best[key] = max(best[key], value)
        for hit in row['found']:
            if hit['net'] <= 0:
                continue
            route = (hit['kind'], hit['route'])
            # Consecutive observations of one opportunity count once.
            if route not in last or (at - last[route]).total_seconds() > GAP:
                episodes[(route, row['at'][:10])] += 1
            last[route] = at
    good_days = defaultdict(int)
    for (route, _), count in episodes.items():
        if count >= EPISODES:
            good_days[route] += 1
    return {'totals': dict(totals), 'best_eur': dict(best), 'qualifying_routes': [' '.join(r) for r, d in good_days.items() if d >= DAYS]}

def load(files):
    rows = []
    for file in files:
        for line in file.read_text(encoding='utf-8').splitlines():
            try:
                rows.append(json.loads(line))
            except ValueError:
                pass  # a line cut by a shutdown
    return rows

def main():
    files = sorted(DATA.glob('measures-*.jsonl'))
    result = summarise(load(files))
    print(json.dumps({'days': len(files), **result}, indent=2))
    print('VERDICT:', 'build the engine for ' + ', '.join(result['qualifying_routes']) if result['qualifying_routes']
          else 'not enough days yet' if len(files) < DAYS else 'do not build: no route is positive repeatedly')

if __name__ == '__main__':
    main()
