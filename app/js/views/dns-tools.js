'use strict';

// Outils > Gérer mon domaine: the DNS zone at OVH, its DNSSEC and renewal, edited through the API (administrators).
const dnsTool = {data: null, zone: '', editing: null, busy: false, error: ''};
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

function dnsRecordRow(record) {
  return '<li class="dns-record-row"><span class="dns-type">' + esc(record.fieldType) + '</span><span class="dns-host">' + esc(record.subDomain ? record.subDomain + '.' + dnsTool.zone : dnsTool.zone) + '</span>' +
    '<code class="dns-target">' + esc(record.target) + '</code><span class="dns-ttl">' + (record.ttl ? record.ttl + ' s' : 'Défaut') + '</span>' +
    '<span class="dns-actions"><button type="button" class="settings-btn" data-dns-edit="' + record.id + '">Modifier</button><button type="button" class="settings-btn access-danger" data-dns-delete="' + record.id + '">Supprimer</button></span></li>';
}

function dnsZoneHTML(data) {
  const editing = data.records.find(record => record.id === dnsTool.editing);
  const days = data.expires ? Math.floor((Date.parse(data.expires) - Date.now()) / 86400000) : null;
  const dnssecOn = data.dnssec === 'enabled';
  return (data.zones.length > 1 ? '<label class="dns-zone-picker">Domaine <select id="dnsZone">' + data.zones.map(zone => '<option' + (zone === data.zone ? ' selected' : '') + '>' + esc(zone) + '</option>').join('') + '</select></label>' : '') +
    '<div class="dns-summary">' +
      '<section class="dns-summary-card"><span>Échéance</span><strong>' + (data.expires ? new Date(data.expires).toLocaleDateString('fr-FR') : 'Inconnue') + '</strong><em class="' + (days != null && days < 60 ? 'is-warn' : '') + '">' +
        (data.autoRenew === true ? 'Renouvellement automatique' : data.autoRenew === false ? 'Renouvellement manuel : à activer chez OVH' : '') + (days != null ? ' · ' + days + ' j' : '') + '</em></section>' +
      '<section class="dns-summary-card"><span>DNSSEC</span><strong>' + (dnssecOn ? 'Activé' : data.dnssec === 'disabled' ? 'Désactivé' : esc(data.dnssec || 'Inconnu')) + '</strong><button type="button" class="settings-btn" id="dnsDnssec" data-on="' + (dnssecOn ? '0' : '1') + '">' + (dnssecOn ? 'Désactiver' : 'Activer') + '</button></section>' +
      '<section class="dns-summary-card"><span>Enregistrements</span><strong>' + data.total + '</strong><em>' + (data.total > data.records.length ? 'Les ' + data.records.length + ' premiers sont affichés' : 'Toute la zone') + '</em></section>' +
    '</div>' +
    '<form id="dnsForm" class="dns-form-panel" novalidate><h3>' + (editing ? 'Modifier l’enregistrement' : 'Ajouter un enregistrement') + '</h3><div class="dns-form-fields">' +
      '<label class="field">Type<select name="fieldType"' + (editing ? ' disabled' : '') + '>' + DNS_TYPES.map(type => '<option' + (type === (editing?.fieldType || 'TXT') ? ' selected' : '') + '>' + type + '</option>').join('') + '</select></label>' +
      '<label class="field">Sous-domaine<input name="subDomain" maxlength="200" placeholder="vide = ' + esc(data.zone) + '" value="' + esc(editing?.subDomain || '') + '" autocomplete="off" spellcheck="false"></label>' +
      '<label class="field dns-target-field">Valeur<input name="target" maxlength="1024" required value="' + esc(editing?.target || '') + '" autocomplete="off" spellcheck="false"></label>' +
      '<label class="field">TTL (s)<input name="ttl" inputmode="numeric" maxlength="5" placeholder="Défaut" value="' + esc(editing?.ttl || '') + '"></label>' +
      '<button type="submit" class="primary">' + (editing ? 'Enregistrer' : 'Ajouter') + '</button>' + (editing ? '<button type="button" class="settings-btn" id="dnsCancel">Annuler</button>' : '') +
    '</div></form>' +
    '<section class="dns-records-panel"><h3>Zone DNS de ' + esc(data.zone) + '</h3><ul class="dns-records">' + data.records.map(dnsRecordRow).join('') + '</ul></section>';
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
    dnsTool.editing = null;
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
    '<header class="network-tool-heading"><span class="toolbox-page-symbol" aria-hidden="true">' + networkToolIcon('protocol') + '</span><div><h2>Gérer mon domaine</h2><p>Zone DNS, DNSSEC et échéance du domaine chez OVH. Chaque modification est notée dans le journal.</p></div></header>' +
    '<div id="dnsBody">' + (allowed ? '' : '<p class="network-error">Réservé aux administrateurs, avec l’espace en ligne.</p>') + '</div></div></div></div>';
  if (!allowed) return;
  const host = $('#dnsBody');
  host.onclick = async event => {
    const edit = event.target.closest('[data-dns-edit]'), remove = event.target.closest('[data-dns-delete]');
    if (edit) { dnsTool.editing = Number(edit.dataset.dnsEdit); paintDnsTool(); $('#dnsForm')?.scrollIntoView({behavior: 'smooth', block: 'center'}); return; }
    if (event.target.id === 'dnsCancel') { dnsTool.editing = null; paintDnsTool(); return; }
    if (remove) {
      const record = dnsTool.data.records.find(row => row.id === Number(remove.dataset.dnsDelete));
      if (record && await appConfirm('Supprimer ' + record.fieldType + ' ' + (record.subDomain || '@') + ' → ' + record.target + ' ? Un mauvais choix peut couper le site ou les mails.', {title: 'Supprimer l’enregistrement', confirmLabel: 'Supprimer', danger: true}))
        dnsChange('domain/record/delete', {id: record.id}, 'Enregistrement supprimé.');
      return;
    }
    if (event.target.id === 'dnsDnssec') {
      const on = event.target.dataset.on === '1';
      if (on || await appConfirm('Désactiver DNSSEC ? Les réponses DNS ne seront plus signées.', {title: 'DNSSEC', confirmLabel: 'Désactiver', danger: true}))
        dnsChange('domain/dnssec', {on}, on ? 'DNSSEC activé.' : 'DNSSEC désactivé.');
    }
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
