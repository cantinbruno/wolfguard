# Graph Report - cloud  (2026-12-05)

## Corpus Check
- 1 files · ~928 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 1 file(s) not represented in the graph (top: .toml 1)

## Summary
- 14 nodes · 20 edges · 4 communities (3 shown, 1 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `fedf1a07`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- worker.mjs
- evaluate
- scheduled
- chain

## God Nodes (most connected - your core abstractions)
1. `evaluate()` - 5 edges
2. `scheduled()` - 4 edges
3. `chain()` - 3 edges
4. `cross()` - 2 edges
5. `convert()` - 2 edges
6. `fetchBook()` - 2 edges
7. `fee()` - 2 edges
8. `record()` - 2 edges
9. `ASSETS` - 1 edges
10. `CROSSES` - 1 edges

## Surprising Connections (you probably didn't know these)
- `evaluate()` --calls--> `chain()`  [EXTRACTED]
  worker.mjs → worker.mjs  _Bridges community 3 → community 1_
- `scheduled()` --calls--> `evaluate()`  [EXTRACTED]
  worker.mjs → worker.mjs  _Bridges community 1 → community 2_

## Import Cycles
- None detected.

## Communities (4 total, 1 thin omitted)

### Community 0 - "worker.mjs"
Cohesion: 0.33
Nodes (3): ASSETS, CROSSES, VENUES

### Community 1 - "evaluate"
Cohesion: 0.67
Nodes (3): cross(), evaluate(), fee()

### Community 2 - "scheduled"
Cohesion: 0.67
Nodes (3): fetchBook(), record(), scheduled()

## Knowledge Gaps
- **1 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `evaluate()` connect `evaluate` to `worker.mjs`, `scheduled`, `chain`?**
  _High betweenness centrality (0.038) - this node is a cross-community bridge._
- **Why does `scheduled()` connect `scheduled` to `worker.mjs`, `evaluate`?**
  _High betweenness centrality (0.019) - this node is a cross-community bridge._
- **Why does `chain()` connect `chain` to `worker.mjs`, `evaluate`?**
  _High betweenness centrality (0.006) - this node is a cross-community bridge._