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

## Confidentialité

La clé du lien privé, les fichiers `.env`, bases, secrets de signature, sauvegardes de migration et profils personnels ne sont jamais préparés ni commités ; vérifier les chemins sans afficher leurs valeurs (`node scripts/check-publication.mjs`). Après intégration, supprimer les worktrees temporaires devenus inutiles, sans nettoyer `.cache/` globalement.
