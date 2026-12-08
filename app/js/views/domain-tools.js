'use strict';

// Outils > Domaine: certificate, mail records and registration of a domain, checked by the API (the page may only reach it).
const domainTool = {name: '', result: null, busy: false};

const domainDate = date => date ? new Date(date).toLocaleDateString('fr-FR') : null;
const DOMAIN_STATUS = {fail: ['À corriger', 'fail'], warn: ['À améliorer', 'warn'], ok: ['Bon', 'ok']};

function domainCheckRow(check) {
  const [label, tone] = DOMAIN_STATUS[check.status];
  return '<li class="domain-check-row is-' + tone + '"><span class="domain-check-status">' + label + '</span><div><strong>' + esc(check.title) + '</strong>' +
    (check.status !== 'ok' && check.fix ? domainFixHTML(check.fix) : '') + '</div></li>';
}

// "TXT sur x : value" or "En-tête : value": only the value is copied; a plain instruction has nothing to copy.
function domainFixHTML(fix) {
  const parts = /^((?:TXT sur|En-tête|Enregistrement CAA sur)[^:]*?) : (.+)$/.exec(fix);
  if (!parts) return '<p class="domain-fix">' + esc(fix) + '</p>';
  return '<p class="domain-fix">' + esc(parts[1]) + ' : <code>' + esc(parts[2]) + '</code><button type="button" class="settings-btn domain-copy" data-copy="' + esc(parts[2]) + '">Copier</button></p>';
}

function domainDetails(result) {
  const rows = [], d = result.dns?.value, m = result.mail?.value, w = result.whois?.value, tls = result.tls?.value;
  if (d) rows.push(['Adresses IP', [...d.a, ...d.aaaa].join(', ') || d.cname.join(', ') || null], ['Serveurs DNS', d.ns.join(', ') || null], ['CAA', d.caa.join(', ') || null]);
  if (m) rows.push(['Serveurs de mail (MX)', m.mx.join(', ') || 'Aucun'], ['SPF', m.spf || 'Absent'], ['DMARC', m.dmarc || 'Absent'], ['DKIM', m.dkim.join(', ') || 'Non trouvé']);
  if (tls) rows.push(['Certificat', (tls.issuer || '') + ', du ' + domainDate(tls.notBefore) + ' au ' + domainDate(tls.notAfter)]);
  if (w) rows.push(['Bureau d’enregistrement', w.registrar], ['Créé le', domainDate(w.created)], ['Expire le', domainDate(w.expires)]);
  const errors = ['dns', 'mail', 'whois', 'tls', 'web', 'subdomains'].filter(key => result[key]?.error).map(key => ({dns: 'DNS', mail: 'Mail', whois: 'Enregistrement', tls: 'Certificat', web: 'Site', subdomains: 'Sous-domaines'})[key] + ' : ' + result[key].error);
  const hosts = result.subdomains?.value || [];
  return '<section class="domain-check-panel"><h3>Détails</h3><dl class="network-result-list">' + rows.map(row => networkResultRow(...row)).join('') + '</dl>' +
    (errors.length ? '<p class="network-error">Non vérifié : ' + esc(errors.join(' · ')) + '</p>' : '') + '</section>' +
    '<section class="domain-check-panel"><h3>Sous-domaines vus dans les certificats publics (' + hosts.length + ')</h3>' +
    (hosts.length ? '<p class="access-help">Un ancien site de test ou d’administration oublié apparaît ici : supprimer ceux qui ne servent plus.</p><ul class="domain-hosts">' + hosts.map(host => '<li>' + esc(host) + '</li>').join('') + '</ul>' : '<p>Aucun.</p>') + '</section>';
}

function domainResultHTML(result) {
  const counts = {fail: 0, warn: 0, ok: 0};
  for (const check of result.checks || []) counts[check.status]++;
  const areas = [...new Set((result.checks || []).map(check => check.area))];
  const order = {fail: 0, warn: 1, ok: 2};
  return '<section class="domain-score-card grade-' + esc(result.grade) + '"><strong class="domain-grade">' + esc(result.grade) + '</strong><div><span class="domain-score">' + result.score + ' / 100</span><p>' + counts.fail + ' à corriger · ' + counts.warn + ' à améliorer · ' + counts.ok + ' bons</p></div></section>' +
    areas.map(area => '<section class="domain-check-panel"><h3>' + esc(area) + '</h3><ul class="domain-checks">' +
      result.checks.filter(check => check.area === area).sort((a, b) => order[a.status] - order[b.status]).map(domainCheckRow).join('') + '</ul></section>').join('') +
    domainDetails(result);
}

function renderDomainTool() {
  const cloud = typeof WolfGuardCloud !== 'undefined' && !!WolfGuardCloud.hasSession?.();
  $('#content').innerHTML = '<div class="toolbox-network-workspace"><div id="detailHost"><div class="network-tools-page">' +
    '<header class="network-tool-heading">' + workspaceNavigationButton() + '<span class="toolbox-page-symbol" aria-hidden="true">' + networkToolIcon('membership') + '</span><div><h2>Vérifier un domaine</h2><p>Audit complet : site, en-têtes de sécurité, certificat, DNS et DNSSEC, mails, enregistrement et sous-domaines, avec la correction à appliquer.</p></div></header>' +
    '<form id="domainForm" class="network-unified-form" novalidate><div class="network-primary-fields">' + networkFieldHTML('domain', 'Nom de domaine', domainTool.name, 'exemple.fr') +
    '<button type="submit" class="primary network-submit"' + (cloud ? '' : ' disabled') + '>' + networkToolIcon('analyze') + 'Vérifier</button></div>' +
    '<p id="domainError" class="network-error" role="alert"' + (cloud ? ' hidden' : '') + '>' + (cloud ? '' : 'Cet outil demande l’espace en ligne.') + '</p></form>' +
    '<section class="network-tool-results" aria-label="Résultats"><div id="domainResult" aria-live="polite">' + (domainTool.result ? domainResultHTML(domainTool.result) : '') + '</div></section></div></div></div>';
  const form = $('#domainForm');
  $('#domainResult').onclick = event => {
    const button = event.target.closest('[data-copy]');
    if (button) copyText(button.dataset.copy).then(done => appNotify(done === false ? 'Copie impossible.' : 'Correction copiée.'));
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (domainTool.busy) return;
    domainTool.name = form.querySelector('input').value.trim();
    const error = $('#domainError'), host = $('#domainResult');
    error.hidden = true; domainTool.busy = true;
    host.innerHTML = skeletonHTML('Audit du domaine en cours…', 6);
    try {
      domainTool.result = await WolfGuardCloud.agentRequest('domain-check?name=' + encodeURIComponent(domainTool.name));
      if (host.isConnected) host.innerHTML = domainResultHTML(domainTool.result);
    } catch (failure) {
      if (!host.isConnected) return;
      host.innerHTML = ''; error.textContent = failure.message || 'Vérification impossible.'; error.hidden = false;
    } finally { domainTool.busy = false; }
  };
}
