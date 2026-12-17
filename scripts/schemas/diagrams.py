"""Le schéma unique du projet (schema.png) : une carte technique. À mettre à jour à chaque changement qu'il décrit.
Peu de texte, aucune flèche qui se croise."""
from draw import Canvas, TONES, INK, MUTED

ICONS = {
    'screen': '<rect x="2" y="4" width="44" height="30" rx="4"/><path d="M16 44h16M24 34v10"/>',
    'server': '<rect x="4" y="4" width="40" height="17" rx="4"/><rect x="4" y="27" width="40" height="17" rx="4"/><path d="M11 12h.1M11 35h.1M20 12h16M20 35h16"/>',
    'code': '<path d="M16 12L4 24l12 12M32 12l12 12-12 12M27 8l-6 32"/>',
    'globe': '<circle cx="24" cy="24" r="20"/><path d="M4 24h40M24 4c-12 12-12 28 0 40M24 4c12 12 12 28 0 40"/>',
    'base': '<ellipse cx="24" cy="10" rx="18" ry="7"/><path d="M6 10v28c0 4 8 7 18 7s18-3 18-7V10M6 24c0 4 8 7 18 7s18-3 18-7"/>',
}


def node(c, x, y, w, h, icon, title, lines, tone, chips=(), columns=1):
    color, soft = TONES[tone]
    c.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="16" fill="#fff" stroke="{color}" stroke-width="3"/>')
    c.add(f'<circle cx="{x + w / 2}" cy="{y}" r="38" fill="{soft}" stroke="{color}" stroke-width="3"/>')
    c.add(f'<g transform="translate({x + w / 2 - 24} {y - 24})" fill="none" stroke="{color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">{ICONS[icon]}</g>')
    c.label(x + w / 2, y + 74, title, 25, INK, True, 'middle')
    for i, line in enumerate(lines):
        c.label(x + w / 2, y + 108 + i * 28, line, 19, MUTED, False, 'middle')
    # composants internes, en pastilles
    top, width = y + 108 + len(lines) * 28, (w - 32 - 10 * (columns - 1)) / columns
    for i, chip in enumerate(chips):
        cx, cy = x + 16 + (i % columns) * (width + 10), top + (i // columns) * 44
        c.add(f'<rect x="{cx}" y="{cy}" width="{width}" height="35" rx="9" fill="{soft}"/>')
        c.label(cx + width / 2, cy + 23, chip, 17, INK, False, 'middle')


def architecture():
    c = Canvas(2600, 2240, 'WolfGuard : la carte', 'Qui parle à qui, comment, et ce que contient chaque élément. Trait plein : en service. Pointillés : publication.')
    c.zone(40, 140, 480, 1420, 'Chez toi', 'blue')
    c.zone(700, 140, 1200, 395, 'GitHub', 'violet')
    c.zone(700, 630, 1200, 930, 'Cloudflare (gratuit)', 'amber')
    c.zone(2090, 630, 470, 930, 'Parc', 'green')
    c.zone(300, 1650, 2260, 220, 'Services publics sur Internet', 'gray', dashed=True)

    node(c, 90, 220, 380, 280, 'code', 'PC de développement', ['construit et publie'], 'slate', ['build-web · tests', 'wrangler deploy', 'clé de signature agents'])
    node(c, 90, 720, 380, 485, 'screen', 'Navigateur', ['chiffre sur l’appareil'], 'blue', ['Bibliothèque : Mémo et Coffre-fort (bout en bout)', 'Outils', 'Sécurité', 'Site web · Projet', 'Marché', 'E-commerce', 'Paramètres'])
    node(c, 90, 1280, 380, 160, 'screen', 'Téléphone', ['Authenticator'], 'blue')
    node(c, 790, 220, 420, 280, 'code', 'Dépôt public', ['branche main'], 'violet', ['app · browser · server', 'agent · marche · boutique', 'tests et analyse sécurité'])
    node(c, 1400, 220, 420, 280, 'globe', 'GitHub Pages', ['wolfguard.wavetools.fr'], 'violet', ['site (docs/)', 'agents Windows · Linux · Mac', 'empreintes et signatures'])
    node(c, 1050, 720, 500, 420, 'server', 'Worker wolfguard-api', ['routes /api/*'], 'amber', ['Connexion', 'Comptes', 'Groupes de droit', 'Sessions', 'Coffre et partages', 'Postes', 'Prise en main', 'Scans · CERT-FR', 'Journal', 'Site web', 'Marché', 'État du service'], 2)
    node(c, 1050, 1230, 500, 290, 'base', 'Base D1 (wolfguard-db)', ['500 Mo gratuits'], 'amber', ['users · sessions', 'vault · objects', 'endpoint_*', 'scan_* · remote_*', 'app_logs · site_*', 'marche_summary'], 2)
    node(c, 740, 1300, 240, 170, 'server', 'Worker marché', ['1 relevé / minute', 'aucun ordre'], 'amber')
    node(c, 2130, 720, 390, 610, 'screen', 'Postes (agent)', ['Windows · Linux · macOS'], 'green', ['Pare-feu et Defender', 'Anti-ransomware : règles, leurres, dossiers', 'Antivirus ClamAV', 'Filtre DNS, catégories et IP dangereuses', 'Clés USB bloquables', 'Quarantaine', 'Inventaire · clés BitLocker', 'Écran · terminal · fichiers', 'Maintenance : services, MAJ (tous OS)', 'Mise à jour automatique'])
    node(c, 725, 1725, 270, 120, 'globe', 'Plateformes crypto', ['prix publics'], 'gray')
    node(c, 1515, 1725, 370, 120, 'globe', 'CERT-FR · Spamhaus · OVH', ['alertes, listes, zone DNS'], 'gray')
    node(c, 2190, 1725, 270, 120, 'globe', 'URLhaus · DROP', ['sites et IP dangereux'], 'gray')

    c.arrow([(470, 340), (790, 340)], '', 'violet', dashed=True)
    c.tag(610, 340, ['git push', 'HTTPS 443'], 'violet')
    c.arrow([(1210, 340), (1400, 340)], '', 'violet', dashed=True)
    c.tag(1305, 310, ['publie docs/'], 'violet')
    c.arrow([(470, 770), (610, 770), (610, 570), (1610, 570), (1610, 500)], '', 'blue')
    c.tag(950, 570, ['pages · HTTPS 443'], 'blue')
    c.arrow([(470, 930), (1050, 930)], '', 'blue', both=True)
    c.tag(760, 930, ['/api · HTTPS 443', 'lien privé + code', 'données chiffrées'], 'blue')
    c.arrow([(280, 1242), (280, 1205)], '', 'blue')
    c.tag(400, 1224, ['code à 6 chiffres'], 'blue')
    c.arrow([(2130, 880), (1550, 880)], '', 'green', both=True)
    c.tag(1900, 880, ['rapports ↔ consignes', 'HTTPS 443 · jeton'], 'green')
    c.arrow([(2130, 1060), (1550, 1060)], '', 'green', both=True)
    c.tag(1900, 1060, ['prise en main', 'directe (WebRTC)', 'ou relayée par l’API'], 'green')
    c.arrow([(2325, 682), (2325, 340), (1820, 340)], '', 'violet', dashed=True)
    c.tag(2090, 340, ['mises à jour signées', 'Ed25519 · HTTPS 443'], 'violet')
    c.arrow([(1300, 1140), (1300, 1192)], '', 'amber', both=True)
    c.tag(1370, 1165, ['SQL'], 'amber')
    c.arrow([(980, 1385), (1050, 1385)], '', 'amber')
    c.arrow([(860, 1470), (860, 1687)], '', 'gray')
    c.tag(860, 1605, ['HTTPS · lecture seule'], 'gray')
    c.arrow([(1550, 1120), (1700, 1120), (1700, 1687)], '', 'gray')
    c.tag(1700, 1605, ['HTTPS'], 'gray')
    c.arrow([(2325, 1330), (2325, 1687)], '', 'gray')
    c.tag(2325, 1605, ['HTTPS · toutes les 12 h'], 'gray')

    def journey(y, title, tone, steps):
        color, soft = TONES[tone]
        c.label(60, y + 34, title, 23, color, True)
        width = (2260 - 40 * (len(steps) - 1)) / len(steps)
        for i, text in enumerate(steps):
            x = 300 + i * (width + 40)
            c.add(f'<rect x="{x}" y="{y}" width="{width}" height="54" rx="27" fill="#fff" stroke="{color}" stroke-width="2.5"/>')
            c.add(f'<circle cx="{x + 27}" cy="{y + 27}" r="19" fill="{color}"/>')
            c.label(x + 27, y + 34, str(i + 1), 20, '#fff', True, 'middle')
            c.label(x + width / 2 + 18, y + 33, text, 18, INK, False, 'middle')
            if i:
                c.arrow([(x - 36, y + 27), (x - 4, y + 27)], '', tone)

    journey(1920, 'Se connecter', 'blue', ['Lien privé', 'Code à 8 chiffres', 'Authenticator', 'Session de 4 h', 'Espace déchiffré'])
    journey(1998, 'Ajouter un poste', 'green', ['Installer l’agent', 'Associer le poste', 'Protection automatique', 'Rapports', 'Alertes et actions'])
    journey(2076, 'Publier', 'violet', ['Modifier le code', 'Construire et tester', 'git push', 'Site et agents en ligne', 'Postes mis à jour'])
    c.label(60, 2190, 'Sauvegarde : la base est copiée, chiffrée, sur le PC chaque dimanche ; restauration testée chaque mois ; copie de secours par mot de passe sur clé USB. Aucun secret dans le dépôt public.', 21, MUTED)
    return c


DIAGRAMS = [('schema', architecture)]
