"""Définition des schémas : chaque sujet a le type de schéma qui lui convient (carte réseau, séquence,
ligne de temps, machine à états, arbre de décision, carte mentale...)."""
from draw import Canvas, TONES, INK, MUTED, text_width


def infra():
    c = Canvas(2000, 1330, "Infrastructure et communications", "Qui parle à qui, par quel canal, avec quel jeton. Flèches pleines : échanges permanents ; pointillées : opérations ponctuelles.")
    c.zone(40, 190, 470, 500, 'Poste de travail (Windows)', 'slate')
    c.zone(600, 190, 500, 500, 'GitHub : cantinbruno/wolfguard', 'violet')
    c.zone(1330, 190, 630, 500, 'Cloudflare (offre gratuite)', 'amber')
    c.zone(40, 860, 470, 400, 'Sources publiques', 'gray', dashed=True)
    c.zone(600, 860, 500, 400, 'Navigateur de l\'utilisateur', 'blue')
    c.zone(1330, 860, 630, 400, 'Postes du parc', 'green')
    # poste de travail
    c.box(70, 250, 410, 190, 'Dossier local myapp/', ['app/, browser/ : le site', 'server/ : l\'API', 'agent/ : programme des postes', 'scripts/, tests/'], 'slate', 17, 20)
    c.box(70, 470, 410, 190, 'Commandes', ['npm run build : docs/ + archives agent', 'git push origin main', 'npx wrangler deploy (jeton local)', 'Tests node + navigateur sans fenêtre'], 'slate', 17, 20)
    # github
    c.box(630, 250, 440, 120, 'Branche main', ['Code source + docs/ généré', 'Toujours identique au dossier local'], 'violet', 17, 20)
    c.box(630, 420, 210, 240, 'Actions', ['ci.yml : tests', 'codeql.yml :', 'analyse sécurité', 'à chaque push'], 'violet', 17, 20)
    c.box(860, 420, 210, 240, 'Pages', ['Publie docs/', 'wolfguard.', 'wavetools.fr', 'agent-release.json'], 'violet', 17, 20)
    # cloudflare
    c.box(1360, 250, 370, 270, 'Worker wolfguard-api', ['server/standalone/worker.mjs', 'Seulement les routes /api/*', 'Droits, sessions, MFA', 'Essais limités par IP', 'Liste Spamhaus DROP'], 'amber', 17, 20)
    c.cylinder(1760, 250, 170, 270, 'D1', ['wolfguard-db', 'région WEUR', 'comptes, postes,', 'coffre chiffré', '500 Mo max'], 'amber')
    c.box(1360, 545, 370, 125, 'Secrets du Worker (hors Git)', ['AUTH_PEPPER · STORAGE_KEY', 'WORKSPACE_KEY_ENCRYPTION_KEY', 'ENTRY_LINK_HASH · MFA_* …'], 'red', 16, 19)
    # sites
    c.box(70, 920, 410, 150, 'Listes de sécurité', ['URLhaus : domaines malveillants', 'lue par chaque agent, toutes les 12 h'], 'gray', 17, 20)
    c.box(70, 1090, 410, 140, 'CERT-FR et Spamhaus', ['avis lus par l\'API (logiciels)', 'DROP : adresses bloquées'], 'gray', 17, 20)
    # navigateur
    c.box(630, 920, 440, 140, 'Interface (app/ + browser/)', ['Espace déchiffré ici', 'AES-256-GCM, clé dérivée du code'], 'blue', 17, 20)
    c.box(630, 1085, 440, 140, 'Stockage local', ['Copie chiffrée pour la reprise', 'Jeton de session en mémoire'], 'blue', 17, 20)
    # agents
    c.box(1360, 920, 570, 140, 'Agent (Windows, Linux, macOS)', ['Un jeton propre à chaque poste', 'Collecte, protection, filtrage web DNS, bureau, terminal'], 'green', 17, 20)
    c.box(1360, 1085, 570, 140, 'ClamAV intégré (Windows x64)', ['Installé et surveillé par l\'agent', 'Signatures vérifiées chaque heure'], 'green', 17, 20)
    # liaisons
    c.arrow([(480, 565), (555, 565), (555, 310), (630, 310)], '', 'violet')
    c.tag(555, 610, ['git push'], 'violet')
    c.arrow([(270, 190), (270, 140), (1660, 140), (1660, 250)], 'npx wrangler deploy · HTTPS · jeton Cloudflare', 'amber', dashed=True)
    c.arrow([(740, 370), (740, 420)], '', 'violet')
    c.arrow([(965, 370), (965, 420)], '', 'violet')
    c.arrow([(1030, 660), (1030, 920)], '', 'blue')
    c.tag(1030, 780, ['GET wolfguard.wavetools.fr', 'HTTPS : pages + page', 'd\'entrée chiffrée'], 'blue')
    c.arrow([(1070, 990), (1170, 990), (1170, 400), (1360, 400)], '', 'blue')
    c.tag(1170, 740, ['fetch /api/*', 'jeton de session'], 'blue')
    c.arrow([(1070, 560), (1290, 560), (1290, 970), (1360, 970)], '', 'violet', dashed=True)
    c.tag(1290, 850, ['mise à jour', 'des agents', 'SHA-256'], 'violet')
    c.arrow([(1745, 920), (1745, 532), (1700, 532), (1700, 520)], '', 'green')
    c.tag(1745, 735, ['contact toutes les 15 min', 'jeton d\'agent · rapport + consignes'], 'green')
    c.arrow([(1730, 385), (1760, 385)], '', 'amber', both=True)
    return c


def connexion():
    c = Canvas(2000, 1500, "Connexion et session", "Du lien privé jusqu'à l'espace ouvert, puis la vie de la session. Séquence des échanges entre le navigateur, GitHub Pages, l'API et la base.")
    bottom = c.sequence([('n', 'Navigateur', 260), ('p', 'GitHub Pages', 700), ('a', 'API Worker', 1200), ('d', 'Base D1', 1700)], [
        ('frame', '1 · Garde du lien privé', 0),
        ('msg', 'n', 'p', 'GET wolfguard.wavetools.fr/?access=… (page chiffrée)', {'tone': 'blue'}),
        ('msg', 'p', 'n', 'HTML + scripts à empreinte SRI sha384', {'dashed': True, 'tone': 'blue'}),
        ('msg', 'n', 'a', 'POST /api/entry : clé du lien privé', {'tone': 'blue'}),
        ('msg', 'a', 'd', 'compare avec ENTRY_LINK_HASH, essais par IP', {'tone': 'amber'}),
        ('msg', 'a', 'n', 'accepté, sans session de données', {'dashed': True, 'tone': 'blue'}),
        ('note', 'n', 'Sans clé valide : fausse page « site introuvable »'),
        ('end', '', ''),
        ('gap', 0.3),
        ('frame', '2 · Identification', 0),
        ('msg', 'n', 'a', 'POST /api/login : code à 8 chiffres + code Authenticator', {'tone': 'violet'}),
        ('msg', 'a', 'd', 'échecs comptés par IP : +5 s par échec, 15 min au plus', {'tone': 'amber'}),
        ('msg', 'a', 'n', 'jeton de session 256 bits + matériau de l\'espace', {'dashed': True, 'tone': 'violet'}),
        ('note', 'n', 'L\'espace est déchiffré ici, pas sur le serveur'),
        ('end', '', ''),
        ('gap', 0.3),
        ('frame', '3 · Pendant la session (4 h d\'inactivité, 24 h au plus)', 0),
        ('msg', 'n', 'a', 'GET /api/vault : récupère l\'espace chiffré', {'tone': 'green'}),
        ('msg', 'n', 'a', 'GET /api/vault?have=N toutes les 10 s', {'tone': 'green'}),
        ('msg', 'a', 'n', '204 « inchangé » : aucun calcul côté serveur', {'dashed': True, 'tone': 'green'}),
        ('msg', 'n', 'a', 'POST /api/touch toutes les 25 s (présence)', {'tone': 'green'}),
        ('msg', 'n', 'a', 'PUT /api/vault?patch=1 : seulement ce qui a changé', {'tone': 'green'}),
        ('msg', 'a', 'd', 'instantané courant + 1 précédent, écriture atomique', {'tone': 'amber'}),
        ('msg', 'a', 'n', '200, ou 409 si une autre copie a changé', {'dashed': True, 'tone': 'green'}),
        ('end', '', ''),
    ], top=150, row=58, tones={'n': 'blue', 'p': 'violet', 'a': 'amber', 'd': 'slate'})
    c.h = int(bottom + 40)
    return c


def agent_api():
    c = Canvas(2000, 1500, "Agent ↔ API", "Le serveur n'appelle jamais un poste : l'agent vient chercher ses consignes. Séquence d'une association, du cycle de contact et d'une mise à jour.")
    bottom = c.sequence([('g', 'Agent (poste)', 200), ('p', 'GitHub Pages', 640), ('a', 'API Worker', 1100), ('d', 'D1', 1480), ('n', 'Navigateur (admin)', 1800)], [
        ('frame', 'Association (une seule fois)', 0),
        ('msg', 'n', 'a', '« Ajouter un poste » → lien personnel valable 1 heure', {'tone': 'blue'}),
        ('msg', 'g', 'a', 'association avec le lien personnel', {'tone': 'green'}),
        ('msg', 'a', 'g', 'jeton d\'agent propre au poste', {'dashed': True, 'tone': 'green'}),
        ('end', '', ''),
        ('gap', 0.3),
        ('frame', 'Cycle de contact : toutes les 15 minutes au repos', 0),
        ('msg', 'g', 'a', 'POST /api/agent/poll + rapport (inventaire, protection)', {'tone': 'green'}),
        ('msg', 'a', 'd', 'last_seen, état, consignes en attente', {'tone': 'amber'}),
        ('msg', 'a', 'g', 'consignes : scan, synchro forcée, politique, mise à jour', {'dashed': True, 'tone': 'green'}),
        ('end', '', ''),
        ('gap', 0.3),
        ('frame', 'Action demandée depuis le site', 0),
        ('msg', 'n', 'a', '« Forcer la synchronisation » / lancer un scan', {'tone': 'blue'}),
        ('note', 'a', 'Mise en attente : prise en compte au prochain contact\n(15 minutes au plus tard)'),
        ('msg', 'g', 'a', 'contact suivant : récupère la consigne', {'tone': 'green'}),
        ('msg', 'g', 'a', 'résultat de l\'action', {'tone': 'green'}),
        ('note', 'a', 'Le poste est « en ligne » s\'il a contacté il y a moins de 16 minutes'),
        ('end', '', ''),
        ('gap', 0.3),
        ('frame', 'Mise à jour autonome (poste inactif, test toutes les 5 min)', 0),
        ('msg', 'g', 'p', 'GET docs/downloads/agent-release.json', {'tone': 'violet'}),
        ('msg', 'p', 'g', 'version + SHA-256 de l\'archive', {'dashed': True, 'tone': 'violet'}),
        ('msg', 'g', 'p', 'télécharge l\'archive, vérifie l\'empreinte, remplace', {'tone': 'violet'}),
        ('end', '', ''),
    ], top=150, row=58, tones={'g': 'green', 'p': 'violet', 'a': 'amber', 'd': 'slate', 'n': 'blue'})
    c.h = int(bottom + 40)
    return c


def distance():
    c = Canvas(2000, 1260, "Prise en main à distance", "Bureau, Terminal, Fichiers : rien ne démarre sans l'accord explicite de la personne devant le poste.")
    bottom = c.sequence([('n', 'Navigateur (admin)', 230), ('a', 'API Worker', 750), ('g', 'Agent (poste)', 1250), ('u', 'Utilisateur du poste', 1760)], [
        ('frame', 'Demande', 0),
        ('msg', 'n', 'a', 'demande Bureau / Terminal / Fichiers (droit de section)', {'tone': 'blue'}),
        ('note', 'a', 'Session en attente. Avant l\'accord, l\'API\nrefuse tout échange pour les trois modes.'),
        ('msg', 'g', 'a', 'prochain contact (15 min au plus tard)', {'tone': 'green'}),
        ('msg', 'a', 'g', 'demande de session, un seul mode', {'dashed': True, 'tone': 'green'}),
        ('end', '', ''),
        ('gap', 0.3),
        ('frame', 'Accord local', 0),
        ('msg', 'g', 'u', 'popup native : Autoriser ou Refuser', {'tone': 'amber'}),
        ('msg', 'u', 'g', 'réponse (refus par défaut, 60 s)', {'dashed': True, 'tone': 'amber'}),
        ('msg', 'g', 'a', 'accord ou refus', {'tone': 'green'}),
        ('end', '', ''),
        ('gap', 0.3),
        ('frame', 'Session (20 minutes)', 0),
        ('msg', 'g', 'a', 'contact toutes les 4 s : image, sortie de terminal, fichiers', {'tone': 'green'}),
        ('msg', 'a', 'n', 'flux vers l\'administrateur', {'dashed': True, 'tone': 'blue'}),
        ('msg', 'n', 'a', 'clavier, souris, commandes (événements contrôlés)', {'tone': 'blue'}),
        ('msg', 'a', 'g', 'relais vers le poste', {'dashed': True, 'tone': 'green'}),
        ('end', '', ''),
        ('gap', 0.3),
        ('note', 'a', 'Fin de session : les images du bureau sont supprimées immédiatement'),
    ], top=150, row=58, tones={'n': 'blue', 'a': 'amber', 'g': 'green', 'u': 'red'})
    c.h = int(bottom + 40)
    return c


def rythme():
    c = Canvas(2000, 1100, "Rythme des agents", "Ligne de temps : comment un poste se manifeste, et pourquoi une action peut mettre jusqu'à 15 minutes à être prise en compte.")
    x0, x1 = 360, 1900
    scale = (x1 - x0) / 60  # 60 minutes
    def X(m):
        return x0 + m * scale
    # axe
    c.add(f'<line x1="{x0}" y1="990" x2="{x1}" y2="990" stroke="#334766" stroke-width="3"/>')
    for m in range(0, 61, 5):
        c.add(f'<line x1="{X(m)}" y1="982" x2="{X(m)}" y2="998" stroke="#334766" stroke-width="2"/>')
        c.label(X(m), 1028, f'{m} min', 17, MUTED, False, 'middle')
    rows = [(190, 'Au repos', 'green'), (400, 'Action demandée', 'amber'), (620, 'Travail en cours', 'blue'), (850, 'Poste affiché', 'violet')]
    for y, name, tone in rows:
        col = TONES[tone][0]
        c.add(f'<rect x="40" y="{y - 52}" width="290" height="104" rx="14" fill="{TONES[tone][1]}" stroke="{col}" stroke-width="2.5"/>')
        c.label(60, y + 8, name, 22, INK, True)
        c.add(f'<line x1="{x0}" y1="{y}" x2="{x1}" y2="{y}" stroke="{col}" stroke-opacity=".3" stroke-width="2"/>')
    # repos : un contact par quart d'heure
    for m in (0, 15, 30, 45, 60):
        c.add(f'<circle cx="{X(m)}" cy="190" r="14" fill="#0f9d63"/>')
    c.label(X(7.5), 150, 'un contact toutes les 15 min', 19, INK, True, 'middle')
    c.label(X(37.5), 150, 'rapport + récupération des consignes', 18, MUTED, False, 'middle')
    # action : clic à 7 min, prise en compte à 15
    c.add(f'<circle cx="{X(7)}" cy="400" r="14" fill="#c27803"/>')
    c.label(X(7), 365, 'clic sur « Forcer la synchronisation »', 18, INK, True, 'middle')
    c.add(f'<line x1="{X(7)}" y1="400" x2="{X(15)}" y2="400" stroke="#c27803" stroke-width="4" stroke-dasharray="10 8"/>')
    c.add(f'<circle cx="{X(15)}" cy="400" r="14" fill="#0f9d63"/>')
    c.label(X(11), 440, 'attente : le serveur ne peut pas appeler le poste', 18, MUTED, False, 'middle')
    c.label(X(15) - 14, 365, 'prise en compte', 18, INK, True)
    c.note(X(24), 372, 520, ['**Au plus 15 minutes d\'attente.**', 'Une action demandée juste après un contact', 'attend presque un quart d\'heure.'], 'amber', 17)
    # travail : dense
    for m in [x * 0.5 for x in range(int(20 * 2), int(34 * 2))]:
        c.add(f'<circle cx="{X(m)}" cy="620" r="5" fill="#2563eb"/>')
    c.add(f'<circle cx="{X(15)}" cy="620" r="14" fill="#0f9d63"/>')
    c.label(X(15), 585, 'contact', 17, INK, False, 'middle')
    c.add(f'<rect x="{X(20)}" y="590" width="{X(34) - X(20)}" height="60" rx="10" fill="none" stroke="#2563eb" stroke-width="2.5"/>')
    c.label(X(27), 575, 'scan, bureau, terminal, fichiers, IA : contact toutes les 4 s', 18, INK, True, 'middle')
    c.add(f'<rect x="{X(34)}" y="600" width="{X(36) - X(34)}" height="40" rx="8" fill="#eaf1ff" stroke="#2563eb" stroke-dasharray="6 5"/>')
    c.label(X(35), 675, '+ 2 min', 17, MUTED, False, 'middle')
    for m in (45, 60):
        c.add(f'<circle cx="{X(m)}" cy="620" r="14" fill="#0f9d63"/>')
    c.label(X(52.5), 600, 'retour au rythme de 15 min', 18, MUTED, False, 'middle')
    # statut : en ligne 16 min
    for m in (0, 15, 30):
        c.add(f'<rect x="{X(m)}" y="830" width="{16 * scale}" height="40" rx="10" fill="#e5f7ee" stroke="#0f9d63" stroke-width="2"/>')
    c.label(X(8), 857, 'en ligne', 17, INK, True, 'middle')
    c.add(f'<rect x="{X(46)}" y="830" width="{14 * scale}" height="40" rx="10" fill="#fde9ec" stroke="#d1394a" stroke-width="2"/>')
    c.label(X(53), 857, 'hors ligne', 17, INK, True, 'middle')
    c.label(X(46), 905, 'contact manqué à 45 min : le poste passe hors ligne à 46 min', 17, MUTED, False, 'start')
    c.add(f'<path d="M{X(45) - 10} 610l20 20m0 -20l-20 20" stroke="#d1394a" stroke-width="4"/>')
    c.add(f'<line x1="{X(30)}" y1="770" x2="{X(30)}" y2="830" stroke="#7c4dff" stroke-width="2" stroke-dasharray="4 4"/>')
    c.label(X(31), 800, 'dernier contact', 17, MUTED)
    return c


def droits():
    c = Canvas(2000, 1300, "Droits, groupes et rôles", "Qui peut voir et faire quoi. Les droits ne se donnent que par des groupes : jamais d'exception pour une seule personne.")
    # chaîne
    c.box(48, 160, 320, 150, 'Utilisateur', ['Un compte par personne', 'Un rôle choisi'], 'violet')
    c.box(470, 160, 360, 150, 'Groupes métier', ['Ex. équipe Support', 'Peuvent en contenir d\'autres'], 'blue')
    c.box(930, 160, 450, 150, 'Groupes d\'accès (automatiques)', ['GG_Acces_<Section>_lecture / _ecriture', 'un groupe par action'], 'green')
    c.box(1480, 160, 470, 150, 'Autorisations', ['lecture, écriture, actions précises', 'Section sans groupe = invisible'], 'amber')
    c.arrow([(368, 235), (470, 235)], 'membre', 'slate')
    c.arrow([(830, 235), (930, 235)], 'inclut', 'slate')
    c.arrow([(1380, 235), (1480, 235)], 'donnent', 'slate')
    c.add(f'<path d="M650 310v40h-24" fill="none"/>')
    c.arrow([(208, 310), (208, 370), (1140, 370), (1140, 310)], 'un rôle pose directement les groupes automatiques', 'violet', dashed=True)
    # matrice
    c.label(48, 440, 'Ce que contient chaque rôle', 26, INK, True)
    cols = ['Sections en lecture', 'Sections en écriture', 'Utilisateurs et droits', 'Application admin', 'Postes (parc)']
    roles = [
        ('Invité', 'gray', ['—', '—', '—', '—', '—'], 'rôle des nouveaux comptes'),
        ('Observateur', 'blue', ['oui', '—', '—', '—', 'lecture'], 'consulte, ne modifie rien'),
        ('Éditeur', 'green', ['oui', 'oui', 'lecture', '—', 'écriture'], 'tout, sauf droits et comptes'),
        ('Administrateur', 'amber', ['oui', 'oui', 'oui', 'oui', 'écriture'], 'groupe administrateur'),
        ('Propriétaire', 'red', ['oui', 'oui', 'oui', 'oui', 'écriture'], 'compte d\'origine, protégé'),
    ]
    gx, gy, cw, rh = 330, 480, 324, 86
    for i, col in enumerate(cols):
        c.add(f'<rect x="{gx + i * cw}" y="{gy}" width="{cw - 8}" height="60" rx="10" fill="#334766"/>')
        c.label(gx + i * cw + (cw - 8) / 2, gy + 38, col, 18, '#fff', True, 'middle')
    for r, (name, tone, vals, note) in enumerate(roles):
        y = gy + 76 + r * rh
        col, bg = TONES[tone]
        c.add(f'<rect x="48" y="{y}" width="272" height="{rh - 12}" rx="12" fill="{bg}" stroke="{col}" stroke-width="2.5"/>')
        c.label(66, y + 30, name, 22, INK, True)
        c.label(66, y + 55, note, 15, MUTED)
        for i, v in enumerate(vals):
            ok = v not in ('—',)
            fill = '#e5f7ee' if v == 'oui' else ('#eaf1ff' if v == 'lecture' else ('#fff4dc' if v == 'écriture' else '#f1f3f7'))
            stroke = '#0f9d63' if v == 'oui' else ('#2563eb' if v == 'lecture' else ('#c27803' if v == 'écriture' else '#c9d3e6'))
            c.add(f'<rect x="{gx + i * cw}" y="{y}" width="{cw - 8}" height="{rh - 12}" rx="12" fill="{fill}" stroke="{stroke}" stroke-width="2"/>')
            c.label(gx + i * cw + (cw - 8) / 2, y + 44, v if ok else '—', 22, INK if ok else '#9aa6bb', ok, 'middle')
    # règles
    c.note(48, 1010, 940, ['**Un refus gagne toujours.** Un refus explicite actif est prioritaire, même sur un groupe administrateur.', 'Seul le propriétaire y échappe.'], 'red', 18)
    c.note(1010, 1010, 940, ['**Coffres personnels.** Chaque compte a le sien, administrateurs compris :', 'un coffre n\'est lisible que par son propriétaire.'], 'violet', 18)
    c.note(48, 1130, 940, ['**Sections de postes.** Chaque section nommée a ses groupes lecture et écriture ;', 'ils suivent la vie de la section (création, renommage, suppression).'], 'blue', 18)
    c.note(1010, 1130, 940, ['**Cumul.** Les groupes s\'additionnent et peuvent s\'imbriquer, comme dans un annuaire AD ;', 'l\'onglet « Vérifier un accès » montre le droit effectif.'], 'green', 18)
    return c


def antivirus():
    c = Canvas(2000, 1060, "Antivirus : cycle de vie sur un poste", "Machine à états de la protection ClamAV (agent Windows x64). Defender reste actif : WolfGuard ne s'y substitue pas.")

    def state(x, y, w, h, title, sub, tone):
        col, bg = TONES[tone]
        c.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="40" fill="{bg}" stroke="{col}" stroke-width="3.5"/>')
        c.label(x + w / 2, y + h / 2 - 2, title, 25, INK, True, 'middle')
        c.label(x + w / 2, y + h / 2 + 28, sub, 17, MUTED, False, 'middle')
    W, H, Y = 300, 130, 330
    xs = [60, 520, 980, 1440]
    state(xs[0], Y, W, H, 'Non protégé', 'mode Observer, ou rien', 'gray')
    state(xs[1], Y, W, H, 'Installation', 'ClamAV épinglé', 'amber')
    state(xs[2], Y, W, H, 'Signatures', 'téléchargement + contrôle', 'blue')
    state(xs[3], Y, W, H, 'Protégé', 'surveillance active', 'green')
    state(xs[1], 700, W, H, 'Échec', 'ou interruption', 'red')
    c.add('<circle cx="100" cy="200" r="16" fill="#0f1d33"/>')
    c.arrow([(116, 200), (140, 200), (140, Y)], '', 'slate')
    mid = Y + H / 2
    c.arrow([(xs[0] + W, mid), (xs[1], mid)], '', 'amber')
    c.tag((xs[0] + W + xs[1]) / 2, mid - 58, ['politique', '« Protéger »'], 'amber')
    c.arrow([(xs[1] + W, mid), (xs[2], mid)], '', 'blue')
    c.tag((xs[1] + W + xs[2]) / 2, mid - 58, ['moteur installé', 'SHA-256 vérifié'], 'blue')
    c.arrow([(xs[2] + W, mid), (xs[3], mid)], '', 'green')
    c.tag((xs[2] + W + xs[3]) / 2, mid - 58, ['signatures', 'prêtes'], 'green')
    c.arrow([(xs[3] + W / 2, Y), (xs[3] + W / 2, 250), (xs[2] + W / 2, 250), (xs[2] + W / 2, Y)], 'chaque heure : signatures re-vérifiées', 'green', dashed=True)
    c.arrow([(xs[1] + W / 2 + 60, Y + H), (xs[1] + W / 2 + 60, 700)], '', 'red')
    c.tag(xs[1] + W / 2 + 170, 565, ['erreur ou', 'interruption'], 'red')
    c.arrow([(xs[1] + W / 2 - 60, 700), (xs[1] + W / 2 - 60, Y + H)], '', 'amber', dashed=True)
    c.tag(xs[1] + W / 2 - 170, 565, ['nouvel essai', 'après 1 heure'], 'amber')
    c.arrow([(xs[1] + W / 2 - 100, Y), (xs[1] + W / 2 - 100, 270), (xs[0] + W / 2 + 60, 270), (xs[0] + W / 2 + 60, Y)], '', 'violet', dashed=True)
    c.tag(380, 270, ['Observer ou pause explicite :', 'annule l\'installation en cours'], 'violet')
    c.note(1010, 640, 940, ['**Surveillance :** analyse réactive des fichiers, sans blocage avant exécution.', 'Fichiers suspects isolés en quarantaine chiffrée ; aucun contenu dans les journaux.'], 'blue', 18)
    c.note(1010, 790, 940, ['**État honnête :** un relevé partiel n\'est jamais présenté comme « protégé ».', 'La collecte Windows et l\'état ClamAV sont indépendants l\'un de l\'autre.'], 'amber', 18)
    c.note(48, 910, 1900, ['**Installation :** automatique avec la politique Protéger ; le moteur et ses signatures sont vérifiés par empreinte avant toute activation.'], 'green', 18)
    return c


def publication():
    c = Canvas(2000, 1180, "Chaîne de publication", "Trois sorties distinctes, chacune avec son propre chemin : le site, l'API, les agents. Un push ne publie que le site.")

    def flow(y, title, tone, steps):
        col, bg = TONES[tone]
        c.add(f'<rect x="40" y="{y}" width="1920" height="260" rx="20" fill="{bg}" fill-opacity=".55" stroke="{col}" stroke-width="2.5"/>')
        c.label(66, y + 42, title.upper(), 21, col, True)
        n = len(steps)
        bw, gap = 320, (1860 - 320 * n) / (n - 1)
        for i, (t, lines, who) in enumerate(steps):
            x = 70 + i * (bw + gap)
            c.box(x, y + 70, bw, 160, t, lines, tone if who == 'x' else who, 17, 20)
            if i < n - 1:
                c.arrow([(x + bw, y + 150), (x + bw + gap, y + 150)], '', 'slate')
    flow(150, 'Site : GitHub Pages', 'blue', [
        ('1 · Modifier', ['changement ciblé', 'tests node + navigateur'], 'x'),
        ('2 · npm run build', ['génère docs/', 'empreintes SRI sha384'], 'x'),
        ('3 · git push origin main', ['commit sur chemins explicites'], 'x'),
        ('4 · GitHub Actions', ['ci.yml : tests', 'codeql.yml : analyse'], 'violet'),
        ('5 · GitHub Pages', ['publie docs/', 'wolfguard.wavetools.fr'], 'violet'),
    ])
    flow(440, 'API : Cloudflare Worker', 'amber', [
        ('1 · Modifier server/', ['changement ciblé', 'tests serveur'], 'x'),
        ('2 · Migration D1', ['si le schéma change :', 'wrangler d1 execute'], 'x'),
        ('3 · npx wrangler deploy', ['depuis server/standalone', 'jeton Cloudflare local'], 'x'),
        ('4 · Worker en production', ['nouvelle version active', 'secrets inchangés'], 'amber'),
        ('5 · Vérifier', ['/api/status répond 200', 'wrangler tail si doute'], 'green'),
    ])
    flow(730, 'Agents : mise à jour autonome', 'green', [
        ('1 · Modifier agent/', ['changement ciblé', 'tests de l\'agent'], 'x'),
        ('2 · npm run build', ['archives dans docs/downloads/', 'agent-release.json'], 'x'),
        ('3 · git push', ['publié par GitHub Pages', 'comme le site'], 'blue'),
        ('4 · Agent à l\'arrêt', ['teste toutes les 5 min', 'compare la version'], 'x'),
        ('5 · Remplacement', ['archive vérifiée en SHA-256', 'puis redémarrage'], 'x'),
    ])
    c.note(48, 1030, 1900, ['**À retenir :** un push ne déploie pas l\'API. Un changement du site doit rester compatible avec l\'API en production. npm run build peut publier une mise à jour d\'agent.'], 'red', 18)
    return c


def donnees():
    c = Canvas(2000, 1120, "Où sont les données", "Carte de stockage : chaque donnée, l'endroit où elle vit, et comment elle est protégée.")
    c.zone(40, 150, 600, 700, 'Navigateur', 'blue')
    c.zone(700, 150, 780, 700, 'Cloudflare', 'amber')
    c.zone(1540, 150, 420, 700, 'Hors ligne et hors dépôt', 'slate')
    c.box(70, 210, 540, 160, 'Espace de travail', ['fiches, coffre, dossiers', '**Chiffré AES-256-GCM**, clé dérivée du code'], 'blue')
    c.box(70, 400, 540, 140, 'Copie locale', ['reprise après coupure', '**Chiffrée**, jamais lisible sans le code'], 'blue')
    c.box(70, 570, 540, 140, 'Session', ['jeton 256 bits en mémoire', 'expire : 4 h inactif, 24 h max'], 'blue')
    c.cylinder(740, 210, 340, 280, 'D1 wolfguard-db', ['comptes et sessions', 'droits, groupes, postes', 'scans, journaux (30 jours)', 'coffre : courant + 1 précédent', 'objets chiffrés en blocs de 384 Ko'], 'amber')
    c.box(1120, 210, 330, 280, 'Worker', ['Traite et filtre selon les droits', '**Garde les clés** de déchiffrement', 'Ne conserve aucun contenu en clair', 'Images de bureau supprimées', 'à la fin de session'], 'amber', 17, 20)
    c.box(740, 530, 710, 170, 'Secrets (variables du Worker)', ['AUTH_PEPPER · STORAGE_KEY · WORKSPACE_KEY_ENCRYPTION_KEY', 'ENTRY_LINK_HASH · BOOTSTRAP_HASH · MFA_* · jamais dans Git'], 'red', 17, 20)
    c.box(1570, 210, 360, 160, 'Fichiers privés', ['%LOCALAPPDATA%/WolfGuardWeb/', 'clé du lien, profils', 'jamais dans le dépôt'], 'slate', 16, 19)
    c.box(1570, 400, 360, 180, 'Sauvegarde de migration', ['archive chiffrée (DPAPI)', 'liée au profil Windows', 'seule copie hors D1 (28/11)'], 'slate', 16, 19)
    c.box(1570, 610, 360, 110, 'Export / import', ['chiffrés par un code de transfert'], 'slate', 16, 19)
    c.arrow([(610, 290), (740, 290)], 'PUT /api/vault', 'blue', both=True, size=15)
    c.add('<line x1="1080" y1="350" x2="1120" y2="350" stroke="#c27803" stroke-width="4"/>')
    # jauges
    c.label(48, 920, 'Place utilisée', 26, INK, True)
    def gauge(y, label, value, total, text, tone):
        col, bg = TONES[tone]
        c.label(48, y, label, 20, INK, True)
        c.add(f'<rect x="420" y="{y - 24}" width="1100" height="34" rx="17" fill="#fff" stroke="{col}" stroke-width="2"/>')
        c.add(f'<rect x="420" y="{y - 24}" width="{max(34, 1100 * value / total)}" height="34" rx="17" fill="{col}"/>')
        c.label(1550, y, text, 19, MUTED)
    gauge(980, 'Base D1', 18.3, 500, '18,3 Mo sur 500 Mo (mesuré le 2/12)', 'green')
    gauge(1040, 'Coffre (par enregistrement)', 3.5, 46, '≈ 3,5 Mo sur 46 Mo (limite du coffre)', 'amber')
    return c


def limites():
    c = Canvas(2000, 1350, "Hébergement gratuit : budget et limites", "Cloudflare gratuit impose des plafonds. Ce schéma montre ce que consomme chaque acteur, et la chaîne d'une coupure.")
    c.label(48, 170, 'Requêtes par jour (plafond 100 000)', 26, INK, True)
    items = [('1 poste, au repos (96 contacts)', 96, 'green'), ('1 navigateur ouvert 24 h (vérif. + présence)', 12096, 'blue'), ('1 poste en travail continu (4 s)', 21600, 'amber')]
    y = 220
    for label, n, tone in items:
        col = TONES[tone][0]
        c.label(48, y + 22, label, 20, INK, True)
        w = max(14, 1000 * n / 100000)
        c.add(f'<rect x="700" y="{y}" width="1000" height="36" rx="18" fill="#fff" stroke="#c9d3e6" stroke-width="2"/>')
        c.add(f'<rect x="700" y="{y}" width="{w}" height="36" rx="18" fill="{col}"/>')
        c.label(1720, y + 26, f'{n:,}'.replace(',', ' '), 21, INK, True)
        y += 62
    c.note(48, 420, 1900, ['**Pourquoi 15 minutes :** à 4 s en permanence, un seul poste dépenserait 21 600 requêtes par jour. Le contrôle de version « ?have= » rend les vérifications du navigateur presque gratuites en calcul.'], 'blue', 18)
    # chaîne de coupure
    c.label(48, 550, 'Chaîne d\'une coupure (message « Connexion au stockage partagé impossible »)', 26, INK, True)
    steps = [('Enregistrement lourd', 'le coffre (3,5 Mo) est\nrelu, filtré, rechiffré', 'amber'), ('Calcul trop long', 'dépasse le plafond\nCPU du plan gratuit', 'red'), ('503 exceededCpu', 'Cloudflare coupe la\nrequête sans en-têtes', 'red'), ('Navigateur', 'erreur réseau →\nmessage d\'erreur', 'blue'), ('Retour à la normale', 'attendre ≈ 1 minute\npuis réessayer', 'green')]
    x = 48
    for i, (t, sub, tone) in enumerate(steps):
        c.box(x, 600, 330, 170, t, sub.split('\n'), tone, 18, 21)
        if i < len(steps) - 1:
            c.arrow([(x + 330, 685), (x + 372, 685)], '', 'slate')
        x += 372
    # mesures
    c.label(48, 850, 'Réponses apportées', 26, INK, True)
    c.box(48, 890, 600, 250, 'Moins de requêtes lourdes', ['Vérification de version : réponse 204', '« inchangé » sans ouvrir le coffre', 'Agents : un contact toutes les 15 min'], 'green')
    c.box(700, 890, 600, 250, 'Moins de calcul par requête', ['Décodage base64 natif de la plateforme', 'Un seul instantané précédent', 'Objets en blocs, écriture atomique'], 'blue')
    c.box(1352, 890, 600, 250, 'Si ça ne suffit pas', ['Réduire la taille du coffre', '(vieux historiques, pièces jointes)', 'Aucun passage au payant'], 'amber')
    c.note(48, 1190, 1900, ['**Mesuré le 2 décembre (24 h, 3 postes) :** D1 a écrit 18 707 lignes sur 100 000 permises et en a lu 365 730 sur 5 millions. Le plafond partagé de 100 000 requêtes par jour vaut pour tout le compte Cloudflare, y compris le compteur de visites du site public.'], 'blue', 18)
    return c


def depannage():
    c = Canvas(2000, 1380, "Dépannage : arbre de décision", "Part du symptôme visible et mène à l'action.")
    def decision(x, y, w, h, text, tone='blue'):
        col, bg = TONES[tone]
        pts = f'{x + w / 2},{y} {x + w},{y + h / 2} {x + w / 2},{y + h} {x},{y + h / 2}'
        c.add(f'<polygon points="{pts}" fill="{bg}" stroke="{col}" stroke-width="3"/>')
        rows = text.split('\n')
        for i, r in enumerate(rows):
            c.label(x + w / 2, y + h / 2 + 6 + (i - (len(rows) - 1) / 2) * 24, r, 18, INK, True, 'middle')
    def action(x, y, w, h, text, tone='green'):
        col, bg = TONES[tone]
        c.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="14" fill="{bg}" stroke="{col}" stroke-width="2.5"/>')
        rows = text.split('\n')
        for i, r in enumerate(rows):
            c.label(x + w / 2, y + h / 2 + 6 + (i - (len(rows) - 1) / 2) * 24, r, 18, INK, False, 'middle')
    # départ
    c.pill(760, 140, 480, 54, 'Quel est le symptôme ?', 'slate', 22)
    syms = [(40, 'Message « Connexion au\nstockage partagé impossible »'), (440, 'Un poste apparaît\nhors ligne'), (840, 'Le site n\'a pas\nchangé'), (1240, '« Adresse inconnue »\nsur une page'), (1640, 'Session expirée\nmalgré l\'usage')]
    for x, text in syms:
        action(x, 270, 320, 90, text, 'blue')
        c.arrow([(1000, 194), (1000, 230), (x + 160, 230), (x + 160, 270)], '', 'slate', width=2)
    # colonne 1
    decision(40, 410, 320, 140, 'Ça marche en\nnavigation privée ?')
    c.arrow([(200, 360), (200, 410)], '', 'slate')
    action(40, 610, 320, 76, 'Cache : vider les données\ndu site', 'green')
    c.arrow([(200, 550), (200, 610)], 'oui', 'green', size=15)
    decision(40, 730, 320, 140, 'Marche en 4G ou\nsans extension ?')
    c.arrow([(360, 480), (400, 480), (400, 700), (200, 700), (200, 730)], 'non', 'red', size=15, label_at=0.3)
    action(40, 930, 320, 76, 'Réseau, VPN ou bloqueur\nde publicités', 'amber')
    c.arrow([(200, 870), (200, 930)], 'oui', 'green', size=15)
    action(40, 1050, 320, 100, 'Sinon : journal du Worker\n(wrangler tail). exceededCpu :\nattendre 1 min, réessayer', 'red')
    c.arrow([(360, 800), (420, 800), (420, 1100), (360, 1100)], 'non', 'red', size=15, label_at=0.5)
    # colonne 2
    decision(440, 410, 320, 140, 'Dernier contact\n> 16 minutes ?')
    c.arrow([(600, 360), (600, 410)], '', 'slate')
    action(440, 610, 320, 76, 'Attendre le prochain contact\n(15 min)', 'green')
    c.arrow([(600, 550), (600, 610)], 'non', 'green', size=15)
    action(440, 730, 320, 100, 'Poste éteint ou service arrêté :\nvérifier l\'agent sur le poste', 'amber')
    c.arrow([(760, 480), (800, 480), (800, 780), (760, 780)], 'oui', 'red', size=15, label_at=0.5)
    # colonne 3
    decision(840, 410, 320, 140, 'Push fait et\nPages terminé ?')
    c.arrow([(1000, 360), (1000, 410)], '', 'slate')
    action(840, 610, 320, 100, 'Build, commit, push puis\nattendre GitHub Pages\n(onglet Actions)', 'green')
    c.arrow([(1000, 550), (1000, 610)], 'non', 'red', size=15)
    action(840, 750, 320, 76, 'Si oui : Ctrl+F5', 'amber')
    c.arrow([(1160, 480), (1200, 480), (1200, 790), (1160, 790)], 'oui', 'green', size=15, label_at=0.5)
    # colonne 4
    action(1240, 410, 320, 120, 'L\'API déployée est plus\nancienne que le site', 'amber')
    c.arrow([(1400, 360), (1400, 410)], '', 'slate')
    action(1240, 570, 320, 100, 'npx wrangler deploy depuis\nserver/standalone', 'green')
    c.arrow([(1400, 530), (1400, 570)], '', 'slate')
    # colonne 5
    action(1640, 410, 320, 120, 'Seule l\'activité réelle\nprolonge la session', 'amber')
    c.arrow([(1800, 360), (1800, 410)], '', 'slate')
    action(1640, 570, 320, 130, 'Vérifier X-WG-Activity et\nPOST /api/touch. Plafond\nabsolu : 24 h', 'green')
    c.arrow([(1800, 530), (1800, 570)], '', 'slate')
    c.note(48, 1230, 1900, ['**Fichiers privés :** la configuration du lien est hors dépôt (%LOCALAPPDATA%/WolfGuardWeb/private/). Ne jamais régénérer une clé, ne jamais afficher un secret.'], 'blue', 18)
    return c


def application():
    c = Canvas(2000, 1300, "L'application en un coup d'œil", "Carte mentale des sections et de ce que chacune permet.")
    cx, cy = 1000, 690
    c.add(f'<circle cx="{cx}" cy="{cy}" r="110" fill="#0f1d33"/>')
    c.label(cx, cy - 6, 'WolfGuard', 34, '#fff', True, 'middle')
    c.label(cx, cy + 30, 'application privée', 18, '#b8c4dc', False, 'middle')
    branches = [
        (330, 250, 'Mémo', 'blue', ['Fiches et dossiers', 'Modèles de fiches', 'Historique : 10 versions', 'Recherche globale']),
        (1000, 200, 'Coffre-fort', 'violet', ['Un coffre par compte', 'Dossier au nom de l\'adresse', 'Partage chiffré', 'Générateur de mots de passe']),
        (1670, 250, 'Parc de postes', 'green', ['Postes, sections, agents', 'Protection, filtrage web', 'Logiciels et avis CERT-FR', 'Bureau, terminal, fichiers']),
        (270, 700, 'Scans', 'amber', ['Quatre types de scan', 'Console et historique', 'Cartographie réelle', 'Rapports PDF']),
        (1730, 700, 'Outils', 'slate', ['Outils réseau et texte', 'Protocoles et ports', 'Site web : éditeur visuel', 'et statistiques de visites']),
        (330, 1130, 'Rapports', 'red', ['PDF uniquement', 'Par poste (Historique)', 'Consolidé du parc']),
        (1000, 1150, 'Paramètres', 'blue', ['Mon compte : code, MFA', 'Données : export, import', 'Utilisateurs et rôles', 'Groupes · Accès · Journal']),
        (1670, 1130, 'Sécurité', 'red', ['Blocage d\'adresses', 'Liste Spamhaus DROP', 'Journal 30 jours']),
    ]
    for x, y, title, tone, lines in branches:
        col, bg = TONES[tone]
        w, h = 340, 78 + len(lines) * 27
        bx, by = x - w / 2, y - h / 2
        # lien
        import math
        dx, dy = x - cx, y - cy
        d = math.hypot(dx, dy)
        sx, sy = cx + dx / d * 110, cy + dy / d * 110
        ex, ey = x - dx / d * 40, y - dy / d * 40
        c.add(f'<line x1="{sx}" y1="{sy}" x2="{ex}" y2="{ey}" stroke="{col}" stroke-width="5" stroke-linecap="round"/>')
        c.add(f'<rect x="{bx}" y="{by}" width="{w}" height="{h}" rx="18" fill="#fff" stroke="{col}" stroke-width="3"/>')
        c.add(f'<rect x="{bx}" y="{by}" width="{w}" height="48" rx="18" fill="{col}"/>')
        c.label(x, by + 32, title, 24, '#fff', True, 'middle')
        for i, line in enumerate(lines):
            c.label(bx + 22, by + 78 + i * 27, '• ' + line, 18, INK)
    return c


def regles():
    c = Canvas(2000, 1160, "Règles de travail du dépôt", "Le cycle d'une tâche, puis ce qui est toujours vrai et ce qui est interdit.")
    steps = [('1 Lire', 'ces schémas,\ngit status, git log', 'blue'), ('2 Repérer', 'ce qui est déjà\nmodifié par d\'autres', 'amber'), ('3 Changer', 'changement ciblé,\ntests adaptés', 'green'), ('4 Construire', 'npm run build si\nsite ou agent change', 'violet'), ('5 Publier', 'commit sélectif,\ngit push origin main', 'slate'), ('6 Vérifier', 'GitHub Actions avant\nd\'annoncer', 'red')]
    cx, cy, r = 1000, 450, 290
    import math
    pts = []
    for i, (t, sub, tone) in enumerate(steps):
        a = -math.pi / 2 + i * 2 * math.pi / len(steps)
        pts.append((cx + r * 1.55 * math.cos(a), cy + r * 0.95 * math.sin(a)))
    for i in range(len(steps)):
        (x1, y1), (x2, y2) = pts[i], pts[(i + 1) % len(steps)]
        dx, dy = x2 - x1, y2 - y1
        import math as m
        d = m.hypot(dx, dy)
        ux, uy = dx / d, dy / d
        def cut(vx, vy):
            return min(150 / abs(vx) if abs(vx) > 1e-6 else 1e9, 60 / abs(vy) if abs(vy) > 1e-6 else 1e9) + 10
        k = cut(ux, uy)
        c.arrow([(x1 + ux * k, y1 + uy * k), (x2 - ux * k, y2 - uy * k)], '', 'slate', width=4)
    for (x, y), (t, sub, tone) in zip(pts, steps):
        col, bg = TONES[tone]
        c.add(f'<rect x="{x - 150}" y="{y - 60}" width="300" height="120" rx="18" fill="{bg}" stroke="{col}" stroke-width="3"/>')
        c.label(x, y - 14, t, 24, INK, True, 'middle')
        for i, line in enumerate(sub.split('\n')):
            c.label(x, y + 18 + i * 24, line, 17, MUTED, False, 'middle')
    c.label(cx, cy - 6, 'Une tâche', 28, INK, True, 'middle')
    c.label(cx, cy + 26, 'du début à la fin', 19, MUTED, False, 'middle')
    c.box(48, 840, 620, 250, 'Toujours', ['Rien de payant', 'Le dépôt reflète le dossier local', 'Respecter les changements des autres', 'Mettre à jour les schémas avec le code', 'Compatible avec l\'API en production'], 'green')
    c.box(690, 840, 620, 250, 'Jamais', ['git reset --hard, git clean -fd, ajout global', 'Afficher ou commiter un secret', 'Régénérer les clés du serveur', 'Annoncer l\'agent Windows comme signé', 'Tests qui prennent le focus ou la souris'], 'red')
    c.box(1332, 840, 620, 250, 'Dans le dépôt', ['Aucune mention d\'outil de développement', 'Aucune ligne de co-auteur', 'Aucune mention de version de l\'application', 'documentation/ : schémas uniquement', 'Générés par scripts/schemas/build.py'], 'slate')
    return c


def base_de_donnees():
    c = Canvas(2000, 1420, "Base de données D1", "Les 40 tables de wolfguard-db, regroupées par rôle. Les liens principaux entre tables sont listés dans l'encadré bleu.")

    def group(x, y, w, h, title, tone, tables):
        c.zone(x, y, w, h, title, tone)
        cols = 2 if w > 520 else 1
        per = (len(tables) + cols - 1) // cols
        for i, (name, note) in enumerate(tables):
            col, row = divmod(i, per)
            bx = x + 20 + col * ((w - 40) / cols)
            by = y + 56 + row * 56
            bw = (w - 40) / cols - 12
            col_c, bg = TONES[tone]
            c.add(f'<rect x="{bx}" y="{by}" width="{bw}" height="46" rx="10" fill="#fff" stroke="{col_c}" stroke-width="2"/>')
            c.label(bx + 14, by + 20, name, 17, INK, True)
            c.label(bx + 14, by + 38, note, 14, MUTED)

    group(40, 150, 900, 360, "Espace chiffré", 'amber', [
        ('vault', 'version, copie courante, clés chiffrées'), ('vault_journal', 'changements entre deux copies complètes'),
        ('objects', 'copies et objets chiffrés'), ('object_chunks', 'blocs de 384 Ko de chaque objet'),
        ('rotations', 'changement de code en cours'), ('shared_secrets', 'secrets partagés par lien')])
    group(980, 150, 980, 540, "Comptes et accès", 'blue', [
        ('users', 'comptes, rôles, MFA'), ('user_invitations', 'invitations en attente'),
        ('sessions', 'jeton 256 bits, expiration'), ('access_connections', 'adresses et appareils'),
        ('access_blocks', 'adresses bloquées'), ('login_throttle', 'échecs par IP'),
        ('permission_audit', 'changements de droits'), ('access_groups', 'groupes d\'accès'),
        ('fleet_groups', 'sections de postes')])
    group(40, 540, 900, 520, "Parc, agents et scans", 'green', [
        ('scan_agents', 'un enregistrement par poste'), ('scan_pairings', 'liens d\'association'),
        ('scan_enroll_requests', 'demandes d\'association'), ('scan_jobs', 'scans demandés'),
        ('scan_intelligence', 'veille et références'), ('endpoint_states', 'protection, état du poste'),
        ('endpoint_global_policy', 'politique commune + filtrage web'), ('endpoint_policies', 'ancienne, par poste (vide)'),
        ('endpoint_events', 'événements remontés'), ('endpoint_commands', 'consignes en attente'),
        ('endpoint_software', 'logiciels installés'), ('endpoint_vulnerabilities', 'avis CERT-FR en cache'),
        ('endpoint_ignore_rules', 'événements ignorés')])
    group(980, 720, 980, 280, "Prise en main à distance", 'violet', [
        ('remote_sessions', 'bureau, terminal, fichiers'), ('remote_inputs', 'clavier et souris'),
        ('remote_file_commands', 'transferts'), ('terminal_commands', 'commandes envoyées')])
    group(40, 1090, 1920, 300, "Site web, journal et assistant (inutilisé)", 'slate', [
        ('site_hits', 'visites du site public par jour'), ('site_origins', 'sites autorisés à compter'),
        ('app_logs', 'journal 30 jours'), ('ai_jobs', 'assistant : vide'),
        ('chat_history_state', 'assistant : vide'), ('chat_conversations', 'assistant : vide'),
        ('chat_api_config', 'assistant : vide'), ('chat_api_usage', 'assistant : vide')])
    c.note(1000, 510, 940, ['**Liens principaux**',
                            'vault.object_key et vault_journal.base_key → objects.key (copie courante et son journal)',
                            'object_chunks.key → objects.key (les blocs d\'un objet)',
                            'sessions et user_invitations → users',
                            'scan_jobs et endpoint_* → scan_agents (un poste)',
                            'remote_inputs, remote_file_commands, terminal_commands → remote_sessions'], 'slate', 16)
    return c


def plan_de_reprise():
    c = Canvas(2000, 1240, "Plan de reprise", "Que faire quand quelque chose disparaît. Ne jamais régénérer les clés : sans elles, les données chiffrées sont perdues.")
    c.pill(780, 140, 440, 56, 'Qu\'est-ce qui ne marche plus ?', 'slate', 22)
    cases = [
        (40, 'Le site', 'blue', ['Le dépôt GitHub contient tout.', 'npm run build, commit,', 'git push origin main.', 'GitHub Pages republie le site.']),
        (420, 'L\'API', 'amber', ['Les sources sont dans server/.', 'npx wrangler deploy', 'depuis server/standalone.', 'Les secrets restent en place.']),
        (800, 'Les données', 'green', ['Moins de 7 jours : D1 Time Travel', '(wrangler d1 time-travel restore).', 'Sinon : sauvegarde chiffrée,', 'puis redéployer l\'API.']),
        (1180, 'Un secret', 'red', ['Les secrets du Worker sont', 'dans la sauvegarde chiffrée.', 'wrangler secret bulk les remet.', 'Jamais d\'affichage ni de Git.']),
        (1560, 'Tout', 'violet', ['Dans l\'ordre : secrets, base,', 'API, puis site.', 'Sites n\'est plus un retour', 'arrière : données du 28/11.'])]
    for x, title, tone, lines in cases:
        c.arrow([(1000, 196), (1000, 230), (x + 190, 230), (x + 190, 270)], '', 'slate', width=2)
        c.box(x, 270, 380, 230, title, lines, tone, 18, 22)
    c.label(48, 590, 'Après chaque reprise : vérifier', 26, INK, True)
    checks = [('1 · API', ['/api/status répond 200', 'wrangler tail sans erreur'], 'amber'), ('2 · Connexion', ['code + Authenticator', 'jeton de session reçu'], 'blue'),
              ('3 · Données', ['le nombre de fiches est correct', 'un enregistrement passe'], 'green'), ('4 · Agents', ['un poste apparaît en ligne', 'sous 20 minutes'], 'violet')]
    for i, (t, lines, tone) in enumerate(checks):
        x = 48 + i * 480
        c.box(x, 630, 440, 150, t, lines, tone, 18, 21)
        if i < 3:
            c.arrow([(x + 440, 705), (x + 480, 705)], '', 'slate')
    c.note(48, 830, 1900, ['**Ce qu\'il faut toujours avoir :** la sauvegarde chiffrée (liée au profil Windows par DPAPI), le dépôt GitHub à jour, et l\'accès Cloudflare de ton compte.'], 'amber', 19)
    c.note(48, 930, 1900, ['**Point faible actuel :** la seule copie hors de D1 date du 28 novembre. Au-delà des 7 jours de Time Travel, les changements plus récents ne se récupèrent pas.'], 'red', 19)
    c.note(48, 1030, 1900, ['**Ce qui ne se récupère pas :** une clé du serveur perdue sans sauvegarde. Les données déchiffrables uniquement avec elle sont alors définitivement illisibles.'], 'red', 19)
    return c


DIAGRAMS = [
    ('01-infrastructure', infra), ('02-connexion-et-session', connexion), ('03-agent-et-api', agent_api),
    ('04-prise-en-main-a-distance', distance), ('05-rythme-des-agents', rythme), ('06-droits-et-roles', droits),
    ('07-antivirus', antivirus), ('08-publication', publication), ('09-donnees', donnees),
    ('10-hebergement-et-limites', limites), ('11-depannage', depannage), ('12-application', application),
    ('13-regles-de-travail', regles), ('14-base-de-donnees', base_de_donnees), ('15-plan-de-reprise', plan_de_reprise),
]
