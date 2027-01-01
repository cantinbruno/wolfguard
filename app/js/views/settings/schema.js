'use strict';

// Paramètres > Schéma: the map of the whole project, drawn here. Keep it up to date with every change it describes.
// Made for one screen without scrolling: few words, three columns, and no arrow crosses another.
window.workspaceSchema = (() => {
  const TONES = {blue: '#5b9dff', green: '#3ecf8e', amber: '#f0b344', violet: '#a98bff', gray: '#94a3b8'};
  const INK = '#eef4fb', MUTED = '#a9b8ca', FONT = 'font-family="Segoe UI,Inter,Arial,sans-serif"';
  const ICONS = {
    screen: '<rect x="2" y="4" width="44" height="30" rx="4"/><path d="M16 44h16M24 34v10"/>',
    server: '<rect x="4" y="4" width="40" height="17" rx="4"/><rect x="4" y="27" width="40" height="17" rx="4"/><path d="M11 12h.1M11 35h.1M20 12h16M20 35h16"/>',
    code: '<path d="M16 12L4 24l12 12M32 12l12 12-12 12M27 8l-6 32"/>',
    globe: '<circle cx="24" cy="24" r="20"/><path d="M4 24h40M24 4c-12 12-12 28 0 40M24 4c12 12 12 28 0 40"/>',
    base: '<ellipse cx="24" cy="10" rx="18" ry="7"/><path d="M6 10v28c0 4 8 7 18 7s18-3 18-7V10M6 24c0 4 8 7 18 7s18-3 18-7"/>'
  };
  const W = 1760, H = 930, CARD = 440, X = [20, 660, 1300], ROWS = [[20, 165], [255, 360], [685, 200]];
  const safe = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const label = (x, y, text, size, color = INK, bold = false, anchor = 'middle') => `<text x="${x}" y="${y}" ${FONT} font-size="${size}"${bold ? ' font-weight="700"' : ''} fill="${color}" text-anchor="${anchor}">${safe(text)}</text>`;
  function card(column, row, icon, title, place, tone, chips, columns = 2) {
    const x = X[column], [y, h] = ROWS[row], color = TONES[tone], width = (CARD - 28 - 8 * (columns - 1)) / columns;
    return `<rect x="${x}" y="${y}" width="${CARD}" height="${h}" rx="16" fill="#13233a" stroke="${color}" stroke-width="2.5"/><g transform="translate(${x + 18} ${y + 16}) scale(.8)" fill="none" stroke="${color}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">${ICONS[icon]}</g>`
      + label(x + 70, y + 34, title, 24, INK, true, 'start') + label(x + 70, y + 56, place, 16, color, false, 'start')
      + chips.map((chip, i) => { const cx = x + 14 + (i % columns) * (width + 8), cy = y + 72 + Math.floor(i / columns) * 40; return `<rect x="${cx}" y="${cy}" width="${width}" height="33" rx="8" fill="${color}" fill-opacity=".14"/>` + label(cx + width / 2, cy + 22, chip, 17); }).join('');
  }
  const arrow = (points, tone, {dashed, both} = {}) => `<path d="M${points.map(point => point.join(' ')).join(' L')}" fill="none" stroke="${TONES[tone]}" stroke-width="3" stroke-linejoin="round"${dashed ? ' stroke-dasharray="10 7"' : ''} marker-end="url(#schema-${tone})"${both ? ` marker-start="url(#schema-${tone})"` : ''}/>`;
  const note = (x, y, rows, anchor = 'middle') => rows.map((row, i) => label(x, y + i * 21, row, 16, MUTED, false, anchor)).join('');

  function svg() {
    const parts = [
      card(0, 0, 'code', 'PC de développement', 'Chez toi · construit et publie', 'gray', ['construction, tests', 'déploiement de l’API', 'signature des agents', 'sauvegarde']),
      card(1, 0, 'code', 'Dépôt public', 'GitHub · branche main', 'violet', ['app · browser', 'server · agent', 'tests automatiques', 'analyse sécurité']),
      card(2, 0, 'globe', 'GitHub Pages', 'wolfguard.wavetools.fr', 'violet', ['le site', 'agents Windows', 'agents Linux, Mac', 'signatures']),
      card(0, 1, 'screen', 'Navigateur', 'Chez toi · chiffre sur l’appareil', 'blue', ['Mémo', 'Coffre-fort (bout en bout)', 'Outils · Projet', 'Sécurité', 'Site web : WaveTools, Boutique', 'Comptes et droits', 'GitHub · Clés API'], 1),
      card(1, 1, 'server', 'API wolfguard-api', 'Cloudflare · gratuit', 'amber', ['Connexion', 'Sessions', 'Comptes', 'Droits par section', 'Coffre', 'Partages', 'Postes', 'Prise en main', 'Scans', 'CERT-FR', 'Site web', 'Journal', 'État du service', 'Domaine OVH']),
      card(2, 1, 'screen', 'Postes (agent)', 'Windows · Linux · macOS', 'green', ['Pare-feu, Defender', 'Antivirus ClamAV', 'Anti-ransomware', 'Filtrage web', 'IP dangereuses', 'Clés USB', 'Quarantaine', 'Inventaire', 'Clés BitLocker', 'Écran, terminal', 'Fichiers', 'Maintenance, isolement', 'Relevé du réseau', 'Mise à jour auto']),
      card(0, 2, 'screen', 'Téléphone', 'Chez toi · Authenticator', 'blue', ['code à 6 chiffres'], 1),
      card(1, 2, 'base', 'Base D1', 'Cloudflare · 500 Mo gratuits', 'amber', ['comptes', 'coffre', 'postes', 'scans', 'journal', 'site web'], 3),
      card(2, 2, 'globe', 'Services publics', 'Internet · gratuits', 'gray', ['CERT-FR', 'CISA, EPSS', 'OVH', 'URLhaus', 'Spamhaus', 'GreyNoise', 'SANS', 'CJ, Stripe', 'ntfy'], 3),

      arrow([[460, 102], [660, 102]], 'violet', {dashed: true}), note(560, 88, ['git push']),
      arrow([[1100, 102], [1300, 102]], 'violet', {dashed: true}), note(1200, 88, ['publie le site']),
      arrow([[1420, 185], [1420, 220], [240, 220], [240, 255]], 'blue'), note(560, 210, ['pages du site']),
      arrow([[1540, 185], [1540, 255]], 'violet', {dashed: true}), note(1554, 226, ['mises à jour signées'], 'start'),
      arrow([[460, 420], [660, 420]], 'blue', {both: true}), note(560, 385, ['HTTPS', 'données chiffrées']),
      arrow([[1100, 380], [1300, 380]], 'green', {both: true}), note(1200, 345, ['rapports', 'et consignes']),
      arrow([[1100, 500], [1300, 500]], 'green', {both: true}), note(1200, 486, ['prise en main']),
      arrow([[240, 685], [240, 615]], 'blue'), note(254, 656, ['connexion'], 'start'),
      arrow([[880, 615], [880, 685]], 'amber', {both: true}), note(866, 656, ['données'], 'end'),
      arrow([[1040, 615], [1040, 650], [1420, 650], [1420, 685]], 'gray'), note(1200, 640, ['alertes, zone DNS']),
      arrow([[1540, 615], [1540, 685]], 'gray'), note(1554, 656, ['listes de blocage'], 'start'),
      label(W / 2, 914, 'Trait plein : en service. Pointillés : publication. La base est copiée, chiffrée, sur le PC chaque dimanche.', 17, MUTED)
    ];
    const markers = Object.entries(TONES).map(([tone, color]) => `<marker id="schema-${tone}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="20" markerHeight="20" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${color}"/></marker>`).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Schéma du projet WolfGuard"><defs>${markers}</defs>${parts.join('')}</svg>`;
  }
  return {mount(host) { host.innerHTML = '<div class="schema-view">' + svg() + '</div>'; }, svg};
})();
