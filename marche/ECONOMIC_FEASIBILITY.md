# Faisabilité économique

## Verdict provisoire (décembre 2026)

**Aux frais d'entrée supposés, le marché interplateforme simple n'a rien rapporté dans la mesure ci-dessous.** Aucune des 27 000 comparaisons n'était positive après frais. Ne pas engager d'argent réel.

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
- **Non mesuré** : marché triangulaire, ordres « maker ».

## Accès depuis la France (MiCA)

Sources tierces, à confirmer sur le registre ESMA et la liste blanche AMF avant tout compte.

| Plateforme | Situation rapportée |
|---|---|
| Binance | Pas d'agrément MiCA, services arrêtés en France depuis juillet 2026 : **exclue** |
| Kraken, Coinbase, Bitstamp, Bitvavo, OKX (Europe), Bybit EU | Agréées dans un État membre ; passeport vers la France à confirmer pour chacune |

## Frais officiels (lus en décembre 2026)

| Plateforme | Frais d'entrée spot (maker / taker) | Statut |
|---|---|---|
| Kraken Pro | 0,40 % / 0,80 % ; paires de stablecoins 0,20 % / 0,20 % | Lu sur [kraken.com/pro/fees](https://www.kraken.com/pro/fees), sans mention propre à la France |
| Coinbase, Bitvavo | non lus (accès refusé) | à relever dans son compte |
| Bitstamp, OKX Europe, Bybit EU | non lus (page vide ou injoignable) | à relever dans son compte |

`fees.json` garde pour ces cinq plateformes des valeurs de comparatifs tiers, non vérifiées.

## Mesure sur plusieurs jours

La mesure en continu se fait désormais dans le cloud (`cloud/worker.mjs`, un relevé par minute, sans Bitvavo qui refuse les serveurs Cloudflare). La tâche planifiée sur PC a été retirée.

- Interplateforme : BTC, ETH, SOL, XRP, USDC contre EUR, 6 plateformes.
- Triangulaire : EUR, BTC et ETH, SOL ou XRP, dans les deux sens, là où le marché contre BTC existe (Kraken, Coinbase, Bitstamp, OKX, en partie).
- Les trois carnets d'un triangle sont pris avec jusqu'à 5 secondes d'écart : un résultat positif y est moins fiable.

## Règle de décision, fixée avant les résultats

Construire le moteur seulement si, aux frais de `fees.json`, une même route est positive dans au moins 20 épisodes distincts par jour, sur au moins 3 jours. Des observations à moins d'une minute comptent pour un seul épisode.
Avant toute conclusion positive : vérifier les frais de la route retenue dans son propre compte, et compter le rééquilibrage et la latence, absents de la mesure.

## Conclusion de la mesure en continu (5 au 12 décembre 2026)

**Règle non remplie : aucun moteur à construire, aucun argent réel à engager.**

- 11 303 relevés, 6 plateformes, interplateforme et triangulaire.
- Aucun trajet n'a été positif au moins 20 fois par jour pendant 3 jours. Le meilleur (USDC, achat Bybit EU, vente OKX) a dépassé 20 épisodes un seul jour (70 le 5 décembre), puis s'est refermé.
- Du 8 au 12 décembre, tous les trajets sont négatifs après frais, vers -0,2 à -0,3 %.
- Limites : frais vérifiés pour 1 plateforme sur 6, Bitvavo non mesuré, ni latence ni rééquilibrage comptés (résultat optimiste).
- Le Worker de mesure a été supprimé le 15 décembre ; les résultats restent dans la table `marche_summary`.
