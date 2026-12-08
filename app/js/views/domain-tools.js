'use strict';

// Outils > Domaine: certificate, mail records and registration of a domain, checked by the API (the page may only reach it).
const domainTool = {name: '', result: null, busy: false};

const domainDays = date => date ? Math.floor((Date.parse(date) - Date.now()) / 86400000) : null;
const domainDate = date => date ? new Date(date).toLocaleDateString('fr-FR') : null;
function domainVerdict(days, warn) {
  if (days == null) return '';
  return days < 0 ? 'Expiré' : days <= warn ? 'Expire dans ' + days + ' j, à renouveler' : 'Valide encore ' + days + ' j';
}

function domainSection(title, part, rows, advice) {
  const body = part?.error ? '<p class="network-error">Vérification impossible : ' + esc(part.error) + '</p>'
    : !part?.value ? '<p>Aucune information trouvée.</p>'
    : '<dl class="network-result-list">' + rows(part.value).map(row => networkResultRow(...row)).join('') + '</dl>' + (advice?.(part.value) || []).map(text => '<p class="domain-advice">' + esc(text) + '</p>').join('');
  return '<section class="domain-check-panel"><h3>' + title + '</h3>' + body + '</section>';
}

function domainResultHTML(result) {
  return domainSection('Certificat HTTPS', result.tls, tls => [['Émetteur', tls.issuer], ['Valide depuis', domainDate(tls.notBefore)], ['Expire le', domainDate(tls.notAfter)], ['État', domainVerdict(domainDays(tls.notAfter), 14)]],
      tls => domainDays(tls.notAfter) <= 14 ? ['Le certificat expire bientôt : vérifier son renouvellement automatique.'] : []) +
    domainSection('Messagerie (SPF, DKIM, DMARC)', result.mail, mail => [['SPF', mail.spf || 'Absent'], ['DKIM', mail.dkim.length ? 'Trouvé : ' + mail.dkim.join(', ') : 'Aucun sélecteur courant trouvé'], ['DMARC', mail.dmarc || 'Absent']],
      mail => [
        !mail.spf && 'Sans SPF, n’importe qui peut envoyer des mails au nom de ce domaine.',
        mail.spfCount > 1 && 'Plusieurs enregistrements SPF : un seul est autorisé, les autres rendent SPF invalide.',
        /[~?]all|\+all/.test(mail.spf || '') && 'Le SPF finit par une règle souple : « -all » refuse les expéditeurs non listés.',
        !mail.dmarc && 'Sans DMARC, les mails usurpés ne sont ni rejetés ni signalés.',
        mail.dmarcPolicy === 'none' && 'DMARC en « p=none » : il observe seulement, passer à quarantine puis reject.',
        !mail.dkim.length && 'DKIM non trouvé avec les sélecteurs courants : il peut exister sous un autre nom.'].filter(Boolean)) +
    domainSection('Enregistrement du domaine', result.whois, whois => [['Bureau d’enregistrement', whois.registrar], ['Créé le', domainDate(whois.created)], ['Expire le', domainDate(whois.expires)], ['État', domainVerdict(domainDays(whois.expires), 30) || (whois.status || []).join(', ')]],
      whois => domainDays(whois.expires) != null && domainDays(whois.expires) <= 30 ? ['Le domaine expire bientôt : le renouveler pour ne pas perdre le site et les mails.'] : []);
}

function renderDomainTool() {
  const cloud = typeof WolfGuardCloud !== 'undefined' && !!WolfGuardCloud.hasSession?.();
  $('#content').innerHTML = '<div class="toolbox-network-workspace"><div id="detailHost"><div class="network-tools-page">' +
    '<header class="network-tool-heading">' + workspaceNavigationButton() + '<span class="toolbox-page-symbol" aria-hidden="true">' + networkToolIcon('membership') + '</span><div><h2>Vérifier un domaine</h2><p>Certificat HTTPS, protection des mails et date d’expiration.</p></div></header>' +
    '<form id="domainForm" class="network-unified-form" novalidate><div class="network-primary-fields">' + networkFieldHTML('domain', 'Nom de domaine', domainTool.name, 'exemple.fr') +
    '<button type="submit" class="primary network-submit"' + (cloud ? '' : ' disabled') + '>' + networkToolIcon('analyze') + 'Vérifier</button></div>' +
    '<p id="domainError" class="network-error" role="alert"' + (cloud ? ' hidden' : '') + '>' + (cloud ? '' : 'Cet outil demande l’espace en ligne.') + '</p></form>' +
    '<section class="network-tool-results" aria-label="Résultats"><div id="domainResult" aria-live="polite">' + (domainTool.result ? domainResultHTML(domainTool.result) : '') + '</div></section></div></div></div>';
  const form = $('#domainForm');
  form.onsubmit = async event => {
    event.preventDefault();
    if (domainTool.busy) return;
    domainTool.name = form.querySelector('input').value.trim();
    const error = $('#domainError'), host = $('#domainResult');
    error.hidden = true; domainTool.busy = true;
    host.innerHTML = '<p>Vérification en cours…</p>';
    try {
      domainTool.result = await WolfGuardCloud.agentRequest('domain-check?name=' + encodeURIComponent(domainTool.name));
      if (host.isConnected) host.innerHTML = domainResultHTML(domainTool.result);
    } catch (failure) {
      if (!host.isConnected) return;
      host.innerHTML = ''; error.textContent = failure.message || 'Vérification impossible.'; error.hidden = false;
    } finally { domainTool.busy = false; }
  };
}
