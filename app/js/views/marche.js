'use strict';

// Simulation only: simple fixed rules tested on past prices by marche/backtest.py.
window.marcheWorkspace = (() => {
  const euro = value => value.toLocaleString('fr-FR') + ' €';
  function marketHTML(market) {
    return market.periods.map(period => {
      const hold = period.rows[0].final;
      return '<section class="arb-panel arb-detail"><h2>' + esc(market.name + ' · ' + period.label) + '</h2><div class="arb-scroll"><table><thead><tr><th>Règle</th><th>1 000 € deviennent</th><th>Pire baisse</th><th>Ordres</th></tr></thead><tbody>' +
        period.rows.map((row, i) => '<tr><td>' + esc(row.rule) + '</td><td' + (i ? ' data-tone="' + (row.final > hold ? 'ok' : 'no') + '"' : '') + '>' + euro(row.final) + '</td><td>-' + Number(row.drop) + ' %</td><td>' + Number(row.orders) + '</td></tr>').join('') +
        '</tbody></table></div></section>';
    }).join('');
  }
  const price = value => value.toLocaleString('fr-FR', {maximumFractionDigits: 0}) + ' €';
  const date = day => new Date(day + 'T12:00:00').toLocaleDateString('fr-FR');
  // Why the rule is in or out, and the level that would flip it.
  function signalsHTML(assets) {
    return assets.filter(row => row.average).map(row => {
      const gap = (row.price / row.average - 1) * 100;
      return '<p class="arb-note"><strong>' + esc(row.name) + '</strong> : ' + price(row.price) + ' à la clôture du ' + esc(date(row.until)) + ', moyenne 50 jours ' + price(row.average) + ' (' + (gap > 0 ? '+' : '') + gap.toLocaleString('fr-FR', {maximumFractionDigits: 1}) + ' %). ' +
        (row.invested ? 'La règle vend si une clôture passe sous la moyenne.' : 'La règle achète si une clôture passe au-dessus de la moyenne.') + '</p>';
    }).join('');
  }
  function tradesHTML(assets) {
    const trades = assets.flatMap(row => (row.trades || []).map(trade => ({...trade, name: row.name}))).sort((a, b) => b.day.localeCompare(a.day));
    if (!trades.length) return '<p class="arb-note">Aucun ordre pour l’instant.</p>';
    return '<div class="arb-scroll"><table><thead><tr><th>Date</th><th>Monnaie</th><th>Ordre fictif</th><th>Prix</th></tr></thead><tbody>' +
      trades.map(trade => '<tr><td>' + esc(date(trade.day)) + '</td><td>' + esc(trade.name) + '</td><td>' + (trade.buy ? 'Achat' : 'Vente') + '</td><td>' + price(trade.price) + '</td></tr>').join('') + '</tbody></table></div>';
  }
  function liveHTML(data) {
    const title = '<section class="arb-panel arb-detail"><h2>En direct, argent fictif</h2><p class="arb-note">Règle fixée le 16 décembre 2026, à ne plus changer : investi quand le prix est au-dessus de sa moyenne 50 jours. Départ à 1 000 € par monnaie, à juger dans 3 mois.</p>';
    if (!data) return title + '<p class="arb-note">Premier calcul dans l’heure.</p></section>';
    return title + '<div class="arb-scroll"><table><thead><tr><th>Monnaie</th><th>Aujourd’hui</th><th>La règle</th><th>Sans rien toucher</th><th>Ordres</th><th>Jours</th></tr></thead><tbody>' +
      data.assets.map(row => '<tr><td>' + esc(row.name) + '</td><td>' + (row.invested ? 'Investi' : 'En euros') + '</td><td' + (row.days ? ' data-tone="' + (row.value >= row.hold ? 'ok' : 'no') + '"' : '') + '>' + euro(row.value) + '</td><td>' + euro(row.hold) + '</td><td>' + Number(row.orders) + '</td><td>' + Number(row.days) + '</td></tr>').join('') +
      '</tbody></table></div>' + signalsHTML(data.assets) + tradesHTML(data.assets) + '<p class="arb-note">Dernier calcul le ' + esc(new Date(data.at).toLocaleString('fr-FR', {dateStyle: 'short', timeStyle: 'short'})) + '</p></section>';
  }
  async function render() {
    const data = window.marcheResults;
    $('#content').innerHTML = '<div class="marche-workspace"><header class="arb-head"><h1>Marché</h1><span>Simulation · aucun argent engagé</span></header>' +
      '<p class="arb-note">Vert : la règle a fait mieux que d’acheter et ne rien toucher. Rouge : moins bien. Frais de ' + (data.fee * 100).toLocaleString('fr-FR') + ' % par ordre comptés, impôts non comptés. Prix jusqu’au ' + esc(new Date(data.markets[0].until + 'T12:00:00').toLocaleDateString('fr-FR')) + '. Le passé ne dit pas ce qui arrivera.</p>' +
      '<div id="marcheLive" aria-busy="true"></div>' + data.markets.map(marketHTML).join('') + '</div>';
    const host = $('#marcheLive');
    let live;
    try { live = liveHTML((await WolfGuardCloud.agentRequest('marche')).summary); }
    catch (error) { live = '<p class="arb-note" role="alert">' + esc(error.message) + '</p>'; }
    if (!host.isConnected) return;
    host.removeAttribute('aria-busy');
    host.innerHTML = live;
  }
  return {render};
})();
