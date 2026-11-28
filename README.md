# WolfGuard

Application web privée : **mémos et procédures**, **coffres chiffrés** et **gestion d'un parc de postes** (scans réseau, antivirus, prise en main à distance).

```mermaid
flowchart LR
  U["Utilisateur"] --> S["Site<br>wolfguard.wavetools.fr"]
  S --> A["API Cloudflare<br>Worker + D1"]
  P["Postes<br>agents"] --> A
```

Toute la documentation, en schémas, est dans [`documentation/`](documentation/README.md). Pour reprendre le travail : [Reprendre le projet](documentation/reprise.md).

`docs/` est le site généré pour GitHub Pages : il ne se modifie jamais à la main.
