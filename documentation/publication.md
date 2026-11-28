# Publication

## Ce qui se publie, et comment

```mermaid
flowchart LR
  C["Commit sur main"] --> P["git push origin main"]
  P --> CI["GitHub Actions<br>ci.yml et codeql.yml"]
  P --> PG["GitHub Pages<br>publie docs/"]
  PG --> SITE["wolfguard.wavetools.fr"]
  S["Dossier server/"] -. "pas de déploiement automatique" .-> W["Worker Cloudflare<br>npx wrangler deploy"]
  A["agent/"] -- "npm run build" --> DL["docs/downloads/"]
  DL --> PG
  DL -. "mise à jour autonome" .-> AG["Agents installés"]
```

| Cible | Source | Publication |
| --- | --- | --- |
| Site | `app/`, `browser/`, sorties `docs/` | GitHub Pages après un push sur `main` |
| API | `server/` | `npx wrangler deploy` dans `server/standalone` (voir [Serveur](serveur.md)) |
| Agents | `agent/` | Publiés avec le site dans `docs/downloads/` ; les postes se mettent à jour seuls |

Fusionner sur `main` un changement d'`agent/` ou d'`app/downloads/` **publie** une mise à jour que tous les postes récupèrent. À faire de façon réfléchie, et pas avant d'avoir un serveur compatible.

## Intégration continue

```mermaid
flowchart LR
  PUSH["push ou pull request"] --> J1["Site, agents et API (Windows)<br>build avec une clé de lien jetable<br>publication, tests Node, signature,<br>tests navigateur clés"]
  PUSH --> J2["Serveur (Ubuntu)<br>npm ci, npm audit, TypeScript,<br>ESLint, tests de sécurité, build"]
  PUSH --> CQ["CodeQL<br>à chaque push et chaque lundi"]
```

La clé réelle du lien privé et les secrets du serveur ne sont jamais fournis à GitHub. Le build de CI est jeté : GitHub Pages sert le `docs/` commité. Un échec de CI ne bloque pas Pages : corriger puis pousser un nouveau commit. Le résultat se lit dans l'onglet Actions ou par `https://api.github.com/repos/cantinbruno/wolfguard/actions/runs`. Pousser un fichier de `.github/workflows/` exige un identifiant Git avec le droit `workflow`.

## Fin de chaque tâche

```mermaid
flowchart TD
  A["1. Mettre à jour la documentation"] --> B["2. npm run build si le site ou l'agent change"]
  B --> C["3. Tests adaptés, git diff --check"]
  C --> D["4. git add avec des chemins explicites"]
  D --> E["5. git diff --cached, puis commit"]
  E --> F["6. git push origin main"]
  F --> G["7. Vérifier GitHub Actions et Pages"]
```

```powershell
git status --short --untracked-files=all
node scripts/check-publication.mjs
git diff --check
git add -- <liste-des-fichiers-du-changement>
git diff --cached --stat
git commit -m "Description du changement"
git push origin main
```

- Jamais `git add .` ni `git commit -am` dans un dépôt qui contient d'autres modifications ; ne pas forcer l'historique.
- Après le push, comparer `git rev-parse HEAD` et `origin/main` ; pour le site, vérifier aussi que la révision publique est disponible.
- La tâche Windows `WolfGuard-Web-AutoPublish` est **désactivée** et ses scripts supprimés : ne pas la réactiver ni recréer de surveillance. Le « push automatique » de fin de tâche n'est que la séquence ci-dessus.
- Une modification limitée à la documentation ne demande aucune reconstruction du site.

## Ordre de déploiement

GitHub Pages publie le site dès le push, alors que l'API se déploie à part et peut avoir du retard. **Un changement du site doit donc rester compatible avec l'API en production :**

- aucun en-tête HTTP personnalisé vers l'API (le navigateur refuserait la requête avant de l'envoyer : « Connexion au stockage partagé impossible ») ;
- aucun champ nouveau obligatoire : les informations nouvelles passent dans le corps JSON ;
- une nouvelle route n'est appelée que par une action de l'utilisateur, jamais au chargement.

`tests/private_entry_test.py` vérifie que seuls les en-têtes `x-wg-*` historiques sont envoyés.

## Vérifier puis publier (détail)

```powershell
git status --short --untracked-files=all
git diff
git diff --cached
```

Repérer les changements déjà préparés avant la tâche. Ne jamais utiliser `git add .` ou `git commit -am` pour publier un travail dans un dépôt qui contient d’autres modifications.

Pour une modification de `app/`, `browser/` ou d’un agent distribué : lancer `npm run build`, vérifier les sorties attendues dans `docs/`, puis les tests adaptés. Pour une modification limitée à la documentation et aux règles de reprise : vérifier les liens et chemins, le contrôle de publication et les différences ; aucune reconstruction du site n’est nécessaire.

```powershell
node scripts/check-publication.mjs
git diff --check
git add -- <liste-des-fichiers-du-changement>
git diff --cached --check
git diff --cached --stat
git commit -m "Description du changement"
git push origin main
```

Les chevrons ci-dessus désignent une liste à remplacer par les chemins exacts. Si des fichiers étrangers sont déjà préparés, utiliser un worktree ou un commit à chemins explicites après vérification ; ne pas les inclure silencieusement.

Après le push, comparer `git rev-parse HEAD` et `git rev-parse origin/main`. Pour une publication frontend, vérifier aussi la disponibilité de la nouvelle révision publique ; un push réussi ne prouve pas à lui seul que GitHub Pages a fini.

En cas de rejet du push, examiner le motif et l’état distant. Ne pas forcer l’historique. Conserver le commit local et signaler clairement ce qui reste à publier.

## Ce qui est automatique

Chaque changement terminé se conclut par les vérifications adaptées, un commit et un **push Git explicite**. GitHub Pages publie ensuite le dossier `docs/` de `main`.

La tâche Windows `WolfGuard-Web-AutoPublish` est désactivée et ses scripts de surveillance ont été supprimés. **Ne pas la réactiver** ni recréer de surveillance. Le « push auto » de fin de tâche ne signifie pas surveiller et publier tout le dossier en continu.

## Confidentialité et nettoyage (détail)

La clé du lien privé, les fichiers `.env`, bases, secrets de signature et profils personnels ne doivent pas être préparés. Vérifier les chemins sans afficher leurs valeurs.

Après intégration, contrôles et push : supprimer les worktrees temporaires et leurs artefacts devenus inutiles. Vérifier les chemins absolus avant toute suppression et préserver tout travail non intégré. Ne pas nettoyer globalement `.cache/` lorsqu’un autre chantier l’utilise.
