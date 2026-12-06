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


def node(c, x, y, w, h, icon, title, lines, tone):
    color, soft = TONES[tone]
    c.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="16" fill="#fff" stroke="{color}" stroke-width="3"/>')
    c.add(f'<circle cx="{x + w / 2}" cy="{y}" r="38" fill="{soft}" stroke="{color}" stroke-width="3"/>')
    c.add(f'<g transform="translate({x + w / 2 - 24} {y - 24})" fill="none" stroke="{color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">{ICONS[icon]}</g>')
    c.label(x + w / 2, y + 74, title, 25, INK, True, 'middle')
    for i, line in enumerate(lines):
        c.label(x + w / 2, y + 108 + i * 28, line, 19, MUTED, False, 'middle')


def architecture():
    c = Canvas(2200, 1480, 'WolfGuard : la carte', 'Qui parle à qui, et comment. Les flèches vont de celui qui demande vers celui qui répond ; les doubles échangent dans les deux sens.')
    c.zone(40, 140, 420, 1000, 'Chez toi', 'blue')
    c.zone(620, 140, 960, 280, 'GitHub', 'violet')
    c.zone(620, 520, 960, 620, 'Cloudflare (gratuit)', 'amber')
    c.zone(1740, 520, 420, 620, 'Parc', 'green')
    c.zone(300, 1220, 1860, 220, 'Services publics sur Internet', 'gray', dashed=True)

    node(c, 90, 220, 320, 170, 'code', 'PC de développement', ['code · tests · build', 'wrangler deploy'], 'slate')
    node(c, 90, 600, 320, 170, 'screen', 'Navigateur', ['l’application', 'chiffre sur l’appareil'], 'blue')
    node(c, 660, 215, 360, 160, 'code', 'Dépôt public', ['branche main', 'tests à chaque envoi'], 'violet')
    node(c, 1180, 215, 360, 160, 'globe', 'GitHub Pages', ['wolfguard.wavetools.fr', 'site + agents'], 'violet')
    node(c, 900, 600, 400, 170, 'server', 'Worker wolfguard-api', ['comptes · droits · consignes', '/api/*'], 'amber')
    node(c, 960, 900, 280, 170, 'base', 'Base D1', ['wolfguard-db', 'données chiffrées'], 'amber')
    node(c, 650, 920, 240, 150, 'server', 'Worker marché', ['1 relevé / minute'], 'amber')
    node(c, 1790, 600, 320, 170, 'screen', 'Postes (agent)', ['Windows · Linux · macOS', 'filtre DNS local : port 53'], 'green')
    node(c, 650, 1295, 270, 120, 'globe', 'Plateformes crypto', ['prix publics'], 'gray')
    node(c, 1270, 1295, 270, 120, 'globe', 'CERT-FR · Spamhaus', ['alertes, listes'], 'gray')
    node(c, 1815, 1295, 270, 120, 'globe', 'URLhaus', ['sites dangereux'], 'gray')

    c.arrow([(410, 300), (660, 300)], '', 'violet', dashed=True)
    c.tag(535, 300, ['git push', 'HTTPS 443'], 'violet')
    c.arrow([(1020, 300), (1180, 300)], '', 'violet', dashed=True)
    c.tag(1100, 270, ['publie docs/'], 'violet')
    c.arrow([(410, 640), (540, 640), (540, 465), (1360, 465), (1360, 375)], '', 'blue')
    c.tag(850, 465, ['pages · HTTPS 443'], 'blue')
    c.arrow([(410, 700), (900, 700)], '', 'blue', both=True)
    c.tag(540, 700, ['/api · HTTPS 443', 'lien privé + code'], 'blue')
    c.arrow([(1790, 685), (1300, 685)], '', 'green', both=True)
    c.tag(1660, 685, ['HTTPS 443', 'jeton du poste'], 'green')
    c.arrow([(1950, 562), (1950, 300), (1540, 300)], '', 'violet', dashed=True)
    c.tag(1760, 300, ['mises à jour signées', 'Ed25519 · HTTPS 443'], 'violet')
    c.arrow([(1100, 770), (1100, 862)], '', 'amber', both=True)
    c.tag(1100, 815, ['SQL'], 'amber')
    c.arrow([(890, 995), (960, 995)], '', 'amber')
    c.arrow([(770, 1070), (770, 1257)], '', 'gray')
    c.tag(770, 1180, ['HTTPS · lecture seule'], 'gray')
    c.arrow([(1300, 740), (1405, 740), (1405, 1257)], '', 'gray')
    c.tag(1405, 1180, ['HTTPS'], 'gray')
    c.arrow([(1950, 770), (1950, 1257)], '', 'gray')
    c.tag(1950, 1180, ['HTTPS · toutes les 12 h'], 'gray')

    c.label(64, 900, 'Trait plein : en service', 19, MUTED)
    c.label(64, 932, 'Pointillés : publication', 19, MUTED)
    c.label(64, 988, 'Sauvegarde de la base :', 19, INK, True)
    c.label(64, 1018, 'le dimanche, chiffrée,', 19, MUTED)
    c.label(64, 1046, 'sur le PC de développement', 19, MUTED)
    return c


DIAGRAMS = [('schema', architecture)]
