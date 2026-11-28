# WolfGuard Antivirus avec ClamAV

L'utilisateur a choisi un **moteur libre intégré**. L'agent Windows x64 intègre l'installation de ClamAV, ses mises à jour de signatures, l'analyse réelle des contenus et une quarantaine chiffrée réversible. L'antivirus natif et le pare-feu restent actifs.

**Couverture : surveillance réactive avec parcours progressif des disques locaux Windows accessibles, sans interception avant ouverture ou exécution.** Le statut antivirus est calculé à partir de WolfGuard/ClamAV, indépendamment de Defender. Cette intégration n'est pas un antivirus inscrit au Centre de sécurité Windows ni un EDR complet. Linux et macOS conservent leur collecte native ; aucun moteur WolfGuard n'y est activé.

## Activation sur un poste

```mermaid
flowchart TD
  P["Politique Protéger reçue du relais authentifié"] --> I["Installation du moteur<br>ClamAV épinglé, SHA-256 imposé"]
  I --> S["Téléchargement et vérification des signatures"]
  S --> A["Surveillance activée"]
  A --> H["Signatures vérifiées chaque heure"]
  O["Mode Observer ou pause explicite"] -. "annule l'installation en cours" .-> I
  E["Échec ou interruption"] -. "nouvel essai après 1 h" .-> I
```

1. Installer ou mettre à jour l'agent Windows x64 depuis les fichiers publiés.
2. Dès que l'agent associé reçoit sa politique « Protéger », il installe le moteur officiel et télécharge ses signatures, **sans commande d'installation ni navigateur ouvert**.
3. La surveillance n'est activée qu'après confirmation de l'installation et des signatures. Les agents déjà associés bénéficient du même amorçage après leur mise à jour.
4. Dans Sécurité → fiche du poste → Protection, vérifier versions, signatures, dossiers couverts et erreurs. « Réessayer l'installation » reste un recours immédiat après un échec.

L'installation automatique concerne Windows x64 en mode « Protéger » et attend une politique reçue du relais authentifié : un état ancien ou une absence de connexion ne suffit pas. « Observer » empêche l'amorçage et suspend la surveillance. Une **pause explicite** est conservée après redémarrage, y compris les anciens états sauvegardés désactivés, et n'est pas annulée par l'automatisation ; les signatures d'un moteur installé restent entretenues sans reprendre la surveillance. Un téléchargement ou une première mise à jour interrompus sont retentés automatiquement après une heure, avec un délai mémorisé entre les redémarrages. Le mode Observer, une pause ou l'arrêt de l'agent annulent l'installation en cours. Une commande en attente ou un téléchargement terminé ne valent pas installation opérationnelle. Les installations et actualisations, confirmées ou en échec, apparaissent dans le [journal du poste](agents/journal.md).

## Moteur et signatures

Le manifeste `agent/antivirus-dependencies.json` fixe **ClamAV 1.5.5 Windows x64** : archive officielle de 225 800 047 octets, SHA-256 imposé, téléchargement HTTPS limité aux domaines de distribution GitHub autorisés. Taille, SHA-256 et chemins du scanner et de FreshClam ont été contrôlés sur l'archive téléchargée, sans exécution du moteur sur le poste de développement. L'archive est extraite dans un dossier protégé ; chemins sortants, doublons, liens et extractions excessives sont refusés. Une installation interrompue ne devient pas le moteur actif et peut être relancée ; les exécutables sont contrôlés à la reprise de l'agent.

Le moteur extrait pèse environ **940 Mo** : prévoir plusieurs Go libres pour l'archive, les bases, les copies temporaires et la quarantaine. Il n'est pas inclus dans le petit installateur : le poste le télécharge à l'activation.

**FreshClam** télécharge et vérifie les bases officielles. L'agent vérifie les signatures **toutes les heures**, même si les bases présentes sont récentes et si le site est fermé ; les vérifications DNS officielles et les mises à jour différentielles restent activées, et le délai entre les essais est mémorisé après un échec et un redémarrage. « Actualiser les signatures maintenant » permet une demande immédiate. L'état affiche la date réelle du contenu CVD/CLD, pas celle du fichier. Des bases absentes ou âgées de plus de deux jours empêchent de confirmer une mise à jour et de conclure qu'un fichier est sain.

Le moteur reste **épinglé** à une version validée : les mises à jour autonomes de l'agent diffusent le manifeste suivant et déclenchent l'installation de sa version, donc une ancienne version installée n'empêche pas la montée automatique. L'agent ne télécharge jamais une version arbitraire sans son empreinte approuvée. ClamAV tourne comme **programme séparé** (licence GNU GPL v2 et notices conservées dans l'archive officielle) : l'intégration ne modifie pas la licence du reste du projet et ne lie pas directement `libclamav`. Sources : [publication officielle](https://github.com/Cisco-Talos/clamav/releases/tag/clamav-1.5.5), [libclamav et licence](https://docs.clamav.net/manual/Development/libclamav.html).

## Analyse et limites

```mermaid
flowchart LR
  R["Racines : disques locaux fixes"] --> W["Parcours progressif<br>fichiers nouveaux ou modifiés,<br>30 s après la passe précédente"]
  W --> L["Limites<br>profondeur 64, 10 000 visités,<br>64 Mio par fichier, lots de 20"]
  L --> C["Copie privée des octets lus"]
  C --> V["Verdict ClamAV"]
  V -- "détection" --> Q["Vérification de l'identité et de l'empreinte<br>puis quarantaine"]
```

Les racines Windows sont les disques locaux fixes remontés par `Win32_LogicalDisk` ; avant leur découverte, la racine du disque du compte est utilisée. Le parcours comprend les répertoires accessibles des autres comptes selon les droits du service. **Non couverts** : volumes réseau, liens et jonctions, fichiers OneDrive seulement présents dans le cloud. Consulter les racines effectivement remontées et le compteur des fichiers ignorés.

La surveillance vérifie les fichiers nouveaux ou modifiés, 30 secondes après la fin de la passe précédente ; un curseur reprend le parcours pour ne pas laisser les derniers répertoires sans visite (il n'est pas persisté après un redémarrage de l'agent). Limites : profondeur 64, 10 000 fichiers visités par passe, **100 fichiers examinés automatiquement ou 2 000 manuellement**, 64 Mio par fichier, analyse des archives bornée ; un lot contient 20 fichiers et 64 Mio au plus. Les opérations sont annulables et une analyse dure dix minutes au maximum. La mise en route du scanner et la taille des bases peuvent ajouter un délai notable. Une limite ou une erreur est signalée **sans produire un verdict sain**. Cette couverture ne détecte pas toutes les menaces, les attaques en mémoire ni un processus déjà exécuté.

L'**EDR** ajoute un inventaire système et des observations indépendantes des fichiers : processus, services, connexions, démarrage et certains événements des journaux System et Security (les limites d'accès aux journaux sont remontées). Événements et rapports terminés sont conservés 30 jours côté serveur ; voir le [suivi du rapport](integration-rapport.md).

Le moteur analyse une **copie privée** des octets lus et chaque verdict est associé au chemin exact de cette copie. Après une détection, l'agent revérifie l'identité et l'empreinte du fichier avant de le déplacer. Un fichier modifié, un lien, un fichier à liens multiples ou une action non confirmée n'est **jamais supprimé automatiquement**.

## Quarantaine et droits

```mermaid
flowchart LR
  F["Fichier détecté"] --> E["Chiffré AES-256-GCM<br>IV aléatoire, métadonnées authentifiées"]
  E --> K["Clé protégée par DPAPI<br>du compte de l'agent, ACL restreintes"]
  K --> ST["Magasin local<br>ne jamais supprimer sa clé"]
  ST --> RE["Restaurer<br>sans écraser un fichier existant"]
  ST --> SU["Supprimer la copie<br>définitif"]
```

Les commandes sont intégrées à la fiche du poste, sans page EDR séparée. **Protection** réunit installation, analyse, signatures, activation ou suspension et politique ; **Quarantaine** présente les fichiers isolés avec recherche, Restaurer et Supprimer la copie (deux actions avec confirmation) ; les alertes s'acquittent depuis **Journal**. Pour envoyer une commande, le poste doit être connecté, ses relevés récents et les droits de gestion accordés ; les résultats restent en attente jusqu'à leur confirmation par l'agent.

Contenu et métadonnées sont chiffrés en **AES-256-GCM** (IV aléatoire, données authentifiées distinctes). La clé aléatoire est protégée par **DPAPI** pour le compte Windows de l'agent ; les ACL limitent le magasin au compte autorisé, aux administrateurs et à SYSTEM, et une exécution élevée protège aussi son écriture contre le jeton non élevé. Cela ne rend pas le magasin inaccessible à un administrateur ou à un compte d'agent compromis. **Ne pas supprimer sa clé** : elle est nécessaire à la restauration.

Le magasin est dans le dossier de données de l'agent, sous `antivirus/`, limité à 100 entrées et 2 Gio. Sur un autre volume, un déplacement peut échouer : le fichier original est alors conservé et la détection reste non résolue. Un échec nécessitant une récupération manuelle bloque la suppression de sa copie de secours, et aucun nettoyage ne doit effacer une récupération encore nécessaire. La **restauration** ne remplace jamais un fichier existant, reste dans le périmètre du poste et exige une confirmation ; un fichier restauré peut être détecté de nouveau au passage suivant. « Supprimer la copie » efface la copie chiffrée, sans promettre de supprimer un original dont le déplacement a échoué.

Toutes les commandes passent par les droits `edr.manage` et les restrictions **poste par poste**, contrôlés à la demande, à l'attribution et au résultat. Les requêtes ne transportent pas un chemin libre à supprimer ou restaurer, mais un **identifiant opaque** local. Une révocation ou une expiration annule une commande en cours au prochain échange ; la suspension peut annuler une analyse ou une installation déjà attribuée. Les états hors ligne sont présentés comme non confirmés. Aucun contenu de fichier analysé n'est envoyé au serveur : chemins et verdicts remontent dans la télémétrie chiffrée existante.

## Maintenance et validation

```mermaid
flowchart LR
  S["Scripts PowerShell sources"] --> PK["Packaging<br>analyse de la syntaxe avec les octets<br>et l'encodage de l'archive"]
  PK --> OK["Distribution"]
  PK -. "erreur de syntaxe" .-> X["Packaging refusé"]
```

### Incident de collecte Windows du 21 novembre 2026

Sur le poste associé, ClamAV 1.5.5 et les bases étaient présents, mais la version distribuée de `endpoint.ps1` échouait avant toute remontée EDR : des apostrophes typographiques dans deux chaînes entre apostrophes simples étaient prises pour des délimiteurs par PowerShell lorsque le fichier empaqueté était décodé en UTF-8 avec BOM (le fichier source sans BOM ne reproduisait pas l'échec). Les messages concernés et ceux du désinstalleur n'utilisent plus de formulation ambiguë. Le packaging Windows analyse désormais la syntaxe de **tous** les fichiers PowerShell avec les octets et l'encodage de l'archive ; `tests/agent_powershell_package_test.py` vérifie le refus d'un exemple cassé et exécute uniquement la collecte du fichier empaqueté, sans modifier les protections du système. Deux autres défauts de redémarrage ont été corrigés : le disque parent du magasin antivirus était retiré du périmètre initial (le disque système est maintenant surveillé dès le démarrage, seul le magasin privé est exclu), et un moteur présent avec des signatures valides gardait parfois le message « pas encore installé ». Un périmètre vide n'est jamais déclaré prêt.

### Reprise du poste du 26 novembre 2026

Le poste installé restait connecté mais échouait à chaque collecte EDR : l'analyse syntaxique de son `endpoint.ps1` donnait cinq erreurs, car les corrections ci-dessus n'étaient pas encore publiées. La nouvelle distribution les intègre et vérifie le fichier réellement empaqueté avant publication. La collecte Windows et l'état ClamAV sont désormais **indépendants** : une défaillance de PowerShell conserve la remontée antivirus et la réception de la politique ; une défaillance du magasin antivirus conserve l'inventaire Windows et le pare-feu. Le relevé précise les éléments non confirmés et ne déclare pas le poste protégé à partir d'un état partiel. Le compte du processus n'est jamais présenté comme l'utilisateur interactif. L'état technique `protection-connected` n'est écrit qu'après réception du relevé par l'API et lecture de sa politique, ce qui distingue la connexion générale de l'agent d'une remontée EDR acceptée, sans consigner de jeton ni de contenu. Après mise à jour, le poste concerné a remonté un relevé accepté, santé `protected`, moteur installé et activé, signatures à jour, disque `C:\` couvert, zéro erreur : un contrôle ponctuel qui ne remplace pas le suivi des relevés suivants.

Sources : `agent/antivirus.mjs`, `antivirus-engine.mjs`, `antivirus-store.mjs`, `antivirus-windows.ps1`, `agent/endpoint.mjs`, `server/lib/wolfguard/antivirus-spec.mjs`, `endpoints.mjs`, `app/js/ui/agent-protection.js`.

```powershell
node --test tests/antivirus-startup.test.mjs tests/antivirus-auto.test.mjs tests/antivirus.test.mjs tests/antivirus-api.test.mjs tests/endpoint.test.mjs
python tests/agent_powershell_package_test.py
python tests/antivirus_workspace_test.py
python scripts/package-agent.py --check
```

Les tests couvrent les erreurs de moteur, téléchargements altérés, limites, substitutions, stockage chiffré, restauration sans écrasement, commandes annulées, droits révoqués, compatibilité des anciens agents et interface mobile. Le moteur officiel et ses bases ont aussi été exécutés sur des fichiers témoins inoffensifs isolés. Ces contrôles ne constituent ni une certification antivirus ni un audit indépendant, et aucun pilote, exclusion Defender ou changement des protections du poste de l'utilisateur n'est nécessaire.

Le blocage préventif Windows reste un chantier distinct : [ClamOnAcc concerne Linux](https://docs.clamav.net/manual/OnAccess.html). Un éventuel minifiltre Windows devrait aussi traiter [son intégration](https://learn.microsoft.com/en-us/windows-hardware/drivers/ifs/creating-an-inf-file-for-a-minifilter-driver) et [sa signature](https://learn.microsoft.com/en-us/windows-hardware/drivers/dashboard/code-signing-reqs). L'achat d'un certificat est abandonné : ne pas engager cette démarche sans nouvelle demande.
