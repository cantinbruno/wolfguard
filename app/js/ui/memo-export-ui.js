'use strict';

// Export of a memo (Markdown or PDF) and import of Markdown / text files as new memos. Everything happens
// in the browser; the file never goes through the server.
function memoDownload(fileName, type, data) {
  const url = URL.createObjectURL(new Blob([data], {type}));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function memoFileName(title, extension) {
  const base = String(title || 'fiche').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'fiche';
  return 'WolfGuard-' + base + '.' + extension;
}

async function exportMemoDialog(id) {
  const key = state.vaultKey;
  const item = await get('items', id);
  if (!item || !itemActionSessionValid(key)) return;
  const title = item.title || 'Fiche';
  modal('Exporter la fiche', `<p class="muted">« ${esc(title)} » est converti dans ton navigateur ; le fichier n’est envoyé nulle part.</p>
    <div class="actions"><button type="button" class="primary" id="exportMemoMarkdown">Markdown (.md)</button><button type="button" class="secondary" id="exportMemoPdf">PDF</button><button type="button" class="secondary" data-wg-click="closeModal()">Fermer</button></div>`);
  // The memo's own text plus its separate command blocks; the screen's frame (metadata, panels) is left out.
  const exportHtml = () => (item.content || '') + (Array.isArray(item.commandBlocks) ? item.commandBlocks : []).filter(block => block && block.code && !block.fromMemo).map(block => '<h2>' + esc(block.title || 'Commande') + '</h2>' + (block.context ? '<p>' + esc(block.context) + '</p>' : '') + '<pre>' + esc(block.code) + '</pre>' + (block.example ? '<p>' + esc(block.example) + '</p>' : '')).join('');
  const blocks = () => htmlToMemoBlocks(exportHtml());
  $('#exportMemoMarkdown').onclick = () => {
    memoDownload(memoFileName(title, 'md'), 'text/markdown;charset=utf-8', memoBlocksToMarkdown(blocks(), title));
    closeModal();
  };
  $('#exportMemoPdf').onclick = async () => {
    const button = $('#exportMemoPdf');
    button.disabled = true;
    button.textContent = 'Préparation du PDF…';
    try {
      const generated = 'Exporté le ' + new Date().toLocaleString('fr-FR');
      const content = await webScanPDF.render(() => memoBlocksToPdf(blocks(), title, generated));
      memoDownload(memoFileName(title, 'pdf'), 'application/pdf', content);
      closeModal();
    } catch (error) {
      if (button.isConnected) { button.disabled = false; button.textContent = 'PDF'; }
      appNotify(error.message || 'PDF indisponible.', {kind: 'error'});
    }
  };
}

const MEMO_IMPORT_TYPES = /.(md|markdown|txt|html?)$/i;
function openMemoImport() {
  modal('Importer des fiches', '<p class="muted">Markdown, texte ou pages HTML (export OneNote « page web », Evernote, Notion). Les fichiers restent dans ton navigateur.</p><div class="actions"><button type="button" class="primary" id="memoImportFiles">Des fichiers</button><button type="button" class="secondary" id="memoImportFolder">Un dossier entier</button><button type="button" class="secondary" data-wg-click="closeModal()">Annuler</button></div>');
  const pick = folder => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    if (folder) input.webkitdirectory = true;
    else input.accept = '.md,.markdown,.txt,.html,.htm,text/markdown,text/plain,text/html';
    input.onchange = () => { closeModal(); importMemoFiles([...input.files], folder); };
    input.click();
  };
  $('#memoImportFiles').onclick = () => pick(false);
  $('#memoImportFolder').onclick = () => pick(true);
}

// An HTML page keeps its body, cleaned like any memo; its title comes from <title> or the first heading.
function memoFromHTML(text, fileName) {
  const doc = new DOMParser().parseFromString(text, 'text/html');
  const title = (doc.title || doc.querySelector('h1,h2')?.textContent || '').trim() || fileName.replace(/.[^.]+$/, '');
  return {title: title.slice(0, 200), content: documentHTML(doc.body?.innerHTML || '')};
}

// The sub-folders of an imported folder are recreated under the open one (same names are reused).
async function memoImportFolder(path, base, made) {
  let parent = base && !String(base).startsWith('@') ? base : null;
  for (const name of path) {
    const key = parent + '/' + name;
    if (!made.has(key)) {
      const existing = (await all('folders')).find(folder => folder.section === 'library' && (folder.parentId || null) === (parent || null) && folder.name === name && !folder.deletedAt);
      const id = existing?.id || uid();
      if (!existing) await put('folders', {id, section: 'library', name, parentId: parent || null});
      made.set(key, id);
    }
    parent = made.get(key);
  }
  return parent;
}

async function importMemoFiles(files, keepFolders = false) {
  const key = state.vaultKey;
  // A picked folder also holds images and other files: only text pages become memos.
  files = files.filter(file => MEMO_IMPORT_TYPES.test(file.name));
  if (!files.length || !itemActionSessionValid(key)) return;
  const folderId = normalFolder();
  let imported = 0, refused = Math.max(0, files.length - 500), last = null;
  const made = new Map();
  for (const file of files.slice(0, keepFolders ? 500 : 20)) {
    if (file.size > 1048576) { refused++; continue; }
    try {
      const text = await file.text();
      if (!itemActionSessionValid(key)) return;
      const page = /.html?$/i.test(file.name) ? memoFromHTML(text, file.name) : {title: memoTitleFromMarkdown(text, file.name), content: markdownToHtml(text)};
      const path = keepFolders ? String(file.webkitRelativePath || '').split('/').slice(0, -1) : [];
      const target = path.length ? await memoImportFolder(path, folderId, made) : folderId;
      const stamp = now();
      const item = {
        id: uid(), type: 'memo', originalType: 'memo', unifiedDocument: true, unifiedDocumentVersion: 2,
        title: page.title, content: page.content, description: '', facets: libraryFacets(), commandBlocks: [],
        tags: ['Importé'], attachments: [], folderId: target, createdAt: stamp, updatedAt: stamp
      };
      await put('items', item);
      imported++;
      last = item;
    } catch (error) { refused++; }
  }
  if (last) { state.item = last.id; state.mode = 'view'; state.folder = last.folderId || null; await renderWorkspace(); }
  appNotify(imported + ' fiche' + (imported > 1 ? 's importées' : ' importée') + (refused ? ' · ' + refused + ' fichier' + (refused > 1 ? 's refusés' : ' refusé') + ' (plus de 1 Mo ou illisible)' : '') + '.', {kind: refused && !imported ? 'warning' : 'info'});
}
