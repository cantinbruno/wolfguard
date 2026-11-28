# Droits

## La chaîne d'autorisation

Tous les droits viennent de **groupes**. Il n'existe aucun réglage individuel et aucun raccourci de droits ailleurs que dans Paramètres.

```mermaid
flowchart LR
  U["Utilisateur"] --> GM["Groupes métier<br>ex. GG_Equipe_Support"]
  GM --> GI["Groupes d'accès<br>un par section, par niveau et par action"]
  GI --> P["Autorisations<br>lecture, écriture, actions précises"]
  GM -. "un groupe peut en inclure d'autres" .-> GM
```

- Un groupe contient des utilisateurs et d'autres groupes (32 niveaux au plus, cycles refusés). Ses droits s'appliquent à tous les membres, directs ou hérités.
- Les droits se **cumulent** entre appartenances. Un **refus explicite** actif l'emporte sur toute autorisation, même d'un groupe administrateur. Seul le **propriétaire** protégé garde tous les droits.
- Sans groupe pour une section, elle est **invisible**. Les nouveaux comptes n'appartiennent à aucun groupe.
- Ce modèle ne configure ni LDAP ni annuaire externe.

## Les rôles

Dans **Paramètres → Utilisateurs et droits → Droits**, on choisit d'abord un rôle. Un rôle n'est qu'un ensemble prêt à l'emploi de groupes automatiques : le choisir coche exactement ces groupes.

```mermaid
flowchart LR
  I["Invité<br>rien de visible"] --> O["Observateur<br>lecture partout"]
  O --> E["Éditeur<br>écriture partout,<br>utilisateurs en lecture"]
  E --> AD["Administrateur<br>accès complet"]
  PR["Propriétaire<br>protégé, non attribuable"] -.-> AD
```

| Rôle | Groupes cochés |
| --- | --- |
| Invité | aucun groupe automatique |
| Observateur | tous les `GG_Acces_<Section>_lecture` et toutes les sections de postes en lecture |
| Éditeur | tous les `_ecriture`, sauf Utilisateurs en lecture ; sections de postes en écriture |
| Administrateur | `GG_Acces_Application_administrateur` |

Les groupes métier et les groupes d'action précise du compte ne sont jamais modifiés par un changement de rôle. Une combinaison différente s'affiche **Personnalisé** ; le volet « Personnaliser avec les groupes » permet de l'ajuster. Source : `app/js/data/user-roles.js` ; tests `tests/user-roles.test.mjs`, `tests/access_groups_workspace_test.py`.

## Groupes automatiques

```mermaid
flowchart TB
  S["Chaque section ou paramètre"] --> L["GG_Acces_Nom_lecture"]
  S --> W["GG_Acces_Nom_ecriture"]
  X["Chaque action<br>créer, modifier, scanner, terminal…"] --> GA["Groupe d'action<br>(consultation incluse)"]
  AA["GG_Acces_Application_administrateur"] --> TOUT["Accès complet"]
  F["Section de postes<br>créée, renommée, supprimée"] --> FL["Deux groupes lecture et écriture<br>créés, renommés, supprimés avec elle"]
```

Leurs droits sont fixes ; on n'y gère que les membres et les groupes inclus. Un groupe personnalisé règle chaque action en **Selon le niveau**, **Autoriser** ou **Refuser**. Un groupe occupé ne se supprime pas.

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

La section par défaut s'appelle **Sans section**. Supprimer une section replace ses postes dans Sans section ; dupliquer ne copie ni postes ni droits. Déplacer un poste applique les droits de sa nouvelle section et arrête les opérations devenues interdites.

## Coffres personnels

```mermaid
flowchart LR
  C["Coffre-fort"] --> P["Dossier de l'adresse mail du compte<br>ouvert directement, conteneur masqué"]
  P --> X["Isolé, administrateurs compris"]
  V["vault.all"] -. "n'ouvre pas les coffres des autres" .-> X
```

Le serveur filtre la copie remise au navigateur avec une clé liée au compte et à la révision des droits.

## Quand les droits changent

```mermaid
flowchart LR
  M["Modification d'un groupe<br>ou d'une imbrication"] --> T["Même transaction<br>versions des comptes + groupe"]
  T --> R["Sessions et opérations<br>des membres directs et indirects révoquées"]
  T --> J["Journal des droits<br>chiffré, 30 jours"]
```

Un gestionnaire délégué ne peut pas attribuer au-delà de son propre périmètre ni de son échéance, et doit gérer tous les groupes parents concernés. **Accès effectifs d'un utilisateur** affiche autorisations, refus, groupes sources et périmètre des postes.

## Vérifications

`node --test tests/access-groups.test.mjs tests/ad-groups.test.mjs tests/permissions.test.mjs tests/user-roles.test.mjs`, puis `python tests/access_groups_workspace_test.py`, `python tests/permissions_workspace_test.py` et `python tests/security_permissions_test.py`, avec des comptes et postes synthétiques.
