'use strict';

// Display and management of memo tags: coloured chips, and the « Gérer les étiquettes » window
// (rename, merge, remove, choose the colour). Colours live in the workspace settings ('memoTagColors').
function memoTagColors() {
  try {
    const stored = typeof settingsCache !== 'undefined' ? settingsCache.get('memoTagColors') : null;
    return stored && typeof stored === 'object' ? stored : {};
  } catch { return {}; }
}

function memoTagChipsHTML(tags, limit = 3) {
  const list = Array.isArray(tags) ? tags : [];
  if (!list.length) return '';
  const colors = memoTagColors();
  const shown = list.slice(0, limit).map(tag => '<span class="memo-tag" data-color="' + memoTagColor(tag, colors) + '">' + esc(tag) + '</span>').join('');
  return '<span class="memo-tags">' + shown + (list.length > limit ? '<span class="memo-tag memo-tag-more" title="' + esc(list.slice(limit).join(', ')) + '">+' + (list.length - limit) + '</span>' : '') + '</span>';
}

const MEMO_TAG_COLOR_LABELS = {blue: 'Bleu', green: 'Vert', amber: 'Ambre', red: 'Rouge', violet: 'Violet', cyan: 'Cyan', pink: 'Rose', slate: 'Gris'};

async function manageMemoTags() {
  const key = state.vaultKey;
  const draw = async () => {
    const items = await all('items');
    if (!itemActionSessionValid(key)) return;
    const tags = collectMemoTags(items), colors = memoTagColors();
    modal('Gérer les étiquettes', `<p class="muted">Renommer une étiquette vers un nom existant les fusionne. Supprimer une étiquette ne supprime aucune fiche.</p>
      <div class="memo-tag-manager">${tags.length ? tags.map((entry, index) => `<div class="memo-tag-row" data-tag-index="${index}">
        <span class="memo-tag" data-color="${memoTagColor(entry.tag, colors)}">${esc(entry.tag)}</span><small>${entry.count} fiche${entry.count > 1 ? 's' : ''}</small>
        <select aria-label="Couleur de ${esc(entry.tag)}" data-tag-color="${index}">${MEMO_TAG_COLORS.map(color => `<option value="${color}" ${memoTagColor(entry.tag, colors) === color ? 'selected' : ''}>${MEMO_TAG_COLOR_LABELS[color]}</option>`).join('')}</select>
        <button type="button" class="secondary" data-tag-rename="${index}">Renommer</button><button type="button" class="secondary" data-tag-remove="${index}">Retirer</button></div>`).join('') : '<p class="muted">Aucune étiquette pour le moment. Ajoute-en depuis l’éditeur d’une fiche.</p>'}</div>
      <div class="actions"><button type="button" class="secondary" data-wg-click="closeModal()">Fermer</button></div>`);
    const root = $('#modalRoot');
    root.querySelectorAll('[data-tag-color]').forEach(select => select.onchange = async () => {
      const entry = tags[Number(select.dataset.tagColor)];
      await setSetting('memoTagColors', {...memoTagColors(), [entry.tag]: select.value});
      await draw();
      if (typeof renderWorkspace === 'function') renderWorkspace();
    });
    root.querySelectorAll('[data-tag-rename]').forEach(button => button.onclick = async () => {
      const entry = tags[Number(button.dataset.tagRename)];
      const name = await appPrompt('Nouveau nom de l’étiquette « ' + entry.tag + ' »', entry.tag, {title: 'Renommer l’étiquette'});
      if (name === null || !itemActionSessionValid(key)) return;
      const target = normalizeMemoTags([name])[0];
      if (!target || target === entry.tag) return;
      await applyTagChange(retagMemos(await all('items'), entry.tag, target));
      const stored = memoTagColors();
      if (stored[entry.tag] && !stored[target]) await setSetting('memoTagColors', {...stored, [target]: stored[entry.tag]});
      await draw();
      if (typeof renderWorkspace === 'function') renderWorkspace();
    });
    root.querySelectorAll('[data-tag-remove]').forEach(button => button.onclick = async () => {
      const entry = tags[Number(button.dataset.tagRemove)];
      if (!await appConfirm('Retirer l’étiquette « ' + entry.tag + ' » de ' + entry.count + ' fiche' + (entry.count > 1 ? 's' : '') + ' ?', {title: 'Retirer l’étiquette', confirmLabel: 'Retirer', danger: true}) || !itemActionSessionValid(key)) return;
      await applyTagChange(retagMemos(await all('items'), entry.tag, ''));
      await draw();
      if (typeof renderWorkspace === 'function') renderWorkspace();
    });
  };
  await draw();
}

async function applyTagChange(records) {
  if (!records.length) return;
  if (db?.native) await db.batch(records.map(record => ({action: 'put', store: 'items', record})));
  else for (const record of records) await put('items', record);
}
