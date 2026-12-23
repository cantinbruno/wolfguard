# Lancer la boutique

## 1. Choisir (gratuit)
Thème : vie privée et bureau. Les trois fiches de `products.json` sont des **brouillons** (`"draft": true`) : rien n'est en ligne. Demande, concurrence et fournisseur restent à vérifier.

| Ordre | Produit | Prix envisagé | Achat + port à ne pas dépasser | Vidéo |
|---|---|---|---|---|
| 1 | 2 pochettes anti-relais | 19,90 € | 7,90 € | La voiture ne s'ouvre pas avec la clé dans la pochette |
| 2 | Kit caches webcam + étuis cartes | 19,90 € | 7,90 € | La caméra qu'on ferme d'un geste |
| 3 | Attaches range-câbles | 19,90 € | 7,90 € | Bureau avant / après |

Mots à chercher sur CJdropshipping (entrepôt dans l'UE) : `faraday key pouch`, `webcam cover`, `rfid blocking sleeve`, `cable organizer`. Saisir chaque offre dans E-commerce > « Choisir un produit » ; garder celles notées « À tester ». N'écrire qu'un produit « bloque » un signal qu'après l'avoir vérifié sur l'échantillon.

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
