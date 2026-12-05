"""Le schéma unique du projet (schema.png). À mettre à jour à chaque changement qu'il décrit."""
from draw import Canvas


def projet():
    c = Canvas(2400, 1850, "WolfGuard : tout le projet en un schéma", "Application web privée : mémos, coffre-fort, outils, sécurité du parc, site web, suivi de marché.")

    def row(y, h, title, tone, boxes):
        c.zone(40, y, 2320, h, title, tone)
        width = (2320 - 30 * (len(boxes) + 1)) / len(boxes)
        for i, (name, lines) in enumerate(boxes):
            c.box(70 + i * (width + 30), y + 55, width, h - 80, name, lines, tone, 17, 21)

    row(150, 290, "1 · L'application (navigateur, wolfguard.wavetools.fr)", 'blue', [
        ('Mémo', ['Fiches, dossiers, procédures', 'Éditeur et recherche']),
        ('Coffre-fort', ['Chiffré dans le navigateur', 'Partage par lien']),
        ('Outils', ['Adresses IP, ports', 'Empreintes, texte']),
        ('Sécurité', ['Postes, scans réseau', 'Antivirus, protection', 'Prise en main, terminal']),
        ('Site web', ['Éditeur visuel du site', 'Menu, textes, code', 'Tableau de bord visites']),
        ('Marché (propriétaire)', ['Écarts de prix crypto', 'Mesure seulement', 'Aucun argent engagé'])])
    row(470, 270, "2 · Accès et sécurité", 'red', [
        ('Entrée', ['Lien privé : clé après #', 'Sinon : page introuvable']),
        ('Connexion', ['Code + Authenticator', 'Essais ralentis par adresse', '4 h d’inactivité, 24 h au plus']),
        ('Droits', ['Propriétaire, administrateurs,', 'utilisateurs et groupes']),
        ('Chiffrement', ['AES-256-GCM', 'Déchiffré sur l’appareil']),
        ('Dépôt public', ['Aucun secret', 'Aucune donnée personnelle'])])
    row(770, 300, "3 · Cloudflare (offre gratuite)", 'amber', [
        ('Worker wolfguard-api', ['server/ : routes /api/*', 'Sessions, droits, journal', 'Filtrage web commun aux postes']),
        ('Base D1 wolfguard-db', ['Comptes, postes, coffre chiffré', 'Résumé du Marché', '500 Mo au plus']),
        ('Worker wolfguard-arbitrage', ['arbitrage/cloud/', 'Un relevé par minute', '5 plateformes, prix publics', 'Jusqu’au 12 décembre 2026']),
        ('Quotas du compte', ['100 000 requêtes par jour', '100 000 lignes écrites par jour', 'Visibles dans État du service'])])
    row(1100, 290, "4 · Les postes", 'green', [
        ('Agent (Windows, Linux, macOS)', ['agent/ : contacte l’API', 'Un jeton par poste', 'Droits admin demandés à l’installation (Windows)']),
        ('Protection', ['ClamAV (Windows x64)', 'Filtrage web DNS', 'Listes mises à jour toutes les 12 h']),
        ('Prise en main', ['Bureau à distance', 'Terminal, fichiers']),
        ('Mises à jour', ['Signées Ed25519', 'Clé privée chiffrée sur le PC,', 'à ne jamais régénérer'])])
    row(1420, 290, "5 · Fabriquer, publier, sauvegarder", 'violet', [
        ('Code', ['app/, browser/, server/,', 'agent/, arbitrage/', 'scripts/, tests/']),
        ('Publier le site', ['node scripts/build-web.mjs', 'git push : GitHub Pages sert docs/', 'docs/ ne se modifie pas à la main']),
        ('Déployer', ['cd server/standalone', 'npx wrangler deploy', 'SQL : server/drizzle/']),
        ('Sauvegarde', ['Dimanche 3 h, chiffrée', 'Restauration testée chaque mois']),
        ('Règles', ['Rien de payant', 'Animations partout', 'Tests ciblés, commit, push', 'Ce schéma à jour'])])
    c.tag(1200, 1770, ['Marché : moteur construit seulement si un même trajet est gagnant au moins 20 fois par jour sur 3 jours'], 'slate')
    return c


DIAGRAMS = [('schema', projet)]
