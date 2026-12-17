# Marché

Simulation seulement : aucun ordre, aucune clé, aucun argent.

```
python test_backtest.py
python backtest.py
```

`backtest.py` lit l’historique quotidien public (Bitstamp) et teste des règles fixes, frais compris, contre l’achat conservé. Ses résultats sont affichés dans la section « Marché ».

## Argent fictif

`cloud/worker.mjs` (Worker gratuit `wolfguard-marche`, chaque heure) suit la règle « moyenne 50 jours » depuis le 16 décembre 2026. La règle ne change plus. Bilan après 30 jours ; le mois écoulé est aussi rejoué, à part. Déployer : `cd cloud && npx wrangler@latest deploy`. Arrêter : `npx wrangler@latest delete`.

La mesure des écarts entre plateformes est terminée : règle non remplie, voir [ECONOMIC_FEASIBILITY.md](ECONOMIC_FEASIBILITY.md).
