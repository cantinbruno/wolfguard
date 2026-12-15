# Marché

Étape 1 : faisabilité. Mesure en lecture seule, sans clé ni argent réel.

```
python test_book.py
python test_report.py
python measure.py --minutes 58
python report.py
```

Python 3, bibliothèque standard uniquement. Frais modifiables dans `fees.json`. Résultats et limites : [ECONOMIC_FEASIBILITY.md](ECONOMIC_FEASIBILITY.md).

## Mesure en continu (cloud)

Terminée et Worker supprimé le 15 décembre 2026 : règle non remplie, voir la conclusion dans ECONOMIC_FEASIBILITY.md. Pour la refaire, avancer la date `UNTIL` de `cloud/worker.mjs` puis redéployer le Worker ci-dessous.

`cloud/worker.mjs` est un Worker Cloudflare gratuit, séparé de l’API : un relevé par minute jusqu’au 12 décembre, même règle que `report.py`, résultat affiché dans la section « Marché » de WolfGuard. Déployer : `cd cloud && npx wrangler@latest deploy`. Arrêter : `npx wrangler@latest delete`. Bitvavo répond « HTTP 429 » aux serveurs Cloudflare : la mesure cloud porte sur 5 plateformes. Les scripts Python restent utilisables à la main.
