'use strict';

// Import of CSV exports (Bitwarden, KeePass, 1Password, Chrome, Edge, Firefox)
// into the open vault folder. The file is read in the browser only; every
// secret is encrypted before it is saved and nothing of the file is kept.
function openVaultImport() {
  modal('Importer des accès', `
    <p class="muted">Exporte tes mots de passe depuis Bitwarden, KeePass, 1Password, Chrome, Edge ou Firefox au format CSV (ou Bitwarden en JSON non chiffré, KeePass 2 en XML), puis choisis le fichier. Il est lu dans ton navigateur, chiffré à l’import et jamais conservé. <strong>Supprime ensuite le fichier exporté : il contient tes mots de passe en clair.</strong></p>
    <div class="field"><label for="vaultImportFile">Fichier exporté</label><input id="vaultImportFile" type="file" accept=".csv,.json,.xml,text/csv,text/plain,application/json,text/xml,image/*" multiple></div>
    <p class="muted">Google Authenticator : menu Transférer des comptes → Exporter, puis choisis ici la photo du ou des QR codes. Supprime la photo ensuite.</p><div></div>
    <div id="vaultImportPreview" class="muted" role="status" aria-live="polite"></div>
    <div class="actions"><button class="primary" id="vaultImportRun" disabled>Importer</button><button class="secondary" data-wg-click="closeModal()">Annuler</button></div>`);
  const key = state.vaultKey, folderId = normalFolder();
  let ready = [];
  const preview = $('#vaultImportPreview'), run = $('#vaultImportRun');
  $('#vaultImportFile').onchange = async event => {
    ready = [];
    run.disabled = true;
    const files = [...event.target.files].slice(0, 20), file = files[0];
    if (!file) { preview.textContent = ''; return; }
    if (files.every(entry => entry.type.startsWith('image/'))) {
      preview.textContent = 'Lecture du QR code…';
      try {
        const mapped = {entries: [], skipped: 0};
        for (const entry of files) {
          const text = await readQRImage(entry);
          if (!text) throw new Error('Aucun QR code trouvé dans « ' + entry.name + ' ». Reprends la photo de plus près.');
          const config = WolfGuardVaultTools.parseTotp(/^otpauth:/i.test(text) ? text : ''), found = config ? {entries: [{title: config.issuer || config.label || 'Code à usage unique', username: config.label.split(':').pop().trim(), password: '', url: '', notes: '', totp: text, folder: ''}], skipped: 0} : WolfGuardVaultTools.parseMigration(text);
          if (!found) throw new Error('Ce QR code n’est pas un export de Google Authenticator.');
          mapped.entries.push(...found.entries); mapped.skipped += found.skipped;
        }
        await prepare(mapped);
      } catch (error) { preview.textContent = error.message; }
      return;
    }
    if (file.size > 5 * 1024 * 1024) { preview.textContent = 'Fichier trop volumineux (5 Mo maximum).'; return; }
    preview.textContent = 'Lecture du fichier…';
    try {
      const mapped = WolfGuardVaultTools.mapCredentialRows(WolfGuardVaultTools.exportTable(await file.text()));
      if (!mapped.entries.length) { preview.textContent = 'Aucun accès reconnu. Vérifie que le fichier est un export avec les colonnes nom, identifiant et mot de passe.'; return; }
      await prepare(mapped);
    } catch (error) {
      preview.textContent = error.message || 'Lecture du fichier impossible.';
    }
  };
  async function prepare(mapped) {
      const existing = new Set();
      for (const item of await all('items')) {
        if (item.type !== 'vault' || item.deletedAt || item.secretsRestricted) continue;
        const data = await vaultData(item, false);
        existing.add(WolfGuardVaultTools.entryKey({title: item.title, username: data.username, url: data.url}));
      }
      let duplicates = 0, invalidTotp = 0;
      for (const entry of mapped.entries) {
        const identity = WolfGuardVaultTools.entryKey(entry);
        if (existing.has(identity)) { duplicates++; continue; }
        existing.add(identity);
        if (entry.totp && !WolfGuardVaultTools.parseTotp(entry.totp)) { entry.totp = ''; invalidTotp++; }
        ready.push(entry);
      }
      const list = ready.slice(0, 5).map(entry => '<li>' + esc(entry.title) + (entry.username ? ' · ' + esc(entry.username) : '') + '</li>').join('');
      preview.innerHTML = '<p><strong>' + ready.length + '</strong> accès prêts à importer'
        + (duplicates ? ', ' + duplicates + ' déjà présent' + (duplicates > 1 ? 's' : '') + ' (ignorés)' : '')
        + (mapped.skipped ? ', ' + mapped.skipped + ' ligne' + (mapped.skipped > 1 ? 's' : '') + ' sans identifiant ni mot de passe (ignorées)' : '')
        + (invalidTotp ? ', ' + invalidTotp + ' secret TOTP invalide (non importé)' : '') + '.</p>' + (list ? '<ul>' + list + (ready.length > 5 ? '<li>…</li>' : '') + '</ul>' : '');
      run.disabled = !ready.length;
  }
  run.onclick = async () => {
    if (!itemActionSessionValid(key) || !ready.length) return;
    run.disabled = true;
    $('#vaultImportFile').disabled = true;
    let done = 0;
    try {
      for (const entry of ready) {
        if (!itemActionSessionValid(key)) throw new Error('Session expirée : import interrompu.');
        await put('items', {
          id: uid(), type: 'vault', title: entry.title,
          vaultBlobEnc: await encSecret(JSON.stringify({username: entry.username, password: entry.password, url: entry.url, host: '', notes: entry.notes, totp: entry.totp, custom: []})),
          encryptionVersion: 2, tags: entry.folder ? [entry.folder] : [], folderId, favorite: false, createdAt: now(), updatedAt: now()
        });
        done++;
        if (done % 10 === 0 || done === ready.length) preview.textContent = 'Import en cours : ' + done + ' / ' + ready.length;
      }
      ready = [];
      closeModal();
      appNotify(done + ' accès importés. Supprime maintenant le fichier exporté.');
      await renderWorkspace();
    } catch (error) {
      preview.textContent = (error.message || 'Import interrompu.') + ' ' + done + ' accès déjà importés.';
      run.disabled = false;
      $('#vaultImportFile').disabled = false;
    }
  };
}

// Sites of the open vault that offer codes or security keys while their entry holds no code. The public list
// (2fa.directory) ships with the application: no site name leaves the browser.
async function openTwoFactorAudit() {
  const key = state.vaultKey;
  modal('Double authentification disponible', '<div id="twoFactorAudit" role="status">' + skeletonHTML('Comparaison de tes accès…', 4) + '</div>');
  const host = $('#twoFactorAudit');
  try {
    const list = await (await fetch('data/totp-sites.json')).json(), sites = new Set(list.sites), found = [];
    for (const item of await all('items')) {
      if (item.type !== 'vault' || isDeleted(item) || item.secretsRestricted) continue;
      const data = await vaultData(item, false);
      if (data.locked || data.totp || !data.url) continue;
      let name = ''; try { name = new URL(/^[a-z]+:\/\//i.test(data.url) ? data.url : 'https://' + data.url).hostname.toLowerCase(); } catch { continue; }
      for (let part = name; part.includes('.'); part = part.slice(part.indexOf('.') + 1)) if (sites.has(part)) { found.push({id: item.id, title: item.title || part, username: data.username, site: part}); break; }
    }
    if (!host.isConnected || !itemActionSessionValid(key)) return;
    host.innerHTML = found.length ? '<p>' + found.length + ' accès sans code enregistré ici, sur des sites qui proposent la double authentification. Si tu utilises déjà une autre application, rien à faire.</p><ul class="threat-results">' + found.map(row => '<li class="threat-item"><strong>' + esc(row.title) + '</strong><span>' + esc([row.username, row.site].filter(Boolean).join(' · ')) + ' <a href="https://2fa.directory/fr/?q=' + encodeURIComponent(row.site) + '" target="_blank" rel="noopener noreferrer">Comment l’activer ↗</a></span></li>').join('') + '</ul><p class="muted">Liste 2fa.directory du ' + new Date(list.date).toLocaleDateString('fr-FR') + '.</p>' : '<p>Aucun accès concerné.</p>';
  } catch (error) { if (host.isConnected) host.textContent = error.message || 'Comparaison impossible.'; }
}
