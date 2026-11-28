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

La configuration privée du lien et des protections de WolfGuard est hors dépôt, dans `%LOCALAPPDATA%/WolfGuardWeb/private/` sous Windows, ou le chemin géré par `scripts/private-paths.mjs`. `WOLFGUARD_PRIVATE_DIR` peut définir une autre racine.

Les clés de signature, jetons, fichiers de données, profils personnels privés et bases existantes sont à préserver. Un répertoire ancien n’est pas automatiquement supprimable : vérifier son usage et ses changements non intégrés.

## Nettoyage

Le nettoyage doit se limiter aux fichiers devenus inutiles après vérification et publication. Ne pas supprimer toute la racine `.cache/` si un worktree ou une autre tâche y travaille.

`scripts/clean-myapp.ps1` affiche un plan sans `-Apply`. Son périmètre comprend des caches et peut inclure d’anciennes copies ; examiner les chemins avant toute exécution. Ne pas utiliser ce script pour contourner un refus automatique de suppression.

Les anciennes versions hors du dépôt ne sont pas des cibles par défaut. Préserver les données, clés et travaux non intégrés. Les worktrees temporaires entièrement intégrés se retirent avec les commandes Git adaptées après contrôle de leur chemin et de leur publication.

## État Git

Un fichier préparé peut appartenir à une tâche précédente. Lire les différences avant d’ajouter ou de committer. Les conflits demandent une intégration des deux changements utiles ; ne pas sélectionner arbitrairement une version entière.

Si une vérification, un push ou un déploiement échoue, noter l’action réellement réussie et celle qui reste à faire. Ne pas annoncer une production à jour sur la seule base d’un commit local.
