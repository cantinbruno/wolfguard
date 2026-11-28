'use strict';

// "Nettoyer" in the Mémo section: previews the filler sentences found in the memos of a folder
// (never those at the root), then applies only what the owner ticks. Each changed memo keeps its
// previous text in its own history, so every change can be restored.
const memoCleanup = (() => {
  let proposals = [];

  const folderLabel = (folders, id) => {
    const names = [];
    for (let folder = folders.find(row => row.id === id), guard = 0; folder && guard < 20; guard++, folder = folders.find(row => row.id === folder.parentId)) names.unshift(folder.name);
    return names.join(' / ');
  };

  async function open() {
    const key = state.vaultKey;
    const [items, folders] = await Promise.all([all('items'), all('folders')]);
    if (!itemActionSessionValid(key)) return;
    const libraryFolders = folders.filter(folder => !folder.deletedAt && folder.section !== 'vault');
    const suggested = suggestedFillerFolder(libraryFolders);
    const options = libraryFolders.map(folder => ({id: folder.id, label: folderLabel(libraryFolders, folder.id)})).sort((a, b) => a.label.localeCompare(b.label, 'fr'));
    modal('Nettoyer les fiches', `<p class="muted">Retire les phrases de remplissage (formules de politesse, introductions, signatures, séparateurs). Les fiches placées directement à la racine ne sont jamais modifiées. La version précédente de chaque fiche reste dans son historique.</p>
      <label for="cleanupFolder">Dossier à nettoyer<select id="cleanupFolder"><option value="">Tous les dossiers (hors racine)</option>${options.map(option => `<option value="${esc(option.id)}" ${option.id === suggested ? 'selected' : ''}>${esc(option.label)}</option>`).join('')}</select></label>
      <div id="cleanupPreview" class="memo-cleanup-preview" role="status" aria-live="polite"></div>
      <div class="modal-actions"><button type="button" class="secondary" id="cleanupCancel">Fermer</button><button type="button" class="primary" id="cleanupApply" disabled>Appliquer</button></div>`);
    const select = $('#cleanupFolder'), preview = $('#cleanupPreview'), apply = $('#cleanupApply');
    const refresh = () => {
      proposals = buildFillerCleanup(items, libraryFolders, select.value || null);
      apply.disabled = !proposals.length;
      preview.innerHTML = proposals.length
        ? `<p><strong>${proposals.length}</strong> fiche${proposals.length > 1 ? 's' : ''} à nettoyer. Décoche ce que tu veux garder.</p>` + proposals.map((proposal, index) => `<details class="memo-cleanup-item"><summary><label><input type="checkbox" data-cleanup="${index}" checked> ${esc(proposal.title || 'Sans titre')} <span class="muted">(${proposal.removed.length})</span></label></summary><ul>${proposal.removed.map(text => `<li>${esc(text)}</li>`).join('')}</ul></details>`).join('')
        : '<p class="muted">Aucune phrase de remplissage trouvée dans ce dossier.</p>';
    };
    select.onchange = refresh;
    $('#cleanupCancel').onclick = closeModal;
    apply.onclick = async () => {
      if (!itemActionSessionValid(key)) return;
      const chosen = [...preview.querySelectorAll('[data-cleanup]')].filter(box => box.checked).map(box => proposals[Number(box.dataset.cleanup)]);
      if (!chosen.length) return;
      apply.disabled = true;
      let done = 0, failed = 0;
      for (const proposal of chosen) {
        const current = await get('items', proposal.id);
        if (!current || !itemActionSessionValid(key)) continue;
        // Recomputed on the current text, so a memo edited meanwhile is never overwritten with stale content.
        const cleaned = removeFiller(current.content);
        if (!cleaned.removed.length) continue;
        const next = withMemoHistory(current, {...current, content: cleaned.content, updatedAt: now()}, now());
        try {
          if (db?.saveEditedItem) await db.saveEditedItem(next, current); else await put('items', next);
          done++;
        } catch (error) {
          failed++;
        }
      }
      closeModal();
      appNotify(`${done} fiche${done > 1 ? 's nettoyées' : ' nettoyée'}${failed ? ` · ${failed} non modifiée${failed > 1 ? 's' : ''} (conflit ou droit)` : ''}.`, {kind: failed ? 'warning' : 'info'});
      if (typeof renderWorkspace === 'function') await renderWorkspace();
    };
    refresh();
  }

  return {open};
})();
