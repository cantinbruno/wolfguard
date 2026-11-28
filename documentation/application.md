# Fonctionnement de l'application

Cette page décrit le source du projet. Pour savoir ce qui est réellement publié, vérifier les commits et les déploiements.

## Carte de l'application

```mermaid
flowchart TB
  APP["WolfGuard"] --> MEMO["Mémo<br>dossiers, fiches riches, pièces jointes,<br>modèles, historique des versions"]
  APP --> COF["Coffre-fort<br>accès chiffrés, personnels,<br>robustesse, TOTP, partage, import CSV"]
  APP --> OUT["Outils<br>utilitaires réseau et fichiers"]
  APP --> SEC["Sécurité"]
  APP --> PAR["Paramètres<br>Mon compte, Interface, Utilisateurs,<br>Groupes, Connexions, Journal, Données"]
  SEC --> PARC["Parc de postes<br>état du parc, fiche du poste"]
  SEC --> SCAN["Scans<br>4 parcours et cartographie"]
  SEC --> RAP["Rapports PDF<br>et avis CERT-FR"]
  SEC --> REM["Prise en main<br>bureau, terminal, fichiers"]
  SRCH["Recherche Ctrl+K"] -.-> MEMO
  SRCH -.-> COF
  SRCH -.-> OUT
  SRCH -.-> PAR
```

- Un changement de section garde la vue précédente jusqu'à ce que la suivante soit prête et abandonne les attentes en cours : une réponse lente ne remplace jamais la section active. Une erreur de rendu propose « Réessayer ». Alt + chiffre change de section, y compris depuis les fenêtres d'outils.
- Sécurité conserve le poste choisi pendant l'usage de ses outils. Un clic sur un poste ouvre sa fiche ; clic droit ou appui long pour les options.
- Le Coffre-fort est personnel, administrateurs compris ([Droits](droits.md)).

## Enregistrement partagé

```mermaid
sequenceDiagram
  participant N as Navigateur
  participant A as API
  N->>A: PUT copie chiffrée + version chargée
  alt version inchangée
    A-->>N: enregistré (comparaison atomique)
  else un autre appareil a enregistré
    A-->>N: conflit
    N->>A: recharge la copie récente
    N->>N: fusionne les changements indépendants
    N->>A: réessaie (3 tentatives au total)
  end
```

Deux modifications incompatibles du même contenu restent refusées et le brouillon chiffré est conservé sur l'appareil. « Synchronisé » attend la confirmation distante et l'écriture locale. La synchronisation télécharge et déchiffre hors de la file de stockage : lectures et enregistrements locaux restent disponibles pendant une actualisation lente.

## Coffre-fort

```mermaid
flowchart LR
  F["Fiche d'accès"] --> R["Robustesse<br>estimation en bits"]
  F --> RE["Réutilisation<br>comparée dans le navigateur"]
  F --> PW["Fuites connues<br>k-anonymat, sur clic"]
  F --> T["TOTP<br>code et compte à rebours"]
  F --> SH["Lien à usage unique<br>1 h, 24 h ou 7 j"]
  CSV["Import CSV<br>Bitwarden, KeePass, 1Password,<br>Chrome, Edge, Firefox"] --> F
```

| Fonction | Règle |
| --- | --- |
| Robustesse | Estimation (jeu de caractères, répétitions, suites, mots courants), pas une garantie |
| Fuites | Seuls 5 caractères de l'empreinte SHA-1 sont envoyés à `api.pwnedpasswords.com`, uniquement sur clic |
| TOTP | Clé Base32 ou lien `otpauth://`, SHA-1/256/512, 6 à 8 chiffres, période de 10 à 120 s ; secret chiffré avec la fiche, un secret invalide bloque l'enregistrement |
| Partage | Droit `vault.secrets`, 20 liens actifs au plus par compte, annulable tant qu'il n'est pas ouvert ; schéma dans [Sécurité](securite.md#partage-à-usage-unique) |
| Import CSV | 5 Mo et 5 000 lignes au plus, aperçu sans mot de passe, doublons ignorés, chiffré à l'import ; le fichier n'est pas conservé |
| Affichage | Nom et URL dans la colonne Accès avec copie ; fiche en une colonne (libellé, valeur, actions) |

Sources : `app/js/views/vault*.js`, `app/js/share-crypto.js` ; tests `tests/vault-tools.test.mjs`, `tests/share.test.mjs`, `tests/vault_features_test.py`.

## Mémo

```mermaid
flowchart LR
  FI["Fiche du Mémo"] --> H["Historique (n)<br>10 versions, chiffrées avec la fiche"]
  H --> RS["Restaurer<br>la version remplacée est gardée"]
  MOD["Dossier Modèles<br>6 fiches prêtes à remplir"] --> UT["Utiliser ce modèle<br>crée une fiche ordinaire"]
```

- **Historique** : chaque enregistrement qui change titre, description, contenu ou commandes garde la version précédente. Limites : 10 versions, 200 000 caractères par version, 600 000 par fiche. Restaurer exige le droit de modifier.
- **Modèles** : procédure, compte rendu d'incident, mise en service d'un poste, réunion, fiche équipement, demande de changement. Ajoutés une seule fois ; ce qui est supprimé ou modifié n'est jamais recréé ni écrasé.
- **Tableaux** : fond par cellule, ligne ou tableau, largeur et hauteur par glissement des bordures, enregistrés et annulables.
- **Recherche** (`Ctrl+K` ou `Cmd+K`) : Tout, Mes fiches, Coffre-fort, Outils, Paramètres. Le coffre n'est indexé que par titre, dossier et étiquettes, jamais par identifiant, mot de passe ou note.

## Données : import et export

```mermaid
flowchart LR
  E["Exporter<br>fiches autorisées"] --> C["Fichier chiffré<br>code de transfert à 8 chiffres"]
  C --> I["Importer<br>aperçu et confirmation du nombre de fiches"]
  I --> AJ["Copies ajoutées dans les dossiers importés<br>secrets rechiffrés pour l'espace courant"]
  I -. "fichier abîmé, code faux, droits insuffisants" .-> AN["Opération annulée en entier"]
```

Comptes, paramètres, droits et journaux ne sont ni exportés ni remplacés.

## Sécurité : scans et rapports

```mermaid
flowchart LR
  P["Poste choisi"] --> S["4 scans distincts<br>cibles et réglages séparés"]
  S --> J["Exécution sur l'agent"]
  J --> R["Résultats chiffrés"]
  R --> H["Fiche du poste → Historique"]
  H --> PDF["PDF individuel ou ZIP"]
  R --> CERT["Rapprochement CERT-FR<br>sans envoyer IP ni noms"]
```

- Les écrans de scan servent au lancement, à la progression et à l'arrêt : pas de prévisualisation ni d'export direct. L'état occupé appartient au poste.
- La **cartographie** représente des observations réseau, pas un câblage : noms issus du DNS, hôtes issus de réponses effectives, sauts issus d'un vrai traçage ; jusqu'à 2 048 adresses par relevé. Jamais de nom, de saut ou de liaison inventés.
- Les **rapports** sont en PDF uniquement, depuis l'Historique du poste ; le rapport consolidé du parc se télécharge depuis **État du parc → Exporter en PDF** (A4 paysage : synthèse, postes à surveiller, tous les postes classés par risque).
- **CERT-FR** : correspondance de version, applicabilité à vérifier, produit non identifiable ou absence de résultat sont distingués ; une absence de correspondance ne prouve pas l'absence de vulnérabilité.
- **État du parc** : postes en ligne et hors ligne, protégés et à surveiller, alertes non acquittées, menaces bloquées sur 24 h, agents à mettre à jour ; la protection exige `edr.read`.

La protection du poste (antivirus, quarantaine, journal) est décrite dans [Antivirus](antivirus.md) et [Agents](agents/README.md).

## Apparence et accessibilité

```mermaid
flowchart LR
  AM["Ambiance"] --> D["3 sombres<br>Bleu nuit, Ardoise, Contraste"]
  AM --> CL["Clair<br>inversion de l'interface sombre"]
  AM --> AU["Automatique<br>suit le système en direct"]
  CL --> KEEP["Images, vidéos, bureau distant,<br>feuilles d'édition et de lecture<br>gardent leurs couleurs"]
```

- Clair applique `filter: invert(1) hue-rotate(180deg)` sur `:root` : plus de 1 700 couleurs sont écrites en dur, une variable par couleur n'est pas réaliste. L'impression n'est jamais inversée, l'écran d'entrée reste sombre. Limite : les accents gardent leur teinte mais pas leur luminosité.
- **Police** Inter (licence SIL OFL), embarquée dans `app/vendor/`, aucun service externe ; `size-adjust: 94%` conserve la largeur de l'ancienne police.
- **Accessibilité** : focus clavier toujours visible (`:focus-visible`, 2 px), tailles en `rem` (le réglage de texte du navigateur s'applique), couleurs principales au-dessus du seuil WCAG AA de 4,5:1 ; les couleurs fixées dans certains composants ne sont pas toutes vérifiées.
- Préférences par compte et par appareil : densité, taille de lecture, animations réduites, largeur de navigation.

## Vérifications

`python tests/section_navigation_test.py`, `tests/global_search_test.py`, `tests/theme_test.py`, `tests/memo_history_test.py`, `tests/memo_templates_test.py`, `tests/vault_features_test.py`, `tests/rapport_improvements_test.py`, tous en navigateur sans fenêtre avec des données synthétiques.
