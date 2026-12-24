# À faire depuis la session Windows qui a les clés

## En un double-clic
1. Ouvrir le dossier du projet et lancer une fois `git pull` si `scripts\publier.cmd` n'y est pas.
2. Double-cliquer sur `scripts\publier.cmd`. Il récupère le code, construit et teste le site, le publie, met à jour le serveur et propose de supprimer l'ancien robot Marché (répondre `y`).
3. En cas d'arrêt, copier le message affiché.

## Vérifier ensuite
- Ouvrir WolfGuard : la section « Marché » a disparu.
- Section E-commerce : « Commandes à traiter », « Ce mois-ci », « Choisir un produit » et le bouton « + Fournisseur » sont là.
- Paramètres > État du service : pas d'erreur.

## Facultatif
- Schéma : `python scripts/schemas/build.py`, puis commit et push de `schema.png`.

## Pas inclus : la boutique
Elle attend un SIRET, un médiateur, des produits vérifiés et leurs liens Stripe. Voir `boutique/LANCEMENT.md`.
