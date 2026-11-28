# Documentation WolfGuard

Ce dossier est la seule documentation du projet. **`docs/` est le site généré pour GitHub Pages, pas de la documentation.**

## Vue d'ensemble

```mermaid
flowchart LR
  subgraph nav["Navigateur"]
    UI["app/ + browser/<br>interface et chiffrement local"]
  end
  subgraph pages["GitHub Pages"]
    Site["docs/ (généré)<br>wolfguard.wavetools.fr"]
  end
  subgraph cf["Cloudflare, offre gratuite"]
    API["Worker wolfguard-api<br>server/"]
    D1[("D1<br>données et objets chiffrés")]
  end
  subgraph parc["Postes"]
    AG["agent/<br>Windows, Linux, macOS"]
  end
  Site -- "lien privé" --> UI
  UI -- "HTTPS + jeton de session" --> API
  AG -- "un contact toutes les 15 min" --> API
  API --- D1
```

## Où est quoi

```mermaid
flowchart TB
  R["documentation/"] --> A["Comprendre"]
  R --> B["Travailler"]
  R --> C["Exploiter"]
  A --> A1["architecture.md<br>composants, requête, données"]
  A --> A2["securite.md<br>connexion, sessions, chiffrement"]
  A --> A3["droits.md<br>rôles, groupes, autorisations"]
  A --> A4["agents/<br>postes, rythme, mise à jour"]
  A --> A5["antivirus.md, application.md"]
  B --> B1["reprise.md<br>règles de chaque session"]
  B --> B2["developpement.md<br>tests"]
  B --> B3["publication.md<br>CI et mise en ligne"]
  B --> B4["decisions.md<br>choix à conserver"]
  C --> C1["serveur.md<br>Worker, D1, secrets"]
  C --> C2["migration-hebergement.md<br>passage de Sites à Cloudflare"]
  C --> C3["maintenance.md<br>dépannage"]
```

| Dossier | Rôle |
| --- | --- |
| `app/` | Interface : vues, composants, styles, données de référence |
| `browser/` | Liaison avec l'API, chiffrement Web Crypto, reprise d'onglet |
| `server/` | API (Worker), droits, stockage D1, migrations |
| `agent/` | Agent installé sur les postes |
| `scripts/` | Compilation du site, packaging des agents, contrôles, suites de tests |
| `tests/` | Tests Node et tests navigateur Playwright sans fenêtre |
| `docs/` | Sortie de `npm run build` : ne jamais modifier à la main |

## Démarrage rapide

```powershell
python -m pip install -r tests/requirements.txt
python -m playwright install chromium
npm run build          # exige la clé privée du lien, hors du dépôt
npm run test:node      # tous les tests Node, environ 10 s
npm run preview        # http://127.0.0.1:4173
```

## Règles de documentation

- Une page par sujet, mise à jour **dans le même commit** que le changement de comportement ; pas de copie concurrente.
- Préférer un schéma à un paragraphe : les diagrammes sont en Mermaid, rendus par GitHub.
- Les faits de sécurité se vérifient dans le code et les tests cités.
