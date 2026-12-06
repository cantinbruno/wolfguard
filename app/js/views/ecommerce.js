'use strict';

// Dropshipping tracker: one line per product, the real profit after every cost, and a stop rule.
// shortcut: data stays in this browser (localStorage), not synced; move it to the account database if it must follow the owner across devices.
window.ecommerceWorkspace = (() => {
  const KEY = 'wg-ecommerce-v1', LOSS_LIMIT = 50, REFUND_STOP = 0.1, FEE_RATE = 0.03, FEE_FIXED = 0.3;
  const euro = value => value.toLocaleString('fr-FR', {style: 'currency', currency: 'EUR'});
  const num = value => { const n = Number(String(value).replace(',', '.')); return Number.isFinite(n) && n >= 0 ? n : 0; };
  let products = [];
  const load = () => { try { const list = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(list) ? list.filter(p => p && typeof p.id === 'string') : []; } catch { return []; } };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(products)); } catch { appNotify?.('Enregistrement impossible : le stockage du navigateur est plein ou refusé.', {kind: 'error'}); } };

  // Pure. A refunded order still costs the supplier price and the payment fee.
  function compute(p) {
    const fee = p.price * FEE_RATE + FEE_FIXED, unit = p.price - p.cost - fee, kept = Math.max(0, p.orders - p.refunds);
    const profit = kept * unit - p.refunds * (p.cost + fee) - p.ads, rate = p.orders ? p.refunds / p.orders : 0;
    let verdict;
    if (unit <= 0) verdict = ['bad', 'Prix trop bas : tu perds de l’argent à chaque vente'];
    else if (p.orders >= 5 && rate > REFUND_STOP) verdict = ['bad', 'Arrêter : plus de 1 vente sur 10 remboursée'];
    else if (!p.orders) verdict = ['info', p.ads > 0 ? 'Pas encore de vente' : 'À tester'];
    else verdict = profit > 0 ? ['good', 'Continuer'] : ['warn', 'Pas encore rentable'];
    return {fee, unit, profit, rate, verdict};
  }

  function render() {
    products = load();
    const rows = products.map(p => ({p, c: compute(p)})), total = rows.reduce((sum, row) => sum + row.c.profit, 0);
    const orders = products.reduce((sum, p) => sum + p.orders, 0), refunds = products.reduce((sum, p) => sum + p.refunds, 0), ads = products.reduce((sum, p) => sum + p.ads, 0);
    const tile = (value, label, tone = '') => '<div class="ecom-card" data-tone="' + tone + '"><strong>' + esc(value) + '</strong><span>' + esc(label) + '</span></div>';
    const line = ({p, c}) => '<tr data-id="' + esc(p.id) + '"><th scope="row">' + esc(p.name) + '</th><td>' + euro(p.cost) + '</td><td>' + euro(p.price) + '</td><td>' + euro(c.unit) + '</td>'
      + '<td><button type="button" data-act="orders-" aria-label="Retirer une commande">−</button> ' + p.orders + ' <button type="button" data-act="orders+" aria-label="Ajouter une commande">+</button></td>'
      + '<td><button type="button" data-act="refunds-" aria-label="Retirer un remboursement">−</button> ' + p.refunds + ' <button type="button" data-act="refunds+" aria-label="Ajouter un remboursement">+</button> <small>' + Math.round(c.rate * 100) + ' %</small></td>'
      + '<td><input type="text" inputmode="decimal" data-ads value="' + p.ads.toString().replace('.', ',') + '" aria-label="Publicité dépensée en euros" size="5"></td>'
      + '<td data-tone="' + (c.profit >= 0 ? 'good' : 'bad') + '"><strong>' + euro(c.profit) + '</strong></td><td><span class="ecom-verdict" data-tone="' + c.verdict[0] + '">' + esc(c.verdict[1]) + '</span></td>'
      + '<td><button type="button" data-act="delete" aria-label="Supprimer ' + esc(p.name) + '">Supprimer</button></td></tr>';
    $('#content').innerHTML = '<div class="ecommerce-workspace"><header class="ecom-head"><h1>E-commerce</h1></header>'
      + '<section class="ecom-cards">' + tile(euro(total), 'Bénéfice réel', total >= 0 ? 'good' : 'bad') + tile(euro(ads), 'Publicité dépensée') + tile(String(orders), 'Commandes') + tile(orders ? Math.round(refunds / orders * 100) + ' %' : '—', 'Remboursées', orders >= 5 && refunds / orders > REFUND_STOP ? 'bad' : '') + '</section>'
      + (total <= -LOSS_LIMIT ? '<p class="ecom-alert" role="alert">Tu as atteint ta limite de perte (' + euro(LOSS_LIMIT) + '). Arrête de dépenser tant que tu n’as pas compris pourquoi ça ne vend pas.</p>' : '')
      + '<section class="ecom-panel"><h2>Ajouter un produit</h2><form class="ecom-form" data-ecom-form><label>Nom<input name="name" required maxlength="80"></label><label>Prix d’achat + livraison fournisseur (€)<input name="cost" inputmode="decimal" required></label><label>Prix de vente (€)<input name="price" inputmode="decimal" required></label><button type="submit">Ajouter</button></form>'
      + '<p>Frais de paiement comptés : ' + FEE_RATE * 100 + ' % + ' + euro(FEE_FIXED) + ' par commande. Un remboursement te coûte le prix d’achat et ces frais.</p></section>'
      + '<section class="ecom-panel">' + (rows.length ? '<div class="ecom-scroll"><table class="ecom-table"><thead><tr><th scope="col">Produit</th><th scope="col">Achat</th><th scope="col">Vente</th><th scope="col">Marge / vente</th><th scope="col">Commandes</th><th scope="col">Remboursées</th><th scope="col">Pub (€)</th><th scope="col">Bénéfice</th><th scope="col">Décision</th><th scope="col"></th></tr></thead><tbody>' + rows.map(line).join('') + '</tbody></table></div>' : '<h2>Aucun produit</h2><p>Ajoute tes 3 produits candidats ci-dessus. Règle : arrête un produit si plus de 1 commande sur 10 est remboursée, et ne dépasse pas ' + euro(LOSS_LIMIT) + ' de perte.</p>') + '</section></div>';
    const host = $('.ecommerce-workspace');
    host.querySelector('[data-ecom-form]').onsubmit = event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget), name = String(form.get('name')).trim().slice(0, 80);
      if (!name) return;
      products.push({id: crypto.randomUUID(), name, cost: num(form.get('cost')), price: num(form.get('price')), orders: 0, refunds: 0, ads: 0});
      save(); render();
    };
    host.onclick = event => {
      const button = event.target.closest('[data-act]'), row = button?.closest('tr[data-id]'), p = products.find(item => item.id === row?.dataset.id);
      if (!p) return;
      const act = button.dataset.act;
      if (act === 'delete') { if (!confirm('Supprimer « ' + p.name + ' » et son historique ?')) return; products = products.filter(item => item !== p); }
      else if (act.startsWith('orders')) p.orders = Math.max(p.refunds, p.orders + (act.endsWith('+') ? 1 : -1));
      else p.refunds = Math.min(p.orders, Math.max(0, p.refunds + (act.endsWith('+') ? 1 : -1)));
      save(); render();
    };
    host.onchange = event => {
      const input = event.target.closest('[data-ads]'), p = products.find(item => item.id === input?.closest('tr[data-id]')?.dataset.id);
      if (!p) return;
      p.ads = num(input.value); save(); render();
    };
  }
  return {render, compute};
})();
