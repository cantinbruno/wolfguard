"""Contenu des schémas de documentation/. Les mots entre <b></b> sont mis en gras."""

POSTERS = [
    {
        'file': '01-vue-d-ensemble',
        'title': 'WolfGuard : vue d\'ensemble',
        'subtitle': 'Application privée : fiches Mémo, coffre-fort chiffré, parc de postes avec agents, scans, antivirus et prise en main à distance. Trois morceaux, trois façons de les publier.',
        'parts': [
            {'kind': 'flow', 'items': [
                {'title': 'Site', 'tone': 'blue', 'arrow': 'page d\'entrée<br>chiffrée', 'lines': ['Pages statiques sur <b>GitHub Pages</b>', 'wolfguard.wavetools.fr', 'Généré dans <code>docs/</code> par <code>npm run build</code>', 'Sans clé du lien : fausse page « introuvable »']},
                {'title': 'Navigateur', 'tone': 'violet', 'arrow': 'HTTPS<br>jeton de session', 'lines': ['Interface <code>app/</code> + <code>browser/</code>', 'Espace chiffré <b>AES-256-GCM</b> dans le navigateur', 'Cache local chiffré']},
                {'title': 'API', 'tone': 'green', 'arrow': 'une base<br>D1', 'lines': ['<b>Worker Cloudflare</b> gratuit', '<code>server/standalone</code> → <code>handleAPI</code>', 'Comptes, sessions, droits, postes, coffre chiffré']},
                {'title': 'Base D1', 'tone': 'slate', 'lines': ['<code>wolfguard-db</code>, région WEUR', 'Objets chiffrés stockés dans D1 (pas de R2)', 'Limite gratuite : 500 Mo']},
            ]},
            {'kind': 'grid', 'cols': 2, 'items': [
                {'title': 'Agents sur les postes', 'tone': 'amber', 'lines': ['Windows, Linux, macOS', '<b>Un contact toutes les 15 minutes</b> au repos', 'Jeton d\'agent propre à chaque poste', 'Mise à jour autonome depuis <code>docs/downloads/</code>']},
                {'title': 'Ancien hébergement Sites', 'tone': 'red', 'lines': ['En maintenance, <b>lecture seule</b>', 'Gardé provisoirement comme retour arrière', 'Ne plus rien y publier']},
            ]},
            {'kind': 'title', 'text': 'Qui publie quoi'},
            {'kind': 'table', 'head': ['Morceau', 'Dossier source', 'Pour publier'], 'rows': [
                ['Site', '<code>app/</code>, <code>browser/</code> → <code>docs/</code>', '<code>npm run build</code>, commit, <code>git push origin main</code> (GitHub Pages)'],
                ['API', '<code>server/</code>', '<code>npx wrangler deploy</code> depuis <code>server/standalone</code> : un push ne la déploie pas'],
                ['Agents', '<code>agent/</code>', '<code>npm run build</code> prépare les archives ; les agents se mettent à jour seuls'],
            ]},
        ],
    },
    {
        'file': '02-connexion-et-securite',
        'title': 'Connexion et sécurité',
        'subtitle': 'Trois verrous avant de voir une donnée : le lien privé, le code personnel avec Authenticator, puis une session courte. Les données sont chiffrées dans le navigateur.',
        'parts': [
            {'kind': 'flow', 'items': [
                {'num': '1', 'title': 'Lien privé', 'tone': 'blue', 'arrow': 'clé valide', 'lines': ['Clé <code>?access=</code> dans le lien', 'Vérifiée par le serveur avant toute connexion', 'Sans elle : fausse page « introuvable »']},
                {'num': '2', 'title': 'Code + MFA', 'tone': 'violet', 'arrow': 'identité<br>prouvée', 'lines': ['Code personnel de <b>8 chiffres</b>', 'Code Authenticator (MFA)', 'Codes de secours conservés']},
                {'num': '3', 'title': 'Session', 'tone': 'green', 'arrow': 'jeton<br>256 bits', 'lines': ['<b>4 h</b> après la dernière activité réelle', '<b>24 h</b> au plus après la connexion', 'Les requêtes de fond ne comptent pas']},
                {'num': '4', 'title': 'Espace ouvert', 'tone': 'amber', 'lines': ['Déchiffré <b>dans le navigateur</b>', 'Verrouillage = tout est refermé', 'Droits appliqués par le serveur']},
            ]},
            {'kind': 'title', 'text': 'Protections du serveur'},
            {'kind': 'grid', 'cols': 3, 'items': [
                {'title': 'Essais limités par IP', 'tone': 'red', 'lines': ['5 s de plus à chaque échec', '15 minutes au plus', 'Une vérification à la fois', 'Jamais d\'en-tête <code>X-Forwarded-For</code> du client']},
                {'title': 'Réseaux bloqués', 'tone': 'red', 'lines': ['Blocages manuels', 'Liste <b>Spamhaus DROP</b>', 'Une adresse bloquée reçoit un <b>404</b> comme une page inconnue']},
                {'title': 'Transport et API', 'tone': 'slate', 'lines': ['HTTPS imposé (HSTS 2 ans)', 'CORS limité au site', 'JSON validés : taille, profondeur, types', 'Chaque route contrôle mode et droit']},
            ]},
            {'kind': 'callout', 'tone': 'amber', 'text': '<b>À savoir :</b> le serveur détient les clés nécessaires pour déchiffrer le coffre afin de filtrer selon les droits. Ce n\'est donc pas du chiffrement de bout en bout : ne jamais le présenter ainsi. Changer de téléphone : l\'ancien facteur reste actif jusqu\'à la confirmation du nouveau.'},
        ],
    },
    {
        'file': '03-droits-et-roles',
        'title': 'Droits et rôles',
        'subtitle': 'Tous les droits passent par des groupes d\'accès (Paramètres → Groupes), jamais par une exception individuelle. Quatre rôles simples posent les groupes à ta place.',
        'parts': [
            {'kind': 'flow', 'items': [
                {'title': 'Utilisateur', 'tone': 'violet', 'arrow': 'membre de', 'lines': ['Un compte par personne', 'Rôle choisi dans Paramètres → Utilisateurs']},
                {'title': 'Groupes métier', 'tone': 'blue', 'arrow': 'inclut', 'lines': ['Ex. équipe Support', 'Un groupe peut en contenir d\'autres', 'Droits cumulés']},
                {'title': 'Groupes d\'accès', 'tone': 'green', 'arrow': 'donnent', 'lines': ['<code>GG_Acces_&lt;Section&gt;_lecture</code>', '<code>GG_Acces_&lt;Section&gt;_ecriture</code>', 'Un groupe par action (créer, modifier…)']},
                {'title': 'Autorisations', 'tone': 'amber', 'lines': ['Lecture, écriture, actions précises', 'Section sans groupe = <b>invisible</b>']},
            ]},
            {'kind': 'title', 'text': 'Les quatre rôles'},
            {'kind': 'table', 'head': ['Rôle', 'Ce qu\'il contient'], 'rows': [
                ['Invité', 'Aucun groupe automatique. Rôle des nouveaux comptes : toutes les sections invisibles.'],
                ['Observateur', 'Toutes les sections en <b>lecture</b>, sections de postes comprises.'],
                ['Éditeur', 'Toutes les sections en <b>écriture</b>, sauf « Utilisateurs et droits » en lecture.'],
                ['Administrateur', '<code>GG_Acces_Application_administrateur</code> : écriture partout, utilisateurs, droits et connexions.'],
                ['Propriétaire', 'Le compte d\'origine, protégé, tous les droits. Ne s\'attribue pas à un autre compte.'],
            ]},
            {'kind': 'grid', 'cols': 3, 'items': [
                {'title': 'Un refus gagne toujours', 'tone': 'red', 'lines': ['Un refus explicite actif est prioritaire', 'Même sur un groupe administrateur', 'Seul le propriétaire y échappe']},
                {'title': 'Coffres personnels', 'tone': 'violet', 'lines': ['Chaque compte a le sien, administrateurs compris', 'Dossier au nom de l\'adresse mail', 'Un coffre n\'est lisible que par son compte']},
                {'title': 'Sections de postes', 'tone': 'blue', 'lines': ['Sections nommées, repliables', 'Chacune a ses groupes lecture et écriture', 'Ils suivent la vie de la section']},
            ]},
        ],
    },
    {
        'file': '04-agents-et-postes',
        'title': 'Agents et parc de postes',
        'subtitle': 'Un petit programme sur chaque poste. Le serveur ne peut pas l\'appeler : tout passe par les contacts de l\'agent, qui vont à son rythme.',
        'parts': [
            {'kind': 'flow', 'items': [
                {'num': '1', 'title': 'Associer', 'tone': 'blue', 'arrow': 'jeton<br>d\'agent', 'lines': ['« Ajouter un poste » : Windows, Linux ou macOS', 'Lien personnel valable <b>1 heure</b>', 'Indépendant de ta session']},
                {'num': '2', 'title': 'Contacter', 'tone': 'green', 'arrow': 'consignes', 'lines': ['<b>Toutes les 15 min</b> au repos', 'Rapport : inventaire, protection, état']},
                {'num': '3', 'title': 'Agir', 'tone': 'amber', 'arrow': 'résultat', 'lines': ['Scan, protection, synchro forcée, désinstallation', 'Pris en compte <b>au prochain contact</b>', '15 min au plus tard']},
                {'num': '4', 'title': 'Se mettre à jour', 'tone': 'violet', 'lines': ['Vérification toutes les 5 min, à l\'arrêt', 'Archive vérifiée en <b>SHA-256</b>', 'L\'exécutable Windows n\'est pas signé']},
            ]},
            {'kind': 'chips', 'items': [
                {'big': '15 min', 'small': 'contact au repos', 'tone': 'green'},
                {'big': '4 s', 'small': 'contact pendant un travail (scan, bureau, terminal, fichiers, IA)', 'tone': 'amber'},
                {'big': '+ 2 min', 'small': 'rythme rapide gardé après le travail', 'tone': 'blue'},
                {'big': '16 min', 'small': 'au-delà du dernier contact, le poste apparaît hors ligne', 'tone': 'red'},
            ]},
            {'kind': 'grid', 'cols': 3, 'items': [
                {'title': 'Pourquoi 15 minutes', 'tone': 'slate', 'lines': ['L\'API gratuite plafonne à 100 000 requêtes par jour', 'À 4 s, quelques postes l\'épuiseraient', 'Les anciennes versions restent compatibles']},
                {'title': 'Sections et sélection', 'tone': 'blue', 'lines': ['Clic droit sur une sélection multiple', 'Actions groupées sur plusieurs postes', 'Permissions réglées poste par poste']},
                {'title': 'Désinstaller', 'tone': 'red', 'lines': ['Un seul bouton : distante et locale', 'Révocation du jeton uniquement dans « Détails »']},
            ]},
        ],
    },
    {
        'file': '05-prise-en-main-a-distance',
        'title': 'Prise en main à distance',
        'subtitle': 'Bureau, Terminal et Fichiers exigent, à chaque session, l\'accord de la personne devant le poste. Sans accord, rien ne se passe.',
        'parts': [
            {'kind': 'flow', 'items': [
                {'num': '1', 'title': 'Demande', 'tone': 'blue', 'arrow': 'au prochain<br>contact', 'lines': ['Depuis la fiche du poste', 'Droit de section requis']},
                {'num': '2', 'title': 'Popup sur le poste', 'tone': 'amber', 'arrow': 'accord', 'lines': ['Fenêtre native (Windows, macOS, Linux)', '<b>Refus par défaut</b>', 'Sans réponse en <b>60 s</b> : refus']},
                {'num': '3', 'title': 'Session', 'tone': 'green', 'arrow': 'fin', 'lines': ['Contact toutes les 4 s', 'Session de <b>20 minutes</b>', 'Un accord = un seul mode demandé']},
                {'num': '4', 'title': 'Nettoyage', 'tone': 'slate', 'lines': ['Images du bureau <b>supprimées dès la fin</b>', 'Aucune image conservée', 'Journal des actions']},
            ]},
            {'kind': 'grid', 'cols': 3, 'items': [
                {'title': 'Bureau', 'tone': 'violet', 'lines': ['Image de l\'écran, écrans multiples', 'Clavier et souris : événements contrôlés']},
                {'title': 'Terminal', 'tone': 'violet', 'lines': ['Commandes sur le poste', 'Sortie lisible, sans bruit CLIXML']},
                {'title': 'Fichiers', 'tone': 'violet', 'lines': ['Parcourir et transférer', 'Limites de taille définies côté serveur']},
            ]},
            {'kind': 'callout', 'tone': 'red', 'text': '<b>Règle de fer :</b> aucune action avant l\'accord. Le serveur refuse tout échange, pour les trois modes, tant que le poste n\'a pas accepté. Un refus, une absence d\'interface ou un délai dépassé valent refus.'},
        ],
    },
    {
        'file': '06-antivirus',
        'title': 'Antivirus intégré',
        'subtitle': 'ClamAV installé et surveillé par l\'agent Windows x64. Defender reste en place : WolfGuard l\'ignore dans son propre état.',
        'parts': [
            {'kind': 'flow', 'items': [
                {'num': '1', 'title': 'Politique « Protéger »', 'tone': 'blue', 'arrow': 'reçue', 'lines': ['Choisie sur la fiche du poste', 'Reçue par le relais authentifié']},
                {'num': '2', 'title': 'Installation', 'tone': 'green', 'arrow': 'vérifiée', 'lines': ['ClamAV <b>épinglé</b>', 'Empreinte SHA-256 imposée']},
                {'num': '3', 'title': 'Signatures', 'tone': 'amber', 'arrow': 'à jour', 'lines': ['Téléchargées et vérifiées', 'Contrôle <b>chaque heure</b>']},
                {'num': '4', 'title': 'Surveillance', 'tone': 'violet', 'lines': ['Analyse réactive des fichiers', 'Aucun blocage avant exécution', 'Quarantaine chiffrée']},
            ]},
            {'kind': 'grid', 'cols': 3, 'items': [
                {'title': 'Si ça échoue', 'tone': 'red', 'lines': ['Nouvel essai après <b>1 heure</b>', 'Mode « Observer » ou pause : annule l\'installation en cours']},
                {'title': 'Un état honnête', 'tone': 'blue', 'lines': ['Le relevé dit ce qu\'il n\'a pas pu confirmer', 'Poste jamais déclaré protégé sur un état partiel', 'PowerShell en panne : l\'antivirus remonte quand même']},
                {'title': 'Quarantaine', 'tone': 'slate', 'lines': ['Fichiers isolés et chiffrés', 'Aucun contenu dans les journaux']},
            ]},
        ],
    },
    {
        'file': '07-donnees-et-sauvegardes',
        'title': 'Où sont les données',
        'subtitle': 'Tout ce qui est sensible est chiffré avant d\'être écrit. Les clés ne sont jamais dans Git.',
        'parts': [
            {'kind': 'grid', 'cols': 3, 'items': [
                {'title': 'Dans ton navigateur', 'tone': 'violet', 'lines': ['Espace de travail chiffré (AES-256-GCM)', 'Copie locale chiffrée pour la reprise', 'Rien n\'est lisible sans ton code']},
                {'title': 'Dans la base D1', 'tone': 'green', 'lines': ['Comptes, sessions, droits, postes, scans', 'Le coffre : un instantané courant + <b>1 précédent</b>', 'Objets en blocs de 384 Ko, chiffrés']},
                {'title': 'Dans les secrets du Worker', 'tone': 'red', 'lines': ['<code>AUTH_PEPPER</code>, <code>STORAGE_KEY</code>', '<code>WORKSPACE_KEY_ENCRYPTION_KEY</code>', '<code>ENTRY_LINK_HASH</code>, <code>BOOTSTRAP_HASH</code>, <code>MFA_*</code>']},
            ]},
            {'kind': 'chips', 'items': [
                {'big': '≈ 3,5 Mo', 'small': 'taille du coffre : chaque enregistrement le renvoie en entier', 'tone': 'amber'},
                {'big': '10 Mo', 'small': 'utilisés sur 500 Mo de la base gratuite', 'tone': 'green'},
                {'big': '30 jours', 'small': 'durée du Journal d\'activité', 'tone': 'blue'},
                {'big': '10', 'small': 'versions gardées dans l\'historique de chaque fiche', 'tone': 'violet'},
            ]},
            {'kind': 'title', 'text': 'Sauvegarde et export'},
            {'kind': 'grid', 'cols': 2, 'items': [
                {'title': 'Export / import', 'tone': 'blue', 'lines': ['Chiffrés par un code de transfert', 'Import par <b>ajout de copies</b>, jamais en écrasant', 'Clé de récupération indépendante du code personnel']},
                {'title': 'Sauvegarde de migration', 'tone': 'slate', 'lines': ['Archive chiffrée liée au profil Windows (DPAPI)', 'Hors dépôt, jamais envoyée à GitHub', 'Conserver tant que la bascule n\'est pas validée']},
            ]},
            {'kind': 'callout', 'tone': 'amber', 'text': '<b>Ne jamais :</b> régénérer les clés du serveur (les données deviendraient illisibles), les afficher, les copier dans un message ou les ajouter à Git.'},
        ],
    },
    {
        'file': '08-publication-et-deploiement',
        'title': 'Publier un changement',
        'subtitle': 'GitHub doit toujours contenir la même chose que le dossier local. Le site se publie par un push, l\'API par un déploiement à part.',
        'parts': [
            {'kind': 'flow', 'items': [
                {'num': '1', 'title': 'Modifier', 'tone': 'blue', 'arrow': 'tests', 'lines': ['Changement ciblé', 'Documentation mise à jour avec']},
                {'num': '2', 'title': 'Vérifier', 'tone': 'green', 'arrow': 'build', 'lines': ['<code>node scripts/run-tests.mjs node</code>', 'Tests navigateur sans fenêtre', '<code>git diff --check</code>']},
                {'num': '3', 'title': 'Construire', 'tone': 'amber', 'arrow': 'commit', 'lines': ['<code>npm run build</code> si le site ou l\'agent change', 'Peut publier une mise à jour d\'agent']},
                {'num': '4', 'title': 'Publier', 'tone': 'violet', 'lines': ['<code>git add</code> sur des chemins explicites', '<code>git push origin main</code>', 'Regarder GitHub Actions']},
            ]},
            {'kind': 'grid', 'cols': 3, 'items': [
                {'title': 'Après le push', 'tone': 'blue', 'lines': ['<b>GitHub Actions</b> : tests et analyse de sécurité', '<b>GitHub Pages</b> : publie <code>docs/</code>', 'Site à jour en quelques minutes']},
                {'title': 'Pour l\'API', 'tone': 'green', 'lines': ['Rien d\'automatique', '<code>npx wrangler deploy</code> depuis <code>server/standalone</code>', 'Les secrets ne passent jamais par Git']},
                {'title': 'Pour les agents', 'tone': 'violet', 'lines': ['<code>npm run build</code> prépare <code>docs/downloads/</code>', 'Les agents se mettent à jour seuls', 'Archive vérifiée avant publication']},
            ]},
            {'kind': 'callout', 'tone': 'red', 'text': '<b>Compatibilité :</b> un changement du site doit rester compatible avec l\'API en production. Pas de nouvel en-tête HTTP ni de champ obligatoire inconnu de l\'API déployée. Ne pas annoncer une production à jour sur la seule base d\'un commit local.'},
        ],
    },
    {
        'file': '09-hebergement-gratuit-et-limites',
        'title': 'Hébergement gratuit et ses limites',
        'subtitle': 'L\'API tourne sur l\'offre gratuite de Cloudflare, sans carte bancaire. Elle impose des plafonds qui dictent plusieurs choix du projet.',
        'parts': [
            {'kind': 'chips', 'items': [
                {'big': '100 000', 'small': 'requêtes par jour', 'tone': 'blue'},
                {'big': '100 000', 'small': 'lignes écrites par jour dans D1', 'tone': 'violet'},
                {'big': '500 Mo', 'small': 'taille maximale de la base', 'tone': 'green'},
                {'big': '≈ 10 ms', 'small': 'calcul autorisé par requête', 'tone': 'red'},
            ]},
            {'kind': 'grid', 'cols': 2, 'items': [
                {'title': 'Ce que ça a imposé', 'tone': 'amber', 'lines': ['Pas de R2 (exige une carte) : objets stockés dans D1', 'Agents toutes les <b>15 minutes</b>', 'Contrôle de version léger : le navigateur demande <code>?have=</code> et le serveur répond « inchangé » sans rien calculer', 'Un seul instantané précédent du coffre']},
                {'title': 'Quand le plafond de calcul saute', 'tone': 'red', 'lines': ['Le serveur répond 503 <code>exceededCpu</code>', 'Le navigateur affiche « Connexion au stockage partagé impossible »', 'Attendre environ une minute puis réessayer', 'Cause principale : le coffre entier (3,5 Mo) traité à chaque enregistrement']},
            ]},
            {'kind': 'title', 'text': 'La bascule depuis Sites (28 novembre)'},
            {'kind': 'flow', 'items': [
                {'title': 'Sauvegarde', 'tone': 'slate', 'arrow': '', 'lines': ['Archive chiffrée de Sites', 'Clés d\'origine conservées']},
                {'title': 'Test', 'tone': 'blue', 'arrow': '', 'lines': ['Restaurée dans D1', 'Connexion code + MFA réussie', '818 fiches lues']},
                {'title': 'Export final', 'tone': 'amber', 'arrow': '', 'lines': ['Sites en maintenance', 'Copie complète vérifiée']},
                {'title': 'Bascule', 'tone': 'green', 'lines': ['Site et agents vers la nouvelle API', 'Sites gardé en retour arrière']},
            ]},
        ],
    },
    {
        'file': '10-regles-de-travail',
        'title': 'Règles de travail du dépôt',
        'subtitle': 'À relire au début d\'une tâche. Elles résument les choix du propriétaire ; la plus récente l\'emporte.',
        'parts': [
            {'kind': 'flow', 'items': [
                {'num': '1', 'title': 'Lire', 'tone': 'blue', 'arrow': '', 'lines': ['Ces schémas', '<code>git status</code>, <code>git log -5</code>']},
                {'num': '2', 'title': 'Repérer', 'tone': 'amber', 'arrow': '', 'lines': ['Ce qui est déjà modifié', 'Ne pas l\'écraser ni le commiter sans rapport']},
                {'num': '3', 'title': 'Changer', 'tone': 'green', 'arrow': '', 'lines': ['Changement ciblé', 'Tests adaptés']},
                {'num': '4', 'title': 'Publier', 'tone': 'violet', 'lines': ['Commit sélectif', '<code>git push origin main</code>', 'Vérifier GitHub Actions']},
            ]},
            {'kind': 'grid', 'cols': 3, 'items': [
                {'title': 'Toujours', 'tone': 'green', 'lines': ['Rien de payant', 'Le dépôt reflète le dossier local', 'Garder les changements des autres', 'Mettre à jour les schémas avec le code']},
                {'title': 'Jamais', 'tone': 'red', 'lines': ['<code>git reset --hard</code>, <code>git clean -fd</code>, ajout global', 'Afficher ou commiter un secret', 'Régénérer les clés du serveur', 'Annoncer l\'agent Windows comme signé']},
                {'title': 'Dans le dépôt', 'tone': 'slate', 'lines': ['Aucune mention d\'outil de développement', 'Aucune ligne de co-auteur', 'Aucune mention de version de l\'application']},
            ]},
            {'kind': 'title', 'text': 'Choix du propriétaire à conserver'},
            {'kind': 'table', 'head': ['Sujet', 'Décision'], 'rows': [
                ['Hébergement', 'Site sur GitHub Pages, API sur Cloudflare Worker + D1 gratuit, sans R2. Sites reste en maintenance comme retour arrière.'],
                ['Sessions', '4 h d\'inactivité, 24 h au plus ; les rafraîchissements de fond ne comptent pas.'],
                ['MFA', 'Authenticator ; « Changer de téléphone » ; codes de secours conservés.'],
                ['Droits', 'Uniquement par groupes ; rôles Invité, Observateur, Éditeur, Administrateur par-dessus.'],
                ['Agents', 'Un contact toutes les 15 minutes ; synchronisation forcée prise en compte au prochain contact.'],
                ['Prise en main', 'Accord du poste par popup à chaque session ; refus par défaut après 60 s.'],
                ['Rapports', 'PDF uniquement : par poste (Historique de la fiche) ou consolidé du parc.'],
                ['Windows', 'Pas de certificat de signature : ne pas le relancer.'],
                ['Tests', 'Aucun test qui ouvre une fenêtre ou injecte clavier ou souris sans demande explicite.'],
            ]},
        ],
    },
    {
        'file': '11-depannage',
        'title': 'Dépannage',
        'subtitle': 'Un symptôme, sa cause probable, ce qu\'il faut faire.',
        'parts': [
            {'kind': 'table', 'head': ['Symptôme', 'Cause probable', 'Que faire'], 'rows': [
                ['« Connexion au stockage partagé impossible »', 'Page en cache, réseau, ou serveur coupé par sa limite de calcul (503)', 'Ctrl+F5, navigation privée, attendre une minute ; sinon lire les journaux du Worker (<code>wrangler tail</code>)'],
                ['Le site n\'a pas changé', 'Build, commit ou push manquant, ou Pages pas terminé', '<code>npm run build</code>, commit, push, attendre la fin de GitHub Pages'],
                ['Le site est à jour mais pas l\'API', 'L\'API se déploie à part', '<code>npx wrangler deploy</code> dans <code>server/standalone</code>'],
                ['« Adresse inconnue » sur une page', 'L\'API déployée ne connaît pas cette route : elle est plus ancienne que le site', 'Redéployer l\'API'],
                ['Session expirée malgré l\'usage', 'Activité réelle non comptée', 'Vérifier <code>X-WG-Activity</code> et <code>POST /api/touch</code> ; garder 24 h comme plafond'],
                ['Un poste apparaît hors ligne', 'Aucun contact depuis plus de 16 minutes', 'Attendre le prochain contact ; vérifier le service de l\'agent'],
                ['Le build refuse la clé du lien', 'Clé absente ou générée de nouveau', 'Retrouver le fichier privé existant ; ne pas générer de clé'],
                ['Un champ ou en-tête refusé par l\'API', 'Incompatible avec l\'API en production', 'Retirer le nouvel en-tête ou rendre le champ facultatif'],
            ]},
            {'kind': 'callout', 'tone': 'blue', 'text': '<b>Fichiers privés :</b> la configuration du lien et des protections est hors dépôt (<code>%LOCALAPPDATA%/WolfGuardWeb/private/</code>). Clés de signature, jetons, bases et sauvegardes sont à préserver : ne jamais les supprimer ni les afficher.'},
        ],
    },
    {
        'file': '12-application',
        'title': 'L\'application, section par section',
        'subtitle': 'Ce que tu trouves dans le menu et ce que chaque section sait faire.',
        'parts': [
            {'kind': 'grid', 'cols': 3, 'items': [
                {'title': 'Mémo', 'tone': 'blue', 'lines': ['Fiches classées en dossiers', 'Modèles de fiches', 'Historique : 10 versions par fiche', 'Recherche dans titres, contenu, commandes']},
                {'title': 'Coffre-fort', 'tone': 'violet', 'lines': ['Mots de passe et secrets', 'Un coffre personnel par compte', 'S\'ouvre sur le dossier de l\'adresse mail', 'Partage chiffré possible']},
                {'title': 'Parc de postes', 'tone': 'green', 'lines': ['Postes, sections, agents', 'Fiche du poste : protection, historique', 'Actions groupées par sélection', 'Prise en main à distance']},
                {'title': 'Scans', 'tone': 'amber', 'lines': ['Quatre types de scan', 'Console, historique, rapports', 'Cartographie : observations réelles, jamais inventées']},
                {'title': 'Rapports', 'tone': 'red', 'lines': ['PDF uniquement', 'Par poste, dans l\'Historique', 'Consolidé du parc, depuis État du parc']},
                {'title': 'Outils', 'tone': 'slate', 'lines': ['Outils réseau et texte', 'Protocoles et ports de référence', 'Thèmes de l\'interface']},
            ]},
            {'kind': 'title', 'text': 'Paramètres'},
            {'kind': 'grid', 'cols': 5, 'items': [
                {'title': 'Mon compte', 'tone': 'blue', 'lines': ['Code, MFA', 'Un seul onglet']},
                {'title': 'Données', 'tone': 'green', 'lines': ['Export, import', 'Chiffrés']},
                {'title': 'Utilisateurs', 'tone': 'violet', 'lines': ['Comptes et rôles']},
                {'title': 'Groupes', 'tone': 'amber', 'lines': ['Droits, accès effectifs']},
                {'title': 'Journal', 'tone': 'slate', 'lines': ['30 jours d\'activité']},
            ]},
            {'kind': 'callout', 'tone': 'blue', 'text': 'Les fenêtres de paramètres sont centrées, au plus 1280 × 820 px. Une section sans groupe d\'accès n\'apparaît pas du tout dans le menu.'},
        ],
    },
]
