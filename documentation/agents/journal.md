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

Dans **Sécurité**, la liste des postes occupe une hauteur stable, indépendamment du nombre de lignes ou des filtres : la molette fait défiler les lignes dans le tableau, les en-têtes restent visibles sur ordinateur, et sur mobile les cartes défilent dans le même espace borné. Dans le parc, cliquer sur le **compteur d'alertes** ouvre directement le journal de ce poste ; la fiche propose aussi **Journal** dans son en-tête et **Voir le journal** dans la vue d'ensemble. Ces accès conservent les droits EDR par poste et la sélection du poste utilisé par les outils.

Le journal affiche les événements **du plus récent au plus ancien** : date, statut, gravité, fournisseur et détails, avec le chemin lorsqu'il est fourni. **Quels logs sont remontés ?** décrit les catégories disponibles : détections, blocages, quarantaines et restaurations ; protections désactivées puis rétablies ; installation de l'antivirus et vérification des signatures, avec leurs résultats ou échecs. Les événements viennent de l'agent et des antivirus intégrés ; aucune ligne fictive n'est ajoutée pour remplir un journal vide.

La fiche du poste et les Paramètres occupent presque tout l'écran sur ordinateur (marge de 16 px, largeur maximale de 1920 px) et tout l'écran sur téléphone. Le journal utilise la hauteur restante de la fiche et défile à l'intérieur ; les commandes restent accessibles. Recherche, filtres, pause et chargement des événements plus anciens restent dans la fiche. La vue charge **50 événements par page**, sans interroger les journaux de tous les postes, et s'actualise avec le parc tant qu'elle est ouverte, hors pause et hors consultation des pages anciennes. Une panne conserve les lignes déjà chargées en signalant l'échec. « Gérer dans EDR » ouvre les commandes et l'acquittement existants.

## Ce que l'agent observe

L'agent collecte déjà les détections et blocages natifs ainsi que les événements de WolfGuard Antivirus. Il y ajoute des observations d'état : antivirus, temps réel ou pare-feu **explicitement** désactivé, signatures à actualiser, moteur WolfGuard activé mais en erreur. Un état inconnu ne devient ni une alerte de désactivation ni une confirmation de rétablissement. Les plateformes non prises en charge et une pause volontaire du moteur WolfGuard ne produisent aucune alerte inventée.

```mermaid
stateDiagram-v2
  [*] --> Silencieux
  Silencieux --> Alerte: état explicitement désactivé ou en erreur
  Alerte: Alerte<br>transmise une seule fois, puis silence
  Alerte --> Retabli: relevé confirmé comme rétabli
  Retabli --> Silencieux: alerte fermée, ligne de rétablissement ajoutée
```

Chaque incident est transmis **une seule fois**, puis reste silencieux tant que son état persiste. Les événements en attente restent en mémoire pour réessayer après une panne du relais, dans la limite de 100 observations ; la réception confirmée les retire de la file et un redémarrage de l'agent la réinitialise. Un relevé confirmé comme rétabli ferme l'alerte d'état précédente et ajoute une ligne de rétablissement. Les détections natives conservent leur propre cycle de traitement.

## Remontée et droits

La remontée utilise les relevés EDR existants (normalement espacés de 30 secondes pendant l'activité, 15 minutes au repos, voir [Agents](README.md#rythme-de-contact)) et nécessite la version récente de l'agent. Aucun nouveau service ni migration serveur n'est requis. L'API conserve le chiffrement et les droits par poste : le journal ne rend aucun poste réservé accessible à un autre rôle.

## Vérifications

`node --test tests/endpoint-alerts.test.mjs tests/endpoint.test.mjs`, `python tests/agent_journal_test.py` et `python tests/agents_console_test.py`. Les données et les postes sont synthétiques.
