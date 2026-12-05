"""Le schéma unique du projet (schema.png) : l'architecture. À mettre à jour à chaque changement qu'il décrit."""
from draw import Canvas


def architecture():
    c = Canvas(2400, 3260, "WolfGuard : architecture", "Qui parle à qui. Traits pleins : échanges permanents. Pointillés : publication et déploiement.")
    c.zone(40, 160, 560, 1360, 'Chez l’utilisateur', 'blue')
    c.zone(870, 160, 650, 1360, 'WolfGuard en ligne', 'amber')
    c.zone(1830, 160, 530, 1360, 'Services extérieurs et données', 'gray', dashed=True)

    c.box(80, 240, 480, 250, 'Navigateur', ['Mémo · Coffre-fort · Outils', 'Sécurité · Site web · Marché', 'app/ + browser/', 'Chiffre et déchiffre sur l’appareil'], 'blue', 19, 24)
    c.box(80, 640, 480, 260, 'Postes du parc', ['Agent agent/ (Windows, Linux, macOS)', 'Un jeton par poste', 'ClamAV, filtrage web DNS', 'Bureau à distance, terminal, fichiers'], 'green', 19, 24)
    c.box(80, 1210, 480, 240, 'PC de développement', ['Code, tests, build', 'Clé de signature des agents', 'Sauvegarde chiffrée le dimanche'], 'slate', 19, 24)

    c.box(910, 240, 570, 170, 'GitHub Pages', ['wolfguard.wavetools.fr', 'Sert docs/ (site généré) et les agents signés'], 'violet', 19, 24)
    c.box(910, 580, 570, 300, 'Worker wolfguard-api (Cloudflare)', ['server/ : routes /api/*', 'Lien privé, code + Authenticator', 'Sessions, droits, groupes, journal', 'Consignes et rapports des postes', 'Résumé du Marché (propriétaire)'], 'amber', 19, 24)
    c.box(910, 990, 570, 190, 'Worker wolfguard-marche', ['marche/cloud/ : un relevé par minute', 'Lecture seule, aucun argent', 'Mesure jusqu’au 12 décembre 2026'], 'amber', 19, 24)
    c.box(910, 1280, 570, 170, 'Dépôt GitHub (public)', ['Branche main : code + docs/', 'Tests et analyse de sécurité à chaque push'], 'violet', 19, 24)

    c.box(1870, 240, 450, 170, 'CERT-FR · Spamhaus', ['Avis de vulnérabilités', 'Adresses à bloquer'], 'gray', 19, 24)
    c.cylinder(1900, 610, 390, 260, 'Base D1', ['wolfguard-db', 'comptes, postes, droits', 'coffre chiffré, Marché'], 'amber')
    c.box(1870, 990, 450, 190, 'Plateformes crypto', ['Kraken, Coinbase, Bitstamp', 'OKX, Bybit EU', 'Prix publics'], 'gray', 19, 24)
    c.box(80, 990, 480, 130, 'URLhaus', ['Domaines malveillants, toutes les 12 h'], 'gray', 19, 24)

    # navigateur
    c.arrow([(560, 290), (910, 290)], '', 'blue')
    c.tag(735, 290, ['pages HTTPS'], 'blue')
    c.arrow([(560, 440), (750, 440), (750, 640), (910, 640)], '', 'blue', both=True)
    c.tag(750, 540, ['/api/*', 'données chiffrées'], 'blue')
    # postes
    c.arrow([(560, 770), (910, 770)], '', 'green', both=True)
    c.tag(735, 770, ['rapports', 'et consignes'], 'green')
    c.arrow([(320, 990), (320, 900)], '', 'gray')
    c.arrow([(910, 370), (620, 370), (620, 690), (560, 690)], '', 'violet', dashed=True)
    c.tag(620, 640, ['mises à jour', 'signées'], 'violet')
    # serveur
    c.arrow([(1480, 740), (1900, 740)], '', 'amber', both=True)
    c.tag(1670, 740, ['lecture / écriture'], 'amber')
    c.arrow([(1870, 325), (1670, 325), (1670, 640), (1480, 640)], '', 'gray')
    c.tag(1670, 480, ['listes lues', 'par l’API'], 'gray')
    c.arrow([(1870, 1080), (1480, 1080)], '', 'gray')
    c.tag(1670, 1080, ['carnets de prix'], 'gray')
    c.arrow([(1480, 1020), (1800, 1020), (1800, 830), (1900, 830)], '', 'amber', dashed=True)
    c.tag(1640, 1020, ['résumé écrit', 'dans la base'], 'amber')
    # publication
    c.arrow([(560, 1360), (910, 1360)], '', 'violet', dashed=True)
    c.tag(735, 1360, ['git push'], 'violet')
    c.arrow([(560, 1260), (790, 1260), (790, 840), (910, 840)], '', 'amber', dashed=True)
    c.tag(790, 1150, ['wrangler', 'deploy'], 'amber')
    c.arrow([(1480, 1360), (1760, 1360), (1760, 200), (1195, 200), (1195, 240)], '', 'violet', dashed=True)
    c.tag(1760, 1270, ['publie docs/'], 'violet')
    def band(y, height, title, tone, boxes):
        c.zone(40, y, 2320, height, title, tone)
        width = (2320 - 24 * (len(boxes) + 1)) / len(boxes)
        for i, (name, lines) in enumerate(boxes):
            c.box(64 + i * (width + 24), y + 55, width, height - 80, name, lines, tone, 17, 21)

    band(1560, 330, 'Sections de l’application (app/js/views, app/js/ui)', 'blue', [
        ('Mémo', ['Fiches, procédures, commandes', 'Dossiers, favoris, recherche', 'Éditeur, import, PDF', 'Ports et protocoles']),
        ('Coffre-fort', ['Identifiants chiffrés', 'Dossier personnel par compte', 'Partage par lien', 'Import, journal']),
        ('Outils', ['Analyse d’adresse IP', 'Empreintes de fichiers', 'Outils de texte']),
        ('Sécurité', ['Postes et sections de postes', 'Scans passif, actif, carte,', 'vulnérabilités (CERT-FR)', 'EDR, antivirus, filtrage web', 'Prise en main']),
        ('Site web', ['Pages, textes, menu, code', 'Médias, plan, bilan', 'Visites, publication GitHub']),
        ('Marché', ['Propriétaire seulement', 'Étapes et conditions', 'avant tout argent réel']),
        ('Paramètres', ['Comptes, groupes de droit', 'Sessions, connexions, journal', 'État du service'])])
    band(1920, 330, 'API (server/lib/wolfguard)', 'amber', [
        ('Entrée et comptes', ['core, request, otp', 'users, session-policy', 'Essais limités']),
        ('Droits', ['permissions, access-groups', 'fleet-groups, agent-access', 'workspace-access']),
        ('Espaces', ['personal-vault, workspace-key', 'share, files, object-store', 'storage-usage']),
        ('Postes', ['agents, presence, endpoints', 'antivirus-spec, remote', 'terminal, threat-list']),
        ('Analyses', ['scan-spec, certfr', 'access (Spamhaus)']),
        ('Exploitation', ['journal, retention', 'service, website'])])
    band(2280, 300, 'Données (base D1, migrations server/drizzle)', 'slate', [
        ('Comptes', ['users, sessions', 'user_invitations, login_throttle', 'access_groups, permission_audit']),
        ('Coffre et fichiers', ['vault, vault_journal, rotations', 'objects, object_chunks', 'shared_secrets']),
        ('Postes', ['scan_agents, fleet_groups', 'endpoint_states, endpoint_events', 'endpoint_commands, software,', 'vulnerabilities, global_policy']),
        ('Distance et scans', ['remote_sessions, remote_inputs', 'terminal_commands', 'scan_jobs, scan_intelligence']),
        ('Divers', ['app_logs, access_blocks', 'site_hits, site_origins', 'backup_runs, marche_summary'])])
    band(2610, 300, 'Fabriquer et publier', 'violet', [
        ('Dossiers', ['app/ browser/ : site', 'server/ : API', 'agent/ : programme des postes', 'marche/ : mesure']),
        ('Construire et tester', ['node scripts/build-web.mjs', 'node scripts/verify.mjs', 'npm test (tests/)']),
        ('Publier', ['git push origin main', 'agents signés automatiquement', 'docs/ jamais modifié à la main']),
        ('Déployer', ['server/standalone : wrangler deploy', 'marche/cloud : wrangler deploy', 'SQL : wrangler d1 execute']),
        ('Sauvegarder', ['scripts/backup-d1.mjs', 'dimanche 3 h, chiffrée', 'restauration testée chaque mois'])])
    band(2940, 280, 'Règles et limites', 'red', [
        ('Argent', ['Rien de payant', '100 000 requêtes par jour', '100 000 écritures par jour', 'Base : 500 Mo']),
        ('Confidentialité', ['Dépôt public : aucun secret,', 'aucune donnée personnelle', 'Secrets dans le Worker']),
        ('Sécurité', ['Clé de signature jamais régénérée', 'Chiffrement AES-256-GCM', 'Session : 4 h, 24 h au plus']),
        ('Marché', ['Aucun ordre, aucune clé', 'Moteur seulement si gain répété :', '20 fois par jour, 3 jours']),
        ('Interface', ['Animations automatiques', 'Maquettes avant refonte'])])
    return c


DIAGRAMS = [('schema', architecture)]
