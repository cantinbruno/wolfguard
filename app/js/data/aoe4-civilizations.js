'use strict';

// Original training openings, not second-perfect competitive scripts. Kept in
// the private app bundle; never read or replace another account's documents.
const AOE4_GUIDES_VERSION = 1;
const AOE4_GUIDES_SETTING = 'aoe4-civilizations-guide-version';
const AOE4_GUIDES = [
  {
    id:'abbasid-dynasty',name:'Dynastie abbasside',aliases:['Abbassides','Abbasid','Abbasids','Abbasid Dynasty'],pack:'Jeu de base',
    style:'Économie · 2 centres-villes',build:'Aile économique, puis deuxième centre-ville',
    identity:'Maison de la Sagesse pour les âges ; Âge d’or grâce aux bâtiments reliés ; infanterie et soutien des chameaux.',
    steps:[['Départ','6 villageois aux moutons. Maison, moulin près des baies, puis 2 à l’or. Le centre-ville produit en continu.'],['Âge sombre','Construire la Maison de la Sagesse. Monter vers 8–10 à la nourriture, 2 à l’or ; les suivants au bois. Récolter les baies améliorées en sécurité.'],['Passage II','À 400 nourriture / 200 or, lancer l’aile économique depuis la Maison de la Sagesse. Les villageois continuent à récolter pendant la recherche.'],['Pendant le passage','Viser 7–8 au bois et 5–6 à la pierre ; garder assez de nourriture pour produire. Caserne si une cavalerie précoce approche.'],['Féodal','Rechercher les réductions économiques disponibles. Réunir 400 bois / 350 pierre pour le second centre-ville ; le poser sur une nourriture défendable, avec des lanciers.'],['Deux centres-villes','Produire sur les deux en continu. Repasser les mineurs de pierre à la nourriture et au bois ; ajouter deux bâtiments militaires avant de trop investir en fermes.'],['Vers le château','Après stabilisation, réserver 1 200 nourriture / 600 or et sélectionner une deuxième aile selon la partie. Ne pas arrêter l’armée si l’adversaire reste féodal.']],
    army:'Lanciers + archers au féodal ; arbalétriers et hommes d’armes au château. Ajouter quelques archers chameliers en soutien plutôt que toute l’armée en chameaux.',
    adapt:'Contre une attaque à un centre-ville, différer le second et produire. Contre un boom, pousser avec l’infanterie ou prendre un troisième centre-ville seulement après reconnaissance.',
    avoid:'Construire le second centre-ville sans escorte ; oublier de relier les bâtiments ; épuiser la nourriture avec deux files de villageois.'
  },
  {
    id:'chinese',name:'Chinois',aliases:['Chine','Chinese','China'],pack:'Jeu de base',style:'Dynasties · croissance',build:'Song défensif, puis deuxième centre-ville',
    identity:'Fonctionnaires impériaux pour superviser et collecter les taxes ; deux monuments d’un même âge débloquent une dynastie ; Zhuge Nu sous Song.',
    steps:[['Départ','6 aux moutons, maison et camp minier. Mettre 2 villageois à l’or ; produire un fonctionnaire impérial tôt pour superviser le dépôt de nourriture.'],['Âge sombre','Continuer les villageois ; environ 8–10 à la nourriture, 2 à l’or, puis bois. Collecter les taxes sans laisser la nourriture longtemps sans supervision.'],['Passage II','À 400 nourriture / 200 or, construire la Barbacane du Soleil avec 4 villageois sur une position qui couvre nourriture et or.'],['Féodal','Poser une caserne si nécessaire. Refaire 400 nourriture / 200 or pour l’Académie impériale : le second monument déclenche Song. Reporter ce coût si une attaque arrive.'],['Song','Former des Zhuge Nu avec une ligne de lanciers. Garder un fonctionnaire sur la production utile ; ajouter des maisons avant les blocages.'],['Deuxième centre-ville','Quand le front est stable, déplacer 5–6 villageois à la pierre et accumuler 400 bois / 350 pierre. Installer le centre-ville sur une ressource sûre et l’alimenter.'],['Château','Revenir à la nourriture et à l’or pour 1 200 / 600 ; choisir la Tour de l’Horloge astronomique. Ajouter arbalétriers et siège selon l’armée repérée.']],
    army:'Zhuge Nu + lanciers contre les unités légères ; arbalétriers contre les unités lourdes, avec siège protégé au château.',
    adapt:'Si l’adversaire attaque tôt, un seul monument et des unités passent avant Song et le second centre-ville. Contre des chevaliers, renforcer les lanciers avant les tireurs.',
    avoid:'Enchaîner Song et un centre-ville sans armée ; perdre les fonctionnaires ; oublier les taxes et les bâtiments supervisés.'
  },
  {
    id:'delhi-sultanate',name:'Sultanat de Delhi',aliases:['Delhi','Delhi Sultanate'],pack:'Jeu de base',style:'Sites sacrés · tempo féodal',build:'Dôme de la Foi, Ghazis et sites sacrés',
    identity:'Technologies gratuites mais lentes ; érudits pour accélérer la recherche et la production ; capture précoce des sites avec la technologie adaptée.',
    steps:[['Départ','6 aux moutons, maison, moulin aux baies et 2 à l’or. Poser une mosquée près de la future économie. Produire des villageois sans pause.'],['Préparation','Lancer les technologies économiques gratuites et Sanctité dès qu’elle est disponible. Répartir les érudits pour réduire les durées, sans tous les envoyer au front.'],['Passage II','Réunir 400 nourriture / 200 or et construire le Dôme de la Foi avec 4 villageois. Conserver du bois pour une écurie et des maisons.'],['Féodal','Former les érudits moins chers au Dôme et les Ghazis à l’écurie. Garder 10–12 à la nourriture, 5–7 au bois puis ajuster selon les files.'],['Contrôle','Ajouter archers contre les lanciers. Après Sanctité, escorter un érudit vers un site proche ; palissader avec l’infanterie et contrôler les accès.'],['Consolidation','Ne pas défendre trois sites avec une armée trop petite. Dépenser l’or des sites en érudits et préparer 1 200 nourriture / 600 or.'],['Château','Passer avec le Complexe du Défenseur pour le jeu territorial, puis capturer les reliques et ajouter les unités lourdes utiles. Lancer immédiatement les nouvelles recherches gratuites.']],
    army:'Ghazis + archers ; quelques lanciers contre la cavalerie. Au château, arbalétriers et hommes d’armes avant les éléphants coûteux.',
    adapt:'Si l’adversaire campe un site, attaquer ses ressources ou capturer un autre. Sous pression, soigner et regrouper plutôt que perdre les érudits un à un.',
    avoid:'Oublier les recherches gratuites ; sortir l’érudit sans escorte ; lancer un éléphant sans économie pour le soutenir.'
  },
  {
    id:'english',name:'Anglais',aliases:['English','Angleterre'],pack:'Jeu de base',style:'Archers longs · pression simple',build:'Salle du Conseil, archers longs et lanciers',
    identity:'Archers longs dès le féodal ; réseau défensif autour des bâtiments ; fermes efficaces pour une économie stable.',
    steps:[['Départ','6 villageois aux moutons. Construire une maison et un camp minier ; envoyer 2 à l’or, puis renforcer la nourriture.'],['Avant le passage','Viser 8–10 à la nourriture et 2 à l’or. Explorer la position de l’or adverse et reconnaître son premier monument.'],['Passage II','À 400 nourriture / 200 or, construire la Salle du Conseil avec 4 villageois. Déplacer progressivement 6–8 au bois pendant le chantier.'],['Première production','Produire 2–3 archers longs et poser une caserne pour 2 lanciers. Garder environ 10–12 à la nourriture, 7–9 au bois ; couper l’or si aucun achat ne le nécessite.'],['Première sortie','Partir avec le groupe, pas avec chaque archer seul. Harceler une ressource extérieure ; garder les lanciers au contact des tireurs et poser les pieux avant une charge.'],['Renforts','Ajouter une forge et l’attaque à distance si les échanges continuent. Ne construire des béliers qu’avec une supériorité et la technologie de siège nécessaire.'],['Transition','Si la base adverse est fermée, arrêter les pertes et réserver 1 200 nourriture / 600 or. Tour Blanche défensive ou Palais du Roi pour l’économie selon la situation.']],
    army:'Archers longs + lanciers ; ajouter des hommes d’armes ou des arbalétriers au château selon la réponse adverse.',
    adapt:'Contre une masse de cavaliers, défendre avant de pousser. Si l’ennemi passe château, préparer les arbalétriers et éviter d’envoyer les archers sur son blindage.',
    avoid:'Courir sous le centre-ville ; oublier les lanciers ; accumuler du bois sans bâtiments de production ni fermes.'
  },
  {
    id:'french',name:'Français',aliases:['French','France'],pack:'Jeu de base',style:'Chevaliers · harcèlement',build:'École de Cavalerie, premier chevalier royal',
    identity:'Chevaliers royaux au féodal, production de villageois rapide et économie adaptée à une pression mobile.',
    steps:[['Départ','6 aux moutons ; maison puis camp minier. Envoyer 2 à l’or et les prochains à la nourriture ; explorer les ressources exposées adverses.'],['Âge sombre','Monter vers 9–10 à la nourriture, 3 à l’or ; éviter les dépenses qui retardent les 400 nourriture / 200 or.'],['Passage II','Construire l’École de Cavalerie avec 4 villageois. Garder environ 12 à la nourriture, 4 à l’or ; envoyer les nouveaux au bois.'],['Premier chevalier','Réserver 140 nourriture / 100 or pour le chevalier royal tout en maintenant les villageois. Poser une maison avant de saturer la population.'],['Harcèlement','Charger un villageois isolé, puis ressortir. Ne jamais poursuivre à travers les lanciers ni sous le centre-ville. Garder le chevalier vivant pour une nouvelle passe.'],['Armée mixte','Ajouter un stand de tir et des archers contre les lanciers. Renforcer le bois vers 7–9 villageois ; augmenter l’or seulement si plusieurs écuries produisent.'],['Transition','Continuer à un centre-ville tant que le combat est serré. Si le contrôle est acquis, choisir second centre-ville ou château à 1 200 nourriture / 600 or avec l’Institut royal.']],
    army:'Chevaliers royaux + archers ; arbalétriers au château contre les unités lourdes, avec cavalerie conservée pour les raids.',
    adapt:'Contre une défense compacte, faire circuler les chevaliers et attaquer une seconde ressource. Sous attaque de lanciers, garder la cavalerie en retrait et produire les tireurs.',
    avoid:'Perdre le premier chevalier ; produire uniquement de la cavalerie ; laisser le centre-ville inactif faute de nourriture.'
  },
  {
    id:'holy-roman-empire',name:'Saint-Empire romain germanique',aliases:['HRE','Saint Empire','Saint Empire Romain','Saint Empire Romain Germanique','Holy Roman Empire','SERG'],pack:'Jeu de base',style:'Inspiration · reliques',build:'Aix-la-Chapelle, château et reliques',
    identity:'Prélats inspirant les villageois ; infanterie solide ; gros revenu des reliques avec Regnitz.',
    steps:[['Départ','Utiliser le prélat pour inspirer les villageois aux moutons. Maison, camp minier et 2 à l’or ; produire des villageois en continu.'],['Préparation','Conserver une forte majorité à la nourriture et 3 à l’or. Repérer les reliques et les chemins adverses avec l’éclaireur.'],['Passage II','À 400 nourriture / 200 or, poser la Chapelle d’Aix-la-Chapelle pour couvrir nourriture et bois, avec 4 constructeurs. Y mettre le prélat.'],['Défense','Une caserne et quelques lanciers si nécessaire ; palissades sur les accès. Passer les nouveaux villageois à la nourriture puis à l’or.'],['Objectif château','Viser environ 16–20 à la nourriture et 6–8 à l’or ; acheter seulement les améliorations utiles. Réunir 1 200 nourriture / 600 or sans cesser de reconnaître.'],['Passage III','Construire la Cathédrale de Regnitz en retrait. Préparer 2–3 prélats supplémentaires et une escorte ; les placer près des reliques avant la fin du passage.'],['Après le passage','Ramener les reliques immédiatement. Produire hommes d’armes, arbalétriers ou chevaliers selon la menace ; poser une seconde production et sécuriser la nourriture.']],
    army:'Hommes d’armes avec arbalétriers ; quelques lansquenets contre une masse d’infanterie, protégés des tirs.',
    adapt:'Si un all-in arrive, arrêter le château rapide et produire. Face à une civilisation concurrente pour les reliques, contrôler d’abord les deux plus proches.',
    avoid:'Passer château sans escorte ni prélat ; couvrir seulement les fermes avec la chapelle ; envoyer les hommes d’armes sur trop d’arbalétriers.'
  },
  {
    id:'malians',name:'Maliens',aliases:['Mali','Malians'],pack:'Anniversary Edition',style:'Or passif · bétail',build:'Mine à ciel ouvert, défense puis garnison Farimba',
    identity:'Or passif des mines entourées de maisons ; bétail pour la nourriture ; unités spécialisées, dont guerrières musofadi et lanceurs de javelot.',
    steps:[['Départ','Poser une mine à ciel ouvert sur un gisement d’or sûr et les maisons autour de son influence. Le reste aux moutons ; produire des villageois.'],['Âge sombre','Compléter l’or du passage en tenant compte du revenu passif. Envoyer les nouveaux à la nourriture et garder 3–4 au bois pour les maisons et dépôts.'],['Passage II','À 400 nourriture / 200 or, construire la Carrière de Mansa. Choisir la génération d’or pour soutenir l’ouverture bétail.'],['Féodal','Poser une caserne et/ou un stand selon la reconnaissance. Donsos contre les chevaliers, javeliniers contre les archers ; ne pas investir tout l’or en vaches.'],['Bétail','Construire les ranchs et les remplir progressivement. Acheter une vache quand les besoins de défense et de villageois sont couverts ; développer une seconde mine sûre.'],['Passage III','Avec une défense suffisante, réunir 1 200 nourriture / 600 or et poser la Garnison Farimba près des casernes, à l’abri. Le premier enrôlement est gratuit (10 s) : javeliniers du Mansa (plus rapides, poison) contre les archers, musofadi du Mansa contre les unités lourdes, guerriers nés libres en troisième option.'],['Économie active','Produire l’unité enrôlée dans la garnison et les casernes, avec des donsos contre la cavalerie et des sofas pour sortir. Exploiter le bétail vivant, prendre la carte, puis enrôler la deuxième unité quand l’économie suit (100 nourriture / 250 or, 30 s).']],
    army:'Donsos + javeliniers pour tenir ; puis l’unité Farimba choisie selon l’adversaire, avec sofas pour la mobilité. Musofadi contre les unités lourdes avec une protection contre les tireurs.',
    adapt:'Si l’ennemi attaque les mines, défendre avec des unités et des avant-postes plutôt que multiplier les ranchs. Contre un château rapide, préparer les dégâts antiblindage.',
    avoid:'Passer château sans armée ; enrôler la deuxième unité avant d’avoir de quoi la produire ; tout investir dans les vaches sans armée ; placer les maisons hors influence ; abattre le bétail destiné à alimenter l’enclos.'
  },
  {
    id:'mongols',name:'Mongols',aliases:['Mongol','Mongols','Mongolie'],pack:'Jeu de base',style:'Mobilité · production double',build:'Pierres à cerfs, Keshiks et archers',
    identity:'Bâtiments déplaçables, pas de maisons ; Ovoo pour la pierre et la production doublée ; khan pour la reconnaissance et le soutien.',
    steps:[['Installation','Déployer vite le centre-ville près du bois et d’une nourriture sûre. Construire un Ovoo sur la pierre et un Ger de collecte ; ne pas fabriquer de maisons.'],['Âge sombre','Garder la majorité aux moutons ; envoyer 2–3 à l’or. Le khan rassemble les moutons et identifie l’or adverse, sans mourir sous le centre-ville.'],['Passage II','Réunir 400 nourriture / 200 or et construire les Pierres à cerfs. Placer l’écurie sous l’influence de l’Ovoo.'],['Première cavalerie','Former les premiers Keshiks en production doublée quand la pierre le permet ; garder assez de nourriture et d’or pour les files normales.'],['Soutien','Ajouter un stand de tir près de l’Ovoo et des archers contre les lanciers. Environ 12–14 à la nourriture, 6–8 au bois, 4–5 à l’or comme point de départ.'],['Carte','Utiliser les Keshiks pour couper les renforts et forcer une réaction. Déplacer les bâtiments exposés ; ne pas engager le khan au premier rang.'],['Château','Réserver 1 200 nourriture / 600 or quand la pression ralentit. Redoute de la steppe pour l’or, puis chevaliers et arbalétriers selon les besoins.']],
    army:'Keshiks + archers au féodal ; unités lourdes et arbalétriers au château. Les Mangudaïs demandent de l’espace et une composition adaptée.',
    adapt:'Contre une défense de lanciers, contourner et renforcer les archers. Contre une attaque directe, regrouper près du centre-ville et préserver la production sous Ovoo.',
    avoid:'Chercher à construire des maisons ; perdre le khan ; brûler toute la pierre dans des recherches sans produire d’armée.'
  },
  {
    id:'ottomans',name:'Ottomans',aliases:['Ottoman','Turcs'],pack:'Anniversary Edition',style:'Écoles militaires · armée régulière',build:'École militaire précoce, Medrese puis Sipahis',
    identity:'Écoles militaires produisant des unités sans coût unitaire ; points de vizir ; Mehters et siège pour soutenir une armée complète.',
    steps:[['Départ','4 aux moutons, 2 à la pierre pour atteindre le coût de la première école ; construire maison et dépôt nécessaires. Réaffecter les mineurs dès le montant atteint.'],['École','Construire une école militaire dès que 150 bois / 100 pierre sont disponibles. Ses lanciers protègent l’économie ; ne pas retarder indéfiniment le passage pour la poser.'],['Âge sombre','Envoyer 2 à l’or, renforcer vers 9–11 à la nourriture et 3–4 au bois. Garder la production de villageois active.'],['Passage II','À 400 nourriture / 200 or, construire la Medrese aux deux minarets. Affecter des villageois aux baies qu’elle fournit.'],['Féodal','Ajouter une forge pour l’influence sur les écoles, puis une écurie pour les Sipahis et un stand pour les archers. Dépenser le premier point de vizir selon les besoins.'],['Pression','Sortir avec lanciers gratuits, Sipahis et archers. Ajouter les écoles permises par l’âge lorsque l’armée et la nourriture le permettent.'],['Château','Réunir 1 200 nourriture / 600 or et choisir l’Armurerie impériale de Mehmed. Protéger le siège gratuit ; ajouter arbalétriers ou janissaires selon la cavalerie adverse.']],
    army:'Sipahis + archers avec lanciers ; Mehter en soutien. Au château, arbalétriers contre le blindage et siège à l’abri de la cavalerie.',
    adapt:'Si le départ pierre est contesté, passer féodal d’abord. Face à une armée mobile, défendre les écoles et retarder l’investissement de siège.',
    avoid:'Accumuler les points de vizir ; laisser les écoles hors influence ; attendre que les écoles seules gagnent les combats.'
  },
  {
    id:'rus',name:'Rus',aliases:['Russes','Russe','Rus'],pack:'Jeu de base',style:'Chasse · chevaliers',build:'Kremlin sûr, chevaliers et archers',
    identity:'Primes de chasse et cabanes de chasse pour l’or ; forteresses de bois ; chevaliers au féodal et moines-guerriers au château.',
    steps:[['Départ','6 aux moutons ; maison et cabane de chasse près d’une grande forêt. Former un second éclaireur si la carte offre assez de chasse à rentabiliser.'],['Primes','Faire chasser les éclaireurs pour obtenir de l’or ; observer le compteur réel. Si les primes et la cabane ne suffisent pas, mettre 2 villageois à l’or plutôt que bloquer le passage.'],['Passage II','À 400 nourriture / 200 or, construire le Kremlin couvrant nourriture et bois. Il sécurise le départ ; ne pas le poser trop loin pour attaquer.'],['Production','Poser une écurie puis un stand de tir. Prévoir nourriture et or pour les chevaliers ; renforcer le bois vers 7–9 villageois pour les archers et bâtiments.'],['Premiers raids','Sortir avec un chevalier puis des archers. Éviter les lanciers ; protéger les chasseurs qui prennent les cerfs hors de la base.'],['Économie','Poser une forteresse de bois sur une zone de coupe utile. Ajouter des cabanes de chasse suffisamment espacées pour ne pas se disputer les mêmes arbres.'],['Château','Après la pression, viser 1 200 nourriture / 600 or et l’Abbaye de la Trinité. Former des moines-guerriers pour les reliques et soutenir l’armée.']],
    army:'Chevaliers + archers, puis arbalétriers contre le blindage. Moines-guerriers derrière le front pour les bonus et les reliques.',
    adapt:'Si les primes sont faibles, miner l’or manquant immédiatement. Contre un boom adverse, continuer la pression ou préparer un second centre-ville bien protégé.',
    avoid:'Attendre un passage sans vérifier l’or ; perdre les éclaireurs ; multiplier des cabanes dont les zones d’arbres se chevauchent.'
  },
  {
    id:'byzantines',name:'Byzantins',aliases:['Byzantine','Byzantines','Byzance'],pack:'The Sultans Ascend',style:'Citernes · mercenaires',build:'Grande Cave, huile et ligne de Limitanei',
    identity:'Citernes reliées par aqueducs ; huile d’olive pour engager des mercenaires ; Limitanei pour tenir la ligne.',
    steps:[['Départ','6 aux moutons, maison et moulin aux baies. Envoyer 2 à l’or ; installer la première citerne de façon à couvrir l’économie.'],['Âge sombre','Renforcer la nourriture ; garder des villageois au bois pour les maisons et les futurs bâtiments. Prévoir l’espace des aqueducs au lieu de bloquer le centre de la base.'],['Passage II','À 400 nourriture / 200 or, poser la Grande Cave près des baies avec 4 villageois. La collecte locale contribue à l’économie d’huile.'],['Structure','Construire une caserne pour les Limitanei, puis un camp de mercenaires. Choisir un contrat qui complète la ligne de lanciers ; surveiller le coût en huile.'],['Premier groupe','Produire des Limitanei et dépenser l’huile dans le premier lot de mercenaires. Ajouter des archers si les tireurs manquent ; viser 12–14 à la nourriture et 7–9 au bois.'],['Expansion','Étendre le réseau de citernes sur une seconde zone de nourriture. Utiliser les formations défensives pour couvrir les tireurs et préserver les mercenaires coûteux.'],['Château','À 1 200 nourriture / 600 or, choisir la Tour de la Corne d’Or pour les renforts mercenaires. Préparer la transition vers les oliveraies avant épuisement des baies.']],
    army:'Limitanei + tireurs mercenaires ; arbalétriers et gardes varègues selon l’adversaire. Les cataphractes viennent après une économie capable de les alimenter.',
    adapt:'Contre des raids, consolider une seule zone de citernes avant de s’étendre. Si l’adversaire joue très lourd, choisir un soutien antiblindage plutôt qu’une masse d’archers.',
    avoid:'Oublier de dépenser l’huile ; aqueducs mal reliés ; faire trop de citernes avant d’avoir une armée.'
  },
  {
    id:'japanese',name:'Japonais',aliases:['Japanese','Japon'],pack:'The Sultans Ascend',style:'Samouraïs · château rapide',build:'Entrepôt Kura, puis Porte flottante',
    identity:'Centres-villes améliorables ; samouraïs résistants ; économie de fermes et Yorishiro pour renforcer les bâtiments au château.',
    steps:[['Départ','6 aux moutons ; maison, forge-dépôt et camp minier selon le placement. Envoyer 2–3 à l’or et produire des villageois.'],['Âge sombre','Mettre la majorité à la nourriture ; garder 3–4 au bois. Placer les dépôts pour profiter des ressources et des échanges or/pierre propres aux Japonais.'],['Passage II','À 400 nourriture / 200 or, construire l’Entrepôt Kura avec 4 villageois et laisser de la place pour les fermes automatiques.'],['Protection','Poser une caserne ; quelques lanciers contre les chevaliers ou samouraïs contre l’infanterie. Ne pas immobiliser toute l’économie dans une amélioration du centre-ville trop tôt.'],['Préparer le château','Affecter environ 16–20 à la nourriture, 6–8 à l’or et le reste au bois. Prendre une nourriture extérieure seulement après reconnaissance.'],['Passage III','À 1 200 nourriture / 600 or, construire la Porte flottante. Préparer une écurie ou une caserne pour recevoir le premier Yorishiro selon la composition voulue.'],['Sortie château','Placer le Yorishiro, lancer les améliorations d’unités puis former samouraïs montés ou infanterie. Produire les prêtres nécessaires pour les reliques et sécuriser la nourriture.']],
    army:'Samouraïs + Onna-Bugeisha contre l’infanterie ; ajouter des tireurs ou arbalétriers contre les réponses lourdes, cavalerie pour les raids.',
    adapt:'Contre une attaque féodale massive, rester féodal et produire. Contre un château rapide adverse, partir chercher les reliques avec une escorte.',
    avoid:'Passer château sans défense ; bloquer les fermes du Kura ; laisser un Yorishiro inutilisé.'
  },
  {
    id:'ayyubids',name:'Ayyoubides',aliases:['Ayyubid','Ayyubids','Ayyoubide'],pack:'The Sultans Ascend · variante',style:'Ailes · château rapide',build:'Aile militaire au féodal, croissance au château',
    identity:'Maison de la Sagesse et ailes à effets immédiats ; mobilité des unités chamelières ; choix d’aile adapté au moment de la partie.',
    steps:[['Départ','6 aux moutons, maison et moulin aux baies. Mettre 2 à l’or ; construire la Maison de la Sagesse assez tôt pour lancer l’âge sans attendre.'],['Âge sombre','Monter vers 9–11 à la nourriture, 2–3 à l’or et 3–4 au bois ; conserver une file de villageois permanente.'],['Passage II','À 400 nourriture / 200 or, choisir l’aile militaire avec l’option de renforts du désert. Vérifier le bonus affiché avant validation : une aile ne sera plus disponible au même âge ensuite.'],['Tempo','Utiliser le renfort reçu pour reconnaître et menacer une ressource. Poser une caserne si des chevaliers arrivent ; ne pas offrir le premier chamelier.'],['Économie','Concentrer environ 16–20 villageois à la nourriture et 6–8 à l’or. Le renfort mobile achète du temps ; il ne remplace pas une défense si l’ennemi produit beaucoup.'],['Passage III','Réunir 1 200 nourriture / 600 or, puis choisir l’aile économique avec l’option de croissance. Affecter immédiatement les villageois reçus aux ressources déficitaires.'],['Exploiter le château','Ajouter production et unités améliorées ; former des derviches pour les reliques. Mettre la nouvelle économie au travail avant de financer un autre centre-ville.']],
    army:'Raideurs du désert en soutien mobile ; lanciers et arbalétriers pour les armées lourdes ; cavalerie selon le contrôle de la carte.',
    adapt:'Face à un all-in féodal, retarder l’âge et investir dans les unités. Contre un adversaire gourmand, conserver les renforts pour harceler ses ressources.',
    avoid:'Cliquer une aile par habitude sans lire son option ; attendre le château sans armée ; oublier les nouveaux villageois.'
  },
  {
    id:'jeanne-darc',name:'Jeanne d’Arc',aliases:["Jeanne d'Arc",'Jeanne','Joan of Arc'],pack:'The Sultans Ascend · variante',style:'Héroïne · chevaliers',build:'École de Cavalerie, Jeanne et pression contrôlée',
    identity:'Jeanne gagne de l’expérience et évolue ; armée mobile de type français ; les combats doivent faire progresser l’héroïne en la gardant vivante.',
    steps:[['Départ','6 aux moutons, maison et camp minier. Jeanne accompagne l’économie puis l’exploration selon son niveau ; 2–3 villageois à l’or.'],['Préparation','Renforcer vers 9–10 à la nourriture. Reconnaître les ressources adverses et chercher les occasions d’expérience accessibles sans traverser une base ennemie.'],['Passage II','À 400 nourriture / 200 or, construire l’École de Cavalerie avec 4 villageois. Prévoir nourriture et or pour le premier chevalier royal.'],['Premier groupe','Former un chevalier ; produire des villageois sans arrêt. Choisir l’évolution de Jeanne selon le plan, puis la déplacer avec son escorte.'],['Soutien','Poser un stand de tir, ajouter des archers contre les lanciers ; renforcer le bois vers 7–9 villageois. Garder Jeanne à portée utile sans en faire la cible de toute l’armée.'],['Pression','Prendre les petits échanges favorables et utiliser les capacités dès qu’elles ont de la valeur. Soigner entre les combats et ne pas chasser une unité jusqu’au centre-ville.'],['Château','Quand l’armée contrôle les sorties, réserver 1 200 nourriture / 600 or et passer par l’Institut royal. Ajouter arbalétriers et unités améliorées avant le prochain engagement.']],
    army:'Jeanne + chevaliers royaux + archers ; arbalétriers au château contre le blindage. Une escorte équilibrée vaut mieux que des chevaliers seuls.',
    adapt:'Contre beaucoup de lanciers, garder Jeanne et les chevaliers en vie pendant que les archers nettoient. Si l’adversaire refuse le combat, prendre la carte et ses ressources.',
    avoid:'Perdre Jeanne pour un villageois ; oublier ses capacités ; forcer un combat défavorable uniquement pour gagner de l’expérience.'
  },
  {
    id:'order-of-the-dragon',name:'Ordre du Dragon',aliases:['Order of the Dragon','Dragon','OOTD'],pack:'The Sultans Ascend · variante',style:'Unités dorées · qualité',build:'Aix-la-Chapelle et infanterie dorée',
    identity:'Villageois et soldats dorés plus puissants et plus coûteux ; chaque perte compte ; la macro ne se copie pas avec les mêmes effectifs que le Saint-Empire.',
    steps:[['Départ','Envoyer les villageois dorés à la nourriture ; maison et camp minier. Garder la production active en réservant le coût supérieur affiché des villageois.'],['Âge sombre','Affecter 2 à l’or, puis renforcer nourriture et bois. Les effectifs de départ étant différents, suivre les ressources plutôt qu’un numéro de villageois standard.'],['Passage II','À 400 nourriture / 200 or, construire la Chapelle d’Aix-la-Chapelle pour couvrir le cœur économique. Elle inspire directement les villageois de cette variante.'],['Défense','Poser une caserne et former quelques lanciers dorés si une cavalerie arrive. Ne pas dépenser toute la nourriture dans le premier homme d’armes.'],['Premier groupe','Ajouter un stand de tir pour des archers dorés. Construire une armée compacte lanciers–archers ; prendre un échange seulement si les deux types peuvent combattre ensemble.'],['Économie','Acheter les améliorations qui servent aux unités produites ; prendre une nourriture sûre. Garder des ressources pour remplacer les pertes plus coûteuses.'],['Château','Réserver 1 200 nourriture / 600 or. Choisir Regnitz si des reliques sont accessibles, ou le Palais du Burgrave pour une poussée d’infanterie ; adapter les prélats et la production au choix.']],
    army:'Lanciers dorés + archers dorés au féodal ; hommes d’armes et arbalétriers dorés au château selon le blindage adverse.',
    adapt:'Sous harcèlement, préserver les villageois avant de sortir. Face à une grande armée, regrouper et défendre un passage étroit plutôt qu’échanger unité par unité.',
    avoid:'Reprendre les effectifs exacts d’un build HRE ; sacrifier les premiers soldats ; bloquer les villageois faute de nourriture.'
  },
  {
    id:'zhu-xis-legacy',name:'Héritage de Zhu Xi',aliases:['Zhu Xi','Zhu Xi Legacy',"Zhu Xi's Legacy",'Heritage Zhu Xi','ZXL'],pack:'The Sultans Ascend · variante',style:'Dynasties · Zhuge Nu',build:'Tour de Jiangnan, puis pression Zhuge Nu',
    identity:'Variante chinoise centrée sur les dynasties et les fonctionnaires ; Jiangnan récompense la production militaire ; accès et bonus différents des Chinois.',
    steps:[['Départ','6 aux moutons, maison et camp minier ; 2 à l’or. Produire un fonctionnaire pour superviser la nourriture quand le budget du centre-ville le permet.'],['Âge sombre','Conserver 8–10 à la nourriture, 2 à l’or et envoyer les suivants au bois. Ramasser les taxes sans interrompre longtemps la supervision utile.'],['Passage II','Choisir la Tour de Jiangnan dès que son coût affiché est atteint. Le bonus de dynastie peut modifier le coût : ne pas imposer le budget d’une autre civilisation.'],['Infrastructure','Poser caserne et stand de tir dans l’influence de Jiangnan. Former lanciers et Zhuge Nu ; garder les bâtiments actifs pour exploiter le bonus du monument.'],['Premier groupe','Sortir avec une ligne de lanciers et plusieurs Zhuge Nu. Ajuster vers 12–14 à la nourriture et 8–10 au bois ; maintenir l’or nécessaire aux unités.'],['Pression','Tirer sur les unités légères, garder les lanciers devant. Construire les maisons et un second stand avant de laisser les ressources s’accumuler.'],['Transition','Si l’ennemi ferme la base ou sort du blindage, préparer le château et les arbalétriers. Sélectionner le monument selon le besoin, puis seulement envisager la dynastie suivante.']],
    army:'Zhuge Nu + lanciers ; ajouter cavalerie contre les tireurs isolés et arbalétriers au château contre les unités lourdes.',
    adapt:'Face aux chevaliers, produire plus de lanciers avant le second stand. Face à une défense statique, prendre la carte et préparer un changement d’âge.',
    avoid:'Appliquer automatiquement le build Song des Chinois ; bâtiments hors influence ; envoyer les Zhuge Nu seuls contre la cavalerie.'
  },
  {
    id:'house-of-lancaster',name:'Maison de Lancastre',aliases:['Lancastre','Lancaster','House of Lancaster','Maison Lancaster'],pack:'Knights of Cross and Rose · variante',style:'Manoirs · croissance défendue',build:'Château de Lancastre, manoirs et deuxième centre-ville',
    identity:'Manoirs pour développer l’économie ; levées du Château de Lancastre ; Hobelars pour la mobilité, gardes du comte plus tard.',
    steps:[['Départ','6 aux moutons, maison et camp minier. Envoyer 2 à l’or et les suivants à la nourriture ; reconnaître les accès avant de choisir le futur second centre-ville.'],['Passage II','À 400 nourriture / 200 or, poser le Château de Lancastre pour protéger le cœur économique. Ne pas chercher une position offensive avec ce build.'],['Premier manoir','Construire le premier manoir sur une position économique utile. Vérifier les ressources couvertes et garder le budget des villageois et des premières unités.'],['Préparer le second','Envoyer environ 6 au bois et 5–6 à la pierre. Ajouter une caserne si nécessaire ; utiliser la levée du château pour répondre à une menace réelle.'],['Deux centres-villes','À 400 bois / 350 pierre, construire le second sur une nourriture protégée. Produire sans arrêt sur les deux et réaffecter les mineurs de pierre.'],['Consolider','Ajouter les manoirs progressivement, une production de tireurs et des lanciers ; Hobelars pour surveiller et harceler si la ligne tient.'],['Château','Réunir 1 200 nourriture / 600 or. Choisir le Collège du Roi pour les technologies ou la Tour Blanche sous pression ; ajouter les gardes du comte et les contres utiles.']],
    army:'Lanciers + tireurs pour tenir le boom ; Hobelars sur les côtés. Gardes du comte et arbalétriers selon les unités lourdes adverses.',
    adapt:'Contre un all-in, retarder le second centre-ville et utiliser les levées avec l’armée. Contre un boom, exploiter la croissance sans immobiliser toute l’économie en manoirs.',
    avoid:'Copier l’ouverture archers longs des Anglais ; oublier la levée ; superposer trop d’investissements économiques.'
  },
  {
    id:'knights-templar',name:'Templiers',aliases:['Knights Templar','Chevaliers Templiers','Templar','Templiers'],pack:'Knights of Cross and Rose',style:'Ordres alliés · pèlerins',build:'Quartier général, pèlerins et Hospitaliers',
    identity:'Passage d’âge au Quartier général templier ; commanderies et ordres alliés ; pèlerins pour l’or, Hospitaliers pour soutenir les combats.',
    steps:[['Départ','Envoyer les villageois à la nourriture, maison et collecte d’or avec 2 mineurs. Profiter de la collecte particulière des baies et reconnaître un chemin sûr vers un site sacré.'],['Passage II','Réunir le coût affiché au Quartier général templier et lancer le passage depuis ce bâtiment. Ne pas chercher un monument de civilisation française.'],['Pendant le passage','Renforcer le bois pour caserne, maisons et commanderie. Continuer les villageois ; préparer une escorte avant de développer les pèlerins.'],['Choix d’allié','Choisir la commanderie et l’allié adaptés à une armée d’infanterie. Lire les unités et coûts débloqués avant de s’engager dans une seconde production.'],['Pèlerins','Rechercher le passage sûr quand disponible ; envoyer les premiers pèlerins sur une route défendable entre quartier général et site. Ajouter la protection avant de multiplier les pèlerins.'],['Pression','Former une ligne d’Hospitaliers avec lanciers et tireurs de soutien. Prendre les échanges groupés pour profiter des soins ; ne pas diviser l’armée en trop petits groupes.'],['Château','Réserver le coût d’âge au quartier général après stabilisation. Ajouter les unités alliées et les contres au blindage ; si l’alliance de Castille est choisie, exploiter ses Genitours disponibles au château.']],
    army:'Hospitaliers + lanciers + tireurs ; cavalerie templière et unités de l’allié selon le choix. Toujours prévoir un contre aux unités lourdes.',
    adapt:'Si la route des pèlerins est coupée, miner l’or et défendre plutôt que nourrir les raids. Contre des archers nombreux, ajouter mobilité et protection.',
    avoid:'Lancer les pèlerins sans reconnaissance ; croire que le passage fonctionne avec deux monuments ; oublier que l’alliance détermine une partie des unités.'
  },
  {
    id:'golden-horde',name:'Horde d’or',aliases:["Horde d'or",'Golden Horde','Horde Or'],pack:'Dynasties of the East · variante',style:'Khan · production par lots',build:'Tente dorée, Khan et Torguuds',
    identity:'Tente dorée pour avancer en âge et édits ; réseau d’Ovoos ; Torguuds protégeant le Khan ; parcs à bétail pour la nourriture.',
    steps:[['Installation','Déployer le centre-ville sur une position sûre, construire la Tente dorée et l’Ovoo. Installer le parc à bétail près d’une collecte alimentaire protégée.'],['Âge sombre','Garder la majorité à la nourriture, 2–3 à l’or et les suivants au bois. Prévoir les bâtiments militaires à portée de l’influence utile.'],['Passage II','Dès le budget atteint, améliorer la Tente dorée pour passer féodal. Les villageois continuent de récolter pendant le passage.'],['Noyau militaire','Recruter le Khan et les premiers Torguuds à la Tente. Ajouter une production de tireurs ; ne pas vider toute l’économie avant d’avoir des unités de soutien.'],['Première sortie','Faire combattre le Khan avec ses gardes proches pour exploiter leurs interactions. Harceler les ressources sans l’envoyer seul contre les lanciers.'],['Édits et influence','Étendre avec un avant-poste fortifié sur une ressource utile. Choisir l’édit qui sert la production et la nourriture actuelles ; élargir le réseau d’Ovoos lorsque l’âge le permet.'],['Château','Réserver le budget du prochain âge à la Tente, puis ajouter les unités de soutien et les édits disponibles au château. Produire en lots sans bloquer les maisons ou l’économie propre à la variante.']],
    army:'Khan + Torguuds avec tireurs ; Kharash en soutien lorsqu’ils sont débloqués. Adapter l’antiblindage à l’armée repérée.',
    adapt:'Contre les lanciers, renforcer les tireurs et contourner. Si le Khan est en danger, reculer tout le noyau plutôt que sacrifier les gardes l’un après l’autre.',
    avoid:'Copier les monuments mongols ; perdre le Khan loin des Torguuds ; poser les avant-postes sans ressource ni soutien à protéger.'
  },
  {
    id:'macedonian-dynasty',name:'Dynastie macédonienne',aliases:['Macedonian Dynasty','Macedoniens','Macédoine','Macedonian'],pack:'Dynasties of the East · variante',style:'Argent · Varègues',build:'Hippodrome, infanterie varègue et arsenal',
    identity:'Argent comme ressource supplémentaire ; bastions et arsenal varègues ; camp de guerre pour les renforts liés aux pertes.',
    steps:[['Départ','6 aux moutons ; maison et camp minier sur un or sûr. Envoyer 2–3 mineurs, puis renforcer nourriture et bois. Reconnaître une chasse protégée.'],['Économie','Profiter des dépôts d’argent révélés par l’exploitation de l’or et de la pierre. Garder la nourriture prioritaire pour les villageois et le passage.'],['Passage II','À 400 nourriture / 200 or, construire l’Hippodrome impérial. Il soutient ici des renforts propres à la variante : lire sa file et ses effets.'],['Infrastructure','Poser un bastion varègue sur un point défendable et l’Arsenal varègue près des camps miniers. Utiliser l’argent pour les technologies utiles aux unités réellement produites.'],['Premier groupe','Former infanterie varègue et tireurs ; utiliser les renforts de l’Hippodrome pour reconnaître et protéger les sorties. Garder une réserve alimentaire avant de prendre les cerfs.'],['Renforts','Construire le camp de guerre varègue lorsque l’armée existe et que son retour est utile. Choisir les renforts selon les pertes et la composition ennemie.'],['Château','Préparer 1 200 nourriture / 600 or, passer avec le monument choisi puis ajouter les Riddari. Mettre l’argent au service des améliorations avant de lancer un second front.']],
    army:'Infanterie varègue + tireurs ; Riddari au château pour la mobilité, arbalétriers si les unités lourdes adverses dominent.',
    adapt:'Contre des raids, utiliser le bastion pour couvrir les mineurs. Contre du blindage, acheter les technologies et les unités adaptées plutôt qu’une simple masse légère.',
    avoid:'Jouer l’économie d’huile des Byzantins ; laisser l’argent inutilisé ; construire le camp de guerre avant de pouvoir soutenir une armée.'
  },
  {
    id:'sengoku-daimyo',name:'Daimyos Sengoku',aliases:['Sengoku','Sengoku Daimyo','Daimyo Sengoku','Daimyôs Sengoku'],pack:'Dynasties of the East · variante',style:'Matsuri · clans',build:'Matsuri, clan Oda et tireurs protégés',
    identity:'Matsuri alimenté par les Yatai ; domaines de daimyos pour choisir les clans ; Oda pour les tireurs, Takeda pour la cavalerie, Hojo pour la mêlée.',
    steps:[['Départ','Installer le Matsuri pour servir le cœur économique. Affecter la majorité à la nourriture ; 2 à l’or, puis bois. Observer les cerfs et sangliers révélés.'],['Yatai','Envoyer le premier Yatai sur une chasse sûre pour alimenter le Matsuri. La route de retour compte : éviter une source derrière la base adverse.'],['Passage II','Dès 400 nourriture / 200 or, construire le Ryokan sur une position de regroupement utile. Continuer à produire des villageois pendant le chantier.'],['Premier clan','Construire un domaine de daimyo Oda pour orienter le build vers les tireurs. Placer les productions concernées dans l’influence utile ; ajouter une caserne de protection.'],['Armée','Former tireurs et lanciers, puis avancer groupé. Renforcer le bois pour stands, maisons et domaines ; conserver la nourriture pour les unités et le Matsuri.'],['Développer','Ajouter un Yatai seulement sur une route défendable. Monter le soutien du clan choisi avant de disperser les investissements dans plusieurs voies incompatibles.'],['Château','Réunir 1 200 nourriture / 600 or. La Brasserie de saké soutient l’or ; ajouter les unités et technologies disponibles sans supposer les mêmes bonus que les Japonais.']],
    army:'Tireurs soutenus par Oda + lanciers ; soutien de mêlée ou cavalerie selon les clans réellement choisis et la réponse adverse.',
    adapt:'Contre la cavalerie, renforcer la protection des tireurs et des Yatai. Si les routes sont dangereuses, développer le Matsuri autour d’une nourriture plus proche.',
    avoid:'Traiter le Matsuri comme un simple moulin ; envoyer les Yatai sans reconnaissance ; choisir les clans au hasard.'
  },
  {
    id:'tughlaq-dynasty',name:'Dynastie Tughlaq',aliases:['Tughlaq','Tughluq','Tughlaq Dynasty','Tughluq Dynasty','Dynastie Tughluq'],pack:'Dynasties of the East · variante',style:'Éléphants · gouverneurs',build:'Dôme de la Foi et éléphant soigneur',
    identity:'Éléphants ouvriers comme dépôts mobiles ; recherches rapides mais payantes ; forts Tughlaqabad et gouverneurs pour développer le territoire.',
    steps:[['Départ','Mettre les villageois à la nourriture et utiliser l’éléphant ouvrier comme dépôt proche. Maison ; 2–3 à l’or puis bois, avec production continue de villageois.'],['Placement','Déplacer l’éléphant quand la marche s’allonge ; profiter des dépôts sans exposer cette unité économique aux raids. Garder une nourriture de repli.'],['Passage II','À 400 nourriture / 200 or, construire le Dôme de la Foi. Il donne accès aux éléphants soigneurs au féodal dans cette variante.'],['Premier soutien','Former un éléphant soigneur quand le budget le permet. Poser une caserne et un stand ; l’éléphant accompagne les troupes et ne part jamais seul.'],['Pression','Sortir avec lanciers et tireurs, soutenus par les soins. Acheter une technologie utile au moment du combat : ici les recherches ne sont pas gratuites comme à Delhi.'],['Territoire','Après stabilisation, préparer un fort Tughlaqabad sur une zone économique utile et affecter un gouverneur. Lire le bonus choisi avant de développer cette zone.'],['Château','Réserver 1 200 nourriture / 600 or et choisir le Complexe du Défenseur pour renforcer le réseau de forts. Ajouter les unités lourdes et continuer la protection de l’éléphant soigneur.']],
    army:'Lanciers + tireurs avec éléphant soigneur ; éléphants militaires et antiblindage après une économie suffisante.',
    adapt:'Contre les raids, conserver l’éléphant ouvrier au centre de la base. Si les ressources manquent, privilégier unités et technologies décisives avant le fort.',
    avoid:'Attendre des recherches gratuites ; perdre le dépôt mobile ; produire plusieurs éléphants sans escorte.'
  },
  {
    id:'jin-dynasty',name:'Dynastie Jin',aliases:['Jin','Jin Dynasty','Dynastie Jurchen'],pack:'Yue Fei’s Legacy',style:'Villageois montés · cavalerie',build:'Grande Pâture, cavalerie et Mohe',
    identity:'Villageois montés mobiles ; prairies et chevaux pour soutenir la nourriture ; cavalerie spécialisée dont les Mohe et les Pagodes de fer.',
    steps:[['Départ','Envoyer les villageois montés à la nourriture ; maison et dépôt minier. Mettre 2 à l’or puis renforcer le bois, en gardant la file de villageois active.'],['Économie','Installer les prairies sur des emplacements sûrs et suivre le revenu des chevaux. Leur nourriture passive complète la collecte, elle ne justifie pas un arrêt des villageois.'],['Passage II','À 400 nourriture / 200 or, construire la Grande Pâture avec les constructeurs nécessaires. Laisser de la place autour des postes de prairie qu’elle fournit.'],['Production','Utiliser sa fonction militaire pour amorcer la cavalerie ; ajouter le soutien à distance Mohe selon les unités débloquées. Prévoir nourriture et or avant de multiplier les bâtiments.'],['Première sortie','Former un groupe mobile et attaquer une ressource extérieure. Les villageois montés restent des unités économiques : les replier dès qu’un raid approche.'],['Renforts','Développer progressivement les prairies et maintenir une composition cavalerie–tireurs. Si les lanciers adverses s’accumulent, donner la priorité aux dégâts à distance.'],['Château','Réserver 1 200 nourriture / 600 or et choisir le Pavillon du Dragon pour sécuriser les centres-villes. Ajouter Pagodes de fer et contres appropriés quand la production est finançable.']],
    army:'Cavalerie avec Mohe ; Pagodes de fer au château pour le choc. Ajouter une réponse dédiée aux unités lourdes adverses.',
    adapt:'Contre les lanciers, harceler ailleurs et laisser les tireurs travailler. Sous pression, défendre les prairies et utiliser la mobilité économique pour garder les villageois vivants.',
    avoid:'Copier un départ chinois ; exposer les prairies ; confondre les villageois montés avec une force de combat.'
  },
  {
    id:'scots',name:'Écossais',aliases:['Scots','Scotland','Ecossais','Écosse'],pack:'Raiders of the North',style:'Bétail · infanterie',build:'Bétail des Highlands, Pierre du Destin et armée mixte',
    identity:'Maisons-tours pour population et bétail ; vaches des Highlands aux baies ; Kirkmen, viviers et levées de la salle de rassemblement.',
    steps:[['Départ','Envoyer le premier bétail des Highlands aux baies près d’une maison-tour. Mettre les villageois à la nourriture, puis 2 à l’or et les suivants au bois.'],['Économie','Produire le bétail progressivement à la maison-tour en gardant la nourriture des villageois. Prévoir un repli dans la tour si l’ennemi arrive.'],['Passage II','À 400 nourriture / 200 or, construire la Pierre du Destin sur un emplacement qui laisse de la place aux prochains bâtiments.'],['Féodal','Construire les productions dans sa zone pour récupérer une partie du coût en or. Former lanciers et tireurs ; ajouter cavaliers si les archers adverses l’exigent.'],['Soutien','Produire un Kirkman et installer un vivier en sécurité. Profiter du revenu d’or et du soutien économique local sans déplacer toute l’économie vers l’avant.'],['Levées','Poser la salle de rassemblement lorsque l’armée de base est financée. Choisir les technologies Lowlands/Highlands utiles et garder de la nourriture pour les charges de levée.'],['Château','À 1 200 nourriture / 600 or, construire la Tour de Skye pour une position défensive et les embuscades ; ajouter Gallowglass et antiblindage selon l’adversaire.']],
    army:'Piquiers + tireurs, cavaliers contre les archers ; Gallowglass et hommes d’armes au château. Chercher les bons angles depuis les forêts furtives.',
    adapt:'Contre les raids, protéger le bétail avant de prendre les baies extérieures. Si l’adversaire s’enferme, prendre une nouvelle zone alimentaire et préparer le château.',
    avoid:'Oublier le bétail dans une zone dangereuse ; construire hors de la Pierre du Destin ; dépenser toutes les charges sans nourriture pour renforcer.'
  },
  {
    id:'vikings',name:'Vikings',aliases:['Viking','Vikings','Vikings du Nord'],pack:'Raiders of the North',style:'Maisons longues · infanterie',build:'Maisons longues, Fort Baugr et pression féodale',
    identity:'Villageois produits automatiquement et gratuitement jusqu’à la capacité ; maisons longues pour cette capacité et leurs annexes ; sagas et bosquets sacrés.',
    steps:[['Départ','Affecter les villageois à la nourriture ; construire immédiatement une maison longue pour relever la capacité de villageois. Ici on ne met pas les villageois en file payante au centre-ville.'],['Âge sombre','Envoyer 2 à l’or puis renforcer le bois. Surveiller séparément population militaire et capacité de villageois ; préparer une nouvelle maison longue avant l’arrêt automatique.'],['Passage II','À 400 nourriture / 200 or, construire le Fort Baugr pour une ouverture d’infanterie. La production gratuite de villageois continue si la capacité le permet.'],['Production','Former l’infanterie depuis le fort et ajouter des tireurs contre les contres adverses. Ne pas sacrifier les Bondi du départ : les ramener se soigner sur une source de nourriture sûre.'],['Annexes','Installer progressivement les annexes utiles des maisons longues. Au féodal, préparer les annexes de technologies d’armure et d’armes pour lancer leur progression automatique.'],['Carte et sagas','Compléter les objectifs de saga qui correspondent aux actions de la partie. Former une Völur quand la défense permet de sécuriser une relique et d’y établir un bosquet sacré.'],['Château','À 1 200 nourriture / 600 or, choisir le Château de Valdemar pour fortifier la position, ou le Temple Gullinn pour développer les bosquets. Ajouter cavalerie et contres selon l’armée adverse.']],
    army:'Infanterie + tireurs au féodal ; berserkers issus des bosquets et cavalerie au château. Couvrir les tireurs et les unités de soutien.',
    adapt:'Sous attaque, privilégier les maisons longues et la défense plutôt qu’un bosquet isolé. Face aux unités lourdes, ajouter l’antiblindage disponible avant de reprendre le combat.',
    avoid:'Attendre une file de villageois classique ; confondre les deux capacités ; investir dans les annexes en laissant l’armée sans soutien.'
  }
];

function aoe4Name(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function aoe4GuideHTML(guide) {
  const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const paragraph = (heading, text) => '<h2>' + heading + '</h2><p>' + escape(text) + '</p>';
  return '<h1>' + escape(guide.name) + '</h1><p><strong>' + escape(guide.style) + '</strong> · ' + escape(guide.pack) + '</p>' +
    paragraph('À retenir', guide.identity) + '<h2>Build order — ' + escape(guide.build) + '</h2>' +
    '<p>Ouverture d’entraînement · 1 contre 1 terrestre. Les répartitions sont des repères à ajuster aux files de production, à la carte et à la reconnaissance. Nourriture / bois / or / pierre : ressources non dépensées, pas revenus cumulés.</p>' +
    '<table><thead><tr><th scope="col">Étape</th><th scope="col">Actions</th></tr></thead><tbody>' +
    guide.steps.map(([phase, action], index) => '<tr><th scope="row">' + (index + 1) + '. ' + escape(phase) + '</th><td>' + escape(action) + '</td></tr>').join('') + '</tbody></table>' +
    paragraph('Armée à viser', guide.army) + paragraph('Adapter le plan', guide.adapt) + paragraph('Erreurs à éviter', guide.avoid) +
    '<h2>Pour approfondir</h2><p>Fiche relue le 19 novembre 2026. Mécaniques : <a href="https://www.ageofempires.com/civilizations/" target="_blank" rel="noopener noreferrer">civilisations officielles AoE IV</a>. ' +
    'Détails de la civilisation : <a href="https://www.ageofempires.com/games/age-of-empires-iv/civilizations/' + escape(guide.id) + '/" target="_blank" rel="noopener noreferrer">' + escape(guide.name) + '</a>. ' +
    'Pour comparer les ouvertures : <a href="https://www.laylacoach.com/build-orders" target="_blank" rel="noopener noreferrer">répertoire de build orders et auteurs</a>. Les étapes ci-dessus sont une synthèse pédagogique ; les coûts et options affichés dans ta version du jeu priment.</p>';
}

function buildAOE4Civilizations(snapshot, stamp = new Date().toISOString()) {
  const {items = [], folders = [], settings = []} = snapshot;
  if (Number(settings.find(row => row.key === AOE4_GUIDES_SETTING)?.value) >= AOE4_GUIDES_VERSION) return {operations:[]};
  const alive = record => !record.deletedAt && !record.deleted;
  const active = folders.filter(folder => alive(folder) && ['library','memo'].includes(folder.section));
  const byId = new Map(active.map(folder => [folder.id,folder]));
  const ancestors = folder => {
    const result = [], seen = new Set();
    while (folder) {
      if (seen.has(folder.id)) throw new Error('Cycle dans les dossiers AoE IV : ajout annulé.');
      seen.add(folder.id); result.push(folder); folder = byId.get(folder.parentId);
    }
    return result;
  };
  // Validate before preparing any mutation, and do not touch other sections.
  for (const folder of active) ancestors(folder);
  const operations = [];
  const occupied = new Set([...items.map(row=>row.id), ...folders.map(row=>row.id)]);
  const unique = base => { let id = base, suffix = 2; while (occupied.has(id)) id = base + '-' + suffix++; occupied.add(id); return id; };
  const isGames = folder => ['jeux','jeu','games','gaming'].includes(aoe4Name(folder.name));
  const isAOE = folder => /^(aoe\s*(4|iv)?|age of empires\s*(4|iv)?)$/.test(aoe4Name(folder.name));
  // Prefer the user's existing AoE branch, including nested folders and aliases.
  let target = active.find(folder => isAOE(folder) && ancestors(folder).some(isGames));
  let games = target ? ancestors(target).find(isGames) : active.find(folder => isGames(folder) && !folder.parentId);
  if (!games) {
    games = {id:unique('memo-games'),name:'Jeux',section:'library',parentId:null,createdAt:stamp,updatedAt:stamp};
    operations.push({action:'put',store:'folders',record:games});
  }
  if (!target) {
    target = {id:unique('memo-games-aoe4'),name:'AoE IV',section:'library',parentId:games.id,createdAt:stamp,updatedAt:stamp};
    operations.push({action:'put',store:'folders',record:target});
  }
  const inBranch = folderId => folderId === target.id || (byId.has(folderId) && ancestors(byId.get(folderId)).some(folder=>folder.id===target.id));
  const matches = (item, guide) => {
    if (item.aoe4CivilizationId) return item.aoe4CivilizationId === guide.id;
    // Long aliases win over base names (e.g. Jeanne vs French matchup notes).
    const title = ' ' + aoe4Name(item.title) + ' ';
    return [guide.name,...guide.aliases].some(alias => title.includes(' ' + aoe4Name(alias) + ' '));
  };
  for (const guide of AOE4_GUIDES) {
    const candidates = items.filter(item => alive(item) && ['memo','protocol','procedure'].includes(item.type) && inBranch(item.folderId) && matches(item,guide) && AOE4_GUIDES.filter(other=>matches(item,other)).length===1);
    const existing = candidates.find(item=>item.aoe4CivilizationId===guide.id) || candidates[0];
    if (existing && Number(existing.aoe4GuideVersion) >= AOE4_GUIDES_VERSION) continue;
    // Honor previously deleted generated guides; never resurrect them.
    if (!existing && items.some(item=>item.aoe4CivilizationId===guide.id && !alive(item))) continue;
    const content = aoe4GuideHTML(guide) + (existing?.content ? '<h2>Notes déjà présentes</h2>' + existing.content : '');
    const record = existing ? {...existing,content,aoe4CivilizationId:guide.id,aoe4GuideVersion:AOE4_GUIDES_VERSION,updatedAt:stamp} : {
      id:unique('memo-aoe4-'+guide.id),type:'memo',originalType:'memo',documentType:'memo',unifiedDocument:true,unifiedDocumentVersion:2,
      title:guide.name,description:guide.build,folderId:target.id,content,tags:['AoE IV','Civilisation','Build order'],facets:libraryFacets(),favorite:false,attachments:[],commandBlocks:[],createdAt:stamp,updatedAt:stamp,
      aoe4CivilizationId:guide.id,aoe4GuideVersion:AOE4_GUIDES_VERSION
    };
    operations.push({action:'put',store:'items',record});
  }
  operations.push({action:'put',store:'settings',record:{key:AOE4_GUIDES_SETTING,value:AOE4_GUIDES_VERSION}});
  return {operations};
}

// Troop sheet added once to the existing Malian memo, after the owner's text. Castle Age, no forge upgrades, no siege
// (figures: data.aoe4world.com, December 2026).
const MALIAN_TROOPS_SETTING = 'aoe4-malians-troops';
const MALIAN_TROOPS = [
  ['Guerrier né libre (Farimba)','80 nourr. / 35 or','175','9 (+4 contre tireurs)','0 / 5','1,38','Archers et tireurs'],
  ['Javelinier du Mansa (Farimba)','80 nourr. / 40 or','80','10 (+8 contre tireurs), portée 6, poison','0 / 4','1,31','Archers'],
  ['Guerrière musofadi du Mansa (Farimba)','45 nourr. / 30 or','125','10 (+15 contre lourds)','5 / 0','1,38','Chevaliers, hommes d’armes'],
  ['Donso','60 nourr. / 30 bois','120','9 (+23 contre cavalerie), lance à distance','1 / 0','1,25','Cavalerie'],
  ['Sofa','120 nourr. / 60 or','195','20 (+3 contre infanterie)','3 / 3','1,73','Cavalerie de choc'],
  ['Archer','30 nourr. / 50 bois','80','7 (+7 contre infanterie légère), portée 5','0 / 0','1,25','Lanciers'],
  ['Lanceur de javelot','80 nourr. / 40 or','80','10 (+8 contre tireurs), portée 6','0 / 4','1,25','Archers'],
  ['Guerrière musofadi','45 nourr. / 30 or','115','9 (+15 contre lourds)','0 / 0','1,38','Unités lourdes']
];
// Sheets added with the English names are renamed in place.
const MALIAN_FRENCH = [
  ['Guerrier Freeborn (Farimba)', 'Guerrier né libre (Farimba)'],
  ['Mansa Javelineer (Farimba)', 'Javelinier du Mansa (Farimba)'],
  ['Mansa Musofadi (Farimba)', 'Guerrière musofadi du Mansa (Farimba)'],
  ['>Musofadi<', '>Guerrière musofadi<']
];
// Ranked 1v1 win rates from aoe4world.com, December 2026; the advice is a starting point, not a measured result.
const MALIAN_MATCHUPS = [
  ['Vikings', 34, 'Caserne tôt, avant-poste à la mine, villageois de bois proches du centre-ville.', 'Donsos + javeliniers ; au château, Musofadi du Mansa. Sofas seulement sur les tireurs isolés.', 'Leur pression féodale et les berserkers au château. Ne pas acheter de vaches sous la pression.'],
  ['Écossais', 39, 'Jouer serré : maisons autour de la mine, caserne puis stand de tir.', 'Javeliniers contre leurs tireurs ; Musofadi contre piquiers lourds et hommes d’armes.', 'Les attaques depuis les forêts. Repérer avant de traverser un bois.'],
  ['Dynastie macédonienne', 39, 'Ne pas combattre tôt à découvert ; assurer deux mines et monter au château.', 'Musofadi du Mansa devant, javeliniers derrière.', 'L’infanterie varègue. Les donsos ne suffisent pas contre elle.'],
  ['Héritage de Zhu Xi', 39, 'Attaquer au féodal avec javeliniers et donsos sur leur bois et leurs fermes.', 'Javeliniers contre Zhuge Nu ; sofas sur le siège.', 'Leur économie : une partie longue les avantage.'],
  ['Templiers', 43, 'Donsos dès les premiers cavaliers, avant-poste à l’or.', 'Donsos + Musofadi du Mansa, javeliniers contre leurs tireurs.', 'Les unités alliées choisies au passage d’âge : repérer puis contrer.'],
  ['Dynastie Tughlaq', 44, 'Raids sur leurs villageois et éléphants ouvriers isolés.', 'Donsos en nombre contre les éléphants, javeliniers contre les tireurs.', 'Les forts qui étendent le territoire. Les attaquer avant qu’ils soient finis.'],
  ['Sultanat de Delhi', 44, 'Contester les sites sacrés dès le féodal ; des donsos sur place.', 'Javeliniers contre Ghazis et archers, donsos contre la cavalerie, sofas ensuite.', 'Le compte à rebours des sites sacrés : garder une unité mobile pour les reprendre.'],
  ['Mongols', 45, 'Caserne tôt, avant-postes à l’or et au bois.', 'Donsos contre Keshiks, javeliniers contre archers, puis sofas.', 'La tour à l’or et les arrivées par surprise. Ne pas disperser les villageois.'],
  ['Chinois', 45, 'Pression féodale pendant qu’ils posent le deuxième centre-ville.', 'Javeliniers contre Zhuge Nu et arbalétriers, sofas sur le siège.', 'Les dynasties et les Nids d’abeilles : ne pas rester groupé sous le siège.'],
  ['Ordre du Dragon', 47, 'Prendre la carte : ils ont peu d’unités, menacer plusieurs endroits.', 'Musofadi du Mansa en nombre, javeliniers contre les archers dorés.', 'Éviter les combats à nombre égal. Chaque perte leur coûte cher.'],
  ['Ottomans', 47, 'Raids sur les écoles militaires et les mineurs.', 'Donsos contre sipahis, javeliniers contre archers, sofas sur les canons.', 'La production gratuite : une partie longue sans pression les favorise.'],
  ['Dynastie Jin', 47, 'Avant-postes aux mines, donsos avant de sortir.', 'Donsos + javeliniers ensemble ; Musofadi contre les Pagodes de fer.', 'Leur cavalerie mobile dans le dos de l’armée.'],
  ['Byzantins', 48, 'Attaquer avant que la ligne de Limitanei et les citernes soient en place.', 'Javeliniers, puis selon les mercenaires repérés : donsos contre la cavalerie, Musofadi contre les gardes.', 'Les mercenaires changent d’une partie à l’autre : repérer.'],
  ['Japonais', 48, 'Harceler les fermes et les bâtiments isolés.', 'Javeliniers + Musofadi du Mansa contre les samouraïs.', 'Les samouraïs en petit combat et sous leurs défenses.'],
  ['Dynastie abbasside', 48, 'Presser leur deuxième centre-ville.', 'Donsos contre les chameaux, javeliniers contre les archers.', 'L’odeur des chameaux affaiblit les sofas : engager avec l’infanterie.'],
  ['Français', 48, 'Donsos très tôt, villageois près des avant-postes.', 'Donsos + javeliniers ; Musofadi au château.', 'Le premier chevalier royal sur le bois et l’or.'],
  ['Anglais', 50, 'Javeliniers en nombre ; contourner leurs défenses.', 'Javeliniers contre arcs longs, sofas pour les charger et casser le siège.', 'Le château avancé près de chez vous.'],
  ['Jeanne d’Arc', 52, 'Donsos tôt ; isoler Jeanne pour la freiner.', 'Donsos + javeliniers, puis Musofadi.', 'Jeanne qui gagne des niveaux : ne pas lui offrir de petits combats.'],
  ['Saint-Empire romain germanique', 52, 'Raids sur les villageois et les reliques.', 'Javeliniers + Musofadi contre les hommes d’armes.', 'Les reliques : les contester avec des sofas.'],
  ['Maison de Lancastre', 52, 'Sofas ou donsos sur les manoirs avant qu’ils rapportent.', 'Javeliniers contre les tireurs, donsos contre les Hobelars.', 'Les levées autour du château : attaquer ailleurs.'],
  ['Rus', 53, 'Contester la chasse au début.', 'Donsos contre les chevaliers, javeliniers contre les archers, sofas pour la carte.', 'Les moines-guerriers et les reliques au château.'],
  ['Ayyoubides', 54, 'Pression tôt selon l’aile choisie.', 'Donsos contre les chameaux, javeliniers contre les archers.', 'L’odeur des chameaux affaiblit les sofas.'],
  ['Horde d’or', 57, 'Avant-postes, armée groupée, ne pas courir après les cavaliers.', 'Donsos + javeliniers ; Musofadi contre les unités lourdes.', 'Les nombreuses unités mobiles : protéger les deux mines.'],
  ['Daimyos Sengoku', 58, 'Prendre l’avantage d’or et attaquer avant leurs améliorations.', 'Selon le clan : javeliniers contre Oda, donsos contre Takeda, Musofadi contre Hojo.', 'Repérer le clan choisi avant de produire.'],
  ['Maliens (miroir)', 50, 'Course à l’or : attaquer ses mines et protéger les siennes.', 'Javeliniers contre ses donsos et javeliniers, sofas sur ses ranchs.', 'Ses vaches sont une cible facile ; les siennes aussi.']
];
const MALIAN_TECHS = [
  ['Enrôler les javeliniers du Mansa','Garnison Farimba','III','Premier choix gratuit, ensuite 100 nourr. / 250 or','Plus rapides, dégâts de poison'],
  ['Enrôler les musofadi du Mansa','Garnison Farimba','III','Premier choix gratuit, ensuite 100 nourr. / 250 or','Plus de points de vie et d’armure'],
  ['Enrôler les guerriers nés libres','Garnison Farimba','III','Premier choix gratuit, ensuite 100 nourr. / 250 or','Infanterie résistante aux tirs'],
  ['Connaissance du terrain','Caserne','II','75 nourr. / 200 or','Les musofadi se soignent en attaquant après le camouflage'],
  ['Flèches empoisonnées','Stand de tir','III','175 nourr. / 500 or','Archers : +3 dégâts sur 6 secondes'],
  ['Armures importées','Écurie','III','175 nourr. / 500 or','Sofas : +2 d’armure'],
  ['Commandement du farima','Écurie','IV','250 nourr. / 500 or','Les sofas accélèrent l’infanterie proche de 15 %'],
  ['Entraînement de précision','Forge','IV','150 bois / 350 or','Dégâts à distance : donsos +6, archers +2, javeliniers +3'],
  ['Réparations au banco','Centre-ville','II','75 bois / 100 or','Bâtiments réparés 50 % plus vite']
];
function buildAOE4MalianTroops({items = [], settings = []}, stamp = new Date().toISOString()) {
  const version = Number(settings.find(row => row.key === MALIAN_TROOPS_SETTING)?.value) || 0;
  if (version >= 6) return {operations:[]};
  const alive = items.filter(item => !item.deletedAt && !item.deleted && typeof (item.content ?? '') === 'string');
  const heading = 'Troupes (âge des châteaux)';
  // First time: the generated guide and the owner's memos about Mali. Later: whatever already holds the sheet.
  const memos = alive.filter(item => version ? item.content?.includes(heading) : ['memo','protocol','procedure'].includes(item.type) &&
    (item.aoe4CivilizationId === 'malians' || /\b(mali|malien|maliens|malians|farimba)\b/.test(aoe4Name(item.title))));
  if (!version && !memos.length) return {operations:[]};
  const table = (title, names, rows) => '<h2>' + title + '</h2><table><thead><tr>' + names.map(name => '<th>' + name + '</th>').join('') +
    '</tr></thead><tbody>' + rows.map(row => '<tr>' + row.map(value => '<td>' + value + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
  const troops = table(heading, ['Unité','Coût','PV','Attaque','Armure mêlée / distance','Vitesse','Contre'], MALIAN_TROOPS);
  const matchups = table('Matchups', ['Adversaire','Victoires Maliens','Niveau','Début','Armée à faire','À surveiller'],
    MALIAN_MATCHUPS.map(([name, rate, ...how]) => [name, rate + ' %', rate < 45 ? 'Difficile' : rate > 51 ? 'Favorable' : 'Équilibré', ...how]));
  const techs = table('Technologies (Farimba et maliennes)', ['Technologie','Bâtiment','Âge','Coût','Effet'], MALIAN_TECHS);
  // A sheet already added: French names, and the step list that repeated the memo's own build order goes.
  const clean = text => MALIAN_FRENCH.reduce((out, [from, to]) => out.replaceAll(from, to), text).replace(/<h2[^>]*>Jouer Farimba<\/h2>\s*<ol[\s\S]*?<\/ol>/g, '')
    .replace(/<h2[^>]*>(?:Matchups|Technologies \(Farimba et maliennes\))<\/h2>\s*<table[\s\S]*?<\/table>/g, '');
  return {operations:[
    ...memos.map(memo => ({action:'put',store:'items',record:{...memo,content:(version ? clean(memo.content) : (memo.content || '') + troops) + matchups + techs,updatedAt:stamp}})),
    {action:'put',store:'settings',record:{key:MALIAN_TROOPS_SETTING,value:6}}
  ]};
}
