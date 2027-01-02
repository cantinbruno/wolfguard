'use strict';

/* OPEN / MODE */
async function openItem(id) {
  if (!await confirmDiscardChanges()) return;
  try {
    saveExplorerScroll();
    const x = await readForDisplay('items', id);
    if (x?.consolidatedInto) return openConsolidatedChapter(x);
    if (!x || x.deletedAt || !workspaceModules.allowsItem(x)) return;
    state.item = id;
    state.folder = x.folderId || null;
    state.mode = 'view';

    // Afficher immédiatement : l'ouverture ne dépend plus des statistiques.
    await renderWorkspace({preserveExplorer:state.section==='library'});

    // Statistiques non bloquantes : la fiche s'affiche avant que l'enregistrement ne commence.
    await new Promise(done => window.requestIdleCallback ? requestIdleCallback(done, {timeout: 800}) : setTimeout(done, 100));
    try {
      await updateItemRecord(id, record => {
        record.viewCount = (record.viewCount || 0) + 1;
        record.lastViewedAt = now();
      });
      await logActivity(x);
    } catch (err) {
      console.warn('Statistiques non enregistrées :', err);
    }
  } catch (err) {
    console.error('Erreur ouverture élément :', err);
    const host = $('#detailHost');
    if (host) host.innerHTML = '<div class="explorer-empty">Impossible d’ouvrir cet élément. Recharge la page puis réessaie.</div>';
  }
}
async function setMode(m) {
  state.mode = m;
  await renderWorkspace()
}

/* CREATE */
async function newVault() {
  const x = {
    id: uid(),
    type: 'vault',
    title: 'Nouvel accès',
    vaultBlobEnc: await encSecret(JSON.stringify({
      username: '',
      password: '',
      url: '',
      host: '',
      notes: '',
      custom: []
    })),
    encryptionVersion: 2,
    tags: [],
    folderId: normalFolder(),
    favorite: false,
    createdAt: now(),
    updatedAt: now()
  };
  await put('items', x);
  state.item = x.id;
  state.mode = 'edit';
  await renderWorkspace();
}

function normalFolder() {
  return state.folder || (state.section==='vault'?window.WolfGuardAccess?.personalVaultHome()?.id:null) || null
}

/* SAVE */
async function baseForm(item) {
  item.title = $('#fTitle')?.value.trim() || 'Sans titre';
  item.folderId = $('#fFolder')?.value || workspaceRootFolder(sectionForItem(item));
  item.updatedAt = now();
  return item;
}

/* ACTIONS */
async function toggleFavorite(id) {
  const x = await get('items', id);
  x.favorite = !x.favorite;
  x.updatedAt = now();
  await put('items', x);
  await renderWorkspace()
}
// Copies a memo into the « Modèles » folder as a template of the user's own; « Utiliser ce modèle » then works on it.
async function saveItemAsTemplate(id) {
  const key = state.vaultKey;
  const source = await get('items', id);
  if (!source || !itemActionSessionValid(key)) return;
  const name = await appPrompt('Nom du modèle', source.title || 'Fiche', {title: 'Enregistrer comme modèle'});
  if (name === null || name === undefined || !itemActionSessionValid(key)) return;
  const title = String(name).trim().slice(0, 200) || source.title || 'Modèle';
  const stamp = now();
  if (!await get('folders', MEMO_TEMPLATES_FOLDER)) await put('folders', {id: MEMO_TEMPLATES_FOLDER, name: 'Modèles', section: 'library', parentId: null, createdAt: stamp, updatedAt: stamp});
  const copy = structuredClone(source);
  copy.id = uid();
  copy.title = title;
  copy.folderId = MEMO_TEMPLATES_FOLDER;
  copy.memoTemplateId = 'user-' + copy.id;
  copy.memoTemplateTitle = source.title || 'Nouvelle fiche';
  copy.memoTemplateVersion = 1;
  copy.userTemplate = true;
  copy.tags = [...new Set([...(copy.tags || []), 'Modèle'])];
  copy.createdAt = copy.updatedAt = stamp;
  delete copy.history;
  delete copy.favorite;
  await put('items', copy);
  appNotify('Modèle « ' + title + ' » enregistré dans le dossier Modèles.');
}
async function duplicateItem(id) {
  const x = await get('items', id);
  const c = structuredClone(x);
  c.id = uid();
  c.title = (x.title || 'Sans titre') + ' - copie';
  c.createdAt = c.updatedAt = now();
  // A template becomes an ordinary memo outside the templates folder, ready to fill in.
  const fromTemplate = !!x.memoTemplateId;
  if (fromTemplate) {
    c.title = x.memoTemplateTitle || 'Nouvelle fiche';
    c.folderId = workspaceRootFolder('library');
    c.tags = (c.tags || []).filter(tag => tag !== 'Modèle');
    for (const field of ['memoTemplateId', 'memoTemplateTitle', 'memoTemplateVersion']) delete c[field];
  }
  await put('items', c);
  state.folder = c.folderId || null;
  state.item = c.id;
  state.mode = fromTemplate ? 'edit' : 'view';
  await renderWorkspace()
}
async function deleteItem(id) {
  const key = state.vaultKey;
  if (!itemActionSessionValid(key)) return;
  const x = await get('items', id);
  if (!x || !itemActionSessionValid(key)) return;
  if (!await appConfirm('Supprimer définitivement cet élément ?', {title: 'Supprimer cet \u00e9l\u00e9ment ?', confirmLabel: 'Supprimer', danger: true})) return;
  if (!itemActionSessionValid(key)) return;
  await del('items', id);
  state.item = null;
  state.mode = 'view';
  await renderWorkspace();
}
/* FOLDERS */
async function newFolder(parentOverride = undefined, section = state.section) {
  const folders = await foldersForSection(section);
  const initialParent = parentOverride !== undefined ? parentOverride : (state.folder && !String(state.folder).startsWith('@') ? state.folder : null);
  modal('Nouveau dossier', `
    <div class="field"><label>Nom</label><input id="folderName"></div>
    <div class="field"><label>Dossier parent</label>
      <select id="folderParent"><option value="">Racine</option>${folderSelectOptions(folders,initialParent)}</select>
    </div>
    <div class="actions"><button class="primary" id="saveFolder">Créer</button><button class="secondary" data-wg-click="closeModal()">Annuler</button></div>`);
  $('#saveFolder').onclick = async () => {
    const n = $('#folderName').value.trim();
    if (!n) return;
    await put('folders', {
      id: uid(),
      section,
      name: n,
      parentId: $('#folderParent').value || (section==='vault'?window.WolfGuardAccess?.personalVaultHome()?.id:null) || null
    });
    closeModal();
    await renderWorkspace();
  };
}
async function folderMenu(id) {
  if(typeof WolfGuardPermissions!=='undefined'&&WolfGuardPermissions.isVaultHome(id)){appNotify('Ce dossier personnel est géré automatiquement.');return;}
  const f = await get('folders', id);
  if (!f) return;
  const section = f.section || state.section; // the menu also opens from the other group of the tree
  const folders = await foldersForSection(section);
  const descendants = [];
  for (const candidate of folders) {
    if (candidate.id !== id && await isFolderDescendant(candidate.id, id)) descendants.push(candidate.id);
  }
  const allowed = folders.filter(x => x.id !== id && !descendants.includes(x.id));
  modal('Dossier', `
    <div class="field"><label>Nom</label><input id="folderRename" value="${esc(f.name)}"></div>
    <div class="field"><label>Dossier parent</label>
      <select id="folderParentEdit"><option value="">Racine</option>${folderSelectOptions(allowed,f.parentId||null)}</select>
    </div>
    <div class="actions">
      <button class="primary" id="ren">Enregistrer</button>
      <button class="secondary" id="sub">Créer un sous-dossier</button>
      <button class="danger" id="df">Supprimer</button>
      <button class="secondary" data-wg-click="closeModal()">Fermer</button>
    </div>`);
  $('#ren').onclick = async () => {
    f.name = $('#folderRename').value.trim() || f.name;
    f.parentId = $('#folderParentEdit').value || workspaceRootFolder(f.section);
    await put('folders', f);
    closeModal();
    await renderWorkspace();
  };
  $('#sub').onclick = () => {
    closeModal();
    newFolder(id, section)
  };
  $('#df').onclick = async () => {
    if (!await appConfirm('Supprimer définitivement ce dossier et tout son contenu ?', {title: 'Supprimer ce dossier ?', confirmLabel: 'Supprimer', danger: true})) return;
    await deleteFolderDirect(id);
    closeModal();
  };
}

async function openById(id) {
  const x = await readForDisplay('items', id);
  if (x?.consolidatedInto) return openConsolidatedChapter(x);
  if (!x || x.deletedAt || !workspaceModules.allowsItem(x) || $('#app').classList.contains('hidden')) return;
  const sec = sectionForItem(x);
  if (await openSection(sec, id)) await logActivity(x);
}

async function openConsolidatedChapter(source) {
  if (source.deletedAt || $('#app').classList.contains('hidden')) return;
  const guide=await readForDisplay('items',source.consolidatedInto);
  if (!guide || guide.deletedAt || !workspaceModules.allowsItem(guide)) return;
  if (!await openSection('library',guide.id)) return;
  const chapter=[...document.querySelectorAll('[data-guide-chapter]')].find(node=>node.dataset.guideChapter===source.id);
  chapter?.scrollIntoView({block:'start'});
}
