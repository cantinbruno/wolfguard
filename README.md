# WolfGuard

Application web privée : **mémos et procédures**, **coffres chiffrés** et **gestion d'un parc de postes** (scans réseau, antivirus, prise en main à distance).

Le schéma du projet se consulte dans l'application : Paramètres > Schéma.

## Organisation des dossiers

| Dossier | Contenu |
|---|---|
| `app/` | L'application : `css/`, `js/` et, dans `js/views/`, un dossier par section (`scan`, `vault`, `tools`, `library`, `agents`, `site`, `settings`) |
| `browser/` | Adaptation au navigateur : connexion, chiffrement, droits, synchronisation |
| `server/` | L'API Cloudflare et sa base (`drizzle/` pour les migrations) |
| `agent/` | L'agent installé sur les postes Windows |
| `extension/` | L'extension de remplissage |
| `scripts/` | Construction, contrôles, sauvegarde et publication |
| `tests/` | `unit/` (Node), `browser/` (navigateur), `windows/` (agent), `fixtures/` (données et serveurs de test) |
| `docs/` | Le site généré |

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

**Copie sans le PC :** chaque mercredi, GitHub fait aussi une copie chiffrée de la base (artefact gardé 35 jours de l'action « Sauvegarde hebdomadaire »), une fois posés les secrets décrits en tête de `.github/workflows/backup.yml`.

**Une seule fiche à récupérer :** Paramètres > État du service > « Restaurer une fiche » (copies quotidiennes des 7 derniers jours, administrateurs).

Sans la clé de signature, les agents installés refusent toute mise à jour : il faudrait les réinstaller un par un.

## Extension de remplissage

Le dossier `extension/` remplit identifiant et mot de passe depuis le coffre, sans boutique ni compte : dans Chrome ou Edge, ouvrir `chrome://extensions` (ou `edge://extensions`), activer le mode développeur, puis « Charger l'extension non empaquetée » et choisir ce dossier.

WolfGuard doit être ouvert et déverrouillé dans un onglet. Sur la page de connexion d'un site, cliquer sur l'icône de l'extension : seuls les accès dont l'URL correspond au site s'affichent, et le mot de passe n'est lu qu'au clic sur l'un d'eux. Une page en `http://` n'est remplie que depuis un accès enregistré en `http://`, et un accès protégé de bout en bout doit d'abord être ouvert dans WolfGuard.
