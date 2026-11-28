# Serveur

L'API est un **Worker Cloudflare** (offre gratuite) devant une base **D1**. Le code métier est dans `server/lib/wolfguard/` ; `server/standalone/` ne contient que l'enveloppe du Worker.

## Hébergement actuel

```mermaid
flowchart LR
  F["Site GitHub Pages<br>wolfguard.wavetools.fr"] -- HTTPS --> W["Worker wolfguard-api<br>wolfguard-api.wgapi-k4x7q2.workers.dev"]
  A["Agents"] --> W
  W --> D1[("D1 wolfguard-db<br>région WEUR, liaison DB")]
  W -. "secrets du Worker" .-> S["AUTH_PEPPER, STORAGE_KEY,<br>WORKSPACE_KEY_ENCRYPTION_KEY,<br>ENTRY_LINK_HASH, BOOTSTRAP_HASH, MFA_*"]
  OLD["Ancien hébergement Sites<br>en maintenance, lecture seule<br>(retour arrière provisoire)"]
```

- Le Worker (`server/standalone/worker.mjs`) ne répond qu'à `/api/*` (méthodes GET, POST, PUT, OPTIONS) et renvoie 404 ailleurs. Sa configuration locale, `server/standalone/wrangler.toml`, contient l'identifiant D1 et n'est **pas** dans Git ; le modèle est `wrangler.example.toml`.
- Pas de R2 (il exige une carte bancaire) : les objets chiffrés vivent dans D1.
- L'ancien hébergement Sites reste en maintenance, sans écriture, comme retour arrière. La chaîne qui lui est propre (`server/app/`, `worker/index.ts`, `vite.config.ts`, `.openai/`) reste dans le dépôt tant qu'il existe.

## Modules

```mermaid
flowchart TB
  C["core.mjs<br>entrée, connexion, sessions, snapshots"] --> U["users.mjs, otp.mjs<br>comptes et MFA"]
  C --> P["permissions.mjs, access-groups.mjs,<br>permission-store.mjs<br>droits"]
  C --> WS["workspace-access.mjs, personal-vault.mjs<br>espaces et coffres"]
  C --> AC["access.mjs, threat-list.mjs<br>IP et Spamhaus"]
  C --> AG["agents.mjs, fleet-groups.mjs,<br>presence.mjs<br>postes"]
  AG --> RM["remote.mjs, terminal.mjs, files.mjs,<br>endpoints.mjs<br>outils distants et protection"]
  C --> SH["share.mjs, journal.mjs, retention.mjs"]
  C --> OS["object-store.mjs<br>objets dans D1"]
```

Les modules `*-spec.mjs` définissent les contrats partagés avec les agents. Carte des routes et ordre des contrôles : [Architecture](architecture.md).

## Stockage des objets dans D1

```mermaid
flowchart LR
  PUT["put(clé, octets)"] --> CH["Blocs de 384 Kio en base64<br>écrits sous une révision neuve"]
  CH --> PUB["Lot atomique<br>publie la révision, supprime l'ancienne"]
  GET["get(clé)"] --> RD["Lecture en flux, bloc par bloc<br>le total d'octets doit correspondre"]
  PUB --> PR["Nettoyage<br>1 snapshot précédent gardé,<br>images de bureau supprimées dès la fin de session"]
```

`object-store.mjs` imite le sous-ensemble de R2 utilisé (`get`, `put`, `delete`, `customMetadata`, `httpMetadata`) dans les tables `objects` et `object_chunks` (migration 0024). Un remplacement n'est jamais visible à moitié et un envoi interrompu ne laisse aucun bloc orphelin. Seuls des octets chiffrés et des caches publics y sont stockés. La lecture accepte toute taille de bloc, ce qui permet d'importer une sauvegarde en blocs plus petits.

Limites de l'offre gratuite : **500 Mo par base** et **100 000 lignes écrites par jour**. D'où un seul snapshot précédent conservé (en plus de celui du coffre), et le rythme de 15 minutes des agents. Test : `node --test tests/object-store.test.mjs`.

## Déployer l'API

```mermaid
flowchart LR
  T["Tests et lint<br>npm run lint, tsc, node --test"] --> M["Migration éventuelle<br>wrangler d1 execute --remote --file"]
  M --> D["npx wrangler deploy<br>depuis server/standalone"]
  D --> V["Vérifier /api/status<br>et un test de connexion"]
```

```powershell
cd server
npm ci
npm run lint
npx tsc --noEmit -p .
cd standalone
npx wrangler deploy
```

- Une modification de schéma exige une **migration supplémentaire** (`npx drizzle-kit generate`), appliquée avec `npx wrangler d1 execute wolfguard-db --remote --file <fichier.sql>` (retirer les lignes `--> statement-breakpoint`). Jamais de réécriture d'une migration déjà utilisée.
- Un `git push` ne déploie **pas** l'API : seul le site est publié par GitHub Pages.
- Pour contrôler un déploiement sans identifiants : `node scripts/migration-test/server.mjs` ouvre une page locale qui teste connexion et lecture sur l'API.

## Secrets (noms seulement)

| Nom | Rôle |
| --- | --- |
| `AUTH_PEPPER` | Vérification et identification des codes |
| `STORAGE_KEY` | Chiffrement serveur des objets : indispensable pour relire l'existant |
| `WORKSPACE_KEY_ENCRYPTION_KEY` | Enveloppe indépendante de la clé partagée |
| `ENTRY_LINK_HASH` | Empreinte de la clé du lien privé |
| `BOOTSTRAP_HASH` | Jeton d'initialisation, installation initiale seulement |
| `MFA_*` | Réglages d'exigence de la MFA |

Ne jamais afficher, exporter ni régénérer ces valeurs pendant une tâche ordinaire : de nouvelles clés rendraient les données existantes illisibles. Ne pas initialiser un espace existant une seconde fois. Ils s'installent avec `wrangler secret put` ou `secret bulk`.

## Règles de données

- Les envois d'espace sont immuables : D1 valide la référence et la révision par comparaison atomique, une écriture obsolète est refusée et une erreur d'envoi ne remplace pas la copie validée.
- Les sessions et le filtrage par droits sont décrits dans [Sécurité](securite.md) et [Droits](droits.md).
- Groupes d'accès : `access-groups.mjs` (table chiffrée `access_groups`), routes `users/groups`, écritures à révision commune qui refusent les clients obsolètes ; `fleet_groups` organise les postes et réconcilie ses deux groupes d'accès à chaque changement.
