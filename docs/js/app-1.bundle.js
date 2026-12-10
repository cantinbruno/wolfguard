/* js/data/modules.js */
'use strict';

// Shared record types describe the database even when a feature module is absent.
const LIBRARY_TYPES = ['memo', 'procedure', 'personal', 'command', 'mail', 'report', 'template'];
const LIBRARY_SECTIONS = ['library', 'memo', 'personal', 'command', 'template'];
const LIBRARY_FACETS = {
  memo: 'Mémo',
  command: 'Commandes',
  template: 'Modèle',
  reference: 'Fiche'
};

function libraryFacets() {
  return Object.keys(LIBRARY_FACETS);
}

const SCAN_WORKSPACE_KINDS={'scan-passive':'passive','scan-active':'active','scan-map':'map','scan-vulnerability':'vulnerability'};
function isScanSection(section) { return Object.hasOwn(SCAN_WORKSPACE_KINDS,section); }

const SECURITY_WORKSPACE_ACTIONS = ['agents', ...Object.keys(SCAN_WORKSPACE_KINDS), 'edr', 'remote'];
function isSecurityWorkspace(section) { return section === 'security' || SECURITY_WORKSPACE_ACTIONS.includes(section); }
const PRIMARY_WORKSPACE_SECTIONS = ['library', 'vault', 'tools', 'security', 'website', 'projet', 'marche', 'ecommerce'];

const workspaceModules = (() => {
  const installed = new Set(window.__BIBLIOTHEQUE_DESKTOP__?.modules ?? ['memo', 'tools', 'vault']);
  const has = id => installed.has(id);
  // The website section is granted like the others (website.read / edit / publish); the GitHub token itself stays personal to each browser.
  const allows = section => section === 'security' ? SECURITY_WORKSPACE_ACTIONS.some(allows) : section !== 'chatbot' && (!window.WolfGuardAccess||WolfGuardAccess.allows(section))&&(section === 'modules' || (section === 'vault' ? has('vault') : section === 'home' || LIBRARY_SECTIONS.includes(section) ? has('memo') : has('tools')));
  return {
    has,
    allows,
    get canSwitch() {
      return PRIMARY_WORKSPACE_SECTIONS.filter(allows).length > 1;
    },
    get landingSection() {
      return has('memo')&&allows('library')?'library':has('tools')&&allows('tools')?'tools':PRIMARY_WORKSPACE_SECTIONS.find(allows)||'modules';
    },
    allowsItem: item => !item.consolidatedInto && item.type !== 'task' && allows(['vault', 'protocol'].includes(item.type) ? item.type : 'library')
  };
})();

const pendingWorkspaceModules = new Set();
let moduleImportBusy = false;

function syncModuleImportButtons() {
  document.querySelectorAll('[data-import-section]').forEach(button => {
    button.disabled = !desktopBridge.available || moduleImportBusy || pendingWorkspaceModules.has(button.dataset.importSection);
  });
}

async function importWorkspaceModule(button, id = null) {
  if (!desktopBridge.available) return;
  if (moduleImportBusy || id && pendingWorkspaceModules.has(id)) return;
  moduleImportBusy = true;
  syncModuleImportButtons();
  const setStatus = message => document.querySelectorAll('[data-module-status]').forEach(status => status.textContent = message);
  try {
    const result = await desktopBridge.call('modules.import', id ? {
      id
    } : {});
    if (result) {
      pendingWorkspaceModules.add(result.id);
      document.querySelectorAll('[data-module-id="' + result.id + '"] [data-module-state]').forEach(status => status.textContent = 'Prêt après relance');
      setStatus(result.name + ' importé. Fermez puis relancez WolfGuard pour utiliser cette section.');
    }
  } catch (error) {
    setStatus(error.message);
  } finally {
    moduleImportBusy = false;
    syncModuleImportButtons();
  }
}

function moduleManagerHTML() {
  return '<div class="workspace-modules"><h2>Importer une section</h2><p>Choisissez Mémo ou Outils. Les outils comprennent les deux espaces de scan.</p><div class="workspace-module-options">' + [
    ['memo', 'Mémo', 'Fiches, dossiers et éditeur.', 'library'],
    ['tools', 'Outils', 'Analyse IP, ports, scans et vérification de fichiers.', 'tools']
  ].filter(([id]) => !window.__BIBLIOTHEQUE_DESKTOP__?.availableSections || window.__BIBLIOTHEQUE_DESKTOP__.availableSections.includes(id)).map(([id, name, description, palette]) => '<div class="workspace-module-option" data-module-id="' + id + '" style="--module-accent:var(--workspace-' + palette + ')"><strong>' + name + '</strong><p>' + description + '</p><span data-module-state>' + (pendingWorkspaceModules.has(id) ? 'Prêt après relance' : workspaceModules.has(id) ? 'Installé' : 'Non installé') + '</span><button type="button" class="secondary" data-import-section="' + id + '" data-wg-click="importWorkspaceModule(this,\'' + id + '\')" ' + (!desktopBridge.available || moduleImportBusy || pendingWorkspaceModules.has(id) ? 'disabled' : '') + '>Importer ' + name + '</button></div>').join('') + '</div><button type="button" class="secondary" data-import-section="" data-wg-click="importWorkspaceModule(this)" ' + (!desktopBridge.available || moduleImportBusy ? 'disabled' : '') + '>Importer depuis un fichier…</button><p data-module-status role="status" aria-live="polite">' + (pendingWorkspaceModules.size ? 'Les sections importées seront disponibles après la relance de WolfGuard.' : 'Les changements prennent effet à la prochaine ouverture de WolfGuard.') + '</p></div>';
}

function renderModulesWorkspace() {
  if(window.WolfGuardAccess?.restricted()&&!PRIMARY_WORKSPACE_SECTIONS.some(section=>workspaceModules.allows(section))){$('#content').innerHTML='<section class="permission-empty"><h2>Votre compte est prêt</h2><p>Aucun espace ne vous a encore été attribué. Demandez au propriétaire de vous accorder les droits nécessaires.</p><button type="button" class="secondary" data-wg-click="openSettings()">Paramètres et sécurité</button></section>';return;}
  $('#content').innerHTML = moduleManagerHTML();
  $('#app').classList.add('modules-only');
}

;
/* js/core.js */
'use strict';

const DEFAULT_ACCESS_CODE = '2006';
const DB_NAME = 'it_workspace_db_v2';
const DB_VERSION = 1;
const STORES = ['items', 'folders', 'settings', 'activity'];
let db;
let pin = '';
let sessionAccessCode = '';
let autoLockTimer = null;
let connectedWorkspaceReady = false;
let state = {
  section: workspaceModules.landingSection,
  folder: null,
  item: null,
  mode: 'view',
  vaultKey: null
};
let dragState = {
  kind: null,
  id: null
};
let selectedEditorImage = null;
const expandedFolders = new Set();
let explorerScrollTop = 0;
let portableFileHandle = null;
let portableDirHandle = null;
let portableSectionHandles = new Map();
let portableReadOnly = false;
let portableSaveTimer = null;
let portableBusy = false;
let portableSavePending = false;
let portableFileName = 'Bases par section';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#039;'
} [m]));
const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const timestamp = value => {
  const result = Date.parse(value || '');
  return Number.isFinite(result) ? result : 0
};
const typeLabel = t => ({
  vault: 'Coffre-fort',
  setting: 'Paramètre',
  poste: 'Poste',
  memo: 'Fiche',
  personal: 'Note',
  procedure: 'Procédure',
  protocol: 'Protocole',
  command: 'Commande',
  mail: 'Mail',
  report: 'Rapport / Procédure',
  template: 'Template'
})[t] || t;
const storageSectionForItem = item => item.type === 'vault' ? 'vault' : item.type === 'command' ? 'command' : item.type === 'protocol' ? 'protocol' : item.type === 'personal' ? 'personal' : ['memo', 'procedure'].includes(item.type) ? 'memo' : 'template';

const sectionForItem = item => ['vault', 'protocol'].includes(item.type) ? item.type : 'library';

const isDeleted = x => !!x?.deletedAt;
async function activeItems() {
  return (await all('items')).filter(x => !isDeleted(x) && !x.consolidatedInto)
}
async function activeFolders() {
  return (await all('folders')).filter(x => !isDeleted(x) && !x.consolidatedFolder)
}

;
/* js/desktop.js */
'use strict';

const desktopBridge = (() => {
  const available = !!(window.__BIBLIOTHEQUE_DESKTOP__ && window.chrome?.webview),
    pending = new Map(),
    listeners = new Map();
  let sequence = 0;
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    if (!available) {
      reject(new Error('Application Windows requise.'));
      return
    }
    const id = String(++sequence);
    pending.set(id, {
      resolve,
      reject
    });
    window.chrome.webview.postMessage({
      id,
      method,
      params
    });
  });
  if (available) document.documentElement.classList.add('desktop-client');
  if (available) window.chrome.webview.addEventListener('message', async event => {
    const message = event.data;
    if (message.event === 'scan.progress') {
      for (const listener of listeners.get(message.event) || []) listener(message.result);
      return;
    }
    if (message.event === 'closing') {
      appMessages.dismiss();
      if (appHasUnsavedChanges() && !await appConfirm('Fermer sans enregistrer les modifications en cours ?')) {
        call('app.cancelClose').catch(() => {});
        return
      }
      if (typeof resetScanTool === 'function') resetScanTool();
      document.body.inert = true;
      try {
        if (db?.native) await db.flush();
        call('app.readyToClose').catch(() => {})
      } catch (error) {
        document.body.inert = false;
        call('app.cancelClose').catch(() => {});
        appNotify('Enregistrement impossible : ' + error.message)
      }
      return;
    }
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.ok) request.resolve(message.result);
    else request.reject(new Error(message.error));
  });
  const on = (event, listener) => {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(listener);
    return () => listeners.get(event)?.delete(listener)
  };
  return {
    available,
    call,
    on
  };
})();

function activeEditorHasUnsavedChanges() {
  return state.mode === 'edit' && $('#detailHost')?.dataset.editorDirty === 'true'
}

function appHasUnsavedChanges() {
  return activeEditorHasUnsavedChanges() || hasParkedMemoDraft()
}

async function confirmDiscardChanges() {
  if ($('#detailHost')?.dataset.saving === 'true') { appNotify('Enregistrement en cours. Patientez un instant.'); return false; }
  return !activeEditorHasUnsavedChanges() || await appConfirm('Quitter cette fiche sans enregistrer les modifications ?')
}
document.addEventListener('input', event => {
  if (state.mode === 'edit' && event.target.closest('#detailHost')) $('#detailHost').dataset.editorDirty = 'true'
});
if (desktopBridge.available) window.addEventListener('unhandledrejection', event => {
  event.preventDefault();
  appNotify('Op\u00e9ration impossible : ' + (event.reason?.message || 'Erreur de stockage.'), {kind: 'error'});
});

class DesktopDatabase {
  constructor(snapshot) {
    this.native = true;
    this.queue = Promise.resolve();
    this.replace(snapshot)
  }
  replace(snapshot) {
    if (typeof resetPrimaryWorkspaces === 'function') resetPrimaryWorkspaces();
    this.databaseFiles = structuredClone(snapshot.databaseFiles || []);
    this.stores = new Map(STORES.map(store => [store, new Map((snapshot[store] || []).map(record => [store === 'settings' ? record.key : record.id, record]))]))
  }
  storageFiles() {
    const items = [...this.stores.get('items').values()];
    return this.databaseFiles.map(file => ({...file, itemCount: this.databaseFiles.length === 1 ? items.length : items.filter(item => (item.type === 'vault' ? 'vault' : item.type === 'protocol' ? 'tools' : 'memo') === file.id).length}));
  }
  async get(store, id) {
    await this.queue;
    const record = this.stores.get(store)?.get(id);
    return record ? structuredClone(record) : undefined
  }
  async all(store) {
    await this.queue;
    return structuredClone([...this.stores.get(store).values()])
  }
  async readOnly(store) {
    await this.queue;
    return [...this.stores.get(store).values()]
  }
  batch(operations) {
    const records = structuredClone(operations),
      run = this.queue.then(async () => {
        const changed = await desktopBridge.call('db.batch', {
          operations: records
        });
        for (const operation of records) {
          const store = this.stores.get(operation.store);
          if (operation.action === 'put') store.set(operation.store === 'settings' ? operation.record.key : operation.record.id, operation.record);
          else if (operation.action === 'delete') store.delete(operation.id);
          else if (operation.action === 'clear') store.clear();
        }
        for (const [name, list] of Object.entries(changed)) this.stores.set(name, new Map(list.map(record => [name === 'settings' ? record.key : record.id, record])));
        resetSettingsCache([...this.stores.get('settings').values()]);
        for (const operation of records)
          if (['items', 'folders'].includes(operation.store)) window.workspaceSearch?.invalidate(operation.store, operation.record);
        return true;
      });
    this.queue = run.catch(() => {});
    return run;
  }
  deleteItem(id) {
    const run = this.queue.then(async () => {
      const changed = await desktopBridge.call('db.deleteItem', {
        id
      });
      this.stores.get('items').delete(id);
      for (const record of changed.items) this.stores.get('items').set(record.id, record);
      this.stores.set('activity', new Map(changed.activity.map(record => [record.id, record])));
      window.workspaceSearch?.invalidate();
    });
    this.queue = run.catch(() => {});
    return run;
  }
  updateItem(id, update) {
    const run = this.queue.then(async () => {
      const source = this.stores.get('items').get(id);
      if (!source || isDeleted(source)) return null;
      const record = structuredClone(source);
      update(record);
      await desktopBridge.call('db.batch', {
        operations: [{
          action: 'put',
          store: 'items',
          record
        }]
      });
      this.stores.get('items').set(id, record);
      window.workspaceSearch?.invalidate('items', record);
      return record;
    });
    this.queue = run.catch(() => {});
    return run;
  }
  async flush() {
    await this.queue;
    return desktopBridge.call('db.flush')
  }
}

;
/* js/data/database.js */
'use strict';

/* DB */
const SETTINGS_CACHE_MISS = Symbol('settings-cache-miss');
const settingsCache = new Map();

function resetSettingsCache(records = null) {
  settingsCache.clear();
  if (records)
    for (const record of records)
      if (record?.key) settingsCache.set(record.key, record.value);
}

function openDB() {
  if (desktopBridge.available) return desktopBridge.call('db.snapshot').then(snapshot => {
    db = new DesktopDatabase(snapshot);
    resetSettingsCache(snapshot.settings);
    return db
  });
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('items')) d.createObjectStore('items', {
        keyPath: 'id'
      });
      if (!d.objectStoreNames.contains('folders')) d.createObjectStore('folders', {
        keyPath: 'id'
      });
      if (!d.objectStoreNames.contains('settings')) d.createObjectStore('settings', {
        keyPath: 'key'
      });
      if (!d.objectStoreNames.contains('activity')) d.createObjectStore('activity', {
        keyPath: 'id'
      });
    };
    r.onsuccess = () => {
      db = r.result;
      resolve(db)
    };
    r.onerror = () => reject(r.error);
  });
}

function tx(s, m = 'readonly') {
  return db.transaction(s, m).objectStore(s)
}

function put(s, o) {
  if (db?.native) return db.batch([{
    action: 'put',
    store: s,
    record: o
  }]).then(() => o);
  return new Promise((res, rej) => {
    const r = tx(s, 'readwrite').put(o);
    r.onsuccess = () => {
      if (s === 'settings') settingsCache.set(o.key, o.value);
      if (s === 'items' || s === 'folders') window.workspaceSearch?.invalidate(s, o);
      schedulePortableSave();
      res(o)
    };
    r.onerror = () => rej(r.error);
  })
}

function readForDisplay(store, id) {
  if (db?.readForDisplay) return db.readForDisplay(store, id);
  return id === undefined ? all(store) : get(store, id);
}

function get(s, k) {
  if (db?.native) return db.get(s, k);
  return new Promise((res, rej) => {
    const r = tx(s).get(k);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error)
  })
}

function updateItemRecord(id, update) {
  if (db?.native) return db.updateItem(id, update);
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('items', 'readwrite'),
      store = transaction.objectStore('items'),
      request = store.get(id);
    let record = null,
      failure = null;
    request.onsuccess = () => {
      try {
        if (request.result && !isDeleted(request.result)) {
          record = request.result;
          update(record);
          store.put(record)
        }
      } catch (error) {
        failure = error;
        transaction.abort()
      }
    };
    transaction.oncomplete = () => {
      if (record) {
        window.workspaceSearch?.invalidate('items', record);
        schedulePortableSave()
      }
      resolve(record)
    };
    transaction.onabort = () => reject(failure || transaction.error || new Error('Item update aborted.'));
    transaction.onerror = () => {
      failure ??= transaction.error
    };
  });
}

function all(s) {
  if (db?.native) return db.all(s);
  return new Promise((res, rej) => {
    const r = tx(s).getAll();
    r.onsuccess = () => res(r.result || []);
    r.onerror = () => rej(r.error)
  })
}

function deleteItemRecord(id) {
  if (db?.native) return db.deleteItem(id);
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('items', 'readwrite'),
      store = transaction.objectStore('items'),
      request = store.getAll();
    let failure = null;
    request.onsuccess = () => {
      try {
        for (const record of request.result) {
          if (record.id === id) continue;
          const previous = itemLinkIds(record),
            next = previous.filter(target => target !== id);
          if (next.length !== previous.length) {
            record.linkedItemIds = next;
            record.updatedAt = now();
            store.put(record)
          }
        }
        store.delete(id);
      } catch (error) {
        failure = error;
        transaction.abort()
      }
    };
    transaction.oncomplete = () => {
      window.workspaceSearch?.invalidate();
      schedulePortableSave();
      resolve()
    };
    transaction.onabort = () => reject(failure || transaction.error || new Error('Item deletion aborted.'));
    transaction.onerror = () => {
      failure ??= transaction.error
    };
  });
}

function del(s, k) {
  if (s === 'items') return deleteItemRecord(k);
  if (db?.native) return db.batch([{
    action: 'delete',
    store: s,
    id: k
  }]);
  return new Promise((res, rej) => {
    const r = tx(s, 'readwrite').delete(k);
    r.onsuccess = () => {
      if (s === 'settings') settingsCache.delete(k);
      if (s === 'items' || s === 'folders') window.workspaceSearch?.invalidate();
      schedulePortableSave();
      res()
    };
    r.onerror = () => rej(r.error);
  })
}
async function setting(k, d = null) {
  if (settingsCache.has(k)) {
    const value = settingsCache.get(k);
    return value === SETTINGS_CACHE_MISS ? d : value;
  }
  const x = await get('settings', k);
  settingsCache.set(k, x ? x.value : SETTINGS_CACHE_MISS);
  return x ? x.value : d;
}
async function setSetting(k, v) {
  await put('settings', {
    key: k,
    value: v
  })
}
async function logActivity(item) {
  if (!item) return;
  if (db?.native) {
    const activity = (await all('activity')).sort((a, b) => b.at.localeCompare(a.at));
    await db.batch([{
      action: 'put',
      store: 'activity',
      record: {
        id: uid(),
        itemId: item.id,
        title: item.title || '',
        type: item.type,
        at: now()
      }
    }, ...activity.slice(79).map(record => ({
      action: 'delete',
      store: 'activity',
      id: record.id
    }))]);
    return;
  }
  await new Promise((resolve, reject) => {
    const transaction = db.transaction('activity', 'readwrite'),
      store = transaction.objectStore('activity'),
      request = store.getAll();
    let failure = null;
    transaction.oncomplete = () => {
      schedulePortableSave();
      resolve()
    };
    transaction.onabort = () => reject(failure || transaction.error || new Error('Activity log aborted.'));
    transaction.onerror = () => {
      failure ??= transaction.error
    };
    request.onsuccess = () => {
      try {
        const record = {
          id: uid(),
          itemId: item.id,
          title: item.title || '',
          type: item.type,
          at: now()
        };
        const records = [record, ...(request.result || [])].sort((a, b) => b.at.localeCompare(a.at));
        store.put(record);
        for (const entry of records.slice(80)) store.delete(entry.id);
      } catch (error) {
        failure = error;
        transaction.abort()
      }
    };
  });
}

;
/* js/security.js */
'use strict';

const PIN_FAILURE_LIMIT = 3;
const PIN_LOCKOUT_MS = 60000;
let pinBusy = false;
let pinAttempt = 0;
let pinResetTimer = null;
let pinFailures = 0;
let pinBlockedUntil = 0;
let pinStateKey = '';
let pinLockoutTimer = null;
let accessSessionKey = null, accessSessionDeadline = 0;

function pinIsBlocked() {
  return pinBlockedUntil > Date.now()
}

function savePinAttemptState() {
  if (!pinStateKey) return;
  try {
    if (!pinFailures && !pinBlockedUntil) localStorage.removeItem(pinStateKey);
    else localStorage.setItem(pinStateKey, JSON.stringify({
      failures: pinFailures,
      blockedUntil: pinBlockedUntil
    }));
  } catch {}
}

function loadPinAttemptState() {
  if (!pinStateKey) return;
  try {
    const saved = JSON.parse(localStorage.getItem(pinStateKey) || '{}');
    pinFailures = Number.isInteger(saved?.failures) ? Math.max(0, Math.min(PIN_FAILURE_LIMIT, saved.failures)) : 0;
    pinBlockedUntil = Number.isFinite(saved?.blockedUntil) ? Math.max(0, saved.blockedUntil) : 0;
    if (pinBlockedUntil > Date.now() + PIN_LOCKOUT_MS) {
      pinBlockedUntil = Date.now() + PIN_LOCKOUT_MS;
      savePinAttemptState()
    }
    if (pinFailures === PIN_FAILURE_LIMIT && !pinBlockedUntil) pinFailures = 0;
  } catch {}
}

function refreshPinLockout() {
  clearTimeout(pinLockoutTimer);
  pinLockoutTimer = null;
  const error = $('#lockError');
  if (pinBlockedUntil && pinBlockedUntil <= Date.now()) {
    pinFailures = 0;
    pinBlockedUntil = 0;
    savePinAttemptState();
  }
  if (pinIsBlocked()) {
    error.dataset.pinLockout = 'true';
    error.textContent = 'Trop d\u2019essais. R\u00e9essaie dans ' + Math.ceil((pinBlockedUntil - Date.now()) / 1000) + ' s.';
    pinLockoutTimer = setTimeout(refreshPinLockout, Math.min(1000, pinBlockedUntil - Date.now()));
  } else if (error.dataset.pinLockout) {
    delete error.dataset.pinLockout;
    error.textContent = '';
  }
  setPinBusy(pinBusy);
}

function usePinAttemptState(hash) {
  const key = hash ? 'itw-pin-attempts:' + hash : '';
  if (key !== pinStateKey) {
    pinStateKey = key;
    pinFailures = 0;
    pinBlockedUntil = 0
  }
  loadPinAttemptState();
  refreshPinLockout();
}

function recordPinFailure() {
  loadPinAttemptState();
  refreshPinLockout();
  if (!pinIsBlocked()) {
    pinFailures++;
    if (pinFailures >= PIN_FAILURE_LIMIT) {
      pinBlockedUntil = Date.now() + PIN_LOCKOUT_MS;
      pin = '';
      document.querySelectorAll('#pinDots .dot').forEach(dot => dot.classList.remove('on'));
    }
    savePinAttemptState();
    refreshPinLockout();
  }
}

function clearPinAttemptState() {
  pinFailures = 0;
  pinBlockedUntil = 0;
  savePinAttemptState();
  refreshPinLockout();
}
window.addEventListener('storage', event => {
  if (!pinStateKey || (event.key !== pinStateKey && event.key !== null)) return;
  loadPinAttemptState();
  if (pinIsBlocked() && !$('#lock').classList.contains('hidden')) lockApplication();
  else refreshPinLockout();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    loadPinAttemptState();
    refreshPinLockout()
  }
});

function setPinBusy(busy) {
  pinBusy = busy;
  $('#lock').setAttribute('aria-busy', String(busy));
  document.querySelectorAll('#keypad button').forEach(button => {
    button.disabled = busy || pinIsBlocked()
  });
}
async function hashAccessCode(code) {
  const out = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('ITW_ACCESS|' + String(code)));
  return [...new Uint8Array(out)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function ensureSecuritySettings() {
  const [h, autoLock] = await Promise.all([setting('accessCodeHash', null), setting('autoLockMinutes', null)]);
  if (autoLock === null) await setSetting('autoLockMinutes', 0);
  usePinAttemptState(h);
  return !!h;
}
async function verifyAccessCode(code) {
  const saved = await setting('accessCodeHash', null);
  if (!saved) return false;
  return (await hashAccessCode(code)) === saved;
}

function resetPinUI() {
  pinAttempt++;
  clearTimeout(pinResetTimer);
  pinResetTimer = null;
  unlockTransition.cancel();
  sectionTransition.cancel();
  setPinBusy(false);
  pin = '';
  document.querySelectorAll('#pinDots .dot').forEach(d => d.classList.remove('on'));
  const err = $('#lockError');
  if (err) err.textContent = '';
  refreshPinLockout();
}

function lockApplication() {
  accessSessionKey = null; accessSessionDeadline = 0;
  window.remoteDesktopWorkspace?.reset();
    if(typeof agentsWorkspace!=='undefined')agentsWorkspace.reset();
  appMessages.dismiss();
  resetPrimaryWorkspaces();
  window.workspaceSearch?.reset();
  resetCollectionSearch();
  if (typeof resetNetworkTools === 'function') resetNetworkTools();
  if (typeof resetScanTool === 'function') resetScanTool();
  clearTimeout(autoLockTimer);
  autoLockTimer = null;
  sessionAccessCode = '';
  state.vaultKey = null;
  state.section = workspaceModules.landingSection;
  state.item = null;
  state.folder = null;
  state.mode = 'view';
  $('#content').replaceChildren();
  resetPinUI();
  closeModal();
  closeContextMenu();
  $('#app').classList.add('hidden');
  if (connectedWorkspaceReady) {
    $('#connectionGate').classList.add('hidden');
    $('#lock').classList.remove('hidden');
  } else {
    $('#lock').classList.add('hidden');
    $('#connectionGate').classList.remove('hidden');
  }
}
async function scheduleAutoLock() {
  clearTimeout(autoLockTimer);
  autoLockTimer = null;
  if ($('#app').classList.contains('hidden') || !state.vaultKey) return;
  accessSessionKey = state.vaultKey;
  accessSessionDeadline = performance.now() + 4 * 60 * 60 * 1000;
  autoLockTimer = setTimeout(lockApplication, Math.max(1,accessSessionDeadline-performance.now()));
}

function registerActivityForAutoLock() {
  ['mousedown', 'keydown', 'touchstart', 'wheel', 'pointermove'].forEach(ev => {
    document.addEventListener(ev, event => {
      if (event.isTrusted && !$('#app').classList.contains('hidden')) {
        if(accessSessionKey===state.vaultKey&&accessSessionDeadline&&performance.now()>=accessSessionDeadline)lockApplication();
        else scheduleAutoLock();
      }
    }, {
      passive: true
    });
  });
}
async function encryptBlobWithKey(text, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(text || '');
  try {
    const out = new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,data));
    return {iv:[...iv],data:[...out]};
  } finally { data.fill(0); }
}
async function decryptBlobWithKey(blob, key) {
  if (!blob) return '';
  const out = await crypto.subtle.decrypt({
      name: 'AES-GCM',
      iv: new Uint8Array(blob.iv)
    },
    key,
    new Uint8Array(blob.data)
  );
  const bytes=new Uint8Array(out);
  try { return new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
  finally { bytes.fill(0); }
}
async function changeAccessCode() {
  const oldCode = $('#oldAccessCode')?.value || '';
  const newCode = $('#newAccessCode')?.value || '';
  const confirmCode = $('#confirmAccessCode')?.value || '';

  if (!/^\d{4}$/.test(oldCode) || !/^\d{4}$/.test(newCode)) {
    appNotify('Le code doit contenir exactement 4 chiffres.', {kind: 'error'});
    return;
  }
  if (newCode !== confirmCode) {
    appNotify('Les deux nouveaux codes ne correspondent pas.', {kind: 'error'});
    return;
  }
  if (!await verifyAccessCode(oldCode)) {
    appNotify('Ancien code incorrect.', {kind: 'error'});
    return;
  }
  if (oldCode === newCode) {
    appNotify('Le nouveau code est identique à l’ancien.', {kind: 'error'});
    return;
  }

  const oldKey = await deriveVaultKey(oldCode);
  const newKey = await deriveVaultKey(newCode);
  const vaultItems = (await all('items')).filter(x => x.type === 'vault');

  if (!await appConfirm(`Changer le code et rechiffrer ${vaultItems.length} fiche(s) du coffre ?`)) return;

  try {
    portableBusy = true;
    const changes = [];
    for (const x of vaultItems) {
      if (x.vaultBlobEnc) {
        const clear = await decryptBlobWithKey(x.vaultBlobEnc, oldKey);
        x.vaultBlobEnc = await encryptBlobWithKey(clear, newKey);
      }
      if (x.passwordEnc) {
        const clear = await decryptBlobWithKey(x.passwordEnc, oldKey);
        x.passwordEnc = await encryptBlobWithKey(clear, newKey);
      }
      if (db?.native) changes.push({
        action: 'put',
        store: 'items',
        record: x
      });
      else await rawPut('items', x);
    }
    const accessRecord = {
      key: 'accessCodeHash',
      value: await hashAccessCode(newCode)
    };
    if (db?.native) await db.batch([...changes, {
      action: 'put',
      store: 'settings',
      record: accessRecord
    }]);
    else await rawPut('settings', accessRecord);
    await ensureSecuritySettings();
    portableBusy = false;

    sessionAccessCode = newCode;
    state.vaultKey = newKey;
    const saved = await writePortableFile();
    if (localServiceAvailable() && !saved) {
      appNotify('Le nouveau code et le coffre rechiffre restent dans ce navigateur. Sauvegarde ou exporte cette base avant de fermer.');
      return;
    }
    closeModal();
    appNotify('Code d’accès modifié. Le coffre a été rechiffré.');
    await scheduleAutoLock();
  } catch (e) {
    portableBusy = false;
    console.error(e);
    appNotify('Le changement de code a échoué. Aucune modification complète n’a été validée.', {kind: 'error'});
  }
}

async function resetInterfaceSettings() {
  if (!await appConfirm('Réinitialiser uniquement les réglages d’interface ? Les données ne seront pas supprimées.')) return;
  localStorage.removeItem('itw-explorer-width');
  localStorage.removeItem(interfacePreferenceKey());applyInterfacePreferences({});
  expandedFolders.clear();
  document.documentElement.style.setProperty('--explorer-width', '260px');
  closeModal();
  renderWorkspace();
}

function initPin() {
  $('#pinDots').innerHTML = Array.from({
    length: 4
  }, () => '<span class="dot"></span>').join('');
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'C'];
  $('#keypad').innerHTML = keys.map(k => `<button type="button" class="key" data-key="${k}" ${/^\d$/.test(k)?'':`title="${k==='C'?'Effacer le code':'Effacer le dernier chiffre'}" aria-label="${k==='C'?'Effacer le code':'Effacer le dernier chiffre'}"`}>${k==='C'?settingsIcon('rotate-ccw'):k}</button>`).join('');
  $('#keypad').onclick = e => {
    const b = e.target.closest('[data-key]');
    if (b) pinKey(b.dataset.key)
  };
  document.addEventListener('keydown', e => {
    if (!$('#lock').classList.contains('hidden')) {
      if (/^\d$/.test(e.key)) pinKey(e.key);
      else if (e.key === 'Backspace') pinKey('⌫');
      else if (e.key === 'Escape') pinKey('C');
    }
  });
  refreshPinLockout();
}
async function pinKey(k) {
  if ($('#lock').classList.contains('hidden') || !connectedWorkspaceReady) return;
  loadPinAttemptState();
  refreshPinLockout();
  if (pinBusy || pinIsBlocked()) return;
  $('#lockError').textContent = '';
  if (k === 'C') pin = '';
  else if (k === '⌫') pin = pin.slice(0, -1);
  else if (/^\d$/.test(k) && pin.length < 4) pin += k;
  else return;
  [...document.querySelectorAll('#pinDots .dot')].forEach((d, i) => d.classList.toggle('on', i < pin.length));
  if (pin.length === 4) {
    const entered = pin,
      attempt = ++pinAttempt;
    setPinBusy(true);
    try {
      const valid = await verifyAccessCode(entered);
      if (attempt !== pinAttempt) return;
      loadPinAttemptState();
      refreshPinLockout();
      if (pinIsBlocked()) return;
      if (valid && connectedWorkspaceReady) {
        const key = await deriveVaultKey(entered);
        if (attempt !== pinAttempt || !connectedWorkspaceReady || pinIsBlocked()) return;
        sessionAccessCode = entered;
        state.vaultKey = key;
        await openSection(workspaceModules.landingSection);
        if (attempt !== pinAttempt || !connectedWorkspaceReady || pinIsBlocked()) return;
        const completed = await unlockTransition.play();
        if (!completed || attempt !== pinAttempt) return;
        clearPinAttemptState();
        pin = '';
        document.querySelectorAll('#pinDots .dot').forEach(dot => dot.classList.remove('on'));
        updateDataStatus(currentDataStatusState(), portableFileName);
        await scheduleAutoLock();
        $('#brand').focus({
          preventScroll: true
        });
      } else {
        recordPinFailure();
        if (!pinIsBlocked()) {
          $('#lockError').textContent = 'Code incorrect (' + pinFailures + '/' + PIN_FAILURE_LIMIT + ').';
          pinResetTimer = setTimeout(() => {
            if (attempt !== pinAttempt) return;
            pinResetTimer = null;
            pin = '';
            setPinBusy(false);
            document.querySelectorAll('#pinDots .dot').forEach(dot => dot.classList.remove('on'));
          }, 350);
        }
      }
    } catch (error) {
      if (attempt !== pinAttempt) return;
      lockApplication();
      $('#lockError').textContent = 'Impossible de d\u00e9verrouiller la base. R\u00e9essaie.';
      console.warn('Unlock failed:', error);
    } finally {
      if (attempt === pinAttempt && !pinResetTimer) setPinBusy(false);
    }
  }
}

/* Legacy desktop key derivation; the web adapter supplies its workspace key. */
async function deriveVaultKey(code) {
  let meta = await setting('vaultCrypto', null);
  if (!meta) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    meta = {
      salt: [...salt]
    };
    await setSetting('vaultCrypto', meta);
  }
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({
      name: 'PBKDF2',
      salt: new Uint8Array(meta.salt),
      iterations: 250000,
      hash: 'SHA-256'
    },
    base, {
      name: 'AES-GCM',
      length: 256
    }, false, ['encrypt', 'decrypt']
  );
}
async function encSecret(text) {
  return encryptBlobWithKey(text,state.vaultKey);
}
async function decSecret(blob) {
  return decryptBlobWithKey(blob,state.vaultKey);
}
// End-to-end layer of the vault: a passphrase only its owner knows seals the secrets inside the record. The server,
// which can open the workspace key, only ever sees this inner ciphertext. Forgetting the phrase loses those secrets.
const vaultE2E={keys:new Map(),phrase:null,session:null};
const e2eBase64=bytes=>btoa(String.fromCharCode(...bytes)),e2eBytes=text=>Uint8Array.from(atob(text),c=>c.charCodeAt(0));
function vaultE2EState(){
  if(vaultE2E.session!==state.vaultKey){vaultE2E.keys.clear();vaultE2E.phrase=null;vaultE2E.session=state.vaultKey;}
  return vaultE2E;
}
async function vaultE2EKey(salt){
  const store=vaultE2EState();
  if(!store.keys.has(salt)){
    if(!store.phrase)return null;
    const base=await crypto.subtle.importKey('raw',new TextEncoder().encode(store.phrase),'PBKDF2',false,['deriveKey']);
    store.keys.set(salt,await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:e2eBytes(salt),iterations:600000},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']));
  }
  return store.keys.get(salt);
}
async function vaultE2ESeal(secrets){
  const store=vaultE2EState(),salt=store.keys.keys().next().value||e2eBase64(crypto.getRandomValues(new Uint8Array(16)));
  const key=await vaultE2EKey(salt);if(!key)throw new Error('Phrase du coffre requise.');
  const iv=crypto.getRandomValues(new Uint8Array(12));
  return {v:1,salt,iv:e2eBase64(iv),data:e2eBase64(new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,tagLength:128},key,new TextEncoder().encode(JSON.stringify(secrets)))))};
}
async function vaultE2EOpen(box){
  if(box?.v!==1||typeof box.salt!=='string'||typeof box.iv!=='string'||typeof box.data!=='string')return null;
  const key=await vaultE2EKey(box.salt);if(!key)return null;
  try{return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:e2eBytes(box.iv),tagLength:128},key,e2eBytes(box.data))));}
  catch{vaultE2E.keys.delete(box.salt);return null;}
}
// Asks the phrase that opens this box, or (without a box) the phrase that will seal a first record, typed twice.
async function vaultE2EUnlock(box=null){
  const store=vaultE2EState();
  if(!box&&store.phrase)return true;
  const phrase=await appPrompt(box?'Tape la phrase du coffre pour ouvrir les secrets protégés de bout en bout.':'Choisis la phrase du coffre (12 caractères minimum). Elle n’est jamais envoyée : si tu l’oublies, les secrets protégés sont perdus.','',{title:'Phrase du coffre',inputType:'password',confirmLabel:box?'Ouvrir':'Continuer'});
  if(phrase===null)return false;
  if(!box){
    if(phrase.length<12){appNotify('La phrase du coffre doit contenir au moins 12 caractères.',{kind:'error'});return false;}
    if(await appPrompt('Retape la phrase du coffre.','',{title:'Phrase du coffre',inputType:'password',confirmLabel:'Valider'})!==phrase){appNotify('Les deux phrases ne correspondent pas.',{kind:'error'});return false;}
    vaultE2EState().phrase=phrase;return true;
  }
  const previous=store.phrase;store.phrase=phrase;
  if(await vaultE2EOpen(box))return true;
  store.phrase=previous;appNotify('Phrase du coffre incorrecte.',{kind:'error'});return false;
}

;
/* js/network/ip-tools.js */
'use strict';

const networkMath = (() => {
  const maxRanges = 256;
  const parseAddress = value => {
    const text = String(value || '').trim();
    if (!text || text.includes('%') || !ipaddr.isValid(text)) throw new Error('Adresse IP invalide.');
    const address = ipaddr.parse(text);
    if (address.kind() === 'ipv4' && !ipaddr.IPv4.isValidFourPartDecimal(text)) throw new Error('Une IPv4 doit contenir quatre nombres d\u00e9cimaux, sans z\u00e9ro initial.');
    return address;
  };
  const type = family => family === 'ipv4' ? ipaddr.IPv4 : ipaddr.IPv6;
  const integer = address => address.toByteArray().reduce((value, byte) => (value << 8n) + BigInt(byte), 0n);
  const fromInteger = (value, bits) => {
    const bytes = Array(bits / 8);
    let rest = value;
    for (let index = bytes.length - 1; index >= 0; index--) {
      bytes[index] = Number(rest & 255n);
      rest >>= 8n
    }
    return ipaddr.fromByteArray(bytes);
  };
  const parsePrefix = (value, bits) => {
    const text = String(value).trim().replace(/^\//, '');
    if (!/^\d+$/.test(text) || Number(text) > bits) throw new Error('Pr\u00e9fixe invalide : 0 \u00e0 ' + bits + '.');
    return Number(text);
  };
  const parseCIDR = value => {
    const text = String(value || '').trim(),
      parts = text.split('/');
    if (parts.length !== 2) throw new Error('Adresse et pr\u00e9fixe CIDR requis.');
    const address = parseAddress(parts[0]),
      family = address.kind(),
      bits = family === 'ipv4' ? 32 : 128,
      prefix = parsePrefix(parts[1], bits);
    const parsed = ipaddr.parseCIDR(address.toString() + '/' + prefix),
      api = type(family);
    const network = api.networkAddressFromCIDR(parsed[0].toString() + '/' + prefix),
      last = api.broadcastAddressFromCIDR(parsed[0].toString() + '/' + prefix);
    return {
      address,
      network,
      last,
      family,
      bits,
      prefix,
      cidr: network.toString() + '/' + prefix,
      size: 1n << BigInt(bits - prefix)
    };
  };
  const subnet = value => {
    const result = parseCIDR(value),
      api = type(result.family),
      ipv4 = result.family === 'ipv4';
    const mask = api.subnetMaskFromPrefixLength(result.prefix),
      reserved = ipv4 && result.prefix < 31;
    return {
      ...result,
      mask: mask.toString(),
      wildcard: ipv4 ? ipaddr.fromByteArray(mask.toByteArray().map(byte => 255 - byte)).toString() : null,
      broadcast: reserved ? result.last.toString() : null,
      hosts: ipv4 ? result.size - (reserved ? 2n : 0n) : null,
      firstHost: ipv4 ? fromInteger(integer(result.network) + (reserved ? 1n : 0n), result.bits).toString() : null,
      lastHost: ipv4 ? fromInteger(integer(result.last) - (reserved ? 1n : 0n), result.bits).toString() : null
    };
  };
  const mask = (value, family = 'ipv4') => {
    if (!['ipv4', 'ipv6'].includes(family)) throw new Error('Famille IP invalide.');
    const text = String(value || '').trim(),
      bits = family === 'ipv4' ? 32 : 128;
    let prefix;
    if (/^\/?\d+$/.test(text)) prefix = parsePrefix(text, bits);
    else {
      const address = parseAddress(text);
      if (address.kind() !== family) throw new Error('Le masque ne correspond pas \u00e0 la famille IP.');
      prefix = address.prefixLengthFromSubnetMask();
      if (prefix === null) throw new Error('Masque non contigu.');
    }
    const address = type(family).subnetMaskFromPrefixLength(prefix);
    return {
      family,
      bits,
      prefix,
      mask: address.toString(),
      wildcard: family === 'ipv4' ? ipaddr.fromByteArray(address.toByteArray().map(byte => 255 - byte)).toString() : null,
      size: 1n << BigInt(bits - prefix)
    };
  };
  const membership = (ip, cidr) => {
    const address = parseAddress(ip),
      range = parseCIDR(cidr),
      sameFamily = address.kind() === range.family;
    const belongs = sameFamily && address.match([range.network, range.prefix]);
    let role = '';
    if (belongs && range.family === 'ipv4') {
      role = range.prefix === 32 ? 'Adresse unique' : range.prefix === 31 ? 'Extr\u00e9mit\u00e9 point \u00e0 point' : address.toString() === range.network.toString() ? 'Adresse r\u00e9seau' : address.toString() === range.last.toString() ? 'Adresse broadcast' : 'Adresse h\u00f4te';
    }
    return {
      address: address.toString(),
      range,
      belongs,
      sameFamily,
      role
    };
  };
  const overlaps = value => {
    const lines = String(value || '').split(/\r?\n/).map((text, index) => ({
      text: text.trim(),
      line: index + 1
    })).filter(row => row.text);
    if (!lines.length) throw new Error('Aucune plage CIDR.');
    if (lines.length > maxRanges) throw new Error('Maximum ' + maxRanges + ' plages par analyse.');
    const ranges = lines.map(row => {
        try {
          return {
            ...parseCIDR(row.text),
            source: row.text,
            line: row.line
          }
        } catch (error) {
          throw new Error('Ligne ' + row.line + ' : ' + error.message)
        }
      }),
      pairs = [];
    for (let a = 0; a < ranges.length; a++)
      for (let b = a + 1; b < ranges.length; b++) {
        const first = ranges[a],
          second = ranges[b];
        if (first.family !== second.family) continue;
        const smaller = first.prefix >= second.prefix ? first : second,
          larger = smaller === first ? second : first;
        if (!smaller.network.match([larger.network, larger.prefix])) continue;
        pairs.push({
          first,
          second,
          intersection: smaller.cidr,
          relation: first.prefix === second.prefix ? 'Identiques' : first.prefix < second.prefix ? 'A contient B' : 'B contient A'
        });
      }
    return {
      ranges,
      pairs
    };
  };
  return {
    parseAddress,
    parseCIDR,
    subnet,
    mask,
    membership,
    overlaps,
    maxRanges
  };
})();

;
/* js/network/mac-vendor.js */
'use strict';

// Maker of a network card from the first half of its MAC address (IEEE list, loaded on first use only).
const macVendor = (() => {
  let table = null, loading = null;
  const waiting = new Set();
  function load() {
    loading ||= fetch('data/mac-vendors.json').then(response => response.ok ? response.json() : Promise.reject(new Error('Liste des fabricants indisponible.'))).then(data => {
      table = new Map();
      for (const entry of data.prefixes.split(',')) table.set(entry.slice(0, 6), data.names[parseInt(entry.slice(6), 36)]);
      for (const done of waiting) done();
      waiting.clear();
    }).catch(() => { loading = null; });
    return loading;
  }
  // Returns the maker now if known; otherwise starts loading and calls redraw once the list is there.
  function label(mac, redraw) {
    const hex = String(mac || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
    if (hex.length < 6) return '';
    // Second bit of the first byte: an address chosen by the device itself (phones hide their real one this way).
    if (parseInt(hex[1], 16) & 2) return 'adresse aléatoire (souvent un téléphone)';
    if (table) return table.get(hex.slice(0, 6)) || '';
    if (redraw) waiting.add(redraw);
    load();
    return '';
  }
  return Object.freeze({label, load});
})();

;
/* js/network/hash-tools.js */
'use strict';

const fileHashTools = (() => {
  const algorithms = {
    'SHA-256': {
      factory: 'createSHA256',
      length: 64
    },
    'SHA-384': {
      factory: 'createSHA384',
      length: 96
    },
    'SHA-512': {
      factory: 'createSHA512',
      length: 128
    },
    'SHA-1': {
      factory: 'createSHA1',
      length: 40
    },
    MD5: {
      factory: 'createMD5',
      length: 32
    }
  };
  const chunkSize = 2 * 1024 * 1024;
  const algorithmForHash = hash => Object.keys(algorithms).find(name => algorithms[name].length === hash.length);
  const algorithmName = value => String(value).toUpperCase().replace(/^SHA-?(\d+)$/, 'SHA-$1');
  const basename = name => name.replace(/\\/g, '/').split('/').pop();
  const entry = (hash, name = '', algorithm = '') => {
    hash = hash.toLowerCase();
    const detected = algorithmForHash(hash);
    if (!detected || algorithm && algorithmName(algorithm) !== detected) throw new Error('Somme de contr\u00f4le invalide.');
    return {
      hash,
      name,
      algorithm: detected
    };
  };
  const parseChecksums = value => {
    const text = String(value || '').trim();
    if (!text) return [];
    const entries = [];
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed === '-----BEGIN PGP SIGNATURE-----') break;
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
      let match = trimmed.match(/^(MD5|SHA-?(?:1|256|384|512))\s*\((.+)\)\s*=\s*([a-f0-9]+)$/i);
      if (match) {
        entries.push(entry(match[3], match[2], match[1]));
        continue
      }
      match = trimmed.match(/^(MD5|SHA-?(?:1|256|384|512))\s*[:=]\s*([a-f0-9]+)$/i);
      if (match) {
        entries.push(entry(match[2], '', match[1]));
        continue
      }
      match = trimmed.match(/^(MD5|SHA-?(?:1|256|384|512))\s+([a-f0-9]+)(?:\s+(.+))?$/i);
      if (match) {
        entries.push(entry(match[2], match[3] || '', match[1]));
        continue
      }
      match = trimmed.match(/^(\\?)([a-f0-9]{32}|[a-f0-9]{40}|[a-f0-9]{64}|[a-f0-9]{96}|[a-f0-9]{128})[ \t]+\*?(.+)$/i);
      if (match) {
        const name = match[1] ? match[3].replace(/\\([\\nr])/g, (_, character) => character === 'n' ? '\n' : character === 'r' ? '\r' : '\\') : match[3];
        entries.push(entry(match[2], name));
        continue;
      }
      if (/^[a-f0-9]+(?:[\s:-]+[a-f0-9]+)*$/i.test(trimmed)) {
        const compact = trimmed.replace(/[\s:-]/g, '');
        if (algorithmForHash(compact)) entries.push(entry(compact));
      }
    }
    if (!entries.length) throw new Error('Aucune somme de contr\u00f4le valide. V\u00e9rifie le hash attendu.');
    return entries;
  };
  const resolveExpected = (value, algorithm = 'auto', filename = '') => {
    if (algorithm !== 'auto' && !algorithms[algorithm]) throw new Error('Algorithme de hachage inconnu.');
    let entries = parseChecksums(value);
    if (!entries.length) return {
      hash: '',
      name: '',
      algorithm: algorithm === 'auto' ? 'SHA-256' : algorithm
    };
    const named = entries.filter(item => item.name);
    if (named.length) {
      if (filename) {
        entries = named.filter(item => basename(item.name) === filename);
        if (!entries.length) entries = named.filter(item => basename(item.name).toLowerCase() === filename.toLowerCase());
        if (!entries.length) throw new Error('Aucune somme de contr\u00f4le pour \u00ab ' + filename + ' \u00bb.');
      } else {
        if (new Set(named.map(item => item.name)).size > 1) throw new Error('S\u00e9lectionne un fichier pr\u00e9sent dans cette liste.');
        entries = named;
      }
    }
    if (algorithm !== 'auto') {
      entries = entries.filter(item => item.algorithm === algorithm);
      if (!entries.length) throw new Error('Le hash attendu ne correspond pas au format ' + algorithm + '.');
    }
    if (new Set(entries.map(item => item.algorithm + ':' + item.hash)).size > 1) throw new Error('Plusieurs sommes de contr\u00f4le possibles. Choisis un algorithme ou une seule ligne.');
    return entries[0];
  };
  const normalizeExpected = (value, algorithm, filename) => resolveExpected(value, algorithm, filename).hash;
  const compare = (hash, expected, algorithm, filename) => {
    const normalized = normalizeExpected(expected, algorithm, filename);
    return {
      expected: normalized,
      match: normalized ? hash.toLowerCase() === normalized : null
    };
  };
  const digest = async (file, algorithm, {
    signal,
    onProgress
  } = {}) => {
    if (!algorithms[algorithm]) throw new Error('Algorithme de hachage inconnu.');
    const checkAborted = () => {
      if (signal?.aborted) throw new DOMException('Calcul annul\u00e9.', 'AbortError')
    };
    checkAborted();
    // The WebAssembly hashers (streamed, so multi-gigabyte files stay within memory) load on first use only.
    const factory = algorithms[algorithm].factory;
    if (typeof globalThis.hashwasm?.[factory] !== 'function')
      await loadAppScript('vendor/hash-wasm-4.12.0-' + factory.slice(6).toLowerCase() + '.min.js');
    checkAborted();
    const hasher = await globalThis.hashwasm[factory]();
    checkAborted();
    onProgress?.({
      loaded: 0,
      total: file.size
    });
    // Bound memory use and yield between blocks so large downloads remain cancellable.
    for (let offset = 0; offset < file.size; offset += chunkSize) {
      checkAborted();
      const end = Math.min(offset + chunkSize, file.size);
      const bytes = new Uint8Array(await file.slice(offset, end).arrayBuffer());
      checkAborted();
      if (bytes.length !== end - offset) throw new Error('Lecture du fichier incompl\u00e8te. S\u00e9lectionne-le \u00e0 nouveau.');
      hasher.update(bytes);
      onProgress?.({
        loaded: end,
        total: file.size
      });
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    checkAborted();
    const result = hasher.digest('hex');
    onProgress?.({
      loaded: file.size,
      total: file.size
    });
    return result;
  };
  const checksum = (hash, filename) => {
    const escaped = /[\\\n\r]/.test(filename);
    const name = filename.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\r/g, '\\r');
    return (escaped ? '\\' : '') + hash + '  ' + name + '\n';
  };
  return {
    algorithms,
    chunkSize,
    digest,
    parseChecksums,
    resolveExpected,
    normalizeExpected,
    compare,
    checksum
  };
})();

;
/* js/data/item-relations.js */
'use strict';

function itemLinkIds(item) {
  return [...new Set((Array.isArray(item?.linkedItemIds) ? item.linkedItemIds : []).filter(id => typeof id === 'string' && id !== item.id))]
}

;
/* js/data/legacy-library.js */
'use strict';

function migrateProtocolLibrary(data, stamp = now()) {
  data.items ??= [];
  data.folders ??= [];
  const ids = new Set(data.folders.filter(folder => folder.section === 'protocol' || (
    folder.section === 'memo' && (folder.id === '1d56491b-a818-48ac-8bda-9438439e46c1' || /^ports\s*(?:&|et|\/)\s*protocoles$/i.test(folder.name || ''))
  )).map(folder => folder.id));
  let expanded = true,
    changed = false;
  while (expanded) {
    expanded = false;
    for (const folder of data.folders) {
      if (folder.section === 'memo' && ids.has(folder.parentId) && !ids.has(folder.id)) {
        ids.add(folder.id);
        expanded = true
      }
    }
  }
  for (const folder of data.folders) {
    if (!ids.has(folder.id)) continue;
    if (folder.section !== 'protocol') {
      folder.section = 'protocol';
      changed = true
    }
    if (folder.parentId && !ids.has(folder.parentId)) {
      folder.parentId = null;
      changed = true
    }
  }
  for (const item of data.items) {
    if (!ids.has(item.folderId) || !['memo', 'procedure'].includes(item.type)) continue;
    item.documentType = item.type;
    item.type = 'protocol';
    item.updatedAt = stamp;
    changed = true;
  }
  if (changed) data.updatedAt = stamp;
  return data;
}

function regroupTechnologyLibrary(data, stamp = now(), createId = uid) {
  migrateProtocolLibrary(data, stamp);
  const aliases = {
    memo: {
      'Pentest - Linux': 'Linux',
      'Pentest - Windows / AD': 'Active Directory',
      'Routing - Référentiel': 'Routing',
      'Routing - Procédures': 'Routing',
      'Switching - Référentiel': 'Switching',
      'Switching - Procédures': 'Switching',
      'Wi-Fi - Référentiel': 'Wi-Fi',
      'Wi-Fi - Procédures': 'Wi-Fi',
      'Pentest - Wi-Fi': 'Wi-Fi',
      'VPN - Référentiel': 'VPN',
      'VPN - Procédures': 'VPN',
      'PKI / TLS': 'TLS / PKI',
      'PKI / Certificats': 'TLS / PKI',
      'HTTP / HTTPS': 'Web / API',
      'Pentest - Web / API': 'Web / API',
      'IP & Subnetting': 'TCP / IP',
      'SNMP / Syslog / NetFlow': 'SNMP',
      'DNS / DHCP': 'DNS',
      'Systèmes / Services': 'Diagnostic systèmes',
      'Firewall': 'Firewall',
      'Pentest - Méthodologie': 'Méthodologie',
      'Pentest - Preuves et restitution': 'Preuves et restitution',
      'Pentest - Réseau et équipements': 'Réseau',
      'Pentest - Cloud et CI/CD': 'Cloud / CI/CD',
      'Pentest - Outils': 'Outils',
      'Pentest - Conteneurs': 'Conteneurs',
      'Pentest - Vulnérabilités': 'Vulnérabilités',
      'Pentest - Services et protocoles': 'Services et protocoles',
      'Pentest - TLS / DNS': 'TLS / PKI'
    },
    command: {
      'Cisco Nexus - NX-OS': 'Cisco Nexus',
      'Cisco Catalyst - IOS / IOS-XE': 'Cisco Catalyst',
      'FortiGate': 'FortiGate / FortiOS',
      'Windows / PowerShell': 'Windows',
      'Stormshield - Console': 'Stormshield',
      'Stormshield - Serverd': 'Stormshield',
      'Juniper - Junos commun': 'Juniper',
      'Juniper - SRX uniquement': 'Juniper',
      'Aruba Wi-Fi - Instant': 'Aruba Wi-Fi',
      'Aruba Wi-Fi - Contrôleur AOS 8': 'Aruba Wi-Fi',
      'EfficientIP - Tests DNS Linux': 'EfficientIP / SOLIDserver',
      'Identity Collector - Tests Windows': 'Identity Collector',
      'Ivanti VPN - Tests Windows': 'Ivanti VPN',
      'FortiClient EMS - CLI Linux / VM': 'FortiClient EMS',
      'FortiWeb - WAF': 'FortiWeb',
      'Centreon - Collecte Linux': 'Centreon',
      'Oxidized - Collecteur Linux': 'Oxidized',
      'Observium - Serveur Linux': 'Observium',
      'Pentest - Linux': 'Linux',
      'Pentest - Windows / AD': 'Active Directory',
      'Pentest - Captures': 'Captures',
      'Pentest - Nmap / Réseau': 'Nmap',
      'Pentest - Wi-Fi': 'Wi-Fi',
      'Pentest - Preuves': 'Preuves et restitution',
      'Pentest - SSH': 'SSH',
      'Pentest - Web / API': 'Web / API',
      'Pentest - TLS / DNS': 'TLS / PKI',
      'Pentest - Conteneurs': 'Conteneurs',
      'Pentest - Vulnérabilités': 'Vulnérabilités',
      'Pentest - Services et protocoles': 'Services et protocoles'
    },
    template: {
      'Templates réseau & sécurité': 'Réseau',
      'Pentest - Rapports': 'Audit et restitution'
    }
  };
  const tools = [
    [/^(?:SMB\b|Samba\b)/i, 'SMB'],
    [/^(?:LDAP\b|LDAPS\b)/i, 'LDAP'],
    [/^SNMP/i, 'SNMP'],
    [/^(?:DNS\b|dig\b)/i, 'DNS'],
    [/^TLS\b/i, 'TLS / PKI'],
    [/^Burp Suite\b/i, 'Burp Suite'],
    [/^OWASP ZAP\b/i, 'OWASP ZAP'],
    [/^ffuf\b/i, 'ffuf'],
    [/^Nmap\b/i, 'Nmap'],
    [/^SSH\b/i, 'SSH'],
    [/^Docker\b/i, 'Docker'],
    [/^Kubernetes\b/i, 'Kubernetes'],
    [/^Trivy\b/i, 'Trivy'],
    [/^Nuclei\b/i, 'Nuclei'],
    [/^SQLmap\b/i, 'SQLmap']
  ];
  const mixed = new Set(['Pentest - Outils', 'Pentest - Conteneurs', 'Pentest - Vulnérabilités', 'Pentest - Services et protocoles', 'Pentest - TLS / DNS', 'Pentest - Windows / AD']);
  const systemTargets = {
    'SNMP ne répond pas': 'SNMP',
    'LDAP bind échoue': 'LDAP',
    'Syslog absent': 'Syslog',
    'RADIUS timeout': 'AAA / IAM',
    'RADIUS Access-Reject': 'AAA / IAM',
    'NTP désynchronisé': 'NTP',
    'MTU / fragmentation': 'TCP / IP',
    'Perte de paquets réseau': 'TCP / IP',
    'Port TCP fermé': 'TCP / IP',
    'CPU switch élevée': 'Switching'
  };
  const templateTitles = {
    "Mail \u2014 Demande d'ouverture de flux": ["Demande d'ouverture de flux", 'Réseau'],
    'Mail \u2014 Compte rendu incident': ["Compte rendu d'incident", 'Incidents'],
    'Procédure modèle': ['Procédure technique', 'Procédures'],
    'Rapport \u2014 Diagnostic réseau': ['Diagnostic réseau', 'Réseau'],
    'Rapport \u2014 Changement firewall': ['Changement firewall', 'Firewall'],
    'Rapport pentest - modèle de mission': ["Rapport d'audit", 'Audit et restitution'],
    'Constat pentest - modèle et retest': ['Constat et retest', 'Audit et restitution']
  };
  data.items ??= [];
  data.folders ??= [];
  const originalFolders = (data.folders || []).map(folder => ({
    ...folder
  }));
  const sourceById = new Map(originalFolders.map(folder => [folder.id, folder]));
  const counts = new Map();
  for (const item of data.items || []) counts.set(item.folderId, (counts.get(item.folderId) || 0) + 1);
  const canonical = section => new Set([...Object.values(aliases[section]), ...tools.map(x => x[1]), 'Linux', 'Windows', 'DNS', 'DHCP', 'AAA / IAM', 'NTP', 'Syslog', 'NetFlow / IPFIX', 'SSH', 'Captures', 'Incidents', 'Procédures']);
  const recognized = folder => aliases[folder.section] && !folder.deletedAt && (aliases[folder.section][folder.name] || canonical(folder.section).has(folder.name) || /^Pentest - /i.test(folder.name));
  const cleanName = name => name.replace(/^Pentest - /i, '');
  const groups = new Map(),
    tasks = [],
    claimed = new Set(),
    targets = new Map();
  let changed = false;
  const addGroup = (section, name) => {
    const key = section + '\0' + name;
    groups.set(key, {
      section,
      name
    });
    return key
  };
  const classify = (item, section, source) => {
    const title = item.title || '',
      fallback = aliases[section][source] || cleanName(source);
    if (section === 'template') return templateTitles[title]?.[1] || fallback;
    if (mixed.has(source)) {
      const tool = tools.find(([pattern]) => pattern.test(title));
      if (tool) return tool[1];
      if (source === 'Pentest - Windows / AD') return /^Windows\b/i.test(title) ? 'Windows' : 'Active Directory';
      return fallback;
    }
    if (section === 'memo') {
      if (source === 'DNS / DHCP') return /^DHCP\b/i.test(title) ? 'DHCP' : 'DNS';
      if (source === 'PKI / Certificats' && /^LDAPS\b/i.test(title)) return 'LDAP';
      if (source === 'SNMP / Syslog / NetFlow') {
        if (/^Syslog\b/i.test(title)) return 'Syslog';
        if (/^(?:NetFlow|IPFIX)\b/i.test(title)) return 'NetFlow / IPFIX';
        return 'SNMP';
      }
      if (source === 'Systèmes / Services') return systemTargets[title] || fallback;
      if (source === 'Switching - Procédures' && /^SSH\b/i.test(title)) return 'SSH';
      if (source === 'Firewall' && /^Check Point\b/i.test(title)) return 'Check Point';
      if (source === 'Pentest - Réseau et équipements') {
        if (/^Préparer l'audit/i.test(title)) return 'Méthodologie';
        if (/^Réseau - découverte/i.test(title)) return 'Nmap';
      }
      if (source === 'Pentest - Web / API') return 'Web / API';
      return fallback;
    }
    if (section === 'command') {
      if (source === 'Pentest - Web / API') {
        if (/^ffuf\b/i.test(title)) return 'ffuf';
        return 'Web / API';
      }
      if (source === 'Pentest - TLS / DNS') return /^(?:DNS|dig)\b/i.test(title) ? 'DNS' : 'TLS / PKI';
      if (source === 'Linux' || source === 'Pentest - Linux') {
        const command = item.content || '';
        if (/^curl\b/i.test(command)) return 'Web / API';
        if (/^openssl\b/i.test(command)) return 'TLS / PKI';
        if (/^(?:dig|resolvectl|nslookup|host)\b/i.test(command)) return 'DNS';
        if (/^tcpdump\b/i.test(command)) return 'Captures';
        if (/^sshd\b/i.test(command)) return 'SSH';
        return 'Linux';
      }
      if (source === 'Windows / PowerShell' || source === 'Windows') {
        const command = item.content || '';
        if (/^(?:Resolve-DnsName|Get-DnsClientCache|Clear-DnsClientCache)\b/i.test(command)) return 'DNS';
        if (/^(?:klist|gpresult|nltest|Test-ComputerSecureChannel)\b/i.test(command)) return 'Active Directory';
        return 'Windows';
      }
    }
    return fallback;
  };
  for (const item of data.items || []) {
    if (item.deletedAt) continue;
    const section = ['memo', 'procedure'].includes(item.type) ? 'memo' : item.type === 'command' ? 'command' : ['mail', 'report', 'template'].includes(item.type) ? 'template' : null;
    if (!section) continue;
    if (section === 'memo' && /^Pentest\s+/i.test(item.title || '')) {
      const title = item.title.replace(/^Pentest\s+/i, '');
      item.title = title.charAt(0).toUpperCase() + title.slice(1);
      // Limit the heading edit to the generated first H1; preserve the remaining HTML.
      item.content = (item.content || '').replace(/^(\s*<h1>)Pentest\s+([^<]*)(<\/h1>)/i, (_, open, text, close) => open + text.charAt(0).toUpperCase() + text.slice(1) + close);
      item.updatedAt = stamp;
      changed = true;
    }
    const template = section === 'template' ? templateTitles[item.title] : null;
    const folder = sourceById.get(item.folderId);
    let name = template?.[1] || (folder && folder.section === section && recognized(folder) ? classify(item, section, folder.name) : null);
    if (!folder && item.title === 'Checklist universelle de troubleshooting réseau') name = 'Réseau';
    if (template) {
      item.title = template[0];
      item.updatedAt = stamp;
      changed = true
    }
    if (name) tasks.push({
      item,
      key: addGroup(section, name)
    });
  }
  for (const folder of originalFolders) {
    if (!recognized(folder)) continue;
    if (!mixed.has(folder.name) || (counts.get(folder.id) || 0) === 0 || originalFolders.some(f => f.parentId === folder.id)) {
      addGroup(folder.section, aliases[folder.section][folder.name] || cleanName(folder.name));
    }
  }
  for (const [key, {
      section,
      name
    }] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
    const candidates = originalFolders.filter(folder => folder.section === section && !folder.deletedAt && !claimed.has(folder.id) && (folder.name === name || (aliases[section][folder.name] || cleanName(folder.name)) === name));
    candidates.sort((a, b) => Number(b.name === name) - Number(a.name === name) || (counts.get(b.id) || 0) - (counts.get(a.id) || 0));
    let folder = candidates.length ? (data.folders || []).find(f => f.id === candidates[0].id) : null;
    if (!folder) {
      folder = {
        id: createId(),
        section,
        name,
        parentId: null
      };
      data.folders.push(folder);
      changed = true;
    } else if (folder.name !== name) {
      folder.name = name;
      changed = true
    }
    claimed.add(folder.id);
    targets.set(key, folder);
  }
  for (const {
      item,
      key
    }
    of tasks) {
    const folder = targets.get(key);
    if (item.folderId !== folder.id) {
      item.folderId = folder.id;
      item.updatedAt = stamp;
      changed = true
    }
  }
  const redirects = new Map();
  for (const folder of originalFolders) {
    if (!recognized(folder)) continue;
    const target = targets.get(folder.section + '\0' + (aliases[folder.section][folder.name] || cleanName(folder.name)));
    if (target && target.id !== folder.id) redirects.set(folder.id, target.id);
  }
  for (const folder of data.folders || []) {
    if (redirects.has(folder.parentId)) {
      const parent = redirects.get(folder.parentId);
      folder.parentId = parent === folder.id ? null : parent;
      changed = true;
    }
  }
  const obsolete = new Set(originalFolders.filter(folder => recognized(folder) && !claimed.has(folder.id) && !(data.items || []).some(item => item.folderId === folder.id) && !data.folders.some(child => child.parentId === folder.id)).map(folder => folder.id));
  if (obsolete.size) {
    data.folders = data.folders.filter(folder => !obsolete.has(folder.id));
    changed = true
  }
  if (changed) data.updatedAt = stamp;
  return data;
}

async function regroupLocalLibrary() {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['items', 'folders'], 'readwrite');
    const itemsRequest = transaction.objectStore('items').getAll();
    const foldersRequest = transaction.objectStore('folders').getAll();
    let items, folders, changed = false,
      failure = null;
    transaction.oncomplete = () => {
      if (changed) window.workspaceSearch?.invalidate();
      resolve(changed)
    };
    transaction.onerror = transaction.onabort = () => reject(failure || transaction.error || new Error('Regroupement interrompu'));
    const regroup = () => {
      if (!items || !folders) return;
      try {
        const payload = regroupTechnologyLibrary(structuredClone({
          items,
          folders
        }));
        const originalItems = new Map(items.map(item => [item.id, JSON.stringify(item)]));
        const originalFolders = new Map(folders.map(folder => [folder.id, JSON.stringify(folder)]));
        for (const item of payload.items) {
          if (originalItems.get(item.id) !== JSON.stringify(item)) {
            transaction.objectStore('items').put(item);
            changed = true;
          }
        }
        for (const folder of payload.folders) {
          if (originalFolders.get(folder.id) !== JSON.stringify(folder)) {
            transaction.objectStore('folders').put(folder);
            changed = true;
          }
          originalFolders.delete(folder.id);
        }
        for (const id of originalFolders.keys()) {
          transaction.objectStore('folders').delete(id);
          changed = true;
        }
      } catch (error) {
        failure = error;
        transaction.abort()
      }
    };
    itemsRequest.onsuccess = () => {
      items = itemsRequest.result;
      regroup()
    };
    foldersRequest.onsuccess = () => {
      folders = foldersRequest.result;
      regroup()
    };
  });
}

async function flattenRedundantSectionRoots() {
  const folders = await activeFolders();
  const items = await activeItems();

  const expectedNames = {
    vault: ['coffre', 'coffre-fort'],
    memo: ['mémo', 'memo', 'mémos', 'memos'],
    command: ['commande', 'commandes'],
    template: ['template', 'templates']
  };

  for (const section of ['vault', 'memo', 'command', 'template']) {
    const names = expectedNames[section];
    const roots = folders.filter(f =>
      f.section === section &&
      !f.parentId &&
      names.includes(String(f.name || '').trim().toLowerCase())
    );

    for (const root of roots) {
      const children = folders.filter(f => f.parentId === root.id);
      const rootItems = items.filter(x => x.folderId === root.id);

      // Remonte les enfants à la racine de la section.
      for (const child of children) {
        child.parentId = null;
        await put('folders', child);
      }

      // Remonte aussi les éléments directement contenus dans le dossier redondant.
      for (const x of rootItems) {
        x.folderId = null;
        x.updatedAt = now();
        await put('items', x);
      }

      await del('folders', root.id);
    }
  }
}

async function ensureCommandSeparation() {
  const folders = await activeFolders();
  const items = await activeItems();

  // 1) Migre automatiquement l'arborescence historique "Commandes".
  const roots = folders.filter(f => f.section === 'memo' && String(f.name || '').trim().toLowerCase() === 'commandes');
  const migratedIds = new Set();

  for (const root of roots) {
    const ids = new Set([root.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const f of folders) {
        if (f.section === 'memo' && f.parentId && ids.has(f.parentId) && !ids.has(f.id)) {
          ids.add(f.id);
          changed = true;
        }
      }
    }
    for (const f of folders.filter(x => ids.has(x.id))) {
      f.section = 'command';
      if (f.id === root.id) f.parentId = null;
      await put('folders', f);
      migratedIds.add(f.id);
    }
  }

  // 2) Les commandes encore rangées dans un dossier Mémo deviennent racine Commandes.
  const currentFolders = await activeFolders();
  const folderById = new Map(currentFolders.map(f => [f.id, f]));
  for (const x of items.filter(x => x.type === 'command')) {
    if (x.folderId) {
      const f = folderById.get(x.folderId);
      if (!f || f.section !== 'command') {
        x.folderId = null;
      } else {}
    }
    if (!x.context) x.context = '';
    if (!x.example) x.example = '';
    x.updatedAt = x.updatedAt || now();
    await put('items', x);
  }
  await flattenRedundantSectionRoots();
}

;
/* js/data/memo-quality.js */
'use strict';

const MEMO_SECURITY_CONTENT_VERSION = 1;
const MEMO_SECURITY_GENERIC_OBJECTIVE = 'R\u00e9duire la surface d\u2019attaque, limiter les privil\u00e8ges et am\u00e9liorer la visibilit\u00e9.';
const MEMO_SECURITY_GENERIC_PRACTICES = ['Moindre privil\u00e8ge.', 'Segmentation.', 'Centralisation logs.', 'MFA.', 'Revue r\u00e9guli\u00e8re des r\u00e8gles/comptes.', 'Tests de reprise.'];
const MEMO_SECURITY_SOURCES = {
  waf: ['FortiWeb - Faux positifs et signatures', 'https://docs.fortinet.com/document/fortiweb/8.0.5/administration-guide/99155/reducing-false-positives'],
  tls: ['RFC 8446 - Authentification TLS', 'https://www.rfc-editor.org/rfc/rfc8446.html'],
  pam: ['Microsoft Entra PIM - Activation des privileges', 'https://learn.microsoft.com/en-us/entra/id-governance/privileged-identity-management/pim-configure'],
  mab: ['Cisco - MAC Authentication Bypass', 'https://www.cisco.com/c/en/us/td/docs/solutions/Enterprise/Security/TrustSec_1-99/MAB/MAB_Dep_Guide.html'],
  nac: ['NIST - Network Access Control', 'https://csrc.nist.gov/glossary/term/network_access_control'],
  dot1x: ['RFC 3580 - 802.1X et RADIUS', 'https://www.rfc-editor.org/rfc/rfc3580.html'],
  soar: ['Microsoft Sentinel - Playbooks', 'https://learn.microsoft.com/en-us/azure/sentinel/automation/run-playbooks'],
  idps: ['NIST SP 800-94 - Detection et prevention', 'https://csrc.nist.gov/pubs/sp/800/94/final'],
  logs: ['NIST SP 800-92 - Gestion des journaux', 'https://csrc.nist.gov/pubs/sp/800/92/final'],
  xdr: ['Microsoft Defender XDR - Correlation des alertes', 'https://learn.microsoft.com/en-us/defender-xdr/alerts-incidents-correlation'],
  radius: ['RFC 2865 - RADIUS', 'https://www.rfc-editor.org/rfc/rfc2865.html'],
  edr: ['Microsoft Defender for Endpoint - Investigation', 'https://learn.microsoft.com/en-us/defender-endpoint/investigate-machines'],
  ssh: ['OpenSSH - ProxyJump et configuration client', 'https://man.openbsd.org/ssh_config'],
  aaa: ['RFC 8907 - TACACS+ et AAA', 'https://www.rfc-editor.org/rfc/rfc8907.html'],
  mfa: ['NIST SP 800-63B-4 - Authentification', 'https://pages.nist.gov/800-63-4/sp800-63b.html'],
  zt: ['NIST SP 800-207 - Zero Trust Architecture', 'https://csrc.nist.gov/pubs/sp/800/207/final'],
  controls: ['NIST SP 800-53 - Controles de securite', 'https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final'],
  firewall: ['NIST SP 800-41 - Politique firewall', 'https://csrc.nist.gov/pubs/sp/800/41/r1/final'],
  hsts: ['RFC 6797 - HSTS', 'https://www.rfc-editor.org/rfc/rfc6797.html'],
  csp: ['W3C - Content Security Policy', 'https://www.w3.org/TR/CSP3/'],
  bastion: ['Microsoft Azure Bastion - Acces aux machines', 'https://learn.microsoft.com/en-us/azure/bastion/bastion-overview']
};
const MEMO_SECURITY_DEFINITIONS = [
  ['WAF', "Filtrer les requ\u00eates HTTP malveillantes destin\u00e9es \u00e0 une application web, sans confondre cette protection avec la correction du code vuln\u00e9rable.", [
    "Associer la r\u00e8gle au host, \u00e0 l'URI et au param\u00e8tre concern\u00e9 ; distinguer d\u00e9tection et blocage effectif.",
    "Qualifier les faux positifs avant une exception, limit\u00e9e \u00e0 la signature et au parcours n\u00e9cessaires.",
    "V\u00e9rifier le chemin TLS inspect\u00e9 et conserver un exemple anonymis\u00e9 de requ\u00eate autoris\u00e9e et bloqu\u00e9e."
  ], 'waf'],
  ['mTLS', "Authentifier les deux extr\u00e9mit\u00e9s d'une connexion TLS par certificat ; un client authentifi\u00e9 doit encore \u00eatre autoris\u00e9 \u00e0 la ressource demand\u00e9e.", [
    "Limiter les autorit\u00e9s de confiance et v\u00e9rifier cha\u00eene, identit\u00e9 attendue, usages et dates des certificats.",
    "Prot\u00e9ger les cl\u00e9s priv\u00e9es et pr\u00e9voir renouvellement et retrait des certificats compromis.",
    "V\u00e9rifier le refus d'un client sans certificat ou non approuv\u00e9, puis ses droits applicatifs apr\u00e8s authentification."
  ], 'tls'],
  ['PAM', "Ma\u00eetriser l'attribution et l'utilisation des acc\u00e8s administrateur, en limitant leur dur\u00e9e et en attribuant chaque action \u00e0 une personne.", [
    "S\u00e9parer les comptes d'administration des comptes quotidiens et retirer les droits permanents non justifi\u00e9s.",
    "Utiliser une activation temporaire, une justification et une approbation selon la sensibilit\u00e9 de la ressource.",
    "Revoir les droits \u00e9ligibles, les activations et les comptes d'urgence ; pr\u00e9voir leur traitement hors du parcours habituel."
  ], 'pam'],
  ['MAB', "Permettre un acc\u00e8s restreint aux \u00e9quipements sans supplicant 802.1X ; une adresse MAC reconnue n'est pas une preuve forte d'identit\u00e9.", [
    "R\u00e9server MAB aux appareils inventori\u00e9s qui ne peuvent pas utiliser le parcours 802.1X pr\u00e9vu.",
    "Limiter leur VLAN ou ACL aux services indispensables ; prendre en compte l'usurpation possible d'une adresse MAC.",
    "V\u00e9rifier les temporisations de fallback et le r\u00e9sultat d'autorisation, sans accorder un acc\u00e8s complet en cas d'\u00e9chec."
  ], 'mab'],
  ['SOAR', "Orchestrer des actions de r\u00e9ponse reproductibles \u00e0 partir d'un incident, tout en ma\u00eetrisant les permissions et les effets des automatisations.", [
    "Relier chaque playbook \u00e0 un d\u00e9clencheur, des conditions et un propri\u00e9taire ; tracer son historique d'ex\u00e9cution.",
    "Limiter les permissions des connecteurs et faire approuver les actions sensibles comme l'isolement d'un poste.",
    "Tester sur des incidents fictifs, traiter les \u00e9checs et pr\u00e9voir la reprise sans rejouer une action destructive."
  ], 'soar'],
  ['NAC', "D\u00e9cider de l'acc\u00e8s r\u00e9seau d'un terminal selon son identit\u00e9 et les crit\u00e8res de conformit\u00e9 disponibles, puis appliquer les droits accord\u00e9s.", [
    "Distinguer identification, authentification, posture et autorisation ; un profil d'appareil seul ne prouve pas son identit\u00e9.",
    "Comparer la d\u00e9cision du serveur NAC avec le VLAN ou l'ACL r\u00e9ellement appliqu\u00e9s au port ou au SSID.",
    "Cadrer les parcours invit\u00e9, MAB et serveur indisponible ; \u00e9viter qu'une exception ouvre toute la zone interne."
  ], 'nac'],
  ['IPS', "D\u00e9tecter puis bloquer en ligne des tentatives d'exploitation reconnues, en tenant compte des faux positifs et du trafic effectivement inspect\u00e9.", [
    "V\u00e9rifier le placement en ligne, l'action des signatures et la politique appliqu\u00e9e au flux concern\u00e9.",
    "Qualifier les exclusions par application ou signature plut\u00f4t que d'exclure largement une source ou une zone.",
    "Documenter les limites de visibilit\u00e9, l'impact sur la latence et le comportement de bypass ou de panne."
  ], 'idps'],
  ['XDR', "Relier des signaux de plusieurs couches, comme le terminal et l'identit\u00e9, pour reconstituer un incident et d\u00e9limiter les ressources touch\u00e9es.", [
    "V\u00e9rifier quelles sources alimentent la plateforme et distinguer une absence d'alerte d'une absence de collecte.",
    "Rapprocher les horodatages, utilisateurs et appareils avant de valider la corr\u00e9lation propos\u00e9e.",
    "Conserver les alertes d'origine et faire approuver les actions de r\u00e9ponse selon le p\u00e9rim\u00e8tre r\u00e9el de l'incident."
  ], 'xdr'],
  ['SIEM', "Rendre les \u00e9v\u00e9nements exploitables pour la d\u00e9tection et l'investigation, gr\u00e2ce \u00e0 une collecte fiable, une normalisation et des corr\u00e9lations contextualis\u00e9es.", [
    "Suivre la fra\u00eecheur des sources, les pertes de collecte et les d\u00e9calages horaires.",
    "V\u00e9rifier le parsing des utilisateurs, h\u00f4tes, adresses et actions avant de conclure sur une r\u00e8gle de d\u00e9tection.",
    "Adapter r\u00e9tention et acc\u00e8s aux journaux ; qualifier les faux positifs sans supprimer les preuves utiles."
  ], 'logs'],
  ['RADIUS', "Centraliser les d\u00e9cisions d'acc\u00e8s r\u00e9seau et transmettre les attributs d'autorisation attendus aux clients RADIUS d\u00e9clar\u00e9s.", [
    "D\u00e9clarer les clients attendus et prot\u00e9ger leurs secrets partag\u00e9s ; restreindre le chemin r\u00e9seau vers le serveur.",
    "Distinguer timeout et Access-Reject, puis examiner la m\u00e9thode d'authentification et la politique choisie.",
    "V\u00e9rifier les attributs renvoy\u00e9s et appliqu\u00e9s ; traiter l'accounting et CoA comme des fonctions distinctes."
  ], 'radius'],
  ['EDR', "Observer l'activit\u00e9 des terminaux pour qualifier un comportement suspect, reconstituer sa chronologie et encadrer les actions de confinement.", [
    "V\u00e9rifier la sant\u00e9 du capteur, sa derni\u00e8re communication et la couverture des postes attendus.",
    "Relier processus parent, utilisateur, fichier et connexions dans la chronologie du terminal.",
    "Faire approuver isolement ou rem\u00e9diation et conserver les preuves utiles avant une action qui modifie le poste."
  ], 'edr'],
  ['Jump host', "Joindre un \u00e9quipement d'administration via un relais identifi\u00e9, sans exposer directement sa connexion SSH au poste d'origine.", [
    "D\u00e9finir les relais et destinations autoris\u00e9s ; \u00e9viter les rebonds vers des h\u00f4tes hors du p\u00e9rim\u00e8tre.",
    "Valider les cl\u00e9s d'h\u00f4te du relais et de la destination ; pr\u00e9f\u00e9rer ProxyJump au transfert d'agent non justifi\u00e9.",
    "Limiter les comptes et les flux sortants du relais ; ne pas y stocker les cl\u00e9s priv\u00e9es des administrateurs."
  ], 'ssh'],
  ['AAA', "S\u00e9parer la preuve d'identit\u00e9, les actions autoris\u00e9es et leur tra\u00e7abilit\u00e9, afin qu'une authentification r\u00e9ussie ne donne pas automatiquement tous les droits.", [
    "D\u00e9finir les profils d'autorisation et v\u00e9rifier leurs droits effectifs sur l'\u00e9quipement.",
    "Relier les traces d'authentification, d'autorisation et d'accounting au m\u00eame utilisateur et \u00e0 la m\u00eame session.",
    "Cadrer le recours aux comptes locaux si le serveur AAA est indisponible, sans transformer le fallback en acc\u00e8s libre."
  ], 'aaa'],
  ['MFA', "R\u00e9duire l'impact d'un mot de passe vol\u00e9 en exigeant des facteurs distincts, et prot\u00e9ger aussi l'enr\u00f4lement et la r\u00e9cup\u00e9ration du compte.", [
    "Privil\u00e9gier un authentificateur r\u00e9sistant au phishing lorsque le parcours le permet ; un OTP peut \u00eatre relay\u00e9.",
    "V\u00e9rifier les exemptions et m\u00e9thodes de secours afin qu'elles ne contournent pas l'exigence principale.",
    "Encadrer l'ajout et le retrait des facteurs, puis la r\u00e9cup\u00e9ration ; deux secrets du m\u00eame type ne constituent pas deux facteurs."
  ], 'mfa'],
  ['Microsegmentation', "Limiter les communications est-ouest entre charges de travail, pour contenir les mouvements lat\u00e9raux au-del\u00e0 des grandes zones r\u00e9seau.", [
    "Cartographier les d\u00e9pendances applicatives avant de d\u00e9finir les politiques entre workloads.",
    "Identifier le point d'application et le contexte d'identit\u00e9 utilis\u00e9 ; un simple d\u00e9coupage en VLAN ne suffit pas.",
    "V\u00e9rifier les chemins autoris\u00e9s et interdits, y compris lors d'un changement d'adresse ou de d\u00e9placement du workload."
  ], 'zt'],
  ['802.1X', "Conditionner l'acc\u00e8s au port ou au SSID \u00e0 une authentification EAP, avant d'appliquer l'autorisation r\u00e9seau correspondante.", [
    "Identifier supplicant, authenticator et serveur d'authentification ; examiner la m\u00e9thode EAP utilis\u00e9e.",
    "Valider l'identit\u00e9 du serveur ; avec EAP-TLS, g\u00e9rer aussi confiance et cycle de vie du certificat client.",
    "V\u00e9rifier l'autorisation obtenue et les cas d'\u00e9chec ; MAB en secours doit rester un acc\u00e8s explicitement limit\u00e9."
  ], 'dot1x'],
  ['IDS', "Signaler les activit\u00e9s r\u00e9seau suspectes \u00e0 partir du trafic observ\u00e9 ; une alerte d'un capteur passif ne prouve pas qu'un paquet a \u00e9t\u00e9 bloqu\u00e9.", [
    "V\u00e9rifier la couverture du TAP ou du mirroring et les pertes de paquets visibles par le capteur.",
    "Contextualiser la signature avec le flux, la cible et les journaux disponibles avant de qualifier l'incident.",
    "Documenter le traitement de l'alerte par le SOC et les limites li\u00e9es au chiffrement ou au trafic non observ\u00e9."
  ], 'idps'],
  ['Defense in Depth', "Combiner des protections compl\u00e9mentaires pour que la d\u00e9faillance d'un contr\u00f4le unique ne compromette pas toute la cha\u00eene de d\u00e9fense.", [
    "Relier pr\u00e9vention, d\u00e9tection et r\u00e9ponse aux risques du sc\u00e9nario consid\u00e9r\u00e9.",
    "Identifier les d\u00e9pendances communes, comme une m\u00eame identit\u00e9 administrateur ou une m\u00eame console de gestion.",
    "V\u00e9rifier les chemins qui restent prot\u00e9g\u00e9s lorsqu'une couche est indisponible, plut\u00f4t que compter les produits install\u00e9s."
  ], 'controls'],
  ['TACACS+', "Contr\u00f4ler l'administration des \u00e9quipements par une autorisation des actions et un accounting adapt\u00e9, distincts de l'authentification.", [
    "V\u00e9rifier les profils et jeux de commandes effectivement accord\u00e9s, notamment les privil\u00e8ges de configuration.",
    "Prot\u00e9ger les secrets et le r\u00e9seau d'administration ; l'obfuscation du protocole historique ne remplace pas un transport s\u00e9curis\u00e9.",
    "Examiner l'accounting des commandes et le compte de secours ; le fallback ne doit pas neutraliser l'autorisation."
  ], 'aaa'],
  ['Segmentation', "S\u00e9parer les zones de confiance et imposer des communications interzones justifi\u00e9es, pour r\u00e9duire les chemins d'acc\u00e8s non n\u00e9cessaires.", [
    "D\u00e9crire les zones, propri\u00e9taires et flux n\u00e9cessaires dans une matrice d'acc\u00e8s.",
    "V\u00e9rifier les ACL ou politiques firewall au point de passage ; un VLAN sans filtrage ne suffit pas \u00e0 bloquer les flux.",
    "Qualifier les r\u00e8gles larges et les chemins alternatifs, puis valider un flux autoris\u00e9 et un flux refus\u00e9."
  ], 'firewall'],
  ['HSTS', "Faire utiliser HTTPS au navigateur pour un domaine connu et interdire le contournement des erreurs TLS ; une redirection HTTP seule n'est pas \u00e9quivalente.", [
    "V\u00e9rifier Strict-Transport-Security sur une r\u00e9ponse HTTPS valide et adapter max-age au d\u00e9ploiement.",
    "Confirmer la disponibilit\u00e9 HTTPS de tous les sous-domaines concern\u00e9s avant includeSubDomains ou une demande de preload.",
    "Distinguer premi\u00e8re visite et politique d\u00e9j\u00e0 m\u00e9moris\u00e9e ; HSTS ne remplace ni les protections XSS ni l'authentification."
  ], 'hsts'],
  ['CSP', "Restreindre les contenus que le navigateur peut charger ou ex\u00e9cuter, afin de r\u00e9duire l'impact de certaines injections c\u00f4t\u00e9 client.", [
    "Construire une politique adapt\u00e9e aux scripts, frames et connexions de l'application ; \u00e9viter les sources trop larges.",
    "Pr\u00e9f\u00e9rer des nonces ou hashes appropri\u00e9s aux autorisations g\u00e9n\u00e9riques de scripts inline.",
    "Qualifier les violations en Report-Only avant application ; ce mode collecte des rapports mais ne bloque pas les chargements."
  ], 'csp'],
  ['Zero Trust', "Autoriser l'acc\u00e8s \u00e0 chaque ressource selon l'identit\u00e9 et le contexte, sans accorder une confiance implicite parce que le client est sur le LAN ou le VPN.", [
    "Identifier la ressource, la d\u00e9cision d'acc\u00e8s et son point d'application, plut\u00f4t que traiter le r\u00e9seau comme une autorisation.",
    "Limiter les droits \u00e0 la session et au besoin ; tenir compte du terminal et du risque lorsque ces signaux sont disponibles.",
    "Pr\u00e9voir la r\u00e9\u00e9valuation et la r\u00e9vocation de l'acc\u00e8s, ainsi que les exceptions explicitement document\u00e9es."
  ], 'zt'],
  ['DMZ', "H\u00e9berger les services expos\u00e9s dans une zone s\u00e9par\u00e9e, afin qu'un serveur public compromis n'obtienne pas un acc\u00e8s direct au r\u00e9seau interne.", [
    "Distinguer les flux Internet vers DMZ, DMZ vers interne et administration ; ne pas d\u00e9duire une autorisation du seul NAT.",
    "Limiter les acc\u00e8s aux backends aux destinations et services indispensables, sans r\u00e8gle globale DMZ vers LAN.",
    "V\u00e9rifier les chemins sortants et la gestion des machines expos\u00e9es ; le placement en DMZ ne corrige pas l'application."
  ], 'firewall'],
  ['Bastion', "Concentrer les connexions d'administration dans un point d'acc\u00e8s contr\u00f4l\u00e9, pour limiter l'exposition des cibles et ma\u00eetriser qui peut les joindre.", [
    "Limiter les acc\u00e8s au bastion et les cibles joignables par r\u00f4le ; supprimer les chemins directs qui contournent le parcours.",
    "Relier l'identit\u00e9 de l'administrateur \u00e0 la connexion cible ; pr\u00e9ciser les traces ou enregistrements disponibles selon le produit.",
    "Isoler la gestion du bastion et pr\u00e9voir un acc\u00e8s d'urgence cadr\u00e9, sans publier les services d'administration sur Internet."
  ], 'bastion'],
  ['Least Privilege', "Accorder uniquement les droits n\u00e9cessaires \u00e0 une t\u00e2che, sur les seules ressources concern\u00e9es et pendant la dur\u00e9e utile.", [
    "Comparer les droits effectifs aux besoins, en incluant h\u00e9ritages, groupes imbriqu\u00e9s et comptes de service.",
    "S\u00e9parer consultation et modification ; retirer les privil\u00e8ges inutilis\u00e9s plut\u00f4t que multiplier les comptes administrateur.",
    "Faire expirer les \u00e9l\u00e9vations temporaires et attribuer un propri\u00e9taire aux exceptions qui restent n\u00e9cessaires."
  ], 'controls']
];
const memoSecurityText = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
const MEMO_SECURITY_BY_TOPIC = new Map(MEMO_SECURITY_DEFINITIONS.map(definition => [memoSecurityText(definition[0]), definition]));

function replaceGeneratedMemoBlock(content, doc, label, tag, expected, replacement) {
  const headings = [...doc.body.querySelectorAll('h2')].filter(heading => memoSecurityText(heading.textContent) === memoSecurityText(label));
  if (headings.length !== 1) return content;
  const heading = headings[0],
    block = heading.nextElementSibling;
  if (!block || block.tagName !== tag || block.attributes.length) return content;
  const texts = tag === 'UL' ? [...block.children] : [block];
  if (texts.length !== expected.length || texts.some((node, index) => node.childElementCount || node.attributes.length || (tag === 'UL' && node.tagName !== 'LI') || memoSecurityText(node.textContent) !== memoSecurityText(expected[index]))) return content;
  // Patch the original source only; do not reserialize neighboring user HTML.
  const headingStart = content.indexOf(heading.outerHTML);
  if (headingStart < 0) return content;
  const headingEnd = headingStart + heading.outerHTML.length,
    blockStart = content.indexOf(block.outerHTML, headingEnd);
  if (blockStart < 0 || !/^\s*$/.test(content.slice(headingEnd, blockStart))) return content;
  return content.slice(0, blockStart) + replacement + content.slice(blockStart + block.outerHTML.length);
}

function upgradeSecurityMemo(item, stamp = now()) {
  if (item.type !== 'memo' || item.deletedAt || Number(item.memoSecurityContentVersion) >= MEMO_SECURITY_CONTENT_VERSION) return false;
  const match = memoSecurityText(item.title).match(/^securite\s*[\u2014\u2013-]\s*(.+)$/),
    definition = match && MEMO_SECURITY_BY_TOPIC.get(match[1]);
  if (!definition || typeof item.content !== 'string') return false;
  const [, objective, practices, sourceKey] = definition, doc = new DOMParser().parseFromString(item.content, 'text/html');
  let content = replaceGeneratedMemoBlock(item.content, doc, 'Objectif securite', 'P', [MEMO_SECURITY_GENERIC_OBJECTIVE], '<p>' + esc(objective) + '</p>');
  content = replaceGeneratedMemoBlock(content, doc, 'Bonnes pratiques', 'UL', MEMO_SECURITY_GENERIC_PRACTICES, '<ul>' + practices.map(text => '<li>' + esc(text) + '</li>').join('') + '</ul>');
  if (content === item.content) return false;
  const source = MEMO_SECURITY_SOURCES[sourceKey];
  if (![...doc.querySelectorAll('a[href]')].some(link => link.getAttribute('href') === source[1])) content += '<h2>R\u00e9f\u00e9rences</h2><ul><li><a href="' + esc(source[1]) + '" target="_blank" rel="noopener noreferrer">' + esc(source[0]) + '</a></li></ul>';
  item.content = content;
  item.memoSecurityContentVersion = MEMO_SECURITY_CONTENT_VERSION;
  item.updatedAt = stamp;
  return true;
}

function upgradeMemoLibrary(data, stamp = now()) {
  let changed = 0;
  for (const item of data.items || [])
    if (upgradeSecurityMemo(item, stamp)) changed++;
  if (changed) data.updatedAt = stamp;
  return changed;
}
async function upgradeLocalMemoLibrary() {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('items', 'readwrite'),
      store = transaction.objectStore('items');
    let changed = 0,
      failure;
    transaction.oncomplete = () => {
      if (changed) window.workspaceSearch?.invalidate();
      resolve(changed)
    };
    transaction.onerror = transaction.onabort = () => reject(failure || transaction.error || new Error('Mise a jour des memos interrompue'));
    const request = store.getAll();
    request.onsuccess = () => {
      try {
        for (const item of request.result)
          if (upgradeSecurityMemo(item)) {
            store.put(item);
            changed++
          }
      } catch (error) {
        failure = error;
        transaction.abort()
      }
    };
  });
}

;
/* js/data/workspace-layout.js */
'use strict';

const WORKSPACE_DIRECTORY = 'donnees';
const WORKSPACE_CONFIG_FILE = 'parametres.itw';
const WORKSPACE_SECTION_FILES = Object.freeze([{
  section: 'vault',
  file: 'coffre.itw',
  label: 'Coffre'
}, {
  section: 'memo',
  file: 'memos.itw',
  label: 'Memos'
}, {
  section: 'personal',
  file: 'notes.itw',
  label: 'Notes'
}, {
  section: 'protocol',
  file: 'protocoles.itw',
  label: 'Protocoles'
}, {
  section: 'command',
  file: 'commandes.itw',
  label: 'Commandes'
}, {
  section: 'template',
  file: 'templates.itw',
  label: 'Templates'
}]);

function emptyWorkspaceSection(config, section) {
  return {
    version: config.version || 3,
    app: config.app || 'IT Workspace',
    updatedAt: config.updatedAt,
    layout: 'section',
    section,
    items: [],
    folders: [],
    settings: [],
    activity: []
  };
}

async function writeItwPayload(handle, payload) {
  const writable = await handle.createWritable();
  try {
    await writable.write(JSON.stringify(payload, null, 2));
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => {});
    throw error;
  }
}

function splitWorkspacePayload(payload) {
  validateItwPayload(payload);
  const revision = payload.updatedAt || now();
  const sections = new Set(WORKSPACE_SECTION_FILES.map(entry => entry.section));
  const itemSections = new Map((payload.items || []).map(item => [item.id, storageSectionForItem(item)]));
  const activitySection = entry => itemSections.get(entry.itemId) || (entry.type ? storageSectionForItem(entry) : null);
  const files = new Map();
  for (const {
      section,
      file
    }
    of WORKSPACE_SECTION_FILES) {
    files.set(file, {
      version: payload.version || 3,
      app: payload.app || 'IT Workspace',
      updatedAt: revision,
      layout: 'section',
      section,
      items: (payload.items || []).filter(item => storageSectionForItem(item) === section),
      folders: (payload.folders || []).filter(folder => folder.section === section),
      settings: [],
      activity: (payload.activity || []).filter(entry => activitySection(entry) === section)
    });
  }
  files.set(WORKSPACE_CONFIG_FILE, {
    ...payload,
    updatedAt: revision,
    layout: 'sections',
    sectionFiles: WORKSPACE_SECTION_FILES.map(({
      section,
      file
    }) => ({
      section,
      file
    })),
    items: [],
    folders: (payload.folders || []).filter(folder => !sections.has(folder.section)),
    settings: (payload.settings || []).filter(entry => !['portableDirHandle', 'portableFileHandle'].includes(entry.key)),
    activity: (payload.activity || []).filter(entry => !activitySection(entry))
  });
  return files;
}

function combineWorkspacePayloads(files) {
  const config = validateItwPayload(files.get(WORKSPACE_CONFIG_FILE));
  if (config.layout !== 'sections') throw new Error('Parametres ITW invalides');
  if (!Array.isArray(config.sectionFiles) || config.sectionFiles.length !== WORKSPACE_SECTION_FILES.length || WORKSPACE_SECTION_FILES.some(({
      section,
      file
    }, index) => config.sectionFiles[index]?.section !== section || config.sectionFiles[index]?.file !== file)) {
    throw new Error('Liste des sections ITW invalide');
  }
  const payload = {
    ...config,
    items: [...(config.items || [])],
    folders: [...(config.folders || [])],
    settings: [...(config.settings || [])],
    activity: [...(config.activity || [])]
  };
  delete payload.layout;
  delete payload.sectionFiles;
  for (const {
      section,
      file
    }
    of WORKSPACE_SECTION_FILES) {
    if (!files.has(file)) throw new Error('Fichier manquant : ' + file);
    const part = validateItwPayload(files.get(file));
    if (part.layout !== 'section' || part.section !== section || part.updatedAt !== config.updatedAt) {
      throw new Error('Section ITW incompatible : ' + file);
    }
    if ((part.settings || []).length || (part.items || []).some(item => storageSectionForItem(item) !== section) || (part.folders || []).some(folder => folder.section !== section)) {
      throw new Error('Contenu de section invalide : ' + file);
    }
    payload.items.push(...(part.items || []));
    payload.folders.push(...(part.folders || []));
    payload.activity.push(...(part.activity || []));
  }
  for (const store of ['items', 'folders', 'settings', 'activity']) {
    const key = store === 'settings' ? 'key' : 'id';
    const identities = new Set();
    for (const record of payload[store]) {
      if (!record[key] || identities.has(record[key])) throw new Error('Identifiant ITW invalide ou duplique : ' + store);
      identities.add(record[key]);
    }
  }
  return payload;
}

async function readSelectedWorkspaceFiles(selection) {
  const files = selection instanceof File ? [selection] : Array.from(selection || []);
  if (!files.length) throw new Error('Aucun fichier selectionne');
  if (files.length === 1) {
    const payload = await parseItwFile(files[0]);
    if (!payload.layout) return {
      payload,
      name: files[0].name
    };
  }
  const payloads = new Map();
  for (const file of files) {
    if (payloads.has(file.name)) throw new Error('Fichier selectionne deux fois : ' + file.name);
    payloads.set(file.name, await parseItwFile(file));
  }
  if (!payloads.has(WORKSPACE_CONFIG_FILE)) throw new Error('Selectionne les sept fichiers ITW du dossier donnees');
  return {
    payload: combineWorkspacePayloads(payloads),
    name: 'Bases par section'
  };
}

async function readWorkspaceDirectory(directory) {
  let configHandle;
  try {
    configHandle = await directory.getFileHandle(WORKSPACE_CONFIG_FILE, {
      create: false
    });
  } catch (error) {
    if (error.name !== 'NotFoundError') throw error;
    let nested;
    try {
      nested = await directory.getDirectoryHandle(WORKSPACE_DIRECTORY, {
        create: false
      })
    } catch (nestedError) {
      if (nestedError.name !== 'NotFoundError') throw nestedError
    }
    if (nested) return readWorkspaceDirectory(nested);
    const fileHandle = await directory.getFileHandle('workspace.itw', {
      create: false
    });
    const payload = await parseItwFile(await fileHandle.getFile());
    if (payload.layout) throw new Error('Le dossier donnees est incomplet');
    return {
      directory,
      fileHandle,
      sectionHandles: new Map(),
      payload,
      name: 'workspace.itw'
    };
  }
  const config = await parseItwFile(await configHandle.getFile());
  const payloads = new Map([
    [WORKSPACE_CONFIG_FILE, config]
  ]);
  const sectionHandles = new Map();
  const missingFiles = [];
  await Promise.all(WORKSPACE_SECTION_FILES.map(async ({
    section,
    file
  }) => {
    try {
      const handle = await directory.getFileHandle(file, {
        create: false
      });
      const parsed = await parseItwFile(await handle.getFile());
      payloads.set(file, parsed);
      sectionHandles.set(file, handle);
    } catch (error) {
      if (error.name !== 'NotFoundError') throw error;
      missingFiles.push(file);
      payloads.set(file, emptyWorkspaceSection(config, section));
    }
  }));
  let payload = combineWorkspacePayloads(payloads);
  if (missingFiles.length) {
    if (!await requestDirPermission(directory)) throw new Error('Autorisation requise pour creer les sections manquantes');
    const emptyFiles = [];
    // Validate existing sections before creating files; preserve files added during loading.
    for (const file of missingFiles) {
      const handle = await directory.getFileHandle(file, {
        create: true
      });
      const existing = await handle.getFile();
      if (existing.size) payloads.set(file, await parseItwFile(existing));
      else emptyFiles.push(file);
      sectionHandles.set(file, handle);
    }
    payload = combineWorkspacePayloads(payloads);
    for (const file of emptyFiles) await writeItwPayload(sectionHandles.get(file), payloads.get(file));
  }
  return {
    directory,
    fileHandle: configHandle,
    sectionHandles,
    payload,
    name: 'Bases par section'
  };
}

function useWorkspaceDirectory(connection) {
  portableDirHandle = connection.directory;
  portableFileHandle = connection.fileHandle;
  portableSectionHandles = connection.sectionHandles;
  portableFileName = connection.name;
  portableReadOnly = false;
}

;
/* js/data/workspace-mode.js */
'use strict';

const LOCAL_SERVICE_TOKEN = '';
let localWorkspaceConnection = null;
let localWorkspaceError = '';

function localServiceAvailable() {
  return desktopBridge.available
}

function workspaceCanWrite() {
  return desktopBridge.available || !!(localWorkspaceConnection || portableFileHandle)
}

function workspaceConnectionLabel() {
  if (desktopBridge.available) return 'SQLite \u00b7 Enregistrement automatique';
  return workspaceCanWrite() ? 'Bases connect\u00e9es' : portableReadOnly ? 'Bases charg\u00e9es' : 'Base locale';
}

async function acquireLocalWorkspaceTab() {
  return true
}
async function loadLocalWorkspace() {
  if (!desktopBridge.available) return false;
  portableFileName = db.storageFiles().length > 1 ? 'Bases par section' : 'bibliotheque.sqlite3';
  return await ensureSecuritySettings() ? true : 'needs-code'
}
async function writeLocalWorkspace() {
  return db?.native ? db.flush() : false
}
async function reloadLocalWorkspace() {
  if (!db?.native) return false;
  await db.flush();
  db.replace(await desktopBridge.call('db.snapshot'));
  resetSettingsCache(await all('settings'));
  window.workspaceSearch?.reset();
  lockApplication();
  return true;
}

;
/* js/data/workspace-file.js */
'use strict';

/* PORTABLE DATA FILE */
function portableSupported() {
  return 'showDirectoryPicker' in window;
}

function updateDataStatus(stateName = 'local', name = '') {
  if (localServiceAvailable()) {
    for (const element of document.querySelectorAll('.dashboard-storage-mode,.settings-connection-state')) {
      element.textContent = workspaceConnectionLabel();
      element.classList.toggle('workspace-connection-error', stateName === 'error');
      element.title = stateName === 'error' ? localWorkspaceError : '';
    }
  }
  const dot = $('#dataDot'),
    txt = $('#dataStatusText');
  if (!dot || !txt) return;
  dot.classList.remove('ok', 'err');
  if (stateName === 'file') {
    dot.classList.add('ok');
    txt.textContent = 'OK';
  } else if (stateName === 'loaded') {
    dot.classList.add('ok');
    txt.textContent = 'Chargée';
  } else if (stateName === 'error') {
    dot.classList.add('err');
    txt.textContent = 'Erreur';
  } else {
    txt.textContent = 'Local';
  }
}

function currentDataStatusState() {
  if (workspaceCanWrite()) return 'file';
  if (portableReadOnly) return 'loaded';
  return 'local';
}
async function saveDirectoryReference() {
  if (!portableDirHandle) return;
  try {
    portableBusy = true;
    const r = tx('settings', 'readwrite').put({
      key: 'portableDirHandle',
      value: portableDirHandle
    });
    await new Promise((res, rej) => {
      r.onsuccess = () => {
        settingsCache.set('portableDirHandle', portableDirHandle);
        res()
      };
      r.onerror = () => rej(r.error)
    });
  } finally {
    portableBusy = false
  }
}
async function loadSavedPortableHandle() {
  try {
    const rec = await get('settings', 'portableDirHandle');
    if (!rec?.value) {
      portableDirHandle = null;
      portableFileHandle = null;
      portableSectionHandles = new Map();
      portableReadOnly = false;
      updateDataStatus('local');
      return false;
    }

    portableDirHandle = rec.value;

    let perm = await portableDirHandle.queryPermission({
      mode: 'readwrite'
    });
    if (perm !== 'granted') {
      portableDirHandle = null;
      portableFileHandle = null;
      portableSectionHandles = new Map();
      portableReadOnly = false;
      updateDataStatus('local');
      return false;
    }

    const connection = await readWorkspaceDirectory(portableDirHandle);
    useWorkspaceDirectory(connection);
    await importPayloadToLocal(connection.payload);

    // Keep the directory handle only in the browser cache, not in the ITW payload.
    await rawPut('settings', {
      key: 'portableDirHandle',
      value: portableDirHandle
    });

    updateDataStatus('file', portableFileName);

    let hasCode = await ensureSecuritySettings();
    if (!hasCode) {
      // Existing authorized database but no code yet: require first code creation.
      return 'needs-code';
    }

    connectedWorkspaceReady = true;
    return true;
  } catch (e) {
    console.error('Auto-reconnexion ITW impossible', e);
    portableDirHandle = null;
    portableFileHandle = null;
    portableSectionHandles = new Map();
    portableReadOnly = false;
    connectedWorkspaceReady = false;
    updateDataStatus('local');
    return false;
  }
}
async function loadBundledWorkspaceFile() {
  if (location.protocol === 'file:') return false;
  try {
    const response = await fetch('../' + WORKSPACE_DIRECTORY + '/' + WORKSPACE_CONFIG_FILE, {
      cache: 'no-store'
    });
    let data;
    if (response.ok) {
      const files = new Map([
        [WORKSPACE_CONFIG_FILE, parseItwText(await response.text())]
      ]);
      await Promise.all(WORKSPACE_SECTION_FILES.map(async ({
        file
      }) => {
        const part = await fetch('../' + WORKSPACE_DIRECTORY + '/' + file, {
          cache: 'no-store'
        });
        if (!part.ok) throw new Error('Fichier manquant : ' + file);
        files.set(file, parseItwText(await part.text()));
      }));
      data = combineWorkspacePayloads(files);
    } else if (response.status === 404) {
      const legacy = await fetch('../workspace.itw', {
        cache: 'no-store'
      });
      if (!legacy.ok) return false;
      data = parseItwText(await legacy.text());
    } else {
      return false
    }
    portableDirHandle = null;
    portableFileHandle = null;
    portableSectionHandles = new Map();
    portableReadOnly = true;
    portableFileName = response.ok ? 'Bases par section' : 'workspace.itw';

    await importPayloadToLocal(data);
    updateDataStatus('loaded', portableFileName);

    const hasCode = await ensureSecuritySettings();
    if (!hasCode) return 'needs-code';

    connectedWorkspaceReady = true;
    return true;
  } catch (e) {
    console.info('Chargement automatique des bases ITW indisponible.', e);
    portableReadOnly = false;
    updateDataStatus('local');
    return false;
  }
}
async function requestDirPermission(directory = portableDirHandle) {
  if (!directory) return false;
  try {
    let p = await directory.queryPermission({
      mode: 'readwrite'
    });
    if (p !== 'granted') p = await directory.requestPermission({
      mode: 'readwrite'
    });
    return p === 'granted';
  } catch {
    return false
  }
}

function setConnectionStatus(msg, type = '') {
  const el = $('#connectionStatus');
  if (!el) return;
  el.textContent = msg || '';
  el.className = 'connection-status' + (type ? ' ' + type : '');
  el.hidden = !msg;
}
async function createFirstCodeForWorkspace() {
  return new Promise(resolve => {
    const card = document.querySelector('.connection-card');
    const old = card.querySelector('.first-pin-box');
    if (old) old.remove();

    $('#connectionHeading').textContent = 'Cr\u00e9er le code d\u2019acc\u00e8s';
    card.querySelector('.connection-actions').classList.add('hidden');
    const box = document.createElement('form');
    box.className = 'first-pin-box';
    box.noValidate = true;
    box.setAttribute('aria-labelledby', 'connectionHeading');
    box.innerHTML = `
      <div class="access-code-field">
        <label for="firstWorkspaceCode" class="access-code-label">Code d'acc\u00e8s<span>4 chiffres</span></label>
        <input id="firstWorkspaceCode" type="password" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" placeholder="4 chiffres" autocomplete="new-password" aria-describedby="connectionStatus" required>
      </div>
      <div class="access-code-field">
        <label for="firstWorkspaceCode2" class="access-code-label">Confirmer le code</label>
        <input id="firstWorkspaceCode2" type="password" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" placeholder="Saisir \u00e0 nouveau" autocomplete="new-password" aria-describedby="connectionStatus" required>
      </div>
      <button type="submit" class="primary access-submit" id="saveFirstWorkspaceCode"><span>Cr\u00e9er le code</span>${workspaceNavigationIcon('chevron-right')}</button>`;
    card.insertBefore(box, card.querySelector('.access-status-slot'));
    const inputs = [...box.querySelectorAll('input')],
      button = box.querySelector('button');
    inputs.forEach(input => input.oninput = () => {
      input.value = input.value.replace(/\D/g, '').slice(0, 4);
      inputs.forEach(field => field.removeAttribute('aria-invalid'));
      setConnectionStatus('');
    });
    inputs[0].focus({
      preventScroll: true
    });

    box.onsubmit = async event => {
      event.preventDefault();
      if (button.disabled) return;
      const a = inputs[0].value,
        b = inputs[1].value;
      if (!/^\d{4}$/.test(a)) {
        inputs[0].setAttribute('aria-invalid', 'true');
        inputs[0].focus();
        setConnectionStatus('Le code doit contenir exactement 4 chiffres.', 'error');
        return
      }
      if (a !== b) {
        inputs[1].setAttribute('aria-invalid', 'true');
        inputs[1].focus();
        setConnectionStatus('Les deux codes ne correspondent pas.', 'error');
        return
      }
      button.disabled = true;
      box.setAttribute('aria-busy', 'true');
      button.querySelector('span').textContent = 'Enregistrement...';
      try {
        await rawPut('settings', {
          key: 'accessCodeHash',
          value: await hashAccessCode(a)
        });
        if (await setting('autoLockMinutes', null) === null) await rawPut('settings', {
          key: 'autoLockMinutes',
          value: 0
        });
        const saved = await writePortableFile();
        if (localServiceAvailable() && !saved) throw new Error(localWorkspaceError || 'Sauvegarde impossible. R\u00e9essaie.');
        box.remove();
        setConnectionStatus('Code cr\u00e9\u00e9 pour cette base.', 'ok');
        resolve(a);
      } catch (error) {
        setConnectionStatus(error.message || 'Enregistrement impossible.', 'error')
      } finally {
        if (box.isConnected) {
          button.disabled = false;
          box.removeAttribute('aria-busy');
          button.querySelector('span').textContent = 'Cr\u00e9er le code'
        }
      }
    };
  });
}
async function completeRequiredConnection() {
  await ensureSecuritySettings();
  connectedWorkspaceReady = true;
  $('#connectionGate').classList.add('hidden');
  resetPinUI();
  $('#lock').classList.remove('hidden');
  setTimeout(() => $('#lock').focus?.(), 0);
}
async function connectRequiredWorkspace() {
  setConnectionStatus('');

  if (localServiceAvailable()) {
    const result = await loadLocalWorkspace();
    if (!result) return;
    if (result === 'needs-code') await createFirstCodeForWorkspace();
    await completeRequiredConnection();
    return;
  }

  if (!('showDirectoryPicker' in window)) {
    openItwFilePicker();
    return;
  }

  try {
    setConnectionStatus('Autorisation de la base…');
    const directory = await window.showDirectoryPicker({
      mode: 'readwrite'
    });
    let perm = await directory.queryPermission({
      mode: 'readwrite'
    });
    if (perm !== 'granted') {
      perm = await directory.requestPermission({
        mode: 'readwrite'
      });
    }
    if (perm !== 'granted') {
      setConnectionStatus('Autorisation refusée.', 'error');
      return;
    }

    setConnectionStatus('Chargement de la base…');
    const connection = await readWorkspaceDirectory(directory);
    useWorkspaceDirectory(connection);
    await importPayloadToLocal(connection.payload);
    await rawPut('settings', {
      key: 'portableDirHandle',
      value: portableDirHandle
    });
    updateDataStatus('file', portableFileName);

    const hasCode = await ensureSecuritySettings();
    if (!hasCode) {
      setConnectionStatus('Cette base nécessite la création de son premier code.', 'ok');
      await createFirstCodeForWorkspace();
    }

    await saveDirectoryReference();
    setConnectionStatus('Base autorisée.', 'ok');
    await completeRequiredConnection();

  } catch (e) {
    console.error(e);

    if (e?.name === 'AbortError') {
      setConnectionStatus('Autorisation annulée.');
      return;
    }

    setConnectionStatus('Impossible de charger les bases : ' + (e?.message || 'erreur inconnue') + '.', 'error');
  }
}

async function connectWorkspaceFolder() {
  if (!portableSupported()) {
    appNotify('Cette fonction nécessite Microsoft Edge ou Google Chrome récent.');
    return;
  }
  try {
    const directory = await window.showDirectoryPicker({
      mode: 'readwrite'
    });
    const connection = await readWorkspaceDirectory(directory);
    if (!await appConfirm('Charger ces bases et remplacer la base locale actuelle ?')) return;
    useWorkspaceDirectory(connection);
    await loadPortableFile(false);
    updateDataStatus('file', portableFileName);
    closeModal();
  } catch (e) {
    if (e?.name !== 'AbortError') appNotify('Impossible d’autoriser le dossier : ' + e.message);
  }
}
async function reconnectSavedWorkspace() {
  if (localServiceAvailable()) return reloadLocalWorkspace();
  if (!portableDirHandle) return false;
  if (!await requestDirPermission()) return false;
  try {
    useWorkspaceDirectory(await readWorkspaceDirectory(portableDirHandle));
    await loadPortableFile(false);
    updateDataStatus('file', portableFileName);
    return true;
  } catch {
    updateDataStatus('error');
    return false;
  }
}
async function buildPortablePayload(options = {}) {
  if (options.regroup) await regroupLocalLibrary();
  const [items, folders, settings, activity] = await Promise.all([
    all('items'),
    all('folders'),
    all('settings'),
    all('activity')
  ]);
  return {
    version: 3,
    app: 'IT Workspace',
    updatedAt: now(),
    items,
    folders,
    settings: settings.filter(x => x.key !== 'portableDirHandle' && x.key !== 'portableFileHandle'),
    activity
  };
}

function schedulePortableSave() {
  if (db?.native) return;
  if (!workspaceCanWrite() || localWorkspaceConnection?.conflict) return;
  if (portableBusy) {
    portableSavePending = true;
    return
  }
  clearTimeout(portableSaveTimer);
  portableSaveTimer = setTimeout(() => {
    portableSaveTimer = null;
    writePortableFile()
  }, 500);
}
async function writePortableFile() {
  if (db?.native) return db.flush();
  if (localWorkspaceConnection) return writeLocalWorkspace();
  if (!portableFileHandle || portableBusy) return false;
  const fileHandle = portableFileHandle,
    directory = portableDirHandle,
    sectionHandles = new Map(portableSectionHandles),
    filename = portableFileName;
  clearTimeout(portableSaveTimer);
  portableBusy = true;
  portableSavePending = false;
  try {
    if (directory && !await requestDirPermission(directory)) {
      updateDataStatus('error');
      return false
    }
    if (fileHandle !== portableFileHandle) return false;
    const payload = await buildPortablePayload();
    if (fileHandle !== portableFileHandle) return false;
    const files = sectionHandles.size ? splitWorkspacePayload(payload) : new Map([
      [filename, payload]
    ]);
    for (const [name, part] of files) {
      let handle = fileHandle;
      if (sectionHandles.size && name !== WORKSPACE_CONFIG_FILE) {
        handle = await directory.getFileHandle(name, {
          create: true
        });
        if (fileHandle !== portableFileHandle) return false;
        portableSectionHandles.set(name, handle);
      }
      await writeItwPayload(handle, part);
    }
    updateDataStatus('file', portableFileName);
    return true;
  } catch (e) {
    updateDataStatus('error');
    return false;
  } finally {
    portableBusy = false;
    if (portableSavePending) {
      portableSavePending = false;
      schedulePortableSave()
    }
  }
}
async function clearStore(name) {
  if (db?.native) return db.batch([{
    action: 'clear',
    store: name
  }]);
  return new Promise((res, rej) => {
    const r = tx(name, 'readwrite').clear();
    r.onsuccess = () => {
      if (name === 'items' || name === 'folders') window.workspaceSearch?.invalidate();
      res()
    };
    r.onerror = () => rej(r.error);
  });
}

function normalizeItwText(text) {
  return String(text ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/^[\u0000-\u0008\u000B\u000C\u000E-\u001F]+/, '')
    .trim();
}

function parseItwText(text) {
  const raw = normalizeItwText(text);
  if (!raw) throw new Error('Fichier vide');
  return validateItwPayload(JSON.parse(raw));
}

function validateItwPayload(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Format ITW invalide');
  }
  for (const key of ['items', 'folders', 'settings', 'activity']) {
    if (data[key] !== undefined && !Array.isArray(data[key])) {
      throw new Error(`Champ ${key} invalide`);
    }
  }
  return data;
}

async function parseItwFile(file) {
  return parseItwText(await file.text());
}

async function importPayloadToLocal(data) {
  data = structuredClone(validateItwPayload(data));
  if (typeof resetPrimaryWorkspaces === 'function') resetPrimaryWorkspaces();
  clearTimeout(portableSaveTimer);
  portableBusy = true;
  try {
    if (db?.native) {
      const operations = STORES.flatMap(store => [{
        action: 'clear',
        store
      }, ...(data[store] || []).map(record => ({
        action: 'put',
        store,
        record
      }))]);
      await db.batch(operations);
    } else await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORES, 'readwrite');
      let failure;
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(failure || transaction.error);
      try {
        for (const store of STORES) {
          const records = transaction.objectStore(store);
          records.clear();
          for (const record of data[store] || []) records.put(record)
        }
      } catch (error) {
        failure = error;
        transaction.abort()
      }
    });
    window.workspaceSearch?.invalidate();
    resetSettingsCache(data.settings || []);
  } finally {
    portableBusy = false
  }
}

async function loadPortableFile(confirmReplace = false) {
  if (localServiceAvailable()) return reloadLocalWorkspace(confirmReplace);
  if (!portableFileHandle) return false;
  try {
    const connection = portableSectionHandles.size ? await readWorkspaceDirectory(portableDirHandle) : null;
    const data = connection ? connection.payload : await parseItwFile(await portableFileHandle.getFile());
    if (confirmReplace && !await appConfirm('Recharger les bases et remplacer la base locale actuelle ?')) return false;
    if (connection) useWorkspaceDirectory(connection);

    await importPayloadToLocal(data);
    if (portableDirHandle) await rawPut('settings', {
      key: 'portableDirHandle',
      value: portableDirHandle
    });

    await ensureSecuritySettings();
    if (sessionAccessCode && await verifyAccessCode(sessionAccessCode)) {
      state.vaultKey = await deriveVaultKey(sessionAccessCode);
      updateDataStatus(currentDataStatusState(), portableFileName);
      if (!$('#app').classList.contains('hidden')) openSection('library');
      return true;
    }
    updateDataStatus(currentDataStatusState(), portableFileName);
    if (!$('#app').classList.contains('hidden')) lockApplication();
    return true;
  } catch (e) {
    portableBusy = false;
    updateDataStatus('error');
    appNotify('Les bases ITW sont invalides ou inaccessibles : ' + e.message);
    return false;
  }
}

function rawPut(store, obj) {
  if (db?.native) return db.batch([{
    action: 'put',
    store,
    record: obj
  }]);
  return new Promise((res, rej) => {
    const r = tx(store, 'readwrite').put(obj);
    r.onsuccess = () => {
      if (store === 'settings') settingsCache.set(obj.key, obj.value);
      if (store === 'items' || store === 'folders') window.workspaceSearch?.invalidate(store, obj);
      res(obj)
    };
    r.onerror = () => rej(r.error);
  });
}

function showPortableDataDialog() {
  document.querySelector('#folderMenu')?.remove();
  const menu = document.createElement('div');
  menu.id = 'folderMenu';
  menu.className = 'folder-menu';
  const connected = workspaceCanWrite();
  const loaded = portableReadOnly && !connected;
  menu.innerHTML = `
    <h4>Base portable</h4>
    <div class="folder-access-state ${connected||loaded?'connected':''}">
      <span class="dot"></span>
      <span>${connected?'Bases connectées':loaded?'Bases chargées':'Aucun dossier autorisé'}</span>
    </div>
    <div class="folder-menu-note" style="margin-top:8px">
      Dossier des bases : <b>donnees</b>.
      Une fois autorisé, l’application réutilise ce dossier automatiquement tant que le navigateur conserve la permission.
    </div>
    <div class="actions">
      ${localServiceAvailable()?'':`<button class="primary" data-wg-click="connectWorkspaceFolder()">Choisir le dossier</button>`}
      ${connected?`<button class="secondary" data-wg-click="reconnectSavedWorkspace()">Recharger la base</button>
      <button class="secondary" data-wg-click="writePortableFile()">Sauvegarder</button>`:''}
    </div>`;
  document.body.appendChild(menu);
  setTimeout(() => {
    const close = e => {
      if (!menu.contains(e.target) && e.target.id !== 'dataStatus') {
        menu.remove();
        document.removeEventListener('click', close)
      }
    };
    document.addEventListener('click', close);
  }, 0);
}

async function exportDB() {
  if (db?.native) {
    await db.flush();
    const path = await desktopBridge.call('backup.save');
    if (path) {
      await setSetting('lastBackup', now());
      appNotify('Sauvegarde SQLite cr\u00e9\u00e9e.')
    }
    return;
  }
  await regroupLocalLibrary();
  const exportedAt = now();
  await setSetting('lastBackup', exportedAt);
  const payload = {
    ...await buildPortablePayload(),
    exportedAt
  };
  const b = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json'
  });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(b);
  a.download = 'IT-Workspace-Backup.itw';
  a.click();
  URL.revokeObjectURL(a.href);
  if (state.section === 'library' && !state.item) setTimeout(() => openSection('library'), 50);
}
async function importDB(selection) {
  if (!selection || selection.length === 0) return;
  try {
    const {
      payload: data
    } = await readSelectedWorkspaceFiles(selection);
    if (!await appConfirm('Remplacer la base locale actuelle ?')) return;
    await importPayloadToLocal(data);
    await setSetting('lastBackup', data.exportedAt || now());
    await ensureSecuritySettings();
    closeModal();
    appNotify('Base importée. Saisis maintenant le code correspondant à cette base.');
    lockApplication();
  } catch (error) {
    appNotify('Import impossible : ' + error.message)
  }
}

async function connectRequiredWorkspaceFromFile(selection) {
  try {
    const {
      payload: data,
      name
    } = await readSelectedWorkspaceFiles(selection);
    portableDirHandle = null;
    portableFileHandle = null;
    portableSectionHandles = new Map();
    portableReadOnly = true;
    portableFileName = name;

    setConnectionStatus('Chargement de la base…');
    await importPayloadToLocal(data);
    updateDataStatus('loaded', portableFileName);

    let hasCode = await ensureSecuritySettings();
    if (!hasCode) {
      setConnectionStatus('Cette base nécessite la création de son premier code.', 'ok');
      await createFirstCodeForWorkspace();
    }

    setConnectionStatus('Base chargée.', 'ok');
    await completeRequiredConnection();
  } catch (e) {
    console.error(e);
    setConnectionStatus('Impossible de charger cette base ITW : ' + (e?.message || 'erreur inconnue') + '.', 'error');
  }
}

function openItwFilePicker() {
  setConnectionStatus('Sélectionne les sept fichiers ITW du dossier donnees, ou une sauvegarde complète.');

  const old = document.getElementById('itwNativePicker');
  if (old) old.remove();

  const input = document.createElement('input');
  input.id = 'itwNativePicker';
  input.type = 'file';
  input.accept = '.itw,.json,application/json';
  input.multiple = true;
  input.style.position = 'fixed';
  input.style.left = '0';
  input.style.bottom = '0';
  input.style.width = '1px';
  input.style.height = '1px';
  input.style.opacity = '0.001';
  input.style.zIndex = '-1';
  document.body.appendChild(input);

  input.onchange = async () => {
    const files = Array.from(input.files || []);
    input.remove();
    if (!files.length) {
      setConnectionStatus('Aucun fichier sélectionné.');
      return;
    }
    await connectRequiredWorkspaceFromFile(files);
  };

  // Important: Firefox exposes showPicker() differently depending on version.
  // Never chain .catch() on it because it may return undefined.
  try {
    if (typeof input.showPicker === 'function') {
      input.showPicker();
    } else {
      input.click();
    }
  } catch (e) {
    try {
      input.click();
    } catch (e2) {
      console.error(e2);
      input.remove();
      setConnectionStatus('Impossible d’ouvrir le sélecteur de base.', 'error');
    }
  }
}

;
/* js/data/library-model.js */
'use strict';

function libraryCommands(item) {
  const blocks = Array.isArray(item.commandBlocks) ? [...item.commandBlocks] : item.type === 'command' ? [{
    title: item.title || 'Commande',
    code: item.content || '',
    context: item.context || '',
    example: item.example || ''
  }] : [];
  const holder = document.createElement('div');
  holder.innerHTML = libraryBody(item);
  let title = '';
  holder.querySelectorAll('h1,h2,h3,h4,pre').forEach(node => {
    if (node.tagName !== 'PRE') {
      title = node.textContent.trim();
      return;
    }
    const code = node.textContent;
    if (!code.trim() || blocks.some(block => block.code === code)) return;
    blocks.push({
      title: title || 'Bloc technique',
      code,
      context: '',
      example: '',
      fromMemo: true
    });
  });
  return blocks;
}

function libraryBody(item) {
  return item.type === 'command' && !item.unifiedDocument ? '' : item.content || ''
}

function libraryMemoBody(item) {
  const body = libraryBody(item),
    blocks = libraryCommands(item).filter(block => block.fromMemo);
  if (!blocks.length) return body || (item.context ? '<p>' + esc(item.context) + '</p>' : '');
  const holder = document.createElement('div');
  holder.innerHTML = body;
  holder.querySelectorAll('pre').forEach(node => {
    if (blocks.some(block => block.code === node.textContent)) node.remove();
  });
  return holder.innerHTML;
}

function libraryCommandDescription(item, block) {
  if (block.context || block.description) return block.context || block.description;
  const holder = document.createElement('div');
  holder.innerHTML = libraryBody(item);
  const source = [...holder.querySelectorAll('pre')].find(node => node.textContent === block.code);
  if (source?.previousElementSibling?.tagName === 'P' && source.previousElementSibling.textContent.trim()) return source.previousElementSibling.textContent.trim();
  return item.description || item.context || (block.fromMemo ? 'Bloc technique extrait du mémo.' : 'Bloc réutilisable de cette fiche.');
}

function libraryDocument(item) {
  item = cleanMemoCitationItem(item);
  // A heading that only says "Commande" adds nothing, including those already written inside saved guides.
  const bare = /<h[2-4](?: [^>]*)?>\s*Commande\s*<\/h[2-4]>/g;
  if (item.content && (item.type !== 'command' || item.unifiedDocument)) item = {...item, content: item.content.replace(bare, '')};
  if (item.consolidatedGuideVersion) {
    const added=libraryCommands(item).filter(block=>!block.fromMemo);
    return {...item,content:(item.content||'')+added.map(block=>'<section>'+(block.title&&block.title!=='Commande'?'<h2>'+esc(block.title)+'</h2>':'')+(block.context?'<p>'+esc(block.context)+'</p>':'')+'<pre><code>'+esc(block.code)+'</code></pre>'+(block.example?'<p>'+esc(block.example)+'</p>':'')+'</section>').join('')};
  }
  const commands = libraryCommands(item).map(block => {
    const description = libraryCommandDescription(item, block);
    return '<section class="library-command-card">' + '<p class="library-command-description" title="' + esc(description) + '">' + esc(description) + '</p><pre><code>' + esc(block.code) + '</code></pre></section>';
  }).join('');
  const metadata = [
    ['Environnement', item.platform],
    ['Éditeur / technologie', item.vendor],
    ['Prérequis', item.prerequisites]
  ].filter(([, value]) => value);
  const part = (key, title, body) => '<section class="library-document-part" data-library-part="' + key + '"><h2>' + title + '</h2>' + body + '</section>';
  const content = part('reference', 'Fiche · repères', (item.description ? '<p>' + esc(item.description) + '</p>' : '') + (metadata.length ? '<dl class="library-reference-grid">' + metadata.map(([label, value]) => '<div><dt>' + label + '</dt><dd>' + esc(value) + '</dd></div>').join('') + '</dl>' : '')) +
    part('memo', 'Mémo', libraryMemoBody(item)) +
    part('command', 'Commandes & blocs techniques', commands);
  return {
    ...item,
    type: 'memo',
    content
  };
}

function libraryText(item) {
  return itemContentText(libraryDocument(item).content)
}

function normalizeLibraryItem(item) {
  if (item.consolidatedGuideVersion || item.consolidatedInto) return item;
  if (!LIBRARY_TYPES.includes(item.type)) return item;

  const normalized = {
    ...item,
    type: 'memo',
    unifiedDocument: true,
    unifiedDocumentVersion: 2,
    originalType: item.originalType || item.type,
    content: libraryBody(item),
    facets: libraryFacets(item),
    commandBlocks: libraryCommands(item)
  };

  return JSON.stringify(item) === JSON.stringify(normalized) ? item : normalized;
}

;
/* js/data/library-organization.js */
'use strict';

// A folder-only, repeatable migration. Document bodies and vault records are
// deliberately excluded. The caller commits the plan as one encrypted snapshot.
function buildMemoFolderOrganization(snapshot, stamp = new Date().toISOString()) {
  const versionKey='memo-folder-organization-version';
  const empty={operations:[],summary:{movedItems:0,mergedFolders:0,updatedFolders:0,emptyFolders:0}};
  if(snapshot.settings?.some(row=>row.key===versionKey && Number(row.value)>=2))return empty;
  const sections=new Set(['library','memo','personal','command','template']);
  const types=new Set(['memo','procedure','personal','command','mail','report','template']);
  const active=record=>!record.deletedAt;
  const key=value=>String(value||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[’‘]/g,"'").replace(/\s+/g,' ').trim().toLocaleLowerCase('fr');
  const unnumber=value=>String(value||'').replace(/^\s*\d{1,2}\s*[·.:\-–—]\s*/,'').trim();
  const roots=['01 · Réseaux','02 · Systèmes','03 · Identité et accès','04 · Sécurité','05 · Virtualisation','06 · Cloud et DevOps','07 · Données et stockage','08 · Supervision','09 · Collaboration','10 · Support et exploitation','99 · Archives et anciennes versions'];
  const rootAliases=new Map([
    ['reseau',[0]],['reseaux',[0]],['systemes',[1]],['identite et acces',[2]],['identites et acces',[2]],
    ['securite',[3]],['securite et identite',[3]],['virtualisation',[4]],['cloud et devops',[5]],
    ['donnees et stockage',[6]],['sauvegarde et reprise',[6,'Sauvegarde et restauration']],
    ['sauvegarde et restauration',[6,'Sauvegarde et restauration']],['supervision',[7]],['collaboration',[8]],
    ['support et exploitation',[9]],['support',[9,'Support utilisateurs']],['exploitation',[9,'Exploitation']],
    ['documentation',[9,'Documentation']],['archives et anciennes versions',[10]]
  ]);
  function targetPath(names){
    const first=key(unnumber(names[0])),alias=rootAliases.get(first);
    if(!alias)return {names,recognized:false};
    let path=[roots[alias[0]],...alias.slice(1),...names.slice(1)];
    const second=key(names[1]);
    if(first==='securite et identite'){
      if(['acces','active directory','microsoft entra id','ldap','cisco ise et aaa','identity collector','strategies de groupe'].includes(second))path=[roots[2],...(second==='acces'?['Gestion des accès']:names.slice(1))];
      else if(second==='certificats')path=[roots[3],'TLS et certificats',...names.slice(2)];
      else if(second==='audits')path=[roots[3],'Audit autorisé',...names.slice(2)];
      else if(second==='incidents')path=[roots[3],'Réponse aux incidents',...names.slice(2)];
    }
    if(first==='documentation' && second==='bases de donnees')path=[roots[6],'Bases de données',...names.slice(2)];
    if(first==='support' && second==='messagerie')path=[roots[8],'Messagerie',...names.slice(2)];
    if(alias[0]===0 && second==="controle d'acces")path=[roots[0],'Contrôle d’accès au réseau',...names.slice(2)];
    if(alias[0]===5){
      if(['ansible','terraform'].includes(second))path=[roots[5],'Infrastructure en code',...names.slice(1)];
      else if(['kubernetes','docker'].includes(second))path=[roots[5],'Conteneurs',...names.slice(1)];
      else if(second==='infrastructure')path=[roots[5],'Infrastructure en code',...names.slice(2)];
      else if(second==='revue de code')path=[roots[5],'Git et collaboration',...names.slice(1)];
    }
    if(alias[0]===3){
      if(second==='chiffrement')path=[roots[3],'Chiffrement des postes',...names.slice(2)];
      else if(second==='conteneurs')path=[roots[3],'Conteneurs et chaîne logicielle',...names.slice(2)];
    }
    // Retire the old 09/10 catch-all roots and classify their useful documents
    // under the existing eight technical themes instead.
    if(path[0]===roots[8]){
      const subject=key(path[1]);
      if(subject==='microsoft 365')path=[roots[5],...path.slice(1)];
      else if(subject==='telephonie')path=[roots[0],...path.slice(1)];
      else if(subject==='messagerie')path=[roots[1],...path.slice(1)];
      else path=[roots[5],'Collaboration',...path.slice(1)];
    }
    if(path[0]===roots[9]){
      const subject=key(path[1]),detail=key(path[2]);
      if(['applications et deploiement','navigateurs','impression'].includes(subject))path=[roots[1],...path.slice(1)];
      else if(subject==='documentation'){
        if(detail==='inventaire')path=[roots[7],...path.slice(2)];
        else if(detail==='procedures')path=[roots[7],'Exploitation',...path.slice(2)];
        else path=[roots[5],'Documentation et projets',...path.slice(2)];
      }else if(subject==='collecte et restitution')path=[roots[7],'Diagnostic',...path.slice(1)];
      else if(subject==='exploitation')path=[roots[7],...path.slice(1)];
      else path=[roots[7],'Exploitation',...path.slice(1)];
    }
    return {names:path,recognized:true};
  }
  const folders=snapshot.folders||[],items=snapshot.items||[],byId=new Map(folders.map(row=>[row.id,row]));
  // A misplaced vault/task link must not be changed by a memo migration.
  const protectedIds=new Set(items.filter(item=>!types.has(item.type)).map(item=>item.folderId));
  const candidates=folders.filter(folder=>active(folder)&&sections.has(folder.section)&&!protectedIds.has(folder.id));
  const eligible=new Map(candidates.map(row=>[row.id,row])),paths=new Map(),targets=new Map(),groups=new Map();
  const pathKey=names=>JSON.stringify(names.map(key));
  function originalPath(folder,seen=new Set()){
    if(paths.has(folder.id))return paths.get(folder.id);
    if(seen.has(folder.id))throw new Error('Cycle dans les dossiers : rangement annulé.');
    seen.add(folder.id);
    const parent=eligible.get(folder.parentId);
    // Keep folders beneath a protected or foreign-section parent in place.
    if(!parent && byId.has(folder.parentId))return null;
    const prefix=parent?originalPath(parent,seen):[];
    if(prefix===null)return null;
    const names=[...prefix,String(folder.name||'Sans nom').trim().replace(/\s+/g,' ')];paths.set(folder.id,names);return names;
  }
  let recognized=false;
  for(const folder of candidates){
    const original=originalPath(folder);if(!original)continue;
    const target=targetPath(original);recognized ||= target.recognized;targets.set(folder.id,target.names);
    const groupKey=pathKey(target.names);if(!groups.has(groupKey))groups.set(groupKey,{names:target.names,folders:[]});groups.get(groupKey).folders.push(folder);
  }
  if(!recognized)return empty;
  // Add missing parents, without generating unused thematic roots.
  for(const group of [...groups.values()])for(let length=1;length<group.names.length;length++){
    const names=group.names.slice(0,length),id=pathKey(names);if(!groups.has(id))groups.set(id,{names,folders:[]});
  }
  const ordered=[...groups.entries()].sort(([a,x],[b,y])=>x.names.length-y.names.length||a.localeCompare(b,'fr'));
  const usedIds=new Set(folders.map(row=>row.id)),canonical=new Map(),redirects=new Map(),planned=new Map();
  const summary={movedItems:0,mergedFolders:0,updatedFolders:0,emptyFolders:0};
  function newId(path){
    let hash=2166136261;for(let i=0;i<path.length;i++)hash=Math.imul(hash^path.charCodeAt(i),16777619)>>>0;
    const base='wg-memo-folder-'+hash.toString(16).padStart(8,'0');let id=base,n=0;while(usedIds.has(id))id=base+'-'+(++n);usedIds.add(id);return id;
  }
  for(const [groupKey,group] of ordered){
    group.folders.sort((a,b)=>Number(pathKey(paths.get(b.id))===groupKey)-Number(pathKey(paths.get(a.id))===groupKey)||Number(b.section==='library')-Number(a.section==='library')||a.id.localeCompare(b.id));
    const source=group.folders[0],id=source?.id||newId(groupKey);
    const record={...(source||{id,createdAt:stamp}),name:group.names.at(-1),section:'library',parentId:group.names.length>1?canonical.get(pathKey(group.names.slice(0,-1))):null};
    if(!source || source.name!==record.name || source.parentId!==record.parentId || source.section!=='library')record.updatedAt=stamp;
    canonical.set(groupKey,id);planned.set(id,record);
    for(const folder of group.folders)redirects.set(folder.id,id);
  }
  const itemOperations=[];
  function redirected(id){const seen=new Set();while(id&&!seen.has(id)){seen.add(id);if(redirects.has(id))return redirects.get(id);const old=byId.get(id);if(!old?.mergedInto)break;id=old.mergedInto;}return null;}
  const occupied=new Set();
  for(const item of items){
    const target=types.has(item.type)?redirected(item.folderId):null;
    // Trashed notes can be restored later, so their destination must survive.
    const folderId=target||item.folderId;occupied.add(folderId);
    if(target && target!==item.folderId){itemOperations.push({action:'put',store:'items',record:{...item,folderId:target}});summary.movedItems++;}
  }
  // Only retire empty folders supplied by the bundled technical library.
  // User-created empty folders remain available for future notes.
  for(const [,group] of [...ordered].reverse()){
    const id=canonical.get(pathKey(group.names)),folder=planned.get(id);
    if(/^(?:tech-folder-|wg-memo-folder-)/.test(folder.id)&&!occupied.has(id)&&![...planned.values()].some(child=>!child.deletedAt&&child.parentId===id)){
      planned.set(id,{...folder,deletedAt:stamp,organizationEmpty:true});summary.emptyFolders++;
    }
  }
  const operations=[];
  for(const [id,target] of redirects)if(id!==target){
    const folder=eligible.get(id);planned.set(id,{...folder,deletedAt:stamp,mergedInto:target});summary.mergedFolders++;
  }
  for(const [id,record] of planned){
    const previous=byId.get(id);if(JSON.stringify(previous)!==JSON.stringify(record)){operations.push({action:'put',store:'folders',record});summary.updatedFolders++;}
  }
  operations.push(...itemOperations);
  operations.push({action:'put',store:'settings',record:{key:versionKey,value:2}});
  operations.push({action:'put',store:'settings',record:{key:'memo-folder-organization-report',value:{at:stamp,...summary}}});
  return {operations,summary};
}

;
/* js/data/procedure-organization.js */
'use strict';

// Classify the subject of a procedure, never incidental products mentioned in
// its command examples or body. The primary title takes precedence over the
// old folder, so an ESET deployment by GPO stays with ESET.
function procedureTechnologyPath(item, folders = []) {
  const fold=value=>String(value||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[\u2010-\u2015]/g,'-').replace(/\s+/g,' ').trim().toLowerCase();
  const rules=[
    [/^eset\b/,['ESET']],
    [/^pfsense\b/,['pfSense']],
    [/^3cx\b/,['3CX']],
    [/^(?:vmware\s+)?vcenter\b|^vcsa\b/,['VMware','vCenter']],
    [/^(?:vmware\s+)?esxi\b|^shell esxi\b/,['VMware','ESXi']],
    [/^dell\s+idrac\b|^idrac\b/,['Matériel et stockage','Dell iDRAC']],
    [/^proxmox\b/,['Proxmox VE']],
    [/^(?:cisco\s+)?(?:ise|identity services engine)\b|^cisco ise et aaa/,['Cisco','ISE et AAA']],
    [/^(?:cisco\s+)?(?:nexus|nx-os)\b/,['Cisco','Nexus et NX-OS']],
    [/^(?:cisco\s+)?catalyst center\b/,['Cisco','Catalyst Center']],
    [/^(?:cisco\s+)?(?:ios|catalyst)\b/,['Cisco','Catalyst et IOS-XE']],
    [/^(?:juniper|junos)\b/,['Juniper Junos']],
    [/^(?:fortigate|fortios)\b/,['Fortinet','FortiGate']],
    [/^fortiweb\b/,['Fortinet','FortiWeb']],
    [/^forticlient\b/,['Fortinet','FortiClient EMS']],
    [/^check point\b|^identity collector\b/,['Check Point']],
    [/^stormshield\b/,['Stormshield']],
    [/^aruba\b/,['Wi-Fi','Aruba']],
    [/^zyxel\b/,['Wi-Fi','Zyxel']],
    [/^f5\b|^big-ip\b/,['F5 BIG-IP']],
    [/^ivanti\b/,['Ivanti']],
    [/^trend micro\b/,['Trend Micro']],
    [/^active directory\b/,['Windows','Active Directory']],
    [/^(?:gpo|strategies de groupe)\b/,['Windows','GPO']],
    [/^dhcp windows\b/,['Windows','DHCP Server']],
    [/^hyper-v\b/,['Windows','Hyper-V']],
    [/^iis\b/,['Windows','IIS']],
    [/^defender\b|^windows (?:et defender|defender firewall)\b|^pare-feu windows\b/,['Windows','Defender et pare-feu']],
    [/^bitlocker\b/,['Windows','BitLocker']],
    [/^smb\b|^partages smb\b/,['Windows','Partages SMB et NTFS']],
    [/^windows\b/,/\b(?:ntfs|smb|partage)\b/],
    [/^powershell\b/,['Windows','PowerShell']],
    [/^exchange online\b/,['Microsoft 365','Exchange Online']],
    [/^(?:microsoft\s+)?entra\b/,['Microsoft 365','Entra ID']],
    [/^microsoft 365\b/,['Microsoft 365']],
    [/^(?:office|onenote|teams)\b/,['Microsoft 365','Office et Teams']],
    [/^exchange\b/,['Messagerie','Exchange Server']],
    [/^outlook\b/,['Messagerie','Outlook']],
    [/^gmail\b/,['Messagerie','Gmail']],
    [/^postfix\b/,['Linux','Postfix']],
    [/^(?:macos|mac os)\b/,['macOS']],
    [/^debian\b|^ubuntu\b/,['Linux','Debian et Ubuntu']],
    [/^linux audit\b/,['Linux','Audit']],
    [/^nftables\b/,['Linux','nftables']],
    [/^firewalld\b/,['Linux','firewalld']],
    [/^linux\b|^terminal linux\b/,['Linux']],
    [/^docker\b/,['Conteneurs','Docker']],
    [/^kubernetes\b|^kubectl\b/,['Conteneurs','Kubernetes']],
    [/^ansible\b/,['Automatisation et DevOps','Ansible']],
    [/^terraform\b/,['Automatisation et DevOps','Terraform']],
    [/^git\b/,['Automatisation et DevOps','Git']],
    [/^python\b/,['Automatisation et DevOps','Python']],
    [/^postgres(?:ql)?\b/,['Bases de données','PostgreSQL']],
    [/^mysql\b|^mariadb\b/,['Bases de données','MySQL et MariaDB']],
    [/^sqlite\b/,['Bases de données','SQLite']],
    [/^redis\b/,['Bases de données','Redis']],
    [/^prometheus\b|^grafana\b/,['Supervision','Prometheus et Grafana']],
    [/^(?:snmp|snmpv3)\b/,['Supervision','SNMP']],
    [/^centreon\b/,['Supervision','Centreon']],
    [/^observium\b/,['Supervision','Observium']],
    [/^oxidized\b/,['Supervision','Oxidized']],
    [/^nmap\b|^scan reseau\b/,['Sécurité','Nmap et scans réseau']],
    [/^nuclei\b/,['Sécurité','Nuclei']],
    [/^gophish\b/,['Sécurité','Gophish']],
    [/^qnap\b/,['Matériel et stockage','QNAP']],
    [/^nas\b/,['Matériel et stockage','NAS']],
    [/^sauvegarde\b/,['Sauvegarde et restauration']],
    [/^chrome\b/,['Applications','Chrome']],
    [/^firefox\b/,['Applications','Firefox']],
    [/^adobe\b/,['Applications','Adobe Reader']],
    [/^ebp\b/,['Applications','EBP']],
    [/^impression\b/,['Matériel et stockage','Impression']],
    [/^dns(?:sec)?\b/,['Réseaux et protocoles','DNS et DNSSEC']],
    [/^dhcp\b/,['Réseaux et protocoles','DHCP']],
    [/^proxy\b/,['Réseaux et protocoles','Proxy']],
    [/^iperf\b/,['Réseaux et protocoles','iPerf']],
    [/^802\.1x\b/,['Réseaux et protocoles','802.1X et RADIUS']],
    [/^tcp\b|^mtu\b/,['Réseaux et protocoles','TCP et MTU']],
    [/^commutation\b/,['Réseaux et protocoles','Commutation']],
    [/^ipv4\b|^cidr\b/,['Réseaux et protocoles','IPv4 et VLAN']],
    [/^ipv6\b/,['Réseaux et protocoles','IPv6']],
    [/^wireguard\b/,['Réseaux et protocoles','WireGuard']],
    [/^openvpn\b/,['Réseaux et protocoles','OpenVPN']],
    [/^(?:vpn\s+)?ipsec\b/,['Réseaux et protocoles','IPsec']],
    [/^ssh\b|^acces ssh\b/,['Réseaux et protocoles','SSH']],
    [/^tls\b|^https\b|^http et tls\b/,['Réseaux et protocoles','TLS et certificats']],
    [/^ntp\b/,['Réseaux et protocoles','NTP']],
    [/^ldap\b/,['Réseaux et protocoles','LDAP']],
    [/^wi-fi\b/,['Wi-Fi','Diagnostic']],
    [/^capture reseau\b|^captures et analyse de paquets\b/,['Réseaux et protocoles','Captures réseau']],
    [/^web et api\b/,['Web et API']],
    [/^reseau\b|^fondamentaux et diagnostic\b/,['Réseaux et protocoles','Diagnostic']],
    [/^journaux\b/,['Supervision','Journaux et événements']],
    [/^vulnerabilites\b/,['Sécurité','Vulnérabilités et images']],
    [/^preuves numeriques\b/,['Sécurité','Collecte de preuves']],
    [/^incident de securite\b|^rancongiciel\b|^phishing\b/,['Sécurité','Réponse aux incidents']],
  ];
  function classify(value) {
    const text=fold(value);
    for(const [pattern,path] of rules)if(pattern.test(text)) {
      if(path instanceof RegExp)return path.test(text)?['Windows','Partages SMB et NTFS']:['Windows'];
      return path;
    }
    return null;
  }
  return classify(item.title)||folders.map(folder=>classify(folder.name)).find(Boolean)||classify(item.platform)||null;
}

// A one-time folder-only plan, applied together with the existing migrations.
// The caller backs up and encrypts the entire workspace before any write.
function buildProcedureTechnologyOrganization(snapshot, stamp = new Date().toISOString()) {
  const versionKey='procedure-technology-organization-version';
  const summary={movedProcedures:0,movedCommands:0,createdFolders:0,emptyFolders:0};
  if(snapshot.settings?.some(row=>row.key===versionKey&&Number(row.value)>=1))return {operations:[],summary};
  const rootName='00 · Procédures par technologie';
  const libraryTypes=new Set(['memo','procedure','personal','command','report','template']);
  const managed=id=>/^(?:tech-folder-|wg-memo-folder-|procedure-folder-)/.test(id||'');
  const folders=new Map((snapshot.folders||[]).map(folder=>[folder.id,folder]));
  const usedIds=new Set(folders.keys()),operations=[],oldDestinations=new Set();
  const items=snapshot.items||[],paths=new Map();
  function ancestry(id) {
    const path=[],seen=new Set();
    while(id&&folders.has(id)) {
      if(seen.has(id))throw new Error('Cycle dans les dossiers : rangement des procédures annulé.');
      seen.add(id);const folder=folders.get(id);path.push(folder);id=folder.parentId;
    }
    return path;
  }
  const eligible=item=>!item.deletedAt&&libraryTypes.has(item.type)&&folders.has(item.folderId)&&managed(item.folderId)&&ancestry(item.folderId).every(folder=>!folder.deletedAt&&!/^99\s*[·.: -]/.test(folder.name)&&['library','memo','personal','command','template'].includes(folder.section));
  const candidates=items.filter(item=>(item.originalType||item.type)==='procedure'&&eligible(item));
  for(const item of candidates) {
    const path=procedureTechnologyPath(item,ancestry(item.folderId));
    // Generic methods are grouped explicitly, rather than guessing a product
    // from an example command or an incidental mention in the procedure body.
    paths.set(item.id,[rootName,...(path||['Méthodes transversales'])]);
  }
  // Move an associated command only when every referencing procedure agrees
  // on its destination. Shared references remain where they are, with links.
  const references=new Map();
  for(const item of items)if(!item.deletedAt)for(const id of item.linkedItemIds||[]) {
    if(!references.has(id))references.set(id,[]);references.get(id).push(item.id);
  }
  const procedurePaths=new Map(paths);
  for(const item of items)if((item.originalType||item.type)==='command'&&eligible(item)) {
    const parents=references.get(item.id)||[],destinations=parents.map(id=>procedurePaths.get(id));
    if(destinations.length&&destinations.every(path=>path&&JSON.stringify(path)===JSON.stringify(destinations[0])))paths.set(item.id,destinations[0]);
  }
  function folderFor(names) {
    let parentId=null;
    for(const name of names) {
      let folder=[...folders.values()].find(folder=>!folder.deletedAt&&folder.section==='library'&&folder.name===name&&(folder.parentId||null)===parentId);
      if(!folder) {
        const identity=JSON.stringify([parentId,name]);let hash=2166136261;
        for(let i=0;i<identity.length;i++)hash=Math.imul(hash^identity.charCodeAt(i),16777619)>>>0;
        const base='wg-procedure-tech-'+hash.toString(16).padStart(8,'0');let id=base,n=0;
        while(usedIds.has(id))id=base+'-'+(++n);
        usedIds.add(id);folder={id,name,section:'library',parentId,createdAt:stamp,updatedAt:stamp};folders.set(id,folder);
        operations.push({action:'put',store:'folders',record:folder});summary.createdFolders++;
      }
      parentId=folder.id;
    }
    return parentId;
  }
  const finalDestinations=new Map(items.map(item=>[item.id,item.folderId]));
  for(const item of items)if(paths.has(item.id)) {
    const folderId=folderFor(paths.get(item.id));
    if(folderId===item.folderId)continue;
    finalDestinations.set(item.id,folderId);
    ancestry(item.folderId).forEach(folder=>oldDestinations.add(folder.id));
    operations.push({action:'put',store:'items',record:{...item,folderId}});
    summary[(item.originalType||item.type)==='procedure'?'movedProcedures':'movedCommands']++;
  }
  const occupied=new Set(finalDestinations.values());
  const retired=new Set();let changed;
  do {
    changed=false;
    for(const id of oldDestinations) {
      const folder=folders.get(id);
      if(!managed(id)||folder.deletedAt||retired.has(id)||occupied.has(id))continue;
      if([...folders.values()].some(child=>!child.deletedAt&&!retired.has(child.id)&&child.parentId===id))continue;
      retired.add(id);changed=true;
      operations.push({action:'put',store:'folders',record:{...folder,deletedAt:stamp,procedureTechnologyEmpty:true}});summary.emptyFolders++;
    }
  } while(changed);
  operations.push({action:'put',store:'settings',record:{key:versionKey,value:1}});
  operations.push({action:'put',store:'settings',record:{key:'procedure-technology-organization-report',value:{at:stamp,...summary}}});
  return {operations,summary};
}

;
/* js/data/library-consolidation.js */
'use strict';

// Sources remain in the encrypted workspace, with all their fields and IDs.
// Only the guides appear as fiches; old links still resolve to their chapters.
function buildLibraryConsolidation(snapshot, stamp = new Date().toISOString()) {
  const marker='memo-consolidation-version';
  const summary={sourceItems:0,guides:0,hiddenFolders:0};
  if(snapshot.settings?.some(row=>row.key===marker&&Number(row.value)>=1))return {operations:[],summary};
  const titles=['01 · Réseaux et équipements','02 · Systèmes et virtualisation','03 · Sécurité et identité','04 · Cloud, données et automatisation','05 · Exploitation et supervision','99 · Archives et anciennes versions'];
  const types=new Set(['memo','procedure','personal','command','report','template']);
  const managed=id=>/^(?:tech-folder-|wg-memo-folder-|procedure-folder-|wg-procedure-tech-)/.test(id||'');
  const folders=new Map((snapshot.folders||[]).map(row=>[row.id,row]));
  const items=snapshot.items||[],operations=[],groups=new Map(),destinations=new Map();
  const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const fold=value=>String(value||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  function ancestry(id) {
    const path=[],seen=new Set();
    while(folders.has(id)) {
      if(seen.has(id))throw new Error('Cycle dans les dossiers : regroupement annulé.');
      seen.add(id);const folder=folders.get(id);path.unshift(folder);id=folder.parentId;
    }
    return path;
  }
  function theme(item,path) {
    if(path.some(folder=>/^99\s*[·.: -]/.test(folder.name)))return 5;
    const root=path[0]?.name||'';
    if(/^0[1-8]\s*[·.: -]/.test(root))return ({'01':0,'02':1,'03':2,'04':2,'05':1,'06':3,'07':3,'08':4})[root.slice(0,2)];
    const technology=procedureTechnologyPath(item,[...path].reverse())||[];
    const subject=fold(technology.join(' '));
    if(/active directory|gpo|defender|bitlocker|eset|fortinet|pfsense|check point|stormshield|ivanti|trend micro|securite|ise et aaa/.test(subject))return 2;
    if(/windows|linux|macos|vmware|proxmox|applications|hyper-v|messagerie/.test(subject))return 1;
    if(/microsoft 365|conteneurs|devops|bases de donnees|materiel et stockage|sauvegarde/.test(subject))return 3;
    if(/cisco|juniper|wi-fi|f5|3cx|reseaux|web et api/.test(subject))return 0;
    return 4;
  }
  function topic(item,path) {
    const archived=path.some(folder=>/^99\s*[·.: -]/.test(folder.name));
    if(archived)return 'Archives et anciennes versions';
    const technology=procedureTechnologyPath(item,[...path].reverse());
    let names=technology||path.map(folder=>folder.name).filter(name=>!/^\d{2}\s*[·.: -]/.test(name));
    const key=fold(names.join(' / '));
    if(/methodes (?:transversales|et organisation)/.test(key))names=['Exploitation','Méthodes et organisation'];
    else if(/collecte et restitution|collecte de preuves/.test(key))names=['Sécurité','Collecte de preuves'];
    else if(/captures reseau/.test(key))names=['Réseaux et protocoles','Captures réseau'];
    else if(/images et dependances|vulnerabilites et images/.test(key))names=['Sécurité','Vulnérabilités et images'];
    else if(/^applications \/ (?:chrome|firefox)$/.test(key))names=['Applications','Navigateurs'];
    else if(/^linux \/ (?:nftables|firewalld)$/.test(key))names=['Linux','Pare-feu'];
    return names.join(' · ')||'Exploitation · Références';
  }
  const candidates=items.filter(item=>!item.deletedAt&&!item.consolidatedInto&&!item.consolidatedGuideVersion&&types.has(item.type)&&managed(item.folderId)&&ancestry(item.folderId).every(folder=>!folder.deletedAt&&['library','memo','personal','command','template'].includes(folder.section)));
  for(const item of candidates)destinations.set(item.id,topic(item,ancestry(item.folderId)));
  // Keep exclusively linked commands alongside their explanations, even when
  // the old command folder belonged to a different theme.
  const parents=new Map();
  for(const item of candidates)if((item.originalType||item.type)!=='command')for(const id of item.linkedItemIds||[]) {
    if(!parents.has(id))parents.set(id,[]);parents.get(id).push(destinations.get(item.id));
  }
  for(const item of candidates)if((item.originalType||item.type)==='command') {
    const themes=parents.get(item.id)||[];
    if(themes.length&&themes.every(value=>value===themes[0])&&!ancestry(item.folderId).some(folder=>/^99\s*[·.: -]/.test(folder.name)))destinations.set(item.id,themes[0]);
  }
  for(const item of candidates) {
    const group=destinations.get(item.id);
    if(!groups.has(group))groups.set(group,[]);groups.get(group).push(item);
  }
  const used=new Set([...items,...folders.values()].map(row=>row.id)),guideIds=new Map(),guideFolders=new Map();
  for(const group of groups.keys()) {
    let hash=2166136261;for(let i=0;i<group.length;i++)hash=Math.imul(hash^group.charCodeAt(i),16777619)>>>0;
    const base='wg-memo-guide-'+hash.toString(16);let id=base,n=0;while(used.has(id))id=base+'-'+(++n);
    used.add(id);guideIds.set(group,id);
  }
  const guideFor=id=>guideIds.get(destinations.get(id));
  function chapter(item) {
    const isRawCommand=item.type==='command'&&!item.unifiedDocument;
    let body=isRawCommand?'':String(item.content||'');
    const metadata=[['Description',item.description],['Contexte',item.context],['Environnement',item.platform],['Technologie',item.vendor],['Prérequis',item.prerequisites],['Exemple',item.example]];
    let html='<section data-guide-chapter="'+escape(item.id)+'"><h2 id="chapter-'+escape(item.id)+'">'+escape(item.title)+'</h2>';
    html+=metadata.filter(([,value])=>value).map(([label,value])=>'<p><strong>'+label+' : </strong>'+escape(value)+'</p>').join('');
    html+=body;
    const blocks=[...(item.commandBlocks||[])];
    if(isRawCommand&&!blocks.some(block=>block.code===item.content))blocks.unshift({title:item.title,code:item.content,context:item.context,example:item.example});
    for(const block of blocks) {
      // fromMemo blocks already exist, verbatim, in the source HTML.
      if(block.fromMemo&&!isRawCommand) {
        for(const value of [block.context,block.description,block.example])if(value)html+='<p>'+escape(value)+'</p>';
        continue;
      }
      html+='<h3>'+escape(block.title||'Commande')+'</h3>'+(block.context?'<p>'+escape(block.context)+'</p>':'')+'<pre><code>'+escape(block.code)+'</code></pre>'+(block.example?'<p>Exemple : '+escape(block.example)+'</p>':'')+(block.description?'<p>'+escape(block.description)+'</p>':'');
    }
    if(item.attachments?.length)html+='<p>Pièces jointes : '+item.attachments.map(file=>escape(file.name)).join(' · ')+'</p>';
    if(item.linkedItemIds?.length)html+='<p>Voir aussi : '+item.linkedItemIds.map(id=>{
      const target=items.find(row=>row.id===id);
      return target?'<a href="#chapter-'+escape(id)+'" data-guide-link="'+escape(id)+'">'+escape(target.title)+'</a>':'';
    }).filter(Boolean).join(' · ')+'</p>';
    return html+'</section>';
  }
  for(const [group,sources] of [...groups].sort(([a],[b])=>a.localeCompare(b,'fr'))) {
    sources.sort((a,b)=>{
      const ap=ancestry(a.folderId).map(folder=>folder.name).join(' / '),bp=ancestry(b.folderId).map(folder=>folder.name).join(' / ');
      return ap.localeCompare(bp,'fr')||a.title.localeCompare(b.title,'fr')||a.id.localeCompare(b.id);
    });
    const id=guideIds.get(group);
    const primary=sources.find(item=>(item.originalType||item.type)!=='command')||sources[0];
    const section=theme(primary,ancestry(primary.folderId));
    if(!guideFolders.has(section)) {
      const base='wg-memo-guide-folder-'+section;let folderId=base,n=0;while(used.has(folderId))folderId=base+'-'+(++n);
      used.add(folderId);guideFolders.set(section,folderId);
      operations.push({action:'put',store:'folders',record:{id:folderId,name:titles[section],section:'library',parentId:null,createdAt:stamp,updatedAt:stamp}});
    }
    const guide={id,type:'memo',originalType:'memo',title:group,folderId:guideFolders.get(section),unifiedDocument:true,unifiedDocumentVersion:2,consolidatedGuideVersion:1,
      guideSourceIds:sources.map(item=>item.id),description:sources.length+' chapitres · explications, procédures et commandes réunies.',
      content:sources.map(chapter).join('\n'),commandBlocks:[],facets:['memo','command','reference'],tags:[],
      attachments:sources.flatMap(item=>item.attachments||[]),linkedItemIds:[...new Set(sources.flatMap(item=>item.linkedItemIds||[]).map(target=>guideFor(target)||target).filter(target=>target!==id))],
      favorite:sources.some(item=>item.favorite),viewCount:0,createdAt:stamp,updatedAt:stamp};
    operations.push({action:'put',store:'items',record:guide});
    for(const item of sources)operations.push({action:'put',store:'items',record:{...item,consolidatedInto:id}});
    summary.sourceItems+=sources.length;summary.guides++;
  }
  // Hide only generated folders whose whole subtree is now contained in guides.
  // A folder holding a personal note, trash destination or foreign record stays.
  const hidden=new Set();let changed;
  do {
    changed=false;
    for(const folder of folders.values()) {
      if(folder.deletedAt||hidden.has(folder.id)||!managed(folder.id)||!['library','memo','personal','command','template'].includes(folder.section))continue;
      if(items.some(item=>item.folderId===folder.id&&!destinations.has(item.id)))continue;
      if([...folders.values()].some(child=>child.parentId===folder.id&&!child.deletedAt&&!hidden.has(child.id)))continue;
      hidden.add(folder.id);changed=true;
      operations.push({action:'put',store:'folders',record:{...folder,consolidatedFolder:true}});summary.hiddenFolders++;
    }
  } while(changed);
  operations.push({action:'put',store:'settings',record:{key:marker,value:1}});
  operations.push({action:'put',store:'settings',record:{key:'memo-consolidation-report',value:{at:stamp,...summary}}});
  return {operations,summary};
}

;
/* js/data/library-mail-cleanup.js */
'use strict';

// Mail-writing templates are different from technical mail-server documentation.
// This one-time plan removes only the former, with an encrypted backup supplied
// by the caller before the atomic workspace update.
function buildMemoMailCleanup(snapshot, stamp = new Date().toISOString()) {
  const versionKey='memo-mail-cleanup-version';
  const summary={removedItems:0,updatedLinks:0,removedActivity:0};
  if(snapshot.settings?.some(row=>row.key===versionKey && Number(row.value)>=1))return {operations:[],summary};
  const types=new Set(['memo','procedure','personal','command','mail','report','template']);
  const fold=value=>String(value||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[’‘]/g,"'").toLocaleLowerCase('fr');
  const plain=value=>fold(String(value||'').replace(/<(pre|code|script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ').replace(/<\/(?:p|div|li|h[1-6])\s*>|<br\s*\/?\s*>/gi,'\n').replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&#0*91;|&#x0*5b;/gi,'[').replace(/&#0*93;|&#x0*5d;/gi,']').replace(/&colon;|&#0*58;/gi,':'));
  function isMailTemplate(item){
    if(!types.has(item.type))return false;
    const kind=item.originalType||item.type;
    if(kind==='mail')return true;
    const title=fold(item.title),text=plain(item.content);
    const explicitTitle=/\b(?:modele(?:\s+de)?|template(?:\s+de)?|exemple(?:\s+de)?|trame(?:\s+de)?)\s+(?:mail|e-mail|email|courriel|message)\b|\b(?:mail|courriel|message)\s+type\b/.test(title);
    if(explicitTitle || /^\s*(?:(?:objet|subject)\s*:\s*)?\[(?:objet|sujet)\]/.test(title))return true;
    // Brackets in PowerShell, regexes, commands or technical procedures are not
    // sufficient grounds for deleting a note.
    if(['command','procedure'].includes(kind)||/<(?:pre|code)\b/i.test(item.content||'')||item.commandBlocks?.some(block=>String(block.code||'').trim()))return false;
    const subject=/(?:^|\n)\s*(?:objet|subject)\s*:\s*(?:\[[^\]\n]{1,160}\]|\{[^}\n]{1,160}\})/.test(text);
    const greeting=/(?:^|\n)\s*(?:bonjour|bonsoir|madame|monsieur|dear|hello)\b/.test(text);
    const signature=/\b(?:cordialement|bien a vous|salutations|best regards|kind regards)\b/.test(text);
    const recipient=/(?:^|\n)\s*(?:destinataire|destinataires|to|a)\s*:/.test(text);
    const placeholders=/\[[^\]\n]{1,100}\]|\{[A-Z_ -]{2,100}\}/i.test(text);
    const communication=/\b(?:mail|e-mail|email|courriel|message|communication|relance|demande d'informations)\b/.test(title);
    return (subject && (greeting||signature||recipient)) || (greeting && placeholders && (signature||communication));
  }
  const removed=new Set((snapshot.items||[]).filter(isMailTemplate).map(item=>item.id));
  const operations=[];
  for(const id of removed)operations.push({action:'delete',store:'items',id});
  for(const item of snapshot.items||[]){
    if(removed.has(item.id)||!Array.isArray(item.linkedItemIds))continue;
    const links=item.linkedItemIds.filter(id=>!removed.has(id));
    if(links.length!==item.linkedItemIds.length){operations.push({action:'put',store:'items',record:{...item,linkedItemIds:links}});summary.updatedLinks++;}
  }
  for(const entry of snapshot.activity||[])if(removed.has(entry.itemId)){operations.push({action:'delete',store:'activity',id:entry.id});summary.removedActivity++;}
  summary.removedItems=removed.size;
  operations.push({action:'put',store:'settings',record:{key:versionKey,value:1}});
  operations.push({action:'put',store:'settings',record:{key:'memo-mail-cleanup-report',value:{at:stamp,...summary}}});
  return {operations,summary};
}

;
/* js/data/library-form-cleanup.js */
'use strict';

// One-time removal of blank worksheets, including previously unified memos.
// Command examples and completed documents remain useful reference material.
function buildMemoFormCleanup(snapshot, stamp = new Date().toISOString()) {
  const marker='memo-form-cleanup-version',summary={removedItems:0,updatedLinks:0,removedActivity:0,emptyFolders:0};
  if(snapshot.settings?.some(row=>row.key===marker&&Number(row.value)>=1))return {operations:[],summary};
  const types=new Set(['memo','personal','report','template']);
  const fold=value=>String(value||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  function isBlankForm(item){
    if(!types.has(item.type))return false;
    const kind=item.originalType||item.type;
    if(['command','procedure','mail'].includes(kind))return false;
    if(/<(?:pre|code|kbd|samp)\b/i.test(item.content||'')||item.commandBlocks?.some(block=>String(block.code||'').trim()))return false;
    const body=String(item.content||'').replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi,' ').replace(/<[^>]*>/g,' ')
      .replace(/&#(?:x([\da-f]+)|(\d+));/gi,(_,hex,decimal)=>{const point=parseInt(hex||decimal,hex?16:10);return point<=0x10ffff?String.fromCodePoint(point):' ';})
      .replace(/&(?:lbrace|lcub);/gi,'{').replace(/&(?:rbrace|rcub);/gi,'}').replace(/&(?:lbrack|lsqb);/gi,'[').replace(/&(?:rbrack|rsqb);/gi,']').replace(/&nbsp;/gi,' ');
    const tokens=[...body.matchAll(/\{([^{}\n]{2,100})\}|\[([^\[\]\n]{2,100})\]/g)].map(match=>(match[1]||match[2]).trim());
    const fields=new Set(tokens.filter(value=>/^[\p{L}][\p{L}\p{N}_ /-]*$/u.test(value)&&!/^\s*(?:RFC|CVE|KB|ISO|IEEE|IETF)\b/i.test(value)).map(fold));
    if(fields.size<3)return false;
    const instruction=/\b(?:completer|renseigner|remplir)\s+(?:les\s+)?(?:champs|rubriques|informations)|\b(?:formulaire|trame|modele)\s+a\s+(?:completer|renseigner|remplir)\b/.test(fold(body));
    return ['report','template'].includes(kind)||instruction;
  }
  const removed=new Set((snapshot.items||[]).filter(isBlankForm).map(item=>item.id)),operations=[];
  for(const id of removed)operations.push({action:'delete',store:'items',id});
  const occupied=new Set();
  for(const item of snapshot.items||[]){
    if(removed.has(item.id))continue;occupied.add(item.folderId);
    if(Array.isArray(item.linkedItemIds)){const links=item.linkedItemIds.filter(id=>!removed.has(id));if(links.length!==item.linkedItemIds.length){operations.push({action:'put',store:'items',record:{...item,linkedItemIds:links}});summary.updatedLinks++;}}
  }
  for(const entry of snapshot.activity||[])if(removed.has(entry.itemId)){operations.push({action:'delete',store:'activity',id:entry.id});summary.removedActivity++;}
  // Retire generated empty containers, leaving personal folders and trash paths.
  const folders=(snapshot.folders||[]).filter(folder=>!folder.deletedAt),retired=new Set();let changed=true;
  while(changed){changed=false;for(const folder of folders){
    if(retired.has(folder.id)||!['library','memo','personal','command','template'].includes(folder.section)||!/^(?:tech-folder-|wg-memo-folder-)/.test(folder.id)||occupied.has(folder.id))continue;
    if(folders.some(child=>child.parentId===folder.id&&!retired.has(child.id)))continue;
    retired.add(folder.id);operations.push({action:'put',store:'folders',record:{...folder,deletedAt:stamp,formCleanupEmpty:true}});changed=true;
  }}
  summary.removedItems=removed.size;summary.emptyFolders=retired.size;
  operations.push({action:'put',store:'settings',record:{key:marker,value:1}});
  operations.push({action:'put',store:'settings',record:{key:'memo-form-cleanup-report',value:{at:stamp,...summary}}});
  return {operations,summary};
}

;
/* js/data/memo-references.js */
'use strict';

const MEMO_REFERENCES_SETTING = 'memo-references-version';
const MEMO_REFERENCES_VERSION = 2;
const MEMO_PORT_REFERENCE = 'ports-services';
const MEMO_OSI_REFERENCE = 'osi-model';

// Plan one additive migration; edited or deleted references are never regenerated.
function buildMemoReferences(snapshot, catalog, stamp = new Date().toISOString()) {
  const operations = [];
  const version = Number(snapshot.settings?.find(row => row.key === MEMO_REFERENCES_SETTING)?.value) || 0;
  if (version >= MEMO_REFERENCES_VERSION) return {operations};
  const items = snapshot.items || [], folders = snapshot.folders || [];
  const used = new Set([...items, ...folders].map(row => row.id));
  const uniqueId = base => {
    let id = base, index = 0;
    while (used.has(id)) id = base + '-' + (++index);
    used.add(id);
    return id;
  };
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  let folder = folders.find(row => !row.deletedAt && row.section === 'library' && !row.parentId && ['referentiel','referentiels'].includes(row.name.normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toLocaleLowerCase('fr')));
  if (!folder) {
    folder = {id:uniqueId('memo-reference-folder'), name:'Référentiels', section:'library', parentId:null, createdAt:stamp, updatedAt:stamp};
    operations.push({action:'put', store:'folders', record:folder});
  }
  if (version < 1 && !items.some(item => item.referenceCatalogId === MEMO_PORT_REFERENCE)) {
    const groups = new Map();
    for (const entry of catalog.entries) {
      if (entry.kind !== 'port') continue;
      if (!entry.port || !entry.service || !entry.usage) throw new Error('Une entrée du référentiel des ports est incomplète.');
      const identity = JSON.stringify([entry.port, entry.service, entry.usage]);
      if (!groups.has(identity)) groups.set(identity, {...entry, transports:new Set()});
      groups.get(identity).transports.add(entry.transport);
    }
    if (!groups.size) throw new Error('Le référentiel des ports est vide.');
    const rows = [...groups.values()].sort((a,b) => parseInt(a.port,10) - parseInt(b.port,10) || a.service.localeCompare(b.service,'fr'));
    const content = '<h1>Ports et services</h1><p>Retrouve les ports usuels, leur service et une courte description. Le transport figure à côté du numéro de port.</p>' +
      '<p>Les ports indiqués sont des repères : certaines applications utilisent une valeur configurable. Un port ouvert ne suffit pas à identifier le service réellement utilisé.</p>' +
      '<h2>Tableau des ports et services</h2><table><caption>Ports, services et descriptions</caption><thead><tr><th scope="col">Port</th><th scope="col">Service</th><th scope="col">Description</th></tr></thead><tbody>' +
      rows.map(row => '<tr><td><strong>' + escape(row.port) + '</strong><br>' + escape([...row.transports].join(' / ')) + '</td><td>' + escape(row.service) + '</td><td>' + escape(row.usage) + '</td></tr>').join('') +
      '</tbody></table><p>Catalogue pratique WolfGuard · Révision du catalogue : ' + escape(catalog.checkedAt || 'non renseignée') + '.</p>';
    operations.push({action:'put', store:'items', record:{
      id:uniqueId('memo-reference-ports-services'), referenceCatalogId:MEMO_PORT_REFERENCE,
      type:'memo', originalType:'memo', documentType:'memo', unifiedDocument:true, unifiedDocumentVersion:2,
      title:'Ports et services', description:'Tableau des ports usuels : numéro, transport, service et courte description.',
      folderId:folder.id, content, tags:['référentiel','ports','services','réseau'], facets:['memo','command','template','reference'],
      favorite:false, attachments:[], commandBlocks:[], createdAt:stamp, updatedAt:stamp
    }});
  }
  if (!items.some(item => item.referenceCatalogId === MEMO_OSI_REFERENCE)) {
    // Editorial checks (not displayed in the memo):
    // https://www.iso.org/standard/20269.html
    // https://docs.oracle.com/cd/E19455-01/806-1017/6jab5di2d/index.html
    // https://www.rfc-editor.org/rfc/rfc1122.html
    const layers = [
      ['7 · Application', 'Fournir les services réseau utilisés par les applications.', 'HTTP, DNS, SMTP, SSH.', 'Nom demandé, réponse du service, authentification et erreur applicative.'],
      ['6 · Présentation', 'Représenter les données : encodage, sérialisation, compression et chiffrement.', 'UTF-8, JSON et formats d’image ; fonctions de présentation assurées par TLS.', 'Format attendu, encodage, certificat et négociation cryptographique.'],
      ['5 · Session', 'Établir, maintenir et terminer le dialogue entre applications ; organiser sa reprise.', 'Dialogue RPC, synchronisation et points de reprise.', 'Expiration du dialogue, reprise après coupure et état conservé par l’application.'],
      ['4 · Transport', 'Acheminer les données de bout en bout entre processus, avec les services propres au transport choisi.', 'TCP : segments, ordre et retransmissions. UDP : datagrammes, sans garantie de livraison.', 'Ports, établissement TCP, pertes, retransmissions et filtrage du flux.'],
      ['3 · Réseau', 'Adresser les hôtes et acheminer les paquets entre réseaux.', 'IPv4, IPv6, ICMP et routage ; repère : adresse IP.', 'Adresse, préfixe, passerelle et route vers la destination.'],
      ['2 · Liaison de données', 'Transporter les trames sur un lien et gérer leur adressage local.', 'Ethernet, Wi-Fi et VLAN ; repère : adresse MAC.', 'VLAN, voisinage local, apprentissage MAC et erreurs de trames.'],
      ['1 · Physique', 'Transmettre les bits sous forme de signaux sur un support.', 'Cuivre, fibre et radio ; connecteurs, modules optiques et répéteurs.', 'Alimentation, câble, lien, niveau du signal et vitesse négociée.']
    ];
    const content = '<h1>Modèle OSI</h1><p>Le modèle OSI décrit les communications réseau en sept couches. Il sert à situer une fonction et à organiser un diagnostic ; les protocoles réels ne se répartissent pas toujours dans une seule couche.</p>' +
      '<h2>Les sept couches, de 7 à 1</h2><table><caption>Couches OSI, rôles et repères de diagnostic</caption><thead><tr><th scope="col">Couche</th><th scope="col">Rôle</th><th scope="col">Exemples et repères</th><th scope="col">À contrôler</th></tr></thead><tbody>' +
      layers.map(layer => '<tr>' + layer.map((value,index) => '<' + (index ? 'td' : 'th scope="row"') + '>' + escape(value) + '</' + (index ? 'td' : 'th') + '>').join('') + '</tr>').join('') + '</tbody></table>' +
      '<h2>Encapsulation et adressage</h2><p>À l’émission : données applicatives → segment TCP ou datagramme UDP → paquet IP → trame → bits. À la réception, les en-têtes sont traités dans l’ordre inverse.</p>' +
      '<ul><li>Les ports identifient les extrémités du transport ; les adresses IP servent au routage et les adresses MAC au lien local.</li><li>Sur un trajet routé, la trame est renouvelée à chaque lien. Sur un lien Ethernet, le routeur utilise l’adresse MAC du prochain saut.</li></ul>' +
      '<h2>Correspondance avec TCP/IP</h2><table><caption>Correspondance pédagogique entre OSI et TCP/IP</caption><thead><tr><th scope="col">TCP/IP</th><th scope="col">Couches OSI rapprochées</th></tr></thead><tbody><tr><td>Application</td><td>7 · Application, 6 · Présentation, 5 · Session</td></tr><tr><td>Transport</td><td>4 · Transport</td></tr><tr><td>Internet</td><td>3 · Réseau</td></tr><tr><td>Accès réseau</td><td>2 · Liaison de données, 1 · Physique</td></tr></tbody></table>' +
      '<p>Cette correspondance est un repère de lecture. TLS s’intercale dans la pile des applications sécurisées ; les couches 5 à 7 sont souvent prises en charge ensemble par les logiciels.</p>' +
      '<h2>Diagnostiquer du bas vers le haut</h2><ol><li>Contrôler d’abord le lien physique et le réseau local : signal, VLAN et voisinage.</li><li>Vérifier l’adressage IP et le chemin vers la destination.</li><li>Tester le transport utilisé, sur le bon port et dans le bon sens.</li><li>Contrôler le nom DNS, puis la négociation TLS et la réponse du service lorsqu’ils sont utilisés.</li><li>Relier chaque observation au flux réellement défaillant. Un ping refusé ne prouve pas que le poste est indisponible ; un port ouvert ne prouve pas que l’application fonctionne.</li></ol>';
    operations.push({action:'put', store:'items', record:{
      id:uniqueId('memo-reference-osi-model'), referenceCatalogId:MEMO_OSI_REFERENCE,
      type:'memo', originalType:'memo', documentType:'memo', unifiedDocument:true, unifiedDocumentVersion:2,
      title:'Modèle OSI', description:'Les sept couches, leurs rôles, l’encapsulation, la correspondance TCP/IP et les repères de diagnostic.',
      folderId:folder.id, content, tags:['référentiel','OSI','réseau','TCP/IP'], facets:['memo','command','template','reference'],
      favorite:false, attachments:[], commandBlocks:[], createdAt:stamp, updatedAt:stamp
    }});
  }
  // Keep any personal records from the retired tool accessible in Memo.
  for (const oldFolder of folders.filter(row => version < 1 && row.section === 'protocol' && !row.deletedAt)) {
    operations.push({action:'put', store:'folders', record:{...oldFolder, section:'library', parentId:oldFolder.parentId || folder.id}});
  }
  const legacyFolders = new Set(folders.filter(row => row.section === 'protocol' && !row.deletedAt).map(row => row.id));
  for (const item of items.filter(row => version < 1 && row.type === 'protocol' && !row.deletedAt)) {
    operations.push({action:'put', store:'items', record:{...item, type:'memo', originalType:'protocol', documentType:'memo', unifiedDocument:true, unifiedDocumentVersion:2, folderId:legacyFolders.has(item.folderId) ? item.folderId : folder.id}});
  }
  operations.push({action:'put', store:'settings', record:{key:MEMO_REFERENCES_SETTING, value:MEMO_REFERENCES_VERSION}});
  return {operations};
}

function memoCitationRecords(item, related = []) {
  return [item, ...related].flatMap(record => [record.sources, record.references].flatMap(value => Array.isArray(value) ? value : []));
}

function cleanMemoCitationHTML(content, citations = []) {
  if (!content || (!citations.length && !/<(?:h[1-6]|p|section|div)\b[^>]*>(?:\s|<\/?(?:span|strong|b|em|i)\b[^>]*>)*(?:\d+[.)]\s*)?(?:sources?|r(?:[ée]|&(?:eacute|#0*233|#x0*e9);)f(?:[ée]|&(?:eacute|#0*233|#x0*e9);)rences?)/i.test(content) && !/reader-sources|data-memo-citations/.test(content))) return content;
  // Template content stays inert: cleaning a stored note must not load its media.
  const holder = document.createElement('template'); holder.innerHTML = content;
  const root = holder.content, fold = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('fr');
  const urlKey = value => { try { return new URL(String(value)).href; } catch { return String(value || '').trim(); } };
  const urls = new Set(citations.map(source => source?.url).filter(Boolean).map(urlKey));
  const titles = new Set(citations.map(source => fold(typeof source === 'string' ? source : source?.title)).filter(Boolean));
  const referenceHeading = value => /^(?:sources?(?: (?:officielles?|documentaires?))?|references?(?: complementaires?| et pieces utiles)?|sources? et references?|references? et sources?)\s*[:.]?$/.test(fold(value).replace(/^\d+[.)]\s*/, ''));
  const protectedContent = node => node.nodeType === 1 && (node.matches('pre,code,table,img,video,audio') || node.querySelector('pre,code,table,img,video,audio'));
  let changed = false;
  for (const block of root.querySelectorAll('.reader-sources,[data-memo-citations]')) {
    if (block.closest('pre,code,table') || protectedContent(block)) continue;
    block.remove(); changed = true;
  }
  for (const heading of root.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    if (!root.contains(heading) || heading.closest('pre,code,table') || !referenceHeading(heading.textContent)) continue;
    const level = Number(heading.tagName[1]), parent = heading.parentElement;
    let next = heading.nextSibling;
    heading.remove(); changed = true;
    while (next) {
      if (next.nodeType === 1 && /^H[1-6]$/.test(next.tagName) && Number(next.tagName[1]) <= level) break;
      if (next.nodeType === 1 && [...next.querySelectorAll('h1,h2,h3,h4,h5,h6')].some(node => Number(node.tagName[1]) <= level)) break;
      if (protectedContent(next)) break;
      const following = next.nextSibling; next.remove(); next = following;
    }
    if (parent && !parent.textContent.trim() && !parent.children.length) parent.remove();
  }
  for (const paragraph of root.querySelectorAll('p')) {
    if (paragraph.closest('pre,code,table') || protectedContent(paragraph)) continue;
    const text = fold(paragraph.textContent);
    if (/^(?:references?(?: complementaires?)?|sources)\s*:/.test(text) || /^source\s*:/.test(text) && paragraph.querySelector('a[href]')) {
      paragraph.remove(); changed = true;
    }
  }
  // Older consolidated guides appended metadata as unlabelled lists. Remove
  // only citation entries, leaving instructional links and mixed lists intact.
  for (const list of root.querySelectorAll('ul,ol')) {
    if (!root.contains(list) || list.closest('pre,code,table')) continue;
    for (const entry of [...list.children].filter(node => node.tagName === 'LI')) {
      if (protectedContent(entry)) continue;
      const links = [...entry.querySelectorAll('a[href]')];
      const remainder = entry.cloneNode(true); remainder.querySelectorAll('a').forEach(link => link.remove());
      const citation = links.length
        ? links.every(link => urls.has(urlKey(link.getAttribute('href')))) && /^[\s()[\]{}:;,\.\-–—]*$/.test(remainder.textContent)
        : titles.has(fold(entry.textContent));
      if (citation) { entry.remove(); changed = true; }
    }
    if (!list.children.length && !list.textContent.trim()) list.remove();
  }
  return changed ? holder.innerHTML : content;
}

function cleanMemoCitationItem(item, related = []) {
  if (!['memo','procedure','personal','command','report','template','protocol'].includes(item.type)) return item;
  const content = item.type === 'command' && !item.unifiedDocument ? item.content : cleanMemoCitationHTML(item.content, memoCitationRecords(item, related));
  if (!Object.hasOwn(item, 'sources') && !Object.hasOwn(item, 'references') && content === item.content) return item;
  const cleaned = {...item, content}; delete cleaned.sources; delete cleaned.references;
  return cleaned;
}

function buildMemoCitationCleanup(snapshot, stamp = new Date().toISOString()) {
  const items = snapshot.items || [], byId = new Map(items.map(item => [item.id, item])), operations = [];
  for (const item of items) {
    if (item.deletedAt) continue;
    const related = (item.guideSourceIds || []).map(id => byId.get(id)).filter(Boolean);
    const cleaned = cleanMemoCitationItem(item, related);
    if (cleaned !== item) operations.push({action:'put', store:'items', record:{...cleaned, updatedAt:stamp}});
  }
  return {operations};
}

;
/* js/data/memo-templates.js */
'use strict';

// A "Modèles" folder with ready-to-fill memo templates. Duplicating one creates
// a normal memo outside the folder. Added once; whatever the user deletes or
// edits afterwards is never restored or overwritten.
const MEMO_TEMPLATES_VERSION = 2;
const MEMO_TEMPLATES_SETTING = 'memo-templates-version';
const MEMO_TEMPLATES_FOLDER = 'memo-templates';

const MEMO_TEMPLATES = [
  {
    id: 'procedure', title: 'Modèle — Procédure', copyTitle: 'Nouvelle procédure', description: 'Étapes, vérification et retour arrière.',
    content: '<h2>Objectif</h2><p>Ce que cette procédure permet de faire, en une phrase.</p>'
      + '<h2>Prérequis</h2><ul><li>Accès ou droits nécessaires</li><li>Outils et documents</li></ul>'
      + '<h2>Étapes</h2><ol><li>Première action</li><li>Deuxième action</li><li>Troisième action</li></ol>'
      + '<h2>Vérification</h2><p>Comment confirmer que le résultat est correct.</p>'
      + '<h2>Retour arrière</h2><p>Comment annuler si quelque chose se passe mal.</p>'
      + '<h2>Contacts</h2><p>Qui prévenir en cas de blocage.</p>'
  },
  {
    id: 'incident', title: 'Modèle — Compte rendu d’incident', copyTitle: 'Incident du jour', description: 'Chronologie, impact, cause et actions.',
    content: '<h2>Résumé</h2><p>Ce qui s’est passé, en deux phrases.</p>'
      + '<h2>Chronologie</h2><table><thead><tr><th>Heure</th><th>Événement</th></tr></thead><tbody><tr><td>00:00</td><td>Détection</td></tr><tr><td>00:00</td><td>Première action</td></tr><tr><td>00:00</td><td>Retour à la normale</td></tr></tbody></table>'
      + '<h2>Impact</h2><p>Services, postes ou personnes touchés, et durée.</p>'
      + '<h2>Cause</h2><p>Cause identifiée ou hypothèses restantes.</p>'
      + '<h2>Résolution</h2><p>Ce qui a été fait pour rétablir le service.</p>'
      + '<h2>Actions préventives</h2><ul><li>Action 1 — responsable — échéance</li></ul>'
  },
  {
    id: 'poste', title: 'Modèle — Mise en service d’un poste', copyTitle: 'Mise en service d’un poste', description: 'Liste de contrôle d’installation d’un poste.',
    content: '<h2>Poste</h2><p>Nom, utilisateur, date.</p>'
      + '<h2>Système</h2><ul><li>☐ Système installé et à jour</li><li>☐ Nom du poste conforme</li><li>☐ Disque chiffré</li></ul>'
      + '<h2>Sécurité</h2><ul><li>☐ Agent WolfGuard installé et associé</li><li>☐ Antivirus actif</li><li>☐ Pare-feu activé</li><li>☐ Compte administrateur local sécurisé</li></ul>'
      + '<h2>Logiciels et accès</h2><ul><li>☐ Logiciels métier installés</li><li>☐ Imprimantes et partages</li><li>☐ Messagerie configurée</li></ul>'
      + '<h2>Remise</h2><ul><li>☐ Documentation remise à l’utilisateur</li><li>☐ Fiche équipement mise à jour</li></ul>'
  },
  {
    id: 'reunion', title: 'Modèle — Compte rendu de réunion', copyTitle: 'Compte rendu de réunion', description: 'Participants, décisions et actions.',
    content: '<h2>Réunion</h2><p>Sujet, date, lieu ou lien.</p>'
      + '<h2>Participants</h2><ul><li>Nom — rôle</li></ul>'
      + '<h2>Ordre du jour</h2><ol><li>Point 1</li><li>Point 2</li></ol>'
      + '<h2>Décisions</h2><ul><li>Décision prise</li></ul>'
      + '<h2>Actions</h2><table><thead><tr><th>Qui</th><th>Quoi</th><th>Pour quand</th></tr></thead><tbody><tr><td></td><td></td><td></td></tr></tbody></table>'
  },
  {
    id: 'equipement', title: 'Modèle — Fiche équipement ou serveur', copyTitle: 'Fiche équipement', description: 'Identité, réseau, sauvegarde et maintenance.',
    content: '<h2>Identité</h2><table><tbody><tr><th>Nom</th><td></td></tr><tr><th>Rôle</th><td></td></tr><tr><th>Marque et modèle</th><td></td></tr><tr><th>Numéro de série</th><td></td></tr><tr><th>Emplacement</th><td></td></tr></tbody></table>'
      + '<h2>Réseau</h2><p>Adresse IP, VLAN, nom DNS, ports ouverts.</p>'
      + '<h2>Accès</h2><p>Comment s’y connecter. Les mots de passe se trouvent dans le Coffre-fort, jamais ici.</p>'
      + '<h2>Sauvegarde</h2><p>Quoi, quand, où, et dernière restauration testée.</p>'
      + '<h2>Maintenance</h2><p>Garantie, dernières mises à jour, prochaine intervention.</p>'
  },
  {
    id: 'changement', title: 'Modèle — Demande de changement', copyTitle: 'Demande de changement', description: 'Justification, risques, tests et retour arrière.',
    content: '<h2>Description</h2><p>Le changement demandé.</p>'
      + '<h2>Justification</h2><p>Pourquoi il est nécessaire.</p>'
      + '<h2>Risques</h2><ul><li>Risque — probabilité — mesure</li></ul>'
      + '<h2>Plan de test</h2><ol><li>Test avant</li><li>Test après</li></ol>'
      + '<h2>Retour arrière</h2><p>Comment revenir à l’état précédent.</p>'
      + '<h2>Validation</h2><p>Qui valide et à quelle date.</p>'
  },
  {
    // Version 2: a yes/no troubleshooting tree, filled with a real example to adapt.
    id: 'depannage', title: 'Modèle — Arbre de dépannage', copyTitle: 'Dépannage : pas d’accès à Internet', description: 'Questions oui/non menant à la bonne action.',
    content: '<h2>Symptôme</h2><p>Ce que voit l’utilisateur, en une phrase. Exemple : pas d’accès à Internet.</p>'
      + '<h2>Arbre de dépannage</h2><p>Suivre les questions dans l’ordre ; chaque réponse mène à une action ou à la question suivante.</p>'
      + '<ol><li><strong>Les autres postes ont-ils Internet ?</strong><ul><li>Non → panne générale : vérifier la box ou le routeur, puis prévenir le fournisseur.</li><li>Oui → question 2.</li></ul></li>'
      + '<li><strong>Le poste a-t-il une adresse IP valide (pas 169.254.x.x) ?</strong><ul><li>Non → câble ou Wi-Fi : reconnecter, puis <code>ipconfig /renew</code>.</li><li>Oui → question 3.</li></ul></li>'
      + '<li><strong>Le poste joint-il la passerelle (<code>ping</code> de la passerelle) ?</strong><ul><li>Non → pare-feu ou réseau local : vérifier le port du switch et le VLAN.</li><li>Oui → question 4.</li></ul></li>'
      + '<li><strong>Les noms se résolvent-ils (<code>nslookup exemple.fr</code>) ?</strong><ul><li>Non → DNS : vérifier les serveurs DNS reçus, puis <code>ipconfig /flushdns</code>.</li><li>Oui → proxy, filtrage web ou navigateur : tester un autre navigateur.</li></ul></li></ol>'
      + '<h2>Si rien ne marche</h2><p>Qui appeler et quelles informations lui donner.</p>'
  }
];

function buildMemoTemplates(snapshot, stamp = new Date().toISOString()) {
  const {items = [], folders = [], settings = []} = snapshot;
  if (Number(settings.find(row => row.key === MEMO_TEMPLATES_SETTING)?.value) >= MEMO_TEMPLATES_VERSION) return {operations: []};
  const operations = [];
  const folder = folders.find(row => row.id === MEMO_TEMPLATES_FOLDER);
  // A folder the user deleted is not brought back.
  if (!folder) operations.push({action: 'put', store: 'folders', record: {id: MEMO_TEMPLATES_FOLDER, name: 'Modèles', section: 'library', parentId: null, createdAt: stamp, updatedAt: stamp}});
  if (!folder || (!folder.deletedAt && !folder.deleted)) {
    const taken = new Set(items.map(row => row.id));
    for (const template of MEMO_TEMPLATES) {
      const id = 'memo-template-' + template.id;
      if (taken.has(id) || items.some(row => row.memoTemplateId === template.id)) continue;
      operations.push({action: 'put', store: 'items', record: {
        id, type: 'memo', originalType: 'memo', documentType: 'memo', unifiedDocument: true, unifiedDocumentVersion: 2,
        title: template.title, description: template.description, folderId: MEMO_TEMPLATES_FOLDER, content: template.content,
        tags: ['Modèle'], facets: libraryFacets(), favorite: false, attachments: [], commandBlocks: [], createdAt: stamp, updatedAt: stamp,
        memoTemplateId: template.id, memoTemplateTitle: template.copyTitle, memoTemplateVersion: MEMO_TEMPLATES_VERSION
      }});
    }
  }
  operations.push({action: 'put', store: 'settings', record: {key: MEMO_TEMPLATES_SETTING, value: MEMO_TEMPLATES_VERSION}});
  return {operations};
}

;
/* js/data/memo-history.js */
'use strict';

// Previous versions of a memo, kept inside the memo itself: they are encrypted
// with it, follow its rights and travel with it. Bounded so that one memo
// cannot fill the shared workspace.
const MEMO_HISTORY_LIMIT = 10, MEMO_HISTORY_ENTRY_CHARS = 200000, MEMO_HISTORY_TOTAL_CHARS = 600000;
const MEMO_HISTORY_FIELDS = ['title', 'description', 'content', 'commandBlocks'];

// Every memo keeps its last MEMO_HISTORY_LIMIT versions; the length is not configurable.
function memoHistoryLimit() {
  return MEMO_HISTORY_LIMIT;
}

function memoVersion(item, stamp) {
  return {
    at: item.updatedAt || item.createdAt || stamp,
    title: String(item.title || ''),
    description: String(item.description || ''),
    content: String(item.content || ''),
    commandBlocks: Array.isArray(item.commandBlocks) ? structuredClone(item.commandBlocks) : []
  };
}

const memoHistoryValid = entry => entry && typeof entry === 'object' && typeof entry.at === 'string' && typeof entry.content === 'string' && typeof entry.title === 'string';

function memoChanged(previous, next) {
  return MEMO_HISTORY_FIELDS.some(field => JSON.stringify(previous[field] ?? (field === 'commandBlocks' ? [] : '')) !== JSON.stringify(next[field] ?? (field === 'commandBlocks' ? [] : '')));
}

// Returns `next` with the version of `previous` added in front of its history.
function withMemoHistory(previous, next, stamp = new Date().toISOString()) {
  const history = (Array.isArray(previous.history) ? previous.history : []).filter(memoHistoryValid);
  if (!memoChanged(previous, next)) return {...next, history};
  const entry = memoVersion(previous, stamp);
  let list = JSON.stringify(entry).length <= MEMO_HISTORY_ENTRY_CHARS ? [entry, ...history] : history;
  list = list.slice(0, memoHistoryLimit());
  while (list.length && JSON.stringify(list).length > MEMO_HISTORY_TOTAL_CHARS) list = list.slice(0, -1);
  return {...next, history: list};
}

// The chosen version becomes the current one; the current one goes to history.
function restoreMemoVersion(item, index, stamp = new Date().toISOString()) {
  const history = (Array.isArray(item.history) ? item.history : []).filter(memoHistoryValid);
  const version = history[index];
  if (!version) throw new Error('Cette version n’existe plus.');
  const next = {...item, title: version.title || item.title, description: version.description, content: version.content, commandBlocks: structuredClone(version.commandBlocks || []), updatedAt: stamp};
  const restored = withMemoHistory(item, next, stamp);
  // The restored entry itself is not kept twice.
  restored.history = restored.history.filter(entry => entry !== version && !(entry.at === version.at && entry.content === version.content && entry.title === version.title));
  return restored;
}

;
/* js/data/compliance.js */
'use strict';

// Compliance of a machine, computed from what its agent reports. Nothing is guessed: a check the agent could not
// read is "unknown" and is left out of the score; only confirmed results count.
const COMPLIANCE_GROUPS = [
  ['protection', 'Protection'],
  ['system', 'Système et mises à jour'],
  ['access', 'Accès et comptes']
];

// Systems where the agent can read each setting; elsewhere the check does not apply and is not shown.
const POSTURE_PLATFORMS = {secureBoot: ['win32', 'linux'], tpm: ['win32', 'linux'], pendingReboot: ['win32', 'linux'], autoLogon: ['win32', 'darwin'], guestEnabled: ['win32', 'darwin'], uacEnabled: ['win32'], rdpEnabled: ['win32'], smb1Enabled: ['win32'], cfaEnabled: ['win32'], usbStorageBlocked: ['win32'], sshRootLogin: ['linux']};

// End of security updates by Windows build, for Home/Pro and for Enterprise/Education (Microsoft lifecycle pages,
// read in December 2026). shortcut: fixed table, add each new release when Microsoft publishes its date.
/** @type {Array<[number, string, string, string]>} */
const WINDOWS_RELEASES = [
  [26200, 'Windows 11 25H2', '2027-10-12', '2028-10-10'],
  [26100, 'Windows 11 24H2', '2026-10-13', '2027-10-12'],
  [22631, 'Windows 11 23H2', '2025-11-11', '2026-11-10'],
  [22621, 'Windows 11 22H2', '2024-10-08', '2025-10-14'],
  [22000, 'Windows 11 21H2', '2023-10-10', '2024-10-08'],
  [19045, 'Windows 10 22H2', '2025-10-14', '2025-10-14'],
  [0, 'Windows 10 (ancienne version)', '2023-06-13', '2024-06-11']
];
function windowsSupport(caption, version) {
  const build = Number(String(version || '').split('.')[2]);
  if (!/windows/i.test(caption || '') || /server|ltsc|ltsb/i.test(caption) || !Number.isFinite(build)) return null;
  const release = WINDOWS_RELEASES.find(row => build >= row[0]);
  // A build newer than the table is a recent release or a preview: nothing to report.
  if (build > WINDOWS_RELEASES[0][0] + 99) return null;
  return {name: release[1], endsAt: Date.parse(/enterprise|entreprise|education|éducation/i.test(caption) ? release[3] : release[2])};
}

// Requirements differ by kind of machine: a lost laptop exposes its disk, a server is reached through RDP and nobody
// sits at its screen. The profile comes from the inventory (Windows Server, chassis, battery).
const COMPLIANCE_PROFILES = {
  server: {label: 'Serveur', weights: {diskEncryption: 2}, skip: ['screenLock', 'battery', 'rdp']},
  laptop: {label: 'Portable', weights: {diskEncryption: 5, screenLock: 2}, skip: []},
  desktop: {label: 'Poste fixe', weights: {}, skip: []}
};
function complianceProfile(inventory) {
  if (/server/i.test(inventory?.os || '')) return 'server';
  return inventory?.chassis === 'Portable' || inventory?.battery ? 'laptop' : 'desktop';
}

// context: {lastSeen} (ms) for the agent contact check, {vulnerabilities} (CERT-FR analysis of the installed software).
function evaluateCompliance(snapshot, now = Date.now(), context = {}) {
  const known = !!snapshot;
  const posture = snapshot?.posture || null;
  const inventory = snapshot?.inventory || null;
  const own = snapshot?.wolfguardAntivirus || null;
  const checks = [];
  const add = (id, group, label, weight, status, detail, advice = '', fix = null) => checks.push({id, group, label, weight, status, detail, advice, fix: fix && status !== 'pass' && status !== 'unknown' ? fix : null});
  const layer = (id, label, value, passText, failText, advice, weight = 3, fix = null) => {
    if (!known) return add(id, 'protection', label, weight, 'unknown', 'Aucun relevé récent.', 'Attends le prochain relevé du poste.');
    if (value === 'enabled') add(id, 'protection', label, weight, 'pass', passText);
    else if (value === 'disabled') add(id, 'protection', label, weight, 'fail', failText, advice, fix);
    else if (value === 'passive') add(id, 'protection', label, weight, 'warn', 'Géré par un antivirus tiers.', 'Vérifie que cet antivirus est à jour.');
    else add(id, 'protection', label, weight, 'unknown', 'Non confirmé par le poste.', 'Mets à jour l’agent ou attends le prochain relevé.');
  };
  layer('antivirus', 'Antivirus', snapshot?.antivirus, 'Un antivirus est actif.', 'Aucun antivirus actif.', 'Installe ou active l’antivirus.');
  layer('realtime', 'Protection en temps réel', snapshot?.realtime, 'La surveillance permanente est active.', 'La surveillance permanente est suspendue.', 'Réactive la surveillance.', 3, {action: 'av-resume', label: 'Réactiver', needs: 'av'});
  layer('signatures', 'Signatures à jour', snapshot?.signatures, 'Les signatures de menaces sont récentes.', 'Les signatures sont trop anciennes.', 'Lance une actualisation des signatures.', 2, {action: 'av-update', label: 'Actualiser', needs: 'av'});
  layer('firewall', 'Pare-feu', snapshot?.firewall, 'Le pare-feu est actif sur tous les profils.', 'Le pare-feu est désactivé.', 'Active le pare-feu ou applique la politique de protection.', 3, {action: 'enable-protection', label: 'Activer le pare-feu', needs: 'enforce'});
  if (snapshot?.platform === 'win32') {
    if (!own) add('engine', 'protection', 'Moteur WolfGuard', 2, 'unknown', known ? 'Agent trop ancien pour remonter le moteur.' : 'Aucun relevé récent.', 'Mets à jour l’agent.');
    else if (!own.installed) add('engine', 'protection', 'Moteur WolfGuard', 2, 'warn', 'Le moteur n’est pas installé.', 'Installe le moteur.', {action: 'av-install', label: 'Installer le moteur', needs: 'av'});
    else if (own.state === 'error') add('engine', 'protection', 'Moteur WolfGuard', 2, 'fail', 'Le moteur signale une erreur.', 'Consulte le journal de l’agent.');
    else if (!own.enabled) add('engine', 'protection', 'Moteur WolfGuard', 2, 'warn', 'La surveillance est suspendue.', 'Reprends la surveillance.', {action: 'av-resume', label: 'Reprendre', needs: 'av'});
    else add('engine', 'protection', 'Moteur WolfGuard', 2, 'pass', 'Le moteur est installé et surveille le poste.');
  }
  if (Number.isFinite(context.lastSeen) && context.lastSeen > 0) {
    const minutes = Math.max(0, Math.round((now - context.lastSeen) / 60000)), label = minutes < 60 ? minutes + ' min' : minutes < 2880 ? Math.round(minutes / 60) + ' h' : Math.round(minutes / 1440) + ' j';
    add('contact', 'protection', 'Agent joignable', 2, minutes <= 20 ? 'pass' : minutes <= 1440 ? 'warn' : 'fail', minutes <= 20 ? 'Dernier contact il y a ' + label + '.' : 'Aucun contact depuis ' + label + '.', minutes <= 20 ? '' : 'Vérifie que le poste est allumé et que l’agent tourne : un agent arrêté ne protège plus.');
  }
  if (snapshot?.platform === 'win32') {
    const mode = posture?.asrMode;
    if (!posture || mode === 'unknown' || !mode) add('asr', 'protection', 'Règles anti-ransomware Windows', 2, 'unknown', 'Windows Defender n’est pas l’antivirus actif, ou l’état n’est pas lisible.', 'Ces règles ne concernent que Defender.');
    else if (mode === 'block') add('asr', 'protection', 'Règles anti-ransomware Windows', 2, 'pass', 'Les règles de réduction de surface d’attaque bloquent.');
    else if (mode === 'audit') add('asr', 'protection', 'Règles anti-ransomware Windows', 2, 'warn', 'Les règles enregistrent sans bloquer (mode audit).');
    else add('asr', 'protection', 'Règles anti-ransomware Windows', 2, 'warn', 'Les règles anti-ransomware ne sont pas activées.');
  }
  if (known) {
    const threats = Number.isSafeInteger(snapshot.activeThreats) ? snapshot.activeThreats : 0;
    const detected = (own?.quarantine || []).filter(row => row.status === 'detected').length;
    if (threats > 0 || detected > 0) add('threats', 'protection', 'Menaces actives', 4, 'fail', (threats || detected) + ' menace(s) non traitée(s).', 'Ouvre le journal puis la quarantaine.');
    else add('threats', 'protection', 'Menaces actives', 4, 'pass', 'Aucune menace active signalée.');
  }

  const yes = (id, group, label, weight, field, {good, passText, failText, advice, bad = 'fail', fix = null}) => {
    if (snapshot?.platform && POSTURE_PLATFORMS[field] && !POSTURE_PLATFORMS[field].includes(snapshot.platform)) return;
    const value = posture?.[field];
    if (value === 'unknown' || !posture) return add(id, group, label, weight, 'unknown', 'Non remonté par ce poste.', 'L’agent doit avoir des droits suffisants ou être mis à jour.');
    add(id, group, label, weight, value === good ? 'pass' : bad, value === good ? passText : failText, value === good ? '' : advice, fix);
  };
  yes('diskEncryption', 'system', 'Chiffrement du disque', 3, 'diskEncryption', {good: 'yes', passText: 'Le disque système est chiffré.', failText: 'Le disque système n’est pas chiffré.', advice: 'Active BitLocker, FileVault ou LUKS.', fix: {action: 'fix-bitlocker', label: 'Activer BitLocker', needs: 'remediation', warning: 'Le chiffrement démarre. La clé de récupération est enregistrée dans la fiche du poste.'}});
  yes('secureBoot', 'system', 'Démarrage sécurisé', 2, 'secureBoot', {good: 'yes', passText: 'Secure Boot est actif.', failText: 'Secure Boot est désactivé.', advice: 'Active Secure Boot dans le firmware.', bad: 'warn'});
  yes('tpm', 'system', 'Puce TPM', 1, 'tpm', {good: 'yes', passText: 'Une puce TPM est active.', failText: 'Aucune puce TPM active.', advice: 'Active le TPM dans le firmware.', bad: 'warn'});
  yes('autoUpdates', 'system', 'Mises à jour automatiques', 2, 'autoUpdates', {good: 'yes', passText: 'Les mises à jour automatiques sont actives.', failText: 'Les mises à jour automatiques sont désactivées.', advice: 'Réactive les mises à jour automatiques.', bad: 'warn'});
  yes('pendingReboot', 'system', 'Redémarrage en attente', 1, 'pendingReboot', {good: 'no', passText: 'Aucun redémarrage en attente.', failText: 'Un redémarrage est en attente.', advice: 'Redémarre le poste pour finir les mises à jour.', bad: 'warn'});
  if (!posture || !posture.lastUpdateAt) add('updates', 'system', 'Dernière mise à jour installée', 3, 'unknown', 'Date non remontée.', 'L’agent n’a pas pu lire l’historique des mises à jour.');
  else {
    const days = Math.floor((now - posture.lastUpdateAt) / 86400000);
    add('updates', 'system', 'Dernière mise à jour installée', 3, days <= 45 ? 'pass' : days <= 90 ? 'warn' : 'fail', 'Il y a ' + Math.max(0, days) + ' jour' + (days > 1 ? 's' : '') + '.', days <= 45 ? '' : 'Installe les mises à jour du système.');
  }
  if (inventory?.bootTime && Number.isFinite(Date.parse(inventory.bootTime))) {
    const days = Math.floor((now - Date.parse(inventory.bootTime)) / 86400000);
    add('uptime', 'system', 'Dernier redémarrage', 1, days <= 30 ? 'pass' : 'warn', days < 1 ? 'Redémarré aujourd’hui.' : 'Il y a ' + days + ' jour' + (days > 1 ? 's' : '') + '.', days <= 30 ? '' : 'Redémarre le poste régulièrement.');
  }
  const vulnerabilities = context.vulnerabilities;
  if (vulnerabilities && vulnerabilities.available && Array.isArray(vulnerabilities.findings)) {
    const matching = vulnerabilities.findings.filter(item => item.applicability === 'version-in-range').length;
    add('vulns', 'system', 'Logiciels vulnérables (CERT-FR)', 3, matching === 0 ? 'pass' : matching <= 2 ? 'warn' : 'fail', matching === 0 ? 'Aucun avis ne correspond aux versions installées.' : matching + ' avis correspondent aux versions installées.', matching === 0 ? '' : 'Mets à jour les logiciels concernés.');
  } else add('vulns', 'system', 'Logiciels vulnérables (CERT-FR)', 3, 'unknown', 'Analyse non disponible : inventaire absent ou pas encore consulté.', 'L’analyse démarre dès que l’inventaire est reçu.');
  const support = windowsSupport(inventory?.os, inventory?.osVersion);
  if (support) {
    const days = Math.floor((support.endsAt - now) / 86400000), end = new Date(support.endsAt).toLocaleDateString('fr-FR');
    add('osSupport', 'system', 'Support de Windows', 3, days < 0 ? 'fail' : days < 90 ? 'warn' : 'pass', support.name + (days < 0 ? ' : plus de correctifs de sécurité depuis le ' + end + '.' : ' : correctifs jusqu’au ' + end + '.'), days < 90 ? 'Installe la version suivante de Windows (Paramètres > Windows Update).' : '');
  }
  // A disk Windows calls unhealthy, or one that used 90 % of its rated endurance (SMART wear).
  const failing = (inventory?.physicalDisks || []).filter(disk => (disk.health && !/^(healthy|ok)$/i.test(disk.health)) || disk.wear >= 90);
  if ((inventory?.physicalDisks || []).some(disk => disk.health)) add('diskHealth', 'system', 'Santé des disques', 3, failing.length ? 'fail' : 'pass', failing.length ? failing.map(disk => disk.name + ' : ' + (disk.wear >= 90 ? 'usure ' + disk.wear + ' %' : disk.health)).join(', ') : 'Windows ne signale aucun disque défaillant.', failing.length ? 'Sauvegarde ce poste puis remplace le disque.' : '');
  const battery = inventory?.battery?.health;
  if (battery >= 0) add('battery', 'system', 'Usure de la batterie', 1, battery >= 60 ? 'pass' : 'warn', 'Capacité : ' + battery + ' % de l’origine.', battery >= 60 ? '' : 'Prévois le remplacement de la batterie : l’autonomie a fortement baissé.');
  const drives = (inventory?.drives || []).filter(row => row.size > 0);
  if (drives.length) {
    const worst = drives.reduce((a, b) => (b.free / b.size < a.free / a.size ? b : a));
    const ratio = worst.free / worst.size;
    add('diskSpace', 'system', 'Espace disque libre', 1, ratio >= 0.1 ? 'pass' : ratio >= 0.05 ? 'warn' : 'fail', Math.round(ratio * 100) + ' % libre sur ' + worst.name + '.', ratio >= 0.1 ? '' : 'Libère de l’espace sur ce disque.');
  }

  yes('uac', 'access', 'Contrôle de compte utilisateur (UAC)', 2, 'uacEnabled', {good: 'yes', passText: 'L’UAC est actif.', failText: 'L’UAC est désactivé.', advice: 'Réactive l’UAC.'});
  yes('rdp', 'access', 'Bureau à distance Windows (RDP)', 2, 'rdpEnabled', {good: 'no', passText: 'Le RDP est désactivé.', failText: 'Le RDP est activé.', advice: 'Désactive le RDP s’il n’est pas indispensable.', bad: 'warn', fix: {action: 'fix-rdp', label: 'Désactiver le RDP', needs: 'remediation', warning: 'Les connexions RDP vers ce poste seront refusées.'}});
  yes('autoLogon', 'access', 'Ouverture de session automatique', 2, 'autoLogon', {good: 'no', passText: 'Aucune ouverture de session automatique.', failText: 'Une session s’ouvre sans mot de passe.', advice: 'Désactive l’ouverture automatique de session.', fix: {action: 'fix-autologon', label: 'Désactiver', needs: 'remediation', warning: 'Le poste demandera un mot de passe au démarrage.'}});
  yes('guest', 'access', 'Compte invité', 1, 'guestEnabled', {good: 'no', passText: 'Le compte invité est désactivé.', failText: 'Le compte invité est activé.', advice: 'Désactive le compte invité.', bad: 'warn', fix: {action: 'fix-guest', label: 'Désactiver', needs: 'remediation'}});
  yes('cfa', 'protection', 'Dossiers protégés (Defender)', 1, 'cfaEnabled', {good: 'yes', passText: 'Seuls les logiciels reconnus peuvent modifier les documents.', failText: 'Un rançongiciel peut chiffrer Documents, Images et Bureau.', advice: 'Active l’accès contrôlé aux dossiers de Windows Defender.', bad: 'warn', fix: {action: 'fix-cfa-on', label: 'Activer', needs: 'remediation', warning: 'Un logiciel ancien peut être bloqué en enregistrant dans Documents : il s’autorise depuis Sécurité Windows.'}});
  // A choice, not a fault: weight 0, so it never lowers the score.
  yes('usb', 'access', 'Clés et disques USB', 0, 'usbStorageBlocked', {good: 'yes', passText: 'Les clés et disques USB sont refusés.', failText: 'Les clés et disques USB sont autorisés.', advice: 'Bloque-les si ce poste ne doit pas en recevoir.', bad: 'warn', fix: {action: 'fix-usb-block', label: 'Bloquer les clés USB', needs: 'remediation', warning: 'Les clés et disques USB seront refusés dès leur prochain branchement. Clavier et souris restent utilisables.'}});
  yes('smb1', 'access', 'Protocole SMBv1', 2, 'smb1Enabled', {good: 'no', passText: 'SMBv1 est désactivé.', failText: 'SMBv1, protocole obsolète, est activé.', advice: 'Désactive SMBv1.', fix: {action: 'fix-smb1', label: 'Désactiver SMBv1', needs: 'remediation', warning: 'Les très anciens appareils qui utilisent SMBv1 ne pourront plus se connecter.'}});
  yes('sshRoot', 'access', 'Connexion SSH en root', 2, 'sshRootLogin', {good: 'no', passText: 'Le root ne peut pas se connecter en SSH.', failText: 'Le root peut se connecter en SSH.', advice: 'Mets PermitRootLogin à no.'});
  if (!posture || posture.localAdmins < 0) add('admins', 'access', 'Administrateurs locaux', 1, 'unknown', 'Non remonté par ce poste.');
  else add('admins', 'access', 'Administrateurs locaux', 1, posture.localAdmins <= 3 ? 'pass' : 'warn', posture.localAdmins + ' compte(s) administrateur.', posture.localAdmins <= 3 ? '' : 'Réduis le nombre d’administrateurs locaux.');
  if (posture && posture.screenLockSeconds > 0) add('screenLock', 'access', 'Verrouillage automatique', 1, posture.screenLockSeconds <= 900 ? 'pass' : 'warn', 'Après ' + Math.round(posture.screenLockSeconds / 60) + ' min.', posture.screenLockSeconds <= 900 ? '' : 'Réduis le délai à 15 minutes.');

  const profile = complianceProfile(inventory), rules = COMPLIANCE_PROFILES[profile];
  for (let i = checks.length - 1; i >= 0; i--) {
    if (rules.skip.includes(checks[i].id)) checks.splice(i, 1);
    else if (rules.weights[checks[i].id]) checks[i].weight = rules.weights[checks[i].id];
  }
  const counted = checks.filter(check => check.status !== 'unknown');
  const total = counted.reduce((sum, check) => sum + check.weight, 0);
  const earned = counted.reduce((sum, check) => sum + check.weight * (check.status === 'pass' ? 1 : check.status === 'warn' ? 0.5 : 0), 0);
  const score = total ? Math.round((earned / total) * 100) : null;
  return {
    profile,
    profileLabel: rules.label,
    score,
    grade: score === null ? 'unknown' : score >= 85 ? 'good' : score >= 60 ? 'fair' : 'poor',
    checked: counted.length,
    total: checks.length,
    counts: {pass: checks.filter(c => c.status === 'pass').length, warn: checks.filter(c => c.status === 'warn').length, fail: checks.filter(c => c.status === 'fail').length, unknown: checks.length - counted.length},
    checks
  };
}

;
/* js/data/memo-export.js */
'use strict';

// Memo <-> Markdown / plain text, in the browser only. A memo's content is limited HTML (headings, paragraphs,
// lists, bold, italic, code, links, tables); everything else is reduced to its text. Nothing here is sent anywhere.
const MEMO_SAFE_LINK = /^(https?:|mailto:)/i;

function memoEscapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ---- Markdown -> HTML (headings, lists, code blocks, quotes, bold, italic, inline code, links, rules, paragraphs)
function memoInlineMarkdown(text) {
  let html = memoEscapeHtml(text);
  const codes = [];
  html = html.replace(/`([^`\n]+)`/g, (_m, code) => '\u0000' + (codes.push('<code>' + code + '</code>') - 1) + '\u0000');
  html = html.replace(/\*\*([^*\n]+)\*\*|__([^_\n]+)__/g, (_m, a, b) => '<strong>' + (a || b) + '</strong>');
  html = html.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)|(^|[^_\w])_([^_\n]+)_(?!_)/g, (_m, p1, a, p2, b) => (p1 || p2 || '') + '<em>' + (a || b) + '</em>');
  html = html.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_m, label, href) => {
    const clean = href.replace(/&amp;/g, '&');
    return MEMO_SAFE_LINK.test(clean) ? '<a href="' + memoEscapeHtml(clean) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>' : label;
  });
  return html.replace(/\u0000(\d+)\u0000/g, (_m, index) => codes[Number(index)]);
}

function markdownToHtml(source) {
  const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let paragraph = [], list = null, quote = [], code = null;
  const flushParagraph = () => { if (paragraph.length) out.push('<p>' + paragraph.map(memoInlineMarkdown).join('<br>') + '</p>'); paragraph = []; };
  const flushList = () => { if (list) out.push('<' + list.tag + '>' + list.items.map(item => '<li>' + memoInlineMarkdown(item) + '</li>').join('') + '</' + list.tag + '>'); list = null; };
  const flushQuote = () => { if (quote.length) out.push('<blockquote>' + quote.map(memoInlineMarkdown).join('<br>') + '</blockquote>'); quote = []; };
  const flushAll = () => { flushParagraph(); flushList(); flushQuote(); };
  for (const line of lines) {
    if (code) {
      if (/^```/.test(line)) { out.push('<pre><code>' + memoEscapeHtml(code.join('\n')) + '</code></pre>'); code = null; } else code.push(line);
      continue;
    }
    if (/^```/.test(line)) { flushAll(); code = []; continue; }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) { flushAll(); out.push('<h' + heading[1].length + '>' + memoInlineMarkdown(heading[2].trim()) + '</h' + heading[1].length + '>'); continue; }
    if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(line)) { flushAll(); out.push('<hr>'); continue; }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line), numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (bullet || numbered) {
      flushParagraph(); flushQuote();
      const tag = bullet ? 'ul' : 'ol';
      if (!list || list.tag !== tag) { flushList(); list = {tag, items: []}; }
      list.items.push((bullet || numbered)[1]);
      continue;
    }
    const quoted = /^>\s?(.*)$/.exec(line);
    if (quoted) { flushParagraph(); flushList(); quote.push(quoted[1]); continue; }
    if (!line.trim()) { flushAll(); continue; }
    flushList(); flushQuote();
    paragraph.push(line.trim());
  }
  if (code) out.push('<pre><code>' + memoEscapeHtml(code.join('\n')) + '</code></pre>');
  flushAll();
  return out.join('\n');
}

// Title of an imported file: its first heading, else its file name without extension.
function memoTitleFromMarkdown(source, fileName = '') {
  const heading = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/m.exec(String(source || ''));
  const base = String(fileName || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  return (heading ? heading[1] : base || 'Fiche importée').replace(/[*_`[\]]/g, '').trim().slice(0, 200) || 'Fiche importée';
}

// ---- HTML -> blocks (needs a DOM) -> Markdown / PDF content
function memoInlineText(node) {
  let text = '';
  for (const child of node.childNodes) {
    if (child.nodeType === 3) { text += child.nodeValue.replace(/\s+/g, ' '); continue; }
    if (child.nodeType !== 1) continue;
    const tag = child.tagName.toLowerCase(), inner = memoInlineText(child);
    if (tag === 'br') text += '\n';
    else if (tag === 'strong' || tag === 'b') text += inner.trim() ? '**' + inner.trim() + '**' : inner;
    else if (tag === 'em' || tag === 'i') text += inner.trim() ? '*' + inner.trim() + '*' : inner;
    else if (tag === 'code') text += inner.trim() ? '`' + inner.trim() + '`' : inner;
    else if (tag === 'a') text += MEMO_SAFE_LINK.test(child.getAttribute('href') || '') && inner.trim() ? '[' + inner.trim() + '](' + child.getAttribute('href') + ')' : inner;
    else if (tag === 'img') text += /^https?:/i.test(child.getAttribute('src') || '') ? '![' + (child.getAttribute('alt') || '') + '](' + child.getAttribute('src') + ')' : '[image]';
    else if (['script', 'style', 'template', 'iframe', 'object'].includes(tag)) continue;
    else text += inner;
  }
  return text;
}

function htmlToMemoBlocks(html) {
  const doc = new DOMParser().parseFromString('<body>' + String(html || '') + '</body>', 'text/html');
  const blocks = [];
  const pushText = (type, text, extra = {}) => { const value = text.replace(/[ \t]+\n/g, '\n').replace(/^\s+|\s+$/g, ''); if (value) blocks.push({type, text: value, ...extra}); };
  const walk = (parent, depth = 0) => {
    let loose = '';
    const flush = () => { pushText('p', loose); loose = ''; };
    for (const node of parent.childNodes) {
      if (node.nodeType === 3) { loose += node.nodeValue.replace(/\s+/g, ' '); continue; }
      if (node.nodeType !== 1) continue;
      const tag = node.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) { flush(); pushText('h', memoInlineText(node), {level: Number(tag[1])}); }
      else if (tag === 'p' || tag === 'div') { flush(); if (node.querySelector('p,div,ul,ol,table,pre,h1,h2,h3,h4,h5,h6,blockquote')) walk(node, depth); else pushText('p', memoInlineText(node)); }
      else if (tag === 'pre') { flush(); const value = node.textContent.replace(/\s+$/g, ''); if (value.trim()) blocks.push({type: 'code', text: value}); }
      else if (tag === 'ul' || tag === 'ol') {
        flush();
        let number = 0;
        for (const item of node.children) {
          if (item.tagName.toLowerCase() !== 'li') continue;
          number++;
          const clone = item.cloneNode(true);
          const nested = [...clone.querySelectorAll(':scope > ul, :scope > ol')];
          nested.forEach(n => n.remove());
          pushText('li', memoInlineText(clone), {ordered: tag === 'ol', number, depth});
          for (const sub of nested) walk({childNodes: [sub]}, depth + 1);
        }
      } else if (tag === 'blockquote') { flush(); pushText('quote', memoInlineText(node)); }
      else if (tag === 'table') {
        flush();
        const rows = [...node.querySelectorAll('tr')].map(row => [...row.children].map(cell => memoInlineText(cell).replace(/\s+/g, ' ').trim()));
        if (rows.length) blocks.push({type: 'table', rows});
      } else if (tag === 'hr') { flush(); blocks.push({type: 'rule'}); }
      else if (tag === 'br') loose += '\n';
      else if (['script', 'style', 'template', 'iframe', 'object'].includes(tag)) continue;
      else loose += memoInlineText({childNodes: [node]});
    }
    flush();
  };
  walk(doc.body);
  return blocks;
}

function memoBlocksToMarkdown(blocks, title = '') {
  const out = title ? ['# ' + title, ''] : [];
  let previous = '';
  for (const block of blocks) {
    // A blank line closes every list.
    if (previous === 'li' && block.type !== 'li') out.push('');
    previous = block.type;
    if (block.type === 'h') out.push('#'.repeat(Math.min(6, block.level + (title ? 1 : 0))) + ' ' + block.text.replace(/\n/g, ' '), '');
    else if (block.type === 'p') out.push(block.text.replace(/\n/g, '  \n'), '');
    else if (block.type === 'li') out.push('  '.repeat(block.depth || 0) + (block.ordered ? block.number + '. ' : '- ') + block.text.replace(/\n/g, ' '));
    else if (block.type === 'quote') out.push(block.text.split('\n').map(line => '> ' + line).join('\n'), '');
    else if (block.type === 'code') out.push('```', block.text, '```', '');
    else if (block.type === 'rule') out.push('---', '');
    else if (block.type === 'table') {
      const width = Math.max(...block.rows.map(row => row.length));
      const line = row => '| ' + Array.from({length: width}, (_, i) => String(row[i] || '').replace(/\|/g, '\\|')).join(' | ') + ' |';
      out.push(line(block.rows[0]), '| ' + Array.from({length: width}, () => '---').join(' | ') + ' |', ...block.rows.slice(1).map(line), '');
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

function memoBlocksToPdf(blocks, title, generated) {
  const plain = text => text.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
  const content = [{text: title, fontSize: 20, bold: true, margin: [0, 0, 0, 10]}];
  for (const block of blocks) {
    if (block.type === 'h') content.push({text: plain(block.text), fontSize: [18, 15, 13, 12, 11, 11][block.level - 1] || 12, bold: true, margin: [0, 10, 0, 4], tocItem: block.level <= 2});
    else if (block.type === 'p') content.push({text: plain(block.text), margin: [0, 0, 0, 6]});
    else if (block.type === 'li') content.push({text: (block.ordered ? block.number + '. ' : '• ') + plain(block.text), margin: [12 + (block.depth || 0) * 14, 0, 0, 2]});
    else if (block.type === 'quote') content.push({text: plain(block.text), italics: true, color: '#555', margin: [14, 2, 0, 6]});
    else if (block.type === 'code') content.push({text: block.text, font: 'Roboto', fontSize: 8.5, background: '#eef1f5', margin: [0, 2, 0, 8], preserveLeadingSpaces: true});
    else if (block.type === 'table') content.push({table: {headerRows: 1, body: block.rows.map(row => row.map(cell => ({text: plain(cell), fontSize: 9})))}, layout: 'lightHorizontalLines', margin: [0, 4, 0, 10]});
  }
  // A table of contents only pays off once the note has a few sections.
  if (blocks.filter(block => block.type === 'h' && block.level <= 2).length >= 4) content.splice(1, 0, {toc: {title: {text: 'Sommaire', fontSize: 11, bold: true}, numberStyle: {fontSize: 9}}, margin: [0, 0, 0, 8]});
  return {
    pageSize: 'A4', pageMargins: [48, 56, 48, 48], compress: true,
    info: {title, author: 'WolfGuard', creator: 'WolfGuard'},
    defaultStyle: {font: 'Roboto', fontSize: 10, color: '#152638'},
    footer: (page, total) => ({margin: [48, 12, 48, 0], columns: [{text: generated, fontSize: 7, color: '#5c6c7c'}, {text: page + ' / ' + total, fontSize: 7, color: '#5c6c7c', alignment: 'right'}]}),
    content
  };
}

;
/* js/data/workspace-weight.js */
'use strict';

// What the shared workspace weighs, by kind of content, computed from the decrypted data in the browser.
// Nothing leaves the page: the server never sees this breakdown. Sizes are in characters of the saved
// JSON, which is within a few percent of the bytes (accented letters count once here, twice on the wire).
const WEIGHT_IMAGE = /data:[a-z]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi;

function weightSize(value) {
  const text = JSON.stringify(value);
  return text ? text.length : 0;
}

function weightImages(value) {
  let total = 0;
  for (const match of String(value || '').matchAll(WEIGHT_IMAGE)) total += match[0].length;
  return total;
}

function workspaceWeight({items = [], folders = [], activity = [], settings = []} = {}, topCount = 10) {
  const categories = {text: 0, images: 0, history: 0, vault: 0, activity: weightSize(activity), folders: weightSize(folders), settings: weightSize(settings)};
  const rows = [];
  for (const item of items) {
    if (item.deletedAt && item.type !== 'vault' && !item.content) continue;
    const total = weightSize(item);
    const history = Array.isArray(item.history) ? weightSize(item.history) : 0;
    const images = item.type === 'vault' ? 0 : weightImages(item.content);
    if (item.type === 'vault') categories.vault += total - history;
    else {
      categories.images += images;
      categories.text += Math.max(0, total - history - images);
    }
    categories.history += history;
    rows.push({id: item.id, title: String(item.title || 'Sans titre'), type: item.type || 'memo', bytes: total, history, images, versions: Array.isArray(item.history) ? item.history.length : 0});
  }
  const total = Object.values(categories).reduce((sum, value) => sum + value, 0);
  rows.sort((a, b) => b.bytes - a.bytes);
  return {
    total,
    items: rows.length,
    categories: [
      {id: 'text', label: 'Texte des fiches', bytes: categories.text},
      {id: 'images', label: 'Images intégrées aux fiches', bytes: categories.images},
      {id: 'history', label: 'Historique des versions', bytes: categories.history, hint: 'Peut être vidé'},
      {id: 'vault', label: 'Coffre-fort (secrets)', bytes: categories.vault},
      {id: 'activity', label: 'Journal d’activité', bytes: categories.activity},
      {id: 'folders', label: 'Dossiers', bytes: categories.folders},
      {id: 'settings', label: 'Réglages', bytes: categories.settings}
    ].sort((a, b) => b.bytes - a.bytes),
    top: rows.slice(0, topCount)
  };
}

function formatWeight(bytes) {
  return bytes >= 1048576
    ? (bytes / 1048576).toLocaleString('fr-FR', {maximumFractionDigits: 1}) + ' Mo'
    : Math.max(1, Math.round(bytes / 1024)).toLocaleString('fr-FR') + ' Ko';
}

;
/* js/data/library-migration.js */
'use strict';

// Shared by the application and the SQLite maintenance command. Planning never writes.
function buildUnifiedLibraryMigration(snapshot, stamp = now()) {
  const {
    items = [], folders = [], settings = []
  } = snapshot;
  const candidates = folders.filter(folder => !isDeleted(folder) && LIBRARY_SECTIONS.includes(folder.section));
  const byId = new Map(candidates.map(folder => [folder.id, folder]));
  const paths = new Map();
  const aliases = new Map();
  const canonical = new Map();
  const operations = [];
  const summary = {
    normalizedItems: 0,
    updatedFolders: 0,
    mergedFolders: 0,
    movedItems: 0
  };

  function folderPath(folder, seen = new Set()) {
    if (paths.has(folder.id)) return paths.get(folder.id);
    if (seen.has(folder.id)) throw new Error('Cycle dans les dossiers : migration annulée.');
    seen.add(folder.id);
    const parent = byId.get(folder.parentId);
    const name = String(folder.name).normalize('NFKC').trim().toLocaleLowerCase('fr');
    const path = (parent ? folderPath(parent, seen) : '') + '/' + JSON.stringify(name);
    paths.set(folder.id, path);
    return path;
  }

  // Preserve existing library IDs when several legacy sections contain the same path.
  candidates.sort((a, b) => Number(b.section === 'library') - Number(a.section === 'library') || a.id.localeCompare(b.id));
  for (const folder of candidates) {
    const path = folderPath(folder);
    if (!canonical.has(path)) canonical.set(path, folder.id);
    aliases.set(folder.id, canonical.get(path));
  }

  for (const folder of candidates) {
    const target = aliases.get(folder.id);
    const parent = aliases.get(folder.parentId) || folder.parentId || null;
    const normalized = {
      ...folder,
      section: 'library',
      parentId: parent === target ? null : parent,
      ...(target !== folder.id ? {
        deletedAt: stamp,
        mergedInto: target
      } : {})
    };
    if (JSON.stringify(folder) === JSON.stringify(normalized)) continue;
    operations.push({
      action: 'put',
      store: 'folders',
      record: normalized
    });
    summary.updatedFolders++;
    if (target !== folder.id) summary.mergedFolders++;
  }

  if (summary.updatedFolders && !settings.some(record => record.key === 'unified-library-original-folders-v1')) {
    operations.unshift({
      action: 'put',
      store: 'settings',
      record: {
        key: 'unified-library-original-folders-v1',
        value: {
          at: stamp,
          folders: candidates,
          itemFolders: items.map(item => ({
            id: item.id,
            folderId: item.folderId || null
          }))
        }
      }
    });
  }

  for (const item of items) {
    let normalized = normalizeLibraryItem(item);
    if (normalized !== item) summary.normalizedItems++;
    const target = aliases.get(item.folderId);
    if (target && target !== item.folderId) {
      normalized = {
        ...normalized,
        folderId: target
      };
      summary.movedItems++;
    }
    if (normalized !== item) operations.push({
      action: 'put',
      store: 'items',
      record: normalized
    });
  }

  return {
    operations,
    summary
  };
}

let libraryMigration = null;
async function ensureUnifiedLibrary() {
  if (libraryMigration) return libraryMigration;

  libraryMigration = (async () => {
    const migrationDatabase=db,migrationKey=state.vaultKey;
    const [items, folders, settings, activity] = await Promise.all([all('items'), all('folders'), all('settings'), all('activity')]);
    const source = {
      items,
      folders,
      settings,
      activity
    };
    const unified=buildUnifiedLibraryMigration(source);
    const normalized={};
    for(const store of ['items','folders','settings','activity']){
      const field=store==='settings'?'key':'id',records=new Map(source[store].map(record=>[record[field],record]));
      for(const operation of unified.operations)if(operation.store===store)records.set(operation.record[field],operation.record);
      normalized[store]=[...records.values()];
    }
    const cleanupOperations=[];
    for(const buildCleanup of [buildMemoMailCleanup,buildMemoFormCleanup]){
      const cleanup=buildCleanup(normalized);cleanupOperations.push(...cleanup.operations);
      for(const operation of cleanup.operations){
        const field=operation.store==='settings'?'key':'id',rows=normalized[operation.store],index=rows.findIndex(row=>row[field]===(operation.record?.[field]||operation.id));
        if(operation.action==='delete'){if(index>=0)rows.splice(index,1);}
        else if(index>=0)rows[index]=operation.record;
        else rows.push(operation.record);
      }
    }
    const organization=buildMemoFolderOrganization(normalized);
    for(const operation of organization.operations) {
      const field=operation.store==='settings'?'key':'id',rows=normalized[operation.store],index=rows.findIndex(row=>row[field]===operation.record[field]);
      if(index>=0)rows[index]=operation.record;else rows.push(operation.record);
    }
    const technology=buildProcedureTechnologyOrganization(normalized);
    for(const operation of technology.operations) {
      const field=operation.store==='settings'?'key':'id',rows=normalized[operation.store],index=rows.findIndex(row=>row[field]===operation.record[field]);
      if(index>=0)rows[index]=operation.record;else rows.push(operation.record);
    }
    const consolidation=buildLibraryConsolidation(normalized);
    for(const operation of consolidation.operations) {
      const field=operation.store==='settings'?'key':'id',rows=normalized[operation.store],index=rows.findIndex(row=>row[field]===operation.record[field]);
      if(index>=0)rows[index]=operation.record;else rows.push(operation.record);
    }
    const referenceVersion=Number(normalized.settings.find(row=>row.key===MEMO_REFERENCES_SETTING)?.value)||0;
    const references=referenceVersion>=MEMO_REFERENCES_VERSION?{operations:[]}:buildMemoReferences(normalized,referenceVersion<1?await loadProtocolReference():null);
    for(const operation of references.operations) {
      const field=operation.store==='settings'?'key':'id',rows=normalized[operation.store],index=rows.findIndex(row=>row[field]===operation.record[field]);
      if(index>=0)rows[index]=operation.record;else rows.push(operation.record);
    }
    const citations=buildMemoCitationCleanup(normalized);
    for(const operation of citations.operations) {
      const field=operation.store==='settings'?'key':'id',rows=normalized[operation.store],index=rows.findIndex(row=>row[field]===operation.record[field]);
      if(index>=0)rows[index]=operation.record;else rows.push(operation.record);
    }
    // The Age of Empires guides (60 KB) are loaded only for a workspace that has not received them yet.
    const aoe4Done=Number(normalized.settings?.find(row=>row.key==='aoe4-civilizations-guide-version')?.value)>=1;
    if(!aoe4Done&&typeof buildAOE4Civilizations!=='function')await loadAppScript('js/data/aoe4-civilizations.js');
    const aoe4=aoe4Done?{operations:[]}:buildAOE4Civilizations(normalized),templates=buildMemoTemplates(normalized);
    if(db!==migrationDatabase||state.vaultKey!==migrationKey)throw new Error('Session modifiée pendant la préparation des référentiels.');
    const operations=[...unified.operations,...cleanupOperations,...organization.operations,...technology.operations,...consolidation.operations,...references.operations,...citations.operations,...aoe4.operations,...templates.operations];
    if (!operations.length) return;
    if (db?.native) {
      await db.batch(operations);
      return;
    }

    await new Promise((resolve, reject) => {
      const transaction = db.transaction(['items', 'folders', 'settings', 'activity'], 'readwrite');
      for (const operation of operations) {
        if(operation.action==='delete')transaction.objectStore(operation.store).delete(operation.id);
        else transaction.objectStore(operation.store).put(operation.record);
      }
      transaction.oncomplete = () => {
        resetSettingsCache();
        window.workspaceSearch?.invalidate();
        schedulePortableSave();
        resolve();
      };
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => reject(transaction.error);
    });
  })();

  try {
    await libraryMigration;
  } finally {
    libraryMigration = null;
  }
}

;
/* js/ui/shared-icons.js */
'use strict';

const PROTOCOL_ICONS = {
  search: '<svg class="lucide lucide-search" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>',
  reference: '<svg class="lucide lucide-book-open" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 7v14"/><path d="M3 18a1 1 0 0 0 1 1h3a5 5 0 0 1 5 2 5 5 0 0 1 5-2h3a1 1 0 0 0 1-1V4a1 1 0 0 0-1-1h-3a5 5 0 0 0-5 2 5 5 0 0 0-5-2H4a1 1 0 0 0-1 1z"/></svg>',
  check: '<svg class="lucide lucide-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m20 6-11 11-5-5"/></svg>',
  back: '<svg class="lucide lucide-arrow-left" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 19-7-7 7-7"/><path d="M5 12h14"/></svg>',
  open: '<svg class="lucide lucide-arrow-right" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>',
  plus: '<svg class="lucide lucide-plus" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>',
  folder: '<svg class="lucide lucide-folder" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8L10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2Z"/></svg>',
  clear: '<svg class="lucide lucide-x" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m18 6-12 12"/><path d="m6 6 12 12"/></svg>'
};

;
/* js/ui/helpers.js */
'use strict';

function workspaceRootFolder(section = state.section) {
  return section === 'vault' ? window.WolfGuardAccess?.personalVaultHome()?.id || null : null;
}

// Keep the account container in storage, but expose only its contents in the UI.
function workspaceDisplayFolders(folders, section = state.section) {
  const scoped = folders.filter(folder => folder.section === section);
  const root = workspaceRootFolder(section);
  if (!root) return scoped;
  const children = new Map();
  for (const folder of scoped) {
    if (!children.has(folder.parentId)) children.set(folder.parentId, []);
    children.get(folder.parentId).push(folder.id);
  }
  const visible = new Set([root]), pending = [root];
  while (pending.length) for (const id of children.get(pending.pop()) || []) {
    if (!visible.has(id)) { visible.add(id); pending.push(id); }
  }
  return scoped.filter(folder => folder.id !== root && visible.has(folder.id));
}

// Real opening times on this device (milliseconds, last 20 of each): 'boot' until the code screen, 'unlock' from the code to the workspace.
function recordOpenTime(kind, ms) {
  try {
    const times = JSON.parse(localStorage.getItem('wg-open-times') || '{}');
    times[kind] = [...(Array.isArray(times[kind]) ? times[kind] : []), Math.round(ms)].slice(-20);
    localStorage.setItem('wg-open-times', JSON.stringify(times));
  } catch {}
}
function openTimeMedian(kind) {
  try {
    const list = [...(JSON.parse(localStorage.getItem('wg-open-times') || '{}')[kind] || [])].filter(Number.isFinite).sort((a, b) => a - b);
    return list.length ? {ms: list[Math.floor(list.length / 2)], count: list.length} : null;
  } catch { return null; }
}

// Grey placeholder lines while a list loads, read by screen readers as the given label.
function skeletonHTML(label = 'Chargement…', rows = 4) {
  return '<div class="wg-skeleton" role="status" aria-label="' + esc(label) + '">' + Array.from({length: rows}, (_, i) => '<span style="width:' + [92, 74, 84, 60][i % 4] + '%"></span>').join('') + '</div>';
}

function documentHTML(html) {
  return DOMPurify.sanitize(String(html || ''), {
    USE_PROFILES: {
      html: true
    },
    FORBID_TAGS: ['style', 'form', 'button', 'input', 'select', 'textarea', 'iframe', 'object', 'embed'],
    SANITIZE_NAMED_PROPS: true
  })
}

async function saveEditor(operation) {
  const host=$('#detailHost');
  if(!host||host.dataset.saving==='true')return;
  host.dataset.saving='true';host.setAttribute('aria-busy','true');
  const controls=new Map([...host.querySelectorAll('button,input,textarea,select')].map(node=>[node,node.disabled]));
  const editor=host.querySelector('#richEditor'),editable=editor?.contentEditable;
  for(const node of controls.keys())node.disabled=true;
  if(editor)editor.contentEditable='false';
  try{return await operation();}
  catch(error){if(host.isConnected)appNotify(error.message||'Enregistrement impossible. Votre brouillon reste ouvert.',{kind:'error'});}
  finally{delete host.dataset.saving;host.removeAttribute('aria-busy');for(const [node,disabled]of controls)if(node.isConnected)node.disabled=disabled;if(editor?.isConnected)editor.contentEditable=editable;}
}

async function breadcrumbHTML(item) {
  try {
    const folders = (await readForDisplay('folders')).filter(folder => !isDeleted(folder) && !folder.consolidatedFolder);
    const section = sectionForItem(item);
    const sec = {
      library: 'Mémo',
      vault: 'Coffre-fort',
      command: 'Commandes',
      memo: 'Mémo',
      personal: 'Notes',
      protocol: 'Protocoles',
      template: 'Templates'
    } [section];
    const chain = [];
    let id = item.folderId || null,
      guard = 0;
    while (id && guard++ < 80) {
      if (id === workspaceRootFolder(section)) break;
      const f = folders.find(x => x.id === id);
      if (!f) break;
      chain.unshift(f);
      id = f.parentId || null;
    }
    return `<div class="breadcrumb"><span data-wg-click="openSection('${section}')">${esc(sec)}</span>${chain.map(f=>`<span class="sep">›</span><span data-wg-click="selectFolder('${f.id}')">${esc(f.name)}</span>`).join('')}<span class="sep">›</span><span>${esc(item.title||'Sans titre')}</span></div>`;
  } catch {
    return '';
  }
}

function humanBytes(n) {
  if (!Number.isFinite(Number(n)) || Number(n) <= 0) return '0 o';
  const u = ['o', 'Ko', 'Mo', 'Go'];
  let i = 0,
    v = Number(n);
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++
  }
  return `${v.toFixed(i?1:0)} ${u[i]}`;
}

function downloadDataUrl(name, dataUrl) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = name || 'fichier';
  a.click();
}
async function copyText(t) {
  const text = String(t ?? '');
  if (desktopBridge.available) {
    try {
      return await desktopBridge.call('clipboard.write', {
        text
      })
    } catch {
      return false
    }
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true
    }
  } catch {}

  // The local-file fallback must not leave a secret or disturb the editor selection.
  const active = document.activeElement;
  const inputSelection = typeof active?.selectionStart === 'number' ? {
    start: active.selectionStart,
    end: active.selectionEnd,
    direction: active.selectionDirection
  } : null;
  const selection = window.getSelection();
  const ranges = selection ? Array.from({
    length: selection.rangeCount
  }, (_, i) => selection.getRangeAt(i).cloneRange()) : [];
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.readOnly = true;
  textarea.tabIndex = -1;
  Object.assign(textarea.style, {
    position: 'fixed',
    left: '-9999px',
    top: '0',
    opacity: '0'
  });
  try {
    document.body.appendChild(textarea);
    textarea.focus({
      preventScroll: true
    });
    textarea.select();
    return !!document.execCommand('copy');
  } catch {
    return false
  } finally {
    textarea.value = '';
    textarea.remove();
    try {
      if (active?.isConnected) {
        active.focus({
          preventScroll: true
        });
        if (inputSelection) active.setSelectionRange(inputSelection.start, inputSelection.end, inputSelection.direction);
      }
      if (selection && !inputSelection) {
        selection.removeAllRanges();
        ranges.forEach(range => selection.addRange(range))
      }
    } catch {}
  }
}

// Never erase clipboard contents copied afterwards, and never request read access.
const secretClipboard = (() => {
  let timer=null, expected=null, generation=0;
  async function digest(text) {
    const bytes=new TextEncoder().encode(text);
    try { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).join(','); }
    finally { bytes.fill(0); }
  }
  async function clear() {
    clearTimeout(timer);timer=null;
    const token=generation, hash=expected;
    if(!hash || !navigator.clipboard?.readText || !navigator.permissions)return;
    try {
      const permission=await navigator.permissions.query({name:'clipboard-read'});
      if(permission.state!=='granted')return;
      const current=await navigator.clipboard.readText();
      const currentHash=await digest(current);
      if(token===generation && expected===hash && currentHash===hash)await navigator.clipboard.writeText('');
    } catch {} finally { if(token===generation)expected=null; }
  }
  async function track(text) {
    const token=++generation;
    clearTimeout(timer);
    const hash=await digest(text);
    if(token!==generation)return;
    expected=hash;timer=setTimeout(clear,30000);
  }
  return {clear,track};
})();
async function copySecret(text) {
  const copied=await copyText(text);
  if(copied){await secretClipboard.track(String(text ?? ''));if($('#app').classList.contains('hidden'))secretClipboard.clear();}
  return copied;
}

/* EDITORS */
function foldersForSection(sec) {
  const root = workspaceRootFolder(sec);
  return activeFolders().then(fs => workspaceDisplayFolders(fs,sec).map(f => ({
    ...f,
    parentId: f.parentId === root ? null : f.parentId || null
  })).sort((a, b) => a.name.localeCompare(b.name)))
}

function folderSelectOptions(folders, currentId = '', excludeId = null) {
  function walk(parentId = null, depth = 0) {
    return folders.filter(f => (f.parentId || null) === (parentId || null) && f.id !== excludeId).map(f => {
      return `<option value="${f.id}" ${currentId===f.id?'selected':''}>${'— '.repeat(depth)}${esc(f.name)}</option>` + walk(f.id, depth + 1);
    }).join('');
  }
  return walk(null, 0);
}

// While the window is not in front, shown secrets are blurred (alt-tab, screen sharing, a passer-by).
(() => {
  const set = away => document.documentElement.classList.toggle('wg-away', away);
  window.addEventListener('blur', () => set(true));
  window.addEventListener('focus', () => set(false));
  document.addEventListener('visibilitychange', () => set(document.hidden || !document.hasFocus()));
})();
