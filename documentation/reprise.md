# Reprendre le projet

Page à lire au début d'une tâche : elle réunit les règles de travail du dépôt.

```mermaid
flowchart TD
  A["1. Lire décisions et architecture"] --> B["2. git status, git diff, git log -5"]
  B --> C["3. Repérer ce qui est déjà modifié<br>ne pas l'écraser ni le commiter sans rapport"]
  C --> D["4. Chercher avec rg, lire le nécessaire"]
  D --> E["5. Changement ciblé + tests adaptés"]
  E --> F["6. Fin de tâche : doc, build, tests,<br>commit sélectif, git push origin main"]
  F --> G["7. Vérifier GitHub Actions avant d'annoncer"]
```

Des modifications en attente ne sont pas un motif pour s'arrêter : utiliser au besoin un worktree temporaire dans `.cache/`. Jamais `git reset --hard`, `git clean -fd` ni un ajout global pour les résoudre.

## Première lecture (détail)

1. Lire [les décisions](decisions.md) et [l’architecture](architecture.md), puis la page utile depuis le [sommaire](README.md).
2. Examiner `git status --short --untracked-files=all`, `git diff`, `git diff --cached` et `git log -5 --oneline`.
3. Identifier les fichiers déjà modifiés par le propriétaire. Ne pas les écraser ni les inclure dans un commit sans rapport avec la tâche.
4. Chercher avec `rg`, puis lire seulement les portions de fichiers utiles.
5. Réaliser un changement ciblé, avec les contrôles de [développement](developpement.md).

Un dépôt avec des modifications en attente n’est pas un motif pour s’arrêter. Utiliser si nécessaire un worktree temporaire vérifié dans `.cache/`. Ne jamais exécuter `git reset --hard`, `git clean -fd`, ni un ajout global pour résoudre les changements en attente.

## Repères de comportement

| Sujet | Règle |
| --- | --- |
| Session | **4 h d'inactivité**, **24 h au plus** après la connexion ; le polling n'est pas de l'activité |
| MFA | Authenticator seul ; l'ancien facteur reste actif jusqu'à la validation du nouveau |
| Droits | Uniquement par groupes cumulatifs dans Paramètres → Groupes, avec des **rôles** simples par-dessus ; section sans groupe = invisible ; coffres personnels isolés ([Droits](droits.md)) |
| Données | Import et export chiffrés autorisés, par ajout de copies ; préserver les copies techniques |
| Agents | Un contact toutes les 15 minutes au repos ; une action est prise en compte au prochain contact ([Agents](agents/README.md)) |
| Hébergement | Site sur GitHub Pages ; API sur Cloudflare Worker + D1, sans R2 ; Sites en maintenance comme retour arrière |
| Compatibilité | Un changement du site reste compatible avec l'API en production : aucun nouvel en-tête HTTP ([Publication](publication.md)) |
| Windows | Ne pas annoncer l'agent comme signé sans vérification Authenticode |
| Gratuit | Rien de payant : ne proposer ni mettre en place un service payant |
| Dépôt | Aucune mention d'outil de développement personnel, aucune ligne de co-auteur ou de signature dans les commits, aucune mention de version de l'application |
| Tests | Aucun test qui ouvre une fenêtre, prend le focus ou injecte clavier ou souris sans demande explicite |
| Clés | Le domaine, le lien privé et les clés ne se recréent ni ne se déplacent pour une tâche ordinaire |

## Fin de tâche

1. Mettre à jour la documentation concernée, dans le même commit.
2. `npm run build` si le frontend, le navigateur ou l'agent distribué changent (attention : cela peut publier une mise à jour d'agent, voir [Publication](publication.md)).
3. Tests adaptés ([Développement](developpement.md)) et `git diff --check`.
4. `git add -- <chemins explicites>`, relire `git diff --cached`, commit.
5. **`git push origin main`** : GitHub doit contenir la même chose que le dossier local. En cas d'échec, garder le commit et signaler ce qui reste à publier.
6. Consulter GitHub Actions avant d'annoncer une publication saine.
7. Un push ne déploie pas l'API : une tâche serveur exige aussi `npx wrangler deploy` ([Serveur](serveur.md)).
8. Nettoyer seulement les fichiers temporaires devenus inutiles, après publication.

La surveillance du dossier et la tâche Windows `WolfGuard-Web-AutoPublish` restent désactivées : ne pas les recréer.

## Ne pas ouvrir

Clés privées, `.env`, profils de connexion, bases, jetons, sauvegardes de migration et données utilisateur ne servent pas à comprendre l'architecture. Ne pas en afficher le contenu, ne pas les ajouter à Git, masquer les valeurs dans les contrôles.

## Nettoyage après chaque modification

Ne pas conserver de versions de travail obsolètes. Après intégration, vérification et publication, supprimer les worktrees temporaires, anciens checkouts, archives de déploiement, artefacts d’essai et dépendances dupliquées devenus inutiles. Conserver uniquement les fichiers utiles à la version courante.

Avant suppression, vérifier que les changements utiles sont intégrés ou publiés et que les chemins restent dans le dossier temporaire prévu. Préserver les clés privées, les données utilisateur, les sauvegardes encore nécessaires et tout travail non intégré.

Ne pas lancer de tests qui ouvrent des fenêtres, prennent le focus ou injectent des clics et touches sur le poste sans demande explicite.
