'use strict';

// Vault collections use public metadata only; secrets are decrypted in the detail view.
async function renderVaultCatalog(isCurrent=()=>true) {
  trackWorkspaceCollection();
  const key = state.vaultKey;
  const view = workspaceView('vault');
  const {
    folders,
    items
  } = await explorerData();
  if (!isCurrent()) return false;
  const folder = folders.find(record => record.id === state.folder);
  const scoped = workspaceScopedItems(folders, items);
  const names = new Map(folders.map(record => [record.id, record.name]));
  const entries = scoped.map(item => ({
    item,
    folderName: names.get(item.folderId) || '',
    search: workspaceCatalogText([item.title, names.get(item.folderId), ...(item.tags || [])].join(' '))
  }));

  $('#detailHost').innerHTML = `<div class="workspace-catalog section-catalog catalog-vault">
    <header class="workspace-catalog-heading">${workspaceNavigationButton()}<div><h2>${esc(folder?.name || 'Coffre-fort')}</h2><p id="workspaceResultsCount" role="status" aria-live="polite"></p></div><span class="vault-private-chip" tabindex="0" title="Les autres utilisateurs et administrateurs n’ont pas accès à ton coffre.">${settingsIcon('lock')}Coffre individuel</span></header>
    <div class="catalog-controls"><label class="workspace-catalog-search">${PROTOCOL_ICONS.search}<input id="workspaceLocalSearch" type="search" maxlength="200" aria-label="Rechercher dans le coffre" placeholder="Rechercher dans le coffre" value="${esc(view.query)}">${collectionSearchClearHTML('clearWorkspaceSearch')}</label>
      <label class="catalog-select"><span>Tri</span><select id="workspaceCatalogSort"><option value="title" ${view.sort === 'title' ? 'selected' : ''}>Titre A–Z</option><option value="recent" ${view.sort === 'recent' ? 'selected' : ''}>Modification récente</option></select></label>
    </div>
    <div class="workspace-catalog-scroll">${view.layout === 'list' ? '<div class="catalog-vault-columns" aria-hidden="true"><span>Accès</span><span>Identifiant</span><span>Adresse</span><span>Actions</span></div>' : ''}<div id="workspaceCatalogItems" class="workspace-catalog-items ${view.layout === 'cards' ? 'is-grid' : 'is-list'}"></div><div id="workspaceCatalogEmpty" class="workspace-catalog-empty" hidden></div></div>
  </div>`;

  function renderEntry(entry) {
    const {
      item
    } = entry;
    const node = document.createElement('article');
    node.className = 'workspace-catalog-item';
    node.dataset.workspaceItem = item.id;
    node.draggable = true;
    node.innerHTML = vaultCatalogItemHTML(entry) + '<div class="workspace-item-actions">' + itemActionsHTML(item) + '</div>';
    const copyButton=(label,value)=>{
      const button=document.createElement('button');
      // A small icon beside the value instead of a text link; it turns into a check mark once copied.
      button.type='button';button.className='vault-copy-icon';button.innerHTML=ITEM_ACTION_ICONS.copy;button.title='Copier '+label;button.setAttribute('aria-label','Copier '+label);button.disabled=!value;
      button.onclick=async event=>{event.stopPropagation();if(!itemActionSessionValid(key)||!node.isConnected)return;const copied=await copySecret(value);if(button.isConnected){button.innerHTML=copied?ITEM_ACTION_ICONS.check:ITEM_ACTION_ICONS.copy;button.dataset.state=copied?'done':'failed';setTimeout(()=>{if(button.isConnected){button.innerHTML=ITEM_ACTION_ICONS.copy;delete button.dataset.state;}},1800);}};
      return button;
    };
    node.querySelector('.catalog-vault-name').append(copyButton('le nom',item.title));
    const values=document.createElement('div');values.className='vault-catalog-values';
    node.querySelector('.workspace-item-heading').after(values);
    if(!item.secretsRestricted)vaultData(item,false).then(data=>{
      if(!node.isConnected||!isCurrent()||!itemActionSessionValid(key)||(!data.url&&!data.username))return;
      for(const [kind,label,value] of [['user','l’identifiant',data.username],['url','l’adresse',data.url]]){
        if(!value)continue;
        const line=document.createElement('div'),text=document.createElement('span');
        line.className='vault-catalog-value';line.dataset.kind=kind;text.textContent=value;text.title=value;
        line.append(text,copyButton(label,value));values.append(line);
      }
    }).catch(()=>{});
    node.querySelector('.workspace-item-title').onclick = () => {
      if (!itemActionSessionValid(key)) return;
      view.focusId = item.id;
      return openItem(item.id);
    };
    node.ondragstart = event => itemDragStart(event, item.id);
    node.ondragend = dragEnd;
    node.oncontextmenu = event => itemContextMenu(event, item.id);
    return node;
  }

  let previousFilter = JSON.stringify([view.query, view.sort]);

  function update() {
    view.query = $('#workspaceLocalSearch').value;
    view.sort = $('#workspaceCatalogSort').value;
    const filter = JSON.stringify([view.query, view.sort]);
    if (filter !== previousFilter) {
      view.page = 0;
      previousFilter = filter;
    }
    const terms = collectionSearchTerms(view.query);
    const filtered = entries.filter(entry => collectionSearchMatches(entry.search, terms));
    filtered.sort((a, b) => (view.sort === 'recent' ? timestamp(b.item.updatedAt || b.item.createdAt) - timestamp(a.item.updatedAt || a.item.createdAt) : 0) || (a.item.title || '').localeCompare(b.item.title || '', 'fr'));
    $('#workspaceCatalogItems').replaceChildren(...collectionPageSlice(filtered, view).map(renderEntry));
    $('#workspaceResultsCount').textContent = filtered.length + ' / ' + scoped.length + ' accès';
    const empty = $('#workspaceCatalogEmpty');
    empty.hidden = filtered.length > 0;
    if (scoped.length) empty.textContent = 'Aucun résultat.';
    else empty.innerHTML = '<strong>Ton coffre est vide.</strong><span>Ajoute un premier accès : identifiant, mot de passe, adresse et notes restent chiffrés.</span><button type="button" class="primary" data-wg-click="newVault()">Ajouter un accès</button>';
    const columns = $('.catalog-vault-columns');
    if (columns) columns.hidden = !scoped.length;
    renderCollectionPagination($('.workspace-catalog-scroll'), view, filtered.length, update);
  }

  $('#workspaceCatalogSort').onchange = update;
  bindCollectionSearch($('#workspaceLocalSearch'), $('#clearWorkspaceSearch'), update);
}
