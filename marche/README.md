# Marché

Simulation seulement : aucun ordre, aucune clé, aucun argent.

```
python test_backtest.py
python test_robot.py
python robot.py
python test_trend.py
python trend.py
python test_analyse.py
python analyse.py
python test_rank.py
python rank.py
python rank.py test
python rank.py optimise
python test_watch.py
python watch.py
python watch.py direct
python test_paper.py
python paper.py
python backtest.py
```

`backtest.py` lit l’historique quotidien public (Bitstamp) et teste des règles fixes, frais compris, contre l’achat conservé. Ses résultats sont affichés dans la section « Marché ».

## Argent fictif

`cloud/worker.mjs` (Worker gratuit `wolfguard-marche`, chaque heure) suit la règle « moyenne 50 jours » depuis le 16 décembre 2026. La règle ne change plus. Bilan après 30 jours ; le mois écoulé est aussi rejoué, à part. Déployer : `cd cloud && npx wrangler@latest deploy`. Arrêter : `npx wrangler@latest delete`.

La mesure des écarts entre plateformes est terminée : règle non remplie, voir [ECONOMIC_FEASIBILITY.md](ECONOMIC_FEASIBILITY.md).

## Robot de trading (simulation)

`robot.py` compare, frais, écart et impôt compris : l’achat conservé, la moyenne 50 jours, un robot prudent (tendance sur quatre durées, mise réduite quand le marché s’agite, arrêt à -8 % dans le mois) et un petit modèle appris sur le passé seulement. Réglages fixés avant le premier calcul. Mesure du 22 décembre 2026 : aucun n’approche 10 % par mois (au mieux environ 1 % par mois après impôt, depuis 2018, avec des baisses de 64 %). Le robot prudent limite la casse (-41 %) pour environ 0,5 % par mois. Le modèle appris perd.

`trend.py` applique le suivi de tendance à quatre fonds en euros (actions monde, actions émergentes, or, obligations), frais et impôt compris, avec des prix publics Yahoo. Mesure du 22 décembre 2026, depuis septembre 2011 : le robot fait 0,18 % par mois (pire baisse -10 %), les quatre fonds gardés 0,51 % (-18 %), les actions monde gardées 0,86 % (-29 %). Le robot réduit les chutes mais rapporte nettement moins.

`analyse.py [symbole…]` lit les courbes (tendance, moyennes 50 et 200 jours, MACD, RSI) et compare ce qui a suivi les jours passés au même score avec ce qui suit n’importe quel jour. Mesure du 22 décembre 2026 : le score ne fait pas mieux que le hasard de façon utile.

`rank.py` propose les cinq meilleurs marchés du moment parmi une vingtaine ; `rank.py test` mesure ce que ce classement a valu. Mesure du 22 décembre 2026, depuis 2012, avant impôt : les cinq premiers font 1,48 % par mois (pire baisse -37 %), tous les marchés gardés 1,53 % (-24 %). Le classement ne fait pas mieux, et la liste, faite de noms aujourd’hui grands, rend les deux chiffres trop beaux.

`rank.py optimise` essaie 48 réglages sur 2012-2019 et juge le meilleur sur 2020 et après. Retenu : mouvement sur 9 mois, moyenne 200 jours, 8 marchés. Par mois, avant impôt : 2,53 % contre 1,84 % en gardant tout depuis 2020, mais 1,30 % contre 1,27 % sur 2012-2019 ; la liste, choisie aujourd'hui, embellit tout. Le classement du jour tourne chaque matin sur GitHub (onglet Actions, « Classement des marchés »).

`watch.py` repère ce qui vient de se passer sur chaque courbe (moyennes franchies, RSI, MACD, plus haut, forte variation) et ce qui avait suivi le même événement. Il tourne toutes les 15 minutes sur GitHub, avec le classement (GitHub peut retarder ou sauter un passage).

`paper.py` est un compte **fictif** de 130 € qui suit seul le premier du classement : un marché à la fois, revu chaque mois, 1 € par ordre, arrêt définitif à 90 €. Départ le 23 décembre 2026, rejoué à chaque passage sur GitHub.
