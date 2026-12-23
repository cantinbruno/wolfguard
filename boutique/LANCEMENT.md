# Lancer la boutique

## 1. Choisir (gratuit)
Les cinq fiches de `products.json` sont des **brouillons** (`"draft": true`) : rien n'est en ligne. Les prix sont des hypothèses, les produits n'ont pas été étudiés (ni demande, ni concurrence, ni fournisseur).

| Produit | Prix envisagé | Achat + livraison à ne pas dépasser |
|---|---|---|
| Attaches range-câbles | 19,90 € | 7,90 € |
| Support de téléphone | 22,90 € | 9,10 € |
| Tapis de léchage | 19,90 € | 7,90 € |
| Pochettes de valise | 24,90 € | 9,90 € |
| Repose-poignet | 21,90 € | 8,70 € |

(Règle : vendre au moins 2,5 fois le prix d'achat.) Pour chaque produit : chercher le prix chez un fournisseur, regarder les prix des concurrents, le saisir dans E-commerce > « Choisir un produit ». Garder ceux notés « À tester ». Le tapis pour chien touche un animal : demander au fournisseur la composition.

## 2. Vérifier
Commander un exemplaire. Noter le délai réel, les dimensions, la qualité. Faire ses propres photos. Corriger la fiche et les réponses « à confirmer ».

## 3. Ouvrir (démarches à ton nom)
- [ ] Micro-entreprise : formalites.entreprises.gouv.fr (SIRET)
- [ ] Médiateur de la consommation : economie.gouv.fr/mediation-conso
- [ ] Compte Stripe, puis un lien de paiement par produit (description = nom exact du produit ; après paiement, rediriger vers `…/merci.html` ; demander l'adresse de livraison)
- [ ] Fichier d'identité sur le PC (voir README.md)
- [ ] Dans `products.json` : `link`, `image`, `delivery`, puis retirer `"draft": true`
- [ ] `node build.mjs` puis `npx wrangler@latest deploy`
- [ ] Relire mentions, conditions de vente et retours en ligne

## 4. Tester petit
Fixer une somme de publicité qu'on accepte de perdre. Arrêter un produit sans vente une fois cette somme dépensée, ou avec plus d'un remboursement sur dix.
