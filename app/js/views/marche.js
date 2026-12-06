'use strict';

// Where the measurement stands before any real money: read-only, filled by marche/report.py --publish.
window.marcheWorkspace = (() => {
  const EPISODES = 20, DAYS = 3;
  const VENUE_NAMES = {kraken: 'Kraken', coinbase: 'Coinbase', bitstamp: 'Bitstamp', bitvavo: 'Bitvavo', okx: 'OKX', bybit_eu: 'Bybit EU'};
  function routeName(route) {
    const [kind, first, second] = route.split(' ');
    if (kind === 'triangle') return VENUE_NAMES[first] + ' : ' + second.split('>').join(' → ');
    const [buy, sell] = second.split('>');
    return first + ' : acheter sur ' + VENUE_NAMES[buy] + ', vendre sur ' + VENUE_NAMES[sell];
  }
  const percent = value => (value > 0 ? '+' : '') + value.toLocaleString('fr-FR', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + ' %';
  function detailHTML(daily = []) {
    if (!daily.length) return '<section class="arb-panel arb-detail"><h2>Meilleurs écarts</h2><p class="arb-note">Le détail apparaîtra au prochain relevé.</p></section>';
    return '<section class="arb-panel arb-detail"><h2>Meilleurs écarts</h2><p class="arb-note">Le meilleur moment de chaque trajet. « Après frais » négatif : le trajet fait perdre de l’argent. Pour 1 000 €, 1 % vaut 10 €.</p>' +
      daily.map((day, i) => '<details' + (i ? '' : ' open') + '><summary>' + esc(new Date(day.day + 'T12:00:00').toLocaleDateString('fr-FR', {weekday: 'long', day: 'numeric', month: 'long'})) + '</summary><div class="arb-scroll"><table><thead><tr><th>Trajet</th><th>Avant frais</th><th>Frais</th><th>Après frais</th><th>Gains vus</th></tr></thead><tbody>' +
        day.routes.map(row => '<tr><td>' + esc(routeName(row.route)) + '</td><td>' + percent(row.gross) + '</td><td>' + percent(row.net - row.gross) + '</td><td data-tone="' + (row.net > 0 ? 'ok' : 'no') + '">' + percent(row.net) + '</td><td>' + Number(row.times) + '</td></tr>').join('') +
        '</tbody></table></div></details>').join('') + '</section>';
  }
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
      '</tbody></table><p class="arb-note">' + data.rounds.toLocaleString('fr-FR') + ' relevés · dernier envoi le ' + esc(new Date(data.at).toLocaleString('fr-FR', {dateStyle: 'short', timeStyle: 'short'})) + '</p></section></div>' + detailHTML(data.daily);
  }
  async function render() {
    $('#content').innerHTML = '<div class="marche-workspace"><header class="arb-head"><h1>Marché</h1><span>Simulation · aucun argent engagé</span></header><div id="marcheBody" aria-busy="true"></div></div>';
    const host = $('#marcheBody');
    let body;
    try { body = html((await WolfGuardCloud.agentRequest('marche')).summary); }
    catch (error) { body = '<p class="arb-note" role="alert">' + esc(error.message) + '</p>'; }
    if (!host.isConnected) return;
    host.removeAttribute('aria-busy');
    host.innerHTML = body;
  }
  return {render};
})();
