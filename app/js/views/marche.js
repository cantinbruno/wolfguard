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
  async function render() {
    const data = window.marcheResults;
    $('#content').innerHTML = '<div class="marche-workspace"><header class="arb-head"><h1>Marché</h1><span>Simulation · aucun argent engagé</span></header>' +
      '<p class="arb-note">Vert : la règle a fait mieux que d’acheter et ne rien toucher. Rouge : moins bien. Frais de ' + (data.fee * 100).toLocaleString('fr-FR') + ' % par ordre comptés, impôts non comptés. Prix jusqu’au ' + esc(new Date(data.markets[0].until + 'T12:00:00').toLocaleDateString('fr-FR')) + '. Le passé ne dit pas ce qui arrivera.</p>' +
      data.markets.map(marketHTML).join('') + '</div>';
  }
  return {render};
})();
