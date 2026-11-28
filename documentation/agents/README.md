# Agents associés aux postes

Les sources sont dans `agent/`. Les notices `LIRE-MOI.txt` et `LIRE-MOI-POSIX.txt` restent dans ce dossier car elles sont intégrées aux archives d'installation. Le [journal des alertes](journal.md) décrit le tableau à hauteur fixe, les événements horodatés de la fiche et la remontée des changements de protection.

```mermaid
flowchart LR
  subgraph poste["Poste"]
    AG["agent.mjs<br>association, échanges"]
    M["Modules<br>réseau, topologie, collecte,<br>protection, bureau, terminal, fichiers"]
    AG --- M
  end
  AG -- "HTTPS, jeton d'agent" --> API["API"]
```

Le moteur commun `agent.mjs` gère l'association et les échanges avec l'API ; des modules dédiés prennent en charge réseau, topologie, collecte, EDR, bureau, terminal et fichiers. Les opérations restent contrôlées côté serveur **et** par les règles de l'agent. Windows utilise des lanceurs PowerShell/C# et des composants de capture ; Linux et macOS des lanceurs shell et services utilisateur. Le composant de protection privilégié a son installation et ses droits propres : une mise à jour de l'agent utilisateur ne doit pas l'écraser. Pour le bureau Windows, les dépendances natives sont décrites dans `agent/remote-dependencies.json` et les modules `remote-*` ; le composant d'image doit être démarré depuis les ressources de la version courante.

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

L'association est **indépendante** de la connexion du compte navigateur. Un lien personnel permet une association unique pendant une heure ; les jetons d'agent restent hors des archives publiques. Les permissions se règlent poste par poste et restent limitées par les droits de section ([Droits](../droits.md)) ; les opérations déjà en cours sont révoquées lorsque les accès nécessaires disparaissent.

Dans le parc, le bouton **« Ajouter un poste »** ouvre une fenêtre consacrée à l'association : choix Windows, Linux ou macOS, installateur personnel ou lien à ouvrir sur un autre poste, puis confirmation automatique de son arrivée (ou signalement d'expiration). Cette fenêtre ne présente ni liste de postes, ni sélecteur du poste utilisé, ni commande de révocation ou de désinstallation. L'en-tête du parc ne contient qu'**un seul bouton d'ajout** : ne pas réintroduire un second accès de gestion dans la fiche.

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
| Au repos | un contact toutes les **15 minutes**, contact principal comme boucle de protection (`IDLE_POLL_MS` dans `agent/agent.mjs`) |
| Travail en cours (scan, bureau, terminal, fichiers, IA) | contact toutes les 4 s, protection toutes les 30 s, puis 2 min de plus |
| Action demandée depuis le site, y compris **Forcer la synchronisation** (commande `refresh`) | prise en compte **au prochain contact, 15 minutes au plus tard** |

Le serveur n'a aucun moyen d'appeler un poste : tout passe par ses contacts. Ses délais sont définis une seule fois dans `server/lib/wolfguard/presence.mjs` :

```mermaid
flowchart LR
  C["Dernier contact"] --> E["En ligne pendant 16 min"]
  C --> F["Relevé frais pendant 17 min"]
  Q["Travail en attente<br>scan, session distante, commande, IA"] --> V["Valable 20 min"]
  V --> S["Session distante : ses 20 min<br>commencent à l'acceptation"]
```

Ce rythme est ce qui permet d'héberger l'API sur l'offre gratuite de Cloudflare (100 000 requêtes par jour) : à 4 s, quelques postes l'épuiseraient. Les anciennes versions de l'agent (4 à 10 s) restent compatibles. Une session distante demandée garde ses 20 minutes complètes à partir de l'**acceptation** par le poste, pas de la demande ; la demande elle-même reste valable jusqu'à 20 minutes tant que le visionneur reste sur la page.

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

Les trois accès exigent un **accord local pour chaque session**. Le lanceur Windows affiche une popup native ; macOS utilise le dialogue système, Linux zenity, kdialog ou xmessage. Le **refus est le choix par défaut** et l'absence de réponse expire après 60 secondes. La capture, les commandes et l'accès aux fichiers ne sont ouverts qu'après acceptation, avec maintien du bail pendant l'attente. L'API exige `remote-consent-v1` et bloque les échanges avant l'accord. Un poste sans interface graphique ou sans outil de dialogue ne donne aucun accès distant. Les mises à jour et désinstallations déclenchées via le terminal suivent aussi cet accord ; les anciens agents restent actualisables par leur mise à jour autonome ou par un installateur local.

**Bureau Windows.** Tous les écrans apparaissent dans une image commune, selon leur disposition dans Windows (y compris à gauche ou au-dessus de l'écran principal) ; les coordonnées de souris suivent ce bureau complet. « Taille réelle » permet de faire défiler l'image, aussi en plein écran ; « Adapter à la fenêtre » revient à la vue complète. Les très grandes configurations sont réduites avant allocation, et l'image transmise reste limitée à 1600 × 1000. Un changement de disposition ou de résolution en cours de session demande une **reconnexion** et bloque les actions sur l'ancienne géométrie. Aucun sélecteur d'écran individuel n'est ajouté.

**Terminal Windows.** Les notifications de progression sont supprimées avant le premier chargement des modules PowerShell et les autres flux sont convertis en texte : le XML technique `#< CLIXML` n'apparaît plus. Résultats, avertissements, messages hôte, détails explicites et erreurs restent visibles en UTF-8, les erreurs conservent leur code d'échec, et le texte explicitement produit par la commande n'est pas filtré.

Contrôles : `node --test tests/terminal.test.mjs tests/remote.test.mjs`, puis `python tests/remote_desktop_test.py` et `python tests/remote_terminal_test.py` après compilation. Le shell est testé sans fenêtre ; écrans multiples et clics sont simulés, sans capturer ni piloter le bureau de l'utilisateur.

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

**Tableau.** Il occupe la hauteur disponible de l'écran, même avec un seul poste ; la molette et le défilement tactile restent dans la liste, les filtres, les commandes et le pied restent accessibles et les titres de colonnes restent en place. Sur téléphone, il devient des cartes avec les mêmes tris et filtres (une sélection de colonne et un bouton de sens remplacent les en-têtes), sans défilement horizontal.

**Fiche du poste.** Elle se répartit entre « Vue d'ensemble », « Protection », « Quarantaine », « Journal », « Outils » et « Détails ». La révocation se trouve **uniquement** dans « Détails → Retirer ce poste », avec confirmation : après succès, le poste disparaît du parc, son accès est refusé par l'API et toute sélection de ce poste est retirée ; une erreur conserve la fiche et permet de réessayer. Le raccourci « Désinstaller l'agent » ouvre la fenêtre de désinstallation sur ce poste.

**Sections nommées.** « Nouveau groupe » crée une section repliable ; elle peut être renommée ou supprimée (ses postes retournent dans « Sans groupe », sans supprimer ni désinstaller aucun agent). Une case par section sélectionne ses postes correspondant aux filtres, même repliée ; les plages Maj + clic suivent les lignes dépliées ; le mode « Tableau simple » garde la liste plate. Groupes, affectations, replis et mode d'affichage sont enregistrés dans les préférences existantes (espace chiffré pour le propriétaire, préférences de session isolées par compte pour les autres) : c'est une organisation de la vue, sans élargissement des droits.

**Sélection multiple.** Les cases sélectionnent plusieurs postes sans ouvrir leurs fiches ; la case générale agit sur les postes affichés, les postes cochés hors filtre sont conservés et comptés. Maj + clic sélectionne une plage, Ctrl/⌘ + clic ajoute ou retire un poste, Ctrl/⌘ + A sélectionne les postes affichés, Échap ou « Effacer » vide la sélection. Un rafraîchissement réussi retire les postes devenus inaccessibles. Le poste actif pour les outils reste indépendant des cases cochées.

**Actions groupées.** La barre propose la mise à jour des agents, la désinstallation distante, la réservation aux administrateurs (ou son retrait) et l'export CSV. Chaque commande demande une confirmation avec le nombre de postes, les noms et le nombre de postes éligibles ; droits, disponibilité et capacités sont vérifiés poste par poste, et les postes non éligibles sont ignorés avec un motif. Les commandes passent successivement par les mêmes services et contrôles serveur que les actions individuelles. « Arrêter la file » conserve la commande lancée et arrête les suivantes ; un verrouillage ou une sortie du parc interrompt aussi la suite. Le bilan distingue réussites, erreurs et postes ignorés (pour une désinstallation, la réussite indique uniquement son lancement). La visibilité réservée est modifiable par le propriétaire et les administrateurs seulement. L'export CSV ne contient que les postes cochés et neutralise les formules.

**Menu contextuel.** Clic droit, Maj + F10 ou appui long. Sur un poste coché au sein d'une sélection multiple, il cible tous les postes cochés et affiche leur nombre ; sur un poste non coché, il cible ce seul poste. Il donne accès à la fiche, au journal, à « Outils et diagnostics » et au déplacement vers un groupe existant ou nouveau ; il défile dans les limites de l'écran et garde la navigation au clavier.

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

La mise à jour télécharge uniquement les fichiers autorisés, contrôle le manifeste et les empreintes, puis attend le retour du poste avec la **version attendue** ; l'association est préservée. Un SHA-256 vérifié n'est **pas** une signature d'éditeur Windows : le binaire n'est pas signé Authenticode et l'achat d'un certificat a été abandonné ([Signature Windows](signature-windows.md)). Une mise à jour automatique ne s'exécute qu'après un contact authentifié sans travail : elle n'interrompt jamais un scan, une session distante ou une tâche IA.

Le bouton **« Désinstaller »**, à côté d'« Ajouter un poste », regroupe la désinstallation à distance et les fichiers de désinstallation locale Windows, Linux et macOS. La commande distante demande une confirmation nominative, un poste connecté avec `remote-terminal-v1`, les droits d'écriture Agents et Prise en main, et les droits correspondants sur le poste. Elle utilise le transport du terminal existant, contrôlé par l'API, sans exposer les jetons d'agent. Le désinstalleur est vérifié par son SHA-256, contrôle les chemins et les privilèges, puis démarre hors du service de l'agent ; aucune élévation interactive n'est demandée à distance. Sous Linux et macOS, un composant de protection système encore installé exige son retrait local par un administrateur ; Windows refuse aussi de retirer un composant privilégié sans les droits requis.

« Désinstallation lancée » confirme le **démarrage** du désinstalleur, pas la suppression de tous les fichiers : la déconnexion seule ne le prouve pas. Une réponse perdue après envoi affiche un résultat non confirmé et invite à vérifier sur le poste avant de réessayer. Aucun accès n'est révoqué automatiquement ; la révocation ne supprime pas les fichiers de l'agent. Validation sans action sur un poste : `node --test tests/agent-removal.test.mjs` et `python tests/agent_removal_ui_test.py`.

## Protection depuis la fiche du poste

L'ancienne page EDR et son raccourci sont supprimés. Les commandes antivirus et la politique sont dans **Protection**, les fichiers isolés dans **Quarantaine**, les événements et leur acquittement dans **Journal**. Les onglets appartiennent à la même fiche et conservent le poste ciblé ; une actualisation garde les champs en cours et le focus, et changer de poste ou fermer la fiche demande confirmation pour une politique modifiée. Les commandes ne passent jamais sur le poste sélectionné pour un autre outil. Détail et limites : [Antivirus](../antivirus.md).

## Journal de l'agent

Protection → **Récupérer le journal** demande à l'agent ses 400 derniers messages depuis son démarrage et, sous Windows, la fin du fichier `agent.log` du lanceur (32 Ko). Les jetons, empreintes longues et valeurs de type mot de passe sont masqués **sur le poste** avant l'envoi ; le journal est limité à 64 000 caractères et chiffré sur le serveur. Il se consulte depuis « Dernières actions » (**Voir le journal**) et se télécharge en `.txt`. La liste des actions n'affiche jamais son contenu : `GET /api/edr/command-logs` le lit à la demande avec le droit `edr.manage` sur ce poste. Le bouton n'apparaît que pour un agent qui annonce la capacité `agent-logs-v1`, donc après sa mise à jour. Sources : `agent/recent-log.mjs`, `agent/endpoint.mjs`, `endpoints.mjs`, `app/js/ui/agent-protection.js` ; test `tests/agent-logs.test.mjs`.

## Packaging et tests

```powershell
python scripts/package-agent.py --check
```

La reconstruction normale passe par `npm run build`. Le packaging utilise des listes de fichiers autorisés : ajouter un module source à une archive exige de mettre à jour ce contrat et les tests. Les fichiers publics produits vivent dans `app/downloads/` et `docs/downloads/`.

Les tests Node des agents et contrats s'exécutent sur des données temporaires. **Ne pas lancer** les tests de capture, de saisie, de clics, de fenêtres natives ou de modification des protections sur le poste de l'utilisateur sans demande explicite. Parcours ajout → installation → fiche → révocation : `python tests/enrollment_workspace_test.py` ; installateurs, poste sélectionné, outils et mobile : `tests/agents_console_test.py` ; hauteur fixe, molette, sélections, confirmations groupées, erreurs partielles, annulation de file, export CSV : `tests/agents_bulk_test.py` ; sections nommées, persistance, affectations, replis et menu contextuel : `tests/fleet_groups_test.py`.

La procédure [Signature Windows](signature-windows.md) reste facultative et exige un certificat reconnu réellement disponible ; l'utilisateur a abandonné l'achat, ne pas le relancer automatiquement.
