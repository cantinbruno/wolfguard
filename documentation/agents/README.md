# Agents

L'agent est installé sur chaque poste (Windows, Linux, macOS). Sources : `agent/` ; les notices `LIRE-MOI*.txt` restent à côté car elles sont intégrées aux archives d'installation.

```mermaid
flowchart LR
  subgraph poste["Poste"]
    AG["agent.mjs<br>association, échanges"]
    M["Modules<br>réseau, topologie, collecte,<br>protection, bureau, terminal, fichiers"]
    AG --- M
  end
  AG -- "HTTPS, jeton d'agent" --> API["API"]
```

## Association d'un poste

```mermaid
sequenceDiagram
  participant U as Utilisateur
  participant S as Site
  participant A as API
  participant P as Poste
  U->>S: Ajouter un poste, choisir le système
  S->>A: demande un code d'association
  A-->>S: installateur personnel ou lien d'une heure, un seul poste
  U->>P: lance l'installateur
  P->>A: enroll avec le code
  A-->>P: jeton d'agent
  S-->>U: confirmation de l'arrivée du poste
```

L'association est indépendante de la connexion du navigateur. Les jetons d'agent restent hors des archives publiques. Les permissions se règlent poste par poste et restent limitées par les droits de section ([Droits](../droits.md)).

## Rythme de contact

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Rapide: démarrage
  Rapide --> Repos: 2 min sans travail
  Repos --> Rapide: travail reçu
  Rapide: Rapide<br>contact toutes les 4 s,<br>protection toutes les 30 s
  Repos: Repos<br>un contact toutes les 15 min
```

| Situation | Rythme |
| --- | --- |
| Au repos | un contact toutes les **15 minutes**, contact principal comme boucle de protection |
| Travail en cours (scan, bureau, terminal, fichiers, IA) | contact toutes les 4 s, protection toutes les 30 s, puis 2 min de plus |
| Action demandée depuis le site, y compris **Forcer la synchronisation** | prise en compte **au prochain contact, 15 minutes au plus tard** |

Le serveur ne peut pas appeler un poste. Ses délais sont définis une seule fois dans `server/lib/wolfguard/presence.mjs` :

```mermaid
flowchart LR
  C["Dernier contact"] --> E["En ligne pendant 16 min"]
  C --> F["Relevé frais pendant 17 min"]
  Q["Travail en attente<br>scan, session distante, commande, IA"] --> V["Valable 20 min"]
  V --> S["Session distante : ses 20 min<br>commencent à l'acceptation"]
```

Ce rythme permet l'offre gratuite de Cloudflare (100 000 requêtes par jour) : à 4 s, quelques postes l'épuiseraient. Les anciennes versions de l'agent (4 à 10 s) restent compatibles.

## Prise en main : l'accord du poste

```mermaid
flowchart TD
  D["Demande Bureau, Terminal ou Fichiers"] --> C{"Agent récent<br>remote-consent-v1 ?"}
  C -- non --> R["Refusé"]
  C -- oui --> P["Popup native sur le poste"]
  P --> Q{"Accepté ?"}
  Q -- "refus ou 60 s sans réponse<br>ou aucun dialogue possible" --> R
  Q -- oui --> S["Session ouverte, rien n'est échangé avant"]
```

Chaque session demande son accord : popup native sous Windows, dialogue système sous macOS, zenity, kdialog ou xmessage sous Linux. Le refus est le choix par défaut. Windows affiche tous les écrans dans une image commune (limitée à 1600 × 1000) ; un changement de disposition en cours de session exige une reconnexion. Le terminal supprime le XML technique de progression PowerShell et garde les résultats, avertissements et erreurs en UTF-8.

## Mise à jour et désinstallation

```mermaid
sequenceDiagram
  participant P as Poste
  participant W as Site (downloads)
  P->>W: agent-release.json (vérifié après un contact sans travail)
  W-->>P: version et empreintes SHA-256
  P->>P: télécharge, contrôle le manifeste et les empreintes
  P->>P: installe et redémarre, association conservée
```

Un SHA-256 vérifié n'est pas une signature d'éditeur Windows : le binaire n'est **pas** signé Authenticode, et l'achat d'un certificat a été abandonné (voir [Signature Windows](signature-windows.md)). La désinstallation à distance passe par le terminal : confirmation nominative, poste connecté avec `remote-terminal-v1`, droits Agents et Prise en main écriture. « Désinstallation lancée » confirme le démarrage, pas la suppression des fichiers. La révocation (Détails → Retirer ce poste) ne supprime pas le logiciel.

## Le parc dans l'interface

```mermaid
flowchart LR
  T["Tableau du parc<br>hauteur fixe, tris, filtres"] --> F["Fiche du poste"]
  F --> V["Vue d'ensemble"]
  F --> PR["Protection<br>moteur, politique, journal de l'agent"]
  F --> Q["Quarantaine"]
  F --> J["Journal<br>alertes et événements"]
  F --> O["Outils"]
  F --> DE["Détails<br>retirer ce poste"]
  T --> SEL["Sélection multiple<br>mise à jour, désinstallation, réservation, export CSV"]
```

Sections nommées et repliables, clic droit ou appui long pour un menu, Maj + clic pour une plage, Ctrl/⌘ + A pour tout sélectionner. Chaque commande groupée demande une confirmation avec les noms et le nombre de postes éligibles, vérifie droits, disponibilité et capacités poste par poste, et affiche un bilan (réussites, erreurs, ignorés). « Arrêter la file » conserve la commande lancée et arrête les suivantes. L'export CSV neutralise les formules.

## Journal de l'agent

Protection → **Récupérer le journal** demande les 400 derniers messages de l'agent et, sous Windows, la fin de `agent.log` (32 Ko). Jetons et valeurs de type mot de passe sont masqués sur le poste ; le journal est limité à 64 000 caractères, chiffré sur le serveur et lu à la demande avec `edr.manage`. Il exige la capacité `agent-logs-v1`. Sources : `agent/recent-log.mjs`, `endpoints.mjs`, `app/js/ui/agent-protection.js`.

## Packaging et tests

`python scripts/package-agent.py --check` ; la reconstruction normale passe par `npm run build`. Les archives sont dans `app/downloads/` et `docs/downloads/`. Tests : `node --test tests/terminal.test.mjs tests/remote.test.mjs tests/agent-removal.test.mjs`, puis `python tests/remote_desktop_test.py`, `remote_terminal_test.py`, `agents_console_test.py`, `agents_bulk_test.py`, `fleet_groups_test.py`. Ne jamais lancer de test de capture, saisie, clics ou fenêtres natives sur le poste de l'utilisateur sans demande explicite.
