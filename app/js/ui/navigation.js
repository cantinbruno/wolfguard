'use strict';

async function openSection(section, itemId = null, options = {}) {
  if (state.section === 'library' || state.section === 'vault') saveExplorerScroll(); // switching Mémo/Coffre-fort keeps the tree where it was
  const portReference = section === 'protocol';
  if (portReference) section = 'library';
  if (LIBRARY_SECTIONS.includes(section)) section = 'library';
  if (section === 'home') section = 'library';
  if (!workspaceModules.allows(section)) return false;
  if(isSecurityWorkspace(state.section)&&section!==state.section&&!await agentsWorkspace.beforeLeave())return false;
  const crossing = primarySectionFor(section) !== primarySectionFor(state.section);
  if (!(crossing && state.section === 'library') && !await confirmDiscardChanges()) return false;
  if (section === 'library' && itemId && primaryWorkspaces.memo?.dirty && primaryWorkspaces.memo.state.item !== itemId && !await appConfirm('Quitter le mémo en cours sans enregistrer ses modifications ?')) return false;
  if ($('#app').classList.contains('hidden') && !state.vaultKey) return false;
  return sectionTransition.navigate(section, async isCurrent => {
    if (section === 'library'&&!(itemId&&state.section==='library'&&$('#content > .library-workspace'))&&!canRestoreMemoWorkspace(itemId)&&!window.WolfGuardAccess?.restricted()) await isCurrent.wait(ensureUnifiedLibrary());
    if (!isCurrent()) return false;
    if (portReference) {
      const items = await isCurrent.wait(all('items'));
      if (!isCurrent()) return false;
      const reference = items.find(item => item.referenceCatalogId === MEMO_PORT_REFERENCE && !item.deletedAt);
      itemId = reference?.id || null;
    }
    if (!desktopBridge.available && section === 'vault'&&!window.WolfGuardAccess?.restricted()) await isCurrent.wait(flattenRedundantSectionRoots());

    if (!isCurrent()) return false;
    closeContextMenu();
    hideSearch();
    rememberPrimaryWorkspace(section);
    if (options.tool && ['ip', 'hash', 'text', 'domain'].includes(options.tool)) networkToolsView.tool = options.tool;
    if (options.resume?.section === 'tools') networkToolsView.tool = ['ip', 'hash', 'text', 'domain'].includes(options.resume.tool) ? options.resume.tool : 'ip';
    if(isScanSection(state.section)&&state.section!==section)webScanHistory.unmount();
    if (isSecurityWorkspace(state.section) && !isSecurityWorkspace(section)) agentsWorkspace.reset();
    if (state.section === 'website' && section !== 'website') websiteWorkspace.reset();
    if (state.section === 'remote' && section !== 'remote') window.remoteDesktopWorkspace?.reset();
    state.section = section;
    state.folder = options.resume?.folder || (section==='vault'?window.WolfGuardAccess?.personalVaultHome()?.id:null) || null;
    state.item = options.resume?.item || itemId || null;
    state.mode = 'view';
    $('#sidebar').classList.add('hidden');
    $('#content').style.padding = '';
    $('#content').style.overflow = '';
    $('#content').classList.remove('vault-content', 'protocol-content', ...[...$('#content').classList].filter(name => name.startsWith('section-accent-')));
    $('#content').classList.add('explorer-content', 'section-accent-' + (isSecurityWorkspace(section) ? 'security' : section === 'vault' ? 'library' : section));
    if (!isScanSection(section)) $('#content').classList.remove('scan-content', 'section-accent-scan');
    topNavigation.setActive(section);
    if (section === 'library' && restoreMemoWorkspace(itemId)) return true;
    if (section === 'library') primaryWorkspaces.memo = null;
    await isCurrent.wait(renderWorkspace({isCurrent}));
  });
}
async function isFolderDescendant(candidateId, ancestorId) {
  let current = await get('folders', candidateId);
  const seen = new Set();
  while (current && current.parentId && !seen.has(current.id)) {
    if (current.parentId === ancestorId) return true;
    seen.add(current.id);
    current = await get('folders', current.parentId);
  }
  return false;
}

function writeDragPayload(e, kind, id) {
  dragState = {
    kind,
    id
  };
  try {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-itw-drag', JSON.stringify({
      kind,
      id
    }));
    e.dataTransfer.setData('text/plain', kind + ':' + id);
  } catch {}
}

function readDragPayload(e) {
  try {
    const raw = e.dataTransfer.getData('application/x-itw-drag');
    if (raw) return JSON.parse(raw);
    const txt = e.dataTransfer.getData('text/plain');
    const p = txt.split(':');
    if (p.length >= 2) return {
      kind: p.shift(),
      id: p.join(':')
    };
  } catch {}
  return dragState?.id ? dragState : null;
}

// Several records picked with Ctrl+click (or the context menu) move together, by drag or with "Déplacer la sélection".
const treeSelection = new Set();
const selectedTreeItems = () => [...treeSelection].filter(id => document.querySelector('[data-tree-item="' + CSS.escape(id) + '"]'));
function toggleTreeSelection(id) {
  if (!treeSelection.delete(id)) treeSelection.add(id);
  const row = document.querySelector('[data-tree-item="' + CSS.escape(id) + '"]');
  row?.classList.toggle('multi-selected', treeSelection.has(id));
  row?.setAttribute('aria-selected', String(treeSelection.has(id)));
}
document.addEventListener('click', event => {
  const row = (event.ctrlKey || event.metaKey) && event.target.closest?.('.tree-item-row[data-tree-item]');
  if (!row) return;
  event.preventDefault(); event.stopImmediatePropagation();
  toggleTreeSelection(row.dataset.treeItem);
}, true);
async function moveItemsTo(ids, folderId) {
  for (const id of ids) {
    const item = await get('items', id);
    if (item && item.folderId !== folderId) { item.folderId = folderId; item.updatedAt = now(); await put('items', item); }
  }
  ids.forEach(id => treeSelection.delete(id));
}
async function moveSelectionDialog() {
  const ids = selectedTreeItems();
  if (!ids.length) return;
  const folders = await foldersForSection(state.section);
  modal('Déplacer ' + ids.length + ' fiche' + (ids.length > 1 ? 's' : ''), '<div class="field"><label for="moveTarget">Dossier de destination</label><select id="moveTarget"><option value="' + esc(workspaceRootFolder()) + '">Racine</option>' + folderSelectOptions(folders, '') + '</select></div><div class="actions"><button class="primary" id="moveRun">Déplacer</button><button class="secondary" data-wg-click="closeModal()">Annuler</button></div>');
  $('#moveRun').onclick = async () => { const target = $('#moveTarget').value; closeModal(); await moveItemsTo(ids, target); await renderWorkspace(); };
}

function itemDragStart(e, id) {
  const group = treeSelection.has(id) ? selectedTreeItems() : [];
  if (group.length > 1) writeDragPayload(e, 'items', group.join(','));
  else writeDragPayload(e, 'item', id);
  e.currentTarget.classList.add('dragging');
}

function folderDragStart(e, id) {
  if(typeof WolfGuardPermissions!=='undefined'&&WolfGuardPermissions.isVaultHome(id)){e.preventDefault();return;}
  writeDragPayload(e, 'folder', id);
  e.currentTarget.classList.add('dragging');
}

function folderDragOver(e, id) {
  e.preventDefault();
  e.stopPropagation();
  try {
    e.dataTransfer.dropEffect = 'move'
  } catch {}
  e.currentTarget.classList.add('drop-target');
}

function rootDragOver(e) {
  e.preventDefault();
  e.stopPropagation();
  try {
    e.dataTransfer.dropEffect = 'move'
  } catch {}
  e.currentTarget.classList.add('drop-target');
}

function dragLeave(e) {
  e.currentTarget.classList.remove('drop-target')
}

function dragEnd(e) {
  document.querySelectorAll('.dragging,.drop-target').forEach(x => x.classList.remove('dragging', 'drop-target'));
  dragState = {
    kind: null,
    id: null
  };
}
async function dropOnFolder(e, targetFolderId) {
  e.preventDefault();
  e.stopPropagation();
  e.currentTarget.classList.remove('drop-target');
  const payload = readDragPayload(e);
  if (!payload?.id) return;

  if (payload.kind === 'item' || payload.kind === 'items') {
    // Keep the current collection after a move.
    await moveItemsTo(payload.id.split(','), targetFolderId);
  } else if (payload.kind === 'folder') {
    if (payload.id === targetFolderId) return dragEnd(e);
    if (await isFolderDescendant(targetFolderId, payload.id)) {
      appNotify('Impossible de déplacer un dossier dans un de ses sous-dossiers.', {kind: 'error'});
      return dragEnd(e);
    }
    const folder = await get('folders', payload.id);
    if (folder) {
      folder.parentId = targetFolderId;
      await put('folders', folder);
      // Keep the current collection after a move.
    }
  }

  dragState = {
    kind: null,
    id: null
  };
  await renderWorkspace();
}
async function dropOnRoot(e) {
  e.preventDefault();
  e.stopPropagation();
  e.currentTarget.classList.remove('drop-target');
  const payload = readDragPayload(e);
  if (!payload?.id) return;
  const root = workspaceRootFolder();
  if (payload.kind === 'folder' && payload.id === root) return dragEnd(e);

  if (payload.kind === 'item' || payload.kind === 'items') {
    await moveItemsTo(payload.id.split(','), root);
  } else if (payload.kind === 'folder') {
    const folder = await get('folders', payload.id);
    if (folder) {
      folder.parentId = root;
      await put('folders', folder)
    }
  }

  dragState = {
    kind: null,
    id: null
  };
  await renderWorkspace();
}

async function selectFolder(id) {
  if (!await confirmDiscardChanges()) return;
  saveExplorerScroll();
  state.folder = id || (state.section==='vault'?window.WolfGuardAccess?.personalVaultHome()?.id:null) || null;
  state.item = null;
  state.mode = 'view';
  await renderWorkspace()
}

function sectionTypes(section = state.section) {
  return {
    library: LIBRARY_TYPES,
    vault: ['vault'],
    protocol: ['protocol']
  } [section] || []
}
async function filteredItems() {
  let items = (await activeItems()).filter(x => sectionTypes().includes(x.type));
  if (state.folder) items = items.filter(x => x.folderId === state.folder);
  return items.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

function sectionName() {
  return {
    library: 'Mémo',
    tools: 'Outils',
    remote: 'Prise en main',
    vault: 'Coffre-fort',
    protocol: 'Ports & services',
    'scan-active': 'Scan actif',
    'scan-map': 'Cartographie du réseau',
    'scan-vulnerability': 'Scan de vulnérabilités',
    'scan-passive': 'Scan passif'
  } [state.section] || ''
}

function sectionItemIcon(item) {
  if (item.type === 'vault') return workspaceSectionIcon('vault');
  if (item.type === 'procedure') return workspaceNavigationIcon('file-text');
  if (item.type === 'command') return workspaceSectionIcon('command');
  if (item.type === 'protocol') return protocolFamilyIcon(protocolFamily(protocolData(item)).id);
  if (item.type === 'memo') return workspaceSectionIcon('memo');
  if (item.type === 'personal') return workspaceSectionIcon('personal');
  if (item.type === 'mail') return workspaceNavigationIcon('mail');
  return workspaceSectionIcon('template');
}

function sectionItemLabel(item) {
  return item.title || 'Sans titre';
}
async function explorerData(section = state.section) {
  const folders = workspaceDisplayFolders(db?.native ? (await db.readOnly('folders')).filter(folder => !isDeleted(folder) && !folder.consolidatedFolder) : await activeFolders(), section)
    .map(f => ({
      ...f,
      parentId: f.parentId || null
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const root = workspaceRootFolder(section), visible = new Set([root, ...folders.map(folder => folder.id)]);
  const items = (db?.native ? (await db.readOnly('items')).filter(item => !isDeleted(item) && !item.consolidatedInto) : await activeItems())
    .filter(x => sectionTypes(section).includes(x.type))
    .filter(item => !root || visible.has(item.folderId))
    .sort((a, b) => (a.title || '').localeCompare(b.title || ''));

  return {
    folders,
    items
  };
}

// view = {pick, pickItem, plain}: the other group of the tree uses the same rows (carets, counts, actions) but a click leads to its own section, and it takes no drag-and-drop.
function renderUnifiedTree(folders, items, parentId = null, depth = 0, counts = workspaceFolderCounts(folders, items), view = {}) {
  const childFolders = folders.filter(f => (f.parentId || null) === (parentId || null));
  const childItems = items.filter(i => (i.folderId || null) === (parentId || null));

  let out = '';

  for (const f of childFolders) {
    const subFolders = folders.filter(x => (x.parentId || null) === f.id);
    const subItems = items.filter(x => (x.folderId || null) === f.id);
    const hasChildren = subFolders.length > 0 || subItems.length > 0;
    const collapsed = !expandedFolders.has(f.id);

    out += `
      <div class="tree-row tree-folder-row ${!view.plain && state.folder===f.id && !state.item?'active':''}"
           data-tree-folder="${esc(f.id)}"
           style="padding-left:${8+depth*10}px"
           ${view.plain?'':`draggable="true"
           data-wg-dragstart="folderDragStart(event,'${f.id}')"
           data-wg-dragend="dragEnd(event)"
           data-wg-dragover="folderDragOver(event,'${f.id}')"
           data-wg-dragenter="folderDragOver(event,'${f.id}')"
           data-wg-dragleave="dragLeave(event)"
           data-wg-drop="dropOnFolder(event,'${f.id}')"
           data-wg-contextmenu="folderContextMenu(event,'${f.id}')"`}
           data-wg-click="${view.pick||'selectFolder'}('${f.id}')">
        <button type="button" class="tree-caret ${hasChildren?'':'empty'}"
              data-wg-click="event.stopPropagation();toggleFolderCollapse('${f.id}')"
              title="${collapsed?'Déplier':'Replier'}" aria-label="${collapsed?'Déplier':'Replier'} ${esc(f.name)}" aria-expanded="${!collapsed}" ${hasChildren?'':'disabled tabindex="-1"'}>${workspaceNavigationIcon('chevron-right')}</button>
        <span class="tree-icon">${collapsed?PROTOCOL_ICONS.folder:workspaceNavigationIcon('folder-open')}</span>
        <span class="tree-label" title="${esc(f.name)}">${esc(f.name)}</span>
        <span class="tree-folder-count" title="${counts.get(f.id)||0} élément(s)">${counts.get(f.id)||0}</span>
        <span class="tree-actions"><button type="button" title="Actions du dossier" aria-label="Actions du dossier ${esc(f.name)}" data-wg-click="event.stopPropagation();folderMenu('${f.id}')">${workspaceNavigationIcon('ellipsis')}</button></span>
      </div>
      <div class="tree-children ${collapsed?'collapsed':''}" data-folder-id="${esc(f.id)}">
        ${renderUnifiedTree(folders,items,f.id,depth+1,counts,view)}
      </div>
    `;
  }

  for (const item of childItems) {
    out += `
      <div class="tree-row tree-item-row ${!view.plain && state.item===item.id?'active':''}${!view.plain && treeSelection.has(item.id)?' multi-selected':''}"
           data-tree-item="${esc(item.id)}"
           style="padding-left:${8+depth*10}px"
           ${view.plain?'':`draggable="true"
           data-wg-dragstart="itemDragStart(event,'${item.id}')"
           data-wg-dragend="dragEnd(event)"
           data-wg-contextmenu="itemContextMenu(event,'${item.id}')"`}
           data-wg-click="${view.pickItem||'openItem'}('${item.id}')"
           data-tree-folder-id="${esc(item.folderId||'')}"
           data-tree-filter="${esc(workspaceCatalogText(item.type==='vault'?[item.title,...(item.tags||[])].join(' '):[
             item.title,sectionForItem(item)==='library'?libraryText(item):item.type==='command'?item.content:itemContentText(item.content),item.description,item.context,item.example,item.vendor,item.platform,...(item.tags||[])
           ].join(' ')))}">
        <span class="tree-caret empty"></span>
        <span class="tree-icon">${sectionItemIcon(item)}</span>
        <span class="tree-label" title="${esc(sectionItemLabel(item))}">${esc(sectionItemLabel(item))}</span>
      </div>
    `;
  }

  return out;
}

function toggleFolderCollapse(id) {
  const children = document.querySelector(`#unifiedTree .tree-children[data-folder-id="${CSS.escape(id)}"]`);
  const expanded = children ? !children.classList.contains('collapsed') : expandedFolders.has(id);
  const nextExpanded = !expanded;
  if (nextExpanded) expandedFolders.add(id);
  else expandedFolders.delete(id);
  if (!children) return;
  const row = children.previousElementSibling,
    caret = row?.querySelector('.tree-caret'),
    icon = row?.querySelector('.tree-icon'),
    name = row?.querySelector('.tree-label')?.textContent || '';
  const tree = children.closest('#unifiedTree');
  const rowTop = row?.getBoundingClientRect().top;
  const restorePosition = () => {
    if (!tree?.isConnected || !row?.isConnected || !Number.isFinite(rowTop)) return;
    tree.scrollTop += row.getBoundingClientRect().top - rowTop;
  };
  children.classList.toggle('collapsed', !nextExpanded);
  restorePosition();
  requestAnimationFrame(() => {
    restorePosition();
    requestAnimationFrame(restorePosition);
  });
  if (caret) {
    caret.setAttribute('aria-expanded', String(nextExpanded));
    caret.title = nextExpanded ? 'Replier' : 'D\u00e9plier';
    caret.setAttribute('aria-label', (nextExpanded ? 'Replier ' : 'D\u00e9plier ') + name);
  }
  if (icon) icon.innerHTML = nextExpanded ? workspaceNavigationIcon('folder-open') : PROTOCOL_ICONS.folder;
}

function getExplorerWidth() {
  const raw = Number(localStorage.getItem('itw-explorer-width'));
  return Number.isFinite(raw) && raw >= 190 && raw <= 520 ? raw : 260;
}

function applyExplorerWidth(px) {
  const value = Math.max(190, Math.min(520, Math.round(px)));
  document.documentElement.style.setProperty('--explorer-width', value + 'px');
  localStorage.setItem('itw-explorer-width', String(value));
  return value;
}

function initWorkspaceSplitter() {
  const splitter = $('#workspaceSplitter');
  const workspace = document.querySelector('.unified-workspace');
  if (!splitter || !workspace) return;

  const setWidth = px => {
    const value = applyExplorerWidth(px);
    splitter.setAttribute('aria-valuenow', String(value));
    return value;
  };
  setWidth(getExplorerWidth());

  let dragging = false;
  let tip = null;

  const stop = () => {
    if (!dragging) return;
    dragging = false;
    splitter.classList.remove('dragging');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    tip?.remove();
    tip = null;
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', stop);
  };

  const move = e => {
    if (!dragging) return;
    const rect = workspace.getBoundingClientRect();
    const w = setWidth(e.clientX - rect.left);
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'explorer-width-tip';
      document.body.appendChild(tip);
    }
    tip.textContent = w + ' px';
    tip.style.left = (e.clientX + 12) + 'px';
    tip.style.top = (e.clientY - 12) + 'px';
  };

  splitter.onmousedown = e => {
    if (e.button !== 0) return;
    dragging = true;
    splitter.classList.add('dragging');
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', stop);
    e.preventDefault();
  };

  splitter.ondblclick = () => {
    setWidth(260);
  };
  splitter.onkeydown = e => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const width = e.key === 'Home' ? 190 : e.key === 'End' ? 520 : getExplorerWidth() + (e.key === 'ArrowLeft' ? -10 : 10);
    setWidth(width);
  };
}

function saveExplorerScroll() {
  saveWorkspaceCatalogScroll();
  const tree = document.querySelector('.explorer-tree');
  if (tree) explorerScrollTop = tree.scrollTop;
}

function restoreExplorerScroll() {
  const tree = document.querySelector('.explorer-tree');
  if (tree) tree.scrollTop = explorerScrollTop;
}

// One tree for Fiches and Coffre-fort: the vault is a row of the folder list. Opened, it shows the Fiches folders above it
// (a click leads back) and its own entries below it, so the two never feel like separate sections.
let vaultTreeOpen = false;
async function toggleVaultTree() { saveExplorerScroll(); vaultTreeOpen = !vaultTreeOpen; await renderWorkspace(); }
// The vault branch is drawn with the same rows in both sections, so the left navigation never changes shape: titles only
// (never secrets), folders and entries like the Mémo tree, and a first row that opens the whole vault.
const vaultAllRowHTML = (active, count, action) => `<div class="tree-row tree-vault-all${active ? ' active' : ''}" role="button" tabindex="0" style="padding-left:8px" data-wg-click="${action}"><span class="tree-caret empty"></span><span class="tree-icon">${WORKSPACE_LAYOUT_ICONS.cards}</span><span class="tree-label">Tout le coffre-fort</span><span class="tree-folder-count">${count}</span></div>`;
async function vaultBranchHTML() {
  const {folders, items} = await explorerData('vault');
  return `<div class="tree-group-body">${vaultAllRowHTML(false, items.length, 'enterVault()')}${renderUnifiedTree(folders, items, workspaceRootFolder('vault'), 0, workspaceFolderCounts(folders, items), {plain: true, pick: 'enterVaultFolder', pickItem: 'openVaultEntry'})}</div>`;
}
async function enterVaultFolder(id) { if (state.section !== 'vault') await openSection('vault'); await selectFolder(id); }
async function openVaultEntry(id) { await openSection('vault', id); }
// Two separate groups, Mémo and Coffre-fort (individual to each account), each one unfoldable; they never share content.
// In the vault the Mémo group shows its folders (its caret folds them); in Mémo the vault group lists its entries by title.
let memoTreeOpen = true;
async function toggleMemoTree() { saveExplorerScroll(); memoTreeOpen = !memoTreeOpen; await renderWorkspace(); }
async function enterVault() { await openSection('vault'); }
async function openMemoItem(id) { await openSection('library', id); }
async function enterMemo(folderId = null) { if (state.section === 'library') await selectFolder(folderId); else { await openSection('library'); if (folderId) await selectFolder(folderId); } }
async function treeGroupsHTML() {
  const none = {grouped: false, memo: '', vault: '', memoOpen: true, vaultOpen: true};
  if (!workspaceModules.allows('vault') || !workspaceModules.allows('library')) return none;
  const inVault = state.section === 'vault';
  if (!inVault && state.section !== 'library') return none;
  const caret = (open, action, name) => `<button type="button" class="tree-caret${open ? ' open' : ''}" data-wg-click="event.stopPropagation();${action}()" title="${open ? 'Replier' : 'Déplier'}" aria-label="${open ? 'Replier' : 'Déplier'} ${name}" aria-expanded="${open}">${workspaceNavigationIcon('chevron-right')}</button>`;
  const group = (kind, label, icon, open, here, action, toggle, extra = '') => `<div class="tree-row tree-group-row tree-${kind}-row${here ? ' is-open' : ''}" role="button" tabindex="0" data-open-${kind} data-wg-click="${action}">${caret(open, toggle, label)}<span class="tree-icon">${icon}</span><span class="tree-label">${label}</span>${extra}</div>`;
  const tag = `<span class="tree-vault-tag" title="Chiffré, visible par toi seul">${settingsIcon('lock')}Individuel</span>`;
  const memo = group('memo', 'Mémo', workspaceSectionIcon('library'), memoTreeOpen, !inVault, 'enterMemo()', 'toggleMemoTree');
  // The row unfolds in place like a Mémo folder (no jump, same tree); only an entry opens the vault.
  const vault = group('vault', 'Coffre-fort', workspaceSectionIcon('vault'), vaultTreeOpen, inVault, 'toggleVaultTree()', 'toggleVaultTree', tag);
  // The group of the section you are in shows its whole tree; the other one is a short list that leads there.
  if (!inVault) return {grouped: true, memo, vault: vault + (vaultTreeOpen ? await vaultBranchHTML() : ''), memoOpen: memoTreeOpen, vaultOpen: true};
  let peek = '';
  if (memoTreeOpen) {
    const {folders, items} = await explorerData('library');
    peek = `<div class="tree-group-body">${renderUnifiedTree(folders, items, workspaceRootFolder('library'), 0, workspaceFolderCounts(folders, items), {plain: true, pick: 'enterMemo', pickItem: 'openMemoItem'})}</div>`;
  }
  return {grouped: true, memo: memo + peek, vault, memoOpen: true, vaultOpen: vaultTreeOpen};
}

// The rows of the tree (both groups). Also used to refresh the tree of a Mémo workspace that was kept aside while another section was open.
function unifiedTreeBodyHTML(groups, folders, items) {
  return `${groups.memo}${groups.grouped&&state.section==='vault'?groups.vault:''}${groups.grouped?`<div class="tree-group-body"${(state.section==='vault'?groups.vaultOpen:groups.memoOpen)?'':' hidden'}>`:''}
  ${groups.grouped&&state.section==='vault'?vaultAllRowHTML(state.folder===workspaceRootFolder()&&!state.item,items.length,'selectFolder(null)'):''}
  ${groups.grouped?'':`<div class="tree-row tree-overview-row ${state.folder === workspaceRootFolder() && !state.item?'active':''}" data-wg-click="selectFolder(null)">
    <span class="tree-caret"></span>
    <span class="tree-icon">${WORKSPACE_LAYOUT_ICONS.cards}</span>
    <span class="tree-label">Tous</span><span class="tree-folder-count">${items.length}</span>
  </div>`}
  ${renderUnifiedTree(folders,desktopBridge.available?[]:items,workspaceRootFolder(),0,workspaceFolderCounts(folders,items))}
  ${groups.grouped?'</div>':''}${groups.grouped&&state.section==='library'?groups.vault:''}`;
}
async function refreshUnifiedTree() {
  const tree = document.querySelector('#unifiedTree');
  if (!tree || !['library', 'vault'].includes(state.section)) return;
  const section = state.section, [{folders, items}, groups] = await Promise.all([explorerData(), treeGroupsHTML()]);
  if (!tree.isConnected || state.section !== section) return;
  const top = tree.scrollTop;
  for (const node of [...tree.children]) if (node.id !== 'workspaceTreeEmpty') node.remove();
  tree.insertAdjacentHTML('afterbegin', unifiedTreeBodyHTML(groups, folders, items));
  tree.scrollTop = top;
}

async function renderUnifiedExplorer(detailHtml = '', isCurrent = () => true) {
  const {
    folders,
    items
  } = await explorerData();
  if (!isCurrent()) return false;
  const groups = await treeGroupsHTML();
  if (!isCurrent()) return false;
  const sec = sectionName();

  $('#content').innerHTML = `
    <div class="unified-workspace library-workspace">
      <section class="explorer-pane library-navigation">
        <div class="explorer-head">
          ${workspaceNavigationHeadingHTML(state.section,state.section==='protocol'?items.filter(item=>item.documentType!=='procedure').length:items.length)}
          ${workspaceToolbarHTML(state.section,state.section==='protocol'?protocolView.layout:workspaceView().layout)}
          <label class="workspace-tree-search">${PROTOCOL_ICONS.search}<input class="explorer-search" id="treeFilter" type="search" maxlength="200" placeholder="Filtrer la navigation…" aria-label="Filtrer la navigation ${esc(sec)}">${collectionSearchClearHTML('clearTreeFilter')}</label>
        </div>

        ${state.section==='protocol'?'':`<div class="tree-root-drop"
             data-wg-dragover="rootDragOver(event)"
             data-wg-dragenter="rootDragOver(event)"
             data-wg-dragleave="dragLeave(event)"
             data-wg-drop="dropOnRoot(event)" title="Déposer ici pour placer à la racine">
          ${PROTOCOL_ICONS.folder}<span>Racine</span>
        </div>

        <div id="unifiedTree" class="explorer-tree" data-wg-contextmenu="navigationContextMenu(event)">
          ${unifiedTreeBodyHTML(groups,folders,items)}
          <p id="workspaceTreeEmpty" class="workspace-tree-empty" role="status" aria-live="polite" hidden>Aucun résultat.</p>
        </div>`}
      </section>

      <div id="workspaceSplitter" class="workspace-splitter" role="separator" aria-label="Redimensionner la navigation" aria-orientation="vertical" aria-valuemin="190" aria-valuemax="520" tabindex="0" title="Glisser pour redimensionner · Double-clic pour réinitialiser"></div>
      <section class="detail-pane">
        <div id="detailHost">${detailHtml||'<div class="explorer-empty">Sélectionne un élément dans l’arborescence.</div>'}</div>
      </section>
    </div>`;

  initWorkspaceSplitter();
  initWorkspaceControls();
  requestAnimationFrame(restoreExplorerScroll);

  if (state.section !== 'protocol') initWorkspaceTreeSearch(folders);
}

let renderWorkspaceQueued = 0;
async function renderWorkspace({preserveExplorer=false,isCurrent=()=>true}={}) {
  // Coalesce calls from the same task without imposing a frame of latency on
  // every navigation or waiting for animation frames in an inactive tab.
  const ticket = ++renderWorkspaceQueued;
  const key = state.vaultKey, section = state.section;
  const fresh = () => ticket === renderWorkspaceQueued && isCurrent() && state.vaultKey === key && state.section === section;
  await Promise.resolve();
  if (!fresh()) return false;
  if (state.section === 'modules') renderModulesWorkspace();
  else if (isSecurityWorkspace(state.section)) await agentsWorkspace.render();
  else if (state.section === 'website') await websiteWorkspace.render();
  else if (state.section === 'marche') await marcheWorkspace.render();
  else if (state.section === 'ecommerce') await ecommerceWorkspace.render();
  else if (state.section === 'projet') await projetWorkspace.render();
  else if (state.section === 'tools') await renderNetworkTools();
  else if (state.section === 'protocol') await renderProtocolWorkspace();
  else if (state.section === 'library') await renderLibraryWorkspace({preserveExplorer,isCurrent:fresh});
  else if (state.section === 'vault') await renderVaultWorkspace({isCurrent:fresh});
  else throw new Error('Espace de travail inconnu.');
  if (!fresh()) return false;
  if (['library', 'vault'].includes(state.section)) installWorkspaceDetailNavigation();
  if (workspaceModules.has('tools')) mountToolboxNavigation();
  syncMemoDraftIndicator();
  window.recordNavigation?.();
}
