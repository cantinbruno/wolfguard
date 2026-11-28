# Intégration du rapport du 21 novembre 2026

Ce tableau décrit les modifications apportées à `rapport.txt` et leur vérification. Le contrôle initial du point 2 vérifiait la sélection du dossier personnel sans vérifier son masquage ; il a été remplacé par un parcours visible propriétaire/utilisateur. La reprise a aussi corrigé le plafond de 2 000 événements du journal des droits, l’état WolfGuard indûment confirmé par certains anciens relevés Defender, la perte des observations sans réponse dans les cartographies et le retour d’un checkout de compilation de plus de 800 Mo dans le projet. Les vérifications utilisent des comptes, postes et données synthétiques. Elles ne prouvent ni la mise à jour effective de chaque agent installé, ni une couverture de sécurité illimitée. Les volumes de stockage mesurent les enregistrements sérialisés. Les modifications préexistantes des scans et des groupes ont été conservées. La documentation reste dans `documentation/` ; `app/` et `browser/` sont les sources et `docs/` leur distribution générée nécessaire à GitHub Pages.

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

| Point | Comportement intégré | Vérification |
| --- | --- | --- |
| 1. Mémo : déplacer un dossier à la racine | Action explicite au clic droit d’un sous-dossier. Le déplacement par glisser-déposer et le choix Racine dans le formulaire restent disponibles. | `report_workspace_test.py` : clic droit, déplacement effectif et présence au premier niveau |
| 2. Coffre personnel | Ouverture dans le coffre du compte. Conteneur de l’adresse mail masqué dans l’arborescence, les titres, chemins, recherche et formulaires ; ses enfants deviennent le premier niveau visible. Racine conserve le parent personnel lors des créations et déplacements. Isolation conservée côté serveur. | `personal_vault_navigation_test.py`, `vault_workspace_test.py`, `permissions.test.mjs` |
| 3. Sections de postes | Clic droit sur le titre : renommer, supprimer ou choisir une couleur. Palette et couleur personnalisée, enregistrées côté serveur. | `report_workspace_test.py`, `fleet-group-access.test.mjs` |
| 4. Erreur ACL antivirus | Écriture des seules sections d’accès et de propriétaire modifiées avec `Directory.SetAccessControl`, sans demander l’écriture des règles d’audit. Les accès SYSTEM, administrateurs et compte de l’agent restent explicites. | Exécution Windows sur un dossier temporaire dans `report-integration.test.mjs` |
| 5. Bouton Journal de la fiche | Suppression du bouton dans l’en-tête. Les événements restent accessibles par l’onglet Journal et les alertes. | `agents_console_test.py`, `agent_journal_test.py` |
| 6. Protection indépendante | Le statut antivirus Windows, les signatures et les analyses viennent de WolfGuard/ClamAV. Un ancien relevé Defender, y compris déjà enregistré, affiche désormais un état WolfGuard non confirmé avec demande de mise à jour. Le pare-feu système reste complémentaire. | `antivirus-api.test.mjs`, `report-integration.test.mjs` : anciens relevés et nouveau moteur ; installation réelle non vérifiée |
| 7. Inventaire du poste | Utilisateur interactif, compte de l’agent, domaine, appartenance au domaine, système/version, architecture, fabricant, modèle, CPU, RAM, IP, disques et démarrage. Champs bornés et chiffrés au stockage. | `report-integration.test.mjs`, `edr_workspace_test.py` : utilisateur/domaine visibles dans la fiche ; relevés du parc réel non vérifiés |
| 8. Place du tableau | Suppression des quatre grandes vignettes au-dessus du parc. Conservation du résumé compact et des filtres. | `agents_console_test.py`, `report_workspace_test.py` |
| 9. Chargement des sections | Une actualisation conserve le dernier état confirmé en cas d’erreur, ignore les lectures antérieures à une écriture et ne recharge pas les anciennes affectations locales. Les sections vides restent visibles, même sans aucun agent. | Tests de concurrence et parcours navigateur |
| 10. Rapports centralisés | Bouton Rapports des scans sur le tableau du parc, avec tous les postes autorisés, filtres et exports. Suppression du sélecteur d’anciens scans propre au poste dans les formulaires d’exécution. | `report_workspace_test.py`, `scan_lifecycle_test.py` |
| 11. Bureau distant | Suppression du formulaire Envoyer du texte. Collage direct dans le bureau, affichage adapté ou taille réelle, commandes regroupées, en-tête compact pendant la session. | `remote_desktop_test.py` |
| 12. Persistance distante | Un onglet en arrière-plan bénéficie d’un bail de présence de deux minutes. Les erreurs temporaires sont retentées ; les actions gardent leur numéro pour empêcher les doubles exécutions. Les touches sont relâchées à la perte de focus. Une panne continue de plus de 90 secondes arrête la tentative locale. | `remote.test.mjs`, `remote_desktop_test.py` |
| 13. Terminal | Chaîne UTF-8 conservée, suppression des séquences ANSI de présentation dans l’affichage, interprétation des retours de progression et conservation du texte littéral sans HTML exécutable. | `terminal.test.mjs`, `remote_terminal_test.py` |
| 14. EDR | Vue expliquant la surveillance et montrant processus, services, connexions TCP, démarrage et journaux système accessibles. Observations de services, comptes, effacement de journaux, échecs de connexion et certains lancements d’interpréteurs. Parcours des fichiers étendu aux disques locaux Windows et repris progressivement entre les passes. La couverture reste bornée et réactive, pas une observation exhaustive en temps réel. | `endpoint.test.mjs`, `report-integration.test.mjs`, `edr_workspace_test.py` : télémétrie et limites visibles ; couverture réelle à confirmer |
| 15. Journaux pendant un mois | Conservation de 30 jours des événements EDR, actions terminées, scans terminés et journal des droits. Le plafond destructif de 2 000 événements est retiré des deux routes d’écriture des droits. Purge par date après authentification, au plus une fois par heure et par instance de base. Aucun travail actif n’est supprimé. | `report-integration.test.mjs` : 2 100 événements récents conservés après écriture individuelle et écriture de groupe ; événements expirés supprimés |
| 16. Gestion des scans | Quatre parcours distincts, cartographie automatique, audit sans cible à saisir, profils de ports, options avancées secondaires, états d’exécution explicites, preuves, rapports et exports cohérents. Les cartographies conservent aussi les absences de réponse et erreurs dans leurs observations et PDF ; seuls les répondants sont dessinés sur la carte. Une cible reste nécessaire pour les scans qui l’exigent. | `scan_interfaces_test.py`, `scan_lifecycle_test.py`, `scan-report.test.mjs`, `scan_report_test.py` : quatre parcours et exports PDF complets |
| 17. Mon code | Explication du code personnel distinct de la MFA, formulaire à huit chiffres, validation, soumission clavier, bouton Annuler et blocage des doubles soumissions. | `report_workspace_test.py`, contrôles MFA existants |
| 18. Mon compte | Rubrique unique réunissant identité, rôle, groupes, code personnel, Authenticator, session et accès au stockage. Les anciennes entrées Sécurité renvoient sur Mon compte. | `report_workspace_test.py`, `settings_audit_test.py` |
| 19. Stockage et droits | Répartition par coffre et espace partagé ; total global réservé à l’administrateur. Un membre ne reçoit que son coffre et les dossiers partagés autorisés. Groupes automatiques Données des espaces pour le droit de consulter les volumes partagés. | Tests unitaires et API d’isolation du stockage |
| 20. Personnalisation | Ambiances Bleu nuit, Ardoise et Contraste renforcé, densité, taille de lecture, animations réduites et largeur de navigation. Préférences par compte et appareil, réinitialisables. | `report_workspace_test.py` |
| 21. Groupes de droits | Groupes automatiques par section et par action, groupes métier imbriqués, autorisations/refus explicites et consultation des droits effectifs avec leurs sources. Contrôle de la délégation et révocation des membres indirects. Les anciens accès restent préservés sans élargissement. | `ad-groups.test.mjs`, `ad_groups_workspace_test.py`, `access-groups.test.mjs`, `access_groups_workspace_test.py` |
| 22. Utilisateurs et groupes | Recherche des comptes par adresse ou groupe ; filtres de groupes automatiques par catégorie. Les commandes sont indisponibles pendant une modification pour éviter de viser le mauvais groupe. | `users_panes_test.py`, `fleet_groups_test.py` |
| 23. Connexions | Recherche locale par compte, navigateur ou IP et filtres En ligne, Inactives et Cet onglet, avec conservation des contrôles de révocation et de blocage. | Contrôles Connexions existants |
| 24. Recherche intelligente | Index local incrémental existant, synonymes techniques supplémentaires, cache de résultats borné à 30 requêtes et invalidé avec les données. Aucun appel de recherche au serveur. Réduction des reprogrammations du verrouillage lors des mouvements de souris. | `optimization_test.py`, `session_resume_test.py` |
| 25. Poids et structure | Documentation centralisée dans `documentation/`. Le checkout de publication de l’API 57 et ses dépendances sont sortis de `myapp`, après contrôle du commit publié et de l’absence de modifications. Les anciens travaux non intégrés restent préservés hors projet. Ce déplacement allège `myapp` mais ne libère pas d’espace disque global. | Chemins vérifiés, état Git propre du checkout déplacé, taille mesurée après nettoyage ; compilation et tests conservés |

## Portée de la protection

```mermaid
flowchart LR
  OK["Fourni"] --> A["Analyse réactive ClamAV<br>quarantaine chiffrée"]
  OK --> B["Surveillance système<br>selon privilèges et journaux"]
  NO["Non fourni"] --> C["Blocage avant ouverture<br>ou exécution"]
  NO --> D["Observation exhaustive<br>en temps réel"]
```

ClamAV assure ici une analyse réactive et une quarantaine chiffrée. Le parcours progressif des disques ne constitue pas un blocage avant ouverture ou exécution. Les liens, les fichiers partagés par liens physiques, les fichiers de plus de 64 Mo et les emplacements inaccessibles sont ignorés et comptabilisés. Une passe automatique examine au plus 100 fichiers nouveaux ou modifiés ; une passe manuelle, 2 000. Le curseur reprend ensuite son parcours plutôt que de recommencer indéfiniment par les premiers fichiers.

La surveillance système dépend des privilèges et des journaux disponibles. Un interpréteur lancé par Office ou une commande encodée est une observation à examiner, pas une preuve de malveillance. Les commandes lancées par le processus de l’agent sont exclues de cette règle. Les fonctionnalités ClamAV intégrées et le nouvel inventaire système concernent Windows ; Linux et macOS conservent leurs intégrations existantes.

Les volumes affichés additionnent les enregistrements sérialisés, y compris leurs pièces jointes chiffrées. Ils n’incluent pas le surcoût des enveloppes ni la facturation physique de D1. Le calcul ne renvoie jamais le contenu ou les noms des coffres des autres comptes à un utilisateur classique.

La mise en ligne du frontend GitHub Pages et le déploiement de l’API (hébergée à part) sont deux opérations distinctes. Les corrections de l’agent deviennent effectives sur les postes après leur mise à jour ; les essais locaux ne valent pas validation de chaque poste du parc.

## Validation et publication

### Reprise de la liste après les écarts signalés

Les 25 lignes ci-dessus ont été reprises avec leurs résultats attendus. La série actuelle comprend 101 tests Node ciblés et 20 suites navigateur sans fenêtre : rapport, coffre personnel et coffre local, groupes cumulatifs/imbriqués, utilisateurs, connexions, console des postes, journal, sections, EDR, formulaires et cycle de vie des quatre scans, PDF, bureau distant, terminal, fichiers, optimisation, reprise de session et paramètres. Les vérifications visent le comportement visible, la persistance et les refus serveur ; les anciens tests liés à des libellés ou nombres fixes de groupes ont été adaptés au modèle par action.

Les nouvelles régressions reproduisent : le dossier personnel visible, la perte d’historique après 2 000 événements, la fausse couverture WolfGuard issue d’un relevé Defender sans moteur propre, et la disparition des observations sans réponse à l’import d’une cartographie. Les PDF incluent maintenant la dernière adresse et l’ensemble des observations, même lorsqu’une adresse n’a pas répondu.

L’API a été déployée en **version 57**, source `b0c0cad1322a81a9baced4b505603fae139ab2db`, avec ses bindings et son audience conservés. Le checkout de publication et ses dépendances, propres et publiés, sont conservés hors de `myapp` dans `../WolfGuard-travaux-conserves-77d4c38/api-version-57`. Les artefacts de test devenus inutiles sont retirés du projet. Le build des agents et le contrôle des fichiers publiables sont vérifiés avant le push du frontend et des distributions.

**Restent à confirmer sur les postes réels :** l’installation de la version publiée, la mise à jour effective des signatures et les remontées de l’inventaire et de la surveillance système. La couverture EDR/ClamAV reste celle décrite dans « Portée de la protection » ; ces tests ne démontrent ni une surveillance exhaustive en temps réel, ni un blocage avant exécution.

### Première intégration

Le 21 novembre 2026, les tests ciblés de sécurité ont réussi (121 tests), ainsi que les contrôles complémentaires d’agents, antivirus, terminal, fichiers, permissions et rapports. Les 22 suites navigateur sélectionnées ont réussi, dont le nouveau parcours d’acceptation du rapport. La syntaxe PowerShell et l’application des ACL ont été vérifiées sans ouvrir de fenêtre ni utiliser les comptes réels.

Le frontend a été poussé sur `main`. Les octets de sa page d’entrée et du manifeste public des agents ont été comparés à ceux de la version publiée. L’API existante a été déployée en version 55, avec maintien de son audience et de ses bindings ; son endpoint public de statut répond avec l’origine du frontend autorisé. Les anciens travaux et caches ont été conservés dans un dossier voisin du projet, identifiable avec `git worktree list`.
