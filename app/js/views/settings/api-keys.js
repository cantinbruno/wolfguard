'use strict';

// Paramètres > Clés API: one encrypted place for the keys of each service, with the rights each one needs and its end
// date. Stored in the owner's settings (the server never sends them to another account), each key encrypted with the vault key.
window.workspaceApiKeys = (() => {
  const SETTING = 'api.keys', SOON = 14 * 864e5;
  const SERVICES = {
    github: ['GitHub', 'https://github.com/settings/personal-access-tokens', 'Site web, Boutique et GitHub', 'Contents, Actions et Pull requests en écriture, sur tes dépôts seulement'],
    cloudflare: ['Cloudflare', 'https://dash.cloudflare.com/profile/api-tokens', 'API, sauvegarde et mise en ligne de la boutique', 'Une clé par usage : « Workers Scripts : Edit » pour la boutique, « D1 : Edit » pour la sauvegarde, « Account Analytics : Read » pour les quotas'],
    stripe: ['Stripe', 'https://dashboard.stripe.com/apikeys', 'Paiements de la boutique', 'Clé restreinte : « Checkout Sessions » en écriture, rien d’autre'],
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
  const owner = () => typeof WolfGuardCloud === 'undefined' || WolfGuardCloud.isAdmin();

  async function paint(host, message = '') {
    const keys = await load();
    if (!host.isConnected) return;
    const button = (act, key, label, tone = '') => '<button type="button" class="settings-btn' + tone + '" data-key-act="' + act + '" data-id="' + esc(key.id) + '" aria-label="' + label + ' : ' + esc(key.name) + '">' + label + '</button>';
    const row = key => { const [tone, text] = expiry(key.until), [name, url, use] = service(key); return '<div class="settings-row api-key-row">' + settingsIcon('key-round') + '<div class="settings-row-copy"><div class="settings-row-title">' + esc(key.name) + ' <span class="api-key-state" data-tone="' + tone + '">' + text + '</span></div><div class="settings-row-desc">' + esc([name, use, 'enregistrée le ' + new Date(key.at).toLocaleDateString('fr-FR')].filter(Boolean).join(' · ')) + (url ? ' · <a href="' + url + '" target="_blank" rel="noopener noreferrer">Gérer chez ' + name + '</a>' : '') + '</div></div><div class="api-key-actions">' + button('copy', key, 'Copier') + button('replace', key, 'Remplacer') + button('delete', key, 'Supprimer') + '</div></div>'; };
    host.innerHTML = '<p role="status" class="settings-row-desc">' + esc(message) + '</p>'
      + (keys.length ? keys.map(row).join('') : '<p class="settings-row-desc">Aucune clé enregistrée.</p>')
      + '<h4 class="settings-group-title">Ajouter une clé</h4><form class="api-key-form" autocomplete="off"><label>Service<select name="service" class="settings-select">' + Object.entries(SERVICES).map(([id, [name]]) => '<option value="' + id + '">' + name + '</option>').join('') + '</select></label><label>Nom<input name="name" required maxlength="80" placeholder="Boutique, mise en ligne"></label><label>Clé<input name="key" type="password" required maxlength="4000" spellcheck="false" autocomplete="off"></label><label>Date de fin (facultatif)<input name="until" type="date"></label><button type="submit" class="settings-btn primary">Enregistrer</button></form><p class="settings-row-desc" data-key-rights></p>'
      + '<p class="settings-row-desc">Clés chiffrées, visibles par le propriétaire seulement. Remplacer une clé ici ne la change pas chez le service qui l’utilise : colle-la aussi dans les secrets GitHub ou Cloudflare concernés. Le jeton que WolfGuard utilise pour GitHub se règle dans l’onglet GitHub.</p>';
    const select = host.querySelector('select[name=service]'), rights = () => { const text = SERVICES[select.value][3]; host.querySelector('[data-key-rights]').textContent = text ? 'Droits à donner à cette clé : ' + text + '.' : ''; };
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
      host.addEventListener('click', event => { const button = event.target.closest('[data-key-act]'); if (button) run(act(host, button.dataset)); });
      host.addEventListener('submit', event => { event.preventDefault(); run(add(host, event.target)); });
    }
    await paint(host);
  }
  return {mount, expiry};
})();
