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
  const cents = value => value === undefined ? '-' : value.toLocaleString('fr-FR', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + ' €';
  // The account as a platform would show it: what is held, what it is worth, what it cost.
  function accountHTML(assets) {
    return '<div class="arb-scroll"><table><thead><tr><th>Monnaie</th><th>En portefeuille</th><th>Valeur</th><th>Gain ou perte</th><th>Frais payés</th></tr></thead><tbody>' +
      assets.map(row => '<tr><td>' + esc(row.name) + '</td><td>' + (row.coins ? row.coins.toLocaleString('fr-FR', {maximumFractionDigits: 6}) + ' ' + esc(row.name) : 'Euros') + '</td><td>' + euro(row.value) + '</td><td data-tone="' + (row.value >= 1000 ? 'ok' : 'no') + '">' + (row.value >= 1000 ? '+' : '') + euro(row.value - 1000) + '</td><td>' + cents(row.fees) + '</td></tr>').join('') +
      '</tbody></table></div>';
  }
  function monthHTML(month) {
    if (!month) return '';
    const total = month.assets.reduce((sum, row) => sum + row.value, 0), start = 1000 * month.assets.length;
    return '<section class="arb-panel arb-detail"><h2>Le mois écoulé, comme en vrai</h2><p class="arb-note">Si tu avais mis 1 000 € par monnaie le ' + esc(date(month.start)) + ' et suivi la règle avec les vrais prix et les frais. C’est du passé rejoué : aucun argent n’a bougé.</p>' +
      '<div class="arb-figures"><div class="arb-figure"><span>Ton compte</span><strong>' + euro(total) + '</strong><small>' + (total >= start ? '+' : '') + euro(total - start) + ' sur ' + euro(start) + '</small></div></div>' +
      chartHTML(totals(month.assets)) + accountHTML(month.assets) + tradesHTML(month.assets) + '</section>';
  }
  function tradesHTML(assets) {
    const trades = assets.flatMap(row => (row.trades || []).map(trade => ({...trade, name: row.name}))).sort((a, b) => b.day.localeCompare(a.day));
    if (!trades.length) return '<p class="arb-note">Aucun ordre pour l’instant.</p>';
    return '<div class="arb-scroll"><table><thead><tr><th>Date</th><th>Monnaie</th><th>Ordre fictif</th><th>Prix</th><th>Montant</th><th>Frais</th></tr></thead><tbody>' +
      trades.map(trade => '<tr><td>' + esc(date(trade.day)) + '</td><td>' + esc(trade.name) + '</td><td>' + (trade.buy ? 'Achat' : 'Vente') + '</td><td>' + price(trade.price) + '</td><td>' + cents(trade.amount) + '</td><td>' + cents(trade.fee) + '</td></tr>').join('') + '</tbody></table></div>';
  }
  const JUDGED = 30;
  // Both accounts added up, day by day.
  function totals(assets) {
    const days = new Map();
    for (const row of assets) for (const [day, value, hold] of row.history || []) {
      const sum = days.get(day) || [0, 0, 0];
      days.set(day, [sum[0] + value, sum[1] + hold, sum[2] + 1]);
    }
    return [...days].filter(([, sum]) => sum[2] === assets.length).sort(([a], [b]) => a.localeCompare(b));
  }
  function linesHTML(points, label) {
    const all = points.flatMap(([, sum]) => [sum[0], sum[1]]), low = Math.min(...all), span = Math.max(...all) - low || 1;
    const line = k => points.map(([, sum], i) => (i * 600 / (points.length - 1)).toFixed(1) + ',' + (150 - (sum[k] - low) / span * 140).toFixed(1)).join(' ');
    return '<svg class="arb-chart" viewBox="0 0 600 160" preserveAspectRatio="none" role="img" aria-label="' + esc(label) + '"><polyline class="arb-hold" points="' + line(1) + '"/><polyline class="arb-rule" points="' + line(0) + '"/></svg>';
  }
  function todayHTML(assets) {
    const rows = assets.filter(row => row.average && row.curve?.length > 1);
    if (!rows.length) return '';
    return '<section class="arb-panel arb-detail"><h2>Aujourd’hui</h2><div class="arb-today">' + rows.map(row => {
      const move = Math.abs(row.average / row.price - 1) * 100, percent = move.toLocaleString('fr-FR', {maximumFractionDigits: 1}) + ' %';
      return '<div class="arb-figure"><span>' + esc(row.name) + ' · ' + price(row.price) + '</span><strong>' + (row.invested ? 'Investi' : 'En attente') + '</strong><small>' +
        (row.invested ? 'Vente si le prix baisse d’environ ' + percent : 'Achat si le prix monte d’environ ' + percent) + '</small>' +
        linesHTML(row.curve.map(([day, close, mean]) => [day, [close, mean]]), 'Prix de ' + row.name + ' et sa moyenne 50 jours') + '</div>';
    }).join('') + '</div><p class="arb-note"><span class="arb-key arb-rule"></span>Prix <span class="arb-key arb-hold"></span>Moyenne 50 jours · ' + rows[0].curve.length + ' derniers jours</p></section>';
  }
  function chartHTML(points) {
    if (points.length < 2) return '<p class="arb-note">La courbe apparaîtra après deux jours complets.</p>';
    const all = points.flatMap(([, sum]) => [sum[0], sum[1]]), low = Math.min(...all), span = Math.max(...all) - low || 1;
    return linesHTML(points, 'Évolution de la règle et de l’achat conservé') +
      '<p class="arb-note"><span class="arb-key arb-rule"></span>La règle <span class="arb-key arb-hold"></span>Sans rien toucher · de ' + euro(low) + ' à ' + euro(low + span) + '</p>';
  }
  function summaryHTML(data) {
    const start = 1000 * data.assets.length, rule = data.assets.reduce((sum, row) => sum + row.value, 0), hold = data.assets.reduce((sum, row) => sum + row.hold, 0);
    const days = Math.min(...data.assets.map(row => row.days));
    const figure = (label, value, note) => '<div class="arb-figure"><span>' + label + '</span><strong>' + value + '</strong><small>' + note + '</small></div>';
    const change = value => (value >= start ? '+' : '') + euro(value - start);
    return '<div class="arb-figures">' + figure('La règle', euro(rule), change(rule) + ' depuis le départ') + figure('Sans rien toucher', euro(hold), change(hold) + ' depuis le départ') +
      figure('Test', 'Jour ' + days + ' / ' + JUDGED, days < JUDGED ? 'Trop tôt pour juger' : rule > hold ? 'La règle fait mieux' : 'La règle ne fait pas mieux') + '</div>' +
      '<progress class="arb-progress" max="' + JUDGED + '" value="' + Math.min(days, JUDGED) + '">' + days + ' / ' + JUDGED + '</progress>' + chartHTML(totals(data.assets));
  }
  function liveHTML(data) {
    const title = todayHTML(data?.assets || []) + monthHTML(data?.month) + '<section class="arb-panel arb-detail"><h2>En direct, argent fictif</h2><p class="arb-note">Règle fixée le 16 décembre 2026, à ne plus changer : investi quand le prix est au-dessus de sa moyenne 50 jours. Départ à 1 000 € par monnaie, à juger dans 1 mois.</p>';
    if (!data) return title + '<p class="arb-note">Premier calcul dans l’heure.</p></section>';
    return title + summaryHTML(data) + '<div class="arb-scroll"><table><thead><tr><th>Monnaie</th><th>Aujourd’hui</th><th>La règle</th><th>Sans rien toucher</th><th>Ordres</th><th>Jours</th></tr></thead><tbody>' +
      data.assets.map(row => '<tr><td>' + esc(row.name) + '</td><td>' + (row.invested ? 'Investi' : 'En euros') + '</td><td' + (row.days ? ' data-tone="' + (row.value >= row.hold ? 'ok' : 'no') + '"' : '') + '>' + euro(row.value) + '</td><td>' + euro(row.hold) + '</td><td>' + Number(row.orders) + '</td><td>' + Number(row.days) + '</td></tr>').join('') +
      '</tbody></table></div>' + tradesHTML(data.assets) + '<p class="arb-note">Dernier calcul le ' + esc(new Date(data.at).toLocaleString('fr-FR', {dateStyle: 'short', timeStyle: 'short'})) + '</p></section>';
  }
  async function render() {
    const data = window.marcheResults;
    $('#content').innerHTML = '<div class="marche-workspace"><header class="arb-head"><h1>Marché</h1><span>Simulation · aucun argent engagé</span></header>' +
      '<p class="arb-note">Vert : la règle a fait mieux que d’acheter et ne rien toucher. Rouge : moins bien. Frais de ' + (data.fee * 100).toLocaleString('fr-FR') + ' % par ordre comptés, impôts non comptés. Prix jusqu’au ' + esc(new Date(data.markets[0].until + 'T12:00:00').toLocaleDateString('fr-FR')) + '. Le passé ne dit pas ce qui arrivera.</p>' +
      '<div id="marcheLive" aria-busy="true"></div>' + '<details><summary>Test sur les prix passés (2018 à aujourd’hui)</summary>' + data.markets.map(marketHTML).join('') + '</details></div>';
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
