# Migration d'hébergement : de Sites à Cloudflare

**État au 28 novembre 2026 : la bascule est faite.** Le site et les agents utilisent l'API Cloudflare (Worker + D1). L'ancien hébergement Sites reste en maintenance, en lecture seule, comme retour arrière provisoire.

```mermaid
flowchart LR
  A["Sauvegarde chiffrée de Sites<br>6,38 Go, clés d'origine conservées"] --> B["Restauration locale vérifiée<br>intégrité, migrations, déchiffrement"]
  B --> C["Copie de test sur Cloudflare<br>Worker + D1"]
  C --> D["Test de connexion du propriétaire<br>code + MFA, 818 fiches lues"]
  D --> E["Rythme des agents : 15 min"]
  E --> F["Maintenance de Sites<br>puis export final"]
  F --> G["Réimport dans une D1 neuve<br>+ nouveau test de connexion"]
  G --> H["Fusion dans main<br>site + agents vers la nouvelle API"]
```

## Ce qui a été décidé

| Contrainte | Conséquence |
| --- | --- |
| Rien de payant, compte Cloudflare gratuit | Worker gratuit + D1 ; **pas de R2** (carte bancaire) |
| Ne jamais régénérer les clés | Les cinq secrets d'origine ont été copiés tels quels, sans jamais être affichés |
| Préserver comptes, droits, associations des agents | Même base restaurée ; les agents gardent leur jeton et changent seulement l'origine de leur identifiant |
| 500 Mo et 100 000 écritures par jour | Un seul snapshot précédent gardé ; images de bureau supprimées dès la fin de session ; agents à 15 minutes |

Le test préalable d'une Worker jetable a montré que l'offre gratuite ne coupe pas les calculs lourds de l'API (PBKDF2, chiffrement de 46 Mo : 45 appels sur 45 réussis).

## Ressources

| Élément | Valeur |
| --- | --- |
| API | `https://wolfguard-api.wgapi-k4x7q2.workers.dev` (Worker `wolfguard-api`) |
| Base | D1 `wolfguard-db`, région WEUR, liaison `DB` (identifiant dans `server/standalone/wrangler.toml`, hors Git) |
| Sauvegardes | `%LOCALAPPDATA%/WolfGuardWeb/migration/` : archives `.enc` liées au compte Windows (DPAPI), **jamais dans Git** |
| Ancienne API | `https://wolfguard-web-cantin.cantin-bruno.chatgpt.site` (Sites, maintenance) |

## Restaurer depuis une sauvegarde

```mermaid
flowchart TD
  A["archive .enc"] --> P["restore.mjs prepare<br>déchiffre en mémoire"]
  P --> D["data.sql<br>schéma réel + lignes"]
  P --> O["objects.sql<br>snapshot courant en blocs"]
  X["Migrations 0021 à 0024"] --> W
  D --> W["wrangler d1 execute --remote --file"]
  O --> W
  A --> S["restore.mjs secrets<br>directement vers wrangler secret bulk"]
  W --> DEP["npx wrangler deploy"]
  S --> DEP
  DEP --> T["node scripts/migration-test/server.mjs<br>test de connexion local"]
```

```powershell
node scripts/migration-restore/restore.mjs prepare <archive.enc> <dossier>
cd server/standalone
npx wrangler d1 execute wolfguard-db --remote --yes --file <dossier>/data.sql
npx wrangler d1 execute wolfguard-db --remote --yes --file <dossier>/migrations.sql
npx wrangler d1 execute wolfguard-db --remote --yes --file <dossier>/objects.sql
npx wrangler deploy
cd ../..
node scripts/migration-restore/restore.mjs secrets <archive.enc> wolfguard-api server/standalone
```

- `prepare` n'importe que le snapshot courant (celui de `vault.object_key`) : les 1 024 anciennes versions (3,59 Go) ne tiendraient pas dans D1. D1 refuse une instruction de plus de 100 Ko, d'où des blocs plus petits et des textes en clair quand c'est possible.
- Les commandes `secrets` envoient les valeurs à `wrangler secret bulk` sans rien écrire ni afficher. `migrations.sql` est la concaténation des migrations 0021 à 0024 sans leurs lignes `--> statement-breakpoint`.
- La production de Sites suivait les migrations 0000 à 0020 ; les tables Duo et notifications y existaient encore (supprimées par 0022).

## Créer une sauvegarde de l'ancien hébergement

L'outil `scripts/migration-export/` installe temporairement une route d'export signée (RSA-PSS), chiffrée (AES-256-GCM, clé enveloppée en RSA-OAEP) et expirant en deux heures dans le source du Site existant, copie la base (en un seul lot transactionnel) et chaque objet avec ses métadonnées, vérifie l'archive (SHA-256, restauration en mémoire, déchiffrement de tous les snapshots) puis retire la route. La clé de transfert est protégée par DPAPI : l'archive ne s'ouvre que depuis le même profil Windows. `node scripts/migration-export/backup.mjs verify <archive>` la revérifie. Le mode maintenance de Sites (lecture seule) garantit une copie finale stable.

## Bascule et retour arrière

```mermaid
sequenceDiagram
  participant O as Propriétaire
  participant S as Sites (ancien)
  participant C as Cloudflare (nouveau)
  participant G as GitHub Pages
  participant A as Agents
  O->>S: fenêtre sans écriture (maintenance)
  O->>C: copie finale réimportée, test de connexion réussi
  O->>G: fusion dans main et push
  G-->>O: site pointant vers la nouvelle API
  A->>G: mise à jour automatique vérifiée toutes les 15 min au plus
  A->>C: identifiant migré une fois, premier contact
```

**Retour arrière** (premières heures seulement) : revenir au commit précédent de `main` renvoie le site vers Sites. Ce qui a été écrit sur Cloudflare depuis la bascule n'y est pas, et un poste déjà migré ne retrouve pas l'ancien serveur tant qu'un agent de l'ancienne adresse n'est pas republié.

## Agents : changement d'origine

```mermaid
flowchart LR
  OLD["Identifiant du poste<br>api = ancien hôte"] --> CC["currentCredential()<br>au démarrage de la nouvelle version"]
  CC --> NEW["api = nouvel hôte<br>même jeton, écrit une seule fois"]
  NEW --> POLL["Contact sur la nouvelle API"]
```

`currentCredential()` (`agent/agent.mjs`) ne réécrit que l'identifiant d'un hôte connu avec un jeton bien formé ; un hôte inconnu, un jeton malformé ou un relais n'est jamais modifié. `agent/install-service.mjs` accepte les deux origines et enregistre la nouvelle. Un poste éteint migre à son prochain démarrage. Test : `tests/agent-credential-move.test.mjs`.

## Reste à surveiller

- Les agents passent « en ligne » à leur premier contact sur la nouvelle API (15 minutes au plus) ; signaler un poste qui reste hors ligne plus d'une demi-heure.
- Le nombre d'écritures D1 par jour n'est pas mesuré : le suivre face à la limite de 100 000.
- Conserver Sites inchangé quelques jours avant de le retirer ; ne rien écrire dessus.
- Le programme Windows de l'agent n'est pas signé (inchangé).
