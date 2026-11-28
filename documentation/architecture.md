# Architecture

## Composants

```mermaid
flowchart LR
  subgraph nav["Navigateur de l'utilisateur"]
    UI["Interface app/ + browser/<br>espace chiffré en AES-256-GCM"]
  end
  subgraph pages["GitHub Pages"]
    Site["docs/ généré<br>wolfguard.wavetools.fr"]
  end
  subgraph cf["Cloudflare, offre gratuite"]
    W["Worker wolfguard-api<br>server/standalone + handleAPI"]
    D1[("D1 wolfguard-db<br>comptes, sessions, postes,<br>objets chiffrés")]
  end
  subgraph parc["Postes du parc"]
    A["Agent<br>Windows, Linux, macOS"]
  end
  Site -- "page d'entrée chiffrée" --> UI
  UI -- "HTTPS + jeton de session" --> W
  A -- "jeton d'agent, 1 contact / 15 min" --> W
  W --- D1
```

| Composant | Où | Sources | Publication |
| --- | --- | --- | --- |
| Site statique | GitHub Pages | `app/`, `browser/` compilés dans `docs/` | `git push origin main` |
| API | Worker Cloudflare, base D1 (sans R2) | `server/` | `npx wrangler deploy` depuis `server/standalone` |
| Agents | Postes Windows, Linux, macOS | `agent/`, archives dans `app/downloads/` | Packaging par `npm run build`, mise à jour autonome |

## Une requête vers l'API

`server/standalone/worker.mjs` ne laisse passer que `/api/*` vers `handleAPI` (`server/lib/wolfguard/core.mjs`) ; tout le reste répond 404.

```mermaid
flowchart TD
  R["Requête /api/…"] --> IP{"1. Adresse IP<br>bloquée ou Spamhaus ?"}
  IP -- oui --> N404["404 Adresse inconnue."]
  IP -- non --> CORS{"2. Origine CORS autorisée ?"}
  CORS -- non --> N403["Refus"]
  CORS -- oui --> CFG{"3. D1 et secrets présents ?"}
  CFG -- non --> E503["503"]
  CFG -- oui --> ROUTE{"4. Quelle route ?"}
  ROUTE -- "entrée, connexion" --> PUB["Clé du lien privé<br>puis code et OTP"]
  ROUTE -- "/api/agent/*" --> AUTHA["Jeton d'agent"]
  ROUTE -- "autres" --> SES{"5. Session valide ?<br>4 h d'inactivité, 24 h au plus,<br>compte actif, MFA, IP"}
  SES -- non --> E401["401"]
  SES -- oui --> DROIT{"6. Droit can() ?<br>puis droits par poste"}
  DROIT -- non --> E403["403"]
  DROIT -- oui --> OK["7. Réponse<br>no-store, CSP, HSTS"]
```

Origines CORS acceptées : `wolfguard.wavetools.fr`, `cantinbruno.github.io` et l'adresse de l'API elle-même. L'IP vient uniquement de `CF-Connecting-IP`. Une erreur inattendue renvoie un message générique avec une référence de 8 caractères, retrouvable dans le journal.

## Routes

| Route | Authentification | Module (`server/lib/wolfguard/`) |
| --- | --- | --- |
| `POST /api/entry`, `GET /api/status` | Clé du lien privé / aucune | `core.mjs` |
| `POST /api/setup`, `/api/login` | Clé du lien privé dans le corps JSON (`entry`), puis code et OTP | `core.mjs`, `users.mjs`, `otp.mjs` |
| `/api/account/*` | Clé du lien privé et ticket d'invitation | `users.mjs` |
| `/api/agent/*` | Jeton d'agent | `agents.mjs`, `remote.mjs`, `endpoints.mjs`, `ai.mjs` |
| `/api/agents*`, `/api/scans*`, `/api/remote/*`, `/api/edr*`, `/api/ai*` | Session + droits par poste | `agents.mjs`, `fleet-groups.mjs`, `remote.mjs`, `terminal.mjs`, `files.mjs`, `endpoints.mjs` |
| `/api/me`, `/api/users*` | Session + `users.*` | `users.mjs`, `access-groups.mjs`, `otp.mjs` |
| `/api/access*` | Session + `access.*` | `access.mjs`, `threat-list.mjs` |
| `GET/PUT /api/vault`, `/api/storage/usage` | Session, projection selon les droits | `core.mjs`, `workspace-access.mjs`, `storage-usage.mjs` |
| `/api/share/create`, `/revoke` | Session + `vault.secrets` | `share.mjs` |
| `/api/share/open` | Aucune (lien à usage unique de 128 bits) | `share.mjs` |
| `/api/logs` | Session administrateur | `journal.mjs` |
| `/api/chat/*`, `/api/touch`, `/api/logout`, `/api/rotation` | Session | `chat-*.mjs`, `core.mjs` |
| `/api/duo/*`, `/api/push/*`, `/api/mfa/phone/*` | Retirées : réponse `410` | `core.mjs` |

## Données

Les migrations sont dans `server/drizzle/` : une par changement, jamais réécrite. Les valeurs sensibles sont chiffrées en AES-256-GCM avec un contexte propre à chaque champ ; les identifiants recherchables sont des empreintes HMAC.

```mermaid
flowchart LR
  D1[("D1")] --> E["Espace et sessions<br>vault, sessions, rotations,<br>login_throttle"]
  D1 --> C["Comptes et MFA<br>users, user_invitations"]
  D1 --> DR["Droits<br>access_groups, fleet_groups,<br>permission_audit"]
  D1 --> RS["Réseau et journal<br>access_connections, access_blocks,<br>app_logs"]
  D1 --> SH["Partage<br>shared_secrets"]
  D1 --> PO["Postes et scans<br>scan_agents, scan_pairings,<br>scan_jobs, scan_intelligence"]
  D1 --> PR["Protection<br>endpoint_states, endpoint_events,<br>endpoint_policies, endpoint_commands"]
  D1 --> RM["Prise en main<br>remote_sessions, remote_inputs,<br>terminal_commands, remote_file_commands"]
  D1 --> IA["IA et discussion<br>ai_jobs, chat_*"]
  D1 --> OB["Objets chiffrés<br>objects, object_chunks"]
```

Les objets chiffrés (copies de l'espace par blocs de 64 Kio, images de bureau temporaires, liste Spamhaus) sont rangés dans D1 par `object-store.mjs` : voir [Serveur](serveur.md#stockage-des-objets-dans-d1).

## Compilation du site

```mermaid
flowchart LR
  S["Sources<br>app/, browser/, agent/,<br>server/lib/wolfguard/permissions.mjs"] --> B["scripts/build-web.mjs"]
  B --> G["docs/<br>bundles, SRI sha384,<br>page d'entrée chiffrée"]
  B --> P["Archives des agents<br>app/downloads/, docs/downloads/"]
  B --> M["Fichiers générés<br>browser/permissions.js,<br>agent-update-command.js"]
```

Le build regroupe les scripts et feuilles de style consécutifs en `app-N.bundle.*` (environ 20 scripts au lieu de 102), refuse deux déclarations globales de même nom, applique une CSP sans `unsafe-inline` ni `unsafe-eval`, calcule les SRI sur du texte normalisé en LF et chiffre le document principal avec la clé du lien privé. Ne jamais modifier `docs/` ni les archives de `downloads/` à la main : modifier les sources puis `npm run build`.

## Où modifier

| Changement | Sources principales |
| --- | --- |
| Navigation, listes, éditeur, paramètres | `app/index.html`, `app/js/views/`, `app/js/ui/`, `app/css/` |
| Liaison avec l'API | `browser/adapter.js`, `browser/cloud.js` |
| Chiffrement et stockage du navigateur | `browser/crypto.js`, `browser/storage.js`, `browser/tab-session.js` |
| Connexion et sessions | `server/lib/wolfguard/core.mjs`, `session-policy.mjs`, `users.mjs`, `otp.mjs` |
| Droits | `permissions.mjs`, `access-groups.mjs`, `permission-store.mjs`, `app/js/data/user-roles.js` |
| Coffres personnels et filtrage | `workspace-access.mjs`, `personal-vault.mjs` |
| Blocage d'IP et Spamhaus | `access.mjs`, `threat-list.mjs`, `threat-seed.mjs` |
| Postes, sections, délais de présence | `agents.mjs`, `agent-access.mjs`, `fleet-groups.mjs`, `presence.mjs` |
| Scans et réseau | `agent/network.mjs`, `agent/topology.mjs`, vues `app/js/views/scan-*` |
| Protection et antivirus | `agent/endpoint*`, `agent/antivirus*`, `endpoints.mjs`, `antivirus-spec.mjs` |
| Bureau, terminal, fichiers | modules `remote*`, `terminal*`, `files*` de `agent/` et du serveur |
| Mise à jour d'un agent | `agent/auto-update.mjs`, `agent/update-command.mjs` |
| Compilation et publication | `scripts/build-web.mjs`, `scripts/package-agent.py`, `scripts/check-publication.mjs` |

Les suffixes `*-spec.mjs` définissent les formats et limites partagés entre l'API et les agents : lire le contrat avant de changer un message.

## Arborescence conservée

Les dossiers de code ne sont pas renommés : GitHub Pages publie `main:/docs`, et le build, les imports, le packaging, les agents installés (mises à jour depuis `docs/downloads/`) et les tests utilisent ces chemins. Un renommage casserait le site public ou les agents déployés sans bénéfice. L'historique Git conserve les fichiers retirés (catalogues inutilisés, validation par téléphone, gabarit d'interface du serveur).
