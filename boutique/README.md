# Boutique

Vitrine statique (Cloudflare gratuit) : le client clique « Acheter » et paie sur une page Stripe. Aucun serveur, aucune clé, aucun secret dans ce dépôt.

## Mettre en ligne
1. Créer le compte Stripe (identité et IBAN demandés par Stripe), puis un **lien de paiement** par produit (Stripe > Liens de paiement). Description du lien = nom exact du produit : c'est ce qui permet d'importer les ventes dans E-commerce.
2. Remplir `products.json` : `id`, `name`, `price` (TTC), `link` (https://buy.stripe.com/…), `description`, `image` (https), `delivery` (ex. « 7 à 15 jours »), `stock` (false pour « Épuisé »). Pour la page produit, au choix : `images` (liste https), `highlights` (points forts), `faq` (`[{"q": "…", "a": "…"}]`).
3. Créer **sur ce PC seulement** `%LOCALAPPDATA%/WolfGuardWeb/private/boutique-identite.json` : `nom`, `adresse`, `email`, `siret`, `mediateur` (médiateur de la consommation, obligatoire), `telephone` facultatif, `"tva": false` si TVA applicable.
4. `node build.mjs` puis `npx wrangler@latest deploy`.

Les pages Mentions légales, Conditions de vente et Retours sont des modèles générés à partir de l’identité : à relire avant l’ouverture.

Guide pas à pas : [LANCEMENT.md](LANCEMENT.md). Réponses aux clients : [MESSAGES.md](MESSAGES.md).

## Voir le site avant de publier
`node apercu.mjs` construit toutes les pages, brouillons compris, avec un vendeur factice, dans un dossier temporaire.

## Suivre les ventes
Stripe > Paiements > Exporter, puis E-commerce > « Importer les ventes Stripe ».
