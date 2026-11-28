# Journal des alertes du poste

```mermaid
flowchart LR
  subgraph poste["Poste"]
    D["Détections et blocages natifs"]
    AV["Événements WolfGuard Antivirus"]
    ST["États surveillés<br>antivirus, temps réel, pare-feu,<br>signatures, moteur en erreur"]
  end
  D --> RP["Relevé EDR<br>toutes les 30 s en activité,<br>15 min au repos"]
  AV --> RP
  ST --> RP
  RP --> API["API<br>chiffré, droits par poste"]
  API --> J["Journal de la fiche du poste<br>50 événements par page"]
```

## Lire le journal

- Dans le parc, le **compteur d'alertes** ouvre directement le journal du poste ; la fiche a aussi l'onglet **Journal**.
- Événements du plus récent au plus ancien : date, statut, gravité, fournisseur, détails et chemin éventuel.
- Recherche, filtres, pause et chargement des événements plus anciens restent dans la fiche. La vue s'actualise avec le parc tant qu'elle est ouverte, hors pause. Une panne conserve les lignes déjà chargées.
- Les droits EDR par poste s'appliquent : le journal ne rend aucun poste réservé accessible à un autre rôle.

## Quand une alerte apparaît

```mermaid
stateDiagram-v2
  [*] --> Silencieux
  Silencieux --> Alerte: état explicitement désactivé ou en erreur
  Alerte: Alerte<br>transmise une seule fois, puis silence
  Alerte --> Retabli: relevé confirmé comme rétabli
  Retabli --> Silencieux: alerte fermée, ligne de rétablissement ajoutée
```

Un état **inconnu** ne devient ni une alerte de désactivation ni une confirmation de rétablissement. Une pause volontaire du moteur WolfGuard et les plateformes non prises en charge ne produisent aucune alerte inventée. Les événements en attente restent en mémoire (100 au plus) pour réessayer après une panne ; un redémarrage de l'agent vide cette file. Les détections natives gardent leur propre cycle de traitement.

## Vérifications

`node --test tests/endpoint-alerts.test.mjs tests/endpoint.test.mjs`, `python tests/agent_journal_test.py`, `python tests/agents_console_test.py`, avec des postes synthétiques.
