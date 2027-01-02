'use strict';

// Section Projet: for now one ranked list of ideas. The order of the list is the ranking (1 = best); it is kept in the workspace settings
// and shared by every account: each change starts again from the latest list, so nobody erases what someone else just added.
window.projetWorkspace = (() => {
  const KEY = 'projet.ideas';
  const arrow = up => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + (up ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6') + '"/></svg>';
  let ideas = [], editing = null, dragged = null;

  const latest = async () => { const stored = await setting(KEY, []); return Array.isArray(stored) ? structuredClone(stored) : []; };
  const change = async edit => {
    try { ideas = await latest(); edit(); await setSetting(KEY, ideas); }
    catch (error) { ideas = await latest(); appNotify('Idée non enregistrée : ' + error.message, {kind: 'error'}); }
    paint();
  };
  const row = (idea, index) => editing === idea.id
    ? '<li class="projet-idea-row is-editing" data-id="' + esc(idea.id) + '"><span class="projet-rank">' + (index + 1) + '</span><form class="projet-edit" data-edit="' + esc(idea.id) + '" novalidate>' +
      '<input name="title" maxlength="120" required value="' + esc(idea.title) + '" aria-label="Idée"><textarea name="note" maxlength="1000" rows="2" aria-label="Détails">' + esc(idea.note || '') + '</textarea>' +
      '<span class="projet-actions"><button type="submit" class="primary">Enregistrer</button><button type="button" class="settings-btn" data-cancel>Annuler</button></span></form></li>'
    : '<li class="projet-idea-row" draggable="true" data-id="' + esc(idea.id) + '"><span class="projet-rank">' + (index + 1) + '</span>' +
      '<span class="projet-text"><strong>' + esc(idea.title) + '</strong>' + (idea.note ? '<small>' + esc(idea.note) + '</small>' : '') + '</span>' +
      '<span class="projet-actions"><button type="button" class="dns-icon-btn" data-move="-1" aria-label="Monter" title="Monter"' + (index ? '' : ' disabled') + '>' + arrow(true) + '</button>' +
      '<button type="button" class="dns-icon-btn" data-move="1" aria-label="Descendre" title="Descendre"' + (index < ideas.length - 1 ? '' : ' disabled') + '>' + arrow(false) + '</button>' +
      '<button type="button" class="dns-icon-btn" data-edit-btn aria-label="Modifier" title="Modifier">' + ITEM_ACTION_ICONS.edit + '</button>' +
      '<button type="button" class="dns-icon-btn is-danger" data-delete aria-label="Supprimer" title="Supprimer">' + ITEM_ACTION_ICONS.delete + '</button></span></li>';

  const paint = () => {
    const list = $('#projetList');
    if (list) list.innerHTML = ideas.length ? ideas.map(row).join('') : '<li class="dns-empty-row">Aucune idée pour le moment. Ajoute la première ci-dessus.</li>';
  };
  const place = id => ideas.findIndex(idea => idea.id === id);
  const move = (id, target) => change(() => {
    const from = place(id), to = target(from);
    if (from < 0 || to < 0 || to >= ideas.length || from === to) return;
    ideas.splice(to, 0, ...ideas.splice(from, 1));
  });

  return {
    async render() {
      ideas = await latest();
      editing = null;
      $('#content').innerHTML = '<div class="toolbox-network-workspace"><div id="detailHost"><div class="network-tools-page">' +
        '<header class="network-tool-heading"><span class="toolbox-page-symbol" aria-hidden="true">' + workspaceSectionIcon('projet') + '</span><div><h2>Projet</h2><p>Liste commune à tous les comptes : chacun peut ajouter, modifier et classer. La première de la liste est la meilleure. Monte, descends ou glisse-les pour changer le rang.</p></div></header>' +
        '<form id="projetAdd" class="projet-add" novalidate><input name="title" maxlength="120" required placeholder="Nouvelle idée" aria-label="Nouvelle idée" autocomplete="off"><input name="note" maxlength="1000" placeholder="Détails (facultatif)" aria-label="Détails" autocomplete="off"><button type="submit" class="primary">+ Ajouter</button></form>' +
        '<section class="dns-records-panel"><h3>Classement des idées</h3><ul id="projetList" class="dns-records"></ul></section></div></div></div>';
      paint();
      $('#projetAdd').onsubmit = event => {
        event.preventDefault();
        const form = event.target, title = form.title.value.trim();
        if (!title) { form.title.focus(); return; }
        const idea = {id: crypto.randomUUID(), title, note: form.note.value.trim()};
        change(() => ideas.push(idea)); form.reset(); form.title.focus();
      };
      const list = $('#projetList');
      list.onclick = async event => {
        const li = event.target.closest('[data-id]');
        if (!li) return;
        const id = li.dataset.id, index = ideas.findIndex(idea => idea.id === id), move1 = event.target.closest('[data-move]');
        if (move1) move(id, from => from + Number(move1.dataset.move));
        else if (event.target.closest('[data-edit-btn]')) { editing = id; paint(); list.querySelector('[data-edit] input')?.focus(); }
        else if (event.target.closest('[data-cancel]')) { editing = null; paint(); }
        else if (event.target.closest('[data-delete]') && await appConfirm('Supprimer l’idée « ' + ideas[index].title + ' » ?', {title: 'Supprimer l’idée', confirmLabel: 'Supprimer', danger: true})) {
          change(() => { ideas = ideas.filter(idea => idea.id !== id); });
        }
      };
      list.onsubmit = event => {
        event.preventDefault();
        const id = event.target.dataset.edit, title = event.target.title.value.trim(), note = event.target.note.value.trim();
        if (!title) return;
        editing = null;
        change(() => { const idea = ideas[place(id)]; if (!idea) throw new Error('quelqu’un vient de la supprimer.'); Object.assign(idea, {title, note}); });
      };
      list.ondragstart = event => { dragged = event.target.closest('[data-id]')?.dataset.id || null; };
      list.ondragover = event => { if (dragged) event.preventDefault(); };
      list.ondrop = event => {
        event.preventDefault();
        const target = event.target.closest('[data-id]');
        if (dragged && target) { const over = target.dataset.id; move(dragged, () => place(over)); }
        dragged = null;
      };
    }
  };
})();
