# WolfGuard Antivirus (ClamAV)

Moteur libre intégré, choisi par le propriétaire. **Couverture : surveillance réactive avec parcours progressif des disques locaux Windows, sans blocage avant ouverture ou exécution.** Le statut vient de WolfGuard/ClamAV, indépendamment de Defender ; Defender et le pare-feu restent actifs. Ce n'est pas un antivirus inscrit au Centre de sécurité Windows ni un EDR complet. Windows x64 uniquement : Linux et macOS gardent leur collecte native.

## Activation

```mermaid
flowchart TD
  P["Politique Protéger reçue du relais authentifié"] --> I["Installation du moteur<br>ClamAV épinglé, SHA-256 imposé"]
  I --> S["Téléchargement et vérification des signatures"]
  S --> A["Surveillance activée"]
  A --> H["Signatures vérifiées chaque heure"]
  O["Mode Observer ou pause explicite"] -. "annule l'installation en cours" .-> I
  E["Échec ou interruption"] -. "nouvel essai après 1 h" .-> I
```

Aucune commande ni navigateur ouvert ne sont nécessaires. « Réessayer l'installation » reste un recours immédiat. Une pause explicite est conservée après redémarrage. Prévoir plusieurs Go libres : le moteur extrait pèse environ 940 Mo et n'est pas dans le petit installateur (le poste le télécharge). ClamAV tourne comme programme séparé (licence GNU GPL v2), sans lier `libclamav`. La version est fixée par `agent/antivirus-dependencies.json` ; les mises à jour de l'agent diffusent la suivante.

## Analyse

```mermaid
flowchart LR
  R["Racines : disques locaux fixes"] --> W["Parcours progressif<br>fichiers nouveaux ou modifiés,<br>30 s après la passe précédente"]
  W --> L["Limites<br>profondeur 64, 10 000 visités,<br>64 Mo par fichier, lots de 20"]
  L --> C["Copie privée des octets lus"]
  C --> V["Verdict ClamAV"]
  V -- "détection" --> Q["Vérification de l'identité et de l'empreinte<br>puis quarantaine"]
```

Une passe automatique examine au plus 100 fichiers, une passe manuelle 2 000. Ignorés et comptabilisés : volumes réseau, liens et jonctions, fichiers à liens physiques multiples, fichiers OneDrive seulement dans le cloud, emplacements inaccessibles. Un fichier modifié ou un lien n'est jamais supprimé automatiquement. L'EDR ajoute un inventaire système (processus, services, connexions, démarrage, journaux System et Security selon les privilèges) ; un interpréteur lancé par Office est une observation, pas une preuve.

## Quarantaine

```mermaid
flowchart LR
  F["Fichier détecté"] --> E["Chiffré AES-256-GCM<br>IV aléatoire, métadonnées authentifiées"]
  E --> K["Clé protégée par DPAPI<br>du compte de l'agent, ACL restreintes"]
  K --> ST["Magasin local<br>ne jamais supprimer sa clé"]
  ST --> RE["Restaurer<br>sans écraser un fichier existant"]
  ST --> SU["Supprimer la copie<br>définitif"]
```

Dans la fiche du poste : **Protection** (installation, analyse, signatures, activation, politique, suivi des actions) et **Quarantaine** (recherche, restauration, suppression ; confirmation obligatoire). Le poste doit être connecté, ses relevés récents et les droits `edr.*` valides. Un administrateur local ou un compte d'agent compromis peut encore atteindre le magasin.

## Maintenance et validation

- Les installations et actualisations confirmées ou en échec apparaissent dans le [journal du poste](agents/journal.md).
- Tester les scripts PowerShell distribués en UTF-8 avec BOM et le runtime de l'agent ; le packaging refuse toute erreur de syntaxe des scripts Windows.
- Un périmètre vide ne confirme pas la protection ; un ancien relevé Defender n'établit pas l'état WolfGuard.
- Tests : `node --test tests/antivirus.test.mjs tests/antivirus-api.test.mjs tests/antivirus-auto.test.mjs tests/endpoint.test.mjs`, `python tests/antivirus_workspace_test.py`. Ils n'exécutent pas le moteur sur le poste de développement.
- Les essais synthétiques ne valident pas chaque poste du parc : l'installation réelle, la mise à jour des signatures et les remontées se confirment sur les postes.
