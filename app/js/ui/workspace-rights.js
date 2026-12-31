'use strict';

// Lower part of "Comptes et droits": pick one group, set what it can do in each section. Nothing else.
// People receive their (single) group on their card just above. The server model is unchanged.
const workspaceRights = (() => {
  let controller = null;
  let canLeave = async () => true, show = async () => true, sync = () => {};
  const LEVELS = [['deny', 'Invisible'], ['read', 'Lecture'], ['write', 'Écriture']];
  const SECURITY = ['agents', 'scan.passive', 'scan.active', 'scan.map', 'scan.vulnerability', 'edr', 'remote'];

  function unmount() {
    controller?.abort();
    controller = null;
    canLeave = async () => true; show = async () => true; sync = () => {};
  }

  // first: the group shown when the screen opens ("owner", an id, or null for a person without a group).
  async function mount(root, first) {
    unmount();
    controller = new AbortController();
    const signal = controller.signal;
    const live = () => !signal.aborted && root.isConnected;
    const find = selector => root.querySelector(selector);
    const model = () => WolfGuardPermissions;
    const request = (path, value) => WolfGuardCloud.agentRequest(path, value, { signal });
    root.classList.add('users-manager', 'rights-manager');
    root.innerHTML = `<header class="people-rights-head"><h4>Droits du groupe</h4><p>Ils valent pour tous ses membres. Chaque personne a un seul groupe.</p></header>
      <p id="wgRightsMessage" role="status" class="access-feedback"></p>
      <div class="rights-layout"><aside class="rights-groups" aria-label="Groupes"><div class="rights-groups-bar"><span>Groupes</span><button type="button" class="rights-tool" id="wgRightsNewGroup" aria-label="Nouveau groupe" title="Nouveau groupe">${settingsIcon('plus')}</button><details class="rights-menu" id="wgRightsMenu"><summary class="rights-tool" aria-label="Actions du groupe sélectionné" title="Actions du groupe sélectionné">⋮</summary><div><button type="button" class="settings-btn" data-rights-op="rename">Renommer</button><button type="button" class="settings-btn" data-rights-op="duplicate">Dupliquer</button><button type="button" class="settings-btn access-danger" data-rights-op="remove">Supprimer</button></div></details></div><div id="wgRightsList" class="rights-group-list"><p>Chargement…</p></div></aside>
      <section class="rights-detail" id="wgRightsDetail" aria-label="Droits du groupe" hidden>
        <header class="rights-detail-head"><div><span class="users-eyebrow">GROUPE</span><h4 id="wgRightsName"></h4><p id="wgRightsMembers" class="access-help"></p></div></header>
        <div class="rights-legend" aria-hidden="true"><span data-level="deny">Invisible : la section n’apparaît pas</span><span data-level="read">Lecture : consulter seulement</span><span data-level="write">Écriture : tout faire</span></div>
        <div id="wgRightsRows" class="rights-rows"></div>
        <div class="rights-save-bar" id="wgRightsSaveBar" hidden><div><strong>Modifications en attente</strong><p>Les membres du groupe devront se reconnecter.</p><p id="wgRightsBarMessage" role="alert" class="access-error"></p></div><div class="actions"><button type="button" class="settings-btn" id="wgRightsCancel">Annuler</button><button type="button" class="settings-btn primary" id="wgRightsSave">Enregistrer</button></div></div>
      </section></div>`;

    let groupsState = null;
    let users = [];
    let catalog = null;
    let fleet = null;
    let selected = null;
    let draft = null;
    let original = '';
    let busy = false;

    const message = (text, error = false) => {
      if (!live()) return;
      const node = find('#wgRightsMessage');
      node.textContent = text;
      node.className = error ? 'access-error' : 'access-feedback';
      const bar = find('#wgRightsBarMessage');
      if (bar) bar.textContent = error ? text : '';
    };
    const normalized = policy => JSON.stringify(model().normalizePolicy(policy));
    const businessGroups = () => groupsState.groups.filter(group => !group.preset);
    const builtIn = () => [ownerGroup(), ...['admin', 'default'].map(kind => groupsState.groups.find(group => group.presetKind === kind)).filter(Boolean)];
    const label = group => group.presetKind === 'owner' ? 'Propriétaire' : group.presetKind === 'admin' ? 'Administrateur' : group.presetKind === 'default' ? 'Default' : group.name;
    const frozen = group => !!group?.preset && group.presetKind !== 'admin';
    // The owner account always has every right and belongs to no stored group: shown as a read-only built-in group.
    const ownerGroup = () => {
      const owner = users.find(user => user.role === 'admin');
      return {id: 'owner', name: 'Propriétaire', preset: true, presetKind: 'owner', policy: model().profilePolicy('admin'), memberIds: owner ? [owner.id] : []};
    };
    const current = () => selected === 'owner' ? ownerGroup() : groupsState.groups.find(group => group.id === selected);
    const isDirty = () => !!draft && normalized(draft) !== original;

    canLeave = async () => {
      if (busy) return false;
      if (!isDirty()) return true;
      return appConfirm('Quitter sans enregistrer les modifications de ce groupe ?', { title: 'Modifications en cours', confirmLabel: 'Quitter sans enregistrer' });
    };

    const rows = () => [
      ...catalog.sections.filter(([id]) => !SECURITY.includes(id)).map(([id, name]) => ({ id, name, fleet: false })),
      ...fleet.groups.map(section => ({ id: section.id, name: section.name || 'Sans section', fleet: true, count: Object.values(fleet.assignments).filter(id => id === section.id).length }))
    ];
    const levelOf = row => selected === 'owner' ? 'write' : (row.fleet ? draft.groupLevels?.[row.id] : draft.sections?.[row.id]) ?? 'deny';

    // The security tools have no row of their own: they follow the highest level given on a section of postes.
    function setLevel(row, level) {
      if (row.fleet) {
        draft.groupLevels = { ...(draft.groupLevels || {}), [row.id]: level };
        const given = Object.values(draft.groupLevels);
        const top = given.includes('write') ? 'write' : given.includes('read') ? 'read' : 'deny';
        for (const id of SECURITY) setLevel({ id, fleet: false }, top);
      } else {
        draft.sections = { ...(draft.sections || {}), [row.id]: level };
        // Keep unrelated legacy grants, replace the ones of this section.
        if (draft.legacyGrants) {
          draft.legacyGrants = [
            ...draft.legacyGrants.filter(key => !key.startsWith(row.id + '.')),
            ...(model().LEVEL_ACTIONS[level]?.[row.id] || [])
          ];
        }
      }
      draft.admin = false;
      draft.profile = 'custom';
    }

    function renderList() {
      const groups = [...builtIn(), ...businessGroups()];
      find('#wgRightsList').innerHTML = groups.map(group => `<button type="button" class="rights-group-row" data-rights-group="${esc(group.id)}" aria-pressed="${group.id === selected}"><strong>${esc(label(group))}</strong><small title="${group.memberIds.length} membre(s)">${group.memberIds.length}<span class="rights-sr"> membre(s)</span></small></button>`).join('') || '<p class="access-empty">Aucun groupe. Crée-en un pour commencer.</p>';
    }

    function renderRows() {
      let previous = null;
      find('#wgRightsRows').innerHTML = rows().map(row => {
        const kind = row.fleet ? 'Postes' : 'Application';
        const band = kind !== previous ? `<h5 class="rights-band" data-kind="${kind}">${kind === 'Postes' ? 'Sections de postes · ce que le groupe voit de la flotte' : 'Sections de l’application'}</h5>` : '';
        previous = kind;
        const level = levelOf(row);
        return band + `<div class="rights-row" data-rights-row="${esc(row.id)}" data-kind="${kind}"><span class="rights-row-name">${esc(row.name)}${row.fleet ? `<small>${row.count} poste(s)</small>` : ''}</span><div class="rights-levels" role="group" aria-label="Niveau pour ${esc(row.name)}">${LEVELS.map(([value, label]) => `<button type="button" data-rights-row-id="${esc(row.id)}" data-rights-fleet="${row.fleet}" data-level="${value}" aria-pressed="${value === level}">${label}</button>`).join('')}</div></div>`;
      }).join('');
    }

    function refreshDirty() {
      find('#wgRightsSaveBar').hidden = !isDirty();
    }

    function select(id) {
      selected = id;
      const group = current();
      renderList();
      find('#wgRightsDetail').hidden = !group;
      find('#wgRightsMenu').open = false;
      find('#wgRightsMenu').hidden = !group || group.presetKind === 'owner';
      if (!group) { draft = null; original = ''; return; }
      draft = structuredClone(group.policy);
      original = normalized(group.policy);
      const locked = frozen(group);
      find('#wgRightsDetail').dataset.locked = String(locked);
      find('#wgRightsDetail').dataset.kind = group.presetKind || 'custom';
      for (const button of find('#wgRightsMenu').querySelectorAll('[data-rights-op]')) button.hidden = !!group.preset && (group.presetKind === 'owner' || button.dataset.rightsOp !== 'duplicate');
      find('#wgRightsName').textContent = label(group);
      const names = users.filter(user => group.memberIds.includes(user.id)).map(user => user.username);
      find('#wgRightsMembers').textContent = names.length ? 'Membres : ' + names.join(', ') : 'Aucun membre. Attribue ce groupe à une personne sur sa fiche, juste au-dessus.';
      renderRows();
      refreshDirty();
    }

    // The accounts above show the same groups: they are told of every change.
    function adopt(state, keep = selected) {
      groupsState = state;
      root.dispatchEvent(new CustomEvent('wolfguard-groups', { bubbles: true, detail: state }));
      const groups = [...builtIn(), ...businessGroups()];
      select(groups.some(group => group.id === keep) ? keep : businessGroups()[0]?.id || groups[0]?.id || null);
    }

    show = async id => {
      if (!groupsState) { first = id; return true; }
      if (id === selected) return true;
      if (!await canLeave() || !live()) return false;
      select(id);
      return true;
    };
    // Someone changed group above: same list, new revision, and the levels being edited are kept.
    sync = (state, people) => {
      if (!groupsState || busy) return;
      groupsState = state; users = people;
      if (isDirty()) renderList(); else select(current() ? selected : null);
    };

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
        adopt(state, first);
        if (first === null) select(null);
        message('');
      } catch (error) {
        message(error.message, true);
        find('#wgRightsList').textContent = '';
      }
    }

    find('#wgRightsList').addEventListener('click', async event => {
      const button = event.target.closest('[data-rights-group]');
      if (!button || button.dataset.rightsGroup === selected || busy) return;
      if (!await canLeave() || !live()) return;
      select(button.dataset.rightsGroup);
    }, { signal });

    find('#wgRightsRows').addEventListener('click', event => {
      const button = event.target.closest('[data-rights-row-id]');
      if (!button || !draft || frozen(current())) return;
      setLevel({ id: button.dataset.rightsRowId, fleet: button.dataset.rightsFleet === 'true' }, button.dataset.level);
      renderRows();
      refreshDirty();
      find(`[data-rights-row-id="${CSS.escape(button.dataset.rightsRowId)}"][data-level="${button.dataset.level}"]`)?.focus({ preventScroll: true });
    }, { signal });

    async function structural(operation, value, success, keep) {
      if (busy || !groupsState) return;
      if (!await canLeave() || !live()) return;
      busy = true;
      try {
        const before = new Set(groupsState.groups.map(group => group.id));
        const result = await request('users/groups/' + operation, { ...value, revision: groupsState.revision });
        if (!live()) return;
        if (result.reconnect) { await lockApplication(); return; }
        const created = result.groups.find(group => !before.has(group.id));
        adopt(result, created?.id || keep);
        message(success);
      } catch (error) {
        message(error.message, true);
      } finally {
        busy = false;
      }
    }

    find('#wgRightsNewGroup').onclick = async () => {
      const name = await appPrompt('Nom du groupe', '', { title: 'Nouveau groupe', confirmLabel: 'Créer' });
      if (name !== null) await structural('create', { name }, 'Groupe créé sans droits : règle ses niveaux ci-contre.');
    };

    find('#wgRightsMenu').addEventListener('click', async event => {
      const button = event.target.closest('[data-rights-op]');
      const group = current();
      if (!button || !group) return;
      find('#wgRightsMenu').open = false;
      const op = button.dataset.rightsOp;
      if (op === 'rename') {
        const name = await appPrompt('Nom du groupe', group.name, { title: 'Renommer', confirmLabel: 'Enregistrer' });
        if (name !== null) await structural('rename', { id: group.id, name }, 'Groupe renommé.', group.id);
      } else if (op === 'duplicate') {
        const name = await appPrompt('Nom de la copie', group.name + ' (copie)', { title: 'Dupliquer le groupe', confirmLabel: 'Créer' });
        if (name !== null) await structural('duplicate', { id: group.id, name }, 'Groupe dupliqué avec ses droits, sans membres.');
      } else if (op === 'remove') {
        if (group.memberIds.length) { message('Ce groupe a encore des membres : change d’abord leur groupe sur leur fiche.', true); return; }
        if (await appConfirm('Supprimer le groupe « ' + group.name + ' » ?', { title: 'Supprimer le groupe', confirmLabel: 'Supprimer', danger: true })) await structural('remove', { id: group.id }, 'Groupe supprimé.');
      }
    }, { signal });

    // The actions menu closes on an outside click or Escape.
    document.addEventListener('click', event => { const menu = find('#wgRightsMenu'); if (menu && !menu.contains(event.target)) menu.open = false; }, { signal });
    find('#wgRightsMenu').addEventListener('keydown', event => { if (event.key === 'Escape') { event.stopPropagation(); find('#wgRightsMenu').open = false; find('#wgRightsMenu summary').focus(); } }, { signal });

    find('#wgRightsCancel').onclick = () => {
      if (busy) return;
      select(selected);
      message('Modifications annulées.');
    };

    find('#wgRightsSave').onclick = async () => {
      if (busy || !isDirty()) return;
      busy = true;
      find('#wgRightsSave').disabled = true;
      try {
        const result = await request('users/groups/policy', { id: selected, revision: groupsState.revision, policy: model().normalizePolicy(draft), reason: '' });
        if (!live()) return;
        if (result.reconnect) { await lockApplication(); return; }
        adopt(result);
        message('Droits enregistrés. Les membres du groupe devront se reconnecter.');
      } catch (error) {
        message(/groupe automatique/.test(error.message) && current()?.presetKind === 'admin' ? 'Le serveur n’est pas encore à jour : modifier le groupe Administrateur demande sa mise à jour.' : error.message, true);
      } finally {
        busy = false;
        if (live()) find('#wgRightsSave').disabled = false;
      }
    };

    await load();
  }

  return { mount, unmount, beforeLeave: () => canLeave(), show: id => show(id), sync: (state, people) => sync(state, people) };
})();
