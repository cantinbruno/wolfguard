# Décisions à conserver

Choix fonctionnels du propriétaire. Si une nouvelle demande en change un explicitement, mettre à jour le code **et** cette page ensemble. En cas de conflit, l'entrée la plus récente remplace la plus ancienne.

```mermaid
flowchart LR
  D["Demande du propriétaire"] --> R["Règle en vigueur<br>(tableau ci-dessous)"]
  R --> C["Code et tests"]
  R --> H["Frise des demandes"]
  N["Nouvelle demande contraire"] --> R
```

## Règles en vigueur

| Sujet | Décision |
| --- | --- |
| Hébergement | Site sur GitHub Pages (`wolfguard.wavetools.fr`). **API sur Cloudflare Worker + D1, offre gratuite, sans R2** (R2 exige une carte). L'ancien Sites reste en maintenance, lecture seule, comme retour arrière. Rien de payant. |
| Publication | Vérifications, commit et `git push origin main` explicite après chaque tâche ; GitHub Actions recompile et teste chaque push sans la clé réelle du lien. Surveillance Windows désactivée. |
| Documentation | Dans `documentation/`, en schémas et tableaux brefs ; court `README.md` à la racine ; pas de README dans `server/`. |
| Sessions | 4 h d'inactivité et 24 h au plus après la connexion ; rafraîchissements et requêtes de fond ne sont pas de l'activité. |
| MFA | Authenticator, « Changer de téléphone » ; l'ancien facteur reste actif jusqu'à la confirmation du nouveau ; codes de secours conservés. |
| Données | Partage et permissions conservés ; le serveur peut déchiffrer pour filtrer (ne pas parler de chiffrement de bout en bout). Import et export chiffrés par code de transfert, par ajout de copies. |
| Droits | Uniquement par groupes d'accès dans Paramètres → Groupes, sans surcharge individuelle ; groupes cumulatifs, imbriqués, refus explicites prioritaires ; section sans groupe invisible ; propriétaire protégé. **Rôles simples** (Invité, Observateur, Éditeur, Administrateur) par-dessus les groupes. |
| Sections de postes | Sections nommées, repliables, sélection multiple, clic droit sur la sélection ; leurs groupes lecture et écriture suivent leur cycle de vie. |
| Agents | **Un contact toutes les 15 minutes** au repos, rythme rapide pendant un travail ; synchronisation forcée prise en compte au prochain contact. |
| Antivirus | ClamAV intégré (Windows x64) : installation automatique avec la politique Protéger, signatures vérifiées chaque heure, quarantaine chiffrée, analyse réactive sans blocage avant exécution ; Defender conservé. |
| Prise en main | Bureau, Terminal et Fichiers exigent à chaque session l'accord du poste par popup ; refus par défaut après 60 s ; aucune action avant l'accord. |
| Interface Sécurité | « Ajouter un poste » = association seule ; « Désinstaller » regroupe désinstallation distante et locale ; révocation uniquement dans Détails ; fiche inspirée de FortiClient EMS ; adaptée au mobile. |
| Paramètres | Fenêtres centrées, 1280 × 820 px au plus (marge 48 px) ; un seul onglet « Mon compte » ; onglet **Journal** (30 jours). |
| Rapports | PDF uniquement : par poste dans l'Historique de la fiche, consolidé du parc depuis État du parc. |
| Windows | Procédure Authenticode préparée ; l'achat d'un certificat est abandonné : ne pas le relancer ni annoncer une signature reconnue. |
| Dépôt | Aucune mention d'outil de développement personnel, aucune ligne de co-auteur, aucune mention de version de l'application. |
| Tests | Aucun test qui ouvre une fenêtre ou injecte clavier ou souris sans demande explicite ; Playwright sans fenêtre. |

## Frise des demandes

```mermaid
timeline
  title Demandes du propriétaire, novembre 2026
  20 nov : Droits uniquement par groupes
         : Sections de postes
  21 nov : Groupes d'accès par section et par action
         : Rapport d'intégration en 25 points
  26 nov : Intégration continue et nettoyage
         : Accord distant par popup
         : Protection dans la fiche du poste
         : Rapports PDF par poste
  27 nov : Essais de code par IP, session de 24 h, journal d'un mois
         : Fonctions du coffre, modèles, historique, recherche, thèmes
  28 nov : Migration vers Cloudflare, D1 seul
         : Agents toutes les 15 minutes
         : Rôles simples
```

| Date | Demande, en une ligne |
| --- | --- |
| 28 nov | Quitter Sites pour un hébergement gratuit (Cloudflare, D1 seul) ; agents toutes les 15 minutes ; un seul snapshot précédent ; images de bureau supprimées dès la fin de session ; refonte des droits en rôles ; documentation en schémas. |
| 27 nov | Essais de code limités par IP, clé du lien exigée avant toute connexion, session plafonnée à 24 h, HSTS durci, onglet Journal de 30 jours ; retirer toute mention d'outil de développement. |
| 26 nov | Vérification GitHub Actions à chaque push, nettoyage de l'inutile sans changer de fonction ; accord distant par popup ; rapports PDF seulement dans l'Historique du poste ; groupes métier d'abord, groupes automatiques dans une vue avancée ; page EDR supprimée au profit de la fiche du poste ; terminal sans CLIXML ; écrans multiples ; import et export chiffrés ; recherche des groupes, droits effectifs ; Blocage avec Spamhaus DROP et 404 sur IP bloquée. |
| 21 nov | Groupes cumulatifs `GG_Acces_<Nom>_lecture` et `_ecriture` par section, `GG_Acces_Application_administrateur` pour l'accès complet ; droits « comme dans un AD » (groupes imbriqués, refus explicites, droits effectifs) ; antivirus : tester les scripts distribués en UTF-8 avec le runtime de l'agent, état WolfGuard indépendant de Defender. |
| 20 nov | Les groupes deviennent la référence d'accès aux postes ; « section » pour les machines, « groupes » pour les utilisateurs ; tous les droits depuis Paramètres, sans raccourci ni exception individuelle ; coffre ouvert directement dans le dossier de l'adresse mail. |

Avant de reprendre un chantier, examiner aussi les changements Git en attente : une documentation du source local ne prouve pas que tout est déjà en production.

## Historique détaillé des demandes

### 28 novembre 2026 — Migration, agents et droits

Quitter Sites pour un hébergement gratuit : Cloudflare Worker et D1 seul (R2 exige une carte). Ne jamais régénérer les clés, préserver comptes, droits et associations des agents, garder l’ancien hébergement en maintenance comme retour arrière. Agents : un contact toutes les 15 minutes, synchronisation forcée prise en compte au prochain contact. Garder un seul snapshot précédent et supprimer les images de bureau dès la fin de session. Refonte des droits par utilisateur en rôles simples (Invité, Observateur, Éditeur, Administrateur) au-dessus des groupes. Documentation en schémas, avec leur explication complète.
