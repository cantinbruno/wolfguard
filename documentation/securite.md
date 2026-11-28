# Sécurité

Référence de maintenance, à vérifier dans les sources et les tests lors d'un changement. Elle ne constitue ni un audit indépendant ni une garantie d'absence de faille. Le dernier contrôle des dépendances date du 26 novembre 2026 (voir [Revue du 26 novembre 2026](#revue-du-26-novembre-2026)) ; il ne décrit pas les alertes npm ultérieures.

## Entrée et connexion

```mermaid
sequenceDiagram
  participant N as Navigateur
  participant A as API
  N->>A: POST /api/entry (clé du lien privé)
  A-->>N: accepté, sans session de données
  N->>A: POST /api/login (entry + code 8 chiffres + OTP)
  Note over A: essais comptés par adresse IP<br>5 s par échec, 15 min au plus
  A-->>N: jeton de session 256 bits + matériau de l'espace
  N->>A: GET /api/vault (espace chiffré)
  Note over N: déchiffrement dans le navigateur
```

L'ouverture du frontend exige le **lien privé**. La clé de ce lien n'est pas publiée et le serveur n'en conserve qu'une empreinte pour `POST /api/entry`. Cette étape ne délivre pas de session de données : le code personnel (huit chiffres) puis la MFA protègent ensuite les comptes qui l'exigent.

**Vérification du code.** Le serveur vérifie le code avec un sel, un secret indépendant (`AUTH_PEPPER`) et PBKDF2-SHA-256. Les itérations restent à 100 000 : c'est le maximum accepté par Web Crypto dans les Workers Cloudflare, et l'index HMAC `pin_lookup`, qui retrouve le compte d'après son code, rend toute hausse sans effet face à un vol simultané de la base et du secret serveur.

**Limitation des essais.** Les échecs sont comptés **par adresse IP** (empreinte HMAC, table `login_throttle`) : le délai croît de 5 s par échec, plafonné à 15 min, et une seule vérification à la fois tourne par adresse. Une adresse ne peut donc plus bloquer la connexion des autres.

**Clé du lien dans les routes d'avant connexion.** `/api/login`, `/api/setup` et `/api/account/*` exigent en plus la clé du lien privé dans le champ `entry` du **corps JSON** (jamais un en-tête HTTP, voir [Publication](publication.md#ordre-de-déploiement)) : l'adresse de l'API seule ne permet pas d'essayer des codes. Les sessions sont des jetons aléatoires de 256 bits dont l'empreinte est stockée en base.

## Vie d'une session

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Active: connexion code et MFA
  Active: Active<br>chaque activité réelle<br>repousse l'échéance de 4 h
  Active --> Expiree: 4 h sans activité
  Active --> Expiree: 24 h après la connexion
  Active --> Revoquee: verrouillage, changement de code ou de droits
  Expiree --> [*]
  Revoquee --> [*]
```

L'expiration est de **4 heures après la dernière activité réelle**, et au plus **24 heures après la connexion** (colonne `sessions.created_at`, vérifiée par le serveur et par le navigateur). Une nouvelle connexion complète (code et MFA) redémarre ce plafond. Le navigateur suit l'horloge civile et monotone. Le serveur renouvelle l'échéance via `POST /api/touch` avec un âge d'activité valide ; **le polling seul ne renouvelle pas**. Un jeton expiré ne se réactive pas. Verrouillage, révocation, changements de code ou de droits restent applicables.

**Pannes réseau.** Une erreur réseau, un délai dépassé ou une indisponibilité temporaire pendant `POST /api/touch` conserve la session et déclenche une nouvelle tentative automatique ; l'activité non confirmée est renvoyée avec son âge réel. Une réponse qui refuse la session verrouille toujours l'application. Le délai local d'inactivité continue de s'appliquer pendant la coupure.

**Concurrence.** Le serveur valide la durée maximale d'une session par rapport à son activité enregistrée, pas au début de la requête en cours : un renouvellement concurrent ne doit pas faire refuser une lecture déjà commencée ni remplacer son jeton lors d'une connexion simultanée, et les horodatages restent croissants.

Sources : `browser/adapter.js`, `browser/tab-session.js`, `server/lib/wolfguard/core.mjs`, `session-policy.mjs`. Régressions : `tests/session_resume_test.py`, `tests/server.test.mjs`, `tests/users.test.mjs`.

## Authenticator (MFA)

```mermaid
flowchart LR
  A["Changer de téléphone"] --> B["Code personnel<br>+ ancien OTP ou code de secours"]
  B --> C["Nouvel enrôlement temporaire<br>(l'ancien facteur reste actif)"]
  C --> D{"Confirmation<br>du nouveau code ?"}
  D -- oui --> E["Secret remplacé<br>codes de secours renouvelés<br>anciennes sessions invalidées"]
  D -- "non ou expiré" --> F["Ancien facteur conservé"]
```

TOTP utilise six chiffres et des périodes de 30 secondes, avec consommation atomique des compteurs. Les secrets et états en attente sont chiffrés. Les codes de secours sont à usage unique ; ce ne sont pas des sauvegardes des données.

Le **remplacement** exige le code personnel et l'ancien OTP ou un code de secours. Le nouvel enrôlement est temporaire ; l'ancien facteur reste actif jusqu'à confirmation du nouveau. La confirmation remplace le secret, renouvelle les codes de secours et invalide les anciennes sessions ; une annulation ou une expiration laisse l'ancien facteur actif. Source : `server/lib/wolfguard/otp.mjs`.

Authenticator est le **seul** second facteur : Duo et la validation par notification sur téléphone ont été retirés le 27 novembre 2026 (leurs routes répondent `410`, leurs tables sont supprimées par la migration 0022). Dans Mon compte, un seul bloc « Double authentification » réunit le statut MFA, le rappel du code à six chiffres, « Changer de téléphone » et le rappel des codes de secours.

## Données et clés

```mermaid
flowchart TB
  subgraph nav["Navigateur"]
    K["Code personnel<br>PBKDF2 600 000 itérations"] --> KEY["Clé AES-256-GCM<br>non extractible"]
    KEY --> ES["Espace local chiffré"]
  end
  subgraph srv["Serveur"]
    SK["STORAGE_KEY<br>objets par blocs de 64 Kio"]
    WK["WORKSPACE_KEY_ENCRYPTION_KEY<br>enveloppe de la clé partagée"]
    AP["AUTH_PEPPER<br>codes et empreintes HMAC"]
  end
  ES -- "copie chiffrée" --> SK
  SK --> D1[("D1")]
  WK --> D1
```

**Dans le navigateur**, l'espace enregistré est chiffré avec AES-256-GCM ; la dérivation emploie PBKDF2-HMAC-SHA-256 à 600 000 itérations et les clés Web Crypto sont non extractibles. La reprise après un rafraîchissement conserve temporairement une clé non extractible et le jeton du même onglet, jamais le code personnel.

**Sur le serveur**, les objets sont chiffrés par blocs de 64 Kio avec `STORAGE_KEY`. La clé partagée est enveloppée séparément avec `WORKSPACE_KEY_ENCRYPTION_KEY`, qui doit être distincte de `STORAGE_KEY` et d'`AUTH_PEPPER`. Cela réduit les conséquences d'un vol de la base ; **le serveur peut toujours déchiffrer et filtrer les espaces partagés**. Le fonctionnement n'est pas à connaissance nulle ni inaccessible à un hébergeur compromis : ne pas le présenter comme du chiffrement de bout en bout.

Les coffres personnels et le filtrage des documents restent contrôlés côté serveur ([Droits](droits.md)). **Données** permet un transfert de fiches chiffré par AES-GCM/PBKDF2 avec un code de transfert distinct de huit chiffres : seules les fiches exportables sont incluses (le coffre exige aussi la lecture des secrets), l'import crée de nouveaux identifiants et rechiffre les secrets pour l'espace courant sans importer comptes, paramètres, droits ni journaux, et les permissions sont vérifiées sur la mutation complète. Préserver les anciens fichiers et copies techniques nécessaires à la récupération.

Limite connue : le code à huit chiffres reste faible face à des essais **hors ligne** sur d'anciens fichiers chiffrés avec ce seul code. La MFA protège la connexion au serveur, pas ces fichiers. Une session ouverte ou un serveur compromis reste une frontière importante.

## Partage à usage unique

```mermaid
sequenceDiagram
  participant E as Expéditeur
  participant A as API
  participant D as Destinataire
  E->>E: chiffre les champs choisis (clé dans le fragment du lien)
  E->>A: POST /api/share/create (texte chiffré seul)
  E->>D: lien complet (canal sûr)
  D->>A: POST /api/share/open (identifiant 128 bits)
  A-->>D: texte chiffré, supprimé dans la même requête
  D->>D: déchiffre avec la clé du fragment
```

La clé de déchiffrement ne quitte jamais le fragment du lien (jamais envoyé au serveur). L'ouverture lit et supprime le texte chiffré en une seule requête ; un identifiant de 128 bits aléatoires rend les essais inutiles. **Quiconque possède le lien complet peut lire le secret une fois** : l'envoyer par un canal sûr.

## Frontières à conserver

| Sujet | Règle |
| --- | --- |
| Page | CSP, empreintes SRI, nettoyage des contenus riches, aucun CDN. Un seul service externe est joignable en plus de l'API : `api.pwnedpasswords.com` (vérification des fuites par k-anonymat, sur clic). Toute nouvelle origine de `connect-src` se décide et se documente. |
| API | Sans cache, restrictions d'intégration, HSTS `max-age=63072000; includeSubDomains`, CORS limité ; validation des JSON (taille, profondeur, UTF-8, types) ; contrôle des modes et autorisations sur chaque API sensible. |
| Agent | Association, authentification et droits effectifs du poste ; modes bureau, terminal et fichiers cloisonnés. |
| Publication | Exclusion des données, secrets, profils personnels, fichiers privés et liens symboliques. |
| Fichiers livrés | SHA-256 contrôle l'intégrité mais ne remplace pas Authenticode ([Signature Windows](agents/signature-windows.md)). |

## Réputation des IP

```mermaid
flowchart LR
  R["Requête"] --> M{"Blocage manuel ?"}
  M -- oui --> B["404 Adresse inconnue."]
  M -- non --> S{"Réseau dans Spamhaus DROP ?"}
  S -- oui --> B
  S -- non --> OK["Traitement normal"]
  L["Liste Spamhaus<br>IPv4 et IPv6"] -.-> S
```

L'API filtre l'adresse `CF-Connecting-IP` de l'edge, **jamais** un `X-Forwarded-For` fourni par le client. Les blocages manuels et les réseaux [Spamhaus DROP](https://www.spamhaus.org/blocklists/do-not-route-or-peer/) renvoient la même réponse `404 Adresse inconnue.` qu'une mauvaise URL, y compris sur `/api/entry` ; le navigateur de production rejoint alors la même destination introuvable.

Un instantané IPv4/IPv6 avec dates et copyright est livré dans `threat-seed.mjs`. Les mises à jour sont conservées dans D1 (`security/spamhaus-drop-v1.json`). Les requêtes de production vérifient la source chaque jour ; une mise à jour manuelle est limitée à une par heure, sous `access.block`. Les sources sont fixes, en HTTPS, sans redirection, bornées à 2 Mo et 5 secondes par source. Une erreur conserve la dernière liste ; **après 72 h la réputation automatique cesse de bloquer** (les blocages manuels persistent). Ce filtrage protège l'accès à l'API ; ce n'est pas un pare-feu pour les fichiers statiques publics. Les réseaux sont indexés une fois par longueur de préfixe : une vérification coûte environ une microseconde, quel que soit le nombre de réseaux.

Vérifications : `node --test tests/threat-list.test.mjs tests/access.test.mjs` et `python tests/access_workspace_test.py`.

## Journal de l'application

Paramètres → **Journal** (administrateurs uniquement, `GET /api/logs`) liste les connexions, déconnexions, codes ou OTP incorrects, blocages et déblocages d'IP, sessions fermées et erreurs inattendues du serveur. Les détails sont chiffrés en AES-256-GCM dans `app_logs` et supprimés après **30 jours** (`retention.mjs`). Une erreur inattendue renvoie à l'utilisateur un message générique avec une **référence** de 8 caractères, retrouvable dans le journal, sans détail interne. Sources : `journal.mjs`, `app/js/ui/workspace-journal.js`.

## Vérification

WolfGuard intègre ClamAV sur Windows x64 : moteur épinglé et contrôlé par SHA-256, signatures officielles, quarantaine AES-256-GCM avec clé DPAPI, restauration sans écrasement, commandes autorisées poste par poste. La surveillance est réactive et limitée aux dossiers affichés ; elle ne remplace pas la prévention de Defender ([Antivirus](antivirus.md)).

Suites ciblées : [Développement](developpement.md). Elles couvrent permissions, sessions, MFA, stockage et modes distants ; elles ne constituent pas un audit indépendant.

## Revue du 26 novembre 2026

Revue ciblée du code, sans audit indépendant ni test d'intrusion.

| Point contrôlé | Constat | Suite donnée |
| --- | --- | --- |
| Requêtes SQL du serveur | Toutes les valeurs passent par `bind()` ; les fragments concaténés sont des constantes internes | Aucun changement |
| Comparaison des secrets | Empreintes comparées en temps constant, jetons de 256 bits, codes PBKDF2 avec secret serveur | Aucun changement |
| Droits des API utilisateurs, accès et postes | Permission précise par action, puis droits par poste et périmètre du gestionnaire | Aucun changement |
| Dépendances de production du serveur | `npm audit --omit=dev` : 0 vulnérabilité connue | À refaire avant chaque déploiement |
| Contrôles d'IP en double | Jusqu'à cinq vérifications identiques (D1, HMAC, Spamhaus) dans une connexion | Contexte d'adresse calculé une fois par requête ; vérification générale unique, gardée autour de l'émission des sessions |
| En-tête `Retry-After` | Une réponse 401/429 non JSON pouvait faire échouer la réponse entière | Lecture tolérante, seul un entier positif est recopié |
| Tests de prise en main | Quatre tests ne déclaraient pas l'accord distant obligatoire | Alignés sur `remote-consent-v1` |

Compléments : intégration continue GitHub Actions sans la clé réelle du lien (avec `npm audit` des dépendances de production à chaque push), et suppression du gabarit d'interface inutilisé du serveur et de ses 19 dépendances, ce qui réduit la surface d'attaque de la chaîne d'approvisionnement. Résultat à l'époque : 338/338 tests Node et les tests de sécurité, d'accès, de reprise de session et d'entrée privée réussis.

Piste non traitée : `expire()` relit à chaque `agent/poll` les scans actifs et les droits de leurs auteurs (coût proportionnel au nombre de postes, mais nécessaire à la révocation immédiate) ; le rythme de 15 minutes des agents réduit déjà fortement cette charge.
