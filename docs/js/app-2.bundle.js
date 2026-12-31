/* js/ui/workspace-groups.js */
'use strict';

// Shared loader of the access-group state (the screens live in workspace-rights.js and workspace-users.js).
const workspaceGroups=(()=>{
  const request=(path='',value,signal)=>WolfGuardCloud.agentRequest('users/groups'+path,value,{signal});
  async function ensure(signal){
    await WolfGuardFleetGroups.create().load();
    let state=await request('',undefined,signal);
    if(!state.initialized&&WolfGuardCloud.isAdmin())state=await request('/bootstrap',{},signal);
    if(state.initialized&&!state.prepared&&WolfGuardCloud.isAdmin())state=await request('/prepare',{revision:state.revision},signal);
    if(!state.initialized)throw new Error('Le propriétaire doit ouvrir Paramètres > Comptes et droits pour initialiser les autorisations.');
    return state;
  }
  return {ensure,mount(){},unmount(){},beforeLeave:async()=>true};
})();

;
/* js/ui/workspace-rights.js */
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

;
/* js/search/engine.js */
'use strict';

// MiniSearch is bundled locally: the index never leaves this browser session.
window.WorkspaceSearch = class WorkspaceSearch {
  static aliases = {
    cp: 'checkpoint',
    nxos: 'nexus',
    n2k: 'fex',
    h5: 'f5',
    authentificator: 'authenticator',
    fortios: 'fortigate',
    ad: 'activedirectory',
    ztsa: 'ztna',
    interfaces: 'interface',
    vlans: 'vlan',
    routes: 'route',
    logs: 'log',
    sauvegardes: 'backup',
    sauvegarde: 'backup',
    parefeu: 'firewall',
    routage: 'routing',
    commutateur: 'switch',
    commutateurs: 'switch',
    reseaux: 'reseau',
    mdp: 'passe',
    pwd: 'passe',
    password: 'passe',
    motdepasse: 'passe',
    bdd: 'base',
    gpo: 'strategie',
    certificat: 'certificate',
    certificats: 'certificate',
    cert: 'certificate',
    maj: 'update',
    updates: 'update'
  };
  constructor(options) {
    this.options = options;
    this.input = document.getElementById('globalSearch');
    this.box = document.getElementById('searchResults');
    this.clear = document.getElementById('clearGlobalSearch');
    this.scope = 'all';
    this.revision = 0;
    this.request = 0;
    this.cache = null;
    this.resultCache = new Map();
    this.pending = null;
    this.rows = [];
    this.selected = -1;
    this.limit = 20;
    this.timer = null;
    this.input.oninput = () => this.schedule();
    this.input.onfocus = () => this.search(this.input.value);
    this.input.onclick = () => {
      if (this.box.hidden) this.search(this.input.value);
    };
    this.input.onkeydown = event => this.onKey(event);
    this.input.addEventListener('compositionstart', () => {
      this.composing = true;
      clearTimeout(this.timer);
    });
    this.input.addEventListener('compositionend', () => {
      this.composing = false;
      this.schedule();
    });
    this.clear.onclick = () => {
      this.input.value = '';
      this.input.focus();
      this.search('');
    };
    this.box.onclick = event => {
      const result = event.target.closest('[data-search-index]');
      if (result) return this.open(Number(result.dataset.searchIndex));
      const suggestion = event.target.closest('[data-search-suggestion]');
      if (suggestion) {
        this.input.value = suggestion.dataset.searchSuggestion;
        this.input.focus();
        this.search(this.input.value);
      }
      if (event.target.closest('[data-search-more]')) {
        this.limit += 20;
        this.render();
      }
    };
    this.box.onchange = event => {
      if (event.target.id !== 'globalSearchScope') return;
      this.scope = event.target.value;
      this.search(this.input.value);
    };
    this.box.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.input.focus();
        this.hide();
      }
    });
    document.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && this.options.isUnlocked() && !document.querySelector('#modalRoot > *')) {
        event.preventDefault();
        this.input.focus();
        this.input.select();
        this.search(this.input.value);
      }
    });
    document.addEventListener('focusin', event => {
      if (!event.target.closest('.search')) this.hide();
    });
    window.addEventListener('resize', () => this.resize());
    window.visualViewport?.addEventListener('resize', () => this.resize());
    this.hide();
  }

  static fold(value) {
    return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  static canonical(value) {
    return this.fold(value)
      .replace(/\bcheck[ -]+point\b/g, 'checkpoint')
      .replace(/\bnx[ -]?os\b/g, 'nexus')
      .replace(/\bfabric[ -]+extender\b/g, 'fex')
      .replace(/\bnexus[ -]+2000\b/g, 'fex')
      .replace(/\bios[ -]?xe\b/g, 'catalyst')
      .replace(/\bactive[ -]+directory\b/g, 'activedirectory')
      .replace(/\bforti[ -]+(gate|web|client)\b/g, 'forti$1')
      .replace(/\bvision[ -]+one\b/g, 'visionone')
      .replace(/\befficient[ -]+ip\b/g, 'efficientip')
      .replace(/\btipping[ -]+point\b/g, 'tippingpoint')
      .replace(/\bcatalyst[ -]+center\b/g, 'dna')
      .replace(/\bpare[ -]+feu\b/g, 'firewall')
      .replace(/\bwi[ -]+fi\b/g, 'wifi');
  }

  static tokens(value) {
    return this.canonical(value).match(/[a-z0-9]+(?:[._-][a-z0-9]+)*/g) || [];
  }

  static term(value) {
    const term = WorkspaceSearch.fold(value);
    return WorkspaceSearch.aliases[term] || term;
  }

  static plain(value, html = false) {
    if (!html || !/[<&]/.test(String(value ?? ''))) return String(value ?? '').replace(/\s+/g, ' ').trim();
    // Parse in an inert template, without loading images or executing markup.
    const template = document.createElement('template');
    template.innerHTML = String(value ?? '');
    template.content.querySelectorAll('script,style,template,noscript,iframe,object').forEach(node => node.remove());
    template.content.querySelectorAll('br,p,div,li,tr,td,th,h1,h2,h3,h4,pre,blockquote').forEach(node => node.appendChild(document.createTextNode(' ')));
    return (template.content.textContent || '').replace(/\s+/g, ' ').trim();
  }

  static fingerprint(item) {
    const fields = [item.type, item.title, item.folderId, item.tags, item.deletedAt];
    if (item.type !== 'vault') fields.push(item.facets, item.commandBlocks, item.documentType, item.content, item.description, item.context, item.example, item.vendor, item.platform,
      (item.attachments || []).map(attachment => attachment.name),
      item.protocol?.service, item.protocol?.port, item.protocol?.transport, item.protocol?.usage, item.protocol?.security);
    return JSON.stringify(fields);
  }

  invalidate(store, item) {
    const existing = store === 'items' && item ? this.cache?.documents.get(item.id) : null;
    if (existing && existing.fingerprint === WorkspaceSearch.fingerprint(item)) {
      this.resultCache.clear();
      existing.favorite = !!item.favorite;
      existing.updatedAt = item.updatedAt || item.createdAt || '';
      return;
    }
    this.revision++;
    this.resultCache.clear();
    this.cache = null;
    this.hide();
  }

  reset() {
    this.invalidate();
    this.input.value = '';
    this.scope = 'all';
    this.clear.hidden = true;
  }

  hide() {
    clearTimeout(this.timer);
    this.request++;
    this.box.hidden = true;
    this.box.classList.add('hidden');
    this.box.replaceChildren();
    this.rows = [];
    this.selected = -1;
    this.input.setAttribute('aria-expanded', 'false');
    this.input.removeAttribute('aria-activedescendant');
    this.input.removeAttribute('aria-busy');
  }

  schedule() {
    this.request++;
    clearTimeout(this.timer);
    this.clear.hidden = !this.input.value;
    // Never leave results from the previous query actionable while typing.
    this.rows = [];
    this.box.querySelector('#globalSearchList')?.replaceChildren();
    this.input.removeAttribute('aria-activedescendant');
    if (!this.composing) this.timer = setTimeout(() => this.search(this.input.value), 75);
  }

  async index() {
    if (this.cache) return this.cache;
    if (this.pending?.revision === this.revision) return this.pending.promise;
    const revision = this.revision;
    const promise = (async () => {
      const items = await this.options.readItems();
      const folders = new Map((await this.options.readFolders()).map(folder => [folder.id, folder]));
      const documents = new Map();
      const engine = new MiniSearch({
        fields: ['title', 'technology', 'keywords', 'port', 'path', 'body'],
        storeFields: ['title','path','port'],
        tokenize: text => WorkspaceSearch.tokens(text),
        processTerm: term => WorkspaceSearch.term(term),
        searchOptions: {
          combineWith: 'AND',
          boost: {
            title: 10,
            technology: 6,
            keywords: 4,
            port: 12,
            path: 5,
            body: 1
          },
          prefix: term => term.length >= 2 && !/^\d/.test(term),
          fuzzy: term => /^[a-z][a-z-]{3,}$/.test(term) ? (term.length >= 8 ? 2 : 1) : false,
          maxFuzzy: 2,
          weights: {
            fuzzy: 0.35,
            prefix: 0.7
          }
        }
      });
      for (let offset = 0; offset < items.length; offset += 60) {
        if (revision !== this.revision || !this.options.isUnlocked()) throw new DOMException('Search cancelled', 'AbortError');
        const batch = [];
        for (const item of items.slice(offset, offset + 60)) {
          if (item.deletedAt) continue;
          const path = [],
            seen = new Set();
          let folder = folders.get(item.folderId);
          while (folder && !seen.has(folder.id)) {
            if (item.type === 'vault' && folder.systemVaultHome) break;
            seen.add(folder.id);
            path.unshift(String(folder.name || ''));
            folder = folders.get(folder.parentId);
          }
          const vault = item.type === 'vault';
          const rich = !vault && item.type !== 'command';
          const title = String(item.title || 'Sans titre');
          const tags = (item.tags || []).filter(tag => typeof tag === 'string').join(' ');
          const technology = [path.join(' / '), vault ? '' : item.vendor, vault ? '' : item.platform].filter(Boolean).join(' ');
          const protocol = item.type === 'protocol' ? this.options.protocolMetadata(item) : null;
          const body = vault ? '' : [
            (sectionForItem(item) === 'library' ? libraryText(item) : WorkspaceSearch.plain(item.content, rich)), WorkspaceSearch.plain(item.description, true),
            WorkspaceSearch.plain(item.context, true), WorkspaceSearch.plain(item.example, true), protocol?.usage, protocol?.security
          ].filter(Boolean).join(' ');
          const document = {
            id: item.id,
            type: item.type,
            facets: sectionForItem(item) === 'library' ? libraryFacets(item) : [],
            section: this.options.sectionForItem(item),
            title,
            technology,
            body,
            path: path.join(' / '),
            port: String(protocol?.port || ''),
            keywords: [tags, protocol?.service, protocol?.transport, vault ? '' : (item.attachments || []).map(attachment => attachment.name).join(' ')].filter(Boolean).join(' '),
            pathIndexed: path.join(' / '),
            favorite: !!item.favorite,
            updatedAt: item.updatedAt || item.createdAt || '',
            fingerprint: WorkspaceSearch.fingerprint(item),
            titleFold: WorkspaceSearch.canonical(title),
            technologyTerms: WorkspaceSearch.tokens(technology).map(WorkspaceSearch.term)
          };
          documents.set(item.id, document);
          batch.push(document);
        }
        engine.addAll(batch);
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      // Settings tabs are searchable too; opening one shows that tab.
      const settingsDocuments = (this.options.settingsEntries?.() || []).map(entry => ({
        id: 'settings:' + entry.tab, type: 'setting', facets: [], section: 'settings', title: entry.title, technology: '', body: entry.keywords,
        path: 'Paramètres', port: '', keywords: entry.keywords, pathIndexed: 'Paramètres', favorite: false, updatedAt: '',
        fingerprint: 'settings:' + entry.tab, titleFold: WorkspaceSearch.canonical(entry.title), technologyTerms: []
      }));
      const commandDocuments = (this.options.commandEntries?.() || []).map(entry => ({
        id: 'command:' + entry.name, type: 'setting', facets: [], section: 'settings', title: entry.title, technology: '', body: entry.keywords,
        path: 'Commande', port: '', keywords: entry.keywords, pathIndexed: 'Commande', favorite: false, updatedAt: '',
        fingerprint: 'command:' + entry.name, titleFold: WorkspaceSearch.canonical(entry.title), technologyTerms: []
      }));
      settingsDocuments.push(...commandDocuments);
      // Postes of the fleet: found by name, address, serial number or system.
      for (const poste of await this.options.readEndpoints?.().catch(() => []) || []) {
        const body = Object.entries(poste).filter(([key, value]) => typeof value === 'string' && !/id$|token|key/i.test(key)).map(([, value]) => value).join(' ');
        settingsDocuments.push({id: 'poste:' + poste.id, type: 'poste', facets: [], section: 'security', title: poste.name || poste.hostname || 'Poste', technology: '', body,
          path: 'Poste', port: '', keywords: body, pathIndexed: 'Poste', favorite: false, updatedAt: '', fingerprint: 'poste:' + poste.id, titleFold: WorkspaceSearch.canonical(poste.name || ''), technologyTerms: []});
      }
      for (const document of settingsDocuments) documents.set(document.id, document);
      engine.addAll(settingsDocuments);
      if (revision !== this.revision) throw new DOMException('Search cancelled', 'AbortError');
      const cache = {
        engine,
        documents
      };
      this.cache = cache;
      return cache;
    })();
    this.pending = {
      revision,
      promise
    };
    try {
      return await promise;
    } finally {
      if (this.pending?.promise === promise) this.pending = null;
    }
  }

  parse(query) {
    const types = {
      commande: 'command',
      commandes: 'command',
      command: 'command',
      memo: 'memo',
      memos: 'memo',
      note: 'memo',
      procedure: 'memo',
      perso: 'personal',
      personnel: 'personal',
      personnelle: 'personal',
      personal: 'personal',
      protocole: 'protocol',
      protocoles: 'protocol',
      protocol: 'protocol',
      coffre: 'vault',
      vault: 'vault',
      template: 'template',
      templates: 'template',
      mail: 'template',
      rapport: 'template'
    };
    const filters = {
      types: [],
      tech: [],
      ports: [],
      phrases: []
    };
    let text = query.trim().slice(0, 200);
    text = text.replace(/\b(type|tech|port):(?:"([^"]+)"|([^\s]+))/gi, (whole, key, quoted, single) => {
      const value = quoted || single;
      if (key.toLowerCase() === 'type') {
        const type = types[WorkspaceSearch.fold(value)];
        if (!type) return whole;
        filters.types.push(type);
      } else if (key.toLowerCase() === 'tech') filters.tech.push(...WorkspaceSearch.tokens(value).map(WorkspaceSearch.term));
      else filters.ports.push(value);
      return ' ';
    });
    text = text.replace(/"([^"]+)"/g, (whole, phrase) => {
      filters.phrases.push(WorkspaceSearch.fold(phrase));
      return phrase;
    });
    const stop = new Set(['le', 'la', 'les', 'de', 'des', 'du', 'un', 'une', 'et', 'ou', 'pour', 'sur', 'dans', 'avec', 'comment', 'quel', 'quelle', 'quels', 'quelles', 'je', 'veux', 'voir', 'afficher', 'trouver', 'est', 'ce', 'que', 'moi', 'mes']);
    let terms = [...new Set(WorkspaceSearch.tokens(text).map(WorkspaceSearch.term).filter(term => !stop.has(term)))];
    const intents = {
      commande: 'command',
      commandes: 'command',
      memo: 'memo',
      memos: 'memo',
      template: 'template',
      templates: 'template'
    };
    if (!filters.phrases.length && !filters.types.length && terms.length > 1 && intents[terms[0]]) {
      filters.types.push(intents[terms.shift()]);
    }
    return {
      text,
      terms,
      filters
    };
  }

  matches(document, parsed) {
    const filters = parsed.filters;
    // Application commands are offered only when every section is searched together.
    if (document.path === 'Commande' && this.scope !== 'all') return false;
    if (this.scope !== 'all' && (document.section === 'settings' ? 'settings' : primarySectionFor(document.section)) !== this.scope) return false;
    if (filters.types.some(type => ['command', 'memo', 'template', 'personal'].includes(type) ? !(document.facets || []).includes(type === 'personal' ? 'reference' : type) : document.section !== type)) return false;
    if (filters.ports.some(port => !document.port.split(/[^\d]+/).includes(port))) return false;
    if (filters.tech.some(term => !document.technologyTerms.some(word => word === term || (term.length >= 2 && !/^\d/.test(term) && word.startsWith(term))))) return false;
    if (!filters.phrases.length) return true;
    const plain = WorkspaceSearch.fold([document.title, document.technology, document.keywords, document.body].join(' '));
    return filters.phrases.every(phrase => plain.includes(phrase));
  }

  find(cache, parsed) {
    const key=JSON.stringify([this.revision,this.scope,parsed]);
    if(this.resultCache.has(key))return this.resultCache.get(key);
    const rows = parsed.terms.length ? cache.engine.search(parsed.terms.join(' ')) : [...cache.documents.keys()].map(id => ({
      id,
      score: 0,
      terms: []
    }));
    const phrase = WorkspaceSearch.canonical(parsed.text).trim();
    const ranked=rows.map(row => {
      const document = cache.documents.get(row.id);
      const titleTerms = WorkspaceSearch.tokens(document.title).map(WorkspaceSearch.term);
      const pathTerms = WorkspaceSearch.tokens(document.path || '').map(WorkspaceSearch.term);
      let score = row.score;
      if (phrase && document.titleFold === phrase) score += 5000;
      else if (phrase && document.titleFold.includes(phrase)) score += 500;
      if (parsed.terms.length && parsed.terms.every(term => titleTerms.includes(term))) score += 150;
      if (parsed.terms.length > 1) {
        // Proximity boost: every term found inside the folder path means the
        // entry is a strong structural match (like navigating the tree).
        const pathHits = parsed.terms.filter(term => pathTerms.includes(term)).length;
        score += pathHits * 60;
      }
      if (document.favorite) score += 40;
      if (parsed.terms.length === 1 && /^\d+$/.test(parsed.terms[0]) && document.port.split(/[^\d]+/).includes(parsed.terms[0])) score += 1000;
      return {
        ...row,
        document,
        score
      };
    }).filter(row => this.matches(row.document, parsed)).sort((a, b) => b.score - a.score || Number(b.document.favorite) - Number(a.document.favorite) || a.document.title.localeCompare(b.document.title, 'fr'));
    this.resultCache.set(key,ranked);if(this.resultCache.size>30)this.resultCache.delete(this.resultCache.keys().next().value);return ranked;
  }

  async search(query) {
    clearTimeout(this.timer);
    const request = ++this.request;
    if (!this.options.isUnlocked()) return this.hide();
    const revision = this.revision;
    this.clear.hidden = !this.input.value;
    this.input.setAttribute('aria-busy', 'true');
    try {
      const cache = await this.index();
      let parsed = this.parse(String(query || ''));
      const recent = !String(query || '').trim();
      let rows = this.find(cache, parsed),
        label = '';
      if (recent) {
        const activity = (await this.options.readActivity()).sort((a, b) => String(b.at).localeCompare(String(a.at)));
        const byId = new Map(rows.map(row => [row.id, row])),
          seen = new Set();
        rows = activity.filter(entry => byId.has(entry.itemId) && !seen.has(entry.itemId) && seen.add(entry.itemId)).map(entry => byId.get(entry.itemId)).slice(0, 10);
        label = 'R\u00e9cents';
        if (!rows.length) {
          rows = this.find(cache, parsed).filter(row => row.document.favorite).slice(0, 10);
          label = 'Favoris';
        }
        if (!rows.length) {
          rows = this.find(cache, parsed).sort((a, b) => b.document.updatedAt.localeCompare(a.document.updatedAt)).slice(0, 10);
          label = 'Biblioth\u00e8que';
        }
      }
      if (!recent && this.scope === 'all') {
        const order = [], buckets = new Map();
        for (const row of rows) {
          const group = WorkspaceSearch.groupFor(row.document);
          if (!buckets.has(group)) { buckets.set(group, []); order.push(group); }
          buckets.get(group).push(row);
        }
        rows = order.flatMap(group => buckets.get(group));
      }
      if (request !== this.request || revision !== this.revision || !this.options.isUnlocked()) return;
      this.rows = rows;
      this.parsed = parsed;
      this.label = label;
      this.limit = 20;
      this.selected = rows.length ? 0 : -1;
      this.suggestions = recent ? WorkspaceSearch.recentQueries() : !rows.length && parsed.terms.length && !parsed.filters.phrases.length ? cache.engine.autoSuggest(parsed.terms.join(' '), {
        fuzzy: 0.2,
        maxFuzzy: 1,
        filter: result => this.matches(cache.documents.get(result.id), parsed)
      }).slice(0, 3).map(suggestion => suggestion.suggestion) : [];
      this.render();
    } catch (error) {
      if (error.name === 'AbortError' || request !== this.request) return;
      console.error('Workspace search:', error);
      this.rows = [];
      this.selected = -1;
      this.box.innerHTML = '<div class="search-empty" role="status">Recherche indisponible. Recharge la page.</div>';
      this.show();
    } finally {
      if (request === this.request) this.input.removeAttribute('aria-busy');
    }
  }

  // Heading under which a result is listed when all sections are searched together.
  static groupFor(document) {
    if (document.section === 'settings') return document.path === 'Commande' ? 'Commandes' : 'Paramètres';
    if (document.type === 'poste') return 'Postes';
    const primary = primarySectionFor(document.section);
    return {library: 'Mémo', vault: 'Coffre-fort', tools: 'Outils', security: 'Sécurité'}[primary] || 'Autres';
  }

  highlight(text, terms) {
    const matches = new Set(terms);
    let last = 0,
      html = '';
    for (const match of String(text).matchAll(/[\p{L}\p{N}]+(?:[._-][\p{L}\p{N}]+)*/gu)) {
      html += this.options.escape(text.slice(last, match.index));
      const token = WorkspaceSearch.term(WorkspaceSearch.canonical(match[0]));
      const matched = matches.has(token) || [...matches].some(term => term.length >= 2 && !/^\d/.test(term) && token.startsWith(term));
      const word = this.options.escape(match[0]);
      html += matched ? '<mark>' + word + '</mark>' : word;
      last = match.index + match[0].length;
    }
    return html + this.options.escape(text.slice(last));
  }

  snippet(document, terms) {
    if (!document.body) return '';
    const body = document.body,
      folded = WorkspaceSearch.canonical(body);
    const positions = terms.map(term => folded.indexOf(term)).filter(position => position >= 0);
    const start = Math.max(0, (positions.length ? Math.min(...positions) : 0) - 45);
    const snippet = (start ? '\u2026' : '') + body.slice(start, start + 180) + (body.length > start + 180 ? '\u2026' : '');
    return this.highlight(snippet, terms);
  }

  render() {
    const escape = this.options.escape;
    const scopes = {
      all: 'Tout',
      library: 'Mémo',
      vault: 'Coffre-fort',
      tools: 'Outils',
      settings: 'Paramètres'
    };
    const count = this.rows.length;
    const grouped = this.scope === 'all' && !this.label && count > 0;
    let lastGroup = '';
    const status = this.label || `${count} r\u00e9sultat${count === 1 ? '' : 's'}`;
    const previousScroll = this.box.querySelector('.search-list')?.scrollTop || 0;
    const focusedScope = document.activeElement?.id === 'globalSearchScope';
    this.box.innerHTML = `<div class="search-toolbar"><span id="globalSearchStatus" role="status" aria-live="polite">${escape(status)}</span><select id="globalSearchScope" aria-label="Filtrer la recherche par section">${Object.entries(scopes).map(([value,label]) => `<option value="${value}" ${value === this.scope ? 'selected' : ''}>${escape(label)}</option>`).join('')}</select></div>
      <div id="globalSearchList" class="search-list" role="listbox" aria-label="R\u00e9sultats de recherche">${this.rows.slice(0,this.limit).map((row,index) => {
        const document = row.document, terms = [...new Set([...(row.terms || []), ...this.parsed.terms])];
        const snippet = this.snippet(document, terms);
        const group = grouped ? WorkspaceSearch.groupFor(document) : '';
        const heading = group && group !== lastGroup ? `<div class="search-group" role="presentation">${escape(group)}</div>` : '';
        lastGroup = group || lastGroup;
        return heading + `<div id="global-search-option-${index}" class="search-result ${index === this.selected ? 'is-active' : ''}" role="option" aria-selected="${index === this.selected}" data-search-index="${index}"><span class="search-type-icon search-type-${document.section}">${this.options.icon(document.section)}</span><div class="search-result-copy"><div class="search-result-title">${this.highlight(document.title, terms)}</div><div class="search-result-meta"><span>${escape(this.options.typeLabel(document.type))}</span>${document.path ? `<span class="search-result-path">${this.highlight(document.path, terms)}</span>` : ''}</div>${snippet ? `<div class="search-snippet ${document.section === 'command' ? 'search-command-snippet' : ''}">${snippet}</div>` : ''}</div><span class="search-open-icon">${this.options.icon('open')}</span></div>`;
      }).join('')}${!count ? '<div class="search-empty">Aucun r\u00e9sultat</div>' : ''}</div>
      ${this.suggestions?.length ? `<div class="search-suggestions"><span>${this.label ? 'Dernières recherches' : 'Suggestions'}</span>${this.suggestions.map(suggestion => `<button type="button" data-search-suggestion="${escape(suggestion)}">${escape(suggestion)}</button>`).join('')}</div>` : ''}
      ${count > this.limit ? `<button type="button" class="search-more" data-search-more>Afficher plus <span>${Math.min(this.limit,count)} / ${count}</span></button>` : ''}`;
    this.box.querySelector('.search-list').scrollTop = previousScroll;
    this.show();
    this.select(this.selected, false);
    if (focusedScope) this.box.querySelector('#globalSearchScope').focus();
  }

  show() {
    this.box.hidden = false;
    this.box.classList.remove('hidden');
    this.input.setAttribute('aria-expanded', 'true');
    this.resize();
  }

  resize() {
    if (this.box.hidden) return;
    const viewport = window.visualViewport;
    const bottom = viewport ? viewport.offsetTop + viewport.height : innerHeight;
    const top = this.input.closest('.search').getBoundingClientRect().bottom + 8;
    this.box.style.setProperty('--search-space', Math.max(80, bottom - top - 12) + 'px');
  }

  select(index, scroll = true) {
    this.selected = index;
    this.box.querySelectorAll('[data-search-index]').forEach(row => {
      const selected = Number(row.dataset.searchIndex) === index;
      row.classList.toggle('is-active', selected);
      row.setAttribute('aria-selected', String(selected));
    });
    const active = document.getElementById('global-search-option-' + index);
    if (active) {
      this.input.setAttribute('aria-activedescendant', active.id);
      if (scroll) active.scrollIntoView({
        block: 'nearest'
      });
    } else this.input.removeAttribute('aria-activedescendant');
  }

  onKey(event) {
    if (this.composing || event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.hide();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (this.box.hidden) {
      this.search(this.input.value);
      return;
    }
    if (event.key === 'Enter') {
      if (this.rows.length) this.open(this.selected);
      return;
    }
    if (!this.rows.length) return;
    const index = Math.max(0, Math.min(this.rows.length - 1, this.selected + (event.key === 'ArrowDown' ? 1 : -1)));
    if (index >= this.limit) {
      this.limit += 20;
      this.render();
    }
    this.select(index);
  }

  open(index) {
    const row = this.rows[index];
    if (!row || !this.options.isUnlocked()) return;
    const query = this.input.value.trim(), terms = this.parsed?.terms || [];
    if (query) try { localStorage.setItem('wg-recent-searches', JSON.stringify([query, ...WorkspaceSearch.recentQueries().filter(q => q !== query)].slice(0, 6))); } catch {}
    this.hide();
    this.input.blur();
    Promise.resolve(this.options.openItem(row.id)).then(() => setTimeout(() => WorkspaceSearch.markInPage(terms), 450));
  }

  static recentQueries() {
    try { const list = JSON.parse(localStorage.getItem('wg-recent-searches')); return Array.isArray(list) ? list.filter(q => typeof q === 'string').slice(0, 6) : []; } catch { return []; }
  }

  // Highlights the searched words in the opened page and scrolls to the first one, without touching its markup.
  static markInPage(terms) {
    if (!window.CSS?.highlights || !terms.length) return;
    CSS.highlights.delete('search-hit');
    const root = document.querySelector('#content .reader-rich-content') || document.querySelector('#content');
    const wanted = terms.filter(term => term.length >= 3), ranges = [];
    if (!root || !wanted.length) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node && ranges.length < 200; node = walker.nextNode()) {
      // Fold letter by letter so positions in the folded text map back to the real text.
      const text = node.data, map = [];
      let folded = '';
      for (let i = 0; i < text.length; i++) { const f = WorkspaceSearch.fold(text[i]); folded += f; for (let k = 0; k < f.length; k++) map.push(i); }
      for (const term of wanted) for (let at = folded.indexOf(term); at >= 0; at = folded.indexOf(term, at + term.length)) {
        const range = new Range();
        range.setStart(node, map[at]);
        range.setEnd(node, map[at + term.length - 1] + 1);
        ranges.push(range);
      }
    }
    if (!ranges.length) return;
    CSS.highlights.set('search-hit', new Highlight(...ranges));
    ranges.sort((a, b) => a.compareBoundaryPoints(Range.START_TO_START, b));
    ranges[0].startContainer.parentElement?.scrollIntoView({block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
  }
};

;
/* js/search/controller.js */
'use strict';

/* SEARCH */
window.workspaceSearch = new WorkspaceSearch({
  readItems: async () => (await readForDisplay('items')).filter(item=>!isDeleted(item)&&!item.consolidatedInto&&workspaceModules.allowsItem(item)),
  readFolders: async () => (await readForDisplay('folders')).filter(folder=>!isDeleted(folder)&&!folder.consolidatedFolder),
  readActivity: () => readForDisplay('activity'),
  sectionForItem,
  typeLabel,
  escape: esc,
  protocolMetadata: item => item.documentType === 'procedure' ? null : protocolData(item),
  isUnlocked: () => !$('#app').classList.contains('hidden'),
  // Cached five minutes: the index is rebuilt after each edit and must not cost a request each time.
  readEndpoints: async () => {
    if (!workspaceAgents.available() || !workspaceModules.allows('security')) return [];
    const cache = window.searchEndpointCache;
    if (cache && Date.now() - cache.at < 300000) return cache.agents;
    const {agents} = await workspaceAgents.snapshot();
    window.searchEndpointCache = {at: Date.now(), agents};
    return agents;
  },
  openItem: id => String(id).startsWith('poste:') ? openSection('security').then(open => open && agentsWorkspace.openRecord(String(id).slice(6))) : String(id).startsWith('command:') ? runAppCommand(String(id).slice(8)) : String(id).startsWith('settings:') ? openSettings(String(id).slice(9)) : openById(id),
  icon: name => name === 'open' ? PROTOCOL_ICONS.open : name === 'settings' ? settingsIcon('sliders-horizontal') : workspaceSectionIcon(name),
  // Commands of the application, searched like any other result (Ctrl+K, then type a few letters).
  commandEntries: () => {
    const allow = key => !window.WolfGuardAccess || WolfGuardAccess.can(key);
    return [
      allow('library.create') && {name: 'new-memo', title: 'Nouvelle fiche', keywords: 'créer ajouter nouvelle fiche mémo procédure'},
      allow('vault.create') && {name: 'new-vault', title: 'Nouvel accès au coffre-fort', keywords: 'créer ajouter nouvel accès mot de passe identifiant coffre'},
      {name: 'open-library', title: 'Aller à Mémo', keywords: 'ouvrir aller mémo fiches bibliothèque'},
      {name: 'open-vault', title: 'Aller au Coffre-fort', keywords: 'ouvrir aller coffre mots de passe'},
      {name: 'open-tools', title: 'Aller à Outils', keywords: 'ouvrir aller outils réseau texte'},
      {name: 'open-security', title: 'Aller à Sécurité (parc de postes)', keywords: 'ouvrir aller sécurité parc postes agents'},
      {name: 'lock', title: 'Verrouiller WolfGuard', keywords: 'verrouiller fermer session quitter'}
    ].filter(Boolean);
  },
  // Only the tabs this account can open are offered.
  settingsEntries: () => {
    const cloud = typeof WolfGuardCloud === 'undefined' ? null : WolfGuardCloud, admin = !cloud || cloud.isAdmin();
    const can = key => admin || !!cloud?.can?.(key);
    return [
      {tab: 'account', title: 'Mon compte', keywords: 'compte identité code personnel authenticator mfa double authentification téléphone session verrouillage'},
      {tab: 'data', title: 'Données', keywords: 'données import export transfert stockage espace'},
      {tab: 'interface', title: 'Interface', keywords: 'interface ambiance thème couleurs densité taille du texte animations'},
      {tab: 'modules', title: 'Sections', keywords: 'sections modules'},
      can('users.read') && {tab: 'users', title: 'Comptes et droits', keywords: 'utilisateurs comptes invitations groupes droits autorisations permissions accès'},
      can('access.read') && {tab: 'access', title: 'Connexions', keywords: 'connexions sessions appareils adresses ip'},
      can('access.read') && {tab: 'blocking', title: 'Blocage', keywords: 'blocage adresses ip spamhaus réputation'},
      admin && {tab: 'journal', title: 'Journal', keywords: 'journal logs événements erreurs connexions échecs'},
      can('github.read') && {tab: 'github', title: 'GitHub', keywords: 'github dépôts jeton tests mises à jour'},
      (!cloud || cloud.isAdmin()) && {tab: 'keys', title: 'Clés API', keywords: 'clés api jetons tokens secrets stripe cloudflare cjdropshipping ovh expiration'},
      can('schema.read') && {tab: 'schema', title: 'Schéma', keywords: 'schéma carte architecture projet'},
      {tab: 'service', title: 'État du service', keywords: 'état service serveur sauvegarde quotas santé'},
      {tab: 'about', title: 'À propos', keywords: 'à propos wolfguard'}
    ].filter(Boolean);
  }
});

function searchGlobal(query) {
  return window.workspaceSearch.search(query)
}
window.hideSearch = () => window.workspaceSearch.hide();

async function runAppCommand(name) {
  try {
    if (name === 'new-memo') { await openSection('library'); return await newLibraryItem(); }
    if (name === 'new-vault') { await openSection('vault'); return await newVault(); }
    if (name === 'lock') return await (window.lockApplication || (() => {}))();
    const section = {'open-library': 'library', 'open-vault': 'vault', 'open-tools': 'tools', 'open-security': 'security'}[name];
    if (section) return await openSection(section);
  } catch (error) {
    appNotify(error.message || 'Commande indisponible.', {kind: 'warning'});
  }
}
