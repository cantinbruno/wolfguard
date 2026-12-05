# Règles du moteur d'arbitrage

- Ordre des priorités : faisabilité économique, exactitude, sécurité financière, fiabilité, données, performances, automatisation, maintenabilité, interface.
- Simulation uniquement. Aucun ordre réel, aucune clé privée, aucune dépense sans autorisation explicite du propriétaire.
- Dépôt public : aucun secret, aucun solde, aucune donnée personnelle.
- Calculs en `Decimal`. Jamais de carnet croisé, vide ou désynchronisé.
- Aucun résultat inventé ni extrapolé ; toujours indiquer les limites d'une mesure.
- En cas de doute, ne pas trader.
- Hébergement choisi : serveur cloud, offre gratuite sauf accord. Interface : section « Arbitrage » dans WolfGuard (maquettes avant code).

- Exception : `cloud/worker.mjs` calcule en nombres flottants (mesure seulement). Un moteur qui passe des ordres doit utiliser des décimaux exacts.
