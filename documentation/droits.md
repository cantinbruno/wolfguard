# Droits, postes et confidentialité

## La chaîne d'autorisation

```mermaid
flowchart LR
  U["Utilisateur"] --> GM["Groupes métier<br>ex. GG_Equipe_Support"]
  GM --> GI["Groupes d'accès<br>un par section, par niveau et par action"]
  GI --> P["Autorisations<br>lecture, écriture, actions précises"]
  GM -. "un groupe peut en inclure d'autres" .-> GM
```

Les droits suivent la chaîne **utilisateurs → groupes métier → groupes d'accès → autorisations**, inspirée des groupes de sécurité d'Active Directory. Un groupe peut contenir des utilisateurs et d'autres groupes ; ses droits s'appliquent à tous leurs membres, directement ou par imbrication. Les cycles sont refusés côté serveur, avec une profondeur maximale de 32 niveaux. Les noms et identifiants existants sont conservés. Ce modèle concerne les autorisations WolfGuard : il ne configure ni connexion LDAP ni synchronisation d'annuaire externe. Référence du modèle : [Microsoft Learn — Groupes de sécurité Active Directory](https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/manage/understand-security-groups).

Dans **Paramètres → Groupes**, on crée par exemple `GG_Equipe_Support`, on y ajoute ses utilisateurs, puis on l'ouvre dans **Groupes membres et appartenance → Membre de** pour le rattacher aux groupes d'accès nécessaires. Les contrôles sont appliqués par le serveur et par l'interface.

### Cumul, refus et propriétaire

- Les autorisations **se cumulent** entre appartenances directes et héritées.
- Un **refus explicite actif est prioritaire** sur les autorisations des autres groupes, y compris un groupe administrateur. Seul le **propriétaire** protégé conserve tous les droits.
- L'absence d'autorisation laisse l'action interdite : sans groupe pour une section, son niveau est **Invisible**. Les nouveaux comptes n'appartiennent à aucun groupe et ne voient donc aucune section.
- Un groupe personnalisé règle chaque action en **Selon le niveau** (conserve le réglage Lecture/Écriture/Invisible du groupe, ce n'est pas un refus), **Autoriser** ou **Refuser**.
- Les anciennes restrictions de dossiers sont conservées lors du cumul ; un droit de création sur tout le Mémo n'étend pas un droit de modification limité à un dossier.

## Les rôles

```mermaid
flowchart LR
  I["Invité<br>rien de visible"] --> O["Observateur<br>lecture partout"]
  O --> E["Éditeur<br>écriture partout,<br>utilisateurs en lecture"]
  E --> AD["Administrateur<br>accès complet"]
  PR["Propriétaire<br>protégé, non attribuable"] -.-> AD
```

Dans **Paramètres → Utilisateurs et droits → Droits**, chaque compte se règle d'abord par un **rôle**. Un rôle n'est qu'un ensemble prêt à l'emploi de groupes automatiques : le choisir coche exactement ces groupes, puis **Enregistrer les appartenances** l'applique par le même circuit qu'avant (révision des droits, déconnexion des sessions, journal des droits). Aucune modification de l'API n'a été nécessaire : les rôles vivent dans `app/js/data/user-roles.js`.

| Rôle | Groupes cochés |
| --- | --- |
| Invité | aucun groupe automatique : rôle des nouveaux comptes, toutes les sections invisibles |
| Observateur | tous les `GG_Acces_<Section>_lecture` et toutes les sections de postes en lecture |
| Éditeur | tous les `_ecriture`, sauf **Utilisateurs et droits** en lecture ; sections de postes en écriture |
| Administrateur | `GG_Acces_Application_administrateur` : écriture partout, utilisateurs, droits et connexions compris |
| Propriétaire | le compte d'origine, protégé, tous les droits ; ne s'attribue pas à un autre compte |

Les groupes métier et les groupes d'autorisation précise d'un compte ne sont **jamais modifiés** par un changement de rôle. Une combinaison qui ne correspond à aucun rôle s'affiche **Personnalisé** ; le volet « Personnaliser avec les groupes » permet de l'ajuster section par section. Tests : `tests/user-roles.test.mjs` et `tests/access_groups_workspace_test.py`.

## Groupes automatiques

```mermaid
flowchart TB
  S["Chaque section ou paramètre"] --> L["GG_Acces_Nom_lecture"]
  S --> W["GG_Acces_Nom_ecriture"]
  X["Chaque action<br>créer, modifier, scanner, terminal…"] --> GA["Groupe d'action<br>(consultation incluse)"]
  AA["GG_Acces_Application_administrateur"] --> TOUT["Accès complet"]
  F["Section de postes<br>créée, renommée, supprimée"] --> FL["Deux groupes lecture et écriture<br>créés, renommés, supprimés avec elle"]
```

Chaque section ou paramètre possède deux groupes automatiques, `GG_Acces_<Nom>_lecture` et `GG_Acces_<Nom>_ecriture` ; `GG_Acces_Application_administrateur` donne l'accès complet. Chaque **action** possède aussi son groupe automatique (créer, modifier, supprimer, lancer un scan, ouvrir un terminal…) ; la consultation de la section est incluse lorsque la section a un droit de lecture. Les droits de postes demandent en plus la consultation Agents et le périmètre de section de postes approprié. Les groupes automatiques ont des **droits fixes** : on gère uniquement leurs utilisateurs membres et leurs groupes inclus.

La gestion des comptes distingue création/invitation, modification, activation/désactivation, suppression, réinitialisation du code, réinitialisation de la MFA, déconnexion et gestion des groupes et droits. La gestion des connexions distingue consultation, déconnexion, blocage et déblocage d'IP. Les anciens droits « Administrer » conservent les opérations qu'ils autorisaient. Les scans contrôlent séparément lancement, arrêt et suppression ; les sessions distantes contrôlent leur mode exact : Bureau, Terminal ou Fichiers.

### Migration depuis les anciens droits individuels

Le premier chargement des paramètres par le propriétaire a préparé les groupes de toutes les sections existantes et repris les anciennes politiques dans des groupes `GG_Acces_conserve` équivalents ; les politiques différentes restent séparées, restrictions héritées et dates de fin comprises. Les anciens champs individuels ne servent plus que de source de migration : ils sont ignorés par le calcul des droits et toute modification individuelle est refusée. Un groupe personnalisé occupé ne peut pas être supprimé ; un groupe ne se supprime qu'après retrait de ses membres et de ses appartenances.

## Accès effectifs et liste des groupes

**Accès effectifs d'un utilisateur** affiche les autorisations accordées, les refus explicites, leurs groupes sources et le périmètre des postes ; les membres directs et ceux issus de groupes inclus y sont distingués, et la fiche Utilisateurs montre les groupes hérités sans en faire des affectations directes.

- **Utilisateurs** : recherche de groupes par nom ou autorisation, filtre des groupes déjà attribués, compteur des appartenances, bouton **Enregistrer les appartenances** (application groupée), droits effectifs par section avec leurs changements en attente. Les changements en attente sont conservés entre Groupes et Compte et demandent confirmation avant abandon.
- **Groupes** : quatre rubriques (Membres, Groupes liés, Autorisations, Vérifier un accès) ; chaque sélecteur a une recherche. La liste affiche par défaut les **groupes métier** ; les groupes automatiques sont rangés en catégories avancées (administrateurs, droits par section, droits des postes, droits par action) avec un compteur. Une création ou duplication revient sur les groupes métier.
- **Connexions** et **Blocage** : deux onglets distincts, mêmes permissions `access.*`.

## Sections de postes

```mermaid
flowchart LR
  U["Compte"] --> G1["Groupe de l'outil<br>ex. scan, terminal"]
  U --> G2["Groupe de la section de postes<br>ex. Serveurs en écriture"]
  G1 --> OK{"Les deux<br>au niveau requis ?"}
  G2 --> OK
  OK -- oui --> A["Action sur le poste"]
  OK -- non --> R["Refusé"]
```

Une **section de postes** organise les machines (Atelier, Bureau, Serveurs…) et crée automatiquement ses groupes `_lecture` et `_ecriture`. Pour utiliser un outil sur une section, le compte cumule le groupe de l'outil et celui de la section au niveau nécessaire. Une nouvelle section naît sans membre : elle est invisible par défaut. Dans Sécurité, créer, renommer, dupliquer, supprimer et déplacer des postes concerne les sections ; la section par défaut s'appelle **Sans section** et les nouveaux postes y arrivent. Dupliquer ne copie ni postes ni droits ; supprimer une section supprime ses deux groupes, retire ces appartenances, révoque les sessions concernées et replace ses postes dans Sans section. Déplacer un poste applique les droits de sa nouvelle section et arrête les opérations devenues interdites.

Les autorisations se règlent **uniquement** dans Paramètres → Groupes : le tableau des postes et les en-têtes de section ne proposent aucun raccourci vers les droits. Les contrôles serveur couvrent l'inventaire, les scans et historiques, l'EDR, le bureau, le terminal et les fichiers. Les noms techniques `fleet_groups` et `groupLevels` restent compatibles avec le stockage existant ; la table `access_groups` reste la source unique des groupes d'accès.

## Coffres personnels et partage

```mermaid
flowchart LR
  C["Coffre-fort"] --> P["Dossier de l'adresse mail du compte<br>ouvert directement, conteneur masqué"]
  P --> X["Isolé, administrateurs compris"]
  V["vault.all"] -. "n'ouvre pas les coffres des autres" .-> X
```

Les coffres sont personnels, administrateurs compris. Ouvrir le Coffre-fort sélectionne directement le dossier de l'adresse mail du compte ; revenir à la racine conserve ce dossier personnel. Le conteneur technique portant l'adresse mail reste dans les données mais n'apparaît ni dans l'arborescence, ni dans le titre, ni dans les chemins ou listes de dossiers : ses enfants sont affichés au premier niveau, et le choix **Racine** des formulaires et des déplacements désigne ce coffre personnel (son identifiant reste le parent). Le serveur filtre la copie remise au navigateur avec une clé liée au compte et à la révision des droits ; les écritures préservent les données invisibles et contrôlent les conflits de version. Supprimer un compte retire son coffre de la copie courante ; les copies techniques de récupération déjà présentes ne sont pas à effacer lors d'une réorganisation.

Vérification du résultat visible : `python tests/personal_vault_navigation_test.py` (propriétaire et utilisateur classique, titres, chemins, recherche, formulaires, déplacements, rechargement, largeurs 1440, 390 et 320 px).

## Quand les droits changent

```mermaid
flowchart LR
  M["Modification d'un groupe<br>ou d'une imbrication"] --> T["Même transaction<br>versions des comptes + groupe"]
  T --> R["Sessions et opérations<br>des membres directs et indirects révoquées"]
  T --> J["Journal des droits<br>chiffré, 30 jours"]
```

Tout changement de droit ou d'imbrication révoque les sessions et opérations des membres, y compris indirects, dans la même transaction de révision. Modifier les droits d'un groupe révoque tous ses membres ; déplacer un membre ne touche que lui. Un **gestionnaire délégué** ne peut pas attribuer de droits au-delà de son propre périmètre ni de son échéance, et doit pouvoir gérer les droits de tous les groupes parents concernés : un groupe vide inclus dans un groupe privilégié ne contourne pas cette règle.

Le **journal des droits** (bouton dans Groupes) est chiffré et conserve l'auteur, les changements et leurs membres, pendant **30 jours par date**, sans plafond de 2 000 événements qui raccourcirait cette durée. La purge intervient après authentification et contrôle du droit de gestion, au plus une fois par heure et par instance de base ; la liste affichée des 100 événements récents ne supprime pas les autres.

## Sessions

Une session expire après **4 heures d'inactivité** et au plus 24 heures après la connexion ; les changements de droits, verrouillages et révocations peuvent la terminer plus tôt ([Sécurité](securite.md)). Les données déjà consultées ou exportées ne peuvent pas être effacées à distance : les permissions protègent les réponses et opérations suivantes du serveur. Les anciennes politiques restent lisibles sans élargissement de droits.

## Vérifications

`node --test tests/access-groups.test.mjs tests/ad-groups.test.mjs tests/permissions.test.mjs tests/access.test.mjs tests/users.test.mjs tests/user-roles.test.mjs`, puis `python tests/access_groups_workspace_test.py`, `tests/permissions_workspace_test.py`, `tests/security_permissions_test.py` et `tests/fleet_groups_test.py` (nomenclature, création automatique, absence de raccourci, glisser-déposer, petits écrans). Les fixtures utilisent des comptes, machines et annuaires de groupes synthétiques, dans un navigateur sans fenêtre.
