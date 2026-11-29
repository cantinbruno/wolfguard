'use strict';

// "Droits" screen: one matrix of business groups x sections, and one grid of users x groups.
// A group carries the rights; a user only receives groups. Everything is saved with one button.
// The server model (groups, policies, memberships, audit journal) is unchanged.
const workspaceRights = (() => {
  let controller = null;
  let canLeave = async () => true;
  const LEVELS = [['deny', 'Invisible'], ['read', 'Lecture'], ['write', 'Écriture']];
  const SECURITY = ['agents', 'scan.passive', 'scan.active', 'scan.map', 'scan.vulnerability', 'edr', 'remote'];

  function unmount() {
    controller?.abort();
    controller = null;
    canLeave = async () => true;
  }

  async function mount(root) {
    unmount();
    controller = new AbortController();
    const signal = controller.signal;
    const live = () => !signal.aborted && root.isConnected;
    const find = selector => root.querySelector(selector);
    const model = () => WolfGuardPermissions;
    const request = (path, value) => WolfGuardCloud.agentRequest(path, value, { signal });
    root.classList.add('users-manager', 'rights-manager');
    root.innerHTML = `<header class="settings-panel-head users-manager-heading"><div><div class="settings-heading">${settingsIcon('shield-check')}<h3>Droits</h3></div><p>1. Règle ce que chaque groupe peut faire. 2. Place chaque personne dans un ou plusieurs groupes. Ce qui n’est pas accordé reste invisible.</p></div><div class="actions"><button type="button" class="settings-btn" id="wgRightsTemplates">Groupes types</button><button type="button" class="settings-btn primary" id="wgRightsNewGroup">${settingsIcon('plus')}Nouveau groupe</button></div></header>
      <p id="wgRightsMessage" role="status" class="access-feedback"></p>
      <section class="rights-block" aria-labelledby="wgRightsMatrixTitle"><h4 id="wgRightsMatrixTitle">Ce que peut faire chaque groupe</h4><div class="rights-scroll" id="wgRightsMatrix" tabindex="0" role="region" aria-label="Matrice des droits par groupe"><p>Chargement…</p></div></section>
      <section class="rights-block" aria-labelledby="wgRightsUsersTitle"><h4 id="wgRightsUsersTitle">Qui est dans quel groupe</h4><div class="rights-scroll" id="wgRightsUsers" tabindex="0" role="region" aria-label="Groupes de chaque utilisateur"></div></section>
      <section class="rights-block rights-effective-panel" id="wgRightsEffective" aria-live="polite" hidden></section>
      <div class="rights-save-bar" id="wgRightsSaveBar" hidden><div><strong id="wgRightsDraft" role="status"></strong><p>Les personnes concernées devront se reconnecter.</p></div><div class="actions"><button type="button" class="settings-btn" id="wgRightsCancel">Annuler</button><button type="button" class="settings-btn primary" id="wgRightsSave">Enregistrer</button></div></div>`;

    let groupsState = null;
    let users = [];
    let catalog = null;
    let fleet = null;
    let drafts = new Map();     // group id -> edited policy
    let originals = new Map();  // group id -> normalized JSON of the saved policy
    let members = new Map();    // user id -> Set of group ids (edited)
    let savedMembers = new Map();
    let busy = false;

    const message = (text, error = false) => {
      if (!live()) return;
      const node = find('#wgRightsMessage');
      node.textContent = text;
      node.className = error ? 'access-error' : 'access-feedback';
    };
    const normalized = policy => JSON.stringify(model().normalizePolicy(policy));
    const businessGroups = () => groupsState.groups.filter(group => !group.preset);
    const adminGroup = () => groupsState.groups.find(group => group.presetKind === 'admin');
    const memberColumns = () => [...(adminGroup() ? [adminGroup()] : []), ...businessGroups()];
    const editableUsers = () => users.filter(user => user.role !== 'admin');
    const sameSet = (a, b) => a.size === b.size && [...a].every(value => b.has(value));
    const changedGroups = () => [...drafts.entries()].filter(([id, policy]) => normalized(policy) !== originals.get(id)).map(([id]) => id);
    const changedUsers = () => [...members.entries()].filter(([id, set]) => !sameSet(set, savedMembers.get(id) || new Set())).map(([id]) => id);
    const isDirty = () => changedGroups().length > 0 || changedUsers().length > 0;

    canLeave = async () => {
      if (busy) return false;
      if (!isDirty()) return true;
      return appConfirm('Quitter sans enregistrer les modifications de droits ?', { title: 'Modifications en cours', confirmLabel: 'Quitter sans enregistrer' });
    };

    function levelOf(policy, row) {
      if (row.fleet) return policy.groupLevels?.[row.id] ?? 'deny';
      return policy.sections?.[row.id] ?? 'deny';
    }

    function setLevel(policy, row, level) {
      if (row.fleet) {
        policy.groupLevels = { ...(policy.groupLevels || {}), [row.id]: level };
      } else {
        policy.sections = { ...(policy.sections || {}), [row.id]: level };
        // Keep unrelated legacy grants, replace the ones of this section.
        if (policy.legacyGrants) {
          policy.legacyGrants = [
            ...policy.legacyGrants.filter(key => !key.startsWith(row.id + '.')),
            ...(model().LEVEL_ACTIONS[level]?.[row.id] || [])
          ];
        }
      }
      policy.admin = false;
      policy.profile = 'custom';
    }

    const rows = () => [
      ...catalog.sections.map(([id, name]) => ({ id, name, fleet: false, security: SECURITY.includes(id) })),
      ...fleet.groups.map(section => ({ id: section.id, name: section.name || 'Sans section', fleet: true, count: Object.values(fleet.assignments).filter(id => id === section.id).length }))
    ];

    function renderMatrix() {
      const groups = businessGroups();
      if (!groups.length) {
        find('#wgRightsMatrix').innerHTML = '<p class="access-empty">Aucun groupe. Crée un groupe (ou utilise « Groupes types ») pour commencer.</p>';
        return;
      }
      const head = '<tr><th scope="col" class="rights-corner">Section</th>' + groups.map(group => {
        const count = groupsState.groups.find(row => row.id === group.id).memberIds.length;
        return `<th scope="col" data-rights-group="${esc(group.id)}"><div class="rights-group-head"><strong title="${esc(group.name)}">${esc(group.name)}</strong><small>${count} membre(s)</small><select class="rights-all" data-rights-all="${esc(group.id)}" aria-label="Appliquer un niveau à toutes les sections du groupe ${esc(group.name)}"><option value="">Tout régler…</option>${LEVELS.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select><details class="rights-group-menu"><summary aria-label="Gérer le groupe ${esc(group.name)}">⋯</summary><div><button type="button" class="settings-btn" data-rights-op="rename" data-rights-id="${esc(group.id)}">Renommer</button><button type="button" class="settings-btn" data-rights-op="duplicate" data-rights-id="${esc(group.id)}">Dupliquer</button><button type="button" class="settings-btn access-danger" data-rights-op="remove" data-rights-id="${esc(group.id)}">Supprimer</button></div></details></div></th>`;
      }).join('') + '</tr>';
      let previous = null;
      const body = rows().map(row => {
        const kind = row.fleet ? 'Postes' : row.security ? 'Sécurité' : 'Application';
        const band = kind !== previous ? `<tr class="rights-band"><th colspan="${groups.length + 1}" scope="colgroup">${kind === 'Postes' ? 'Sections de postes (ce que le groupe voit de la flotte)' : kind === 'Sécurité' ? 'Outils de sécurité' : 'Application'}</th></tr>` : '';
        previous = kind;
        return band + `<tr data-rights-row="${esc(row.id)}"><th scope="row">${esc(row.name)}${row.fleet ? `<small>${row.count} poste(s)</small>` : ''}</th>` + groups.map(group => {
          const level = levelOf(drafts.get(group.id), row);
          return `<td><select class="rights-level" data-rights-cell data-rights-group-id="${esc(group.id)}" data-rights-row-id="${esc(row.id)}" data-rights-fleet="${row.fleet}" data-level="${level}" aria-label="${esc(row.name)} pour ${esc(group.name)}">${LEVELS.map(([value, label]) => `<option value="${value}" ${value === level ? 'selected' : ''}>${label}</option>`).join('')}</select></td>`;
        }).join('') + '</tr>';
      }).join('');
      find('#wgRightsMatrix').innerHTML = `<table class="rights-table"><thead>${head}</thead><tbody>${body}</tbody></table>`;
    }

    function renderUsers() {
      const columns = memberColumns();
      const list = editableUsers();
      if (!list.length) {
        find('#wgRightsUsers').innerHTML = '<p class="access-empty">Aucun compte à affecter. Crée des comptes dans « Utilisateurs et droits ».</p>';
        return;
      }
      const head = '<tr><th scope="col" class="rights-corner">Utilisateur</th>' + columns.map(group => `<th scope="col"><div class="rights-group-head"><strong title="${esc(group.name)}">${esc(group.presetKind === 'admin' ? 'Administrateur' : group.name)}</strong></div></th>`).join('') + '<th scope="col">Détail</th></tr>';
      const body = list.map(user => `<tr data-rights-user="${esc(user.id)}"><th scope="row"><span class="rights-user-name">${esc(user.username)}</span>${user.disabled ? '<small>Désactivé</small>' : user.credentialPending ? '<small>À activer</small>' : ''}</th>` + columns.map(group => `<td><input type="checkbox" class="rights-member" data-rights-member data-rights-user-id="${esc(user.id)}" data-rights-group-id="${esc(group.id)}" aria-label="${esc(user.username)} dans ${esc(group.presetKind === 'admin' ? 'Administrateur' : group.name)}" ${members.get(user.id)?.has(group.id) ? 'checked' : ''}></td>`).join('') + `<td><button type="button" class="settings-btn" data-rights-effective="${esc(user.id)}">Droits effectifs</button></td></tr>`).join('');
      find('#wgRightsUsers').innerHTML = `<table class="rights-table rights-users-table"><thead>${head}</thead><tbody>${body}</tbody></table><p class="access-help">Les droits d’une personne s’additionnent entre ses groupes. Le propriétaire a toujours tous les droits.</p>`;
    }

    function refreshDirty() {
      const groupCount = changedGroups().length, userCount = changedUsers().length;
      find('#wgRightsSaveBar').hidden = !(groupCount || userCount);
      find('#wgRightsDraft').textContent = [groupCount ? groupCount + ' groupe(s) modifié(s)' : '', userCount ? userCount + ' utilisateur(s) modifié(s)' : ''].filter(Boolean).join(' · ');
      root.querySelectorAll('[data-rights-group]').forEach(cell => cell.classList.toggle('rights-changed', changedGroups().includes(cell.dataset.rightsGroup)));
      root.querySelectorAll('[data-rights-user]').forEach(row => row.classList.toggle('rights-changed', changedUsers().includes(row.dataset.rightsUser)));
    }

    function adopt(state) {
      groupsState = state;
      drafts = new Map();
      originals = new Map();
      for (const group of businessGroups()) {
        drafts.set(group.id, structuredClone(group.policy));
        originals.set(group.id, normalized(group.policy));
      }
      members = new Map();
      savedMembers = new Map();
      for (const user of editableUsers()) {
        const ids = new Set(state.groups.filter(group => group.memberIds.includes(user.id)).map(group => group.id));
        members.set(user.id, new Set(ids));
        savedMembers.set(user.id, new Set(ids));
      }
    }

    async function load() {
      try {
        const [state, accounts, permissionCatalog, sections] = await Promise.all([
          workspaceGroups.ensure(signal),
          request('users'),
          request('users/permissions'),
          request('agents/groups')
        ]);
        if (!live()) return;
        users = accounts.users;
        catalog = permissionCatalog;
        fleet = sections;
        adopt(state);
        renderMatrix();
        renderUsers();
        refreshDirty();
        message('');
      } catch (error) {
        message(error.message, true);
        find('#wgRightsMatrix').textContent = '';
      }
    }

    // Matrix edits stay local until "Enregistrer".
    find('#wgRightsMatrix').addEventListener('change', event => {
      const all = event.target.closest('[data-rights-all]');
      if (all) {
        if (!all.value) return;
        const policy = drafts.get(all.dataset.rightsAll);
        for (const row of rows()) setLevel(policy, row, all.value);
        renderMatrix();
        refreshDirty();
        return;
      }
      const cell = event.target.closest('[data-rights-cell]');
      if (!cell) return;
      const policy = drafts.get(cell.dataset.rightsGroupId);
      setLevel(policy, { id: cell.dataset.rightsRowId, fleet: cell.dataset.rightsFleet === 'true' }, cell.value);
      cell.dataset.level = cell.value;
      refreshDirty();
    }, { signal });

    find('#wgRightsUsers').addEventListener('change', event => {
      const box = event.target.closest('[data-rights-member]');
      if (!box) return;
      const set = members.get(box.dataset.rightsUserId);
      if (box.checked) set.add(box.dataset.rightsGroupId);
      else set.delete(box.dataset.rightsGroupId);
      refreshDirty();
    }, { signal });

    async function structural(operation, value, success) {
      if (busy || !groupsState) return;
      if (isDirty()) { message('Enregistre ou annule les modifications en cours avant de gérer les groupes.', true); return; }
      busy = true;
      try {
        const result = await request('users/groups/' + operation, { ...value, revision: groupsState.revision });
        if (!live()) return;
        if (result.reconnect) { await lockApplication(); return; }
        adopt(result);
        renderMatrix();
        renderUsers();
        refreshDirty();
        message(success);
      } catch (error) {
        message(error.message, true);
      } finally {
        busy = false;
      }
    }

    find('#wgRightsNewGroup').onclick = async () => {
      const name = await appPrompt('Nom du groupe', '', { title: 'Nouveau groupe', confirmLabel: 'Créer' });
      if (name !== null) await structural('create', { name }, 'Groupe créé sans droits. Règle ses niveaux dans la matrice.');
    };

    // Ready-made groups: reader and editor over every section; rights stay editable afterwards.
    find('#wgRightsTemplates').onclick = async () => {
      if (busy || !groupsState) return;
      if (isDirty()) { message('Enregistre ou annule les modifications en cours avant de créer des groupes.', true); return; }
      const templates = [['Lecteurs', 'read'], ['Éditeurs', 'write']].filter(([name]) => !businessGroups().some(group => group.name.toLocaleLowerCase() === name.toLocaleLowerCase()));
      if (!templates.length) { message('Les groupes « Lecteurs » et « Éditeurs » existent déjà.'); return; }
      busy = true;
      try {
        let state = groupsState;
        for (const [name, level] of templates) {
          const before = new Set(state.groups.map(group => group.id));
          state = await request('users/groups/create', { name, revision: state.revision });
          const created = state.groups.find(group => !before.has(group.id));
          const policy = structuredClone(created.policy);
          for (const row of rows()) setLevel(policy, row, level === 'write' && row.id === 'users' ? 'read' : level);
          state = await request('users/groups/policy', { id: created.id, revision: state.revision, policy: model().normalizePolicy(policy), reason: 'Groupe type ' + name });
        }
        if (!live()) return;
        adopt(state);
        renderMatrix();
        renderUsers();
        refreshDirty();
        message('Groupes types créés : ajuste leurs niveaux si besoin, puis place les personnes dedans.');
      } catch (error) {
        message(error.message, true);
      } finally {
        busy = false;
      }
    };

    find('#wgRightsMatrix').addEventListener('click', async event => {
      const button = event.target.closest('[data-rights-op]');
      if (!button) return;
      const id = button.dataset.rightsId, group = groupsState.groups.find(row => row.id === id), op = button.dataset.rightsOp;
      if (op === 'rename') {
        const name = await appPrompt('Nom du groupe', group.name, { title: 'Renommer', confirmLabel: 'Enregistrer' });
        if (name !== null) await structural('rename', { id, name }, 'Groupe renommé.');
      } else if (op === 'duplicate') {
        const name = await appPrompt('Nom de la copie', group.name + ' (copie)', { title: 'Dupliquer le groupe', confirmLabel: 'Créer' });
        if (name !== null) await structural('duplicate', { id, name }, 'Groupe dupliqué avec ses droits, sans membres.');
      } else if (op === 'remove') {
        if (await appConfirm('Supprimer le groupe « ' + group.name + ' » ? Il doit être vide.', { title: 'Supprimer le groupe', confirmLabel: 'Supprimer', danger: true })) await structural('remove', { id }, 'Groupe supprimé.');
      }
    }, { signal });

    find('#wgRightsUsers').addEventListener('click', async event => {
      const button = event.target.closest('[data-rights-effective]');
      if (!button) return;
      const user = users.find(row => row.id === button.dataset.rightsEffective);
      button.disabled = true;
      try {
        const result = await request('users/groups/effective?userId=' + encodeURIComponent(user.id));
        if (!live()) return;
        const sections = [...new Set(result.actions.map(action => action.section))];
        const summary = sections.map(section => {
          const actions = result.actions.filter(action => action.section === section);
          const allowed = actions.filter(action => action.allowed).length;
          const level = allowed === 0 ? 'Invisible' : allowed === actions.length ? 'Écriture' : 'Lecture / partiel';
          return `<div class="effective-right" data-allowed="${allowed > 0}"><span>${esc(actions[0].sectionLabel)}<small>${esc([...new Set(actions.flatMap(action => action.sources.map(source => source.name)))].join(', ') || 'Aucun groupe')}</small></span><b>${level}</b></div>`;
        }).join('');
        const panel = find('#wgRightsEffective');
        panel.innerHTML = `<header><h4>Droits effectifs · ${esc(user.username)}</h4><button type="button" class="settings-btn" id="wgRightsEffectiveClose">Fermer</button></header><p class="access-help">Enregistré sur le serveur, groupes hérités compris.</p><div class="rights-effective">${summary}</div>`;
        panel.hidden = false;
        find('#wgRightsEffectiveClose').onclick = () => { panel.hidden = true; panel.replaceChildren(); button.focus(); };
        panel.scrollIntoView({ block: 'nearest' });
      } catch (error) {
        message(error.message, true);
      } finally {
        button.disabled = false;
      }
    }, { signal });

    find('#wgRightsCancel').onclick = () => {
      if (busy) return;
      adopt(groupsState);
      renderMatrix();
      renderUsers();
      refreshDirty();
      message('Modifications annulées.');
    };

    find('#wgRightsSave').onclick = async () => {
      if (busy || !isDirty()) return;
      busy = true;
      find('#wgRightsSave').disabled = true;
      try {
        let state = groupsState, reconnect = false;
        for (const id of changedGroups()) {
          state = await request('users/groups/policy', { id, revision: state.revision, policy: model().normalizePolicy(drafts.get(id)), reason: '' });
          reconnect = reconnect || state.reconnect;
        }
        for (const id of changedUsers()) {
          const original = savedMembers.get(id);
          // Automatic groups that are not shown in the grid keep their current membership.
          const shown = new Set(memberColumns().map(group => group.id));
          const hidden = [...original].filter(groupId => !shown.has(groupId));
          state = await request('users/groups/memberships', { userId: id, groupIds: [...hidden, ...members.get(id)], revision: state.revision });
          reconnect = reconnect || state.reconnect;
        }
        if (!live()) return;
        if (reconnect) { await lockApplication(); return; }
        adopt(state);
        renderMatrix();
        renderUsers();
        refreshDirty();
        message('Droits enregistrés. Les personnes concernées ont été déconnectées et devront se reconnecter.');
      } catch (error) {
        message(error.message + ' Rien d’autre n’a été appliqué ; recharge puis réessaie.', true);
        await load();
      } finally {
        busy = false;
        if (live()) find('#wgRightsSave').disabled = false;
      }
    };

    await load();
  }

  return { mount, unmount, beforeLeave: () => canLeave() };
})();
