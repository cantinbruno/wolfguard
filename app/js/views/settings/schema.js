'use strict';

// Paramètres > Schéma: the map of the whole project, drawn here. Keep it up to date with every change it describes.
// Little text, and no arrow crosses another.
window.workspaceSchema = (() => {
  const TONES = {blue: ['#2563eb', '#eaf1ff'], green: ['#0f9d63', '#e5f7ee'], amber: ['#c27803', '#fff4dc'], violet: ['#7c4dff', '#f0ebff'], slate: ['#334766', '#e8edf5'], gray: ['#8793a8', '#f1f3f7']};
  const INK = '#0f1d33', MUTED = '#52627d', FONT = 'font-family="Segoe UI,Inter,Arial,sans-serif"';
  const ICONS = {
    screen: '<rect x="2" y="4" width="44" height="30" rx="4"/><path d="M16 44h16M24 34v10"/>',
    server: '<rect x="4" y="4" width="40" height="17" rx="4"/><rect x="4" y="27" width="40" height="17" rx="4"/><path d="M11 12h.1M11 35h.1M20 12h16M20 35h16"/>',
    code: '<path d="M16 12L4 24l12 12M32 12l12 12-12 12M27 8l-6 32"/>',
    globe: '<circle cx="24" cy="24" r="20"/><path d="M4 24h40M24 4c-12 12-12 28 0 40M24 4c12 12 12 28 0 40"/>',
    base: '<ellipse cx="24" cy="10" rx="18" ry="7"/><path d="M6 10v28c0 4 8 7 18 7s18-3 18-7V10M6 24c0 4 8 7 18 7s18-3 18-7"/>'
  };
  const safe = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const label = (x, y, text, size, color = INK, bold = false, anchor = 'middle') => `<text x="${x}" y="${y}" ${FONT} font-size="${size}"${bold ? ' font-weight="700"' : ''} fill="${color}" text-anchor="${anchor}">${safe(text)}</text>`;
  const zone = (x, y, w, h, title, tone, dashed) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="22" fill="${TONES[tone][1]}" fill-opacity=".55" stroke="${TONES[tone][0]}" stroke-width="2.5"${dashed ? ' stroke-dasharray="10 7"' : ''}/>` + label(x + 22, y + 36, title.toUpperCase(), 21, TONES[tone][0], true, 'start');
  function node(x, y, w, h, icon, title, lines, tone, chips = [], columns = 1) {
    const [color, soft] = TONES[tone], top = y + 108 + lines.length * 28, width = (w - 32 - 10 * (columns - 1)) / columns, middle = x + w / 2;
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="16" fill="#fff" stroke="${color}" stroke-width="3"/><circle cx="${middle}" cy="${y}" r="38" fill="${soft}" stroke="${color}" stroke-width="3"/><g transform="translate(${middle - 24} ${y - 24})" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${ICONS[icon]}</g>`
      + label(middle, y + 74, title, 25, INK, true) + lines.map((line, i) => label(middle, y + 108 + i * 28, line, 19, MUTED)).join('')
      + chips.map((chip, i) => { const cx = x + 16 + (i % columns) * (width + 10), cy = top + Math.floor(i / columns) * 44; return `<rect x="${cx}" y="${cy}" width="${width}" height="35" rx="9" fill="${soft}"/>` + label(cx + width / 2, cy + 23, chip, 17); }).join('');
  }
  const arrow = (points, tone, {dashed, both} = {}) => `<path d="M${points.map(point => point.join(' ')).join(' L')}" fill="none" stroke="${TONES[tone][0]}" stroke-width="3" stroke-linejoin="round"${dashed ? ' stroke-dasharray="11 8"' : ''} marker-end="url(#schema-${tone})"${both ? ` marker-start="url(#schema-${tone})"` : ''}/>`;
  function tag(cx, cy, rows, tone) {
    const w = Math.max(...rows.map(row => row.length * 16 * 0.53)) + 20, h = rows.length * 21.6 + 10;
    return `<rect x="${cx - w / 2}" y="${cy - h / 2}" width="${w}" height="${h}" rx="8" fill="#fff" stroke="${TONES[tone][0]}" stroke-opacity=".6"/>` + rows.map((row, i) => label(cx, cy - h / 2 + 21.8 + i * 21.6, row, 16)).join('');
  }

  function svg() {
    const parts = [
      '<rect width="2600" height="1980" fill="#f3f6fb"/>', label(48, 64, 'WolfGuard : la carte', 40, INK, true, 'start'),
      label(48, 104, 'Qui parle à qui, comment, et ce que contient chaque élément. Trait plein : en service. Pointillés : publication.', 21, MUTED, false, 'start'),
      zone(40, 140, 480, 1420, 'Chez toi', 'blue'), zone(700, 140, 1200, 395, 'GitHub', 'violet'), zone(700, 630, 1200, 930, 'Cloudflare (gratuit)', 'amber'),
      zone(2090, 630, 470, 930, 'Parc', 'green'), zone(1100, 1650, 1460, 220, 'Services publics sur Internet', 'gray', true),

      node(90, 220, 380, 280, 'code', 'PC de développement', ['construit et publie'], 'slate', ['build-web · tests', 'wrangler deploy', 'clé de signature agents']),
      node(90, 720, 380, 485, 'screen', 'Navigateur', ['chiffre sur l’appareil'], 'blue', ['Mémo', 'Coffre-fort (bout en bout)', 'Outils', 'Sécurité', 'Site web : WaveTools · Boutique', 'Projet', 'Paramètres · Clés API · Schéma']),
      node(90, 1280, 380, 160, 'screen', 'Téléphone', ['Authenticator'], 'blue'),
      node(790, 220, 420, 280, 'code', 'Dépôt public', ['branche main'], 'violet', ['app · browser · server', 'agent · extension', 'tests et analyse sécurité']),
      node(1400, 220, 420, 280, 'globe', 'GitHub Pages', ['wolfguard.wavetools.fr'], 'violet', ['site (docs/)', 'agents Windows · Linux · Mac', 'empreintes et signatures']),
      node(1050, 720, 500, 420, 'server', 'Worker wolfguard-api', ['routes /api/*'], 'amber', ['Connexion', 'Comptes', 'Droits par section', 'Sessions', 'Coffre et partages', 'Postes', 'Prise en main', 'Scans · CERT-FR', 'Journal', 'Site web', 'État du service'], 2),
      node(1050, 1230, 500, 290, 'base', 'Base D1 (wolfguard-db)', ['500 Mo gratuits'], 'amber', ['users · sessions', 'vault · objects', 'endpoint_*', 'scan_* · remote_*', 'app_logs · site_*'], 2),
      node(2130, 720, 390, 610, 'screen', 'Postes (agent)', ['Windows · Linux · macOS'], 'green', ['Pare-feu et Defender', 'Anti-ransomware : règles, leurres, dossiers', 'Antivirus ClamAV', 'Filtre DNS, catégories et IP dangereuses', 'Clés USB bloquables', 'Quarantaine', 'Inventaire · clés BitLocker', 'Écran · terminal · fichiers', 'Maintenance : services, MAJ (tous OS)', 'Mise à jour automatique']),
      node(1515, 1725, 370, 120, 'globe', 'CERT-FR · Spamhaus · OVH', ['alertes, listes, zone DNS'], 'gray'),
      node(2190, 1725, 270, 120, 'globe', 'URLhaus · DROP', ['sites et IP dangereux'], 'gray'),

      arrow([[470, 340], [790, 340]], 'violet', {dashed: true}), tag(610, 340, ['git push', 'HTTPS 443'], 'violet'),
      arrow([[1210, 340], [1400, 340]], 'violet', {dashed: true}), tag(1305, 310, ['publie docs/'], 'violet'),
      arrow([[470, 770], [610, 770], [610, 570], [1610, 570], [1610, 500]], 'blue'), tag(950, 570, ['pages · HTTPS 443'], 'blue'),
      arrow([[470, 930], [1050, 930]], 'blue', {both: true}), tag(760, 930, ['/api · HTTPS 443', 'lien privé + code', 'données chiffrées'], 'blue'),
      arrow([[280, 1242], [280, 1205]], 'blue'), tag(400, 1224, ['code à 6 chiffres'], 'blue'),
      arrow([[2130, 880], [1550, 880]], 'green', {both: true}), tag(1900, 880, ['rapports ↔ consignes', 'HTTPS 443 · jeton'], 'green'),
      arrow([[2130, 1060], [1550, 1060]], 'green', {both: true}), tag(1900, 1060, ['prise en main', 'directe (WebRTC)', 'ou relayée par l’API'], 'green'),
      arrow([[2325, 682], [2325, 340], [1820, 340]], 'violet', {dashed: true}), tag(2090, 340, ['mises à jour signées', 'Ed25519 · HTTPS 443'], 'violet'),
      arrow([[1300, 1140], [1300, 1192]], 'amber', {both: true}), tag(1370, 1165, ['SQL'], 'amber'),
      arrow([[1550, 1120], [1700, 1120], [1700, 1687]], 'gray'), tag(1700, 1605, ['HTTPS'], 'gray'),
      arrow([[2325, 1330], [2325, 1687]], 'gray'), tag(2325, 1605, ['HTTPS · toutes les 12 h'], 'gray'),
      label(60, 1935, 'Sauvegarde : la base est copiée, chiffrée, sur le PC chaque dimanche ; restauration testée chaque mois ; copie de secours par mot de passe sur clé USB. Aucun secret dans le dépôt public.', 21, MUTED, false, 'start')
    ];
    const markers = Object.entries(TONES).map(([tone, [color]]) => `<marker id="schema-${tone}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${color}"/></marker>`).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2600 1980" role="img" aria-label="Schéma du projet WolfGuard"><defs>${markers}</defs>${parts.join('')}</svg>`;
  }
  function mount(host) {
    host.innerHTML = '<div class="schema-tools"><button type="button" class="settings-btn" aria-pressed="false">Agrandir</button></div><div class="schema-view" tabindex="0" role="group" aria-label="Schéma, à faire défiler">' + svg() + '</div>';
    const button = host.querySelector('button'), view = host.querySelector('.schema-view');
    button.onclick = () => { const large = view.dataset.large !== 'true'; view.dataset.large = String(large); button.setAttribute('aria-pressed', String(large)); button.textContent = large ? 'Ajuster' : 'Agrandir'; };
  }
  return {mount, svg};
})();
