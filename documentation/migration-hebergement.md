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

## Annexe technique (détail de la préparation)

Ces sections détaillent les mesures et outils de la préparation. Elles décrivent l’état du **28 novembre 2026** ; ce qui parle de « bascule à venir » est désormais fait (voir le haut de la page).


### Mesures de production du 28 novembre 2026

Le relevé authentifié du Worker donne les tailles suivantes, sans écriture dans D1 ou R2 :

| Élément | Mesure |
| --- | --- |
| Base D1, tables et index compris (`meta.size_after`) | 1 114 112 octets (1,0625 Mio) |
| Tables exportables | 32, dont `__appgarden_migrations` ; 346 lignes, plus la ligne de séquence SQLite (33 tables et 347 lignes restaurées au total) |
| R2, tous préfixes | 1 025 objets ; 3 585 612 920 octets (3,59 Go) |
| `snapshots/` | 1 024 objets ; 3 585 527 254 octets |
| `remote/` | Aucun objet |
| `security/` | 1 objet ; 85 666 octets |
| Plus gros objet | 4 335 048 octets |
| Snapshot courant | `vault.version = 1024` ; 3 479 241 octets ; clé exacte conservée dans `vault.object_key` dans l’archive |

Le registre réel `__appgarden_migrations` confirme les 21 migrations de `0000_brainy_jigsaw.sql` à `0020_stiff_purifiers.sql`. Les migrations locales suivantes ne sont pas appliquées. Le schéma réel est exporté avec les lignes ; la restauration ne repose pas sur la réexécution des migrations locales. `_cf_KV` est une table interne réservée de Cloudflare, inaccessible aux requêtes applicatives ; sa définition est inventoriée séparément, et ses données internes ne font pas partie de la sauvegarde applicative.

La base structurée seule est très en dessous des 500 Mo. En revanche, conserver **tout** R2 dans la couche D1 locale demanderait au minimum 4 780 818 568 octets pour l’encodage base64, avant les tables, index et métadonnées : l’historique complet ne tient pas dans une base gratuite. Aucune ancienne copie de production n’a été supprimée. Le snapshot courant seul est petit, mais choisir une politique de conservation pour la destination reste une décision distincte.

Les limites vérifiées sont [500 Mo par base gratuite](https://developers.cloudflare.com/d1/platform/limits/) et [100 000 lignes écrites par jour](https://developers.cloudflare.com/d1/platform/pricing/). Ce dernier quota compte les insertions, modifications et suppressions, ainsi que les écritures d’index ; il ne s’agit pas d’un nombre de requêtes SQL. Les outils Sites disponibles ne donnent pas les métriques historiques du compte Cloudflare géré par Sites. Le volume quotidien réel n’est donc **pas mesuré**, et la compatibilité avec ce quota n’est pas certifiée par cet inventaire. La taille actuelle et le nombre de lignes ne permettent pas de le déduire.

### Outil de sauvegarde chiffrée

Les outils sont dans `scripts/migration-export/` : module temporaire du Worker, client local et protection Windows. Ils n’ajoutent aucune route à `server/` ni au frontend distribué. Une installation temporaire exige le checkout du Site existant, une clé publique de transfert épinglée et une expiration de deux heures. Les requêtes sont signées en RSA-PSS ; chaque réponse est chiffrée en AES-256-GCM et sa clé est enveloppée en RSA-OAEP. La clé de transfert est indépendante des clés existantes de l’application.

Le propriétaire a choisi une sauvegarde liée à son compte Windows, sans mot de passe. L’archive contient sa clé privée de transfert protégée par **DPAPI CurrentUser** ; elle est autonome, mais son ouverture nécessite ce profil Windows et sa protection DPAPI. Les clés originales du serveur restent exclusivement à l’intérieur du contenu chiffré. Le répertoire de sortie est hors dépôt, limité au propriétaire Windows et à SYSTEM. Les fichiers `.enc` sont ignorés par Git et refusés par le contrôle de publication.

Le client conserve le schéma SQL réel (contraintes, index, vues, triggers et colonnes), les lignes et leurs types SQLite exacts, les noms/valeurs des réglages nécessaires au retour arrière, et chaque objet R2 avec sa clé, ses octets, `customMetadata`, `httpMetadata` et les contrôles disponibles. Les entiers 64 bits, TEXT contenant des octets NUL et BLOB ne passent pas par une conversion JavaScript avec perte. D1 est lu dans un seul `batch` transactionnel ; R2 est copié par plages conditionnées à l’ETag, avec comparaison de l’inventaire et de la version du coffre avant/après la copie.

La vérification lit l’archive en flux, contrôle son SHA-256 et celui du clair reconstitué, restaure D1 en mémoire, vérifie l’intégrité et les références étrangères, déchiffre les champs de comptes contrôlés et tous les snapshots. Aucun fichier en clair n’est créé. Le registre des migrations, le rapport de tailles et le rapport de vérification restent à côté de l’archive. Pour revérifier depuis la racine :

```powershell
node scripts/migration-export/backup.mjs verify 'C:/Users/Cantin/AppData/Local/WolfGuardWeb/migration/export-20261128/sauvegarde-2026-11-28T10-56-56-620Z.enc'
```

La sauvegarde a été vérifiée le **28 novembre à 12 h 06, heure de Paris** : 6 382 662 909 octets chiffrés, 33 tables et 347 lignes restaurées, intégrité et références étrangères valides, 2 champs de comptes et les 1 024 snapshots déchiffrés avec succès. Les cinq secrets requis, la clé historique de notification et les réglages MFA sont conservés. La version du coffre est restée à 1024 pendant la copie et les inventaires R2 avant/après correspondent.

SHA-256 du fichier chiffré : `a7833a37b7800300f6a367276fd35d8e5d114242695ba38cf17ed28bd471beaf`. SHA-256 du flux clair vérifié : `ddddc1f918ecbe2dfb681241f1c9e8559139539874a02c7701a4af196e4824a8`. Les valeurs secrètes ne figurent ni dans les rapports ni dans Git.

La route temporaire a été retirée et le source sans export redéployé avec succès sur le même Site. Le contrôle final confirme `GET /api/status` → 200 et les requêtes d’export, y compris signées, → 404. L’environnement est resté à la révision 10. Le commit source Sites final est `f2212db0eb51c0e6c8a40683d56f37fea796b735` ; son contenu est identique à celui d’avant l’export. Cette sauvegarde est un état à une date donnée : elle ne bascule pas l’application et ne dispense pas d’une copie finale contrôlée lors de la migration.

### Accès et secrets à préserver

L’accès Sites est fourni par la connexion de plateforme de la session qui dispose du plugin. Il n’est pas transmis par les fichiers de ce dépôt. Aucune clé SSH ni clé de déploiement Sites réutilisable n’a été récupérée. Un identifiant de projet, une URL ou un jeton d’agent n’est pas un accès administrateur à l’hébergeur.

Les outils de gestion Sites masquent toujours les valeurs des secrets suivants. Leur copie a été obtenue à l’intérieur du Worker, chiffrée pour le destinataire Windows, et vérifiée dans la sauvegarde décrite plus haut. Aucun secret n’a été régénéré.

| Nom | Rôle à conserver |
| --- | --- |
| `AUTH_PEPPER` | Vérification des codes, empreintes et données liées à l’authentification |
| `STORAGE_KEY` | Lecture des données chiffrées du serveur, dont les objets |
| `WORKSPACE_KEY_ENCRYPTION_KEY` | Lecture de l’enveloppe de la clé partagée |
| `ENTRY_LINK_HASH` | Vérification du lien privé existant |
| `BOOTSTRAP_HASH` | Configuration historique d’initialisation ; ne pas réinitialiser l’espace |

Des variables MFA et des clés historiques de notification existent aussi ; conserver leur inventaire et vérifier leur usage dans le source réellement en production avant de les retirer. Le fichier privé `site-access.json` contient la clé du lien frontend, pas les trois secrets de chiffrement et d’authentification du serveur. Sa présence ne prouve pas que les secrets du serveur sont sauvegardés localement.

Pour la migration demandée, les données et secrets nécessaires doivent être transférés directement entre stockages privés ou via la sauvegarde chiffrée. Ne jamais les afficher dans un terminal, une conversation, un rapport public ou Git. Ne pas générer de nouvelles clés pour remplacer des clés manquantes : cela ne permettrait pas de relire les données existantes. Préserver le profil Windows nécessaire à l’ouverture de l’archive DPAPI et les copies privées utiles.

### Données à transférer et validation de restauration

Conserver la totalité de la base réelle : comptes, codes et MFA, droits et groupes, espaces et coffres personnels, agents associés, tâches, journaux et autres tables applicatives, avec leurs colonnes, contraintes et index. Conserver tous les objets du stockage avec leurs clés exactes, octets et métadonnées personnalisées. Les chemins `snapshots/…`, `remote/…` et `security/…` sont documentés ; un inventaire réel de tous les objets reste nécessaire.

Les snapshots sont chiffrés par blocs de 64 Kio avec des métadonnées `format`, `nonce` et `size`. Une copie des seuls octets, sans métadonnées et sans clés d’origine, ne suffit pas. L’export de fiches de l’interface utilisateur est un transfert de contenu ; il ne sauvegarde pas les comptes, la MFA, les droits, les associations des postes ou l’ensemble de la base.

L’aperçu de base proposé par Sites ne fournit que des pages de lignes avec des limites et une projection éventuellement tronquée. Il ne constitue pas un outil de sauvegarde intégrale. Les outils natifs identifiés ne fournissent pas non plus d’export complet R2. La sauvegarde décrite plus haut a utilisé un mécanisme temporaire authentifié, chiffré et révocable dans le source du serveur existant ; cette route a ensuite été retirée.

Préparer la destination et une sauvegarde restaurable avant toute interruption. Organiser une période sans écriture pour la copie finale, comparer les données et objets source/cible, puis tester la restauration et le déchiffrement avant de basculer. Conserver le service existant et un retour arrière jusqu’à validation ; éviter deux bases indépendantes acceptant simultanément des modifications après la bascule.

### Changement d’adresse et postes installés

L’URL actuelle apparaît dans `browser/cloud.js`, `browser/private-entry.js`, `browser/private-entry.html`, `scripts/build-web.mjs` et `agent/agent.mjs`. Le rapport d’inventaire donne les lignes trouvées. Rechercher les autres références avec `rg` avant modification, y compris les politiques CSP et les tests.

Le navigateur, l’entrée privée et la politique `connect-src` doivent accepter la nouvelle API. Préserver le domaine frontend et le lien privé existants.

Les agents sont épinglés à l’origine actuelle. Dans `agent/agent.mjs`, `AgentClient` contrôle l’origine et les identifiants enregistrés comportent un champ `api` qui doit correspondre à cette origine. Remplacer seulement la constante `API` ferait refuser les associations déjà enregistrées. Préparer explicitement la transition de ces identifiants et la distribution de la mise à jour ; ne pas contourner l’authentification des agents ni leur imposer une réassociation sans nécessité démontrée. Les agents refusent aussi les redirections HTTP (`redirect: 'error'`) : une redirection de l’ancien serveur ne suffit pas.

Un hébergement différent doit restituer une IP client fiable. Le contrôle actuel utilise `CF-Connecting-IP`. Sur un serveur directement exposé, ne jamais faire confiance à cet en-tête envoyé par un client ; définir les proxys de confiance ou utiliser l’adresse de connexion avant de conserver les limites par IP.

### Export final avant la bascule

Le test du propriétaire est réussi : 818 fiches et 431 dossiers ont été lus et déchiffrés sur Cloudflare, coffre 1024, puis la session de test a été fermée. Les branches `migration-cadence-15min` et `migration-cutover` restent séparées de `main`. Les compléments de l’export final sont sur `migration-final-export` ; leur publication Git n’autorise aucune fusion ni aucun changement d’adresse.

Pour la copie finale, le Worker Sites reçoit temporairement `scripts/migration-export/maintenance.mjs` en plus de l’export authentifié. Le statut reste disponible par une requête D1 en lecture seule. Les routes applicatives, y compris les lectures dont l’authentification écrit normalement dans D1, sont bloquées. Après l’export, une exception en lecture seule conserve `POST /api/agent/poll` : le jeton est contrôlé par `SELECT` (révocation et génération comprises), puis un résultat sans tâche est renvoyé, sans mise à jour de `last_seen`. C’est nécessaire pour que les anciens agents puissent rechercher et installer la future mise à jour GitHub après sa publication ; leurs autres échanges restent bloqués. Les autres chemins répondent 404 sans atteindre l’ancien routeur. Les données et les secrets restent intacts. Le mode maintenance n’expire pas automatiquement : rouvrir les écritures pendant la préparation de la cible rendrait l’archive finale périmée.

Une nouvelle copie utilise un répertoire privé distinct et une nouvelle clé de **transfert**, sans remplacer les secrets de l’application ni les protections de la première archive :

```powershell
$env:WOLFGUARD_MIGRATION_DIRECTORY = 'C:/Users/Cantin/AppData/Local/WolfGuardWeb/migration/export-final-20261128'
node scripts/migration-export/backup.mjs setup 'C:/Users/Cantin/AppData/Local/WolfGuardWeb/migration/sites-source-20261128/.sites-checkout'
# Installer et déployer l’export temporaire avec la maintenance sur le Site existant.
node scripts/migration-export/backup.mjs backup --final
```

`--final` exige que le statut public confirme la maintenance. Il compare non seulement la version du coffre et tous les objets R2, mais également une empreinte de **toutes les lignes et du schéma applicatif D1**, obtenue par deux lectures transactionnelles au début et à la fin de la copie. Une différence fait échouer l’export sans produire de manifeste valide. La vérification de l’archive exige ensuite cette preuve de stabilité pour une archive déclarée finale.

Après vérification, retirer la route d’export et sa configuration publique, puis redéployer le Worker avec **la maintenance seule**. Garder ce blocage pendant la restauration, le déploiement du Worker Cloudflare de `migration-cutover` et le nouveau test du propriétaire. La fusion et la publication restent soumises à son accord. Les 1 024 snapshots historiques sont conservés dans l’archive complète ; la restauration D1 de destination peut continuer à importer seulement le snapshot courant et les caches publics, comme prévu.

Le reçu opérationnel local `.cache/migration-handoff/final-export-status.json` indique l’état exact de l’opération, l’archive à utiliser, le rapport de vérification et le déploiement Sites. Ne pas traiter un fichier `.enc` encore en cours d’écriture comme une sauvegarde finalisée. En cas d’abandon de la bascule, remettre explicitement la version Sites normale `appgprj_6adf92c01c00819180c9ac557121425f~appgver_29b43570de1081918aa103137b914c48` ; cela permet de reprendre les écritures, mais oblige à refaire un export final avant une nouvelle tentative.

### Copie finale vérifiée le 28 novembre à 14 h 01 (Paris)

L’archive à utiliser pour la restauration finale est :

`C:/Users/Cantin/AppData/Local/WolfGuardWeb/migration/export-final-20261128/sauvegarde-2026-11-28T12-53-13-337Z.enc`

Le rapport privé `verification.json`, dans le même dossier, confirme : **copie finale**, empreinte de la base identique avant/après, version du coffre stable à **1024**, intégrité SQLite et références étrangères valides, **33 tables et 351 lignes** restaurées, **1 025 objets R2** conservés avec leurs clés et métadonnées, **1 024 snapshots** et deux champs de comptes déchiffrés. Les cinq secrets d’origine et les réglages historiques sont présents ; aucun secret applicatif n’a été remplacé. La base occupe 1 122 304 octets ; les objets totalisent 3 585 612 920 octets. Les quatre nouveaux événements depuis la première sauvegarde sont inclus. Les archives et reçus restent liés au même profil Windows DPAPI.

Le fichier chiffré fait **6 382 670 701 octets**. Son SHA-256 est `34dd0b99c4dbe057fd627af2be2b1a5358f4c70baf0e56ff0b3378159cde159f` ; celui du flux clair vérifié est `027e83b9d4a4fd431aa323a416b1662a6fc7a86ac958f4220f324e3741d20216`. L’empreinte de toutes les lignes et du schéma applicatif D1 est `9ca0e0d9d026dd1b46419911f72fe70a46ae8b56af899d05a0f253db68aebc20`.

Sites est en maintenance depuis **13 h 52**. La route d’export a été retirée puis le serveur redéployé avec succès à **14 h 02**, source `312b7315d82b476b272e9d41381a1f04b436e48b`, environnement toujours à la révision 10. La version Sites active est `appgprj_6adf92c01c00819180c9ac557121425f~appgver_0197b37342d48191912766a08d454ea3`, déploiement `appgdep_6b0ad0c8f0d88191b3541ff24524d0d1`. Le statut renvoie `initialized: true, maintenance: true`, l’export signé répond 404, les écritures du coffre, connexions et rapports des agents répondent 503. Le contact sans tâche d’un agent associé est conservé en lecture seule pour ne pas bloquer sa mise à jour automatique après la publication approuvée ; sans jeton, il répond 401.

**La restauration finale dans Cloudflare, le déploiement de `migration-cutover`, le nouveau test du propriétaire et la fusion ne sont pas effectués par cet export.** Garder Sites dans cet état sans écriture pendant ces étapes. `main` reste au commit `dd22aaf0a3166cea90319fff40e5595aeef7b31a` ; les branches de cadence et de bascule restent non fusionnées. Ne pas remettre Sites en écriture tout en utilisant cette archive comme copie finale.

### Test manuel de connexion avant la copie finale

Le site publié pointe toujours vers Sites : s’y connecter ne vérifie pas la nouvelle API. Pour tester la copie Cloudflare depuis ce PC, sans modifier le site ni les agents :

```powershell
node scripts/migration-test/server.mjs
```

Ouvrir le lien local complet affiché, puis saisir le code personnel et un code Authenticator actuel. Le lien contient uniquement une capacité temporaire du test local ; la clé du lien privé existant est lue dans la configuration privée de ce PC sans être affichée. Le serveur écoute exclusivement sur `127.0.0.1`, contrôle Host, Origin et cette capacité, et ne permet aucun choix d’API ou de route arbitraire.

Le test appelle uniquement la nouvelle API : connexion, lecture du snapshot, déchiffrement en mémoire avec les modules habituels, puis déconnexion. Il vérifie qu’Authenticator est actif et affiche les nombres de fiches et de dossiers accessibles. Il n’envoie aucune modification du contenu du coffre. L’authentification et ses journaux habituels écrivent uniquement dans la copie Cloudflare. Les codes, jetons, clés et contenus déchiffrés ne sont ni enregistrés ni renvoyés à la page.

Après réussite, `.cache/migration-handoff/new-api-login-test.json` conserve seulement le résultat, la cible, la date, les nombres de fiches/dossiers, la version du coffre et l’état de fermeture de la session. « Terminer le test local » arrête le serveur ; il expire aussi après une heure. La réussite de ce test doit précéder la copie finale, avec arrêt des écritures sur l’ancienne API et validation des données finales. Le changement d’adresse du site et des agents sera présenté au propriétaire pour validation avant publication.
