'use strict';

// Outils > Gérer mon domaine: the DNS zone at OVH, its DNSSEC and renewal, edited through the API (administrators).
const dnsTool = {data: null, zone: '', editing: null, adding: false, filter: '', query: '', formType: 'TXT', busy: false, error: '', extras: null, propagation: null, audit: null};
const DNS_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'CAA', 'SRV', 'NS'];
const OVH_TOKEN_URL = 'https://eu.api.ovh.com/createToken/?GET=/domain/*&POST=/domain/*&PUT=/domain/*&DELETE=/domain/*&GET=/email/domain/*&POST=/email/domain/*&DELETE=/email/domain/*';

async function loadDnsZone(zone = dnsTool.zone) {
  dnsTool.data = await WolfGuardCloud.agentRequest('domain/zone' + (zone ? '?zone=' + encodeURIComponent(zone) : ''));
  dnsTool.zone = dnsTool.data.zone || '';
  return dnsTool.data;
}

function dnsSetupHTML() {
  return '<section class="dns-setup-panel"><h3>Relier WolfGuard à OVH</h3><ol>' +
    '<li>Ouvre <a href="' + OVH_TOKEN_URL + '" target="_blank" rel="noopener noreferrer">la page de création de clé OVH</a> (les droits limités au domaine sont déjà remplis), connecte-toi, choisis « Unlimited » comme durée et valide.</li>' +
    '<li>OVH affiche trois valeurs : Application Key, Application Secret et Consumer Key.</li>' +
    '<li>Sur ton PC, lance <code>powershell -ExecutionPolicy Bypass -File C:\\Users\\Cantin\\Desktop\\WolfGuard-ovh.ps1</code> et colle-les.</li>' +
    '<li>Reviens ici : ta zone s’affiche.</li></ol></section>';
}

// What a record is for, in plain words: the list reads without knowing DNS.
function dnsPurpose(record) {
  const sub = record.subDomain, value = record.target;
  if (record.fieldType === 'NS') return sub ? 'Délégation' : 'Serveur DNS';
  if (record.fieldType === 'MX') return 'Réception des mails';
  if (record.fieldType === 'CAA') return 'Autorité de certificat';
  if (record.fieldType === 'SRV') return 'Service';
  if (record.fieldType === 'CNAME') return 'Alias';
  if (record.fieldType === 'A' || record.fieldType === 'AAAA') return 'Site web (' + (record.fieldType === 'A' ? 'IPv4' : 'IPv6') + ')';
  if (/^v=spf1/i.test(value)) return 'SPF · mails';
  if (/^v=DMARC1/i.test(value) || sub === '_dmarc') return 'DMARC · mails';
  if (/^v=DKIM1/i.test(value) || /_domainkey/.test(sub)) return 'DKIM · mails';
  if (/^v=STSv1|^v=TLSRPTv1/i.test(value)) return 'Sécurité des mails';
  if (/verification|verify|site-verification/i.test(value)) return 'Vérification';
  return 'Texte';
}
const DNS_HINTS = {
  A: 'Adresse IPv4 du serveur, par ex. 185.199.108.153',
  AAAA: 'Adresse IPv6 du serveur, par ex. 2606:50c0:8000::153',
  CNAME: 'Nom vers lequel ce sous-domaine pointe, terminé par un point : cantinbruno.github.io.',
  MX: 'Priorité puis serveur de mail : 10 mx1.mail.ovh.net.',
  TXT: 'Texte libre : SPF (v=spf1 -all), DMARC, vérification Google…',
  CAA: 'Autorité autorisée : 0 issue "letsencrypt.org"',
  SRV: 'Priorité poids port cible : 0 5 443 serveur.exemple.fr.',
  NS: 'Serveur DNS qui gère ce sous-domaine, terminé par un point'
};
// The zone's own name servers keep the domain online: never offered for deletion here.
const dnsProtected = record => record.fieldType === 'NS' && !record.subDomain;

function dnsRecordRow(record) {
  const host = record.subDomain ? record.subDomain + '.' + dnsTool.zone : dnsTool.zone;
  return '<li class="dns-record-row" data-type="' + esc(record.fieldType) + '"><span class="dns-type-pill">' + esc(record.fieldType) + '</span>' +
    '<span class="dns-host"><strong>' + esc(record.subDomain || '@') + '</strong><small>' + esc(host) + '</small></span>' +
    '<span class="dns-value"><span class="dns-purpose">' + esc(dnsPurpose(record)) + '</span><code class="dns-target" title="' + esc(record.target) + '">' + esc(record.target) + '</code></span>' +
    '<span class="dns-ttl">' + (record.ttl ? record.ttl + ' s' : 'auto') + '</span>' +
    '<span class="dns-actions"><button type="button" class="dns-icon-btn" data-dns-copy="' + record.id + '" aria-label="Copier la valeur" title="Copier la valeur">' + ITEM_ACTION_ICONS.copy + '</button>' +
    '<button type="button" class="dns-icon-btn" data-dns-edit="' + record.id + '" aria-label="Modifier" title="Modifier">' + ITEM_ACTION_ICONS.edit + '</button>' +
    (dnsProtected(record) ? '<span class="dns-locked" title="Serveur DNS du domaine : le supprimer couperait le site et les mails">Protégé</span>'
      : '<button type="button" class="dns-icon-btn is-danger" data-dns-delete="' + record.id + '" aria-label="Supprimer" title="Supprimer">' + ITEM_ACTION_ICONS.delete + '</button>') + '</span></li>';
}

function dnsFormHTML(data, editing) {
  const type = editing?.fieldType || dnsTool.formType || 'TXT';
  return '<form id="dnsForm" class="dns-form-panel" novalidate><header><h3>' + (editing ? 'Modifier ' + esc(editing.fieldType) + ' ' + esc(editing.subDomain || '@') : 'Nouvel enregistrement') + '</h3>' +
    '<button type="button" class="settings-btn" id="dnsCancel">Fermer</button></header><div class="dns-form-fields">' +
    '<label class="field">Type<select name="fieldType" id="dnsType"' + (editing ? ' disabled' : '') + '>' + DNS_TYPES.map(value => '<option' + (value === type ? ' selected' : '') + '>' + value + '</option>').join('') + '</select></label>' +
    '<label class="field">Sous-domaine<input name="subDomain" maxlength="200" placeholder="@ = ' + esc(data.zone) + '" value="' + esc(editing?.subDomain || '') + '" autocomplete="off" spellcheck="false"></label>' +
    '<label class="field dns-target-field">Valeur<input name="target" maxlength="1024" required value="' + esc(editing?.target || '') + '" autocomplete="off" spellcheck="false" aria-describedby="dnsHint"></label>' +
    '<label class="field dns-ttl-field">TTL (s)<input name="ttl" inputmode="numeric" maxlength="5" placeholder="auto" value="' + esc(editing?.ttl || '') + '"></label>' +
    '<button type="submit" class="primary">' + (editing ? 'Enregistrer' : 'Ajouter') + '</button></div>' +
    '<p class="dns-hint" id="dnsHint">' + esc(DNS_HINTS[type]) + '</p></form>';
}

// One-click templates: which records to remove and add so the zone ends up right; shown before anything changes.
const DNS_PAGES_IPS = ['185.199.108.153', '185.199.109.153', '185.199.110.153', '185.199.111.153'];
const DNS_PRESETS = {
  pages: {label: 'GitHub Pages', detail: 'Le site sur le domaine et sur www'},
  mail: {label: 'E-mail OVH', detail: 'MX + SPF + DMARC'},
  nospoof: {label: 'Bloquer l’usurpation', detail: 'Si le domaine n’envoie aucun mail'}
};
function dnsPresetPlan(preset, records, host = '') {
  const record = (fieldType, subDomain, target) => ({fieldType, subDomain, target});
  const plain = value => String(value).replace(/^"|"$/g, '');
  const spf = row => row.fieldType === 'TXT' && !row.subDomain && /^v=spf1/i.test(plain(row.target));
  const dmarc = row => row.fieldType === 'TXT' && row.subDomain === '_dmarc';
  let wanted, replaced;
  if (preset === 'pages') {
    wanted = [...DNS_PAGES_IPS.map(ip => record('A', '', ip)), record('CNAME', 'www', host)];
    replaced = row => (!row.subDomain && ['A', 'AAAA'].includes(row.fieldType)) || (row.subDomain === 'www' && ['A', 'AAAA', 'CNAME', 'TXT'].includes(row.fieldType));
  } else if (preset === 'mail') {
    wanted = [record('MX', '', '1 mx1.mail.ovh.net.'), record('MX', '', '5 mx2.mail.ovh.net.'), record('MX', '', '100 mx3.mail.ovh.net.'), record('TXT', '', 'v=spf1 include:mx.ovh.com -all'), record('TXT', '_dmarc', 'v=DMARC1; p=quarantine')];
    replaced = row => (!row.subDomain && row.fieldType === 'MX') || spf(row) || dmarc(row);
  } else {
    wanted = [record('TXT', '', 'v=spf1 -all'), record('TXT', '_dmarc', 'v=DMARC1; p=reject')];
    replaced = row => spf(row) || dmarc(row);
  }
  const same = (a, b) => a.fieldType === b.fieldType && a.subDomain === b.subDomain && plain(a.target) === plain(b.target);
  return {remove: records.filter(row => replaced(row) && !wanted.some(item => same(item, row))), add: wanted.filter(item => !records.some(row => same(item, row)))};
}

async function applyDnsPreset(preset) {
  const records = dnsTool.data.records;
  let host = '';
  if (preset === 'pages') {
    const current = records.find(row => row.subDomain === 'www' && row.fieldType === 'CNAME' && /\.github\.io\.$/i.test(row.target));
    host = current?.target || String(await appPrompt('Ton adresse GitHub Pages (compte.github.io) :', '', {title: 'GitHub Pages'}) || '').trim().toLowerCase().replace(/\.?$/, '.');
    if (!/^[a-z0-9-]+\.github\.io\.$/.test(host)) { if (host !== '.') appNotify('Adresse attendue : compte.github.io', {kind: 'error'}); return; }
  }
  const plan = dnsPresetPlan(preset, records, host), line = row => row.fieldType + ' ' + (row.subDomain || '@') + ' → ' + row.target;
  if (!plan.add.length && !plan.remove.length) { appNotify('La zone est déjà réglée ainsi.'); return; }
  const text = [...plan.remove.map(row => 'Retirer ' + line(row)), ...plan.add.map(row => 'Ajouter ' + line(row))].join('\n');
  if (!await appConfirm(text, {title: DNS_PRESETS[preset].label, confirmLabel: 'Appliquer', danger: !!plan.remove.length}) || dnsTool.busy) return;
  dnsTool.busy = true;
  try {
    for (const row of plan.remove) await WolfGuardCloud.agentRequest('domain/record/delete', {zone: dnsTool.zone, id: row.id});
    for (const row of plan.add) await WolfGuardCloud.agentRequest('domain/record/create', {zone: dnsTool.zone, ...row});
    appNotify('Modèle appliqué. La modification se propage en quelques minutes.');
  } catch (error) { appNotify(error.message + ' Le modèle n’est appliqué qu’en partie : l’historique permet de revenir en arrière.', {kind: 'error'}); }
  finally { dnsTool.busy = false; await reloadDns(); }
}

// Public answers against the zone. Quotes, split TXT strings, case and the final dot do not count.
function dnsPropagated(records, results, zone) {
  const normal = (type, value) => {
    let text = String(value).replace(/"\s+"/g, '').replace(/"/g, '').trim();
    if ((type === 'CNAME' || type === 'MX') && !text.endsWith('.')) text += '.' + zone;
    return type === 'TXT' ? text : text.toLowerCase().replace(/\.$/, '');
  };
  return results.map(item => {
    const expected = records.filter(row => row.fieldType === item.type && row.subDomain === item.subDomain).map(row => normal(item.type, row.target));
    const late = Object.keys(item.answers).filter(resolver => {
      const got = (item.answers[resolver] || []).map(value => normal(item.type, value));
      return !expected.every(value => got.includes(value));
    });
    return {name: item.type + ' ' + (item.subDomain || '@'), late};
  });
}

function dnsStatusHTML(data) {
  const days = data.expires ? Math.floor((Date.parse(data.expires) - Date.now()) / 86400000) : null;
  const dnssecOn = data.dnssec === 'enabled', lock = dnsTool.extras?.lock, audit = dnsTool.audit, prop = dnsTool.propagation;
  const late = prop?.filter(item => item.late.length) || [];
  const item = (tone, label, value, button = '') => '<li class="dns-status-item is-' + tone + '"><span>' + label + '</span><strong>' + value + '</strong>' + button + '</li>';
  const button = (id, label, on) => '<button type="button" class="dns-link-btn" id="' + id + '"' + (on === undefined ? '' : ' data-on="' + on + '"') + '>' + label + '</button>';
  return '<ul class="dns-status">' +
    item(data.autoRenew === false || (days != null && days < 60) ? 'warn' : 'ok', 'Renouvellement', data.expires ? new Date(data.expires).toLocaleDateString('fr-FR') + (data.autoRenew === true ? ' (auto)' : data.autoRenew === false ? ' (manuel)' : '') : 'inconnu') +
    item(dnssecOn ? 'ok' : 'warn', 'DNSSEC', dnssecOn ? 'activé' : data.dnssec === 'disabled' ? 'désactivé' : esc(data.dnssec || 'inconnu'), button('dnsDnssec', dnssecOn ? 'Désactiver' : 'Activer', dnssecOn ? 0 : 1)) +
    (lock === 'locked' || lock === 'unlocked' ? item(lock === 'locked' ? 'ok' : 'warn', 'Verrou de transfert', lock === 'locked' ? 'activé' : 'retiré', button('dnsLock', lock === 'locked' ? 'Retirer' : 'Activer', lock === 'locked' ? 0 : 1))
      : lock ? item('neutral', 'Verrou de transfert', lock === 'unavailable' ? 'non proposé pour ce domaine' : 'en cours') : '') +
    item(!prop ? 'neutral' : late.length ? 'warn' : 'ok', 'Propagation', !prop ? 'à vérifier' : late.length ? 'en attente : ' + esc(late.map(row => row.name).join(', ')) : prop.length + ' / ' + prop.length, button('dnsPropagation', 'Vérifier')) +
    item(!audit ? 'neutral' : audit.grade <= 'B' ? 'ok' : 'warn', 'Audit', audit ? esc(audit.grade) + ' · ' + Number(audit.score) + ' / 100' : 'à lancer', button('dnsAudit', 'Lancer')) +
    '</ul>';
}

function dnsSideHTML(data) {
  const panel = (title, body) => '<section class="dns-side-panel"><h3>' + title + '</h3>' + body + '</section>';
  const line = (title, detail, button) => '<li class="dns-side-row"><span><strong>' + title + '</strong>' + (detail ? '<small>' + detail + '</small>' : '') + '</span>' + button + '</li>';
  const extras = dnsTool.extras, mail = extras?.mail;
  const when = date => new Date(date).toLocaleString('fr-FR', {dateStyle: 'medium', timeStyle: 'short'});
  const redirects = !extras ? skeletonHTML('Lecture…', 2)
    : mail.error === 'rights' ? '<p class="dns-hint">La clé OVH n’a pas les droits e-mail. <a href="' + OVH_TOKEN_URL + '" target="_blank" rel="noopener noreferrer">Créer une nouvelle clé</a>, puis relancer WolfGuard-ovh.ps1.</p>'
    : mail.error ? '<p class="dns-hint">' + (mail.error === 'none' ? 'Aucune offre e-mail sur ce domaine chez OVH.' : esc(mail.error)) + '</p>'
    : '<ul class="dns-side-list">' + (mail.redirections.length ? mail.redirections.map(row => line(esc(row.from), '→ ' + esc(row.to), '<button type="button" class="settings-btn" data-dns-unredirect="' + esc(row.id) + '">Retirer</button>')).join('') : '<li class="dns-hint">Aucune redirection.</li>') + '</ul>' +
      '<form id="dnsRedirect" class="dns-redirect-form" novalidate><label class="field">Adresse<span class="dns-at"><input name="from" maxlength="64" placeholder="contact" autocomplete="off" required><em>@' + esc(data.zone) + '</em></span></label>' +
      '<label class="field">Vers<input name="to" type="email" maxlength="254" placeholder="ta boîte" required></label><button type="submit" class="settings-btn">Rediriger</button></form>';
  return '<aside class="dns-side">' +
    panel('Modèles en un clic', '<ul class="dns-side-list">' + Object.entries(DNS_PRESETS).map(([id, preset]) => line(preset.label, preset.detail, '<button type="button" class="settings-btn" data-dns-preset="' + id + '">Appliquer</button>')).join('') + '</ul>') +
    panel('Redirections e-mail', redirects) +
    panel('Historique de la zone', !extras ? skeletonHTML('Lecture…', 3) : extras.history?.length ? '<ul class="dns-side-list">' + extras.history.map((date, index) => line(esc(when(date)), index ? '' : 'Version actuelle', index ? '<button type="button" class="settings-btn" data-dns-restore="' + esc(date) + '">Restaurer</button>' : '')).join('') + '</ul>' : '<p class="dns-hint">Aucune version enregistrée.</p>') +
    panel('Fichier de zone', '<div class="dns-file-actions"><button type="button" class="settings-btn" id="dnsExport">Télécharger</button><button type="button" class="settings-btn" id="dnsImportPick">Importer…</button><input type="file" id="dnsImport" accept=".txt,.zone,text/plain" hidden></div>') +
    '</aside>';
}

function dnsZoneHTML(data) {
  const editing = data.records.find(record => record.id === dnsTool.editing);
  const types = DNS_TYPES.filter(type => data.records.some(record => record.fieldType === type));
  const query = (dnsTool.query || '').toLowerCase(), filter = dnsTool.filter || '';
  const shown = data.records.filter(record => (!filter || record.fieldType === filter) && (!query || [record.subDomain, record.target, dnsPurpose(record)].join(' ').toLowerCase().includes(query)));
  return (data.zones.length > 1 ? '<label class="dns-zone-picker field">Domaine <select id="dnsZone">' + data.zones.map(zone => '<option' + (zone === data.zone ? ' selected' : '') + '>' + esc(zone) + '</option>').join('') + '</select></label>' : '') +
    dnsStatusHTML(data) +
    (editing || dnsTool.adding ? dnsFormHTML(data, editing) : '') +
    '<div class="dns-layout"><section class="dns-records-panel"><header class="dns-records-head"><h3>Zone DNS de ' + esc(data.zone) + '</h3>' +
      '<input type="search" id="dnsSearch" class="dns-search" placeholder="Rechercher un nom ou une valeur" aria-label="Rechercher dans la zone" value="' + esc(dnsTool.query || '') + '">' +
      (editing || dnsTool.adding ? '' : '<button type="button" class="primary" id="dnsAdd">+ Ajouter</button>') + '</header>' +
      '<div class="dns-filters" role="group" aria-label="Filtrer par type">' + ['', ...types].map(type => '<button type="button" class="dns-filter-item' + (type === filter ? ' is-active' : '') + '" data-dns-filter="' + type + '" aria-pressed="' + (type === filter) + '">' +
        (type || 'Tous') + ' <span>' + (type ? data.records.filter(record => record.fieldType === type).length : data.records.length) + '</span></button>').join('') + '</div>' +
      '<ul class="dns-records">' + (shown.length ? shown.map(dnsRecordRow).join('') : '<li class="dns-empty-row">Aucun enregistrement ne correspond.</li>') + '</ul></section>' + dnsSideHTML(data) + '</div>';
}

function dnsBodyHTML() {
  if (dnsTool.error) return '<p class="network-error" role="alert">' + esc(dnsTool.error) + '</p>';
  if (!dnsTool.data) return skeletonHTML('Lecture de la zone…', 6);
  if (!dnsTool.data.configured) return dnsSetupHTML();
  if (!dnsTool.data.zones.length) return '<p>La clé OVH ne donne accès à aucune zone DNS.</p>';
  return dnsZoneHTML(dnsTool.data);
}

async function dnsChange(path, value, done) {
  if (dnsTool.busy) return;
  dnsTool.busy = true;
  try {
    await WolfGuardCloud.agentRequest(path, {zone: dnsTool.zone, ...value});
    dnsTool.editing = null; dnsTool.adding = false;
    appNotify(done + ' La modification se propage en quelques minutes.');
    await reloadDns();
  } catch (error) { appNotify(error.message, {kind: 'error'}); }
  finally { dnsTool.busy = false; paintDnsTool(); }
}

async function reloadDns() {
  dnsTool.propagation = null;
  try { await loadDnsZone(); } catch (error) { dnsTool.error = error.message; }
  paintDnsTool();
  loadDnsExtras();
}

function loadDnsExtras() {
  const zone = dnsTool.zone;
  if (!zone) return;
  WolfGuardCloud.agentRequest('domain/extras?zone=' + encodeURIComponent(zone))
    .catch(error => ({history: null, lock: null, mail: {error: error.message}}))
    .then(extras => { if (zone === dnsTool.zone) { dnsTool.extras = extras; paintDnsTool(); } });
}

async function checkDnsPropagation() {
  const sets = [...new Set(dnsTool.data.records.filter(row => ['A', 'AAAA', 'CNAME', 'MX', 'TXT'].includes(row.fieldType) && !row.subDomain.includes('*')).map(row => row.fieldType + ':' + row.subDomain))];
  // shortcut: the first 12 names only (Worker request limit), page through them if a zone grows past that.
  const {results} = await WolfGuardCloud.agentRequest('domain/propagation?zone=' + encodeURIComponent(dnsTool.zone) + '&q=' + encodeURIComponent(sets.slice(0, 12).join(',')));
  dnsTool.propagation = dnsPropagated(dnsTool.data.records, results, dnsTool.zone);
}

async function exportDnsZone() {
  const {zoneFile} = await WolfGuardCloud.agentRequest('domain/export?zone=' + encodeURIComponent(dnsTool.zone));
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([zoneFile], {type: 'text/plain'}));
  link.download = dnsTool.zone + '.zone.txt';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function paintDnsTool() {
  const host = $('#dnsBody');
  if (!host) return;
  host.innerHTML = dnsBodyHTML();
  const redirect = $('#dnsRedirect');
  if (redirect) redirect.onsubmit = event => { event.preventDefault(); dnsChange('domain/redirect/create', Object.fromEntries(new FormData(redirect)), 'Redirection créée.'); };
  const file = $('#dnsImport');
  if (file) file.onchange = async () => {
    const chosen = file.files[0];
    if (chosen && await appConfirm('Remplacer toute la zone de ' + dnsTool.zone + ' par « ' + chosen.name + ' » ? L’historique permet de revenir en arrière.', {title: 'Importer une zone', confirmLabel: 'Remplacer', danger: true}))
      dnsChange('domain/import', {zoneFile: await chosen.text()}, 'Zone importée.');
    file.value = '';
  };
  const form = $('#dnsForm');
  if (form) form.onsubmit = event => {
    event.preventDefault();
    const value = Object.fromEntries(new FormData(form));
    if (dnsTool.editing) dnsChange('domain/record/update', {id: dnsTool.editing, ...value}, 'Enregistrement modifié.');
    else dnsChange('domain/record/create', value, 'Enregistrement ajouté.');
  };
}

function renderDnsTool() {
  const allowed = typeof WolfGuardCloud !== 'undefined' && WolfGuardCloud.hasSession?.() && WolfGuardCloud.isAdmin?.();
  $('#content').innerHTML = '<div class="toolbox-network-workspace"><div id="detailHost"><div class="network-tools-page">' +
    '<header class="network-tool-heading"><span class="toolbox-page-symbol" aria-hidden="true">' + workspaceSectionIcon('domain') + '</span><div><h2>Gérer mon domaine</h2><p>Zone DNS, e-mails, sécurité et échéance du domaine chez OVH. Chaque modification est notée dans le journal.</p></div></header>' +
    '<div id="dnsBody">' + (allowed ? '' : '<p class="network-error">Réservé aux administrateurs, avec l’espace en ligne.</p>') + '</div></div></div></div>';
  if (!allowed) return;
  const host = $('#dnsBody');
  host.onclick = async event => {
    const edit = event.target.closest('[data-dns-edit]'), remove = event.target.closest('[data-dns-delete]');
    if (edit) { dnsTool.editing = Number(edit.dataset.dnsEdit); paintDnsTool(); $('#dnsForm')?.scrollIntoView({behavior: 'smooth', block: 'center'}); return; }
    if (event.target.closest('#dnsCancel')) { dnsTool.editing = null; dnsTool.adding = false; paintDnsTool(); return; }
    if (event.target.closest('#dnsAdd')) { dnsTool.adding = true; paintDnsTool(); $('#dnsForm [name=target]')?.focus(); return; }
    const filter = event.target.closest('[data-dns-filter]');
    if (filter) { dnsTool.filter = filter.dataset.dnsFilter; paintDnsTool(); return; }
    const copy = event.target.closest('[data-dns-copy]');
    if (copy) { const record = dnsTool.data.records.find(row => row.id === Number(copy.dataset.dnsCopy)); if (record) copyText(record.target).then(done => appNotify(done === false ? 'Copie impossible.' : 'Valeur copiée.')); return; }
    if (remove) {
      const record = dnsTool.data.records.find(row => row.id === Number(remove.dataset.dnsDelete));
      if (record && await appConfirm('Supprimer ' + record.fieldType + ' ' + (record.subDomain || '@') + ' → ' + record.target + ' ? Un mauvais choix peut couper le site ou les mails.', {title: 'Supprimer l’enregistrement', confirmLabel: 'Supprimer', danger: true}))
        dnsChange('domain/record/delete', {id: record.id}, 'Enregistrement supprimé.');
      return;
    }
    const preset = event.target.closest('[data-dns-preset]');
    if (preset) { applyDnsPreset(preset.dataset.dnsPreset); return; }
    const unredirect = event.target.closest('[data-dns-unredirect]');
    if (unredirect) {
      if (await appConfirm('Retirer cette redirection e-mail ?', {title: 'Redirection', confirmLabel: 'Retirer', danger: true})) dnsChange('domain/redirect/delete', {id: unredirect.dataset.dnsUnredirect}, 'Redirection retirée.');
      return;
    }
    const restore = event.target.closest('[data-dns-restore]');
    if (restore) {
      if (await appConfirm('Remettre la zone comme le ' + new Date(restore.dataset.dnsRestore).toLocaleString('fr-FR') + ' ? Les changements faits depuis seront perdus.', {title: 'Restaurer la zone', confirmLabel: 'Restaurer', danger: true}))
        dnsChange('domain/restore', {date: restore.dataset.dnsRestore}, 'Zone restaurée.');
      return;
    }
    const lock = event.target.closest('#dnsLock');
    if (lock) {
      const on = lock.dataset.on === '1';
      if (on || await appConfirm('Retirer le verrou ? Le domaine pourra être transféré chez un autre hébergeur.', {title: 'Verrou de transfert', confirmLabel: 'Retirer', danger: true}))
        dnsChange('domain/lock', {on}, on ? 'Verrou activé.' : 'Verrou retiré.');
      return;
    }
    if (event.target.closest('#dnsImportPick')) { $('#dnsImport').click(); return; }
    const task = event.target.closest('#dnsExport, #dnsPropagation, #dnsAudit');
    if (task) {
      task.disabled = true;
      try {
        if (task.id === 'dnsExport') await exportDnsZone();
        else if (task.id === 'dnsPropagation') await checkDnsPropagation();
        else dnsTool.audit = await WolfGuardCloud.agentRequest('domain-check?name=' + encodeURIComponent(dnsTool.zone));
        paintDnsTool();
      } catch (error) { task.disabled = false; appNotify(error.message, {kind: 'error'}); }
      return;
    }
    const dnssec = event.target.closest('#dnsDnssec');
    if (dnssec) {
      const on = dnssec.dataset.on === '1';
      if (on || await appConfirm('Désactiver DNSSEC ? Les réponses DNS ne seront plus signées.', {title: 'DNSSEC', confirmLabel: 'Désactiver', danger: true}))
        dnsChange('domain/dnssec', {on}, on ? 'DNSSEC activé.' : 'DNSSEC désactivé.');
    }
  };
  host.oninput = event => {
    if (event.target.id === 'dnsSearch') {
      dnsTool.query = event.target.value;
      const query = dnsTool.query.toLowerCase();
      for (const row of host.querySelectorAll('.dns-record-row')) row.hidden = !!query && !row.textContent.toLowerCase().includes(query);
    }
    if (event.target.id === 'dnsType') { dnsTool.formType = event.target.value; $('#dnsHint').textContent = DNS_HINTS[event.target.value]; }
  };
  host.onchange = event => { if (event.target.id === 'dnsZone') { Object.assign(dnsTool, {data: null, editing: null, extras: null, propagation: null, audit: null}); paintDnsTool(); loadDnsZone(event.target.value).then(loadDnsExtras, error => { dnsTool.error = error.message; }).finally(paintDnsTool); } };
  dnsTool.error = '';
  paintDnsTool();
  if (dnsTool.data) { if (!dnsTool.extras) loadDnsExtras(); }
  else loadDnsZone().then(loadDnsExtras, error => { dnsTool.error = error.message; }).finally(paintDnsTool);
}

// Section Domaine: managing the domain itself (the audit stays in Outils).
window.domainWorkspace = {render: async () => renderDnsTool()};

// Used by "Vérifier un domaine": a TXT or CAA fix for a zone managed here is applied in one click.
function dnsApplicableFix(fix) {
  const parts = /^(TXT|Enregistrement CAA) sur (\S+) : (.+)$/.exec(fix), zones = dnsTool.data?.zones || [];
  // A value still holding an explanation ("(ajouter include: …)") needs a human: no one-click apply.
  if (!parts || parts[3].includes('(')) return null;
  const host = parts[2].toLowerCase(), zone = zones.find(name => host === name || host.endsWith('.' + name));
  if (!zone) return null;
  return {zone, fieldType: parts[1] === 'TXT' ? 'TXT' : 'CAA', subDomain: host === zone ? '' : host.slice(0, -zone.length - 1), target: parts[3]};
}
