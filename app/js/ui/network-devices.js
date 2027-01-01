'use strict';

// Poste record → Outils → « Réseau »: known devices, connected objects apart, advice and public advisories around the
// survey of agent/lan.mjs. Known devices are kept by card address in the shared settings.
window.WolfGuardNetworkDevices = (() => {
  const KEY = 'knownNetworkDevices', OBJECTS = ['Caméra', 'Objet connecté'];
  let known = null;
  const load = async () => { known = (await get('settings', KEY))?.value?.macs || {}; };
  const isKnown = row => !row.mac || !!known?.[row.mac];
  async function setKnown(row, value) {
    await load();
    const macs = {...known};
    if (value) macs[row.mac] = String(row.name || row.product || row.kind || '').slice(0, 80); else delete macs[row.mac];
    await put('settings', {key: KEY, value: {macs}});
    known = macs;
  }
  // Advice drawn only from what the survey saw on this one network.
  function advice(rows) {
    const objects = rows.filter(row => OBJECTS.includes(row.kind)), computers = rows.filter(row => ['PC Windows', 'Linux ou serveur', 'NAS'].includes(row.kind)), list = [];
    if (objects.length && computers.length) list.push(objects.length + ' caméra(s) ou objet(s) connecté(s) partagent le réseau de tes ordinateurs : mets-les sur un Wi-Fi ou un VLAN à part.');
    if (rows.some(row => /Telnet|FTP/.test(row.alerts))) list.push('Telnet et FTP envoient les mots de passe en clair : coupe-les et utilise SSH ou SFTP.');
    if (rows.some(row => /SNMP/.test(row.alerts))) list.push('Change le mot « public » de SNMP ou coupe SNMP sur les appareils signalés.');
    if (rows.some(row => /Réglages sans HTTPS/.test(row.alerts))) list.push('Active HTTPS pour les pages de réglage signalées, surtout si des invités sont sur ce réseau.');
    if (rows.some(row => /dépassé/.test(row.alerts))) list.push('TLS 1.0 ou 1.1 encore accepté : une mise à jour de l’appareil règle souvent le problème.');
    const unknown = rows.filter(row => !isKnown(row)).length;
    if (unknown) list.push(unknown + ' appareil(s) pas encore reconnu(s) : marque « Connu » ceux que tu identifies, mets les invités sur un Wi-Fi invité.');
    return list;
  }
  // Conflicts and unknown devices first, connected objects together.
  const rank = row => row.kind === 'Conflit d’adresse' ? 0 : !isKnown(row) ? 1 : OBJECTS.includes(row.kind) ? 2 : 3;
  const sorted = rows => [...rows].sort((a, b) => rank(a) - rank(b));
  const summary = rows => {
    const list = advice(rows), objects = rows.filter(row => OBJECTS.includes(row.kind));
    return (list.length ? '<ul class="network-advice">' + list.map(text => '<li>' + esc(text) + '</li>').join('') + '</ul>' : '') +
      (objects.length ? '<p class="network-objects"><strong>Caméras et objets connectés</strong> ' + objects.map(row => '<span class="agent-activity-badge" data-tone="info">' + esc((row.name || row.product || row.kind) + ' · ' + row.address) + '</span>').join(' ') + '</p>' : '');
  };
  async function advisories(commandId, signal) {
    modal('Failles connues de ces appareils', '<p role="status" id="deviceAdvisories">Comparaison avec les avis du CERT-FR…</p>');
    const host = $('#deviceAdvisories');
    try {
      const data = await WolfGuardCloud.agentRequest('edr/device-advisories?id=' + encodeURIComponent(commandId), undefined, {signal});
      if (!host.isConnected) return;
      const rows = data.findings || [];
      host.outerHTML = rows.length ? '<ul class="threat-results">' + rows.slice(0, 40).map(item => '<li class="threat-item" data-state="' + (item.exploited?.length || item.applicability === 'version-in-range' ? 'found' : 'clear') + '"><strong>' + esc(item.product) + ' · ' + esc(item.source) + '</strong><span>' + exploitHTML(item) + ' ' + esc(item.title) + ' <a href="' + esc(item.url) + '" target="_blank" rel="noopener noreferrer">Lire l’avis ↗</a></span></li>').join('') + '</ul><p class="muted">Un avis sur une marque ne prouve pas que ton modèle est touché : compare la version dans l’avis.</p>'
        : '<p>' + esc(data.status === 'no-products' ? 'Aucun appareil n’a donné une marque reconnue.' : data.message || 'Aucun avis trouvé.') + '</p>';
    } catch (error) { if (host.isConnected) host.textContent = error.message; }
  }
  // Ports of the public address, tested from outside by the API.
  async function publicScan(signal) {
    modal('Ton adresse publique vue d’Internet', '<p role="status" id="publicScan">Test des ports depuis l’extérieur, environ 10 secondes…</p>');
    const host = $('#publicScan');
    try {
      const data = await WolfGuardCloud.agentRequest('public-scan', {}, {signal});
      if (!host.isConnected) return;
      const open = data.ports.filter(row => row.open);
      host.outerHTML = '<p>Adresse testée : <code>' + esc(data.address) + '</code>, celle de ta connexion actuelle.</p>' + (open.length
        ? '<ul class="threat-results">' + open.map(row => '<li class="threat-item" data-state="found"><strong>Port ' + row.port + ' ouvert</strong><span>' + esc(row.name) + '. Ferme-le dans ta box si tu ne l’as pas voulu.</span></li>').join('') + '</ul>'
        : '<p>Aucun des ' + data.ports.length + ' ports testés n’est ouvert.</p>') + '<p class="muted">Ports testés : ' + data.ports.map(row => row.port).join(', ') + '.</p>';
    } catch (error) { if (host.isConnected) host.textContent = error.message; }
  }
  return {load, isKnown, setKnown, sorted, summary, advisories, publicScan, advice};
})();

// « Déjà exploitée » (CISA KEV) and the probability of an attack (EPSS), next to an advisory.
function exploitHTML(item) {
  return (item.exploited?.length ? '<span class="agent-activity-badge" data-tone="bad" title="' + esc(item.exploited.join(', ')) + '">Déjà exploitée</span> ' : '') +
    (item.epss > 0 ? '<span class="agent-activity-badge" data-tone="' + (item.epss >= 0.1 ? 'bad' : 'info') + '" title="Probabilité d’attaque dans les 30 jours (EPSS)">Risque d’attaque ' + (item.epss < 0.01 ? '< 1' : Math.round(item.epss * 100)) + ' %</span>' : '');
}
