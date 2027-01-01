'use strict';

async function saveWorkspaceFromSettings() {
  if (db?.native) {
    await db.flush();
    appNotify('Toutes les modifications sont enregistr\u00e9es dans SQLite.');
    return
  }
  if (workspaceCanWrite()) {
    const ok = await writePortableFile();
    if (ok) appNotify('Bases ITW enregistrées.');
    else if (localServiceAvailable()) appNotify(localWorkspaceError || 'Enregistrement en cours. Réessaie dans un instant.');
    return;
  }
  appNotify('L’écriture directe dans le fichier n’est pas disponible dans ce navigateur.');
}

async function reloadWorkspaceFromSettings() {
  if (workspaceCanWrite() || localServiceAvailable()) {
    await loadPortableFile(true);
    return;
  }
  closeModal();
  openItwFilePicker();
}

function changeWorkspaceFromSettings() {
  if (desktopBridge.available) {
    desktopBridge.call('data.openFolder').catch(error => appNotify(error.message));
    return
  }
  if (localServiceAvailable()) return;
  window.workspaceSearch?.reset();
  closeModal();
  connectedWorkspaceReady = false;
  resetPinUI();
  sessionAccessCode = '';
  state.vaultKey = null;
  portableDirHandle = null;
  portableFileHandle = null;
  portableSectionHandles = new Map();
  clearTimeout(portableSaveTimer);
  portableSavePending = false;
  portableReadOnly = false;
  portableFileName = 'Bases par section';
  updateDataStatus('local');
  $('#app').classList.add('hidden');
  $('#lock').classList.add('hidden');
  $('#connectionGate').classList.remove('hidden');
  $('.connection-actions').classList.remove('hidden');
  $('#connectRequiredBtn').hidden = false;
  $('#connectionHeading').textContent = 'Connecter la base';
  setConnectionStatus('');
}

function interfacePreferenceKey(){return 'wolfguard-interface:'+(typeof WolfGuardCloud!=='undefined'?WolfGuardCloud.currentUser()?.id||'local':'local');}
function applyInterfacePreferences(value){
  if(!value){try{value=JSON.parse(localStorage.getItem(interfacePreferenceKey())||'{}');}catch{value={};}}
  const allowed={theme:['midnight','slate','contrast','light','auto'],density:['comfortable','compact'],text:['100','110','120'],motion:['system','reduced']};
  const result={};for(const [key,values]of Object.entries(allowed))result[key]=values.includes(value[key])?value[key]:values[0];
  const root=document.documentElement;root.dataset.uiTheme=result.theme;root.dataset.uiDensity=result.density;root.dataset.uiMotion=result.motion;root.style.setProperty('--reading-scale',Number(result.text)/100);
  return result;
}
window.addEventListener('wolfguard-user-changed',()=>applyInterfacePreferences());
applyInterfacePreferences();

/* SETTINGS */
const SETTINGS_ICON_PATHS = {
  "chevron-right": '<path d="m9 6 6 6-6 6"/>',
  "chevron-down": '<path d="m6 9 6 6 6-6"/>',
  "folder": '<path d="M3 7V5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  "folder-plus": '<path d="M3 7V5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 10v6M9 13h6"/>',
  "check-square": '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="m7 12 3 3 7-7"/>',
  "arrow-left": '<path d="M20 12H4m6-6-6 6 6 6"/>',
  "unlock": '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0"/>',
  "info": '<circle cx="12" cy="12" r="10"/><path d="M12 11v6m0-10h.01"/>',
  "users": '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/><circle cx="9" cy="7" r="4"/>',
  "link": '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71m2.25 5.82a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  "plus": '<path d="M12 5v14M5 12h14"/>',
  "user": '<circle cx="12" cy="8" r="4"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>',
  "pencil": '<path d="m16 3 5 5M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1z"/>',
  "eye": '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  "search": '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>',
  "history": '<path d="M3 12a9 9 0 1 0 2.64-6.36L3 8"/><path d="M3 3v5h5m4-1v5l3 2"/>',
  "monitor": '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/>',
  "layout-dashboard": '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  "wrench": '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-7.1 7.1a2.1 2.1 0 0 1-3-3l7.1-7.1a6 6 0 0 1 7.9-7.9z"/>',
  "package": '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 5v9l9 5 9-5V8M12 13v9M7.5 5.5l9 5"/>',
  "trash-2": '<path d="M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6M14 10v6"/>',
  "shield": '<path d="M12 3 4 6v7c0 4 4 7 8 9 4-2 8-5 8-9V6z"/>',
  "shield-alert": '<path d="M12 3 4 6v7c0 4 4 7 8 9 4-2 8-5 8-9V6zM12 8v5m0 3h.01"/>',
  "globe": '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  "clock": '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  "list": '<path d="M9 6h12M9 12h12M9 18h12M3 6h.01M3 12h.01M3 18h.01"/>',
  "server": '<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.01M7 17.5h.01"/>',
  "laptop": '<rect x="4" y="3" width="16" height="13" rx="2"/><path d="m4 16-2 4h20l-2-4"/>',
  "scan": '<path d="M4 9V5a1 1 0 0 1 1-1h4m6 0h4a1 1 0 0 1 1 1v4m0 6v4a1 1 0 0 1-1 1h-4m-6 0H5a1 1 0 0 1-1-1v-4M7 12h10"/>',
  "activity": "<path d=\"M22 12h-4l-3 9L9 3l-3 9H2\"/>",
  "shield-check": "<path d=\"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z\" /><path d=\"m9 12 2 2 4-4\" />",
  "database": "<ellipse cx=\"12\" cy=\"5\" rx=\"9\" ry=\"3\" /><path d=\"M3 5V19A9 3 0 0 0 21 19V5\" /><path d=\"M3 12A9 3 0 0 0 21 12\" />",
  "sliders-horizontal": "<path d=\"M10 5H3\" /><path d=\"M12 19H3\" /><path d=\"M14 3v4\" /><path d=\"M16 17v4\" /><path d=\"M21 12h-9\" /><path d=\"M21 19h-5\" /><path d=\"M21 5h-7\" /><path d=\"M8 10v4\" /><path d=\"M8 12H3\" />",
  "key-round": "<path d=\"M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z\" /><circle cx=\"16.5\" cy=\"7.5\" r=\".5\" fill=\"currentColor\" />",
  "lock": "<rect width=\"18\" height=\"11\" x=\"3\" y=\"11\" rx=\"2\" ry=\"2\" /><path d=\"M7 11V7a5 5 0 0 1 10 0v4\" />",
  "save": "<path d=\"M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z\" /><path d=\"M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7\" /><path d=\"M7 3v4a1 1 0 0 0 1 1h7\" />",
  "download": "<path d=\"M12 15V3\" /><path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\" /><path d=\"m7 10 5 5 5-5\" />",
  "upload": "<path d=\"M12 3v12\" /><path d=\"m17 8-5-5-5 5\" /><path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\" />",
  "refresh-cw": "<path d=\"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8\" /><path d=\"M21 3v5h-5\" /><path d=\"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16\" /><path d=\"M8 16H3v5\" />",
  "folder-open": "<path d=\"m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2\" />",
  "rotate-ccw": "<path d=\"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8\" /><path d=\"M3 3v5h5\" />",
  "plug": "<path d=\"M12 22v-5\" /><path d=\"M9 8V2\" /><path d=\"M15 8V2\" /><path d=\"M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z\" />",
  "x": "<path d=\"M18 6 6 18\" /><path d=\"m6 6 12 12\" />",
  "circle-alert": "<circle cx=\"12\" cy=\"12\" r=\"10\" /><line x1=\"12\" x2=\"12\" y1=\"8\" y2=\"12\" /><line x1=\"12\" x2=\"12.01\" y1=\"16\" y2=\"16\" />"
};

function settingsIcon(name) {
  return `<svg class="lucide" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${SETTINGS_ICON_PATHS[name]||''}</svg>`;
}

const settingsTabViewport=matchMedia('(max-width:640px)');
function settingsTabsLayout(){
  const tabs=$('.settings-modal .settings-tabs');if(!tabs)return;
  tabs.setAttribute('aria-orientation',settingsTabViewport.matches?'horizontal':'vertical');
  if(settingsTabViewport.matches)tabs.querySelector('[aria-selected="true"]')?.scrollIntoView({block:'nearest',inline:'nearest'});
}
window.addEventListener('resize',settingsTabsLayout);

async function setSettingsTab(name, focus = false) {
  if(name==='security'||name==='audit')name='account';
  if(name==='rights')name='users';
  const dialog = $('.settings-modal');
  if (!dialog) return;
  const button = dialog.querySelector(`[data-settings-tab="${name}"]`);
  if (!button || button.disabled) return;
  if(button.getAttribute('aria-selected')==='true'){if(focus)button.focus();return;}
  if(!await workspaceUsers.beforeLeave()||!await workspaceGroups.beforeLeave()||!await workspaceRights.beforeLeave())return;
  if(!dialog.isConnected)return;
  dialog.querySelectorAll('[data-settings-tab]').forEach(tab => {
    const selected = tab === button;
    tab.classList.toggle('active', selected);
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
  });
  dialog.querySelectorAll('[data-settings-panel]').forEach(panel => panel.classList.toggle('hidden', panel.dataset.settingsPanel !== name));
  dialog.querySelector('.settings-main').scrollTop = 0;
  workspaceAccess.unmount();
  workspaceUsers.unmount();
  workspaceGroups.unmount();
  workspaceRights.unmount();
  workspaceJournal.unmount();
  if(name==='data'){loadSettingsStorageUsage(dialog);loadSettingsWeight(dialog);}
  if(name==='service')loadSettingsHealth(dialog);
  if (name === 'github') loadAppScript('js/views/site/website.js').then(() => websiteWorkspace.mountGithub(dialog.querySelector('#settingsGithub'))).catch(error => { dialog.querySelector('#settingsGithub').textContent = error.message; });
  if (name === 'keys') loadAppScript('js/views/site/website.js').catch(() => {}).then(() => workspaceApiKeys.mount(dialog.querySelector('#settingsKeys')));
  if (name === 'schema') workspaceSchema.mount(dialog.querySelector('#settingsSchema'));
  if (name === 'domain') renderDnsTool(dialog.querySelector('#settings-domain'));
  if (name === 'journal') workspaceJournal.mount(dialog.querySelector('#settings-journal'));
  if (name === 'access' || name === 'blocking') workspaceAccess.mount(dialog.querySelector('#settings-'+name),name);
  if (name === 'users') workspaceUsers.mount(dialog.querySelector('#settings-users'));
  if (focus) button.focus();
  settingsTabsLayout();
}
async function openSettings(initialTab = 'account') {
  if(initialTab==='security'||initialTab==='audit')initialTab='account';
  if(initialTab==='groups'||initialTab==='rights')initialTab='users';
  sectionTransition.cancel();
  const n = (await activeItems()).length;
  const width = getExplorerWidth();
  const connected = workspaceCanWrite();
  const loaded = portableReadOnly && !connected;
  const connectionClass = connected || loaded ? 'connected' : '';
  const connectionLabel = workspaceConnectionLabel();
  const databaseFiles = db?.native ? db.storageFiles() : [];
  const multipleDatabases = databaseFiles.length > 1;
  // Total size of the encrypted repository (workspace envelope + attachments).
  const totalBytes = typeof webWorkspace!=='undefined'?webWorkspace.storageBytes():databaseFiles.reduce((sum,file)=>sum+(file.size||0),0);
  const totalLabel = totalBytes ? (totalBytes > 1048576 ? (totalBytes/1048576).toFixed(1)+' Mo' : Math.max(1,Math.round(totalBytes/1024))+' Ko') : '—';
  const filename = multipleDatabases ? 'Bases par section' : portableFileName || 'Bases par section';
  const admin=typeof WolfGuardCloud==='undefined'||WolfGuardCloud.isAdmin();
  const canDomain=admin||WolfGuardCloud.can?.('domain.read'),canUsers=admin||WolfGuardCloud.can?.('users.read'),canAccess=admin||WolfGuardCloud.can?.('access.read'),canGithub=admin||WolfGuardCloud.can?.('github.read'),canSchema=admin||WolfGuardCloud.can?.('schema.read'),owner=typeof WolfGuardCloud==='undefined'||WolfGuardCloud.isAdmin();
  const tabName = ['account', 'data', 'interface', 'modules', 'users', 'access', 'blocking', 'journal', 'domain', 'github', 'keys', 'schema', 'service', 'about'].includes(initialTab)&&(initialTab==='github'?canGithub:initialTab==='keys'?owner:initialTab==='schema'?canSchema:initialTab==='users'?canUsers:['access','blocking'].includes(initialTab)?canAccess:initialTab==='domain'?canDomain:initialTab==='journal'?admin:true) ? initialTab : 'account';

  modal('Paramètres', `
    <button type="button" class="settings-btn settings-btn-icon settings-close" id="closeSettingsBtn" title="Fermer les paramètres" aria-label="Fermer les paramètres">${settingsIcon('x')}</button>
    <div class="settings-layout">
      <aside class="settings-sidebar">
        <div class="settings-identity"><img class="wolf-logo" src="images/logo-loup.svg" alt="Logo loup" width="64" height="64"></div>
        <nav class="settings-tabs" role="tablist" aria-label="Catégories des paramètres" aria-orientation="${matchMedia('(max-width:640px)').matches?'horizontal':'vertical'}">
          <button type="button" class="settings-tab" id="settings-tab-account" data-settings-tab="account" role="tab" aria-controls="settings-account" aria-selected="false" tabindex="-1">${settingsIcon('user')}<span>Mon compte</span></button>
          <button type="button" class="settings-tab" id="settings-tab-data" data-settings-tab="data" role="tab" aria-controls="settings-data" aria-selected="false" tabindex="-1">${settingsIcon('database')}<span>Données</span></button>
          <button type="button" class="settings-tab" id="settings-tab-interface" data-settings-tab="interface" role="tab" aria-controls="settings-interface" aria-selected="false" tabindex="-1">${settingsIcon('sliders-horizontal')}<span>Interface</span></button>
          <button type="button" class="settings-tab" id="settings-tab-users" data-settings-tab="users" role="tab" aria-controls="settings-users" aria-selected="false" tabindex="-1" ${canUsers?'':'disabled aria-disabled="true" title="Réservé à l’administrateur"'}>${settingsIcon('users')}<span>Comptes et droits</span></button>
          <button type="button" class="settings-tab" id="settings-tab-access" data-settings-tab="access" role="tab" aria-controls="settings-access" aria-selected="false" tabindex="-1" ${canAccess?'':'disabled aria-disabled="true" title="Réservé à l’administrateur"'}>${settingsIcon('plug')}<span>Connexions</span></button>
          <button type="button" class="settings-tab" id="settings-tab-blocking" data-settings-tab="blocking" role="tab" aria-controls="settings-blocking" aria-selected="false" tabindex="-1" ${canAccess?'':'disabled'}>${settingsIcon('shield-alert')}<span>Blocage</span></button>
          <button type="button" class="settings-tab" id="settings-tab-journal" data-settings-tab="journal" role="tab" aria-controls="settings-journal" aria-selected="false" tabindex="-1" ${admin?'':'disabled aria-disabled="true" title="Réservé à l’administrateur"'}>${settingsIcon('history')}<span>Journal</span></button>
          <button type="button" class="settings-tab" id="settings-tab-domain" data-settings-tab="domain" role="tab" aria-controls="settings-domain" aria-selected="false" tabindex="-1" ${canDomain&&typeof WolfGuardCloud!=='undefined'&&WolfGuardCloud.hasSession?.()?'':'disabled aria-disabled="true" title="Réservé aux comptes autorisés, avec l’espace en ligne"'}>${settingsIcon('globe')}<span>Domaine</span></button>
          <button type="button" class="settings-tab" id="settings-tab-github" data-settings-tab="github" role="tab" aria-controls="settings-github" aria-selected="false" tabindex="-1" ${canGithub?'':'disabled aria-disabled="true" title="Réservé aux comptes autorisés"'}>${settingsIcon('rotate-ccw')}<span>GitHub</span></button>
          <button type="button" class="settings-tab" id="settings-tab-keys" data-settings-tab="keys" role="tab" aria-controls="settings-keys" aria-selected="false" tabindex="-1" ${owner?'':'disabled aria-disabled="true" title="Réservé au propriétaire"'}>${settingsIcon('key-round')}<span>Clés API</span></button>
          <button type="button" class="settings-tab" id="settings-tab-schema" data-settings-tab="schema" role="tab" aria-controls="settings-schema" aria-selected="false" tabindex="-1" ${canSchema?'':'disabled aria-disabled="true" title="Réservé aux comptes autorisés"'}>${settingsIcon('layout-dashboard')}<span>Schéma</span></button>
          <button type="button" class="settings-tab" id="settings-tab-modules" data-settings-tab="modules" role="tab" aria-controls="settings-modules" aria-selected="false" tabindex="-1">${settingsIcon('folder-open')}<span>Sections</span></button>
          <button type="button" class="settings-tab" id="settings-tab-service" data-settings-tab="service" role="tab" aria-controls="settings-service" aria-selected="false" tabindex="-1">${settingsIcon('activity')}<span>État du service</span></button>
          <button type="button" class="settings-tab" id="settings-tab-about" data-settings-tab="about" role="tab" aria-controls="settings-about" aria-selected="false" tabindex="-1">${settingsIcon('info')}<span>À propos</span></button>
        </nav>
        <div class="settings-workspace">
          <strong>${esc(filename)}</strong>
          <span>${n.toLocaleString('fr-FR')} élément${n===1?'':'s'}</span>
          <span class="settings-connection-state ${connectionClass}">${connectionLabel}</span>
        </div>
      </aside>
      <div class="settings-main">
        <section class="settings-panel hidden" id="settings-account" data-settings-panel="account" role="tabpanel" aria-labelledby="settings-tab-account">
          <header class="settings-panel-head"><div class="settings-heading">${settingsIcon('user')}<h3>Mon compte et sécurité</h3></div><span class="settings-status">Session active</span></header>
          <dl class="settings-about-facts">
            <div><dt>Adresse du compte</dt><dd>${esc(typeof WolfGuardCloud!=='undefined'?WolfGuardCloud.currentUser()?.username||'Compte local':'Compte local')}</dd></div>
            <div><dt>Rôle</dt><dd>${admin?'Administrateur':'Utilisateur'}</dd></div>
            <div><dt>Groupes d’accès</dt><dd>${esc(typeof WolfGuardCloud!=='undefined'?WolfGuardCloud.currentUser()?.permissions?.accessGroup?.names?.join(', ')||'Aucun groupe attribué':'Compte local')}</dd></div>
            <div><dt>Coffre personnel</dt><dd>Isolé des autres comptes</dd></div>
          </dl>

          <div class="settings-account-grid"><div>
          <h4 class="settings-group-title">Mon code personnel</h4><p class="settings-row-desc">Ce code déverrouille votre compte. Il est distinct du code Authenticator à six chiffres.</p>
          <div class="settings-row">
            ${settingsIcon('key-round')}
            <div class="settings-row-copy"><div class="settings-row-title">Code d’accès</div><div class="settings-row-desc">8 chiffres · Personnel à votre compte</div></div>
            <button type="button" class="settings-btn settings-control" id="changeCodeBtn">${settingsIcon('key-round')}Modifier</button>
          </div>
          <div id="changeCodeArea"></div>
          <h4 class="settings-group-title">Session</h4>
          <div class="settings-row">
            ${settingsIcon('shield-check')}
            <div class="settings-row-copy"><div class="settings-row-title">Session actuelle</div><div class="settings-row-desc">Verrouillage automatique après 4 heures sans activité</div></div>
            <button type="button" class="settings-btn settings-control" id="lockNowBtn">${settingsIcon('lock')}Verrouiller</button>
          </div>
          </div><div id="accountAuthentication"></div></div>
        </section>
        <section class="settings-panel hidden" id="settings-service" data-settings-panel="service" role="tabpanel" aria-labelledby="settings-tab-service">
          <header class="settings-panel-head"><div class="settings-heading">${settingsIcon('activity')}<h3>État du service</h3></div></header>
          <div id="settingsHealth" class="settings-health" aria-live="polite"><p class="settings-row-desc">Vérification en cours…</p></div>
        </section>
        <section class="settings-panel hidden" id="settings-github" data-settings-panel="github" role="tabpanel" aria-labelledby="settings-tab-github">
          <header class="settings-panel-head"><div class="settings-heading">${settingsIcon('rotate-ccw')}<h3>GitHub</h3></div></header>
          <div id="settingsGithub" aria-live="polite"><p class="settings-row-desc">Chargement des dépôts…</p></div>
        </section>
        <section class="settings-panel hidden" id="settings-keys" data-settings-panel="keys" role="tabpanel" aria-labelledby="settings-tab-keys">
          <header class="settings-panel-head"><div class="settings-heading">${settingsIcon('key-round')}<h3>Clés API</h3></div></header>
          <div id="settingsKeys"></div>
        </section>
        <section class="settings-panel hidden" id="settings-schema" data-settings-panel="schema" role="tabpanel" aria-labelledby="settings-tab-schema">
          <header class="settings-panel-head"><div class="settings-heading">${settingsIcon('layout-dashboard')}<h3>Schéma du projet</h3></div></header>
          <div id="settingsSchema"></div>
        </section>
        <section class="settings-panel hidden" id="settings-about" data-settings-panel="about" role="tabpanel" aria-labelledby="settings-tab-about">
          <header class="settings-panel-head"><div class="settings-heading">${settingsIcon('info')}<h3>À propos</h3></div></header>
          <div class="settings-about-brand"><img class="wolf-logo" src="images/logo-loup.svg" alt="" width="72" height="72"><div><h4>WolfGuard</h4><p>Documentation IT, coffre chiffré et sécurité des postes dans un même espace de travail.</p></div></div>
          <dl class="settings-about-facts">
            <div><dt>Édition utilisée</dt><dd>${desktopBridge.available?'Application Windows':'Application web'}</dd></div>
            <div><dt>Agents compatibles</dt><dd>Windows, Linux et macOS</dd></div>
            <div><dt>Mises à jour des agents</dt><dd>Automatiques · toutes les 5 minutes lorsque le poste est disponible</dd></div>
          </dl>
          <h4 class="settings-group-title">Les fonctions de WolfGuard</h4>
          <div class="settings-row">${settingsIcon('folder-open')}<div class="settings-row-copy"><div class="settings-row-title">Documentation et outils IT</div><div class="settings-row-desc">Procédures, mémos, commandes et outils pour les interventions du quotidien.</div></div></div>
          <div class="settings-row">${settingsIcon('lock')}<div class="settings-row-copy"><div class="settings-row-title">Coffre et espace de travail</div><div class="settings-row-desc">Informations sensibles dans le coffre chiffré, accès par code personnel et gestion des droits.</div></div></div>
          <div class="settings-row">${settingsIcon('shield-check')}<div class="settings-row-copy"><div class="settings-row-title">Sécurité et gestion des postes</div><div class="settings-row-desc">Inventaire des agents, scans réseau, cartographie, audits, protection EDR et prise en main à distance.</div></div></div>
        </section>
        <section class="settings-panel hidden" id="settings-users" data-settings-panel="users" role="tabpanel" aria-labelledby="settings-tab-users"></section>
        <section class="settings-panel hidden" id="settings-access" data-settings-panel="access" role="tabpanel" aria-labelledby="settings-tab-access"></section>
        <section class="settings-panel hidden" id="settings-blocking" data-settings-panel="blocking" role="tabpanel" aria-labelledby="settings-tab-blocking"></section>
        <section class="settings-panel hidden" id="settings-journal" data-settings-panel="journal" role="tabpanel" aria-labelledby="settings-tab-journal"></section>
        <section class="settings-panel hidden" id="settings-domain" data-settings-panel="domain" role="tabpanel" aria-labelledby="settings-tab-domain"></section>
        <section class="settings-panel hidden" id="settings-modules" data-settings-panel="modules" role="tabpanel" aria-labelledby="settings-tab-modules">${moduleManagerHTML()}</section>

        <section class="settings-panel hidden" id="settings-data" data-settings-panel="data" role="tabpanel" aria-labelledby="settings-tab-data">
          <header class="settings-panel-head"><div class="settings-heading">${settingsIcon('database')}<h3>Données</h3></div><span class="settings-status settings-status-data">${n.toLocaleString('fr-FR')} élément${n===1?'':'s'}</span></header>
          <div class="settings-file">
            ${settingsIcon('database')}
            <div><strong>${esc(filename)}</strong><span class="settings-connection-state ${connectionClass}">${connectionLabel}</span></div>
          </div>
          ${multipleDatabases ? '<div class="settings-database-list">' + databaseFiles.map(file => '<div class="settings-database-file"><div><strong>' + esc(file.name) + '</strong><code>' + esc(file.path) + '</code><span>' + (file.id === 'main' ? 'Reglages partages' : file.itemCount.toLocaleString('fr-FR') + ' element(s)') + '</span></div><button type="button" class="settings-btn" data-storage-folder="' + esc(file.id) + '" aria-label="Afficher le dossier ' + esc(file.name) + '">' + settingsIcon('folder-open') + 'Dossier</button></div>').join('') + '</div>' : ''}
          <dl class="settings-data-facts">
            <div><dt>Éléments</dt><dd>${n.toLocaleString('fr-FR')}</dd></div>
            <div><dt>Données chiffrées</dt><dd>${esc(totalLabel)}</dd></div>
            <div><dt>Dépôt complet</dt><dd id="wgRepositorySize">Chargement…</dd></div>
          </dl>
          <section id="settingsWeight" class="settings-weight" aria-live="polite"><p>Calcul de ce qui pèse dans l’espace…</p></section>
          <details class="settings-data-more"><summary>Voir les détails</summary><div class="settings-data-cols"><div class="settings-data-col">
          <section id="settingsWeightTop" class="settings-weight" aria-live="polite"></section>
          </div><div class="settings-data-col">
          <section id="settingsStorageUsage" aria-live="polite"><p>Chargement de la répartition des espaces…</p></section>
          </div></div></details>
          <div class="settings-data-bottom">
          <section class="settings-transfer" aria-labelledby="settingsTransferTitle"><h4 id="settingsTransferTitle">Importer et exporter</h4><p>Transférez vos mémos et accès autorisés dans un fichier chiffré avec un code de transfert. L’import ajoute des copies et conserve les fiches existantes.</p><div class="actions"><button type="button" class="settings-btn" id="exportDataBtn">${settingsIcon('download')}Exporter</button><button type="button" class="settings-btn" id="importDataBtn">${settingsIcon('upload')}Importer</button><input type="file" id="importDataFile" accept=".json,application/json" hidden></div><p id="dataTransferStatus" role="status" aria-live="polite"></p></section>
          ${typeof WolfGuardStorage!=='undefined'&&WolfGuardStorage.clearCopies?'<section class="settings-transfer" aria-labelledby="settingsCopiesTitle"><h4 id="settingsCopiesTitle">Copies de secours de cet appareil</h4><p>Ce navigateur garde quelques anciennes copies chiffrées de l’espace (avant une migration ou une synchronisation). Elles sont effacées d’elles-mêmes après 30 jours ; efface-les maintenant si cet ordinateur est partagé.</p><div class="actions"><button type="button" class="settings-btn" id="clearLocalCopiesBtn">'+settingsIcon('trash-2')+'Effacer les copies de cet appareil</button></div><p id="clearLocalCopiesStatus" role="status" aria-live="polite"></p></section>':''}
          <div class="settings-file-actions">
            <button type="button" class="settings-btn primary" id="saveBaseBtn" ${connected?'':'disabled'} title="${connected?'Enregistrer dans le fichier connecté':'Écriture directe indisponible pour cette connexion'}">${settingsIcon('save')}Enregistrer</button>
            <button type="button" class="settings-btn" id="reloadBaseBtn">${settingsIcon('refresh-cw')}Recharger</button>
            <button type="button" class="settings-btn" id="changeBaseBtn">${settingsIcon('folder-open')}${desktopBridge.available?(multipleDatabases?'Afficher les dossiers':'Afficher le dossier'):'Changer de base'}</button>
          </div>
          </div>
        </section>
        <section class="settings-panel hidden" id="settings-interface" data-settings-panel="interface" role="tabpanel" aria-labelledby="settings-tab-interface">
          <header class="settings-panel-head"><div class="settings-heading">${settingsIcon('sliders-horizontal')}<h3>Interface</h3></div><span class="settings-status settings-status-interface">Local</span></header>
          <h4 class="settings-group-title">Navigation</h4>
          <div class="settings-row settings-width-row">
            ${settingsIcon('sliders-horizontal')}
            <div class="settings-row-copy"><label class="settings-row-title" for="navigationWidth">Largeur de navigation</label><div class="settings-row-desc">190 à 520 px</div></div>
            <div class="settings-range-control">
              <input id="navigationWidth" type="range" min="190" max="520" step="1" value="${width}">
              <output id="navigationWidthValue" for="navigationWidth">${width} px</output>
              <button type="button" class="settings-btn settings-btn-icon" id="resetWidthBtn" title="Rétablir la largeur par défaut" aria-label="Rétablir la largeur par défaut">${settingsIcon('rotate-ccw')}</button>
            </div>
          </div>
          <h4 class="settings-group-title">Personnalisation</h4>
          ${[['theme','Ambiance',[['midnight','Bleu nuit'],['light','Clair'],['auto','Automatique (selon le système)'],['slate','Ardoise'],['contrast','Contraste renforcé']]],['density','Densité des tableaux',[['comfortable','Confortable'],['compact','Compacte']]],['text','Taille de lecture',[['100','Standard'],['110','110 %'],['120','120 %']]],['motion','Animations',[['system','Selon le système'],['reduced','Réduites']]]].map(([id,label,options])=>'<div class="settings-row"><label class="settings-row-title" for="interface-'+id+'">'+label+'</label><select class="settings-select settings-control" id="interface-'+id+'" data-interface-option="'+id+'">'+options.map(([value,text])=>'<option value="'+value+'">'+text+'</option>').join('')+'</select></div>').join('')}
          <h4 class="settings-group-title">Réinitialisation</h4>
          <div class="settings-row">
            ${settingsIcon('rotate-ccw')}
            <div class="settings-row-copy"><div class="settings-row-title">Réglages d’interface</div><div class="settings-row-desc">Ambiance, densité, lecture, animations, largeur et dossiers repliés</div></div>
            <button type="button" class="settings-btn settings-control" id="resetInterfaceBtn">${settingsIcon('rotate-ccw')}Réinitialiser</button>
          </div>
        </section>
      </div>
    </div>
    <footer class="settings-footer"><span id="settingsFeedback" class="settings-feedback" role="status" aria-live="polite"></span></footer>
  `);

  const dialog = $('#modalRoot .modal');
  fetch('build-info.json',{cache:'no-cache'}).then(response=>response.ok?response.json():null).then(info=>{const target=dialog.querySelector('#wgRepositorySize');if(target)target.textContent=Number.isSafeInteger(info?.repositoryBytes)?(info.repositoryBytes/1048576).toLocaleString('fr-FR',{maximumFractionDigits:1})+' Mo':'Indisponible';}).catch(()=>{const target=dialog.querySelector('#wgRepositorySize');if(target)target.textContent='Indisponible';});
  dialog.classList.add('settings-modal');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'settingsTitle');
  const title = dialog.querySelector('h2');
  title.id = 'settingsTitle';
  title.insertAdjacentHTML('afterbegin', '<img class="settings-title-logo wolf-logo" src="images/logo-loup.svg" alt="" aria-hidden="true" width="40" height="40">');
  const wrap = dialog.parentElement;
  wrap.classList.add('settings-wrap');
  const closeSettings = async () => {
    if(!await workspaceUsers.beforeLeave()||!await workspaceGroups.beforeLeave()||!await workspaceRights.beforeLeave()||!dialog.isConnected)return;
    workspaceGroups.unmount();
    workspaceRights.unmount();
    closeModal();
    $('#settingsBtn')?.focus()
  };
  $('#closeSettingsBtn').onclick = closeSettings;
  wrap.onclick = e => {
    if (e.target === wrap) closeSettings()
  };
  const tabs = [...dialog.querySelectorAll('[data-settings-tab]:not(:disabled)')];
  tabs.forEach(tab => {
    tab.onclick = () => setSettingsTab(tab.dataset.settingsTab);
    tab.onkeydown = e => {
      const index = tabs.indexOf(tab);
      let next;
      if (['ArrowRight', 'ArrowDown'].includes(e.key)) next = (index + 1) % tabs.length;
      else if (['ArrowLeft', 'ArrowUp'].includes(e.key)) next = (index + tabs.length - 1) % tabs.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = tabs.length - 1;
      else return;
      e.preventDefault();
      setSettingsTab(tabs[next].dataset.settingsTab, true);
    };
  });
  dialog.onkeydown = e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeSettings();
      return
    }
    if (e.key !== 'Tab') return;
    const controls = [...dialog.querySelectorAll('button:not([disabled]):not([tabindex="-1"]),input:not([disabled]),select:not([disabled])')].filter(element => element.getClientRects().length);
    const first = controls[0],
      last = controls[controls.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last?.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first?.focus()
    }
  };
  const preferences=applyInterfacePreferences();
  for(const select of dialog.querySelectorAll('[data-interface-option]')){select.value=preferences[select.dataset.interfaceOption];select.onchange=()=>{preferences[select.dataset.interfaceOption]=select.value;applyInterfacePreferences(preferences);try{localStorage.setItem(interfacePreferenceKey(),JSON.stringify(preferences));}catch{}feedback('Préférences enregistrées sur cet appareil.');};}
  bindDataTransfer(dialog);
  $('#changeCodeBtn').onclick = showChangeCodeForm;
  $('#lockNowBtn').onclick = lockApplication;
  $('#changeBaseBtn').onclick = changeWorkspaceFromSettings;
  dialog.querySelectorAll('[data-storage-folder]').forEach(button => {
    button.onclick = () => desktopBridge.call('data.openFolder', {section: button.dataset.storageFolder}).catch(error => appNotify(error.message, {kind: 'error'}));
  });
  $('#reloadBaseBtn').onclick = reloadWorkspaceFromSettings;
  $('#saveBaseBtn').onclick = saveWorkspaceFromSettings;
  const feedback = (message, error = false) => {
    const element = dialog.querySelector('#settingsFeedback');
    element.textContent = message;
    element.classList.toggle('error', error);
  };
  if (localWorkspaceError) {
    feedback(localWorkspaceError, true);
    updateDataStatus('error')
  }
  // The fixed select shows the four-hour inactivity policy.
  const updateWidth = value => {
    const updated = applyExplorerWidth(value);
    $('#navigationWidth').value = String(updated);
    $('#navigationWidthValue').value = updated + ' px';
    feedback('Affichage mis à jour.');
  };
  $('#navigationWidth').oninput = e => updateWidth(Number(e.target.value));
  $('#resetWidthBtn').onclick = () => updateWidth(260);
  $('#resetInterfaceBtn').onclick = resetInterfaceSettings;
  setSettingsTab(tabName, true);
}

function bindDataTransfer(dialog) {
  const exportButton=dialog.querySelector('#exportDataBtn'),importButton=dialog.querySelector('#importDataBtn'),picker=dialog.querySelector('#importDataFile'),status=dialog.querySelector('#dataTransferStatus');
  const clearCopies=dialog.querySelector('#clearLocalCopiesBtn');
  if(clearCopies)clearCopies.onclick=async()=>{const note=dialog.querySelector('#clearLocalCopiesStatus');if(!await appConfirm('Effacer les anciennes copies chiffrées gardées par ce navigateur ? Ton espace et ses données ne changent pas.',{title:'Copies de secours',confirmLabel:'Effacer'}))return;try{await WolfGuardStorage.clearCopies();note.textContent='Copies effacées de cet appareil.';}catch(error){note.textContent=error.message;}};
  const access=window.WolfGuardAccess;
  exportButton.disabled=typeof webWorkspace==='undefined'||!!access&&!['library.export','vault.export'].some(key=>access.can(key));
  importButton.disabled=typeof webWorkspace==='undefined'||!!access&&!['library.create','vault.create'].some(key=>access.can(key));
  let working=false;
  const run=async operation=>{
    if(working)return;working=true;const disabled=[exportButton.disabled,importButton.disabled];exportButton.disabled=importButton.disabled=true;status.textContent='';
    try{await operation();}catch(error){if(status.isConnected)status.textContent=error.name==='OperationError'?'Code de transfert incorrect ou fichier endommagé.':error.message;}
    finally{working=false;picker.value='';if(dialog.isConnected){exportButton.disabled=disabled[0];importButton.disabled=disabled[1];}}
  };
  exportButton.onclick=()=>run(async()=>{
    const code=await appPrompt('Choisissez un code de transfert de 8 chiffres. Il sera nécessaire pour importer le fichier.','',{title:'Exporter les données',inputType:'password',confirmLabel:'Continuer'});if(code===null)return;
    const confirmation=await appPrompt('Confirmez le code de transfert.','',{title:'Confirmer le code',inputType:'password',confirmLabel:'Exporter'});if(confirmation===null)return;if(code!==confirmation)throw new Error('Les deux codes ne correspondent pas.');
    status.textContent='Chiffrement de l’export…';const result=await webWorkspace.exportData(code);
    const url=URL.createObjectURL(new Blob([JSON.stringify(result.envelope)],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download='wolfguard-donnees-'+new Date().toISOString().slice(0,10)+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);status.textContent=result.count+' fiche(s) exportée(s) dans le fichier chiffré.';
  });
  importButton.onclick=()=>picker.click();
  picker.onchange=()=>run(async()=>{
    const file=picker.files?.[0];if(!file)return;if(file.size>46*1024*1024)throw new Error('Fichier trop volumineux (46 Mo maximum).');
    const encrypted=JSON.parse(await file.text());const code=await appPrompt('Code de transfert de 8 chiffres utilisé pour cet export.','',{title:'Importer les données',inputType:'password',confirmLabel:'Lire le fichier'});if(code===null)return;
    status.textContent='Vérification du fichier…';const count=await webWorkspace.importData(encrypted,code);status.textContent=count?count+' fiche(s) importée(s).':'Import annulé.';
  });
}

function showChangeCodeForm() {
  const area = $('#changeCodeArea');
  if (!area) return;
  area.innerHTML = `
    <div class="pin-fields">
      <label for="oldAccessCode">Code actuel<input id="oldAccessCode" type="password" inputmode="numeric" maxlength="4" autocomplete="current-password"></label>
      <label for="newAccessCode">Nouveau code<input id="newAccessCode" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password"></label>
      <label for="confirmAccessCode">Confirmation<input id="confirmAccessCode" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password"></label>
      <div class="settings-form-actions">
        <button type="button" class="settings-btn" data-wg-click="$('#changeCodeArea').innerHTML='';$('#changeCodeBtn').focus()">Annuler</button>
        <button type="button" class="settings-btn primary" data-wg-click="changeAccessCode()">Enregistrer</button>
      </div>
    </div>`;
  $('#oldAccessCode').focus();
}

// Service health, checked live from this browser: nothing here is stored.
// Alert on the phone for a grave event, through ntfy.sh: off until the owner turns it on.
async function mountPhoneAlert(host,action='read'){
  try{
    const {topic}=await WolfGuardCloud.agentRequest('outside/phone',{action});
    if(!host.isConnected)return;
    const button=(name,label)=>'<button type="button" class="settings-btn" data-phone="'+name+'">'+label+'</button>';
    host.innerHTML='<h4>Alerte sur ton téléphone</h4><p class="settings-row-desc">'+(topic?'Installe l’application gratuite ntfy, puis abonne-toi à ce sujet (ou scanne le code). Garde-le secret : qui le connaît peut lire et envoyer ces messages.':'Pour une menace grave, ntfy.sh (service extérieur gratuit, sans compte) envoie « Alerte grave sur un de tes postes ». Ni nom de poste ni détail n’est transmis.')+'</p>'
      +(topic?'<div class="wifi-qr-card">'+qrSVG('https://ntfy.sh/'+topic,'QR code du sujet ntfy')+'<strong>'+esc(topic)+'</strong></div><div class="actions">'+button('test','Envoyer un essai')+button('enable','Changer de sujet')+button('disable','Désactiver')+'</div>':'<div class="actions">'+button('enable','Activer')+'</div>');
    host.onclick=async event=>{const name=event.target.closest('[data-phone]')?.dataset.phone;if(!name)return;if(topic&&name!=='test'&&!await appConfirm(name==='enable'?'Changer de sujet ? Ton téléphone devra s’abonner au nouveau.':'Ne plus envoyer d’alerte sur ton téléphone ?'))return;if(await mountPhoneAlert(host,name)&&name==='test')appNotify('Essai envoyé.');};
    return true;
  }catch(error){if(action==='read')host.innerHTML='<p class="settings-row-desc">Alerte sur téléphone indisponible : '+esc(error.message)+'</p>';else appNotify(error.message,{kind:'error'});}
}
async function loadSettingsHealth(dialog){
  const host=dialog.querySelector('#settingsHealth');if(!host)return;
  const rows=[];const add=(label,state,detail)=>rows.push('<div class="settings-health-row" data-state="'+state+'"><i aria-hidden="true"></i><span>'+esc(label)+'</span><b>'+esc(detail)+'</b></div>');
  const cloud=typeof WolfGuardCloud!=='undefined'?WolfGuardCloud:null;
  if(cloud?.enabled){
    const started=performance.now();
    try{await cloud.status();const ms=Math.round(performance.now()-started);add('Serveur (API)',ms<1500?'ok':'warn','Joignable · '+ms+' ms');}
    catch(error){add('Serveur (API)','bad','Injoignable : '+error.message);}
  }else add('Serveur (API)','warn','Service partagé non utilisé sur cet appareil');
  const boot=openTimeMedian('boot'),unlock=openTimeMedian('unlock'),seconds=ms=>(ms/1000).toLocaleString('fr-FR',{maximumFractionDigits:1})+' s';
  if(boot||unlock)add('Ouverture sur cet appareil',Math.max(boot?.ms||0,unlock?.ms||0)>5000?'warn':'ok',[boot&&'page prête en '+seconds(boot.ms),unlock&&'espace ouvert en '+seconds(unlock.ms)].filter(Boolean).join(' · ')+' (médiane de '+Math.max(boot?.count||0,unlock?.count||0)+' ouvertures)');
  try{
    const response=await fetch('build-info.json',{cache:'no-cache'}),info=response.ok?await response.json():null;
    add('Site',info?'ok':'warn',info?info.files.toLocaleString('fr-FR')+' fichiers publiés · '+(info.repositoryBytes/1048576).toLocaleString('fr-FR',{maximumFractionDigits:1})+' Mo':'Informations indisponibles');
  }catch{add('Site','warn','Informations indisponibles');}
  try{
    const release=typeof WolfGuardAgentUpdates!=='undefined'?await WolfGuardAgentUpdates.release():null;
    add('Agents publiés',release?'ok':'warn',release?'Version '+String(release.version||release.revision||'publiée').slice(0,12):'Aucune version publiée');
  }catch{add('Agents publiés','warn','Informations indisponibles');}
  try{
    if(cloud?.enabled&&cloud.can?.('agents.read')){
      const snapshot=await workspaceAgents.snapshot(),online=snapshot.agents.filter(agent=>agent.online).length,total=snapshot.agents.length;
      add('Parc de postes',total&&online<total?'warn':'ok',online+' en ligne sur '+total);
    }
  }catch{}
  // Backup and free quotas: shown to administrators only (the server refuses the others).
  try{
    if(cloud?.enabled&&(cloud.isAdmin?.()||cloud.currentUser?.()?.permissions?.admin)){
      const info=await cloud.agentRequest('service/usage'),backup=info.backup,usage=info.usage,day=86400000;
      if(!backup)add('Sauvegarde','warn','Aucune sauvegarde enregistrée');
      else{const age=Date.now()-backup.at,label='Le '+new Date(backup.at).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'})+(backup.verifiedAt?' · restauration testée le '+new Date(backup.verifiedAt).toLocaleDateString('fr-FR'):'');add('Sauvegarde',!backup.ok||age>9*day?'bad':age>8*day?'warn':'ok',backup.ok?label:'Échec : '+backup.message);}
      if(!usage?.configured)add('Quotas Cloudflare','warn','Jeton de lecture absent (secret CF_ANALYTICS_TOKEN du Worker)');
      else if(usage.error)add('Quotas Cloudflare','warn','Lecture impossible : '+usage.error);
      else if(usage.requests>=usage.limits.requests*.8||usage.rowsWritten>=usage.limits.rowsWritten*.8)add('Mode économie','warn','Actif : les postes se signalent toutes les 15 min jusqu’à la remise à zéro des quotas (1 h du matin, heure de Paris)');
      else for(const [label,value,limit,unit] of [['Requêtes du jour',usage.requests,usage.limits.requests,''],['Lignes écrites du jour',usage.rowsWritten,usage.limits.rowsWritten,''],['Lignes lues du jour',usage.rowsRead,usage.limits.rowsRead,''],['Taille de la base',usage.databaseBytes/1048576,usage.limits.databaseBytes/1048576,' Mo']]){
        const ratio=limit?value/limit:0;add(label,ratio>=.8?'bad':ratio>=.5?'warn':'ok',Math.round(value).toLocaleString('fr-FR')+unit+' sur '+Math.round(limit).toLocaleString('fr-FR')+unit+' ('+Math.round(ratio*100)+' %)');
      }
    }
  }catch{}
  const admin=cloud?.enabled&&cloud.isAdmin?.();
  if(admin)try{
    for(const service of (await cloud.agentRequest('outside/status',{})).services)add(service.name,{ok:'ok',problem:'warn',unknown:'warn'}[service.state],[service.detail,...service.incidents].join(' · '));
  }catch{add('Cloudflare, GitHub, OVH et Stripe','warn','État indisponible');}
  if(!host.isConnected)return;
  host.innerHTML=rows.join('')+(admin?'<div id="phoneAlertPanel"></div>':'');
  if(admin)mountPhoneAlert(host.querySelector('#phoneAlertPanel'));
}

// What weighs the workspace down: computed here, in the browser, from the decrypted data. Each enregistrement
// handles the whole copy on the server, so a lighter space saves faster. Only the history can be emptied here.
async function loadSettingsWeight(dialog){
  const host=dialog.querySelector('#settingsWeight');if(!host)return;
  const key=state.vaultKey;
  const [items,folders,activity,settings]=await Promise.all([all('items'),all('folders'),all('activity'),all('settings')]);
  if(!host.isConnected||!itemActionSessionValid(key))return;
  const weight=workspaceWeight({items,folders,activity,settings}),top=weight.categories[0]?.bytes||1;
  const total=weight.categories.reduce((sum,row)=>sum+row.bytes,0)||1;
  host.innerHTML='<div class="data-weight-head"><h4 class="settings-group-title" title="Chaque enregistrement traite l’espace entier : plus il est léger, plus c’est rapide. Calcul fait dans ton navigateur ; rien n’est envoyé. Chaque fiche garde ses 10 dernières versions.">Ce qui pèse dans l’espace</h4><b>'+esc(formatWeight(weight.total))+'</b></div>'
    +'<div class="data-stack" role="img" aria-label="Répartition de ce qui pèse dans l’espace">'+weight.categories.map((row,index)=>'<i class="seg dc-'+index+'" style="flex:'+Math.max(row.bytes,total*.012)+'" title="'+esc(row.label)+' : '+esc(formatWeight(row.bytes))+'"></i>').join('')+'</div>'
    +'<ul class="data-legend">'+weight.categories.map((row,index)=>'<li><i class="data-dot dc-'+index+'"></i>'+esc(row.label)+' <b>'+esc(formatWeight(row.bytes))+'</b>'+(row.hint?' <small>('+esc(row.hint)+')</small>':'')+'</li>').join('')+'</ul>';
  const right=dialog.querySelector('#settingsWeightTop');
  right.innerHTML='<h4 class="settings-group-title">Les fiches les plus lourdes</h4>'
    +'<div class="settings-weight-table" role="table"><div class="settings-weight-head" role="row"><span>Fiche</span><span>Taille</span><span>Historique</span><span>Images</span><span></span></div>'
    +weight.top.map(row=>'<div role="row"><span title="'+esc(row.title)+'">'+esc(row.title)+'</span><b>'+esc(formatWeight(row.bytes))+'</b><span>'+(row.history?esc(formatWeight(row.history))+' · '+row.versions+' v.':'—')+'</span><span>'+(row.images?esc(formatWeight(row.images)):'—')+'</span><span>'+(row.history?'<button type="button" class="settings-btn" data-weight-clear="'+esc(row.id)+'" title="Vider l’historique" aria-label="Vider l’historique de '+esc(row.title)+'">Vider</button>':'')+'</span></div>').join('')+'</div>'
    +(weight.categories.find(row=>row.id==='history')?.bytes>0?'<div class="settings-file-actions"><button type="button" class="settings-btn" id="weightClearAll">Vider l’historique de toutes les fiches ('+esc(formatWeight(weight.categories.find(row=>row.id==='history').bytes))+')</button></div>':'');
  const clear=async ids=>{
    if(!await appConfirm('Les anciennes versions de '+(ids.length===1?'cette fiche':'ces '+ids.length+' fiches')+' seront supprimées définitivement. Le contenu actuel n’est pas modifié.',{title:'Vider l’historique ?',confirmLabel:'Vider',danger:true}))return;
    if(!itemActionSessionValid(key))return;
    const current=await all('items'),targets=current.filter(item=>ids.includes(item.id)&&Array.isArray(item.history)&&item.history.length);
    if(!targets.length)return;
    const records=targets.map(item=>({...item,history:[]}));
    try{
      if(db?.native)await db.batch(records.map(record=>({action:'put',store:'items',record})));
      else for(const record of records)await put('items',record);
      appNotify('Historique vidé ('+records.length+' fiche'+(records.length>1?'s':'')+').');
    }catch(error){appNotify('Historique non vidé : '+error.message,{kind:'warning'});}
    host.innerHTML='<p>Calcul de ce qui pèse dans l’espace…</p>';right.innerHTML='';loadSettingsWeight(dialog);
  };
  dialog.querySelectorAll('[data-weight-clear]').forEach(button=>button.onclick=()=>clear([button.dataset.weightClear]));
  dialog.querySelector('#weightClearAll')?.addEventListener('click',()=>clear(items.filter(item=>Array.isArray(item.history)&&item.history.length).map(item=>item.id)));
}

async function loadSettingsStorageUsage(dialog){
  const host=dialog.querySelector('#settingsStorageUsage');if(!host||host.dataset.loading||host.dataset.loaded)return;host.dataset.loading='true';
  if(typeof WolfGuardCloud==='undefined'||!WolfGuardCloud.enabled){host.innerHTML='<p class="settings-row-desc">La répartition par compte est disponible avec le service partagé.</p>';return;}
  const format=value=>new Intl.NumberFormat('fr-FR',{style:'unit',unit:value>=1048576?'megabyte':'kilobyte',maximumFractionDigits:1}).format(value/(value>=1048576?1048576:1024));
  try{const data=await WolfGuardCloud.agentRequest('storage/usage');if(!host.isConnected)return;
    const rows=[...data.accounts.map(row=>[row.name,row.bytes,row.items+' fiche(s) · '+row.folders+' dossier(s)']),[data.shared.name,data.shared.bytes,data.shared.items+' fiche(s) · '+data.shared.folders+' dossier(s)'],...(data.administrator?[['Réglages partagés',data.metadataBytes,'Métadonnées']]:[])];
    host.dataset.loaded='true';host.innerHTML='<h4 class="settings-group-title">'+(data.administrator?'Répartition de tous les comptes':'Mes espaces accessibles')+'</h4><div class="settings-storage-list">'+rows.map(([name,size,detail])=>'<div><span><strong>'+esc(name)+'</strong><small>'+esc(detail)+'</small></span><b>'+esc(format(size))+'</b></div>').join('')+'<div class="settings-storage-total"><strong>Total '+(data.administrator?'des espaces':'accessible')+'</strong><b>'+esc(format(data.totalBytes))+'</b></div></div><p class="settings-row-desc">Volume des fiches, pièces jointes chiffrées et dossiers enregistrés, hors surcoût des enveloppes de chiffrement. '+(data.administrator?'La vue globale est réservée aux administrateurs.':'Les coffres des autres comptes ne sont pas affichés.')+'</p>';
  }catch(error){if(host.isConnected)host.textContent='Répartition indisponible : '+error.message;}finally{delete host.dataset.loading;}
}
