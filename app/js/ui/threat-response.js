'use strict';

// Incident response on the web side: search of one threat on every poste, and the PDF incident report of a poste.
window.WolfGuardThreatResponse = (() => {
  // Same shapes as ENDPOINT_TOOLS['tool-search'] in server/lib/wolfguard/endpoint-spec.mjs, which checks again.
  function indicator(text) {
    let value = String(text || '').trim().toLowerCase().replace(/\[\.\]/g, '.').replace(/^hxxp/, 'http');
    value = value.replace(/^https?:\/\//, '').split(/[/?#]/)[0].replace(/^www\./, '');
    if (/^(?:[a-f0-9]{32}|[a-f0-9]{40}|[a-f0-9]{64})$/.test(value)) return {value, kind: 'Empreinte'};
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) return value.split('.').every(part => Number(part) <= 255) ? {value, kind: 'Adresse IP'} : null;
    if (/^[0-9a-f:]{3,39}$/.test(value) && value.includes(':')) return {value, kind: 'Adresse IP'};
    return /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/.test(value) ? {value, kind: 'Domaine'} : null;
  }
  // Waits for the answer of one poste; the server expires an action nobody picked up.
  async function answer(id, signal) {
    for (;;) {
      await new Promise(resolve => setTimeout(resolve, 4000));
      if (signal.aborted) return null;
      const reply = await WolfGuardCloud.agentRequest('edr/command-result?id=' + encodeURIComponent(id), undefined, {signal});
      if (!['queued', 'running'].includes(reply.status)) return reply;
    }
  }
  function openSearch({agents, signal}) {
    const ready = agents.filter(agent => agent.online && agent.capabilities?.includes('endpoint-response-v1'));
    const skipped = agents.length - ready.length;
    modal('Chercher une menace', '<p>Cherche un fichier, une adresse ou un site sur tes postes Windows connectés.</p><div class="threat-search"><input id="threatValue" type="text" placeholder="Empreinte, adresse IP ou domaine" aria-label="Empreinte, adresse IP ou domaine" autocomplete="off" spellcheck="false"><button type="button" class="primary" id="threatRun">Chercher</button></div><p class="muted" id="threatStatus" role="status">' + (ready.length ? ready.length + ' poste(s) prêt(s)' + (skipped ? ', ' + skipped + ' ignoré(s) : hors ligne, agent à mettre à jour ou autre système' : '') + '.' : 'Aucun poste prêt : il faut un poste Windows connecté avec un agent à jour.') + '</p><ul class="threat-results" id="threatResults"></ul><div class="actions"><button class="secondary" data-wg-click="closeModal()">Fermer</button></div>');
    const input = $('#threatValue'), run = $('#threatRun'), status = $('#threatStatus'), list = $('#threatResults');
    run.disabled = !ready.length;
    input.onkeydown = event => { if (event.key === 'Enter' && !run.disabled) run.click(); };
    run.onclick = async () => {
      const target = indicator(input.value);
      if (!target) { status.textContent = 'Saisis une empreinte (MD5, SHA-1 ou SHA-256), une adresse IP ou un domaine.'; input.focus(); return; }
      run.disabled = true; let done = 0, found = 0;
      status.textContent = target.kind + ' ' + target.value + ' : réponses 0 / ' + ready.length;
      list.innerHTML = ready.map((agent, index) => '<li class="threat-item" data-threat="' + index + '"><strong>' + esc(agent.name) + '</strong><span>En attente du poste…</span></li>').join('');
      await Promise.all(ready.map(async (agent, index) => {
        const item = list.querySelector('[data-threat="' + index + '"]'), text = item.querySelector('span');
        try {
          const sent = await WolfGuardCloud.agentRequest('edr/command', {agentId: agent.id, action: 'tool-search:' + target.value}, {signal});
          const reply = await answer(sent.id, signal), rows = reply?.result?.rows || [];
          if (reply?.status === 'completed') {
            item.dataset.state = rows.length ? 'found' : 'clear'; if (rows.length) found++;
            text.textContent = rows.length ? rows.slice(0, 5).map(row => row.kind + ' : ' + row.name + ' (' + row.detail + ')').join(' · ') : reply.result.message;
          } else { item.dataset.state = 'failed'; text.textContent = reply?.result?.message || 'Le poste n’a pas répondu à temps.'; }
        } catch (error) { if (signal.aborted) return; item.dataset.state = 'failed'; text.textContent = error.message; }
        done++;
        if (status.isConnected) status.textContent = target.kind + ' ' + target.value + ' : réponses ' + done + ' / ' + ready.length + (found ? '. Trouvé sur ' + found + ' poste(s).' : done === ready.length ? '. Aucune trace trouvée.' : '');
      }));
      if (run.isConnected) run.disabled = false;
    };
    input.focus();
  }
  // Document of the report. rows: the evidence table; events: alerts of the poste; note: what the user wrote.
  function reportDefinition({name, note, rows, events, digest, generated}) {
    const muted = '#5c6c7c', day = value => value ? new Date(value).toLocaleString('fr-FR') : '';
    const sections = [...new Set(rows.map(row => row.section))];
    const table = (headers, widths, body) => ({table: {headerRows: 1, widths, body: [headers.map(text => ({text, bold: true, color: muted, fontSize: 8})), ...body]}, layout: 'lightHorizontalLines', margin: [0, 4, 0, 14]});
    const heading = text => ({text, fontSize: 13, bold: true, margin: [0, 8, 0, 6]});
    return {
      pageSize: 'A4', pageMargins: [36, 40, 36, 44], compress: true,
      info: {title: 'Rapport d’incident · ' + name, author: 'WolfGuard', creator: 'WolfGuard'},
      defaultStyle: {font: 'Roboto', fontSize: 9, color: '#152638'},
      footer: (page, total) => ({margin: [36, 12, 36, 0], columns: [{text: 'Généré le ' + generated, fontSize: 7, color: muted}, {text: page + ' / ' + total, fontSize: 7, color: muted, alignment: 'right'}]}),
      content: [
        {text: 'Rapport d’incident', fontSize: 20, bold: true}, {text: 'Poste ' + name, fontSize: 12, margin: [0, 2, 0, 10]},
        heading('Ce qui s’est passé'), {text: note || 'Non renseigné.', margin: [0, 0, 0, 10]},
        heading('Alertes récentes'),
        events.length ? table(['Date', 'Alerte', 'Détail'], [80, 130, '*'], events.slice(0, 40).map(event => [day(event.occurredAt), event.title || '', [event.resource, event.detail].filter(Boolean).join(' · ').slice(0, 400)])) : {text: 'Aucune alerte enregistrée.', margin: [0, 0, 0, 10]},
        ...sections.flatMap(section => { const part = rows.filter(row => row.section === section); return [heading(section + ' (' + part.length + ')'), table(['Élément', 'Détail', 'Date'], [150, '*', 80], part.map(row => [String(row.name || ''), String(row.detail || ''), day(row.at)]))]; }),
        {text: 'Empreinte SHA-256 des relevés : ' + digest, fontSize: 7, color: muted}
      ]
    };
  }
  async function report(agent, rows, signal) {
    const note = await appPrompt('Que s’est-il passé ? (ce texte ouvre le rapport)', '', {title: 'Rapport d’incident : ' + agent.name, confirmLabel: 'Créer le PDF'});
    if (note === null || note === undefined) return;
    try {
      const {events = []} = await WolfGuardCloud.agentRequest('edr/events?agentId=' + encodeURIComponent(agent.id), undefined, {signal});
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(rows))));
      const digest = [...hash].map(byte => byte.toString(16).padStart(2, '0')).join('');
      const content = await webScanPDF.render(() => reportDefinition({name: agent.name, note: note.trim(), rows, events, digest, generated: new Date().toLocaleString('fr-FR')}));
      const url = URL.createObjectURL(new Blob([content], {type: 'application/pdf'})), link = document.createElement('a');
      link.href = url; link.download = 'WolfGuard-incident-' + new Date().toISOString().slice(0, 10) + '.pdf'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error) { if (!signal.aborted) appNotify(error.message || 'PDF indisponible.', {kind: 'error'}); }
  }
  return {openSearch, answer, report, indicator, reportDefinition};
})();
