'use strict';

// Where the measurement stands before any real money: read-only, filled by arbitrage/report.py --publish.
window.arbitrageWorkspace = (() => {
  const EPISODES = 20, DAYS = 3;
  function html(data) {
    if (!data) return '<p class="arb-note">Aucune mesure reçue pour l’instant. La mesure dans le cloud en envoie une par minute.</p>';
    const days = Math.min(data.days, DAYS), found = data.routes.length;
    const steps = [['Mesure', days + ' jour(s) sur ' + DAYS], ['Moteur de simulation', 'si un gain se répète'], ['Simulation 30 jours', 'résultat net positif'], ['Ton autorisation', 'manuelle, explicite']];
    const rows = [['3 jours de mesure', days + ' / ' + DAYS, days >= DAYS ? 'ok' : 'wait'],
      ['Même trajet positif ' + EPISODES + ' fois par jour, sur ' + DAYS + ' jours', found ? data.routes.join(', ') : 'aucun trajet', found ? 'ok' : 'no'],
      ['Frais vérifiés à la source', data.verified + ' sur ' + data.venues, data.verified === data.venues ? 'ok' : 'wait']];
    const title = found ? 'La règle est remplie : moteur à construire' : data.days < DAYS ? 'Étape 1 : mesure en cours' : 'Aucun gain répété : rien à construire';
    return '<div class="arb-layout"><section class="arb-panel"><h3>Avant tout argent réel</h3><ol>' + steps.map(([name, note], i) => '<li' + (i ? '' : ' aria-current="step"') + '><strong>' + name + '</strong><span>' + note + '</span></li>').join('') +
      '</ol></section><section class="arb-panel"><h2>' + title + '</h2><p class="arb-note">Le moteur n’est pas construit tant que la règle n’est pas remplie.</p><table><thead><tr><th>Condition</th><th>Où on en est</th></tr></thead><tbody>' +
      rows.map(([name, value, tone]) => '<tr><td>' + name + '</td><td data-tone="' + tone + '">' + esc(value) + '</td></tr>').join('') +
      '</tbody></table><p class="arb-note">' + data.rounds.toLocaleString('fr-FR') + ' relevés · dernier envoi le ' + esc(new Date(data.at).toLocaleString('fr-FR', {dateStyle: 'short', timeStyle: 'short'})) + '</p></section></div>';
  }
  async function render() {
    $('#content').innerHTML = '<div class="arbitrage-workspace"><header class="arb-head"><h1>Arbitrage</h1><span>Simulation · aucun argent engagé</span></header><div id="arbitrageBody" aria-busy="true"></div></div>';
    const host = $('#arbitrageBody');
    let body;
    try { body = html((await WolfGuardCloud.agentRequest('arbitrage')).summary); }
    catch (error) { body = '<p class="arb-note" role="alert">' + esc(error.message) + '</p>'; }
    if (!host.isConnected) return;
    host.removeAttribute('aria-busy');
    host.innerHTML = body;
  }
  return {render};
})();
