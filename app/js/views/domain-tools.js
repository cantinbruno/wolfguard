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
  const apply = typeof dnsApplicableFix === 'function' && dnsApplicableFix(fix);
  return '<p class="domain-fix">' + esc(parts[1]) + ' : <code>' + esc(parts[2]) + '</code><button type="button" class="settings-btn domain-copy" data-copy="' + esc(parts[2]) + '">Copier</button>' +
    (apply ? '<button type="button" class="settings-btn domain-apply" data-apply="' + esc(fix) + '">Appliquer chez OVH</button>' : '') + '</p>';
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
    '<section class="domain-check-panel" data-area-panel="Sous-domaines"><h3>Sous-domaines vus dans les certificats publics (' + hosts.length + ')</h3>' +
    (hosts.length ? '<p class="access-help">Un ancien site de test ou d’administration oublié apparaît ici : supprimer ceux qui ne servent plus.</p><ul class="domain-hosts">' + hosts.map(host => '<li>' + esc(host) + '</li>').join('') + '</ul>' : '<p>Aucun.</p>') + '</section>';
}

// Dashboard: the score, one tile per area, the three things to do first, then every point on demand.
function domainResultHTML(result) {
  const checks = result.checks || [], order = {fail: 0, warn: 1, ok: 2};
  const count = (rows, status) => rows.filter(check => check.status === status).length;
  const areas = [...new Set(checks.map(check => check.area))];
  const tiles = areas.map(area => {
    const rows = checks.filter(check => check.area === area), fail = count(rows, 'fail'), warn = count(rows, 'warn');
    const tone = fail ? 'fail' : warn ? 'warn' : 'ok';
    return '<button type="button" class="domain-area-card is-' + tone + '" data-area="' + esc(area) + '"><span>' + esc(area) + '</span><strong>' + count(rows, 'ok') + ' / ' + rows.length + '</strong><em>' +
      (fail ? fail + ' à corriger' : warn ? warn + ' à améliorer' : 'Tout est bon') + '</em></button>';
  });
  const hosts = result.subdomains?.value;
  if (hosts) tiles.push('<button type="button" class="domain-area-card" data-area="Sous-domaines"><span>Sous-domaines</span><strong>' + hosts.length + '</strong><em>vus dans les certificats</em></button>');
  const first = checks.filter(check => check.status !== 'ok').sort((a, b) => order[a.status] - order[b.status]).slice(0, 3);
  return '<div class="domain-dashboard"><section class="domain-score-card grade-' + esc(result.grade) + '"><div class="domain-ring" style="--score:' + Number(result.score) + '"><strong>' + esc(result.grade) + '</strong><span>' + result.score + ' / 100</span></div>' +
      '<p>' + count(checks, 'fail') + ' à corriger · ' + count(checks, 'warn') + ' à améliorer · ' + count(checks, 'ok') + ' bons</p>' +
      (domainTool.checkedAt ? '<p class="access-help">Vérifié le ' + new Date(domainTool.checkedAt).toLocaleString('fr-FR', {dateStyle: 'medium', timeStyle: 'short'}) + '</p>' : '') + '</section>' +
    '<div class="domain-area-grid">' + tiles.join('') + '</div></div>' +
    (first.length ? '<section class="domain-check-panel"><h3>À faire en premier</h3><ul class="domain-checks">' + first.map(domainCheckRow).join('') + '</ul></section>' : '<p class="domain-all-good">Rien à corriger : tout est bon.</p>') +
    '<details class="domain-all-panel" id="domainAll"><summary>Voir les ' + checks.length + ' points en détail</summary>' +
    areas.map(area => '<section class="domain-check-panel" data-area-panel="' + esc(area) + '"><h3>' + esc(area) + '</h3><ul class="domain-checks">' +
      checks.filter(check => check.area === area).sort((a, b) => order[a.status] - order[b.status]).map(domainCheckRow).join('') + '</ul></section>').join('') +
    domainDetails(result) + '</details>';
}

// Section Domaine: two pages under one tab, the audit and the zone at OVH.
function domainSectionTabs(active) {
  return '<nav class="domain-section-tabs" aria-label="Domaine">' + [['check', 'Vérifier'], ['zone', 'Zone DNS (OVH)']].map(([id, label]) =>
    '<button type="button" class="domain-tab-item' + (id === active ? ' is-active' : '') + '" data-domain-tab="' + id + '"' + (id === active ? ' aria-current="page"' : '') + '>' + label + '</button>').join('') + '</nav>';
}
window.domainWorkspace = {
  tab: 'check',
  async render() {
    if (this.tab === 'zone') renderDnsTool(); else renderDomainTool();
    for (const button of document.querySelectorAll('[data-domain-tab]')) button.onclick = () => { this.tab = button.dataset.domainTab; this.render(); };
  }
};

function renderDomainTool() {
  const cloud = typeof WolfGuardCloud !== 'undefined' && !!WolfGuardCloud.hasSession?.();
  $('#content').innerHTML = '<div class="toolbox-network-workspace"><div id="detailHost"><div class="network-tools-page">' +
    domainSectionTabs('check') + '<header class="network-tool-heading"><span class="toolbox-page-symbol" aria-hidden="true">' + networkToolIcon('membership') + '</span><div><h2>Vérifier un domaine</h2><p>Audit complet : site, en-têtes de sécurité, certificat, DNS et DNSSEC, mails, enregistrement et sous-domaines, avec la correction à appliquer.</p></div></header>' +
    '<form id="domainForm" class="network-unified-form" novalidate><div class="network-primary-fields">' + networkFieldHTML('domain', 'Nom de domaine', domainTool.name, 'exemple.fr') +
    '<button type="submit" class="primary network-submit"' + (cloud ? '' : ' disabled') + '>' + networkToolIcon('analyze') + 'Vérifier</button></div>' +
    '<p id="domainError" class="network-error" role="alert"' + (cloud ? ' hidden' : '') + '>' + (cloud ? '' : 'Cet outil demande l’espace en ligne.') + '</p></form>' +
    '<section class="network-tool-results" aria-label="Résultats"><div id="domainResult" aria-live="polite">' + (domainTool.result ? domainResultHTML(domainTool.result) : '') + '</div></section></div></div></div>';
  const form = $('#domainForm');
  $('#domainResult').onclick = async event => {
    const tile = event.target.closest('[data-area]');
    if (tile) {
      $('#domainAll').open = true;
      [...document.querySelectorAll('[data-area-panel]')].find(panel => panel.dataset.areaPanel === tile.dataset.area)?.scrollIntoView({behavior: 'smooth', block: 'start'});
      return;
    }
    const apply = event.target.closest('[data-apply]');
    if (apply) {
      const record = dnsApplicableFix(apply.dataset.apply);
      if (record && await appConfirm('Ajouter dans la zone ' + record.zone + ' : ' + record.fieldType + ' ' + (record.subDomain || '@') + ' → ' + record.target + ' ?', {title: 'Appliquer la correction', confirmLabel: 'Appliquer'})) {
        apply.disabled = true;
        try { await WolfGuardCloud.agentRequest('domain/record/create', record); apply.textContent = 'Appliqué'; appNotify('Correction ajoutée chez OVH. Relance la vérification dans quelques minutes.'); }
        catch (error) { apply.disabled = false; appNotify(error.message, {kind: 'error'}); }
      }
      return;
    }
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
      domainTool.checkedAt = Date.now();
      // An administrator with OVH linked gets one-click fixes: the zone list is read once.
      if (!dnsTool.data && WolfGuardCloud.isAdmin?.()) await loadDnsZone().catch(() => {});
      if (host.isConnected) host.innerHTML = domainResultHTML(domainTool.result);
    } catch (failure) {
      if (!host.isConnected) return;
      host.innerHTML = ''; error.textContent = failure.message || 'Vérification impossible.'; error.hidden = false;
    } finally { domainTool.busy = false; }
  };
}
