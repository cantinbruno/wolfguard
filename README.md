# WolfGuard

Application web privée : **mémos et procédures**, **coffres chiffrés** et **gestion d'un parc de postes** (scans réseau, antivirus, prise en main à distance).

Tout le projet tient dans un seul schéma, [`schema.png`](schema.png), généré par `python scripts/schemas/build.py` à partir de `scripts/schemas/diagrams.py`.

![Schéma du projet](schema.png)

`docs/` est le site généré pour GitHub Pages : il ne se modifie jamais à la main.

## Si le PC principal est perdu

L'application et les données vivent sur Cloudflare : elles continuent de marcher. Sur ce PC ne restent que trois choses irremplaçables : la clé de signature des agents, la clé des sauvegardes et les sauvegardes. Elles sont protégées par Windows et illisibles ailleurs, d'où la copie de secours.

**Avant (une fois par mois) :** brancher une clé USB, puis `node scripts/secours.mjs export E:\`. Noter le mot de passe ailleurs que sur le PC.

**Après, sur un nouveau PC :**

1. Installer Git, Node.js et Python, puis `git clone` ce dépôt et `npm install` dans `server/`.
2. `node scripts/secours.mjs restore E:\wolfguard-secours-AAAA-MM-JJ.wgs`, puis `node scripts/backup-d1.mjs verify`.
3. `cd server/standalone && npx wrangler@latest login` (compte Cloudflare), puis `node scripts/backup-d1.mjs install` pour la sauvegarde hebdomadaire.
4. Se connecter à GitHub pour pouvoir pousser (`gh auth login`).
5. Si la base Cloudflare elle-même est perdue : `npx wrangler@latest d1 execute wolfguard-db --remote --file <sauvegarde déchiffrée>`.

Sans la clé de signature, les agents installés refusent toute mise à jour : il faudrait les réinstaller un par un.
