# Développement et vérifications

Exécuter les commandes depuis la racine. Node.js 22.13 ou plus récent (`node:sqlite` est requis par les tests) ; les tests navigateur utilisent Python avec Playwright.

```powershell
python -m pip install -r tests/requirements.txt
python -m playwright install chromium
npm run build      # exige le fichier privé du lien, jamais une clé de remplacement
npm run preview    # http://127.0.0.1:4173
```

Le fichier privé est `%LOCALAPPDATA%\WolfGuardWeb\private\site-access.json` (ou le dossier de `WOLFGUARD_PRIVATE_DIR`). S'il manque, retrouver la configuration existante : ne pas créer de nouvelle clé pour contourner l'erreur. Reconstruire avant un test navigateur après toute modification des sources.

## Préparer l’environnement

```powershell
node --version
python --version
python -m pip install -r tests/requirements.txt
python -m playwright install chromium
```

Le frontend n’a pas de dépendances npm à installer à la racine. Le serveur a son lockfile : utiliser `npm ci` dans `server/` seulement si cette chaîne de compilation est nécessaire. Réutiliser une installation valide plutôt que dupliquer les dépendances dans plusieurs checkouts.

## Frontend

```powershell
npm run build
npm run preview
```

La prévisualisation écoute sur `http://127.0.0.1:4173`. Le build exige le fichier privé de lien déjà existant (`%LOCALAPPDATA%\WolfGuardWeb\private\site-access.json`, ou le dossier indiqué par `WOLFGUARD_PRIVATE_DIR`). S’il manque, retrouver la configuration privée ; ne pas créer une nouvelle clé pour contourner l’erreur.

Les tests utilisent `.cache/site-document.html` et les sorties de compilation. Reconstruire avant un test navigateur après modification des sources.

## Les suites de tests

```mermaid
flowchart TB
  N["npm run test:node<br>tous les tests Node, ~10 s"] --> CI["npm run test:ci<br>ce que lance GitHub Actions"]
  PUB["Contrôle de publication"] --> CI
  SIG["Signature"] --> CI
  NAV["Tests navigateur clés<br>entrée privée, CSP/SRI, sessions, IP"] --> CI
  CI --> ALL["npm test<br>suite étendue Node puis Python, longue"]
  SEC["npm run test:security"] --> ALL
  REP["npm run test:report"] --> ALL
```

| Commande | Contenu | Durée |
| --- | --- | --- |
| `npm run test:node` | Tous les tests Node (API sur D1 en mémoire, agents, droits, publication) ; `agent-signing` se lance seul | ~10 s |
| `npm run test:ci` | Publication, tests Node, signature, tests navigateur clés | quelques minutes |
| `npm run test:security` | Publication et sécurité | ~10 s |
| `npm run test:report` | Rapports, groupes, antivirus, outils distants | quelques minutes |
| `node --test tests/security.test.mjs` dans `server/` | Contrôles propres au Worker | ~1 s |

Les listes sont définies **une seule fois** dans `scripts/run-tests.mjs` (`--list` les affiche). Un nouveau `tests/*.test.mjs` entre tout seul dans `test:node` et `test:ci`. Seuls les tests importants sont gardés (sécurité, connexion, droits, coffre, agents, publication) ; les tests d'apparence et d'animation ont été supprimés. Les tests navigateur lancent Chromium **sans fenêtre**, avec des profils temporaires et des comptes synthétiques.

## Choisir les tests utiles

| Sujet modifié | Contrôles |
| --- | --- |
| Connexion, MFA | `node --test tests/users.test.mjs tests/cloud.test.mjs` ; `python tests/otp_workspace_test.py`, `tests/mandatory_mfa_test.py` |
| Inactivité, rafraîchissement | `python tests/session_resume_test.py` |
| IP et réputation | `node --test tests/threat-list.test.mjs tests/access.test.mjs` ; `python tests/access_workspace_test.py` |
| Droits | `node --test tests/permissions.test.mjs tests/access-groups.test.mjs tests/user-roles.test.mjs` ; `python tests/access_groups_workspace_test.py` |
| Sécurité et chiffrement | `npm run test:security` ; `python tests/security_test.py` |
| Agent et mises à jour | `node --test tests/agent.test.mjs tests/agent-update.test.mjs tests/agent-posix.test.mjs tests/agent-credential-move.test.mjs` |
| Antivirus et quarantaine | `node --test tests/antivirus*.test.mjs tests/endpoint.test.mjs` ; `python tests/antivirus_workspace_test.py` |
| Bureau, terminal, fichiers | `node --test tests/remote.test.mjs tests/terminal.test.mjs tests/files.test.mjs` |
| Stockage D1 | `node --test tests/object-store.test.mjs` |
| Publication | `node scripts/check-publication.mjs` ; `node --test tests/publication.test.mjs` |

Vérifier que chaque fichier existe avant de le lancer. Les tests natifs Windows, de capture, de saisie ou de fenêtres ne se lancent **jamais** sur le bureau de l'utilisateur sans demande explicite.

## Écrire un test

- Un agent de test déclare ses capacités au premier `agent/poll`. Bureau, Terminal et Fichiers exigent `remote-consent-v1` puis l'accord `POST /api/agent/remote/consent` avec `status:'accepted'` avant tout échange.
- Les tests navigateur démarrent l'API de test avec `node_executable()` (`tests/node_runtime.py`).
- Comparer les chemins Windows sous forme canonique (`fs.realpath`) : l'agent renvoie la lettre de lecteur dans sa casse réelle.
- `tests/publication.test.mjs` modifie temporairement un exécutable d'agent : ne pas le lancer en parallèle de `tests/agent-signing.test.mjs`.
- Avec `context.route` dans Playwright, appeler `context.unroute_all(behavior='wait')` avant `context.close()`.
- Une insertion CSS peut casser un sélecteur voisin : après toute insertion, vérifier le contexte du sélecteur ; `tests/theme_test.py` contrôle que la page remplit la fenêtre sur quatre écrans. Ne jamais baisser un seuil de test avant d'avoir compris l'échec.

## Tests à remettre à jour

`tests/scan_workspace_test.py`, `tests/agent_workspace_test.py` et `tests/certfr_workspace_test.py` attendent l'ancien affichage des rapports de scan, retiré par la décision du 26 novembre (rapports en PDF dans la fiche du poste). Ils sont sortis des suites ; leurs fonctions utilitaires servent encore à d'autres tests.

## Serveur

```powershell
cd server
npm ci
npm run lint                 # aucun avertissement toléré
npx tsc --noEmit -p .
node --test tests/security.test.mjs
npm run format               # Prettier sur lib/wolfguard
```

Le déploiement et les migrations sont décrits dans [Serveur](serveur.md).

## Fin de tâche

Mettre à jour la documentation, sélectionner les fichiers du changement, vérifier les différences préparées et suivre [Publication](publication.md). Lancer les tests sur des données synthétiques ; ne pas employer les comptes, jetons ou agents personnels pour une vérification.
