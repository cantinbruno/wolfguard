'use strict';

// Dropshipping tracker: one line per product, its sales day by day, the real profit after every cost, and a stop rule.
// Stored in the workspace (encrypted, synced), so it follows the owner across devices.
window.ecommerceWorkspace = (() => {
  const SETTING = 'ecommerce', OLD_KEY = 'wg-ecommerce-v1', REFUND_STOP = 0.1;
  // cotis: social contributions on turnover excluding VAT (micro-entreprise, sale of goods); vat: 0 = VAT exemption.
  const DEFAULTS = {rate: 3, fixed: 0.3, cotis: 12.3, vat: 0, margin: 25, lossLimit: 50, goal: 500};
  // Yearly turnover limits, goods, 2026: micro-enterprise regime and VAT exemption.
  const LIMITS = {micro: 203100, vat: 85000};
  // An order not delivered after LATE days can be cancelled and refunded by the customer.
  const LATE = 30, WARN = 20, STEPS = ['À commander au fournisseur', 'Commandée', 'Expédiée', 'Livrée'], NEXT = ['Commande passée', 'Expédiée', 'Livrée'];
  const euro = value => value.toLocaleString('fr-FR', {style: 'currency', currency: 'EUR'});
  const num = value => { const n = Number(String(value).replace(',', '.').trim()); return Number.isFinite(n) && n >= 0 ? n : 0; };
  const today = () => new Date().toISOString().slice(0, 10);
  // Paperwork kept beside the products: see sales-ledger.js.
  const papers = saved => { const list = key => Array.isArray(saved?.[key]) ? saved[key].filter(row => row && typeof row === 'object') : []; return {receipts: list('receipts'), invoices: list('invoices'), returns: list('returns'), seller: {name: '', address: '', siret: '', email: '', ...saved?.seller}, rhythm: saved?.rhythm === 'quarter' ? 'quarter' : 'month'}; };
  let state = {products: [], orders: [], candidates: [], videos: [], account: '', fees: {...DEFAULTS}, ...papers()}, sort = 'profit', period = 0;

  // A product keeps per-day lines {date: [orders, refunds, ads]}; totals are their sum.
  const totals = p => Object.values(p.days || {}).reduce((t, [o, r, a]) => ({orders: t.orders + o, refunds: t.refunds + r, ads: t.ads + a}), {orders: 0, refunds: 0, ads: 0});
  // Keeps only the last `n` days (0 = everything); pure.
  const within = (p, n, now = today()) => {
    if (!n) return p;
    const from = new Date(Date.parse(now) - (n - 1) * 864e5).toISOString().slice(0, 10);
    return {...p, days: Object.fromEntries(Object.entries(p.days || {}).filter(([date]) => date >= from))};
  };
  const clean = p => p && typeof p.id === 'string' && typeof p.name === 'string';
  const fromOld = p => ({id: p.id, name: p.name, cost: num(p.cost), price: num(p.price), days: p.orders || p.refunds || p.ads ? {[today()]: [p.orders | 0, p.refunds | 0, num(p.ads)]} : {}});

  async function load() {
    const saved = await setting(SETTING, null);
    if (saved && Array.isArray(saved.products)) return {products: saved.products.filter(clean), orders: (saved.orders || []).filter(clean), candidates: (saved.candidates || []).filter(clean), videos: (saved.videos || []).filter(v => v && typeof v.id === 'string' && typeof v.title === 'string'), account: String(saved.account || ''), fees: {...DEFAULTS, ...saved.fees}, ...papers(saved)};
    // First open after the move: take over what was kept in this browser only.
    let old = [];
    try { old = JSON.parse(localStorage.getItem(OLD_KEY)) || []; } catch {}
    const next = {products: Array.isArray(old) ? old.filter(clean).map(fromOld) : [], orders: [], candidates: [], videos: [], account: '', fees: {...DEFAULTS}, ...papers()};
    if (next.products.length) { await setSetting(SETTING, next); try { localStorage.removeItem(OLD_KEY); } catch {} }
    return next;
  }
  const save = async () => { try { await setSetting(SETTING, state); } catch { appNotify?.('Enregistrement impossible. Réessaie dans un instant.', {kind: 'error'}); } };

  // Pure. A refunded order still costs the supplier price and the payment fee, and brings no turnover.
  function compute(p, fees = DEFAULTS) {
    const {orders, refunds, ads} = p.days ? totals(p) : p;
    const net = p.price / (1 + fees.vat / 100), fee = p.price * fees.rate / 100 + fees.fixed, charges = net * fees.cotis / 100;
    const unit = net - p.cost - fee - charges, kept = Math.max(0, orders - refunds);
    const profit = kept * unit - refunds * (p.cost + fee) - ads, rate = orders ? refunds / orders : 0;
    const adsPerSale = kept ? ads / kept : 0, share = 1 - fees.rate / 100 - (fees.cotis / 100 + fees.margin / 100) / (1 + fees.vat / 100);
    const suggested = share > 0 ? (p.cost + fees.fixed + adsPerSale) / share : null;
    const breakEven = unit > 0 ? Math.ceil(ads / unit) : null;
    let verdict;
    if (unit <= 0) verdict = ['bad', 'Prix trop bas : tu perds de l’argent à chaque vente'];
    else if (orders >= 5 && rate > REFUND_STOP) verdict = ['bad', 'Arrêter : plus de 1 vente sur 10 remboursée'];
    else if (!orders) verdict = ['info', ads > 0 ? 'Pas encore de vente' : 'À tester'];
    else verdict = profit > 0 ? ['good', 'Continuer'] : ['warn', 'Pas encore rentable'];
    return {orders, refunds, ads, fee, charges, unit, profit, rate, suggested, breakEven, verdict};
  }

  // A candidate before selling it: what one sale can spend on ads and still keep the wanted margin, and what can go wrong (pure).
  function assess(c, fees = DEFAULTS) {
    const unit = compute({cost: c.cost, price: c.price, orders: 0, refunds: 0, ads: 0}, fees).unit;
    const maxAd = unit - c.price / (1 + fees.vat / 100) * fees.margin / 100;
    const risks = [];
    let points = 0;
    const risk = (when, weight, text) => { if (when) { points += weight; risks.push(text); } };
    risk(maxAd < 5, 2, 'peu de place pour la publicité');
    risk(c.price < c.cost * 2.5, 1, 'prix sous 2,5 fois l’achat');
    risk(c.delivery > LATE, 2, 'livraison de plus de 30 jours');
    risk(c.delivery > 15 && c.delivery <= LATE, 1, 'livraison longue');
    risk(c.norms, 2, 'normes à vérifier (CE, sécurité) : tu en es responsable');
    risk(c.fragile, 1, 'fragile');
    risk(c.sizes, 1, 'tailles, donc retours');
    const verdict = maxAd <= 0 || points >= 4 ? ['bad', 'À éviter'] : points >= 2 ? ['warn', 'Risqué'] : ['good', 'À tester'];
    return {unit, maxAd, risks, points, verdict};
  }

  // Turnover, contributions to set aside and profit of one month and of its year (pure).
  function figures(products, fees = DEFAULTS, month = today().slice(0, 7)) {
    const sum = prefix => products.reduce((total, p) => {
      const days = Object.fromEntries(Object.entries(p.days || {}).filter(([date]) => date.startsWith(prefix)));
      const c = compute({...p, days}, fees);
      return {turnover: total.turnover + Math.max(0, c.orders - c.refunds) * p.price, profit: total.profit + c.profit};
    }, {turnover: 0, profit: 0});
    const now = sum(month), year = sum(month.slice(0, 4));
    return {turnover: now.turnover, profit: now.profit, contributions: now.turnover / (1 + fees.vat / 100) * fees.cotis / 100, year: year.turnover / (1 + fees.vat / 100)};
  }

  // Days an order has waited, and how worried to be (pure).
  function waiting(order, now = today()) {
    const days = Math.max(0, Math.round((Date.parse(now) - Date.parse(order.date)) / 864e5));
    return {days, tone: order.status >= 3 ? 'good' : days >= LATE ? 'bad' : days >= WARN ? 'warn' : 'info'};
  }

  // Supplier page of a product: https only, anything else is dropped (pure).
  const supplierURL = value => { try { const url = new URL(String(value || '').trim()); return url.protocol === 'https:' ? url.href : ''; } catch { return ''; } };
  const supplierLink = (url, label) => supplierURL(url) ? '<a href="' + esc(supplierURL(url)) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>' : '';

  // TikTok videos: typed in by hand (the account itself is never connected, no password is kept).
  const VIDEO_STEPS = ['À tourner', 'Montée', 'Publiée'], VIDEO_NEXT = ['Tournée et montée', 'Publiée aujourd’hui'];
  const VIDEO_IDEAS = ['Le test : avec et sans le produit', 'Trois choses que tu laisses ouvertes chez toi', 'Avant / après en 10 secondes', 'Ce que ce petit objet empêche', 'Déballage et premier essai'];
  const handle = value => { const name = String(value || '').trim().replace(/^https:\/\/(www\.)?tiktok\.com\//i, '').replace(/^@/, '').split(/[/?#]/)[0]; return /^[A-Za-z0-9_.]{2,24}$/.test(name) ? name : ''; };
  // Published videos, those of the last 7 days, views and the most watched one (pure).
  function tiktokStats(videos, now = today()) {
    const published = videos.filter(v => v.status === 2), from = new Date(Date.parse(now) - 6 * 864e5).toISOString().slice(0, 10);
    const views = published.reduce((sum, v) => sum + (v.views || 0), 0);
    const best = published.reduce((top, v) => ((v.views || 0) > (top?.views || 0) ? v : top), null);
    return {published: published.length, week: published.filter(v => v.date >= from).length, views, average: published.length ? Math.round(views / published.length) : 0, best};
  }
  // What needs doing now, most urgent first (pure).
  function todo(data, now = today()) {
    const orders = data.orders || [], videos = data.videos || [], lines = [];
    const late = orders.filter(o => o.status < 3 && waiting(o, now).tone === 'bad').length, buy = orders.filter(o => o.status === 0).length;
    if (late) lines.push(['bad', late + ' commande(s) en retard : prévenir le client ou rembourser']);
    if (buy) lines.push(['warn', buy + ' commande(s) à passer chez le fournisseur']);
    for (const p of data.products || []) { const alert = window.salesLedger?.cjAlert(p); if (alert) lines.push([alert[0], p.name + ' : ' + alert[1]]); }
    const owed = (data.returns || []).filter(r => r.status < 2).length;
    if (owed) lines.push(['warn', owed + ' retour(s) à rembourser']);
    const due = videos.filter(v => v.status < 2 && v.date <= now).length;
    if (due) lines.push(['warn', due + ' vidéo(s) à publier']);
    if (videos.length && !videos.some(v => v.status < 2)) lines.push(['info', 'Plus de vidéo prévue : en préparer une']);
    if (!videos.length) lines.push(['info', 'Prévoir la première vidéo TikTok']);
    return lines;
  }

  // Cumulative profit of all products, day by day (pure).
  function daily(products, fees = DEFAULTS) {
    const dates = [...new Set(products.flatMap(p => Object.keys(p.days || {})))].sort();
    let running = 0;
    return dates.map(date => {
      running += products.reduce((sum, p) => { const d = p.days?.[date]; return d ? sum + compute({...p, days: {[date]: d}}, fees).profit : sum; }, 0);
      return [date, running];
    });
  }

  function curve(points) {
    if (points.length < 2) return '<p>La courbe apparaît après deux jours de saisie.</p>';
    const values = points.map(p => p[1]), min = Math.min(0, ...values), max = Math.max(0, ...values), span = max - min || 1;
    const x = i => 10 + i * 580 / (points.length - 1), y = v => 110 - (v - min) * 100 / span;
    const line = points.map((p, i) => x(i).toFixed(1) + ',' + y(p[1]).toFixed(1)).join(' '), last = points.at(-1);
    return '<svg class="ecom-curve" viewBox="0 0 600 120" role="img" aria-label="Bénéfice cumulé : ' + esc(euro(last[1])) + ' au ' + esc(last[0]) + '">'
      + '<line x1="10" x2="590" y1="' + y(0).toFixed(1) + '" y2="' + y(0).toFixed(1) + '" class="ecom-zero"/><polyline points="' + line + '" data-tone="' + (last[1] >= 0 ? 'good' : 'bad') + '"/>'
      + '<circle cx="' + x(points.length - 1).toFixed(1) + '" cy="' + y(last[1]).toFixed(1) + '" r="4"/></svg>'
      + '<p>Du ' + esc(points[0][0]) + ' au ' + esc(last[0]) + ' : ' + esc(euro(last[1])) + '.</p>';
  }

  const CSV_HEAD = ['produit', 'achat', 'vente', 'jour', 'commandes', 'remboursements', 'pub'];
  function toCsv(products) {
    const cell = v => '"' + String(v).replaceAll('"', '""') + '"', lines = [CSV_HEAD];
    for (const p of products) {
      const days = Object.entries(p.days || {});
      if (!days.length) lines.push([p.name, p.cost, p.price, '', 0, 0, 0]);
      for (const [date, [o, r, a]] of days) lines.push([p.name, p.cost, p.price, date, o, r, a]);
    }
    return '﻿' + lines.map(line => line.map(cell).join(';')).join('\r\n');
  }
  function fromCsv(text) {
    const rows = text.replace(/^﻿/, '').split(/\r?\n/).filter(Boolean).map(line => (line.match(/("([^"]|"")*"|[^;]*)(;|$)/g) || []).map(c => c.replace(/;$/, '').replace(/^"|"$/g, '').replaceAll('""', '"')));
    if (rows[0]?.[0] !== CSV_HEAD[0]) throw new Error('Ce fichier ne vient pas de l’export des ventes.');
    const byName = new Map();
    for (const [name, cost, price, date, o, r, a] of rows.slice(1)) {
      if (!name) continue;
      const p = byName.get(name) || {id: crypto.randomUUID(), name: name.slice(0, 80), cost: num(cost), price: num(price), days: {}};
      if (/^\d{4}-\d{2}-\d{2}$/.test(date)) p.days[date] = [Math.floor(num(o)), Math.floor(num(r)), num(a)];
      byName.set(name, p);
    }
    return [...byName.values()];
  }

  // Stripe "Payments" export (English or French headers, comma or semicolon). A paid line adds one order on its day for the
  // product whose name appears in the description; an amount refunded adds one refund. Lines already read are skipped.
  // shortcut: ids seen are kept per product, so re-reading a Stripe file after restoring a CSV backup counts it twice.
  function parseTable(text) {
    const first = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0], delimiter = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
    const rows = [];
    let row = [], cell = '', quoted = false;
    for (let i = 0, body = text.replace(/^\uFEFF/, ''); i < body.length; i++) {
      const c = body[i];
      if (quoted) { if (c === '"' && body[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
      else if (c === '"') quoted = true;
      else if (c === delimiter) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && body[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some(Boolean)) rows.push(row); row = []; }
      else cell += c;
    }
    row.push(cell); if (row.some(Boolean)) rows.push(row);
    return rows;
  }
  // Every settled line also goes to the receipts book, even without a product of that name: the book must hold everything cashed in.
  function fromStripe(text, products, receipts = []) {
    const [head = [], ...lines] = parseTable(text), name = value => value.trim().toLowerCase();
    const col = (...names) => head.findIndex(title => names.includes(name(title)));
    const at = {id: col('id'), what: col('description'), date: col('created (utc)', 'created date (utc)', 'créé (utc)', 'date de création (utc)'),
      amount: col('amount', 'montant'), back: col('amount refunded', 'montant remboursé'), status: col('status', 'statut')};
    const extra = {back: col('refunded date (utc)', 'date de remboursement (utc)'), client: col('customer name', 'nom du client'), currency: col('currency', 'devise')};
    if (Object.values(at).includes(-1)) throw new Error('Ce fichier ne ressemble pas à l’export « Paiements » de Stripe (colonnes id, description, date, montant, remboursé, statut).');
    const money = value => num(String(value ?? '').replace(/\s/g, '').replace(/,(?=\d{3}(\D|$))/g, '').replace(/,(\d{1,2})$/, '.$1'));
    const next = products.map(p => ({...p, days: {...p.days}, seen: [...(p.seen || [])]})), result = {products: next, orders: 0, refunds: 0, unmatched: 0, skipped: 0, todo: [], receipts: [...receipts]};
    // Adds the payment, then what was refunded and not written yet. Returns the refund day when the payment was already in the book.
    function record(line, p, date) {
      const id = line[at.id], amount = money(line[at.amount]), euros = extra.currency < 0 || name(line[extra.currency] || '') === 'eur';
      if (!id || !amount || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
      if (!euros) { result.foreign = (result.foreign || 0) + 1; return ''; }
      const known = result.receipts.find(r => r.ref === id && r.amount > 0);
      const receipt = known || {id, ref: id, date, client: String(line[extra.client] || '').slice(0, 80), nature: p?.name || String(line[at.what] || 'Vente').slice(0, 80), amount, means: 'carte (Stripe)'};
      if (!known) result.receipts.push(receipt);
      const before = result.receipts.filter(r => r.of === receipt.id).reduce((sum, r) => sum - r.amount, 0), more = Math.round((money(line[at.back]) - before) * 100) / 100;
      if (!(more > 0)) return '';
      const typed = String(line[extra.back] || '').slice(0, 10), day = /^\d{4}-\d{2}-\d{2}$/.test(typed) ? typed : today();
      result.receipts.push({...receipt, id: id + ':' + result.receipts.length, of: receipt.id, date: day, amount: -more});
      return known && !before ? day : '';
    }
    for (const line of lines) {
      if (!['paid', 'payé', 'succeeded', 'réussi', 'refunded', 'remboursé', 'partially refunded', 'partial refund', 'partiellement remboursé', 'remboursement partiel'].includes(name(line[at.status] || ''))) { result.skipped++; continue; }
      const what = name(line[at.what] || ''), p = next.filter(item => what.includes(name(item.name))).sort((a, b) => b.name.length - a.name.length)[0], date = String(line[at.date] || '').slice(0, 10);
      const late = record(line, p, date);
      if (!p || !/^\d{4}-\d{2}-\d{2}$/.test(date)) { result.unmatched++; continue; }
      const id = line[at.id];
      if (id && late && p.seen.includes(id)) { (p.days[late] ||= [0, 0, 0])[1]++; result.refunds++; continue; }
      if (!id || p.seen.includes(id)) { result.skipped++; continue; }
      const day = (p.days[date] ||= [0, 0, 0]);
      day[0]++; result.orders++;
      if (money(line[at.back]) > 0) { day[1]++; result.refunds++; }
      else result.todo.push({id, name: p.name, date, status: 0});
      p.seen.push(id); p.seen = p.seen.slice(-5000);
    }
    return result;
  }

  // Shown inside Site web > Boutique: `host` is the box given by the editor.
  let host = null, tools = {};
  const editable = () => !window.WolfGuardAccess || WolfGuardAccess.can('ecommerce.edit');
  async function render(target = host, given = tools) {
    host = target; tools = given; state = await load();
    if (!target?.isConnected) return;
    const fees = state.fees, shown = state.products.map(p => within(p, period)), rows = shown.map(p => ({p, c: compute(p, fees)}));
    const by = {profit: (a, b) => b.c.profit - a.c.profit, refunds: (a, b) => a.c.rate - b.c.rate, name: (a, b) => a.p.name.localeCompare(b.p.name, 'fr')};
    rows.sort(by[sort]);
    const sum = key => rows.reduce((s, row) => s + row.c[key], 0), revenue = rows.reduce((s, {p, c}) => s + Math.max(0, c.orders - c.refunds) * p.price, 0), total = sum('profit'), orders = sum('orders'), refunds = sum('refunds');
    const tile = (value, label, tone = '') => '<div class="ecom-card" data-tone="' + tone + '"><strong>' + esc(value) + '</strong><span>' + esc(label) + '</span></div>';
    const step = (act, label, value) => '<button type="button" data-act="' + act + '-" aria-label="Retirer ' + label + ' aujourd’hui">−</button> ' + value + ' <button type="button" data-act="' + act + '+" aria-label="Ajouter ' + label + ' aujourd’hui">+</button>';
    const line = ({p, c}) => '<tr data-id="' + esc(p.id) + '"><th scope="row">' + esc(p.name) + '<br><small>' + supplierLink(p.supplier, 'Voir chez le fournisseur') + ' <button type="button" data-act="supplier" aria-label="Lien fournisseur de ' + esc(p.name) + '">' + (p.supplier ? 'Modifier' : '+ Fournisseur') + '</button></small></th><td>' + euro(p.cost) + '</td><td>' + euro(p.price)
      + (c.suggested && c.suggested > p.price ? ' <small title="Prix pour garder ' + fees.margin + ' % de marge">conseillé ' + euro(c.suggested) + '</small>' : '') + '</td><td>' + euro(c.unit) + '</td>'
      + '<td>' + step('orders', 'une commande', c.orders) + '</td>'
      + '<td>' + step('refunds', 'un remboursement', c.refunds) + ' <small>' + Math.round(c.rate * 100) + ' %</small></td>'
      + '<td>' + euro(c.ads) + ' <button type="button" data-act="ads" aria-label="Ajouter de la pub dépensée aujourd’hui">+ €</button></td>'
      + '<td>' + (c.breakEven === null ? '—' : c.breakEven + ' vente' + (c.breakEven > 1 ? 's' : '')) + '</td>'
      + '<td data-tone="' + (c.profit >= 0 ? 'good' : 'bad') + '"><strong>' + euro(c.profit) + '</strong></td><td><span class="ecom-verdict" data-tone="' + c.verdict[0] + '">' + esc(c.verdict[1]) + '</span></td>'
      + '<td><button type="button" data-act="delete" aria-label="Supprimer ' + esc(p.name) + '">Supprimer</button></td></tr>';
    const month = figures(state.products, fees), goal = fees.goal || 0;
    const gauge = (value, max, label) => '<label class="ecom-gauge">' + esc(label) + '<progress max="' + max + '" value="' + Math.max(0, Math.min(value, max)) + '"></progress></label>';
    const taxPanel = '<section class="ecom-panel"><h2>Ce mois-ci : impôts et objectif</h2><div class="ecom-cards">' + tile(euro(month.turnover), 'Chiffre d’affaires du mois, d’après le tableau') + tile(euro(month.contributions), 'Cotisations à mettre de côté') + tile(euro(month.profit), 'Bénéfice du mois', month.profit >= 0 ? 'good' : 'bad') + '</div>'
      + (goal ? gauge(month.profit, goal, 'Objectif du mois : ' + euro(month.profit) + ' sur ' + euro(goal)) : '')
      + gauge(month.year, LIMITS.vat, 'Franchise de TVA : ' + euro(month.year) + ' sur ' + euro(LIMITS.vat) + ' cette année')
      + gauge(month.year, LIMITS.micro, 'Plafond micro-entreprise : ' + euro(month.year) + ' sur ' + euro(LIMITS.micro))
      + '<p>Seuils 2026 pour la vente de marchandises, à vérifier sur service-public.fr. La déclaration se fait sur autoentrepreneur.urssaf.fr. L’impôt sur le revenu n’est pas compté.</p></section>';
    const open = state.orders.filter(order => order.status < 3).sort((a, b) => a.date.localeCompare(b.date));
    const orderLine = order => { const wait = waiting(order); return '<tr data-order="' + esc(order.id) + '"><th scope="row">' + esc(order.name) + (order.ref ? ' <small>' + esc(order.ref) + '</small>' : '') + (order.tracking ? '<br><small>' + supplierLink(salesLedger.trackingURL(order.tracking), 'Colis ' + esc(order.tracking) + ' ↗') + ' <button type="button" data-act="message">Copier le message au client</button></small>' : '') + (order.status === 0 ? '<br><small>' + supplierLink(state.products.find(p => p.name === order.name)?.supplier, 'Commander chez le fournisseur ↗') + '</small>' : '') + '</th><td>' + esc(order.date) + '</td><td><span class="ecom-verdict" data-tone="' + wait.tone + '">' + wait.days + ' j' + (wait.tone === 'bad' ? ' · en retard' : '') + '</span></td><td>' + STEPS[order.status] + '</td><td><button type="button" data-act="next">' + NEXT[order.status] + '</button> <button type="button" data-act="tracking">' + (order.tracking ? 'Changer le n° de colis' : 'N° de colis') + '</button> <button type="button" data-act="drop" aria-label="Retirer la commande ' + esc(order.name) + '">Retirer</button></td></tr>'; };
    const late = open.filter(order => waiting(order).tone === 'bad').length;
    const ordersPanel = '<section class="ecom-panel"><h2>Commandes à traiter (' + open.length + ')</h2>'
      + (late ? '<p class="ecom-alert" role="alert">' + late + ' commande(s) de plus de 30 jours : préviens le client ou rembourse.</p>' : '')
      + (open.length ? '<div class="ecom-scroll"><table class="ecom-table"><thead><tr><th scope="col">Produit</th><th scope="col">Date</th><th scope="col">Attente</th><th scope="col">État</th><th scope="col"></th></tr></thead><tbody>' + open.map(orderLine).join('') + '</tbody></table></div>' : '<p>Rien à traiter. L’import des ventes Stripe ajoute les commandes ici.</p>')
      + '<form class="ecom-form" data-ecom-order><label>Produit<input name="name" required maxlength="80"></label><label>Repère (numéro de commande, pas d’adresse)<input name="ref" maxlength="60"></label><label>Date<input name="date" type="date" required value="' + today() + '"></label><button type="submit">Ajouter la commande</button></form>'
      + '<p>' + (state.orders.length - open.length) + ' commande(s) livrée(s). Une commande ajoutée à la main ne change pas les ventes du tableau.</p></section>';
    const stats = tiktokStats(state.videos), account = handle(state.account);
    const videoLine = v => '<tr data-video="' + esc(v.id) + '"><th scope="row">' + esc(v.title) + (v.product ? '<br><small>' + esc(v.product) + '</small>' : '') + (supplierURL(v.link) ? '<br><small>' + supplierLink(v.link, 'Voir la vidéo') + '</small>' : '') + '</th><td>' + esc(v.date) + '</td><td>' + VIDEO_STEPS[v.status] + '</td>'
      + '<td><input data-video-field="views" inputmode="numeric" size="7" aria-label="Vues de ' + esc(v.title) + '" value="' + (v.views || '') + '"' + (v.status < 2 ? ' disabled' : '') + '></td><td><input data-video-field="likes" inputmode="numeric" size="6" aria-label="J’aime de ' + esc(v.title) + '" value="' + (v.likes || '') + '"' + (v.status < 2 ? ' disabled' : '') + '></td>'
      + '<td><input data-video-field="link" size="14" placeholder="https://…" aria-label="Lien de ' + esc(v.title) + '" value="' + esc(v.link || '') + '"></td><td>' + (v.status < 2 ? '<button type="button" data-act="video-next">' + VIDEO_NEXT[v.status] + '</button> ' : '') + '<button type="button" data-act="video-drop" aria-label="Retirer la vidéo ' + esc(v.title) + '">Retirer</button></td></tr>';
    const videos = [...state.videos].sort((a, b) => (a.status === 2) - (b.status === 2) || (a.status === 2 ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)));
    const tiktokPanel = '<section class="ecom-panel"><h2>TikTok</h2><form class="ecom-form" data-ecom-account><label>Nom du compte<input name="account" maxlength="60" placeholder="@ma_boutique" value="' + esc(account ? '@' + account : '') + '"></label><button type="submit">Enregistrer</button>' + (account ? supplierLink('https://www.tiktok.com/@' + account, 'Ouvrir mon compte') : '') + '</form>'
      + '<div class="ecom-cards">' + tile(String(stats.week) + ' / 7', 'Vidéos publiées sur 7 jours', stats.week >= 5 ? 'good' : '') + tile(String(stats.published), 'Vidéos publiées') + tile(stats.views.toLocaleString('fr-FR'), 'Vues au total') + tile(stats.average.toLocaleString('fr-FR'), 'Vues par vidéo') + '</div>'
      + (stats.best ? '<p>La plus vue : « ' + esc(stats.best.title) + ' » (' + stats.best.views.toLocaleString('fr-FR') + ' vues). Refais-en une variante.</p>' : '')
      + '<form class="ecom-form" data-ecom-video><label>Idée de vidéo<input name="title" required maxlength="100" list="ecomIdeas"></label><datalist id="ecomIdeas">' + VIDEO_IDEAS.map(idea => '<option value="' + esc(idea) + '">').join('') + '</datalist><label>Produit<select name="product"><option value="">—</option>' + state.products.map(p => '<option>' + esc(p.name) + '</option>').join('') + '</select></label><label>Date prévue<input name="date" type="date" required value="' + today() + '"></label><button type="submit">Prévoir</button></form>'
      + (videos.length ? '<div class="ecom-scroll"><table class="ecom-table"><thead><tr><th scope="col">Vidéo</th><th scope="col">Date</th><th scope="col">État</th><th scope="col">Vues</th><th scope="col">J’aime</th><th scope="col">Lien</th><th scope="col"></th></tr></thead><tbody>' + videos.map(videoLine).join('') + '</tbody></table></div>' : '')
      + '<details><summary>Bien démarrer le compte</summary><ul><li>Créer le compte avec une adresse e-mail dédiée, et activer la double authentification.</li><li>Bio : ce que tu vends en une phrase, et le lien de la boutique quand TikTok le permet.</li><li>Activer « contenu commercial » sur les vidéos qui montrent tes produits, et l’étiquette IA quand il y en a.</li><li>Filmer le produit en vrai : pas de fausse démonstration.</li></ul></details>'
      + '<p>Les chiffres se recopient depuis TikTok : WolfGuard ne se connecte pas à ton compte et ne garde aucun mot de passe.</p></section>';
    const tasks = todo(state);
    const todoPanel = '<section class="ecom-panel"><h2>À faire aujourd’hui</h2>' + (tasks.length ? '<ul class="ecom-todo">' + tasks.map(([tone, text]) => '<li><span class="ecom-verdict" data-tone="' + tone + '">' + esc(text) + '</span></li>').join('') + '</ul>' : '<p>Rien d’urgent.</p>') + '</section>';
    const candidateLine = ({c, a}) => '<tr data-candidate="' + esc(c.id) + '"><th scope="row">' + esc(c.name) + '</th><td>' + euro(c.price) + '</td><td>' + euro(a.unit) + '</td><td>' + (a.maxAd > 0 ? euro(a.maxAd) : '—') + '</td><td>' + esc(a.risks.join(' ; ') || 'rien de signalé') + '</td><td><span class="ecom-verdict" data-tone="' + a.verdict[0] + '">' + a.verdict[1] + '</span></td><td><button type="button" data-act="follow">Suivre ce produit</button> <button type="button" data-act="forget" aria-label="Retirer le candidat ' + esc(c.name) + '">Retirer</button></td></tr>';
    const candidates = state.candidates.map(c => ({c, a: assess(c, fees)})).sort((x, y) => x.a.points - y.a.points || y.a.maxAd - x.a.maxAd);
    const check = (name, label) => '<label><input type="checkbox" name="' + name + '"> ' + label + '</label>';
    const choosePanel = '<section class="ecom-panel"><h2>Choisir un produit</h2><form class="ecom-form" data-ecom-candidate><label>Nom<input name="name" required maxlength="80"></label><label>Achat + livraison (€)<input name="cost" inputmode="decimal" required></label><label>Prix de vente envisagé (€)<input name="price" inputmode="decimal" required></label><label>Délai de livraison (jours)<input name="delivery" inputmode="numeric" required></label>' + check('fragile', 'Fragile') + check('norms', 'Électrique, jouet, cosmétique ou enfant') + check('sizes', 'Tailles') + '<button type="submit">Évaluer</button></form>'
      + (candidates.length ? '<div class="ecom-scroll"><table class="ecom-table"><thead><tr><th scope="col">Candidat</th><th scope="col">Vente</th><th scope="col">Marge / vente</th><th scope="col">Pub maximum par vente</th><th scope="col">À surveiller</th><th scope="col">Avis</th><th scope="col"></th></tr></thead><tbody>' + candidates.map(candidateLine).join('') + '</tbody></table></div>' : '')
      + '<p>L’avis juge les chiffres et les risques saisis, pas la demande : teste avec un petit budget.</p></section>';
    const context = {state, current: () => state, compute, today, num, save, render: () => render(), editable: editable(), shopProducts: tools.shopProducts || (async () => { throw new Error('Boutique indisponible.'); })};
    const field = (key, label) => '<label>' + label + '<input name="' + key + '" inputmode="decimal" value="' + String(fees[key]).replace('.', ',') + '" size="5"></label>';
    target.innerHTML = '<div class="ecommerce-workspace"><header class="ecom-head"><h1>Ventes</h1><div class="ecom-actions"><button type="button" data-ecom-export>Exporter (CSV)</button><button type="button" data-ecom-import>Importer</button><input type="file" accept=".csv,text/csv" data-ecom-file hidden><button type="button" data-ecom-stripe>Importer les ventes Stripe</button><input type="file" accept=".csv,text/csv" data-ecom-stripe-file hidden></div></header>'
      + '<section class="ecom-cards">' + tile(euro(total), 'Bénéfice réel, après frais et cotisations', total >= 0 ? 'good' : 'bad') + tile(euro(sum('ads')), 'Publicité dépensée') + tile(sum('ads') ? (revenue / sum('ads')).toFixed(1).replace('.', ',') + ' ×' : '—', 'Ventes pour 1 € de pub', sum('ads') && revenue < sum('ads') ? 'bad' : '') + tile(String(orders), 'Commandes') + tile(orders ? Math.round(refunds / orders * 100) + ' %' : '—', 'Remboursées', orders >= 5 && refunds / orders > REFUND_STOP ? 'bad' : '') + '</section>'
      + (total <= -fees.lossLimit ? '<p class="ecom-alert" role="alert">Tu as atteint ta limite de perte (' + euro(fees.lossLimit) + '). Arrête de dépenser tant que tu n’as pas compris pourquoi ça ne vend pas.</p>' : '')
      + todoPanel + ordersPanel + salesLedger.panels(context) + tiktokPanel + taxPanel
      + '<section class="ecom-panel"><h2>Bénéfice cumulé</h2>' + curve(daily(shown, fees)) + '</section>'
      + '<section class="ecom-panel"><h2>Ajouter un produit</h2><form class="ecom-form" data-ecom-form><label>Nom<input name="name" required maxlength="80"></label><label>Prix d’achat + livraison fournisseur (€)<input name="cost" inputmode="decimal" required></label><label>Prix de vente TTC (€)<input name="price" inputmode="decimal" required></label><button type="submit">Ajouter</button></form></section>'
      + '<section class="ecom-panel">' + (rows.length ? '<div class="ecom-sort"><label>Trier par <select data-ecom-sort><option value="profit">Bénéfice</option><option value="refunds">Taux de remboursement</option><option value="name">Nom</option></select></label><label>Période <select data-ecom-period><option value="0">Tout</option><option value="30">30 derniers jours</option><option value="7">7 derniers jours</option></select></label><small>Les + et − comptent pour aujourd’hui.</small></div><div class="ecom-scroll"><table class="ecom-table"><thead><tr><th scope="col">Produit</th><th scope="col">Achat</th><th scope="col">Vente</th><th scope="col">Marge / vente</th><th scope="col">Commandes</th><th scope="col">Remboursées</th><th scope="col">Pub</th><th scope="col">Rentable après</th><th scope="col">Bénéfice</th><th scope="col">Décision</th><th scope="col"></th></tr></thead><tbody>' + rows.map(line).join('') + '</tbody></table></div>' : '<h2>Aucun produit</h2><p>Ajoute tes 3 produits candidats ci-dessus. Règle : arrête un produit si plus de 1 commande sur 10 est remboursée, et ne dépasse pas ' + euro(fees.lossLimit) + ' de perte.</p>') + '</section>'
      + choosePanel
      + '<section class="ecom-panel"><h2>Frais et règles</h2><form class="ecom-form" data-ecom-fees>' + field('rate', 'Frais de paiement (%)') + field('fixed', 'Frais fixes par commande (€)') + field('cotis', 'Cotisations sur le chiffre d’affaires (%)') + field('vat', 'TVA incluse dans le prix (%)') + field('margin', 'Marge voulue (%)') + field('lossLimit', 'Limite de perte (€)') + field('goal', 'Objectif de bénéfice par mois (€)') + '</form>'
      + '<p>Micro-entreprise de vente de marchandises : cotisations 12,3 % du chiffre d’affaires, TVA 0 % en franchise. Un remboursement te coûte le prix d’achat et les frais de paiement.</p></section></div>';
    const box = target.firstElementChild, sortSelect = box.querySelector('[data-ecom-sort]');
    if (sortSelect) { sortSelect.value = sort; sortSelect.onchange = () => { sort = sortSelect.value; render(); }; }
    const periodSelect = box.querySelector('[data-ecom-period]');
    if (periodSelect) { periodSelect.value = String(period); periodSelect.onchange = () => { period = Number(periodSelect.value); render(); }; }
    box.querySelector('[data-ecom-form]').onsubmit = async event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget), name = String(form.get('name')).trim().slice(0, 80);
      if (!name) return;
      state.products.push({id: crypto.randomUUID(), name, cost: num(form.get('cost')), price: num(form.get('price')), days: {}});
      await save(); render();
    };
    box.querySelector('[data-ecom-order]').onsubmit = async event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget), name = String(form.get('name')).trim().slice(0, 80);
      if (!name) return;
      state.orders.push({id: crypto.randomUUID(), name, ref: String(form.get('ref')).trim().slice(0, 60), date: String(form.get('date')) || today(), status: 0});
      await save(); render();
    };
    box.querySelector('[data-ecom-account]').onsubmit = async event => {
      event.preventDefault();
      const typed = String(new FormData(event.currentTarget).get('account')).trim();
      if (typed && !handle(typed)) return appNotify('Nom de compte TikTok invalide.', {kind: 'error'});
      state.account = handle(typed);
      await save(); render();
    };
    box.querySelector('[data-ecom-video]').onsubmit = async event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget), title = String(form.get('title')).trim().slice(0, 100);
      if (!title) return;
      state.videos.push({id: crypto.randomUUID(), title, product: String(form.get('product')).slice(0, 80), date: String(form.get('date')) || today(), status: 0, views: 0, likes: 0, link: ''});
      state.videos = state.videos.slice(-500);
      await save(); render();
    };
    box.addEventListener('change', async event => {
      const input = event.target.closest('[data-video-field]'), video = state.videos.find(v => v.id === input?.closest('tr[data-video]')?.dataset.video);
      if (!video) return;
      const field = input.dataset.videoField;
      if (field === 'link') {
        if (input.value.trim() && !supplierURL(input.value)) return appNotify('L’adresse doit commencer par https://', {kind: 'error'});
        video.link = supplierURL(input.value);
      } else video[field] = Math.floor(num(input.value.replace(/\s/g, '')));
      await save(); render();
    });
    box.querySelector('[data-ecom-candidate]').onsubmit = async event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget), name = String(form.get('name')).trim().slice(0, 80);
      if (!name) return;
      state.candidates.push({id: crypto.randomUUID(), name, cost: num(form.get('cost')), price: num(form.get('price')), delivery: num(form.get('delivery')), fragile: form.has('fragile'), norms: form.has('norms'), sizes: form.has('sizes')});
      await save(); render();
    };
    box.querySelector('[data-ecom-fees]').onchange = async event => {
      const input = event.target.closest('input[name]');
      if (!input) return;
      state.fees[input.name] = num(input.value);
      await save(); render();
    };
    box.querySelector('[data-ecom-export]').onclick = () => {
      const url = URL.createObjectURL(new Blob([toCsv(state.products)], {type: 'text/csv;charset=utf-8'})), link = document.createElement('a');
      link.href = url; link.download = 'WolfGuard-ecommerce-' + today() + '.csv'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    const file = box.querySelector('[data-ecom-file]');
    box.querySelector('[data-ecom-import]').onclick = () => file.click();
    file.onchange = async () => {
      try {
        const imported = fromCsv(await file.files[0].text());
        if (!(await appConfirm('Remplacer les ' + state.products.length + ' produits actuels par les ' + imported.length + ' du fichier ?'))) return;
        state.products = imported; await save(); render();
      } catch (error) { appNotify(error.message || 'Fichier illisible.', {kind: 'error'}); }
    };
    const stripeFile = box.querySelector('[data-ecom-stripe-file]');
    box.querySelector('[data-ecom-stripe]').onclick = () => stripeFile.click();
    stripeFile.onchange = async () => {
      try {
        const result = fromStripe(await stripeFile.files[0].text(), state.products, state.receipts);
        state.products = result.products; state.receipts = result.receipts; state.orders = [...state.orders, ...result.todo].slice(-500); await save();
        appNotify(result.orders + ' vente(s) ajoutée(s), ' + result.refunds + ' remboursement(s)' + (result.unmatched ? ', ' + result.unmatched + ' ligne(s) sans produit du même nom' : '') + (result.foreign ? ', ' + result.foreign + ' paiement(s) dans une autre monnaie à noter à la main' : '') + '.', {kind: result.orders ? 'success' : 'info'});
        render();
      } catch (error) { appNotify(error.message || 'Fichier illisible.', {kind: 'error'}); }
      stripeFile.value = '';
    };
    box.onclick = async event => {
      const button = event.target.closest('[data-act]'), orderId = button?.closest('tr[data-order]')?.dataset.order, candidateId = button?.closest('tr[data-candidate]')?.dataset.candidate;
      const videoId = button?.closest('tr[data-video]')?.dataset.video;
      if (videoId) {
        const video = state.videos.find(v => v.id === videoId);
        if (!video) return;
        if (button.dataset.act === 'video-next') { video.status = Math.min(2, video.status + 1); if (video.status === 2) video.date = today(); }
        else if (await appConfirm('Retirer cette vidéo de la liste ?')) state.videos = state.videos.filter(v => v !== video);
        else return;
        await save(); return render();
      }
      if (orderId) {
        const order = state.orders.find(item => item.id === orderId);
        if (!order) return;
        if (button.dataset.act === 'message') { await copyText(salesLedger.parcelMessage(order)); return; }
        if (button.dataset.act === 'tracking') {
          const typed = await appPrompt('Numéro de suivi du colis « ' + order.name + ' »', order.tracking || '');
          if (typed === null || typed === undefined) return;
          const code = typed.replace(/\s/g, '');
          if (code && !salesLedger.trackingOK(code)) return appNotify('Numéro de suivi invalide.', {kind: 'error'});
          order.tracking = code; if (code) order.status = Math.max(2, order.status);
        } else if (button.dataset.act === 'next') order.status = Math.min(3, order.status + 1);
        else if (await appConfirm('Retirer cette commande de la liste ?')) state.orders = state.orders.filter(item => item !== order);
        else return;
        await save(); return render();
      }
      if (candidateId) {
        const c = state.candidates.find(item => item.id === candidateId);
        if (!c) return;
        if (button.dataset.act === 'follow') state.products.push({id: crypto.randomUUID(), name: c.name, cost: c.cost, price: c.price, days: {}});
        state.candidates = state.candidates.filter(item => item !== c);
        await save(); return render();
      }
      const p = state.products.find(item => item.id === button?.closest('tr[data-id]')?.dataset.id);
      if (!p) return;
      const act = button.dataset.act, day = (p.days[today()] ||= [0, 0, 0]), c = compute(p, state.fees);
      if (act === 'supplier') {
        const typed = await appPrompt('Adresse de la page fournisseur de « ' + p.name + ' » (https://…)', p.supplier || '');
        if (typed === null || typed === undefined) return;
        if (typed.trim() && !supplierURL(typed)) return appNotify('L’adresse doit commencer par https://', {kind: 'error'});
        p.supplier = supplierURL(typed);
        if (!day[0] && !day[1] && !day[2]) delete p.days[today()];
        await save(); return render();
      }
      if (act === 'delete') { if (!(await appConfirm('Supprimer « ' + p.name + ' » et tout son historique ?'))) return; state.products = state.products.filter(item => item !== p); }
      else if (act === 'ads') { const spent = num(await appPrompt('Pub dépensée aujourd’hui pour « ' + p.name + ' » (€)', '')); if (!spent) return; day[2] += spent; }
      else if (act.startsWith('orders')) { if (act.endsWith('+')) day[0]++; else if (day[0] > 0 && c.orders > c.refunds) day[0]--; else return; }
      else if (act.endsWith('+')) { if (c.refunds >= c.orders) return; day[1]++; }
      else if (day[1] > 0) day[1]--; else return;
      if (!day[0] && !day[1] && !day[2]) delete p.days[today()];
      await save(); render();
    };
    salesLedger.bind(box, context);
    if (!editable()) for (const control of box.querySelectorAll('button,input,select')) if (!control.matches('[data-ecom-export],[data-ecom-sort],[data-ecom-period],[data-led=csv],[data-led=pdf],[data-led=invoice-open],[data-led=copy-text]')) control.disabled = true;
  }
  return {render, tiktokStats, todo, handle, supplierURL, within, compute, assess, figures, waiting, daily, toCsv, fromCsv, fromStripe, DEFAULTS};
})();
