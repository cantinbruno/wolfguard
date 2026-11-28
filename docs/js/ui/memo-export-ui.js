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

function openMemoImport() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.md,.markdown,.txt,text/markdown,text/plain';
  input.multiple = true;
  input.onchange = () => importMemoFiles([...input.files]);
  input.click();
}

async function importMemoFiles(files) {
  const key = state.vaultKey;
  if (!files.length || !itemActionSessionValid(key)) return;
  const folderId = normalFolder();
  let imported = 0, refused = 0, last = null;
  for (const file of files.slice(0, 20)) {
    if (file.size > 1048576) { refused++; continue; }
    try {
      const text = await file.text();
      if (!itemActionSessionValid(key)) return;
      const html = markdownToHtml(text);
      const stamp = now();
      const item = {
        id: uid(), type: 'memo', originalType: 'memo', unifiedDocument: true, unifiedDocumentVersion: 2,
        title: memoTitleFromMarkdown(text, file.name), content: html, description: '', facets: libraryFacets(), commandBlocks: [],
        tags: ['Importé'], attachments: [], folderId, createdAt: stamp, updatedAt: stamp
      };
      await put('items', item);
      imported++;
      last = item;
    } catch (error) { refused++; }
  }
  if (last) { state.item = last.id; state.mode = 'view'; state.folder = last.folderId || null; await renderWorkspace(); }
  appNotify(imported + ' fiche' + (imported > 1 ? 's importées' : ' importée') + (refused ? ' · ' + refused + ' fichier' + (refused > 1 ? 's refusés' : ' refusé') + ' (plus de 1 Mo ou illisible)' : '') + '.', {kind: refused && !imported ? 'warning' : 'info'});
}
