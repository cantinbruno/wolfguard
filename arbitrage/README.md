# Arbitrage

Étape 1 : faisabilité. Mesure en lecture seule, sans clé ni argent réel.

```
python test_book.py
python test_report.py
python measure.py --minutes 58
python report.py
```

Python 3, bibliothèque standard uniquement. Frais modifiables dans `fees.json`. Résultats et limites : [ECONOMIC_FEASIBILITY.md](ECONOMIC_FEASIBILITY.md).

À la fin de chaque passage, `measure.py` envoie un résumé (jours, relevés, trajets retenus) dans la base du propriétaire pour la section « Arbitrage » de WolfGuard (`python report.py --publish` le fait à la main). Il faut la connexion wrangler de ce PC.
