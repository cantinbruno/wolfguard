# Sécurité

Référence de maintenance, à vérifier dans les sources et les tests. Ce n'est ni un audit indépendant ni une garantie d'absence de faille.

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

- La clé du lien privé n'est jamais publiée : le serveur n'en garde qu'une empreinte. Elle voyage dans le **corps JSON** (champ `entry`), jamais dans un en-tête HTTP.
- Le code est vérifié avec un sel, un secret serveur indépendant et PBKDF2-SHA-256 (100 000 itérations, maximum accepté par les Workers). Un index HMAC retrouve le compte d'après son code.
- Les échecs sont comptés **par adresse IP** (table `login_throttle`), avec une seule vérification à la fois par adresse : une adresse ne bloque pas les autres.
- Une adresse bloquée ou listée par Spamhaus reçoit `404 Adresse inconnue.`, comme une mauvaise URL, y compris sur `/api/entry`.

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

Le polling et les requêtes de fond ne comptent pas comme activité. Un jeton expiré ne se réactive pas. Une coupure réseau pendant `POST /api/touch` conserve la session et réessaie ; un refus du serveur verrouille l'application. Sources : `browser/adapter.js`, `browser/tab-session.js`, `session-policy.mjs`. Test : `tests/session_resume_test.py`.

## Authenticator (MFA)

```mermaid
flowchart LR
  A["Changer de téléphone"] --> B["Code personnel<br>+ ancien OTP ou code de secours"]
  B --> C["Nouvel enrôlement temporaire<br>(l'ancien facteur reste actif)"]
  C --> D{"Confirmation<br>du nouveau code ?"}
  D -- oui --> E["Secret remplacé<br>codes de secours renouvelés<br>anciennes sessions invalidées"]
  D -- "non ou expiré" --> F["Ancien facteur conservé"]
```

TOTP à six chiffres, périodes de 30 s, compteurs consommés de façon atomique, secrets chiffrés. Authenticator est le seul second facteur : Duo et la validation par téléphone sont retirés (routes en `410`, tables supprimées). Les codes de secours sont à usage unique et ne sauvegardent pas les données.

## Chiffrement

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

Les trois secrets serveur sont distincts. Le serveur peut **déchiffrer et filtrer** les espaces partagés : ce n'est pas du chiffrement de bout en bout et il ne faut pas le présenter ainsi. Un code à huit chiffres reste une limite face à des essais hors ligne sur d'anciens fichiers chiffrés avec ce seul code.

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

La clé ne quitte jamais le fragment de l'URL. Quiconque a le lien complet peut lire le secret une fois.

## Frontières à conserver

| Sujet | Règle |
| --- | --- |
| Page | CSP, SRI, nettoyage des contenus riches, aucun CDN. Une seule origine externe joignable : `api.pwnedpasswords.com` (k-anonymat, sur clic). Toute nouvelle origine de `connect-src` se décide et se documente. |
| API | Sans cache, CORS restreint, HSTS `max-age=63072000; includeSubDomains`, validation de taille, profondeur, UTF-8 et types. |
| Agent | Association, jeton et droits effectifs par poste ; modes bureau, terminal et fichiers cloisonnés. |
| Publication | Exclusion des données, secrets, profils personnels, fichiers privés et liens symboliques. |
| Fichiers livrés | SHA-256 contrôle l'intégrité mais ne remplace pas Authenticode. |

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

La liste est livrée en instantané (`threat-seed.mjs`), mise à jour au plus une fois par jour depuis des sources HTTPS fixes (2 Mo et 5 s par source), conservée dans D1, et cesse de bloquer après 72 h sans mise à jour. Les réseaux sont indexés par longueur de préfixe : une vérification coûte environ une microseconde. Les blocages manuels persistent.

## Journal de l'application

Paramètres → **Journal** (administrateurs) : connexions, codes ou OTP incorrects, blocages, sessions fermées, erreurs. Détails chiffrés dans `app_logs`, supprimés après 30 jours. Sources : `journal.mjs`, `retention.mjs`, `app/js/ui/workspace-journal.js`.

## Vérification

Tests de sécurité : `npm run test:security`, `python tests/security_test.py`, `node --test tests/threat-list.test.mjs tests/access.test.mjs`. Dépendances de production du serveur : `npm audit --omit=dev` à refaire avant chaque déploiement. CodeQL analyse le code à chaque push.
