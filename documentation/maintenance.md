# Maintenance et dépannage

## Que vérifier ?

```mermaid
flowchart TD
  S{"Symptôme"} --> A["Le site n'a pas changé"]
  S --> B["Le site est à jour mais pas l'API"]
  S --> C["Session expirée malgré l'usage"]
  S --> D["Le build refuse la clé du lien"]
  S --> E["Un poste apparaît hors ligne"]
  S --> F["Connexion au stockage impossible"]
  A --> A1["Build docs/, commit, push, fin de GitHub Pages"]
  B --> B1["L'API se déploie à part :<br>npx wrangler deploy dans server/standalone"]
  C --> C1["Vérifier l'activité réelle, X-WG-Activity,<br>POST /api/touch et tests de reprise.<br>Ne pas remettre de durée absolue autre que 24 h"]
  D --> D1["Retrouver le fichier privé existant,<br>ne pas générer de clé"]
  E --> E1["En ligne = contact dans les 16 dernières minutes :<br>attendre 15 min ou le prochain contact"]
  F --> F1["Un en-tête HTTP nouveau ou un champ obligatoire<br>incompatible avec l'API en production"]
```

| Symptôme | Vérification |
| --- | --- |
| Agent image Windows muet | Ressources natives et version réellement installée ([Agents](agents/README.md)) |
| Une ancienne notice contredit le code | Corriger la page centrale et les tests, sans second guide divergent |
| Une page affiche « Adresse inconnue » | L'API ne connaît pas la route : elle est plus ancienne que le site |

## Fichiers privés

La configuration privée est hors dépôt, dans `%LOCALAPPDATA%/WolfGuardWeb/private/` (ou le chemin de `scripts/private-paths.mjs`, `WOLFGUARD_PRIVATE_DIR` pour une autre racine). Clés de signature, jetons, bases, profils personnels et **sauvegardes de migration** (`%LOCALAPPDATA%/WolfGuardWeb/migration/`) sont à préserver ; un ancien dossier n'est pas automatiquement supprimable.

## Nettoyage

```mermaid
flowchart LR
  A["Tâche intégrée,<br>testée et publiée"] --> B["Supprimer les worktrees et artefacts<br>devenus inutiles"]
  B --> C["Vérifier les chemins<br>et le travail non intégré"]
```

Ne pas supprimer toute la racine `.cache/` si une autre tâche s'en sert. `scripts/clean-myapp.ps1` affiche un plan sans `-Apply` ; examiner les chemins avant de l'exécuter.

## État Git

Un fichier déjà préparé peut venir d'une tâche précédente : lire les différences avant d'ajouter ou de committer. Un conflit demande d'intégrer les deux changements utiles, pas de choisir une version entière. Si un push ou un déploiement échoue, noter ce qui est réellement fait et ce qui reste ; ne pas annoncer une production à jour sur la seule base d'un commit local.
