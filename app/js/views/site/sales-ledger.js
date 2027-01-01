'use strict';

// Sales paperwork, shown inside the sales tracker: CJ prices, returns, receipts book, invoices, Urssaf amount, promotion
// codes and TikTok texts. Everything is kept in the « ecommerce » setting; the CJ and Stripe keys come from Paramètres > Clés API.
window.salesLedger = (() => {
  const RISE = 0.05, DAY = 864e5, REFUND_DAYS = 14, RETURN_STEPS = ['Demandé', 'Colis reçu', 'Remboursé'], RETURN_NEXT = ['Colis reçu', 'Remboursé au client'];
  const euro = value => value.toLocaleString('fr-FR', {style: 'currency', currency: 'EUR'});
  const cents = value => Math.round(value * 100) / 100;
  const date = value => value ? value.split('-').reverse().join('/') : '';
  const shift = (day, n) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);

  // ---- pure rules, tested in tests/unit/ecommerce.test.mjs ----
  // 14 digits and the Luhn key used by INSEE.
  const siretOK = value => { const digits = String(value || '').replace(/\s/g, ''); return /^\d{14}$/.test(digits) && !/^0+$/.test(digits) && [...digits].reverse().reduce((sum, c, i) => { const n = c * (i % 2 ? 2 : 1); return sum + (n > 9 ? n - 9 : n); }, 0) % 10 === 0; };
  // One unbroken series per year, invoices and credit notes together.
  const nextNumber = (invoices, day) => { const year = day.slice(0, 4); return year + '-' + String(1 + Math.max(0, ...invoices.filter(i => i.number.startsWith(year + '-')).map(i => Number(i.number.slice(5))))).padStart(4, '0'); };
  const vatMention = day => day >= '2027-01-01' ? 'TVA non applicable, art. L. 233-3 du CIBS (ancien art. 293 B du CGI)' : 'TVA non applicable, art. 293 B du CGI';
  // What is left to refund on a receipt.
  const remaining = (receipts, receipt) => cents(receipt.amount + receipts.filter(r => r.of === receipt.id).reduce((sum, r) => sum + r.amount, 0));
  // The Urssaf period holding `day`, and the last day to declare it: the end of the following month.
  function period(day, rhythm = 'month') {
    const year = Number(day.slice(0, 4)), month = Number(day.slice(5, 7)) - 1, size = rhythm === 'quarter' ? 3 : 1, first = month - month % size;
    const iso = (m, d) => new Date(Date.UTC(year, m, d)).toISOString().slice(0, 10);
    return {from: iso(first, 1), to: iso(first + size, 0), due: iso(first + size + 1, 0)};
  }
  const turnover = (receipts, {from, to}) => Math.max(0, cents(receipts.filter(r => r.date >= from && r.date <= to).reduce((sum, r) => sum + r.amount, 0)));
  // What CJ changed since the cost the margin is computed with.
  function cjAlert(p) {
    if (!p.sku || !p.cj) return null;
    if (!p.cj.found) return ['bad', 'introuvable chez CJ'];
    if (p.cj.stock === 0) return ['bad', 'en rupture chez CJ'];
    if (p.cj.cost === null) return ['bad', 'plus livré en France par CJ'];
    return p.cost > 0 && p.cj.cost > p.cost * (1 + RISE) ? ['warn', 'plus cher chez CJ : ' + euro(p.cj.cost) + ' au lieu de ' + euro(p.cost)] : null;
  }
  const trackingOK = value => /^[A-Za-z0-9]{6,40}$/.test(value);
  const trackingURL = code => 'https://t.17track.net/fr#nums=' + encodeURIComponent(code);
  const parcelMessage = order => 'Bonjour,\n\nVotre commande « ' + order.name + ' » est partie. Vous pouvez la suivre ici :\n' + trackingURL(order.tracking) + '\n\nLe suivi peut mettre quelques jours à s’afficher. Répondez à ce message si vous avez une question.\n\nBonne journée';
  // Says only what the product page says: never that the product was tried.
  function tiktokText(p) {
    const points = (p.points || []).slice(0, 3);
    if (!points.length) return '';
    return 'À L’ÉCRAN (2 premières secondes)\n' + p.name + '\n\nÀ DIRE\n' + (points.length > 1 ? points.length + ' choses à savoir. ' : '') + points.map(point => point.replace(/\.$/, '')).join('. ') + '. Le lien est en bio.\n\nLÉGENDE\n' + p.name + ' : ' + points[0].replace(/\.$/, '') + '. ' + euro(p.price) + ', lien en bio. Je vends ce produit.\n#cybersecurite #vieprivee #securite #conseil';
  }
  const HEAD = ['Date d’encaissement', 'Référence', 'Client', 'Nature', 'Montant (€)', 'Règlement', 'Facture'];
  const registerRows = state => [...state.receipts].sort((a, b) => a.date.localeCompare(b.date)).map(r => [date(r.date), r.ref, r.client, r.nature, r.amount.toFixed(2).replace('.', ','), r.means, state.invoices.find(i => i.receipt === r.id)?.number || '']);
  function registerCsv(state) {
    // A text starting like a formula would be run by the spreadsheet; an amount may start with a minus.
    const cell = (value, column) => '"' + (column !== 4 && /^[=+\-@\t]/.test(value) ? '\'' : '') + String(value).replaceAll('"', '""') + '"';
    return '\ufeff' + [HEAD, ...registerRows(state)].map(row => row.map(cell).join(';')).join('\r\n');
  }
  const base = (title, content) => ({pageSize: 'A4', pageMargins: [40, 44, 40, 48], compress: true, info: {title}, defaultStyle: {font: 'Roboto', fontSize: 10, color: '#152638'}, footer: (page, total) => ({text: page + ' / ' + total, alignment: 'right', fontSize: 7, margin: [40, 14, 40, 0]}), content});
  function invoiceDefinition(i) {
    const credit = !!i.of, title = (credit ? 'Avoir ' : 'Facture ') + i.number, right = text => ({text, alignment: 'right'}), bold = text => ({text, bold: true});
    return base(title, [
      {columns: [[bold(i.seller.name + ' EI'), i.seller.address, 'SIRET : ' + i.seller.siret, i.seller.email], {alignment: 'right', stack: [{text: title, fontSize: 18, bold: true}, 'Émise le ' + date(i.date), credit ? 'Annule tout ou partie de la facture ' + i.of : 'Vente du ' + date(i.saleDate)]}]},
      {margin: [0, 28, 0, 20], stack: [bold('Client'), i.client, i.address]},
      {layout: 'lightHorizontalLines', table: {headerRows: 1, widths: ['*', 50, 80, 80], body: [[bold('Désignation'), bold('Quantité'), {...right('Prix unitaire'), bold: true}, {...right('Total'), bold: true}], [credit ? 'Remboursement : ' + i.nature : i.nature, '1', right(euro(i.amount)), right(euro(i.amount))]]}},
      {margin: [0, 14, 0, 0], alignment: 'right', fontSize: 13, bold: true, text: (credit ? 'Total remboursé : ' : 'Total payé : ') + euro(Math.abs(i.amount))},
      {margin: [0, 24, 0, 0], fontSize: 9, stack: ['Opération : livraison de biens.', i.vat + '.', (credit ? 'Remboursé le ' : 'Payé le ') + date(i.saleDate) + ' par ' + i.means + '.', 'Référence : ' + i.ref]}
    ]);
  }
  const registerDefinition = (state, day) => base('Livre des recettes', [{text: 'Livre des recettes', fontSize: 18, bold: true}, {text: (state.seller.name ? state.seller.name + ' EI · SIRET ' + state.seller.siret + ' · ' : '') + 'édité le ' + date(day), margin: [0, 4, 0, 14]},
    {layout: 'lightHorizontalLines', fontSize: 8, table: {headerRows: 1, widths: [58, 80, 70, '*', 50, 55, 48], body: [HEAD.map(text => ({text, bold: true})), ...registerRows(state)]}},
    {text: 'Total : ' + euro(cents(state.receipts.reduce((sum, r) => sum + r.amount, 0))), bold: true, alignment: 'right', margin: [0, 10, 0, 0]}]);

  // ---- screen ----
  let promos = null, reading = '';
  const option = (value, label, chosen) => '<option value="' + esc(value) + '"' + (value === chosen ? ' selected' : '') + '>' + esc(label) + '</option>';
  const button = (act, label, id = '') => '<button type="button" data-led="' + act + '"' + (id ? ' data-id="' + esc(id) + '"' : '') + '>' + label + '</button>';
  const table = (head, rows) => '<div class="ecom-scroll"><table class="ecom-table"><thead><tr>' + head.map(text => '<th scope="col">' + text + '</th>').join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>';
  const badge = (tone, text) => '<span class="ecom-verdict" data-tone="' + tone + '">' + esc(text) + '</span>';

  function cjPanel(state, fees, compute) {
    const rows = state.products.filter(p => p.sku).map(p => {
      const now = p.cj?.found && p.cj.cost !== null ? p.cj.cost : null, unit = now === null ? null : compute({...p, cost: now}, fees).unit, alert = cjAlert(p);
      return '<tr><th scope="row">' + esc(p.name) + '<br><small>' + esc(p.sku) + '</small></th><td>' + euro(p.cost) + '</td><td>' + (now === null ? '—' : euro(now)) + '</td><td>' + euro(p.price) + '</td><td' + (unit === null ? '>—' : ' data-tone="' + (unit > 0 ? 'good' : 'bad') + '">' + euro(unit) + ' (' + Math.round(unit / p.price * 100) + ' %)') + '</td><td>' + esc(p.cj?.days ? p.cj.days + ' j' : '—') + '</td><td>' + (alert ? badge(...alert) : p.cj ? badge('good', 'rien à signaler') : badge('info', 'pas encore relevé')) + '</td><td>' + button('sku', 'Référence', p.id) + (now !== null && now !== p.cost ? ' ' + button('cost', 'Utiliser ce coût', p.id) : '') + '</td></tr>';
    });
    const bare = state.products.filter(p => !p.sku), last = Math.max(0, ...state.products.map(p => p.cj?.at || 0));
    return '<section class="ecom-panel"><h2>Prix et stock chez CJ</h2><div class="ecom-actions">' + button('cj', 'Relever les prix') + button('shop', 'Reprendre les produits de la boutique') + '</div><p role="status" data-led-status>' + esc(reading || (last ? 'Dernier relevé : ' + new Date(last).toLocaleString('fr-FR', {dateStyle: 'short', timeStyle: 'short'}) + '. Refait une fois par jour à l’ouverture de cette page.' : 'Jamais relevé.')) + '</p>'
      + (rows.length ? table(['Produit', 'Coût compté', 'Coût CJ du jour', 'Vente', 'Marge réelle', 'Délai', 'Alerte', ''], rows) : '')
      + (bare.length ? '<p>Sans référence CJ : ' + bare.map(p => esc(p.name) + ' ' + button('sku', 'Ajouter', p.id)).join(' · ') + '</p>' : '')
      + '<p>Coût = produit + port vers la France, au cours du jour. Les droits de douane éventuels ne sont comptés que si CJ les inclut dans le port.</p></section>';
  }
  function returnsPanel(state, today) {
    const open = state.returns.filter(r => r.status < 2), from = shift(today, -400);
    const sold = state.receipts.filter(r => r.amount > 0 && r.date >= from && remaining(state.receipts, r) > 0 && !open.some(o => o.receipt === r.id)).sort((a, b) => b.date.localeCompare(a.date));
    const rows = [...state.returns].sort((a, b) => a.status - b.status || b.date.localeCompare(a.date)).slice(0, 50).map(r => {
      const left = Math.round((Date.parse(shift(r.date, REFUND_DAYS)) - Date.parse(today)) / DAY);
      return '<tr><th scope="row">' + esc(r.name) + '<br><small>' + esc(r.reason) + '</small></th><td>' + date(r.date) + '</td><td>' + euro(r.amount) + '</td><td>' + (r.status === 2 ? badge('good', 'Remboursé le ' + date(r.refunded)) : badge(left < 0 ? 'bad' : left < 5 ? 'warn' : 'info', RETURN_STEPS[r.status] + (left < 0 ? ' · en retard' : ' · encore ' + left + ' j'))) + '</td><td>' + (r.status < 2 ? button('return-next', RETURN_NEXT[r.status], r.id) + ' ' + button('return-drop', 'Retirer', r.id) : '') + '</td></tr>';
    });
    return '<section class="ecom-panel"><h2>Retours et remboursements (' + open.length + ' en cours)</h2>' + (rows.length ? table(['Produit', 'Demandé le', 'Montant', 'État', ''], rows) : '')
      + (sold.length ? '<form class="ecom-form" data-led-form="return"><label>Vente<select name="receipt" required>' + sold.map(r => option(r.id, date(r.date) + ' · ' + r.nature + ' · ' + euro(remaining(state.receipts, r)))).join('') + '</select></label><label>Raison<input name="reason" maxlength="120" required></label><label>Montant à rendre (€)<input name="amount" inputmode="decimal" placeholder="tout"></label><label>Demandé le<input name="date" type="date" required value="' + today + '"></label><button type="submit">Ajouter le retour</button></form>' : '<p>Un retour se crée à partir d’une vente du livre des recettes.</p>')
      + '<p>Pour une rétractation, tu as 14 jours après la demande pour rembourser ; tu peux attendre le colis ou sa preuve d’envoi. Le remboursement se fait dans Stripe : ici il est seulement noté.</p></section>';
  }
  function bookPanel(state, fees, today) {
    const now = period(today, state.rhythm), before = period(shift(now.from, -1), state.rhythm), seller = state.seller, ready = siretOK(seller.siret) && seller.name && seller.address;
    const tile = (value, label) => '<div class="ecom-card"><strong>' + esc(value) + '</strong><span>' + esc(label) + '</span></div>';
    const due = turnover(state.receipts, before), span = p => date(p.from) + ' au ' + date(p.to);
    const rows = [...state.receipts].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 50).map(r => {
      const invoice = state.invoices.find(i => i.receipt === r.id), original = r.amount < 0 && state.invoices.find(i => i.receipt === r.of);
      return '<tr><td>' + date(r.date) + '</td><th scope="row">' + esc(r.nature) + '<br><small>' + esc([r.client, r.ref].filter(Boolean).join(' · ')) + '</small></th><td data-tone="' + (r.amount < 0 ? 'bad' : '') + '">' + euro(r.amount) + '</td><td>' + esc(r.means) + '</td><td>' + (invoice ? button('invoice-open', (invoice.of ? 'Avoir ' : 'Facture ') + esc(invoice.number), r.id) : (r.amount > 0 || original ? button('invoice', r.amount > 0 ? 'Faire la facture' : 'Faire l’avoir', r.id) : '') + ' ' + button('receipt-drop', 'Retirer', r.id)) + '</td></tr>';
    });
    const field = (name, label, value = '', more = '') => '<label>' + label + '<input name="' + name + '" value="' + esc(value) + '" ' + more + '></label>';
    return '<section class="ecom-panel"><h2>Livre des recettes, factures et Urssaf</h2><div class="ecom-cards">' + tile(euro(Math.round(due)), 'À déclarer à l’Urssaf avant le ' + date(before.due) + ' (' + span(before) + ')') + tile(euro(due * fees.cotis / 100), 'Cotisations sur cette période') + tile(euro(turnover(state.receipts, now)), 'Encaissé sur la période en cours') + '</div>'
      + '<div class="ecom-actions"><label>Déclaration <select data-led-rhythm>' + option('month', 'chaque mois', state.rhythm) + option('quarter', 'chaque trimestre', state.rhythm) + '</select></label>' + button('csv', 'Livre en CSV') + button('pdf', 'Livre en PDF') + '</div>'
      + (rows.length ? table(['Encaissé le', 'Vente', 'Montant', 'Règlement', 'Pièce'], rows) : '<p>Vide. « Importer les ventes Stripe » le remplit ; une vente encaissée autrement s’ajoute ici.</p>') + (state.receipts.length > 50 ? '<p>Les 50 plus récentes sont affichées, les exports contiennent tout.</p>' : '')
      + '<details><summary>Ajouter une recette à la main</summary><form class="ecom-form" data-led-form="receipt">' + field('date', 'Encaissée le', today, 'type="date" required') + field('nature', 'Produit vendu', '', 'required maxlength="80"') + field('client', 'Client', '', 'maxlength="80"') + field('ref', 'Référence', '', 'required maxlength="60"') + field('amount', 'Montant (€)', '', 'required inputmode="decimal"') + field('means', 'Règlement', 'Carte', 'required maxlength="30"') + '<button type="submit">Ajouter</button></form></details>'
      + '<details' + (ready ? '' : ' open') + '><summary>Ton identité sur les factures' + (ready ? '' : ' (à remplir avant la première facture)') + '</summary><form class="ecom-form" data-led-form="seller">' + field('name', 'Nom et prénom', seller.name, 'required maxlength="80"') + field('address', 'Adresse', seller.address, 'required maxlength="160"') + field('siret', 'SIRET', seller.siret, 'required maxlength="20"') + field('email', 'E-mail de contact', seller.email, 'type="email" maxlength="80"') + '<button type="submit">Enregistrer</button></form></details>'
      + '<p>Une facture émise ne se modifie pas : un remboursement donne un avoir. Garde le livre et les factures 10 ans. La première déclaration peut avoir une autre date : suis ton espace Urssaf.</p></section>';
  }
  function promoPanel(today) {
    const rows = (promos?.codes || []).map(c => '<tr><th scope="row">' + esc(c.code) + '</th><td>' + (c.percent ? '−' + c.percent + ' %' : '—') + '</td><td>' + c.used + (c.max ? ' sur ' + c.max : '') + '</td><td>' + (c.until ? new Date(c.until).toLocaleDateString('fr-FR') : 'sans fin') + '</td><td>' + badge(c.active ? 'good' : 'info', c.active ? 'Actif' : 'Arrêté') + '</td><td>' + (c.active ? button('promo-stop', 'Arrêter', c.id) : '') + '</td></tr>');
    return '<section class="ecom-panel"><h2>Codes promo</h2><div class="ecom-actions">' + button('promo-list', 'Voir mes codes Stripe') + '</div>' + (promos ? (promos.live ? '' : '<p>Clé de test : ces codes ne marchent pas pour de vrais clients.</p>') + (rows.length ? table(['Code', 'Remise', 'Utilisé', 'Fin', 'État', ''], rows) : '<p>Aucun code.</p>') : '')
      + '<form class="ecom-form" data-led-form="promo"><label>Code<input name="code" required maxlength="30" pattern="[A-Za-z0-9]{3,30}" placeholder="BIENVENUE10"></label><label>Remise (%)<input name="percent" type="number" min="1" max="90" required></label><label>Nombre d’utilisations<input name="uses" type="number" min="1" placeholder="sans limite"></label><label>Dernier jour<input name="until" type="date" min="' + today + '"></label><button type="submit">Créer dans Stripe</button></form></section>';
  }
  function textsPanel(state) {
    const texts = state.products.map(p => [p, tiktokText(p)]), missing = texts.filter(([, text]) => !text).length;
    return '<section class="ecom-panel"><h2>Textes TikTok</h2>' + texts.filter(([, text]) => text).map(([p, text]) => '<details><summary>' + esc(p.name) + '</summary><pre class="ecom-text">' + esc(text) + '</pre>' + button('copy-text', 'Copier', p.id) + '</details>').join('') + (missing ? '<p>' + missing + ' produit(s) sans points forts : « Reprendre les produits de la boutique » les remplit.</p>' : '') + '<p>Active « contenu commercial ». Sans avoir reçu le produit, filme le problème avec tes propres images : CJ n’autorise pas ses photos dans une vidéo montée ou une publicité. Jamais de faux essai.</p></section>';
  }
  const panels = ({state, compute, today}) => cjPanel(state, state.fees, compute) + returnsPanel(state, today()) + bookPanel(state, state.fees, today()) + promoPanel(today()) + textsPanel(state);

  async function apiKey(service, shape) {
    for (const key of ((await get('settings', 'api.keys'))?.value?.keys || []).filter(key => key.service === service)) { const value = await decSecret(key.enc); if (shape.test(value)) return value; }
    throw new Error(service === 'cj' ? 'Ajoute ta clé CJ dans Paramètres > Clés API.' : 'Ajoute dans Paramètres > Clés API une clé Stripe restreinte : « Coupons » et « Promotion Codes » en écriture.');
  }
  const ask = (path, body) => WolfGuardCloud.agentRequest('outside/' + path, body);
  function download(name, type, content) {
    const url = URL.createObjectURL(new Blob([content], {type})), link = document.createElement('a');
    link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  const pdf = async (name, definition) => download(name, 'application/pdf', await webScanPDF.render(() => definition));
  // One product after the other: CJ accepts one call a second.
  async function readCJ(ctx, box) {
    if (reading) return;
    const todo = ctx.state.products.filter(p => p.sku), say = text => { reading = text; const line = box.querySelector('[data-led-status]'); if (line) line.textContent = text; };
    say('Relevé en cours…');
    try {
      const key = await apiKey('cj', /./);
      for (const [index, {id, sku}] of todo.entries()) {
        say('Relevé en cours : ' + (index + 1) + ' sur ' + todo.length + '…');
        const quote = await ask('cj', {sku, key}), p = ctx.current().products.find(item => item.id === id);
        if (!p || p.sku !== sku) continue;
        p.cj = {...quote, at: Date.now()};
        if (!p.cost && quote.cost) p.cost = quote.cost;
      }
      await ctx.save();
    } catch (error) { say('Relevé arrêté : ' + error.message); throw error; } finally { reading = ''; }
    // What is being typed is kept: the new prices then show at the next refresh.
    if (box.isConnected && !box.contains(document.activeElement?.closest('input,select'))) ctx.render();
  }
  async function makeInvoice(ctx, receipt) {
    const {state, today} = ctx, seller = state.seller, original = receipt.amount < 0 ? state.invoices.find(i => i.receipt === receipt.of) : null;
    if (!siretOK(seller.siret) || !seller.name || !seller.address) throw new Error('Remplis d’abord ton identité (nom, adresse, SIRET).');
    if (state.fees.vat) throw new Error('Ces factures sont prévues pour la franchise de TVA : avec la TVA, il faut un autre modèle.');
    let {client, address} = original || {client: receipt.client, address: ''};
    if (!original) {
      client = String(await appPrompt('Nom du client', client, {title: 'Facture', confirmLabel: 'Suivant'}) || '').trim().slice(0, 80);
      if (!client) return;
      address = String(await appPrompt('Adresse du client', '', {title: 'Facture', confirmLabel: 'Créer la facture'}) || '').trim().slice(0, 200);
      if (!address) return;
    }
    const day = today(), number = nextNumber(state.invoices, day);
    const invoice = {number, date: day, saleDate: receipt.date, receipt: receipt.id, ref: receipt.ref, client, address, nature: receipt.nature, amount: receipt.amount, means: receipt.means, vat: vatMention(day), seller: {...seller}, ...(original ? {of: original.number} : {})};
    state.invoices.push(invoice); if (!original) receipt.client = client;
    await ctx.save();
    await pdf((original ? 'Avoir-' : 'Facture-') + number + '.pdf', invoiceDefinition(invoice));
  }

  function bind(box, ctx) {
    const {state} = ctx, run = async work => { try { await work(); } catch (error) { appNotify(error.message || 'Action impossible.', {kind: 'error'}); } };
    const done = async () => { await ctx.save(); ctx.render(); };
    box.addEventListener('click', event => {
      const target = event.target.closest('[data-led]'); if (!target) return;
      const {led, id} = target.dataset, p = state.products.find(item => item.id === id), receipt = state.receipts.find(item => item.id === id), back = state.returns.find(item => item.id === id);
      run(async () => {
        if (led === 'cj') return state.products.some(item => item.sku) ? readCJ(ctx, box) : appNotify('Ajoute d’abord une référence CJ à un produit.');
        if (led === 'shop') {
          const shop = await ctx.shopProducts(); let added = 0;
          for (const item of shop) {
            let known = state.products.find(product => product.name === item.name);
            if (!known) { known = {id: crypto.randomUUID(), name: String(item.name).slice(0, 80), cost: 0, price: Number(item.price) || 0, days: {}}; state.products.push(known); added++; }
            known.points = (item.highlights || []).map(String).slice(0, 3); known.sku ||= String(item.sku || '');
          }
          await done(); return appNotify(added + ' produit(s) ajouté(s), textes mis à jour.', {kind: 'success'});
        }
        if (led === 'sku') {
          const typed = await appPrompt('Référence CJ de « ' + p.name + ' » (variante après une espace, si besoin)', p.sku || ''); if (typed === null || typed === undefined) return;
          if (typed.trim() && !/^[A-Z0-9-]{6,40}( [\w .,/+-]{1,80})?$/i.test(typed.trim())) throw new Error('Référence invalide.');
          p.sku = typed.trim(); delete p.cj; return done();
        }
        if (led === 'cost') { p.cost = p.cj.cost; return done(); }
        if (led === 'copy-text') { await copyText(tiktokText(p)); return; }
        if (led === 'return-drop') { if (await appConfirm('Retirer ce retour de la liste ?')) { state.returns = state.returns.filter(item => item !== back); await done(); } return; }
        if (led === 'return-next') {
          if (back.status === 1) {
            const sale = state.receipts.find(item => item.id === back.receipt), left = sale ? remaining(state.receipts, sale) : 0;
            if (left > 0) {
              const amount = Math.min(back.amount, left); state.receipts.push({...sale, id: crypto.randomUUID(), of: sale.id, date: ctx.today(), amount: -amount});
              const product = state.products.find(item => item.name === sale.nature); if (product) (product.days[ctx.today()] ||= [0, 0, 0])[1]++;
            }
            back.refunded = ctx.today();
          }
          back.status++; return done();
        }
        if (led === 'receipt-drop') { if (state.receipts.some(r => r.of === id)) throw new Error('Cette vente a un remboursement : retire-le d’abord.'); if (await appConfirm('Retirer cette ligne du livre des recettes ? À faire seulement pour corriger une erreur.')) { state.receipts = state.receipts.filter(item => item !== receipt); await done(); } return; }
        if (led === 'invoice') { await makeInvoice(ctx, receipt); return ctx.render(); }
        if (led === 'invoice-open') { const invoice = state.invoices.find(item => item.receipt === id); return pdf((invoice.of ? 'Avoir-' : 'Facture-') + invoice.number + '.pdf', invoiceDefinition(invoice)); }
        if (led === 'csv') return download('Livre-des-recettes-' + ctx.today() + '.csv', 'text/csv;charset=utf-8', registerCsv(state));
        if (led === 'pdf') return pdf('Livre-des-recettes-' + ctx.today() + '.pdf', registerDefinition(state, ctx.today()));
        if (led === 'promo-stop' && !(await appConfirm('Arrêter ce code ? Les clients ne pourront plus l’utiliser.'))) return;
        if (led.startsWith('promo-')) { promos = await ask('promo', {action: led.slice(6), id, key: await apiKey('stripe', /^[rs]k_/)}); ctx.render(); }
      });
    });
    box.querySelector('[data-led-rhythm]').onchange = event => { state.rhythm = event.target.value; done(); };
    for (const form of box.querySelectorAll('[data-led-form]')) form.onsubmit = event => {
      event.preventDefault();
      const data = new FormData(form), text = name => String(data.get(name) || '').trim();
      run(async () => {
        const kind = form.dataset.ledForm;
        if (kind === 'seller') {
          if (!siretOK(text('siret'))) throw new Error('SIRET invalide : 14 chiffres, clé comprise.');
          state.seller = {name: text('name'), address: text('address'), siret: text('siret').replace(/\s/g, ''), email: text('email')};
        } else if (kind === 'receipt') {
          const amount = cents(ctx.num(text('amount'))); if (!amount) throw new Error('Montant invalide.');
          state.receipts.push({id: crypto.randomUUID(), date: text('date'), nature: text('nature'), client: text('client'), ref: text('ref'), amount, means: text('means')});
        } else if (kind === 'return') {
          const sale = state.receipts.find(r => r.id === text('receipt')), left = remaining(state.receipts, sale), amount = text('amount') ? cents(ctx.num(text('amount'))) : left;
          if (!(amount > 0 && amount <= left)) throw new Error('Montant invalide : ' + euro(left) + ' au plus.');
          state.returns.push({id: crypto.randomUUID(), receipt: sale.id, name: sale.nature, reason: text('reason'), amount, date: text('date'), status: 0});
        } else {
          const code = text('code').toUpperCase(), key = await apiKey('stripe', /^[rs]k_/);
          if (!(await appConfirm('Créer le code ' + code + ' (−' + text('percent') + ' %) dans ' + (key.includes('_live_') ? 'ton compte Stripe réel' : 'Stripe, en mode test') + ' ?', {title: 'Code promo', confirmLabel: 'Créer'}))) return;
          promos = await ask('promo', {action: 'create', code, percent: text('percent'), uses: text('uses'), until: text('until'), key});
          return ctx.render();
        }
        await done();
      });
    };
    // Once a day, and only when a reference and a key are there: nothing is said when the key is missing.
    const old = state.products.filter(p => p.sku && !(Date.now() - p.cj?.at < DAY));
    if (ctx.editable && old.length && !reading && typeof WolfGuardCloud !== 'undefined' && WolfGuardCloud.enabled && Date.now() - tried > 36e5) { tried = Date.now(); readCJ(ctx, box).catch(() => {}); }
  }
  let tried = 0;
  return {panels, bind, siretOK, nextNumber, vatMention, remaining, period, turnover, cjAlert, trackingOK, trackingURL, parcelMessage, tiktokText, registerCsv, invoiceDefinition};
})();
