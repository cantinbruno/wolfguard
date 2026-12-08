'use strict';

// Outils > Gérer mon domaine: the DNS zone at OVH, its DNSSEC and renewal, edited through the API (administrators).
const dnsTool = {data: null, zone: '', editing: null, adding: false, filter: '', query: '', formType: 'TXT', busy: false, error: ''};
const DNS_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'CAA', 'SRV', 'NS'];
const OVH_TOKEN_URL = 'https://eu.api.ovh.com/createToken/?GET=/domain/*&POST=/domain/*&PUT=/domain/*&DELETE=/domain/*';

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
    '<span class="dns-purpose">' + esc(dnsPurpose(record)) + '</span>' +
    '<code class="dns-target" title="' + esc(record.target) + '">' + esc(record.target) + '</code>' +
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

function dnsZoneHTML(data) {
  const editing = data.records.find(record => record.id === dnsTool.editing);
  const days = data.expires ? Math.floor((Date.parse(data.expires) - Date.now()) / 86400000) : null;
  const dnssecOn = data.dnssec === 'enabled', renew = data.autoRenew;
  const types = DNS_TYPES.filter(type => data.records.some(record => record.fieldType === type));
  const query = (dnsTool.query || '').toLowerCase(), filter = dnsTool.filter || '';
  const shown = data.records.filter(record => (!filter || record.fieldType === filter) && (!query || [record.subDomain, record.target, dnsPurpose(record)].join(' ').toLowerCase().includes(query)));
  const card = (tone, label, value, detail, action = '') => '<section class="dns-summary-card is-' + tone + '"><span>' + label + '</span><strong>' + value + '</strong><em>' + detail + '</em>' + action + '</section>';
  return (data.zones.length > 1 ? '<label class="dns-zone-picker field">Domaine <select id="dnsZone">' + data.zones.map(zone => '<option' + (zone === data.zone ? ' selected' : '') + '>' + esc(zone) + '</option>').join('') + '</select></label>' : '') +
    '<div class="dns-summary">' +
      card(renew === false || (days != null && days < 60) ? 'warn' : 'ok', 'Échéance', data.expires ? new Date(data.expires).toLocaleDateString('fr-FR') : 'Inconnue',
        (renew === true ? 'Renouvelé automatiquement' : renew === false ? 'Renouvellement manuel : à activer chez OVH' : '') + (days != null ? ' · dans ' + days + ' j' : '')) +
      card(dnssecOn ? 'ok' : 'warn', 'DNSSEC', dnssecOn ? 'Activé' : data.dnssec === 'disabled' ? 'Désactivé' : esc(data.dnssec || 'Inconnu'),
        dnssecOn ? 'Les réponses DNS sont signées' : 'Recommandé : empêche les détournements', '<button type="button" class="settings-btn" id="dnsDnssec" data-on="' + (dnssecOn ? '0' : '1') + '">' + (dnssecOn ? 'Désactiver' : 'Activer') + '</button>') +
      card('neutral', 'Enregistrements', String(data.total), types.map(type => data.records.filter(record => record.fieldType === type).length + ' ' + type).join(' · ') + (data.total > data.records.length ? ' · ' + data.records.length + ' affichés' : '')) +
    '</div>' +
    (editing || dnsTool.adding ? dnsFormHTML(data, editing) : '') +
    '<section class="dns-records-panel"><header class="dns-records-head"><h3>Zone DNS de ' + esc(data.zone) + '</h3>' +
      '<input type="search" id="dnsSearch" class="dns-search" placeholder="Rechercher un nom ou une valeur" aria-label="Rechercher dans la zone" value="' + esc(dnsTool.query || '') + '">' +
      (editing || dnsTool.adding ? '' : '<button type="button" class="primary" id="dnsAdd">+ Ajouter</button>') + '</header>' +
      '<div class="dns-filters" role="group" aria-label="Filtrer par type">' + ['', ...types].map(type => '<button type="button" class="dns-filter-item' + (type === filter ? ' is-active' : '') + '" data-dns-filter="' + type + '" aria-pressed="' + (type === filter) + '">' +
        (type || 'Tous') + ' <span>' + (type ? data.records.filter(record => record.fieldType === type).length : data.records.length) + '</span></button>').join('') + '</div>' +
      '<ul class="dns-records">' + (shown.length ? shown.map(dnsRecordRow).join('') : '<li class="dns-empty-row">Aucun enregistrement ne correspond.</li>') + '</ul></section>';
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
    await loadDnsZone();
    appNotify(done + ' La modification se propage en quelques minutes.');
  } catch (error) { appNotify(error.message, {kind: 'error'}); }
  finally { dnsTool.busy = false; paintDnsTool(); }
}

function paintDnsTool() {
  const host = $('#dnsBody');
  if (!host) return;
  host.innerHTML = dnsBodyHTML();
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
    '<header class="network-tool-heading"><span class="toolbox-page-symbol" aria-hidden="true">' + workspaceSectionIcon('domain') + '</span><div><h2>Gérer mon domaine</h2><p>Zone DNS, DNSSEC et échéance du domaine chez OVH. Chaque modification est notée dans le journal.</p></div></header>' +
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
  host.onchange = event => { if (event.target.id === 'dnsZone') { dnsTool.data = null; dnsTool.editing = null; paintDnsTool(); loadDnsZone(event.target.value).catch(error => { dnsTool.error = error.message; }).finally(paintDnsTool); } };
  dnsTool.error = '';
  if (dnsTool.data) paintDnsTool();
  else { paintDnsTool(); loadDnsZone().catch(error => { dnsTool.error = error.message; }).finally(paintDnsTool); }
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
