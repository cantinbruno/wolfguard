'use strict';

// Outils > Lien, QR code et IP: a suspicious link or address is opened by the API, never by this browser; a QR code is
// read here and only shown.
const suspectTool = {value: '', html: '', busy: false};

// Text of a QR code in an image, or null. The library is loaded on first use.
async function readQRImage(file) {
  if (!file || file.size > 20 * 1024 * 1024) throw new Error('Choisis une image de moins de 20 Mo.');
  const [image] = await Promise.all([createImageBitmap(file).catch(() => { throw new Error('Image illisible.'); }), loadAppScript('vendor/jsqr-1.4.0.js')]);
  // A large screenshot is often read better at a smaller size.
  for (const side of [1600, 900, 450]) {
    const scale = Math.min(1, side / Math.max(image.width, image.height)), canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale)); canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d', {willReadFrequently: true});
    context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const code = jsQR(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
    if (code?.data) return code.data;
  }
  return null;
}

function suspectLinkHTML(result) {
  const date = result.created ? new Date(result.created).toLocaleDateString('fr-FR') : null;
  return '<section class="domain-check-panel"><h3>' + (result.flags.length ? result.flags.length + ' signe(s) à regarder' : 'Aucun signe suspect trouvé') + '</h3>' +
    (result.flags.length ? '<ul class="domain-checks">' + result.flags.map(flag => '<li class="domain-check-row is-warn"><span class="domain-check-status">Attention</span><div><strong>' + esc(flag) + '</strong></div></li>').join('') + '</ul>' : '') +
    '<dl class="network-result-list">' + networkResultRow('Site final', result.host) + networkResultRow('Domaine créé le', date || 'Inconnu') + networkResultRow('Titre de la page', result.page?.title || '—') + '</dl></section>' +
    '<section class="domain-check-panel"><h3>Chemin suivi</h3><ol class="suspect-hops">' + result.hops.map(hop => '<li><code>' + esc(hop.url) + '</code> ' + esc(hop.error || 'réponse ' + hop.status) + '</li>').join('') + '</ol><p class="access-help">Aucun signe ne veut pas dire sans danger. Le site a vu une visite du serveur, pas la tienne.</p></section>';
}
function suspectAddressHTML(result) {
  return '<section class="domain-check-panel"><h3>' + esc(result.ip) + ' : ' + (result.bad ? 'signalée comme malveillante' : 'aucun signalement') + '</h3><dl class="network-result-list">' + networkResultRow('Propriétaire', [result.owner, result.country].filter(Boolean).join(', ') || 'Inconnu') + '</dl><ul class="domain-checks">' +
    result.sources.map(row => '<li class="domain-check-row is-' + (row.bad ? 'fail' : row.bad === null ? 'warn' : 'ok') + '"><span class="domain-check-status">' + (row.bad ? 'Signalée' : row.bad === null ? 'Inconnu' : 'Rien') + '</span><div><strong>' + esc(row.name) + '</strong><p class="domain-fix">' + esc(row.detail) + '</p></div></li>').join('') + '</ul></section>';
}

function renderSuspectTool() {
  const cloud = typeof WolfGuardCloud !== 'undefined' && !!WolfGuardCloud.hasSession?.();
  $('#content').innerHTML = '<div class="toolbox-network-workspace"><div id="detailHost"><div class="network-tools-page">' +
    '<header class="network-tool-heading">' + workspaceNavigationButton() + '<span class="toolbox-page-symbol" aria-hidden="true">' + networkToolIcon('radar') + '</span><div><h2>Lien, QR code et IP</h2><p>Un lien ou une adresse suspects sont ouverts par le serveur, jamais par ton navigateur. Un QR code est lu sur ton appareil, sans l’ouvrir.</p></div></header>' +
    '<form id="suspectForm" class="network-unified-form" novalidate><div class="network-primary-fields">' + networkFieldHTML('suspect', 'Lien ou adresse IP', suspectTool.value, 'https://… ou 203.0.113.10') +
    '<button type="submit" class="primary network-submit"' + (cloud ? '' : ' disabled') + '>' + networkToolIcon('analyze') + 'Analyser</button></div>' +
    '<label class="suspect-image">Image d’un QR code (ou colle une capture ici)<input type="file" id="suspectImage" accept="image/*"></label>' +
    '<p id="suspectError" class="network-error" role="alert"' + (cloud ? ' hidden' : '') + '>' + (cloud ? '' : 'L’analyse demande l’espace en ligne. La lecture d’un QR code marche ici.') + '</p></form>' +
    '<section class="network-tool-results" aria-label="Résultats"><div id="suspectResult" aria-live="polite">' + suspectTool.html + '</div></section></div></div></div>';
  const form = $('#suspectForm'), input = form.querySelector('input[type=text]'), error = $('#suspectError'), host = $('#suspectResult');
  const fail = message => { error.textContent = message; error.hidden = false; };
  const show = html => { suspectTool.html = html; if (host.isConnected) host.innerHTML = html; };
  async function image(file) {
    if (!file) return;
    error.hidden = true;
    try {
      const text = await readQRImage(file);
      if (!text) return fail('Aucun QR code trouvé dans cette image.');
      // The secret of a two-factor code must not end up on screen.
      if (/^otpauth/i.test(text)) return fail('Ce QR code contient un code à usage unique : ajoute-le dans le coffre-fort, bouton Importer.');
      if (/^https?:/i.test(text)) { input.value = text; suspectTool.value = text; }
      show('<section class="domain-check-panel"><h3>Contenu du QR code</h3><p><code class="suspect-code">' + esc(text) + '</code></p>' + (/^https?:/i.test(text) ? '<p class="access-help">Rien n’a été ouvert. Appuie sur Analyser pour vérifier ce lien.</p>' : '') + '</section>');
    } catch (problem) { fail(problem.message); }
  }
  $('#suspectImage').onchange = event => image(event.target.files[0]);
  form.onpaste = event => { const file = [...event.clipboardData.files].find(item => item.type.startsWith('image/')); if (file) { event.preventDefault(); image(file); } };
  form.onsubmit = async event => {
    event.preventDefault();
    if (suspectTool.busy) return;
    let value = input.value.trim(); suspectTool.value = value;
    if (!value) return fail('Colle un lien ou une adresse IP.');
    const address = /^[\d.]+$/.test(value) || /^[0-9a-f:]+$/i.test(value) && value.includes(':');
    if (!address && !/^[a-z]+:/i.test(value)) value = 'https://' + value;
    error.hidden = true; suspectTool.busy = true; host.innerHTML = skeletonHTML('Analyse en cours…', 4);
    try { show(address ? suspectAddressHTML(await WolfGuardCloud.agentRequest('ip-check', {value})) : suspectLinkHTML(await WolfGuardCloud.agentRequest('link-check', {value}))); }
    catch (problem) { show(''); if (host.isConnected) fail(problem.message || 'Analyse impossible.'); }
    finally { suspectTool.busy = false; }
  };
}
