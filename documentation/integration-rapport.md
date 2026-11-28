# Intégration du rapport du 21 novembre 2026

Suivi des 25 points du rapport et de leur vérification. Chaque point a un parcours visible vérifié, pas seulement un état interne.

```mermaid
flowchart LR
  R["Rapport en 25 points"] --> M["Mémo et coffre<br>1, 2, 20"]
  R --> PA["Parc et sections<br>3, 8, 9, 10"]
  R --> PR["Protection<br>4, 5, 6, 7, 14, 15"]
  R --> RM["Prise en main<br>11, 12, 13"]
  R --> SC["Scans<br>16"]
  R --> CP["Compte et droits<br>17, 18, 19, 21, 22, 23"]
  R --> OP["Recherche et poids<br>24, 25"]
```

| # | Point | Comportement intégré | Vérification |
| --- | --- | --- | --- |
| 1 | Mémo : dossier à la racine | Action au clic droit d'un sous-dossier ; glisser-déposer et choix Racine conservés | `report_workspace_test.py` |
| 2 | Coffre personnel | Ouverture dans le coffre du compte, conteneur de l'adresse mail masqué partout, isolation serveur conservée | `personal_vault_navigation_test.py`, `permissions.test.mjs` |
| 3 | Sections de postes | Clic droit sur le titre : renommer, supprimer, couleur (enregistrée côté serveur) | `report_workspace_test.py`, `fleet-group-access.test.mjs` |
| 4 | Erreur ACL antivirus | Seules les sections d'accès et de propriétaire modifiées sont écrites | `report-integration.test.mjs` (Windows, dossier temporaire) |
| 5 | Bouton Journal de la fiche | Retiré de l'en-tête ; onglet Journal et alertes conservés | `agent_journal_test.py` |
| 6 | Protection indépendante | Statut, signatures et analyses viennent de WolfGuard/ClamAV ; un ancien relevé Defender donne « non confirmé » | `antivirus-api.test.mjs` |
| 7 | Inventaire du poste | Utilisateur, compte de l'agent, domaine, système, matériel, IP, disques ; champs bornés et chiffrés | `report-integration.test.mjs` |
| 8 | Place du tableau | Quatre grandes vignettes supprimées, résumé compact et filtres conservés | `agents_console_test.py` |
| 9 | Chargement des sections | Une actualisation garde le dernier état confirmé ; sections vides visibles | tests de concurrence |
| 10 | Rapports centralisés | Rapports consolidés ; sélecteur d'anciens scans retiré des formulaires | `report_workspace_test.py` |
| 11 | Bureau distant | Collage direct, vue adaptée ou taille réelle, en-tête compact | `remote_desktop_test.py` |
| 12 | Persistance distante | Bail de présence de 2 min, actions numérotées contre les doubles exécutions, touches relâchées à la perte de focus | `remote.test.mjs` |
| 13 | Terminal | UTF-8, séquences ANSI de présentation retirées, texte littéral sans HTML exécutable | `terminal.test.mjs` |
| 14 | EDR | Processus, services, connexions, démarrage, journaux ; parcours des fichiers étendu aux disques locaux, borné et réactif | `edr_workspace_test.py` |
| 15 | Journaux d'un mois | 30 jours pour EDR, actions, scans et droits ; plafond de 2 000 événements retiré ; purge par date au plus une fois par heure | `report-integration.test.mjs` |
| 16 | Gestion des scans | Quatre parcours distincts, cartographie automatique, états explicites ; absences de réponse conservées dans les PDF | `scan_lifecycle_test.py` |
| 17 | Mon code | Code personnel distinct de la MFA, 8 chiffres, annulation, doubles soumissions bloquées | `report_workspace_test.py` |
| 18 | Mon compte | Rubrique unique ; anciennes entrées Sécurité renvoyées dessus | `settings_audit_test.py` |
| 19 | Stockage et droits | Répartition par coffre et espace ; total global réservé à l'administrateur | tests d'isolation |
| 20 | Personnalisation | Ambiances, densité, taille de lecture, animations, largeur ; par compte et appareil | `report_workspace_test.py` |
| 21 | Groupes de droits | Groupes par section et par action, imbriqués, refus explicites, droits effectifs avec sources | `ad-groups.test.mjs`, `access-groups.test.mjs` |
| 22 | Utilisateurs et groupes | Recherche par adresse ou groupe, filtres par catégorie | `users_panes_test.py` |
| 23 | Connexions | Recherche locale, filtres En ligne, Inactives, Cet onglet | contrôles Connexions |
| 24 | Recherche intelligente | Index local incrémental, synonymes, cache de 30 requêtes ; aucun appel serveur | `optimization_test.py` |
| 25 | Poids et structure | Documentation centralisée, checkout de publication sorti du projet | chemins vérifiés |

## Portée de la protection

```mermaid
flowchart LR
  OK["Fourni"] --> A["Analyse réactive ClamAV<br>quarantaine chiffrée"]
  OK --> B["Surveillance système<br>selon privilèges et journaux"]
  NO["Non fourni"] --> C["Blocage avant ouverture<br>ou exécution"]
  NO --> D["Observation exhaustive<br>en temps réel"]
```

Ignorés et comptabilisés : liens, fichiers à liens physiques, fichiers de plus de 64 Mo, emplacements inaccessibles. Une passe automatique examine au plus 100 fichiers, une passe manuelle 2 000. Un interpréteur lancé par Office ou une commande encodée est une observation à examiner. Les volumes de stockage additionnent les enregistrements sérialisés, sans le surcoût des enveloppes. À confirmer sur les postes réels : installation de la version publiée, mise à jour des signatures, remontées d'inventaire. Voir [Antivirus](antivirus.md).
