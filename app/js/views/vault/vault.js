'use strict';

/* V3.3.4 - Restored helpers */
const emptyVaultData = () => ({kind: 'login', username: '', password: '', url: '', host: '', notes: '', totp: '', custom: []});
// Entry types only rename and hide fields: every type keeps the same encrypted record.
const VAULT_KINDS = {
  login: {label: 'Accès'},
  wifi: {label: 'Wi-Fi', names: {username: 'Nom du réseau (SSID)', password: 'Clé Wi-Fi'}, hide: ['url', 'host', 'totp']},
  licence: {label: 'Licence logicielle', names: {username: 'Titulaire ou compte', password: 'Clé de licence', url: 'Site de l’éditeur'}, hide: ['host', 'totp']},
  server: {label: 'Serveur', names: {username: 'Utilisateur', host: 'Adresse du serveur', url: 'Console d’administration'}},
  note: {label: 'Note sécurisée', hide: ['username', 'password', 'url', 'host', 'totp']}
};
const VAULT_FIELD_NAMES = {username: 'Identifiant', password: 'Mot de passe', url: 'URL', host: 'IP / Hostname', totp: 'Code à usage unique (TOTP)'};
const vaultKind = kind => VAULT_KINDS[kind] ? kind : 'login';
const vaultFieldName = (kind, field) => VAULT_KINDS[vaultKind(kind)].names?.[field] || VAULT_FIELD_NAMES[field];
const vaultFieldHidden = (kind, field) => !!VAULT_KINDS[vaultKind(kind)].hide?.includes(field);
// Standard Wi-Fi QR payload read by phone cameras: special characters are escaped with a backslash.
const wifiQRText = (ssid, key) => { const q = value => String(value).replace(/([\\;,:"])/g, '\\$1'); return 'WIFI:T:' + (key ? 'WPA' : 'nopass') + ';S:' + q(ssid) + ';' + (key ? 'P:' + q(key) + ';' : '') + ';'; };
function qrSVG(text, label) {
  const qr = qrcodegen.QrCode.encodeText(text, qrcodegen.QrCode.Ecc.MEDIUM), border = 4, size = qr.size + border * 2;
  let path = '';
  for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) if (qr.getModule(x, y)) path += 'M' + (x + border) + ' ' + (y + border) + 'h1v1h-1z';
  return '<svg viewBox="0 0 ' + size + ' ' + size + '" role="img" aria-label="' + esc(label) + '"><rect width="100%" height="100%" fill="#fff"/><path d="' + path + '" fill="#000"/></svg>';
}
function openWifiQR(ssid, key) {
  modal('QR code Wi-Fi', '<div class="wifi-qr-card">' + qrSVG(wifiQRText(ssid, key), 'QR code du réseau ' + ssid) + '<strong>' + esc(ssid) + '</strong><span>Scanner avec l’appareil photo du téléphone pour se connecter.</span></div><div class="actions"><button class="primary" id="wifiQRPrint">Imprimer</button><button class="secondary" data-wg-click="closeModal()">Fermer</button></div>');
  $('#wifiQRPrint').onclick = () => {
    document.documentElement.classList.add('wg-print-modal');
    addEventListener('afterprint', () => document.documentElement.classList.remove('wg-print-modal'), {once: true});
    print();
  };
}
async function vaultData(item, autoMigrate = true) {
  if (item?.secretsRestricted || !item) return emptyVaultData();
  if (item.vaultBlobEnc) {
    try {
      const parsed = JSON.parse(await decSecret(item.vaultBlobEnc));
      // Secrets sealed end to end stay empty until the owner types the vault phrase.
      const secret = parsed.e2e ? await vaultE2EOpen(parsed.e2e) : parsed;
      return {
        kind: vaultKind(parsed.kind),
        username: parsed.username || '',
        password: secret?.password || '',
        url: parsed.url || '',
        host: parsed.host || '',
        notes: secret?.notes || '',
        totp: secret?.totp || '',
        custom: Array.isArray(secret?.custom) ? secret.custom : [],
        e2e: parsed.e2e || null,
        locked: !!parsed.e2e && !secret
      };
    } catch (e) {
      console.warn('Lecture coffre chiffré impossible', e);
      return emptyVaultData();
    }
  }
  let password = '';
  try {
    password = await decSecret(item.passwordEnc)
  } catch {}
  const data = {
    kind: 'login',
    username: item.username || '',
    password,
    url: item.url || '',
    host: item.host || '',
    notes: item.notes || '',
    totp: '',
    custom: Array.isArray(item.custom) ? item.custom : []
  };
  if (autoMigrate && item.type === 'vault') {
    try {
      item.vaultBlobEnc = await encSecret(JSON.stringify(data));
      item.encryptionVersion = 2;
      delete item.username;
      delete item.passwordEnc;
      delete item.url;
      delete item.host;
      delete item.notes;
      delete item.custom;
      await put('items', item);
    } catch (e) {
      console.warn('Migration coffre ignorée', e)
    }
  }
  return data;
}

function generatePassword(opts = {}) {
  const length = Math.max(8, Math.min(128, Number(opts.length) || 24));
  const sets = [];
  if (opts.lower !== false) sets.push('abcdefghijkmnopqrstuvwxyz');
  if (opts.upper !== false) sets.push('ABCDEFGHJKLMNPQRSTUVWXYZ');
  if (opts.numbers !== false) sets.push('23456789');
  if (opts.symbols !== false) sets.push('!@#$%&*+-_=?.');
  if (!sets.length) sets.push('abcdefghijkmnopqrstuvwxyz');
  const all = sets.join('');
  const arr = new Uint32Array(length);
  crypto.getRandomValues(arr);
  return [...arr].map(n => all[n % all.length]).join('');
}

function openPasswordGenerator() {
  modal('Générateur de mot de passe', `
    <div class="field"><label>Longueur</label><input id="pgLen" type="number" min="8" max="128" value="24"></div>
    <div class="generator-options">
      <label><input id="pgLower" type="checkbox" checked> Minuscules</label>
      <label><input id="pgUpper" type="checkbox" checked> Majuscules</label>
      <label><input id="pgNum" type="checkbox" checked> Chiffres</label>
      <label><input id="pgSym" type="checkbox" checked> Symboles</label>
    </div>
    <div class="generated-password"><code id="pgOut"></code><button class="secondary" id="pgRegen">↻</button></div>
    <div class="actions"><button class="primary" id="pgUse">Utiliser</button><button class="secondary" id="pgCopy">Copier</button><button class="secondary" data-wg-click="closeModal()">Annuler</button></div>`);
  const regen = () => $('#pgOut').textContent = generatePassword({
    length: $('#pgLen').value,
    lower: $('#pgLower').checked,
    upper: $('#pgUpper').checked,
    numbers: $('#pgNum').checked,
    symbols: $('#pgSym').checked
  });
  $('#pgRegen').onclick = regen;
  $('#pgLen').oninput = regen;
  ['pgLower', 'pgUpper', 'pgNum', 'pgSym'].forEach(id => $('#' + id).onchange = regen);
  regen();
  $('#pgCopy').onclick = () => copySecret($('#pgOut').textContent);
  $('#pgUse').onclick = () => {
    const f = $('#fPass');
    if (f) { f.value = $('#pgOut').textContent; f.dispatchEvent(new Event('input', {bubbles:true})); }
    closeModal()
  };
}

function vaultCatalogItemHTML(entry) {
  return '<div class="workspace-item-heading"><span class="workspace-item-icon catalog-vault-icon" aria-hidden="true">' + workspaceSectionIcon('vault') + '</span><div class="catalog-vault-title"><div class="catalog-vault-name"><button type="button" class="workspace-item-title">' + esc(entry.item.title || 'Sans titre') + '</button></div>' + workspaceCatalogDateHTML(entry.item) + '</div></div>';
}
async function renderVaultWorkspace({isCurrent=()=>true}={}) {
  const home=window.WolfGuardAccess?.personalVaultHome();
  if(home){const folders=await all('folders');if(!isCurrent())return false;const selected=folders.find(row=>row.id===state.folder);if(!selected||!WolfGuardPermissions.isInPersonalVault(WolfGuardCloud.currentUser(),selected,'folders',folders))state.folder=home.id;}
  if (await renderUnifiedExplorer('',isCurrent) === false || !isCurrent()) return false;
  if (state.item) {
    const item = await readForDisplay('items', state.item);
    if (!isCurrent()) return false;
    if (item) await renderVaultDetail(item,isCurrent);
  } else {
    await renderVaultCatalog(isCurrent);
  }
}
async function renderVaultDetail(item, isCurrent=()=>true) {
  if (!item || !isCurrent()) return;
  if(item.secretsRestricted){$('#detailHost').innerHTML='<div class="vault-view"><div class="detail-head"><div class="detail-title"><h2>'+esc(item.title||'Sans titre')+'</h2></div><div class="detail-actions">'+itemActionsHTML(item)+'</div></div><div class="vault-view-body"><p class="access-help">Vous pouvez consulter cette fiche. Le déchiffrement de ses secrets ne fait pas partie de vos droits.</p></div></div>';return;}
  if (state.mode === 'edit') return renderVaultEdit(item,isCurrent);
  const key = state.vaultKey;
  const d = await vaultData(item, true);
  if (!isCurrent()) return false;
  if (d.locked) {
    $('#detailHost').innerHTML = '<div class="vault-view"><div class="detail-head"><div class="detail-title"><h2>' + esc(item.title || 'Sans titre') + '</h2><div class="muted">' + esc(d.username || 'Aucun identifiant') + '</div></div><div class="detail-actions">' + itemActionsHTML(item) + '</div></div><div class="vault-view-body"><div class="info-box vault-e2e-panel"><div class="label">Protégé de bout en bout</div><div class="value secret-line"><span>Le mot de passe, le code TOTP, les notes et les champs personnalisés ne s’ouvrent qu’avec la phrase du coffre.</span><button type="button" id="unlockE2E" class="primary">Déverrouiller</button></div></div></div></div>';
    $('#unlockE2E').onclick = async () => { if (itemActionSessionValid(key) && await vaultE2EUnlock(d.e2e) && isCurrent()) await renderWorkspace(); };
    return;
  }
  const password = String(d.password || '');
  // A hidden field still shows when an older entry already filled it.
  const shown = field => !vaultFieldHidden(d.kind, field) || !!d[field];
  const crumb = await breadcrumbHTML(item);
  if (!isCurrent() || !itemActionSessionValid(key)) return;
  $('#detailHost').innerHTML = `
    <div class="vault-view">
      <div class="detail-head">
        <div class="detail-title">${crumb}<h2>${esc(item.title||'Sans titre')}</h2><div class="muted">${esc(VAULT_KINDS[d.kind].label+(d.username?' · '+d.username:''))}</div></div>
        <div class="detail-actions">${itemActionsHTML(item)}</div>
      </div>
      <div class="vault-view-body"><div class="info-box"><div class="label">Nom</div><div class="value secret-line"><span>${esc(item.title||'Sans titre')}</span><button type="button" id="copyVaultTitle" class="ghost" aria-label="Copier le nom">Copier</button></div></div>
        ${shown('username')?`<div class="info-box"><div class="label">${vaultFieldName(d.kind,'username')}</div><div class="value secret-line"><span>${esc(d.username||'—')}</span>${d.username?'<button type="button" id="copyUsername" class="ghost" aria-label="Copier l’identifiant">Copier</button>':''}</div></div>`:''}
        <div class="info-box"${shown('password')?'':' hidden'}><div class="label">${vaultFieldName(d.kind,'password')}</div><div class="value secret-line"><span id="passMask" class="secret-mask">${password?'••••••••••••':'Aucun mot de passe'}</span><button type="button" id="showPassword" class="ghost" aria-label="Afficher le mot de passe" aria-controls="passMask" aria-pressed="false" ${password?'':'disabled'}>Afficher</button><button type="button" id="copyPassword" class="ghost" aria-label="Copier le mot de passe" ${password?'':'disabled'}>Copier</button>${d.kind==='wifi'&&d.username?'<button type="button" id="wifiQR" class="ghost">QR code</button>':''}</div></div>
        ${password&&d.kind!=='licence'?'<div class="info-box password-health"><div class="label">Robustesse</div><div class="value"><div class="strength-meter" id="strengthMeter" data-score="0"><span></span></div><div class="health-line"><span id="strengthText"></span><button type="button" id="checkPwned" class="ghost" title="Seuls 5 caractères d’une empreinte du mot de passe sont envoyés à haveibeenpwned.com, jamais le mot de passe.">Vérifier les fuites</button></div><div class="health-line" id="pwnedText" role="status" aria-live="polite"></div></div></div>':''}
        ${d.totp?'<div class="info-box"><div class="label">Code à usage unique (TOTP)</div><div class="value secret-line"><span id="totpCode" class="totp-code" aria-label="Code TOTP actuel">••• •••</span><span id="totpTimer" class="muted"></span><button type="button" id="copyTotp" class="ghost" aria-label="Copier le code TOTP">Copier</button></div></div>':''}
        ${shown('url')?`<div class="info-box"><div class="label">${vaultFieldName(d.kind,'url')}</div><div class="value secret-line"><span>${esc(d.url||'—')}</span>${d.url?'<button type="button" id="copyUrl" class="ghost" aria-label="Copier l’URL">Copier</button>':''}</div></div>`:''}
        ${shown('host')?`<div class="info-box"><div class="label">${vaultFieldName(d.kind,'host')}</div><div class="value secret-line"><span>${esc(d.host||'—')}</span>${d.host?'<button type="button" id="copyHost" class="ghost" aria-label="Copier l’hôte">Copier</button>':''}</div></div>`:''}
        ${(d.custom||[]).length?`<div class="custom-grid">${d.custom.map(c=>`<div class="info-box"><div class="label">${esc(c.k||'Champ')}</div><div class="value">${esc(c.v||'—')}</div></div>`).join('')}</div>`:''}
        ${typeof WolfGuardCloud!=='undefined'&&WolfGuardCloud.enabled&&WolfGuardCloud.hasSession()?'<div class="info-box"><div class="label">Partage</div><div class="value secret-line"><span>Lien chiffré à usage unique, sans compte pour le destinataire.</span><button type="button" id="shareVault" class="ghost">Créer un lien…</button></div></div>':''}
        <div class="info-box vault-notes"><div class="label">Notes</div><div class="value">${esc(d.notes||'Aucune note.')}</div></div>
      </div>
    </div>`;
  const mask = $('#passMask'),
    show = $('#showPassword');
  let revealed = false;
  let revealTimer=null;
  const conceal=()=>{
    clearTimeout(revealTimer);revealTimer=null;revealed=false;
    mask.textContent=password?'••••••••••••':'Aucun mot de passe';
    show.textContent='Afficher';show.setAttribute('aria-label','Afficher le mot de passe');show.setAttribute('aria-pressed','false');
  };
  // Leaving the window (another app, screen share) hides the password again.
  const away=()=>{if(!mask.isConnected)return window.removeEventListener('blur',away);if(revealed)conceal();};
  window.addEventListener('blur',away);
  show.addEventListener('click', () => {
    if(!itemActionSessionValid(key))return;
    clearTimeout(revealTimer);
    revealed = !revealed;
    mask.textContent = revealed ? password : '••••••••••••';
    show.textContent = revealed ? 'Masquer' : 'Afficher';
    show.setAttribute('aria-label', revealed ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
    show.setAttribute('aria-pressed', String(revealed));
    if(revealed)revealTimer=setTimeout(conceal,15000);
  });
  const bindCopy = (button, value) => {
    if (!button) return;
    let feedbackTimer;
    button.addEventListener('click', async () => {
      if(!itemActionSessionValid(key))return;
      const copied = await copySecret(value);
      if (!button.isConnected) return;
      if (!copied) {
        appNotify('Impossible de copier dans le presse-papiers.', {kind: 'error'});
        return
      }
      clearTimeout(feedbackTimer);
      button.textContent = 'Copié';
      feedbackTimer = setTimeout(() => {
        button.textContent = 'Copier'
      }, 1800);
    });
  };
  bindCopy($('#copyVaultTitle'), item.title);
  bindCopy($('#copyHost'), d.host);
  bindCopy($('#copyUsername'), d.username);
  bindCopy($('#copyPassword'), password);
  bindCopy($('#copyUrl'), d.url);
  wireVaultHealth(item, password, d.totp, key);
  $('#wifiQR')?.addEventListener('click', () => { if (itemActionSessionValid(key)) openWifiQR(d.username, password); });
  $('#shareVault')?.addEventListener('click', () => { if (itemActionSessionValid(key)) openVaultShare(item.id); });
}

async function renderVaultEdit(item, isCurrent=()=>true) {
  const key = state.vaultKey;
  const folders = await foldersForSection('vault');
  if (!isCurrent()) return false;
  let d = await vaultData(item, true);
  if (!isCurrent()) return false;
  // Editing locked secrets would save them empty: open them first.
  if (d.locked) {
    if (!await vaultE2EUnlock(d.e2e) || !isCurrent()) { state.mode = 'view'; return renderWorkspace(); }
    d = await vaultData(item, true);
    if (!isCurrent() || d.locked) return false;
  }
  const crumb = await breadcrumbHTML(item);
  if (!isCurrent() || !itemActionSessionValid(key)) return;
  $('#detailHost').innerHTML = `
    <div class="vault-edit">
      <div class="edit-banner" style="margin:14px 20px 0"><div>${crumb}<b>Modification de l'accès</b><div class="muted" style="font-size:12px">Tous les champs sensibles de cette fiche sont chiffrés ensemble.</div></div><button class="secondary" data-wg-click="setMode('view')">Annuler</button></div>
      <div class="vault-edit-body">
        <div class="field"><label>Nom</label><input id="fTitle" value="${esc(item.title)}"></div>
        <div class="field"><label>Dossier</label><select id="fFolder"><option value="">Racine</option>${folderSelectOptions(folders,item.folderId)}</select></div>
        <div class="field"><label for="fKind">Type</label><select id="fKind">${Object.entries(VAULT_KINDS).map(([id,kind])=>'<option value="'+id+'"'+(id===d.kind?' selected':'')+'>'+kind.label+'</option>').join('')}</select></div>
        <div class="field" data-vf="username"><label>Identifiant</label><input id="fUser" value="${esc(d.username||'')}"></div>
        <div class="field wide"><label class="vault-e2e-option"><input id="fE2E" type="checkbox" ${d.e2e?'checked':''}> Protéger de bout en bout avec la phrase du coffre</label><div class="field-hint">Mot de passe, TOTP, notes et champs personnalisés chiffrés avec une phrase que seul toi connais : le serveur ne peut jamais les lire. Phrase oubliée = secrets perdus.</div></div>
        <div class="field" data-vf="password"><label>Mot de passe</label><input id="fPass" type="password" autocomplete="new-password" spellcheck="false" value="${esc(d.password||'')}"><div class="password-tools"><button class="secondary" data-wg-click="openPasswordGenerator()">⚙ Générer</button><button class="secondary" data-wg-click="copySecret($('#fPass').value)">Copier</button></div><div class="strength-meter" id="editStrength" data-score="0"><span></span></div><div class="field-hint" id="editStrengthText" aria-live="polite"></div></div>
        <div class="field" data-vf="totp"><label for="fTotp">Secret TOTP (clé ou lien otpauth://)</label><input id="fTotp" type="password" autocomplete="off" spellcheck="false" value="${esc(d.totp||'')}" placeholder="Facultatif : code à usage unique de ce compte"></div>
        <div class="field third" data-vf="url"><label>URL</label><input id="fUrl" value="${esc(d.url||'')}"></div>
        <div class="field third" data-vf="host"><label>IP / Hostname</label><input id="fHost" value="${esc(d.host||'')}"></div>
        <div class="custom-editor"><div class="field wide"><label>Champs personnalisés</label><div id="customFields">${(d.custom||[]).map(customRow).join('')}</div><button class="secondary" style="margin-top:8px" data-wg-click="addCustom()">＋ Ajouter un champ</button></div></div>
        <div class="field notes-field"><label>Notes</label><textarea id="fNotes">${esc(d.notes||'')}</textarea></div>
      </div>
      <div class="vault-edit-footer"><button class="primary" data-wg-click="saveVault('${item.id}')">Enregistrer</button><button class="secondary" data-wg-click="duplicateItem('${item.id}')">Dupliquer</button><button class="danger" data-wg-click="deleteItem('${item.id}')">Supprimer</button></div>
    </div>`;
  $('#detailHost').workspaceEditBase=structuredClone(item);
  const refreshStrength = () => {
    const result = WolfGuardVaultTools.passwordStrength($('#fPass').value);
    $('#editStrength').dataset.score = String(result.score);
    $('#editStrengthText').textContent = result.empty ? '' : result.label + ' · ≈' + result.bits + ' bits';
  };
  $('#fPass').addEventListener('input', refreshStrength);
  refreshStrength();
  const applyKind = () => {
    const kind = $('#fKind').value;
    for (const box of document.querySelectorAll('.vault-edit [data-vf]')) {
      const field = box.dataset.vf;
      box.hidden = vaultFieldHidden(kind, field) && !box.querySelector('input').value;
      if (field !== 'totp') box.querySelector('label').textContent = vaultFieldName(kind, field);
    }
  };
  $('#fKind').addEventListener('change', applyKind);
  applyKind();
}

function customRow(x = {
  k: '',
  v: ''
}) {
  return `<div class="kv-row"><input class="ck" value="${esc(x.k)}" placeholder="Nom du champ"><input class="cv" value="${esc(x.v)}" placeholder="Valeur"><button class="secondary" data-wg-click="this.parentElement.remove()">×</button></div>`
}
window.addCustom = () => $('#customFields').insertAdjacentHTML('beforeend', customRow());

async function saveVault(id) {
  return saveEditor(()=>persistVault(id));
}
async function persistVault(id) {
  const key=state.vaultKey;
  if(!itemActionSessionValid(key)||state.item!==id)return;
  const base=structuredClone($('#detailHost')?.workspaceEditBase)||await get('items', id);
  let x = structuredClone(base);
  await baseForm(x);
  let d = {
    kind: vaultKind($('#fKind').value),
    username: $('#fUser').value,
    password: $('#fPass').value,
    url: $('#fUrl').value,
    host: $('#fHost').value,
    notes: $('#fNotes').value,
    totp: $('#fTotp').value.trim(),
    custom: [...document.querySelectorAll('#customFields .kv-row')].map(r => ({
      k: r.querySelector('.ck').value,
      v: r.querySelector('.cv').value
    })).filter(a => a.k || a.v)
  };
  if (d.totp && !WolfGuardVaultTools.parseTotp(d.totp)) throw new Error('Le secret TOTP est invalide : colle la clé Base32 (au moins 16 caractères) ou le lien otpauth://.');
  if ($('#fE2E')?.checked) {
    if (!await vaultE2EUnlock()) return;
    const {password, notes, totp, custom} = d;
    d = {kind: d.kind, username: d.username, url: d.url, host: d.host, e2e: await vaultE2ESeal({password, notes, totp, custom})};
  }
  x.vaultBlobEnc = await encSecret(JSON.stringify(d));
  x.encryptionVersion = 2;
  delete x.username;
  delete x.passwordEnc;
  delete x.url;
  delete x.host;
  delete x.notes;
  delete x.custom;
  if(!itemActionSessionValid(key)||state.item!==id)return;
  if(db?.saveEditedItem)await db.saveEditedItem(x,base);else await put('items', x);
  if(!itemActionSessionValid(key)||state.item!==id)return;
  state.mode = 'view';
  await renderWorkspace();
}

// Strength, breach check and the live TOTP code of the open entry.
function wireVaultHealth(item, password, totpInput, key) {
  const tools = WolfGuardVaultTools;
  const meter = $('#strengthMeter');
  if (meter) {
    const result = tools.passwordStrength(password);
    meter.dataset.score = String(result.score);
    meter.setAttribute('role', 'img');
    meter.setAttribute('aria-label', 'Robustesse : ' + result.label);
    $('#strengthText').textContent = result.label + ' · ≈' + result.bits + ' bits';
    $('#checkPwned').onclick = async () => {
      if (!itemActionSessionValid(key)) return;
      const button = $('#checkPwned'), out = $('#pwnedText');
      button.disabled = true;
      out.dataset.state = '';
      out.textContent = 'Vérification…';
      try {
        const count = await tools.pwnedCount(password);
        if (!out.isConnected) return;
        out.dataset.state = count ? 'bad' : 'good';
        out.textContent = count ? '⚠ Présent dans ' + count.toLocaleString('fr-FR') + ' fuites connues : change ce mot de passe.' : 'Aucune fuite connue pour ce mot de passe.';
      } catch {
        if (out.isConnected) out.textContent = 'Vérification impossible (connexion ou service indisponible).';
      } finally {
        if (button.isConnected) button.disabled = false;
      }
    };
  }
  const config = totpInput ? tools.parseTotp(totpInput) : null;
  const codeNode = $('#totpCode');
  if (!codeNode) return;
  if (!config) { codeNode.textContent = 'Secret TOTP invalide'; $('#copyTotp').disabled = true; return; }
  let current = '', timer = 0;
  const tick = async () => {
    const node = $('#totpCode');
    if (!node || !node.isConnected || !itemActionSessionValid(key)) { clearInterval(timer); return; }
    const result = await tools.totpCode(config);
    if (!node.isConnected) return;
    current = result.code;
    node.textContent = result.code.replace(/^(\d{3})(\d+)$/, '$1 $2');
    $('#totpTimer').textContent = result.remaining + ' s';
  };
  timer = setInterval(tick, 1000);
  tick();
  $('#copyTotp').onclick = async () => {
    if (!itemActionSessionValid(key) || !current) return;
    const button = $('#copyTotp'), copied = await copySecret(current);
    if (!button.isConnected) return;
    button.textContent = copied ? 'Copié' : 'Réessayer';
    setTimeout(() => { if (button.isConnected) button.textContent = 'Copier'; }, 1800);
  };
}
