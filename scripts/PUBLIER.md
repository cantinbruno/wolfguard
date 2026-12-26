# À faire depuis la session Windows qui a les clés

Note écrite le 25 décembre 2026, pour la personne **et pour l'assistant** qui reprend dans cette session.

## Situation
- Tout le code est poussé sur `main`. Les tests GitHub passaient sur le dernier commit de code (`4922f30b`).
- **Rien n'est publié** : `docs/` date du 19 décembre et l'API n'a pas été redéployée.
- La session qui a écrit ce code n'avait ni `%LOCALAPPDATA%\WolfGuardWeb\private\site-access.json` ni connexion wrangler.

## Ce qui attend d'être publié
- Section « Marché » retirée (écran, droit, route `/api/marche`). Le serveur ignore l'ancien droit `marche.read` encore enregistré dans des groupes.
- E-commerce : « À faire aujourd'hui », commandes à traiter, TikTok, impôts et objectif, choix des produits, lien fournisseur.
- Site web : entrée « Boutique » (produits de `boutique/products.json`).

## Publier
1. Dans le dossier du projet : `git pull`.
2. Lancer `scripts\publier.cmd` (double-clic). Il construit le site, lance les tests Node, contrôle la publication, pousse `docs/`, déploie l'API, puis propose de supprimer l'ancien Worker `wolfguard-marche` (répondre `y`).
3. En cas d'arrêt : rien n'est fait après l'étape en échec. Lire le message, corriger la cause, relancer.

Causes possibles : clé absente (mauvaise session), `server\standalone\wrangler.toml` absent, connexion wrangler expirée (`npx.cmd wrangler@latest login`, par le propriétaire), git qui refuse le dossier (`git config --global --add safe.directory D:/myapp`).

Le script n'a jamais tourné en entier. Seul son arrêt quand la clé manque a été essayé.

## Vérifier
- `https://wolfguard.wavetools.fr/build-info.json` et le dépôt montrent un nouveau commit « Publication du site ».
- WolfGuard : plus de section « Marché » ; les blocs E-commerce ci-dessus sont là ; « Site web » a l'entrée « Boutique ».
- Paramètres > État du service : pas d'erreur. Paramètres > Groupes s'ouvre (anciens droits Marché).

## Reste à faire après
- `python scripts/schemas/build.py` (demande Playwright), puis commit et push de `schema.png`.
- « Site web > Boutique » : le jeton GitHub doit avoir « Contents » en écriture sur `wolfguard` aussi. Ce droit permet de modifier le code : jeton limité aux deux dépôts, avec date d'expiration.

## Ne pas faire
- **Ne pas publier la boutique** (`boutique/`) : pas de SIRET, pas de médiateur, produits non vérifiés, pas de liens Stripe. Toutes ses fiches sont en brouillon. Voir `boutique/LANCEMENT.md`.
- Ne jamais modifier `docs/` à la main, ni régénérer la clé de signature des agents.
- Dépôt public : aucun secret, aucune donnée personnelle. Pas de ligne co-auteur ni de mention d'outil d'IA dans les commits.

## Site wavetools.fr : ce qui reste (avec le propriétaire)
Fait le 26 décembre 2026 dans le dépôt `wavetools` : publicité AdSense retirée, balises `Content-Security-Policy` et `referrer`, `security.txt`.

L'audit de domaine signale encore les **en-têtes** `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` et CSP : GitHub Pages ne permet pas d'en envoyer. La voie gratuite est de faire passer le domaine par Cloudflare (proxy) puis d'ajouter une règle « Transform Rules > modifier les en-têtes de réponse » avec :
- `X-Frame-Options: DENY`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Content-Security-Policy: frame-ancestors 'none'`

**Attention, changement de DNS :** recopier d'abord tous les enregistrements de la zone, dont celui de `wolfguard.wavetools.fr` et ceux du courrier. Une erreur coupe le site et WolfGuard. Le faire avec le propriétaire, jamais seul.

**DNSSEC après, pas avant :** s'il y a passage par Cloudflare, activer DNSSEC depuis Cloudflare (puis déclarer la clé chez OVH). L'activer chez OVH puis changer de serveurs DNS rendrait le domaine injoignable. Sans Cloudflare : OVH > Domaines > DNSSEC.
