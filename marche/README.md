# Marché

Simulation seulement : aucun ordre, aucune clé, aucun argent.

```
python test_backtest.py
python backtest.py
```

`backtest.py` lit l’historique quotidien public (Bitstamp) et teste des règles fixes, frais compris, contre l’achat conservé. Ses résultats sont affichés dans la section « Marché ».

La mesure des écarts entre plateformes est terminée : règle non remplie, voir [ECONOMIC_FEASIBILITY.md](ECONOMIC_FEASIBILITY.md).
