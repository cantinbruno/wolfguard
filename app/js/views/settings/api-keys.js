'use strict';

// Paramètres > Clés API: every key in use, wherever it lives. Those of the GitHub repositories and of the API are listed by
// name only (neither service gives a value back). Those added here are stored in the owner's settings (never sent to
// another account), each one encrypted with the vault key.
window.workspaceApiKeys = (() => {
  const SETTING = 'api.keys', SOON = 14 * 864e5;
  const SERVICES = {
    github: ['GitHub', 'https://github.com/settings/personal-access-tokens', 'Site web, Boutique et GitHub', 'Contents, Actions et Pull requests en écriture, sur tes dépôts seulement'],
    cloudflare: ['Cloudflare', 'https://dash.cloudflare.com/profile/api-tokens', 'API, sauvegarde et mise en ligne de la boutique', 'Une clé par usage : « Workers Scripts : Edit » pour la boutique, « D1 : Edit » pour la sauvegarde, « Account Analytics : Read » pour les quotas'],
    stripe: ['Stripe', 'https://dashboard.stripe.com/apikeys', 'Paiements de la boutique, codes promo', 'Une clé restreinte par usage : « Checkout Sessions » en écriture pour la boutique ; « Coupons » et « Promotion Codes » en écriture pour les codes promo'],
    cj: ['CJdropshipping', 'https://www.cjdropshipping.com/', 'Recherche de produits et de prix', 'Aucun réglage possible : cette clé peut aussi commander, ne la partage pas'],
    ovh: ['OVH', 'https://api.ovh.com/console/', 'Domaine et zone DNS', '« /domain/zone/ » seulement'],
    other: ['Autre', '', '', '']
  };
  const service = key => SERVICES[key.service] || SERVICES.other;
  // Pure. End of validity: nothing to say, soon over or over.
  function expiry(until, now = Date.now()) {
    if (!until) return ['', 'sans date de fin'];
    const left = Date.parse(until + 'T23:59:59') - now, day = new Date(until + 'T12:00:00').toLocaleDateString('fr-FR');
    return left < 0 ? ['bad', 'expirée le ' + day] : left < SOON ? ['warn', 'expire le ' + day] : ['good', 'valable jusqu’au ' + day];
  }
  // Read from the database, not from the settings cache: it is still the previous list right after a save.
  const load = async () => ((await get('settings', SETTING))?.value?.keys || []).filter(key => key && typeof key.id === 'string' && key.enc);
  const SHOP = 'cantinbruno/boutique', APP = 'cantinbruno/wolfguard', WORKER = 'https://dash.cloudflare.com/?to=/:account/workers/services/view/wolfguard-api/production/settings';
  // Keys the project needs: [service, name, what for, where]. Keep it up to date when a key is added or dropped.
  const EXPECTED = [
    ['stripe', 'STRIPE_SECRET_KEY', 'Paiements de la boutique', SHOP], ['stripe', 'STRIPE_PUBLISHABLE_KEY', 'Formulaire de paiement', SHOP],
    ['cloudflare', 'CLOUDFLARE_API_TOKEN', 'Mise en ligne de la boutique', SHOP], ['cloudflare', 'CLOUDFLARE_API_TOKEN', 'Sauvegarde du mercredi', APP],
    ['other', 'BACKUP_PASSPHRASE', 'Mot de passe de cette sauvegarde', APP],
    ['cloudflare', 'CF_ANALYTICS_TOKEN', 'Quotas dans État du service', 'analytics'], ['ovh', 'OVH (3 clés)', 'Domaine et zone DNS', 'ovh']
  ];
  const NOT_KEYS = ['CLOUDFLARE_ACCOUNT_ID', 'D1_DATABASE_ID', 'BOUTIQUE_IDENTITE'];
  const STATES = {missing: ['bad', 'Manquante'], refused: ['bad', 'Refusée'], unknown: ['warn', 'À vérifier'], ok: ['good', 'En place'], outside: ['', 'Hors WolfGuard']};
  const day = value => value ? new Date(value).toLocaleDateString('fr-FR') : '—';
  // Pure. One line per key: what the project expects, what was found in the repositories, and what is stored here.
  function inventory(github, worker, saved) {
    const rows = [{service: 'github', name: 'Jeton WolfGuard', use: 'Site web, Boutique et GitHub', where: 'WolfGuard', state: github?.token || 'unknown', token: true}];
    const secrets = repo => github?.repos?.[repo], page = repo => 'https://github.com/' + repo + '/settings/secrets/actions';
    for (const [service, name, use, place] of EXPECTED) {
      if (!place.includes('/')) { rows.push({service, name, use, where: 'API WolfGuard', state: worker ? worker[place] ? 'ok' : 'missing' : 'unknown', url: WORKER}); continue; }
      const found = secrets(place)?.find(secret => secret.name === name);
      rows.push({service, name, use, where: 'Dépôt ' + place.split('/')[1], state: !secrets(place) ? 'unknown' : found ? 'ok' : 'missing', at: found?.updated_at, url: page(place)});
    }
    for (const repo of [SHOP, APP]) for (const secret of secrets(repo) || []) if (!NOT_KEYS.includes(secret.name) && !EXPECTED.some(([, name, , place]) => name === secret.name && place === repo)) rows.push({service: 'other', name: secret.name, use: 'Ajoutée dans GitHub', where: 'Dépôt ' + repo.split('/')[1], state: 'ok', at: secret.updated_at, url: page(repo)});
    if (!saved.some(key => key.service === 'cj')) rows.push({service: 'cj', name: 'CJdropshipping', use: 'Recherche de produits', where: 'Ton PC', state: 'outside'});
    for (const key of saved) rows.push({service: key.service, name: key.name, use: service(key)[2], where: 'WolfGuard', state: {bad: 'expired', warn: 'soon'}[expiry(key.until)[0]] || 'ok', at: key.at, key});
    const order = ['missing', 'refused', 'expired', 'soon', 'unknown', 'ok', 'outside'];
    return rows.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
  }
  const owner = () => typeof WolfGuardCloud === 'undefined' || WolfGuardCloud.isAdmin();

  let found = {}, note = '';
  // message null: a background refresh, which keeps the current message and the form being filled in.
  async function paint(host, message = '') {
    const saved = await load();
    if (!host.isConnected) return;
    if (message !== null) note = message;
    const previous = message === null ? host.querySelector('.api-key-form') : null;
    const rows = inventory(found.github, found.worker, saved), count = (...states) => rows.filter(row => states.includes(row.state)).length;
    const button = (act, key, label) => '<button type="button" class="settings-btn" data-key-act="' + act + '" data-id="' + esc(key.id) + '" aria-label="' + label + ' : ' + esc(key.name) + '">' + label + '</button>';
    const link = row => '<a class="settings-btn" href="' + esc(row.url) + '" target="_blank" rel="noopener noreferrer" aria-label="' + (row.state === 'missing' ? 'Ajouter' : 'Remplacer') + ' : ' + esc(row.name) + '">' + (row.state === 'missing' ? 'Ajouter' : 'Remplacer') + ' ↗</a>';
    const line = row => {
      const [name, url] = service(row), [tone, text] = row.key?.until ? expiry(row.key.until) : !found.done && row.state === 'unknown' ? ['', 'Vérification…'] : STATES[row.state];
      return '<tr class="api-key-row' + (row.key ? ' api-key-saved' : '') + '"><td><div class="api-key-name"><span class="api-key-logo" data-service="' + esc(row.service) + '" aria-hidden="true">' + esc(name.slice(0, row.service === 'cj' ? 2 : 1)) + '</span><div><strong>' + esc(row.name) + '</strong><small>' + esc(row.use || name) + (url ? ' · <a href="' + url + '" target="_blank" rel="noopener noreferrer">gérer chez ' + name + '</a>' : '') + '</small></div></div></td><td data-label="Où elle est">' + esc(row.where) + '</td><td data-label="Modifiée">' + day(row.at) + '</td><td><span class="api-key-state" data-tone="' + tone + '">' + text + '</span></td><td><div class="api-key-actions">'
        + (row.key ? button('copy', row.key, 'Copier') + button('replace', row.key, 'Remplacer') + button('delete', row.key, 'Supprimer') : row.token ? '<button type="button" class="settings-btn" data-key-act="token">' + (row.state === 'missing' ? 'Ajouter' : 'Remplacer') + '</button>' : row.url ? link(row) : '') + '</div></td></tr>';
    };
    const blind = found.done && found.github?.token === 'ok' && Object.values(found.github.repos).includes(null);
    host.innerHTML = '<div class="hub-bar"><p role="status" class="settings-row-desc">' + esc(note || 'Toutes les clés du projet, là où elles servent.') + '</p><button type="button" class="settings-btn primary" data-key-act="add">Ajouter une clé</button></div>'
      + '<form class="api-key-form" autocomplete="off" hidden><label>Service<select name="service" class="settings-select">' + Object.entries(SERVICES).map(([id, [name]]) => '<option value="' + id + '">' + name + '</option>').join('') + '</select></label><label>Nom<input name="name" required maxlength="80" placeholder="Boutique, mise en ligne"></label><label>Clé<input name="key" type="password" required maxlength="4000" spellcheck="false" autocomplete="off"></label><label>Date de fin (facultatif)<input name="until" type="date"></label><button type="submit" class="settings-btn primary">Enregistrer</button><p class="settings-row-desc" data-key-rights></p></form>'
      + '<div class="hub-tiles api-key-tiles">' + [[rows.length, 'clés', ''], [count('ok'), 'en place', 'good'], [count('missing', 'refused', 'expired'), 'à régler', 'bad'], [count('soon'), 'expirent bientôt', 'warn']].map(([value, label, tone]) => '<div><b data-tone="' + (value ? tone : '') + '">' + value + '</b><small>' + label + '</small></div>').join('') + '</div>'
      + (blind ? '<p class="settings-row-desc api-key-blind">Ton jeton GitHub ne peut pas lire la liste des secrets : les clés des dépôts restent « À vérifier ». Remplace-le par un jeton qui a aussi le droit « Secrets » en lecture.</p>' : '')
      + '<table class="api-key-table"><thead><tr><th>Clé</th><th>Où elle est</th><th>Modifiée</th><th>État</th><th></th></tr></thead><tbody>' + rows.map(line).join('') + '</tbody></table>'
      + '<p class="settings-row-desc">« Ajouter une clé » la garde chiffrée ici, visible par toi seul ; elle ne la change pas chez le service qui l’utilise. Les clés des dépôts et de l’API se remplacent sur leur propre page : leur valeur n’est jamais relisible.</p>';
    if (previous) host.querySelector('.api-key-form').replaceWith(previous);
    const form = host.querySelector('.api-key-form'), select = form.querySelector('select'), rights = () => { const text = service({service: select.value})[3]; form.querySelector('[data-key-rights]').textContent = text ? 'Droits à donner à cette clé : ' + text + '.' : ''; };
    select.onchange = rights; rights();
  }

  async function add(host, form) {
    const data = new FormData(form), text = name => String(data.get(name) || '').trim();
    if (!text('name') || !text('key')) return;
    const enc = await encSecret(text('key'));
    await setSetting(SETTING, {keys: [...await load(), {id: crypto.randomUUID(), service: text('service'), name: text('name').slice(0, 80), until: text('until'), at: Date.now(), enc}]});
    await paint(host, 'Clé enregistrée.');
  }
  async function act(host, {keyAct, id}) {
    const key = (await load()).find(entry => entry.id === id);
    if (!key) return paint(host);
    if (keyAct === 'copy') { const done = await copySecret(await decSecret(key.enc)); return paint(host, done === false ? 'Copie impossible.' : 'Clé copiée.'); }
    let next = null;
    if (keyAct === 'replace') {
      const value = String(await appPrompt('Nouvelle clé pour « ' + key.name + ' »', '', {title: 'Remplacer la clé', inputType: 'password', confirmLabel: 'Suivant'}) || '').trim();
      if (!value) return;
      const until = await appPrompt('Date de fin (AAAA-MM-JJ), vide s’il n’y en a pas', '', {title: 'Remplacer la clé', confirmLabel: 'Remplacer'});
      if (until === null) return;
      if (until.trim() && Number.isNaN(Date.parse(until.trim() + 'T12:00:00'))) return paint(host, 'Date invalide : écris AAAA-MM-JJ.');
      next = {...key, enc: await encSecret(value), until: until.trim(), at: Date.now()};
    } else if (!await appConfirm('Supprimer « ' + key.name + ' » de WolfGuard ? La clé reste active chez ' + service(key)[0] + ' tant que tu ne l’y supprimes pas.', {title: 'Supprimer la clé', confirmLabel: 'Supprimer', danger: true})) return;
    await setSetting(SETTING, {keys: (await load()).flatMap(entry => entry.id !== id ? [entry] : next ? [next] : [])});
    await paint(host, next ? 'Clé remplacée.' : 'Clé supprimée.');
  }
  async function mount(host) {
    if (!owner()) return;
    if (!host.dataset.bound) {
      host.dataset.bound = '1';
      const run = work => work.catch(error => paint(host, error.message));
      host.addEventListener('click', event => {
        const button = event.target.closest('[data-key-act]'); if (!button) return;
        if (button.dataset.keyAct === 'add') { host.querySelector('.api-key-form').hidden = false; host.querySelector('.api-key-form select').focus(); }
        else if (button.dataset.keyAct === 'token') { document.querySelector('#settingsGithub').dataset.token = '1'; setSettingsTab('github', true); }
        else run(act(host, button.dataset));
      });
      host.addEventListener('submit', event => { event.preventDefault(); run(add(host, event.target)); });
    }
    found = {}; await paint(host);
    // Shown at once from what is known here; GitHub and the API then complete the list.
    const [github, worker] = await Promise.all([window.websiteWorkspace ? websiteWorkspace.repoSecrets([SHOP, APP]).catch(() => null) : null, typeof WolfGuardCloud !== 'undefined' && WolfGuardCloud.enabled ? WolfGuardCloud.agentRequest('service/usage').then(data => data.keys, () => null) : null]);
    if (host.isConnected && !host.closest('.hidden')) { found = {github, worker, done: true}; await paint(host, null); }
  }
  return {mount, expiry, inventory};
})();
