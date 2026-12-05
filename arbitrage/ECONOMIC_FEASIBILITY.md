# Faisabilité économique

## Verdict provisoire (décembre 2026)

**Aux frais d'entrée supposés, l'arbitrage interplateforme simple n'a rien rapporté dans la mesure ci-dessous.** Aucune des 27 000 comparaisons n'était positive après frais. Ne pas engager d'argent réel.

## Mesure

`python measure.py --minutes 8` : carnets d'ordres publics lus en REST, sans clé ni ordre.

- 180 passages sur 8 minutes, une seule fois, en soirée/nuit : BTC, ETH, SOL, XRP, USDC contre EUR.
- Kraken, Coinbase, Bitstamp, Bitvavo, OKX, Bybit EU. Aucune erreur de lecture.
- 1 000 € par transaction, profondeur réelle (50 niveaux), deux carnets pris à moins d'une seconde.

| Hypothèse de frais preneur | Comparaisons positives | Meilleur gain pour 1 000 € |
|---|---|---|
| Frais d'entrée (`fees.json`) | 0 / 27 000 | 0 € |
| 0,10 % de chaque côté | 452 (1,7 %) | 1,29 € |
| Aucun frais | 7 421 (27 %) | 3,30 € |

Écart brut entre meilleur achat et meilleure vente : médiane -4,4 points de base, 99e centile 23,8, maximum 41,2.
Les meilleurs cas à 0,10 % étaient la même route répétée : USDC, achat Bybit EU, vente OKX (33 points de base). Les observations se suivent : ce ne sont pas 452 occasions distinctes.

## Ce que la mesure ne dit pas

- **Frais non vérifiés** : repris de comparatifs tiers qui se contredisent. À vérifier sur les pages officielles.
- **Optimiste** : ni latence d'exécution, ni exécution partielle, ni rééquilibrage des soldes, ni retraits, ni impôts.
- **Échantillon court** : 8 minutes d'un marché calme. Les périodes agitées peuvent différer.
- **REST et non WebSocket** : des écarts très brefs échappent à la mesure, et seraient pris par des acteurs plus rapides.
- **Non mesuré** : arbitrage triangulaire, ordres « maker ».

## Accès depuis la France (MiCA)

Sources tierces, à confirmer sur le registre ESMA et la liste blanche AMF avant tout compte.

| Plateforme | Situation rapportée |
|---|---|
| Binance | Pas d'agrément MiCA, services arrêtés en France depuis juillet 2026 : **exclue** |
| Kraken, Coinbase, Bitstamp, Bitvavo, OKX (Europe), Bybit EU | Agréées dans un État membre ; passeport vers la France à confirmer pour chacune |

## Suite avant d'investir du temps dans le moteur

1. Vérifier les frais réels et les paliers sur les pages officielles.
2. Mesurer sur plusieurs jours, à différentes heures.
3. Mesurer le triangulaire sur chaque plateforme.
4. Décider : continuer seulement si un écart net positif et répété existe après tous les coûts.
