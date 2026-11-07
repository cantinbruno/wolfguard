'use strict';

// The original UI, editors and tools stay unchanged. Only desktop storage and
// the access-code entry are adapted to an encrypted browser workspace.
const webWorkspace = (() => {
  let cryptography, storage, cloud, tabSessions, shared, tabSession, session = null, envelope = null, pendingBackup = null;
  let queue = Promise.resolve(), epoch = 0, busy = false, locking = false, releaseTab = null;
  let enteredCode = '', creationCode = '', booting = true;
  let sessionClock = null, rotating = false, cloudHeartbeat = null, sessionTimerDue = 0;
  let sharedTimer=null, sharedRefreshing=null, agentChoice=null,accountSetupActive=false,mfaWaiting=false;
  const agentChoiceKey=()=> 'wolfguard-agent-choice-v1'+(cloud?.currentUser()?.id?':'+cloud.currentUser().id:'');
  const IDLE_MS = 60 * 60000, SESSION_MS = 8 * 60 * 60000;
  function updateMFAIndicator(){
    const button=$('#settingsBtn'),mfa=cloud?.currentUser()?.mfa,pending=!!(session&&cloud?.enabled&&cloud.hasUsers()&&mfa&&!mfa.complete);
    button?.classList.toggle('web-mfa-pending',pending);if(button)button.title=pending?'Paramètres · MFA à configurer':'Paramètres';
  }
  function sessionView() { return {section: state.section, item: state.item, folder: state.folder, tool: networkToolsView.tool}; }
  function updateReloadTicket() { if (session && sessionClock) tabSession?.update(sessionClock, cloud.sessionState(), sessionView()); }
  async function rememberSession() {
    if (!session || !sessionClock) return;
    try { await tabSession.remember({key: session.key, salt: session.salt, clock: sessionClock, cloud: cloud.sessionState(), scope: cloud.enabled ? 'shared' : 'local', view: sessionView()}); }
    catch { await tabSession.forget().catch(() => {}); }
  }
  function activateSession(result, clock = {started: Date.now(), active: Date.now()}) {
    session = result; envelope = result.envelope; pendingBackup = null; db = new BrowserDatabase();
    if(cloud.enabled){
      session.cloudVersion=cloud.currentVersion();
      try{agentChoice=sessionStorage.getItem(agentChoiceKey());}catch{}
      if(agentChoice===null){agentChoice=result.payload.settings.find(row=>row.key==='scanAgentId')?.value||'';try{sessionStorage.setItem(agentChoiceKey(),agentChoice);}catch{}}
      clearInterval(sharedTimer);sharedTimer=setInterval(()=>refreshShared(),10000);
    }
    const wall = Date.now(), mono = performance.now();
    sessionClock = {...clock, monotonicStart: mono - (wall - clock.started), monotonicActive: mono - (wall - clock.active)};
    armSessionTimer();
    if (cloud.enabled) { clearInterval(cloudHeartbeat); cloudHeartbeat = setInterval(() => { if (session && !sessionExpired()) cloud.touch().catch(() => lock()); }, 25000); }
    resetSessionSettings(result.payload.settings); connectedWorkspaceReady = true; portableFileName = cloud.enabled ? 'Espace partagé chiffré' : 'Espace local chiffré';
    state.vaultKey = result.key; sessionAccessCode = '';
    topNavigation.refresh?.();
    updateMFAIndicator();
  }
  async function resumeAfterReload() {
    let claimed = false;
    try {
      const saved = await tabSession.restore(cloud.enabled ? 'shared' : 'local');
      if (!saved) return false;
      const generation = epoch;
      await claimTab(); claimed = true;
      let latest = envelope;
      if (cloud.enabled) {
        cloud.restoreSession(saved.cloud);
        const identity=await cloud.me();if(!identity.usersEnabled)throw new Error('Crée le compte administrateur à la connexion.');
        latest = cryptography.validateEnvelope(await cloud.load());
      }
      const result = await cryptography.openWithKey(latest, saved.key, saved.salt);
      result.payload = await upgrade(result);
      if (generation !== epoch || !tabSessions.validClock(saved.clock)) throw new Error('Session expirée.');
      if (cloud.enabled) {
        if (envelope && envelope.iv !== latest.iv) await storage.preserve(envelope);
        await storage.cacheShared(latest,cloud.currentVersion());
      }
      activateSession(result, saved.clock);
      // Scan renderers need an active workspace while their async data loads.
      // Keep it invisible until the restored section has finished rendering.
      $('#app').style.visibility = 'hidden'; $('#app').classList.remove('hidden');
      const section = workspaceModules.allows(saved.view?.section) ? saved.view.section : workspaceModules.landingSection;
      const item = safeId(saved.view?.item) ? await get('items', saved.view.item) : null;
      const folder = safeId(saved.view?.folder) ? await get('folders', saved.view.folder) : null;
      await openSection(section, null, {resume: {section, item: item && !item.deletedAt && workspaceModules.allowsItem(item) ? item.id : null, folder: folder && !folder.deletedAt ? folder.id : null, tool: saved.view?.tool}});
      if (generation !== epoch || sessionExpired()) throw new Error('Session expirée.');
      await rememberSession();
      if (generation !== epoch || !session) return false;
      $('#connectionGate').classList.add('hidden'); $('#lock').classList.add('hidden'); $('#app').classList.remove('hidden');
      saveStatus(savedMessage());
      return true;
    } catch {
      if (session) await lock();
      else { await tabSession.forget({tabOnly: !claimed}).catch(() => {}); cloud.clear(); release(); }
      return false;
    } finally {
      $('#app').style.removeProperty('visibility');
    }
  }
  function sessionExpired() {
    if (!session || !sessionClock) return false;
    const wall=Date.now(), mono=performance.now(), clock=sessionClock;
    return wall<clock.started || wall<clock.active || wall-clock.active>=IDLE_MS || mono-clock.monotonicActive>=IDLE_MS || wall-clock.started>=SESSION_MS || mono-clock.monotonicStart>=SESSION_MS;
  }
  function assertFreshSession() {
    if (sessionExpired()) { lock(); throw new Error('Session expirée. Saisis à nouveau ton code.'); }
  }
  function armSessionTimer() {
    if (!session || !sessionClock) { clearTimeout(autoLockTimer); autoLockTimer=null; sessionTimerDue=0; return; }
    const wall=Date.now(),mono=performance.now(),clock=sessionClock;
    const remaining=Math.min(IDLE_MS-(wall-clock.active),IDLE_MS-(mono-clock.monotonicActive),SESSION_MS-(wall-clock.started),SESSION_MS-(mono-clock.monotonicStart));
    const delay=Math.max(1,remaining),due=mono+delay;
    // An earlier pending check is safe to keep: it rechecks the exact deadlines
    // and rearms itself if needed. Activity still updates both clocks on every
    // trusted event, without recreating a timer on every pointer movement.
    if(autoLockTimer!==null && sessionTimerDue>0 && sessionTimerDue<=due)return;
    clearTimeout(autoLockTimer);sessionTimerDue=due;
    autoLockTimer=setTimeout(()=>{autoLockTimer=null;sessionTimerDue=0;if(sessionExpired())lock();else armSessionTimer();},delay);
  }
  let attemptState = {failures:0,blockedUntil:0}, attemptScope = '', attemptTimer = null, attemptsUnavailable=false;
  const attemptChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('wolfguard-access-attempts') : null;
  const accessScope = () => cloud?.enabled ? 'shared' : (pendingBackup || envelope)?.salt || '';
  const accessBlocked = () => attemptsUnavailable || (attemptScope === accessScope() && attemptState.blockedUntil > Date.now());
  async function loadAttempts() {
    const scope=accessScope(), state=await storage.readAttempts(scope);
    if(scope===accessScope()){attemptScope=scope;attemptState=state;attemptsUnavailable=false;}
  }
  const announceAttempts = scope => attemptChannel?.postMessage({scope});
  const originalSettings = openSettings;
  // Keep saved Checklist records readable after restoring the vault interface.
  const types = new Set(['task','vault','memo','procedure','personal','protocol','command','mail','report','template']);
  const safeId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value);

  function validate(snapshot) {
    if (!snapshot || !STORES.every(store => Array.isArray(snapshot[store]))) throw new Error('La sauvegarde ne contient pas un espace WolfGuard complet.');
    for (const store of STORES) {
      if (snapshot[store].length > 50000) throw new Error('Sauvegarde trop volumineuse.');
      const ids = new Set();
      for (const record of snapshot[store]) {
        if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('Enregistrement invalide.');
        const id = store === 'settings' ? record?.key : record?.id;
        if ((store === 'settings' ? typeof id !== 'string' || id.length > 200 : !safeId(id)) || ids.has(id)) throw new Error('Identifiant de fiche invalide.');
        ids.add(id);
        for (const field of ['folderId','parentId','itemId','consolidatedInto']) if (record[field] != null && !safeId(record[field])) throw new Error('Lien de fiche invalide.');
        if (store === 'items' && (!types.has(record.type) || typeof record.title !== 'string')) throw new Error('Type de fiche invalide.');
        if (record.tags != null && (!Array.isArray(record.tags) || record.tags.length>256 || record.tags.some(tag=>typeof tag!=='string' || tag.length>200))) throw new Error('Étiquettes invalides.');
        if (record.linkedItemIds != null && (!Array.isArray(record.linkedItemIds) || record.linkedItemIds.some(id=>!safeId(id)))) throw new Error('Liens de fiches invalides.');
        if (store === 'items' && record.type === 'task' && (record.title.length > 300 || typeof record.content !== 'string' || record.content.length > 10000 || typeof record.completed !== 'boolean' || !['low','normal','high'].includes(record.priority) || typeof record.dueDate !== 'string' || (record.dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(record.dueDate)))) throw new Error('Tâche invalide.');
        if (store === 'folders' && (typeof record.name !== 'string' || typeof record.section !== 'string')) throw new Error('Dossier invalide.');
        if (record.attachments && (!Array.isArray(record.attachments) || record.attachments.some(file => typeof file?.name !== 'string' || (file.dataUrl && !/^data:[\w.+-]+\/[\w.+-]+(?:;charset=[^;,]+)?;base64,/i.test(file.dataUrl))))) throw new Error('Pièce jointe invalide.');
      }
    }
    const folders = new Map(snapshot.folders.map(folder => [folder.id, folder]));
    for (const folder of folders.values()) {
      const seen = new Set([folder.id]); let parent = folder.parentId;
      while (parent && folders.has(parent)) { if (seen.has(parent)) throw new Error('Cycle dans les dossiers.'); seen.add(parent); parent = folders.get(parent).parentId; }
    }
    return snapshot;
  }
  const saveStatus = message => { $('#webSaveLabel').textContent = message;$('#webSharedRefresh').hidden=!cloud?.enabled||!session; };
  const savedMessage = () => cloud?.enabled ? 'Enregistré · Synchronisé et chiffré' : 'Enregistré · Chiffré sur cet appareil';
  function resetSessionSettings(records){resetSettingsCache(records);if(cloud?.enabled&&agentChoice!==null)settingsCache.set('scanAgentId',agentChoice);}
  function canRefreshShared(){
    return session&&!busy&&!locking&&!rotating&&!document.hidden&&state.mode!=='edit'&&primaryWorkspaces.memo?.state.mode!=='edit'&&!sectionTransition.active&&!$('#modalRoot')?.children.length&&!document.querySelector('.app-dialog[open]')&&!document.activeElement?.matches('input,textarea,select,[contenteditable="true"]')&&!window.getSelection()?.toString();
  }
  async function refreshShared({manual=false}={}){
    if(!cloud?.enabled||!session)return false;
    if(sharedRefreshing)return sharedRefreshing;
    if(!canRefreshShared()){if(manual)saveStatus('Brouillon ou formulaire ouvert · Actualisation après sa fermeture');return false;}
    const current=session,generation=epoch;
    const fresh=()=>session===current&&epoch===generation&&!sessionExpired();
    const work=queue.then(async()=>{
      if(!fresh()||!canRefreshShared())return false;
      const latest=await cloud.refresh(current.cloudVersion);
      if(!latest||!fresh()||!canRefreshShared())return false;
      const version=cloud.currentVersion(),result=await cryptography.openWithKey(latest,current.key,current.salt);
      validate(result.payload);
      if(!fresh()||!canRefreshShared())return false;
      const changed=!shared.sameValue(current.payload.items,result.payload.items)||!shared.sameValue(current.payload.folders,result.payload.folders);
      await storage.cacheShared(result.envelope,version);
      if(!fresh())return false;
      Object.assign(current,result,{cloudVersion:version});envelope=result.envelope;
      resetSessionSettings(result.payload.settings);window.workspaceSearch?.invalidate();updateReloadTicket();
      if(primaryWorkspaces.memo?.state.mode!=='edit')primaryWorkspaces.memo=null;
      saveStatus('À jour · Espace partagé chiffré');
      return changed;
    });
    queue=work.catch(()=>{});
    sharedRefreshing=(async()=>{
      try{
        const changed=await work;
        // Scans and remote sessions keep their own live DOM and connections.
        if(changed&&fresh()&&canRefreshShared()&&['library','vault'].includes(state.section)){
          if(state.item&&!current.payload.items.some(row=>row.id===state.item&&!row.deletedAt))state.item=null;
          saveExplorerScroll();const content=$('#content');
          const scrolls=[...content.querySelectorAll('[id]')].filter(node=>node.scrollTop||node.scrollLeft).map(node=>({id:node.id,top:node.scrollTop,left:node.scrollLeft}));
          content.inert=true;
          try{await renderWorkspace();if(fresh())for(const position of scrolls){const node=document.getElementById(position.id);if(node){node.scrollTop=position.top;node.scrollLeft=position.left;}}}
          finally{content.inert=false;}
        }
        if(manual&&fresh()&&!changed)saveStatus('À jour · Espace partagé chiffré');
        return changed;
      }catch(error){
        console.warn('Actualisation de l’espace partagé impossible.',error);
        if(fresh()){
          if(error.code==='CLOUD_ACCESS'||error.code==='INVALID_ACCESS_CODE')await lock();
          else saveStatus('Synchronisation indisponible · Réessaie dans quelques instants');
        }
        return false;
      }finally{sharedRefreshing=null;}
    })();
    return sharedRefreshing;
  }
  const gateExists = () => !!(pendingBackup || envelope) || (cloud?.enabled && (cloud.isInitialized()!==false || !cloud.canActivate()));
  async function claimTab() {
    if(cloud.enabled)return;
    if (releaseTab) return;
    if (!navigator.locks) throw new Error('Un navigateur récent avec Web Locks est nécessaire.');
    await new Promise((resolve,reject) => {
      navigator.locks.request('wolfguard-web-editor', {ifAvailable:true}, async lock => {
        if (!lock) { reject(new Error('Cet espace est déjà ouvert dans un autre onglet. Verrouille-le avant de continuer ici.')); return; }
        await new Promise(release => { releaseTab = release; resolve(); });
      }).catch(reject);
    });
  }
  function release() { releaseTab?.(); releaseTab = null; }
  async function cacheSnapshot(value,expectedRevision) {
    try{if(cloud.enabled)await storage.cacheShared(value,cloud.currentVersion());else await storage.write(value,expectedRevision);}
    catch(error){
      if(cloud.enabled && session){
        // The server already committed. Continuing with an older payload or
        // key could overwrite the new snapshot, especially after code rotation.
        queueMicrotask(()=>lock());
        throw new Error('La copie partagée est enregistrée. Rouvre WolfGuard pour la récupérer sur cet appareil.');
      }
      throw error;
    }
  }
  async function commit(change,{backupOrganization=false,editBase=null,replace=false}={}) {
    assertFreshSession();
    const current = session, generation = epoch;
    if (!current) throw new Error('Espace verrouillé.');
    saveStatus('Enregistrement…');
    const work = queue.then(async () => {
      if (session !== current || generation !== epoch) throw new Error('Espace verrouillé.');
      assertFreshSession();
      const base=structuredClone(current.payload);
      if(editBase){const index=base.items.findIndex(row=>row.id===editBase.id);if(index<0)base.items.push(structuredClone(editBase));else base.items[index]=structuredClone(editBase);}
      let payload = structuredClone(base);
      const result = change(payload);
      validate(payload);
      window.WolfGuardAccess?.assertChanges(base,payload);
      for(const version of Array.isArray(backupOrganization)?backupOrganization:backupOrganization?[backupOrganization]:[])await storage.preserveOrganization(current.envelope,version);
      let encrypted = await cryptography.seal(payload,current.key,current.salt,current.envelope.revision+1);
      if(cloud.enabled){
        const wanted=payload,recovery=encrypted;
        try{
          for(let attempt=0;attempt<3;attempt++){
            const latest=await cryptography.openWithKey(await cloud.load(),current.key,current.salt);validate(latest.payload);
            if(session!==current||generation!==epoch)throw new Error('Espace verrouillé.');
            if(replace&&!shared.sameValue(base,latest.payload))throw shared.sharedConflict();
            payload=validate(shared.mergeWorkspace(base,wanted,latest.payload));
            encrypted=await cryptography.seal(payload,current.key,current.salt,latest.envelope.revision+1);
            assertFreshSession();if(session!==current||generation!==epoch)throw new Error('Espace verrouillé.');
            try{await cloud.save(encrypted);break;}catch(error){if(error.code!=='CLOUD_CONFLICT'||attempt===2)throw error;}
          }
        }catch(error){await storage.preserve(recovery,true);if(error.code==='CLOUD_ACCESS'||error.code==='INVALID_ACCESS_CODE')queueMicrotask(()=>lock());throw error;}
        if(session!==current || generation!==epoch)throw new Error('Espace verrouillé. La copie distante est enregistrée.');
      }
      await cacheSnapshot(encrypted,current.envelope.revision);
      current.payload = payload; current.envelope = encrypted; envelope = encrypted;
      if(cloud.enabled)current.cloudVersion=cloud.currentVersion();
      if (session === current) { resetSessionSettings(payload.settings); window.workspaceSearch?.invalidate(); saveStatus(savedMessage()); updateReloadTicket(); }
      return result;
    });
    queue = work.catch(() => {});
    return work.catch(error => { if (session === current) saveStatus('Échec de l’enregistrement'); throw error; });
  }
  class BrowserDatabase {
    constructor() { this.native = true; }
    async get(store,id) { assertFreshSession();await queue;assertFreshSession();if(cloud.enabled&&store==='settings'&&id==='scanAgentId')return {key:id,value:agentChoice};return structuredClone(session?.payload[store]?.find(record => (store === 'settings' ? record.key : record.id) === id)); }
    async all(store) { assertFreshSession();await queue;assertFreshSession();return structuredClone(session?.payload[store] || []); }
    readOnly(store) { return this.all(store); }
    storageFiles() { return [{id:'main',name:cloud?.enabled?'Espace partagé chiffré':'Espace local chiffré',path:location.origin,itemCount:session?.payload.items.length || 0}]; }
    batch(operations) {
      assertFreshSession();
      const records = structuredClone(operations).filter(operation=>{
        if(cloud.enabled&&operation.store==='settings'&&(operation.record?.key==='scanAgentId'||operation.id==='scanAgentId')){
          const choice=operation.action==='delete'?'':String(operation.record?.value||'');
          sessionStorage.setItem(agentChoiceKey(),choice);agentChoice=choice;settingsCache.set('scanAgentId',choice);return false;
        }
        if(cloud.enabled&&!cloud.isAdmin()&&operation.store==='activity')return false;
        if(cloud.enabled&&!cloud.isAdmin()&&operation.store==='settings'){
          const id=operation.record?.key||operation.id;if(id){const value=operation.action==='delete'?null:operation.record?.value;settingsCache.set(id,value);try{sessionStorage.setItem('wolfguard-pref:'+cloud.currentUser().id+':'+id,JSON.stringify(value));}catch{}}return false;
        }
        return true;
      });
      if(!records.length)return Promise.resolve(true);
      const backupVersion=records.some(operation=>operation.store==='settings' && operation.record?.key==='memo-form-cleanup-version')?3:records.some(operation=>operation.store==='settings' && operation.record?.key==='memo-mail-cleanup-version')?2:records.find(operation=>operation.store==='settings' && operation.record?.key==='memo-folder-organization-version')?.record.value||false;
      const backupOrganization=[...(records.some(operation=>operation.store==='settings'&&operation.record?.key==='memo-consolidation-version')?[5]:[]),...(records.some(operation=>operation.store==='settings'&&operation.record?.key==='procedure-technology-organization-version')?[4]:[]),...(backupVersion?[backupVersion]:[])];
      return commit(payload => {
        for (const operation of records) {
          if (!STORES.includes(operation.store)) throw new Error('Collection invalide.');
          const store = operation.store, field = store === 'settings' ? 'key' : 'id';
          if (operation.action === 'clear') payload[store] = [];
          else if (operation.action === 'delete') payload[store] = payload[store].filter(record => record[field] !== operation.id);
          else if (operation.action === 'put') {
            const index = payload[store].findIndex(record => record[field] === operation.record[field]);
            if (index < 0) payload[store].push(operation.record); else payload[store][index] = operation.record;
          } else throw new Error('Opération de stockage invalide.');
        }
        return true;
      },{backupOrganization});
    }
    deleteItem(id) { return commit(payload => {
      payload.items = payload.items.filter(record => record.id !== id);
      for (const record of payload.items) if (record.linkedItemIds) record.linkedItemIds = record.linkedItemIds.filter(target => target !== id);
      payload.activity = payload.activity.filter(record => record.itemId !== id);
    }); }
    updateItem(id,update) { if(window.WolfGuardAccess?.restricted()){const item=session.payload.items.find(row=>row.id===id);if(item&&!WolfGuardAccess.action(item,'edit','items',session.payload.folders)){const changed=structuredClone(item);update(changed);const before=structuredClone(item);for(const field of ['viewCount','lastViewedAt']){delete changed[field];delete before[field];}if(!shared.sameValue(before,changed)){try{WolfGuardAccess.reject();}catch(error){return Promise.reject(error);}}return Promise.resolve(structuredClone(item));}}return commit(payload => { const item = payload.items.find(record => record.id === id && !isDeleted(record)); if (item) update(item); return structuredClone(item); }); }
    saveEditedItem(item,base) { return commit(payload=>{const index=payload.items.findIndex(row=>row.id===item.id);if(index<0)payload.items.push(structuredClone(item));else payload.items[index]=structuredClone(item);return true;},{editBase:base}); }
    async flush() { await queue; return true; }
  }
  async function seed() {
    const snapshot = {version:2,items:[],folders:[],settings:[{key:'autoLockMinutes',value:5}],activity:[]};
    const files = ['technical-library.json','technical-library-extra.json','technical-library-network-cyber.json'];
    const items = new Map(), folders = new Map();
    for (const file of files) {
      const response = await fetch('data/'+file);
      if (!response.ok) throw new Error('Bibliothèque fournie inaccessible. Réessaie après le chargement du site.');
      const data = await response.json();
      for (const record of data.items || []) items.set(record.id,record);
      for (const record of data.folders || []) folders.set(record.id,record);
    }
    snapshot.items = [...items.values()]; snapshot.folders = [...folders.values()];
    return validate(snapshot);
  }
  async function upgrade(result) {
    const source = result.payload;
    if (Array.isArray(source.settings)) return validate(source);
    // Preserve spaces created with the previous, simplified web release.
    if (source.version !== 1 || !Array.isArray(source.items) || !Array.isArray(source.folders)) throw new Error('Ancienne sauvegarde incompatible.');
    const payload = {version:2,items:[],folders:source.folders.map(folder => ({id:folder.id,name:folder.name,parentId:null,section:folder.section === 'vault' ? 'vault' : 'library'})),settings:[{key:'autoLockMinutes',value:5}],activity:[]};
    for (const item of source.items) {
      const record = {id:item.id,type:item.type,title:item.title,folderId:item.folder || null,updatedAt:item.updatedAt,createdAt:item.updatedAt,tags:[]};
      if (item.type === 'vault') { record.vaultBlobEnc = await encryptBlobWithKey(JSON.stringify({username:item.username,password:item.password,url:item.url,host:'',notes:item.content,custom:[]}),result.key); record.encryptionVersion=2; }
      else { record.type='memo'; record.content='<p>'+esc(item.content).replace(/\n/g,'<br>')+'</p>'; record.unifiedDocument=true; record.commandBlocks=[]; record.attachments=[]; }
      payload.items.push(record);
    }
    return validate(payload);
  }
  function renderKeypad() {
    if(!$('#webAccessForm')||accountSetupActive)return;
    $('#webUsernameRow').hidden=true;
    const exists=gateExists();
    $('#lock .access-heading h2').textContent=pendingBackup ? 'Ouvrir une sauvegarde' : exists ? '' : creationCode ? 'Confirmer le code' : 'Créer le code de la base';
    $('#lock .access-heading').classList.toggle('web-empty-heading',exists && !pendingBackup);
    $('#pinDots').classList.remove('hidden');
    $('#keypad').classList.remove('hidden');
    $('#webAccessForm').hidden=true;
    $('.web-access-actions').hidden=!pendingBackup;
    $('#pinDots').setAttribute('aria-label',enteredCode.length+' chiffres saisis sur 8');
    const blocked=accessBlocked();
    $('#pinDots').querySelectorAll('.dot').forEach((dot,index)=>{
      dot.classList.toggle('on',index<enteredCode.length);
      dot.classList.toggle('is-next',index===enteredCode.length && !busy && !blocked);
    });
    $('#lock').classList.toggle('is-checking',busy && !locking);
    $('#lock').classList.toggle('is-blocked',blocked);
    const hint=$('#webKeyHint');
    if(hint)hint.textContent=booting?'Chargement de ton espace…':busy?'Vérification du code…':blocked?'Accès temporairement suspendu':'';
    $('#keypad').querySelectorAll('button').forEach(button=>{button.disabled=busy || locking || booting || blocked;});
    $('#webUnlock').disabled=busy || locking || booting || blocked;
    $('#webCancelRestore').disabled=busy || locking || booting;
    $('#lock').setAttribute('aria-busy',String(busy || locking || booting));
    clearTimeout(attemptTimer);attemptTimer=null;
    if(attemptsUnavailable){
      $('#lockError').textContent='Le contrôle des tentatives est indisponible. Vérifie le stockage du navigateur puis recharge la page.';
    }else if(blocked){
      $('#lockError').dataset.accessTimeout='true';
      $('#lockError').textContent='Code incorrect. Réessaie dans '+Math.ceil((attemptState.blockedUntil-Date.now())/1000)+' s.';
      if(!$('#lock').classList.contains('hidden'))attemptTimer=setTimeout(renderKeypad,Math.min(1000,attemptState.blockedUntil-Date.now()));
    }else if($('#lockError').dataset.accessTimeout){
      delete $('#lockError').dataset.accessTimeout;$('#lockError').textContent='';
    }
  }
  function showGate() {
    const exists = gateExists();
    $('#webUsername').value='';
    $('#connectionGate').classList.add('hidden'); $('#lock').classList.remove('hidden'); $('#app').classList.add('hidden');
    enteredCode=''; creationCode='';
    $('#webConfirmRow').hidden=true; $('#webConfirm').required=!exists;
    $('#webPassword').autocomplete=exists ? 'current-password' : 'new-password';
    $('#webPassword').minLength=exists ? 1 : 8;
    $('#webPassword').maxLength=exists ? 1024 : 8;
    $('#webPassword').inputMode='numeric';
    if (exists) $('#webPassword').removeAttribute('pattern'); else $('#webPassword').pattern='[0-9]{8}';
    $('.web-access-hint').textContent='Saisis l’ancien mot de passe de cette base ou de cette sauvegarde.';
    $('#webUnlock').textContent=exists ? 'Déverrouiller' : 'Créer et ouvrir';
    $('#webUnlock').disabled=busy || locking;
    $('#webCancelRestore').hidden=!pendingBackup;
    $('#webPassword').value=''; $('#webConfirm').value=''; $('#lockError').textContent='';
    renderKeypad();
    $('#lock').tabIndex=-1;
    $('#lock').focus({preventScroll:true});
  }
  async function keypadKey(key) {
    if (busy || locking || booting || accountSetupActive || accessBlocked() || $('#lock').classList.contains('hidden') || document.querySelector('.app-dialog[open]')) return;
    const pressed=$('#keypad').querySelector('[data-key="'+key+'"]');
    if(pressed){pressed.classList.add('is-pressed');setTimeout(()=>pressed.classList.remove('is-pressed'),130);}
    $('#lockError').textContent='';
    if (key==='C') { enteredCode=''; creationCode=''; }
    else if (key==='Backspace') enteredCode=enteredCode.slice(0,-1);
    else if (/^[0-9]$/.test(key) && enteredCode.length<8) enteredCode+=key;
    else return;
    renderKeypad();
    if (enteredCode.length!==8) return;
    const exists=gateExists();
    if (!exists && !creationCode) { creationCode=enteredCode; enteredCode=''; renderKeypad(); return; }
    if (!exists && enteredCode!==creationCode) {
      enteredCode=''; creationCode=''; renderKeypad(); $('#lockError').textContent='Les codes ne correspondent pas. Choisis à nouveau ton code.'; return;
    }
    $('#webPassword').value=exists ? enteredCode : creationCode;
    $('#webConfirm').value=exists ? '' : enteredCode;
    await authenticate({preventDefault(){}});
  }
  function waitForPhone(info){
    return new Promise((resolve,reject)=>{
      const dialog=document.createElement('dialog');dialog.className='app-dialog web-push-dialog';dialog.setAttribute('aria-labelledby','webPushTitle');
      dialog.innerHTML='<h2 id="webPushTitle">Valide sur ton téléphone</h2><p>Une notification WolfGuard a été envoyée. Vérifie ce numéro avant d’approuver :</p><strong class="web-push-number">'+esc(info.displayCode)+'</strong><p role="status">En attente de ton approbation…</p><div class="app-dialog-actions"><button type="button" id="webPushRecovery">Utiliser un code de secours</button><button type="button" id="webPushCancel">Annuler</button></div>';
      document.body.append(dialog);dialog.showModal();let done=false,timer;
      if(info.deliveryFailed)dialog.querySelector('p').textContent='La notification est indisponible. Tu peux utiliser ton code Authenticator de secours.';
      const finish=(value,error)=>{if(done)return;done=true;clearTimeout(timer);dialog.close();dialog.remove();if(error)reject(error);else resolve(value);};
      const cancel=recovery=>{if(info.ticket)cloud.cancelPush(info.ticket).catch(()=>{});finish(recovery?{recovery:true}:null,recovery?null:new Error('Connexion annulée.'));};
      dialog.querySelector('#webPushCancel').onclick=()=>cancel(false);dialog.querySelector('#webPushRecovery').onclick=()=>cancel(true);dialog.oncancel=event=>{event.preventDefault();cancel(false);};
      const poll=async()=>{
        if(done)return;
        try{
          if(Date.now()>=info.expiresAt)throw new Error('La demande a expiré. Recommence la connexion.');
          const result=await cloud.pollPush(info.ticket);if(done){if(!result.pending)cloud.clear();return;}
          if(!result.pending){finish(result);return;}
          timer=setTimeout(poll,2000);
        }catch(error){finish(null,error);}
      };
      if(info.deliveryFailed)dialog.querySelector('[role=status]').textContent=info.message||'La notification n’a pas pu être envoyée. Utilise un code de secours.';else poll();
    });
  }
  function drawAuthenticatorQR(canvas,uri){
    const qr=qrcodegen.QrCode.encodeText(uri,qrcodegen.QrCode.Ecc.MEDIUM),scale=4,border=4;canvas.width=canvas.height=(qr.size+border*2)*scale;
    const context=canvas.getContext('2d');context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.fillStyle='#000';for(let y=0;y<qr.size;y++)for(let x=0;x<qr.size;x++)if(qr.getModule(x,y))context.fillRect((x+border)*scale,(y+border)*scale,scale,scale);
  }
  async function registerCurrentPhone(publicKey,submit){
    if(!('Notification' in window&&'serviceWorker' in navigator&&'PushManager' in window))throw new Error('Ouvre WolfGuard sur ton téléphone. Sur iPhone, ajoute le lien privé à l’écran d’accueil puis ouvre cette icône.');
    const permission=Notification.requestPermission();
    if(await permission!=='granted')throw new Error('Autorise les notifications pour associer ce téléphone.');
    const registration=await navigator.serviceWorker.register('/push-worker.js',{scope:'/',updateViaCache:'none'});await navigator.serviceWorker.ready;
    let subscription=await registration.pushManager.getSubscription();if(!subscription)subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:WolfGuardPhone.bytes(publicKey)});
    const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']),deviceId=[...crypto.getRandomValues(new Uint8Array(16))].map(n=>n.toString(16).padStart(2,'0')).join('');
    await WolfGuardPhone.save({id:deviceId,key:keys.privateKey});
    return submit({deviceId,subscription:subscription.toJSON(),publicKey:await crypto.subtle.exportKey('jwk',keys.publicKey)});
  }
  function enrollRequiredPhone(info,password){
    return new Promise((resolve,reject)=>{
      const dialog=document.createElement('dialog');dialog.className='app-dialog web-mfa-enrollment';dialog.setAttribute('aria-labelledby','webPhoneEnrollTitle');
      dialog.innerHTML='<span class="web-mfa-required-label">VALIDATION PRINCIPALE · OBLIGATOIRE</span><h2 id="webPhoneEnrollTitle">Associe ton téléphone</h2><p>Les prochaines connexions se valideront par une notification <strong>Approuver / Refuser</strong>. Le code Authenticator reste uniquement une solution de secours.</p><p>Sur ton téléphone, ouvre ton lien privé WolfGuard, connecte-toi à ton propre compte, puis appuie sur « Associer ce téléphone ». Sur iPhone, ajoute d’abord le lien à l’écran d’accueil et ouvre cette icône. Sur Android, autorise les notifications dans Chrome.</p><p id="webPhoneEnrollStatus" role="status"></p><div class="app-dialog-actions"><button type="button" id="webPhoneEnrollCopy">Copier mon lien privé</button><button type="button" class="primary" id="webPhoneEnrollRegister">Associer ce téléphone</button><button type="button" id="webPhoneEnrollContinue">J’ai associé mon téléphone</button><button type="button" id="webPhoneEnrollCancel">Annuler</button></div>';
      document.body.append(dialog);dialog.showModal();let done=false,working=false;
      const status=dialog.querySelector('[role=status]'),register=dialog.querySelector('#webPhoneEnrollRegister'),next=dialog.querySelector('#webPhoneEnrollContinue');
      register.disabled=!info.configured;if(!info.configured)status.textContent='Le service de notifications est indisponible. Réessaie plus tard.';
      const finish=(value,error)=>{if(done)return;done=true;password='';info.enrollmentTicket='';dialog.close();dialog.remove();if(error)reject(error);else resolve(value);};
      const cancel=()=>finish(null,new Error('Configuration du téléphone annulée. Reconnecte-toi pour la reprendre.'));
      dialog.oncancel=event=>{event.preventDefault();cancel();};dialog.querySelector('#webPhoneEnrollCancel').onclick=cancel;
      dialog.querySelector('#webPhoneEnrollCopy').onclick=async()=>{const url=new URL(location.href);url.hash='';status.textContent=await copyText(url.href)?'Lien copié. Ouvre-le sur ton téléphone et connecte-toi à ton compte.':'Copie impossible. Ouvre ton lien privé habituel sur le téléphone.';};
      async function connect(){const result=await cloud.login(password);if(done){if(result.token)cloud.clear();return;}if(!result.pushRequired)throw new Error('Termine l’association sur ton téléphone, puis réessaie.');finish(result);}
      next.onclick=async()=>{if(working)return;working=true;next.disabled=true;try{await connect();}catch(error){if(!done)status.textContent=error.message;}finally{working=false;if(next.isConnected)next.disabled=false;}};
      register.onclick=async()=>{
        if(working)return;working=true;register.disabled=true;next.disabled=true;status.textContent='Association du téléphone…';
        try{await registerCurrentPhone(info.publicKey,value=>cloud.registerInitialPhone(info.enrollmentTicket,value));if(done)return;status.textContent='Téléphone associé. Confirme maintenant la notification de connexion.';await connect();}
        catch(error){if(!done)status.textContent=error.message;}
        finally{working=false;if(register.isConnected){register.disabled=!info.configured;next.disabled=false;}}
      };
    });
  }
  function enrollRequiredMFA(info,password){
    return new Promise((resolve,reject)=>{
      const dialog=document.createElement('dialog');dialog.className='app-dialog web-mfa-enrollment';dialog.setAttribute('aria-labelledby','webEnrollTitle');
      dialog.innerHTML='<span class="web-mfa-required-label">OBLIGATOIRE · PROPRE À TON COMPTE</span><h2 id="webEnrollTitle">Prépare ton code de secours MFA</h2><p>'+esc(info.username)+' · Aucun accès à l’espace avant la validation des six chiffres.</p><p>Ajoute un compte dans ton application Authenticator et scanne ce QR code.</p><canvas id="webEnrollQR" role="img" aria-label="QR code personnel Authenticator"></canvas><label>Ou saisis cette clé temporelle (TOTP)<input id="webEnrollSecret" readonly spellcheck="false" value="'+esc(info.secret)+'"></label><button type="button" class="settings-btn" id="webEnrollCopy">Copier la clé</button><form id="webEnrollForm"><label>Code Authenticator de 6 chiffres<input id="webEnrollOTP" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" minlength="6" maxlength="6" required></label><p role="alert" id="webEnrollError"></p><div class="app-dialog-actions"><button type="button" id="webEnrollCancel">Annuler</button><button type="submit" class="primary">Valider ma MFA</button></div></form>';
      document.body.append(dialog);drawAuthenticatorQR(dialog.querySelector('#webEnrollQR'),info.uri);dialog.showModal();let done=false,working=false;
      const finish=(value,error)=>{if(done)return;done=true;password='';info.secret='';info.uri='';dialog.querySelectorAll('input,textarea').forEach(input=>input.value='');dialog.close();dialog.remove();if(error)reject(error);else resolve(value);};
      const cancel=()=>finish(null,new Error('Configuration MFA annulée. Reconnecte-toi pour la reprendre.'));
      dialog.oncancel=event=>{event.preventDefault();cancel();};dialog.querySelector('#webEnrollCancel').onclick=cancel;
      dialog.querySelector('#webEnrollCopy').onclick=()=>copyText(info.secret);
      dialog.querySelector('form').onsubmit=async event=>{
        event.preventDefault();if(working)return;working=true;const button=dialog.querySelector('[type=submit]');button.disabled=true;
        try{
          const result=await cloud.login(password,undefined,dialog.querySelector('#webEnrollOTP').value);if(done){cloud.clear();return;}
          if((!result.token&&!result.phoneSetupRequired)||!Array.isArray(result.recoveryCodes))throw new Error('La configuration a changé. Recommence la connexion.');
          info.secret='';info.uri='';password='';
          dialog.innerHTML='<h2 id="webEnrollTitle">Ton code de secours est prêt</h2><p>Ton Authenticator est prêt en secours. Associe maintenant ton téléphone pour approuver les connexions par notification.</p><p>Enregistre ces codes de secours dans un endroit sûr. Chaque code ne peut servir qu’une fois si tu perds ton téléphone.</p><textarea id="webEnrollRecovery" readonly rows="8" aria-label="Codes de secours personnels"></textarea><label class="web-mfa-backup-check"><input id="webEnrollSaved" type="checkbox">J’ai enregistré mes codes de secours</label><div class="app-dialog-actions"><button type="button" class="primary" id="webEnrollContinue" disabled>Continuer</button></div>';
          dialog.querySelector('textarea').value=result.recoveryCodes.join('\n');delete result.recoveryCodes;
          dialog.querySelector('#webEnrollSaved').onchange=event=>dialog.querySelector('#webEnrollContinue').disabled=!event.target.checked;
          dialog.querySelector('#webEnrollContinue').onclick=()=>finish(result);
          dialog.oncancel=event=>{event.preventDefault();cloud.clear();cancel();};
        }catch(error){if(!done){dialog.querySelector('#webEnrollError').textContent=error.message;dialog.querySelector('#webEnrollOTP').value='';}}
        finally{working=false;if(button.isConnected)button.disabled=false;}
      };
      dialog.querySelector('#webEnrollOTP').focus();
    });
  }
  async function openShared(password) {
    if(!/^[0-9]{8}$/.test(password))throw new Error('Le partage utilise ton code de 8 chiffres.');
    await cloud.status();
    let result, remote=false;
    const previous=envelope;
    if(!cloud.isInitialized()){
      if(!cloud.canActivate())throw new Error('Active le partage une seule fois avec le lien privé, sur l’appareil qui contient tes données.');
      if(previous)result=await cryptography.open(previous,password);
      else{
        if(password!==$('#webConfirm').value)throw new Error('Les codes ne correspondent pas.');
        result=await cryptography.create(await seed(),password);
      }
      result.payload=await upgrade(result);
      await cloud.initialize(password);
    }else{
      let info=await cloud.login(password);
      if(info.otpSetupRequired){mfaWaiting=true;info=await enrollRequiredMFA(info,password);}
      if(info.otpRequired){
        mfaWaiting=true;
        let otp=await appPrompt(info.phoneEnrollment?'Pour associer tes notifications, confirme les 6 chiffres de ton Authenticator de secours.':'Saisis les 6 chiffres affichés dans ton application Authenticator, ou un code de secours.','',{title:info.phoneEnrollment?'Configurer les notifications':'Vérification OTP',confirmLabel:'Vérifier',autocomplete:'one-time-code'});
        if(otp===null)throw new Error('Connexion annulée.');
        try{info=await cloud.login(password,undefined,otp.trim());}finally{otp='';}
      }
      if(info.phoneSetupRequired){mfaWaiting=true;info=await enrollRequiredPhone(info,password);}
      if(info.pushRequired){
        mfaWaiting=true;info=await waitForPhone(info);
        if(info.recovery){
          let otp=await appPrompt('Saisis les 6 chiffres de ton Authenticator de secours, ou un code de récupération à usage unique.','',{title:'MFA · Code de secours',confirmLabel:'Utiliser le code',autocomplete:'one-time-code'});
          if(otp===null)throw new Error('Connexion annulée.');try{info=await cloud.login(password,undefined,otp.trim());}finally{otp='';}
          if(info.phoneSetupRequired)info=await enrollRequiredPhone(info,password);
        }
      }
      if(document.hidden&&mfaWaiting)await new Promise(resolve=>{const visible=()=>{if(!document.hidden){document.removeEventListener('visibilitychange',visible);resolve();}};document.addEventListener('visibilitychange',visible);});
      mfaWaiting=false;
      if(info.exists){
        const latest=cryptography.validateEnvelope(await cloud.load());
        if(info.workspace){try{const material=await cryptography.importWorkspaceMaterial(info.workspace);result=await cryptography.openWithKey(latest,material.key,material.salt);}finally{info.workspace.key='';}}
        else result=await cryptography.open(latest,password);
        remote=true;
      }
      else if(previous)result=await cryptography.open(previous,password);
      else throw new Error('Ouvre d’abord WolfGuard sur ton appareil principal pour transférer tes données.');
      result.payload=await upgrade(result);
    }
    if(result.envelope.version!==cryptography.WORKSPACE_VERSION){result.envelope=await cryptography.seal(result.payload,result.key,result.salt,result.envelope.revision+1);remote=false;}
    if(!remote)await cloud.save(result.envelope);
    const identity=await cloud.me();
    if(!identity.usersEnabled)await configureUsers(password,result);
    if(previous && (previous.iv!==result.envelope.iv || previous.salt!==result.envelope.salt))await storage.preserve(previous);
    await storage.cacheShared(result.envelope,cloud.currentVersion());
    return result;
  }
  async function showAccountSetup(){
    accountSetupActive=true;
    const form=document.createElement('form');form.id='webAccountSetupForm';form.className='user-setup-form';
    form.innerHTML='<span class="user-setup-badge">Invitation à usage unique</span><h2>Bienvenue dans WolfGuard</h2><p>Saisis ton adresse e-mail et choisis ton code personnel pour rejoindre l’espace partagé. Tu configureras ensuite ton propre Authenticator : la MFA est obligatoire avant tout accès. Le lien est à usage unique.</p><label>Adresse e-mail<input id="webAccountUsername" type="email" inputmode="email" autocomplete="email" maxlength="254" required></label><label>Code personnel de 8 chiffres<input id="webAccountCode" type="password" inputmode="numeric" autocomplete="new-password" pattern="[0-9]{8}" minlength="8" maxlength="8" required></label><label>Confirmer le code<input id="webAccountConfirm" type="password" inputmode="numeric" autocomplete="new-password" pattern="[0-9]{8}" minlength="8" maxlength="8" required></label><p class="user-setup-error" role="alert">Vérification du lien…</p><div class="actions"><button type="submit" class="primary" disabled>Continuer vers ma MFA</button><button type="button" class="secondary" id="webAccountCancel">Retour à la connexion</button></div>';
    $('#lockError').before(form);
    const submit=form.querySelector('[type=submit]'),error=form.querySelector('[role=alert]');
    $('#webAccountCancel').onclick=()=>{cloud.clearAccountInvitation();form.reset();form.remove();accountSetupActive=false;showGate();};
    form.onsubmit=async event=>{
      event.preventDefault();if(submit.disabled)return;
      let code=$('#webAccountCode').value;const username=$('#webAccountUsername').value.trim();
      if(code!==$('#webAccountConfirm').value){error.textContent='Les codes ne correspondent pas.';return;}
      submit.disabled=true;error.textContent='';
      try{
        await cloud.completeAccountInvitation(username,code);
        form.reset();form.remove();accountSetupActive=false;
        $('#webUsername').value=username;$('#webPassword').value=code;$('#webConfirm').value='';
        await authenticate({preventDefault(){}});
      }catch(failure){if(form.isConnected)error.textContent=failure.message;}
      finally{code='';if(form.isConnected)submit.disabled=false;}
    };
    try{await cloud.inspectAccountInvitation();if(form.isConnected){error.textContent='';submit.disabled=false;$('#webAccountUsername').focus();}}
    catch(failure){if(form.isConnected)error.textContent=failure.message;}
  }
  async function configureUsers(password,result){
    await cloud.status();
    let workspace;
    try{
      workspace=await cryptography.workspaceMaterial(password,result.salt);
      const material=await cryptography.importWorkspaceMaterial(workspace);
      await cryptography.openWithKey(result.envelope,material.key,material.salt);
      await cloud.initializeUsers({username:cloud.currentUser()?.id?cloud.currentUser().username:'proprietaire@example.invalid',code:password,oldCode:password,workspace});
    }finally{if(workspace)workspace.key='';}
  }
  async function authenticate(event) {
    event.preventDefault(); if (busy || locking || booting || accessBlocked()) {renderKeypad();return;}
    busy=true; $('#webUnlock').disabled=true; $('#lockError').textContent='';
    renderKeypad();
    const generation=epoch; let password=$('#webPassword').value, retained=false, attemptedScope='';
    try {
      await claimTab(); await queue; envelope=await storage.read();
      await loadAttempts();
      if(accessBlocked())return;
      attemptedScope=accessScope();
      let result;
      if(cloud.enabled)result=await openShared(password);
      else if (pendingBackup || envelope) result=await cryptography.open(pendingBackup || envelope,password);
      else {
        if (password !== $('#webConfirm').value) throw new Error('Les codes ne correspondent pas.');
        cryptography.checkPassword(password); result=await cryptography.create(await seed(),password);
      }
      if(!cloud.enabled)result.payload=await upgrade(result);
      if (generation !== epoch || document.hidden) return;
      await storage.resetAttempts(attemptedScope);
      attemptState={failures:0,blockedUntil:0};attemptScope=attemptedScope;
      announceAttempts(attemptedScope);
      if (pendingBackup && envelope && !await appConfirm('Remplacer l’espace de ce navigateur par cette sauvegarde ? Exporte d’abord les modifications à conserver.')) return;
      if (!cloud.enabled && (pendingBackup || !envelope || result.envelope.version !== cryptography.WORKSPACE_VERSION)) {
        result.envelope=await cryptography.seal(result.payload,result.key,result.salt,(envelope?.revision || 0)+1);
        await storage.write(result.envelope,envelope?.revision || 0);
        envelope=result.envelope;
      }
      if (generation !== epoch || document.hidden) return;
      activateSession(result); retained=true;
      $('#webPassword').value=''; $('#webConfirm').value='';
      await openSection(workspaceModules.landingSection);
      if (generation !== epoch) return;
      await rememberSession();
      if (generation !== epoch) return;
      await unlockTransition.play();
      await scheduleAutoLock(); saveStatus(savedMessage());
      navigator.storage?.persist?.().catch(() => {});
    } catch (error) {
      if (retained) { await lock();retained=false; }
      if(cloud.enabled)cloud.clear();
      if(error.retryAfter && attemptedScope){
        try{attemptState=await storage.blockAttempts(attemptedScope,error.retryAfter);attemptScope=attemptedScope;announceAttempts(attemptedScope);}catch{attemptsUnavailable=true;}
      }else if(error.code==='INVALID_ACCESS_CODE' && attemptedScope){
        try {
          attemptState=await storage.registerFailure(attemptedScope);attemptScope=attemptedScope;
          announceAttempts(attemptedScope);
        } catch { attemptsUnavailable=true; }
      }
      $('#lockError').textContent=error.message;
    }
    finally {
      password=''; busy=false;mfaWaiting=false; $('#webUnlock').disabled=false;
      enteredCode=''; creationCode=''; $('#webPassword').value=''; $('#webConfirm').value='';
      if (!retained) release();
      if(!retained && cloud?.enabled)cloud.clear();
      renderKeypad();
    }
  }
  async function lock() {
    if (locking) return;
    window.remoteDesktopWorkspace?.reset();
    locking=true; epoch++; session=null; sessionClock=null; connectedWorkspaceReady=false;
    const forgotten = tabSession?.forget().catch(() => {});
    clearInterval(cloudHeartbeat);cloudHeartbeat=null;cloud?.clear();
    clearInterval(sharedTimer);sharedTimer=null;agentChoice=null;
    clearTimeout(autoLockTimer); autoLockTimer=null;
    unlockTransition.cancel(); sectionTransition.cancel(); appMessages.dismiss();
    resetPrimaryWorkspaces(); window.workspaceSearch?.reset(); resetCollectionSearch(); resetNetworkTools(); resetScanTool();
    state.vaultKey=null; state.item=null; state.folder=null; state.mode='view'; sessionAccessCode='';selectedEditorImage=null;
    $('#content').replaceChildren(); closeModal(); closeContextMenu(); resetSettingsCache();
    document.querySelectorAll('input:not([type=file]),textarea').forEach(element => { element.value=''; });
    document.querySelectorAll('.reader-image-overlay,.folder-menu,.context-menu').forEach(element => element.remove());
    pendingBackup=null; updateMFAIndicator();saveStatus('Espace verrouillé'); showGate();
    secretClipboard.clear();
    try { await queue; await forgotten; envelope=await storage.read(); await loadAttempts(); }
    finally { db=null; release(); locking=false; $('#webUnlock').disabled=busy; renderKeypad(); }
  }
  function download(value) {
    const url=URL.createObjectURL(new Blob([JSON.stringify(value)],{type:'application/json'}));
    const anchor=document.createElement('a'); anchor.href=url; anchor.download='WolfGuard-'+new Date().toISOString().slice(0,10)+'.wgweb'; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url),1000);
  }
  async function exportWorkspace() {
    assertFreshSession();
    const current=session; if (!current) return;
    if(window.WolfGuardAccess?.restricted()&&['library','vault'].some(section=>current.payload.items.some(row=>(row.type==='vault'?'vault':'library')===section)&&!WolfGuardAccess.can(section+'.export'))){appNotify('L’export de toutes les données visibles ne fait pas partie de vos droits.');return;}
    await queue;
    if(session!==current)return;
    if(cloud.enabled&&cloud.hasUsers()){
      let code=await appPrompt('Ton code personnel protège cette copie exportée.','',{title:'Exporter une sauvegarde',inputType:'password',confirmLabel:'Exporter'});if(code===null)return;
      try{
        await cloud.agentRequest('users/verify-code',{code});if(session!==current)return;
        const payload=structuredClone(current.payload),backup=await cryptography.create(payload,code,current.envelope.revision);
        for(const item of payload.items.filter(row=>row.type==='vault'))for(const field of ['vaultBlobEnc','passwordEnc'])if(item[field])item[field]=await encryptBlobWithKey(await decryptBlobWithKey(item[field],current.key),backup.key);
        backup.envelope=await cryptography.seal(payload,backup.key,backup.salt,current.envelope.revision);if(session===current)download(backup.envelope);
      }finally{code='';}
    }else download(current.envelope);
    appNotify('Sauvegarde chiffrée exportée.');
  }
  async function importWorkspace(files) {
    const file=files?.[0]; if (!file || busy || locking) return;
    if (file.size > cryptography.MAX_BYTES*1.4) throw new Error('Sauvegarde trop volumineuse.');
    const backup=cryptography.validateEnvelope(JSON.parse(await file.text()));
    if(cloud.enabled){
      if(!session)throw new Error('Ouvre ton espace avec ton code avant de restaurer une sauvegarde.');
      if(!await appConfirm('Remplacer la copie partagée par cette sauvegarde ? Une copie chiffrée de l’espace actuel sera conservée sur cet appareil.'))return;
      let code=await appPrompt('Code de la sauvegarde','',{title:'Restaurer une sauvegarde',inputType:'password',confirmLabel:'Restaurer'});
      if(code===null)return;
      try{
        const restored=await cryptography.open(backup,code),payload=await upgrade(restored);
        const current=session;if(!current)throw new Error('Espace verrouillé.');
        for(const item of payload.items.filter(item=>item.type==='vault'))for(const field of ['vaultBlobEnc','passwordEnc'])if(item[field])item[field]=await encryptBlobWithKey(await decryptBlobWithKey(item[field],restored.key),current.key);
        await storage.preserve(current.envelope,true);
        await commit(target=>{for(const store of STORES)target[store]=payload[store];},{replace:true});
        await lock();appNotify('Sauvegarde restaurée et synchronisée. Saisis ton code habituel.');
      }finally{code='';}
      return;
    }
    if (session && !await appConfirm('Ouvrir une sauvegarde verrouille la base actuelle. As-tu exporté les modifications à conserver ?')) return;
    await lock(); pendingBackup=backup; await loadAttempts(); showGate();
  }
  async function rotatePassword() {
    if(rotating)return;
    assertFreshSession();rotating=true;
    let oldPassword=$('#oldAccessCode').value, password=$('#newAccessCode').value;
    const current=session, generation=epoch;
    try {
      if (!current) throw new Error('Espace verrouillé.');
      cryptography.checkPassword(password);
      if (password !== $('#confirmAccessCode').value) throw new Error('Les codes ne correspondent pas.');
      if(cloud.enabled&&cloud.hasUsers()){
        await queue;await cloud.changePersonalCode(oldPassword,password);if(session!==current||epoch!==generation)return;
        await rememberSession();closeModal();appNotify('Ton code personnel a été modifié. Tes autres sessions ont été déconnectées.');return;
      }
      await cryptography.open(current.envelope,oldPassword);
      const work=queue.then(async () => {
        if (session!==current || epoch!==generation) throw new Error('Espace verrouillé.');
        if(cloud.enabled){
          const latest=await cryptography.openWithKey(await cloud.load(),current.key,current.salt);validate(latest.payload);
          if(session!==current||epoch!==generation)throw new Error('Espace verrouillé.');
          Object.assign(current,latest,{cloudVersion:cloud.currentVersion()});envelope=latest.envelope;
        }
        const payload=structuredClone(current.payload);
        const result=await cryptography.create(payload,password,current.envelope.revision+1);
        for (const item of payload.items.filter(item => item.type==='vault')) {
          for (const field of ['vaultBlobEnc','passwordEnc']) if (item[field]) item[field]=await encryptBlobWithKey(await decryptBlobWithKey(item[field],current.key),result.key);
        }
        result.envelope=await cryptography.seal(payload,result.key,result.salt,current.envelope.revision+1);
        if(cloud.enabled){
          const rotation=await cloud.prepareRotation(oldPassword,password);
          await storage.preserve(current.envelope,true);
          await cloud.save(result.envelope,rotation);
        }
        await cacheSnapshot(result.envelope,current.envelope.revision);
        Object.assign(current,result); envelope=result.envelope;
        if(cloud.enabled)current.cloudVersion=cloud.currentVersion();
        if (session===current) { state.vaultKey=result.key; await rememberSession(); closeModal(); appNotify(cloud.enabled?'Code modifié sur tous tes appareils.':'Code modifié. Exporte une nouvelle sauvegarde.'); }
      });
      queue=work.catch(() => {}); await work;
    } catch (error) { appNotify(error.message,{kind:'error'}); }
    finally { oldPassword='';password='';rotating=false;document.querySelectorAll('#changeCodeArea input').forEach(input=>{input.value='';}); }
  }

  // Replace host-dependent entry points while retaining the original UI code.
  openDB=async () => db;
  workspaceCanWrite=() => !!session;
  workspaceConnectionLabel=() => cloud?.enabled ? 'Espace partagé · Enregistrement chiffré' : 'Navigateur · Enregistrement chiffré';
  ensureSecuritySettings=async () => !!session;
  scheduleAutoLock=async () => armSessionTimer();
  registerActivityForAutoLock=() => {
    for(const name of ['mousedown','keydown','touchstart','wheel','pointermove'])document.addEventListener(name,event=>{
      if(!session)return;
      if(sessionExpired()){event.preventDefault();event.stopImmediatePropagation();lock();return;}
      if(event.isTrusted){sessionClock.active=Date.now();sessionClock.monotonicActive=performance.now();armSessionTimer();updateReloadTicket();}
    },{capture:true,passive:false});
  };
  // Older desktop listeners must not re-enable the keypad during a web timeout.
  refreshPinLockout=renderKeypad;
  lockApplication=lock;
  exportDB=exportWorkspace;
  importDB=importWorkspace;
  writePortableFile=async () => { await queue; return !!session; };
  reloadWorkspaceFromSettings=async () => { if (await appConfirm('Verrouiller et recharger cet espace ?')) await lock(); };
  saveWorkspaceFromSettings=async () => { await queue; appNotify(cloud.enabled?'Les modifications sont enregistrées dans ton espace partagé chiffré.':'Les modifications sont enregistrées et chiffrées dans ce navigateur.'); };
  changeWorkspaceFromSettings=() => $('#webBackupFile').click();
  changeAccessCode=rotatePassword;
  showChangeCodeForm=() => {
    $('#changeCodeArea').innerHTML='<div class="pin-fields"><label>Code actuel ou ancien mot de passe<input id="oldAccessCode" type="password" maxlength="1024" autocomplete="current-password"></label><label>Nouveau code de 8 chiffres<input id="newAccessCode" type="password" inputmode="numeric" minlength="8" maxlength="8" pattern="[0-9]{8}" autocomplete="new-password"></label><label>Confirmer le code<input id="confirmAccessCode" type="password" inputmode="numeric" minlength="8" maxlength="8" pattern="[0-9]{8}" autocomplete="new-password"></label><div class="settings-form-actions"><button type="button" class="settings-btn primary" id="webChangePassword">Enregistrer</button></div></div>';
    $('#webChangePassword').onclick=rotatePassword;
  };
  async function refreshMFASettings(){
    const current=session;await cloud.me();if(session!==current)return;updateMFAIndicator();
    const root=$('#webMFASettings');if(!root)return;const mfa=cloud.currentUser()?.mfa;
    root.dataset.state=mfa?.complete?'complete':'missing';
    root.querySelector('#webMFAState').textContent=mfa?.complete?'MFA activée':'MFA à terminer';
    root.querySelector('#webMFADescription').textContent='La notification sur ton téléphone est la validation principale. Le code Authenticator est une solution de secours, disponible uniquement si tu la choisis.';
    for(const [id,enabled] of [['webMFAStepPhone',mfa?.phone],['webMFAStepOTP',mfa?.authenticator]]){const step=root.querySelector('#'+id);step.dataset.done=String(!!enabled);step.querySelector('span').textContent=enabled?'Activé':'À configurer';}
  }
  async function mountOTPSettings(){
    const current=session,root=document.createElement('section');root.id='webOTPSettings';root.className='web-otp-settings';
    ($('#webMFASteps')||$('#settings-security')).append(root);
    const live=()=>session===current&&root.isConnected;
    const request=(path,value)=>cloud.agentRequest('users/otp'+path,value);
    let enabled=false,pending=false,required=false;
    function render(){
      if(!live())return;
      if(enabled&&required){root.innerHTML='<h4>Code de secours · Authenticator</h4><p>Authenticator est activé en secours. Les six chiffres ne sont demandés que si tu choisis « Utiliser un code de secours » à la place de la notification.</p><p class="access-help">La désactivation est bloquée par la politique de sécurité. Conserve tes codes de secours pour récupérer ton accès.</p>';return;}
      root.innerHTML='<h4>Code de secours · Authenticator</h4><p>'+(enabled?'Authenticator est activé en secours de la notification.':'Ajoute un code de 6 chiffres renouvelé toutes les 30 secondes avec Google, Microsoft Authenticator ou une application compatible.')+'</p><form id="webOTPForm"><label>Code personnel actuel<input id="webOTPPassword" type="password" inputmode="numeric" pattern="[0-9]{8}" minlength="8" maxlength="8" autocomplete="current-password" required></label>'+(enabled?'<label>Code OTP ou code de secours<input id="webOTPCode" type="text" autocomplete="one-time-code" maxlength="16" required></label>':'')+'<button type="submit" class="settings-btn '+(enabled?'':'primary')+'">'+(enabled?'Désactiver Authenticator':'Configurer Authenticator')+'</button></form><p id="webOTPFeedback" role="status"></p>';
      root.querySelector('form').onsubmit=async event=>{
        event.preventDefault();if(pending)return;pending=true;
        const button=root.querySelector('[type=submit]');button.disabled=true;
        let code=root.querySelector('#webOTPPassword').value;
        try{
          if(enabled){await request('/disable',{code,otp:root.querySelector('#webOTPCode').value.trim()});if(!live())return;enabled=false;render();root.querySelector('[role=status]').textContent='Authenticator est désactivé.';await refreshMFASettings();}
          else{
            const setup=await request('/setup',{code});if(!live())return;
            root.innerHTML='<h4>Configurer le code de secours Authenticator</h4><p>Dans ton application Authenticator, ajoute un compte et scanne ce QR code. Le compte sera nommé <strong>WolfGuard · '+esc(cloud.currentUser()?.username||'')+'</strong>.</p><canvas id="webOTPQR" role="img" aria-label="QR code à scanner dans Authenticator"></canvas><p class="access-help">Ce QR code est généré sur cet appareil. Si tu utilises le même téléphone, ajoute manuellement la clé ci-dessous comme clé temporelle (TOTP).</p><label>Clé à saisir dans Authenticator<input id="webOTPSecret" readonly value="'+esc(setup.secret)+'" spellcheck="false"></label><button type="button" class="settings-btn" id="webOTPCopy">Copier la clé</button><p>Saisis ensuite les six chiffres affichés. Rien n’est activé avant cette confirmation.</p><form><label>Code OTP de 6 chiffres<input id="webOTPCode" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" minlength="6" maxlength="6" required></label><button type="submit" class="settings-btn primary">Activer Authenticator</button><button type="button" class="settings-btn" id="webOTPCancel">Annuler</button></form><p role="status"></p>';
            drawAuthenticatorQR(root.querySelector('#webOTPQR'),setup.uri);
            root.querySelector('#webOTPCopy').onclick=async()=>{await copyText(setup.secret);};
            root.querySelector('#webOTPCancel').onclick=()=>{code='';setup.secret='';render();};
            root.querySelector('form').onsubmit=async submitEvent=>{
              submitEvent.preventDefault();if(pending)return;pending=true;const submit=root.querySelector('[type=submit]');submit.disabled=true;
              try{
                const result=await request('/enable',{code,otp:root.querySelector('#webOTPCode').value});if(!live())return;
                code='';setup.secret='';enabled=true;render();
                const message=document.createElement('div');message.className='web-otp-recovery';message.innerHTML='<p><strong>Authenticator est activé.</strong> Conserve ces codes de secours dans un endroit sûr. Chacun peut remplacer un OTP une seule fois si tu perds ton téléphone.</p><textarea readonly rows="8" aria-label="Codes de secours">'+result.recoveryCodes.join('\n')+'</textarea><p>Pour la prochaine connexion, utilise un nouveau code Authenticator.</p>';root.append(message);
                await refreshMFASettings();
              }catch(error){if(live())root.querySelector('[role=status]').textContent=error.message;}
              finally{pending=false;if(submit.isConnected)submit.disabled=false;}
            };
            root.querySelector('#webOTPCode').focus();
          }
        }catch(error){if(live())root.querySelector('[role=status]').textContent=error.message;}
        finally{pending=false;if(button.isConnected)button.disabled=false;if(enabled)code='';}
      };
    }
    try{const info=await request('');enabled=info.enabled;required=info.required;render();}catch(error){if(live())root.textContent=error.message;}
  }
  async function mountPhoneSettings(){
    const current=session,root=document.createElement('section');root.id='webPhoneSettings';root.className='web-otp-settings';($('#webMFASteps')||$('#settings-security')).append(root);
    const live=()=>session===current&&root.isConnected,request=(path,value)=>cloud.agentRequest('users/push'+path,value);
    try{
      const info=await request('');if(!live())return;
      root.innerHTML='<h4>Validation principale · Notification</h4><p>'+(info.device?'Un téléphone est associé. Après ton code personnel, approuve la notification. Le code Authenticator sert uniquement de secours.':'Ouvre ton lien privé WolfGuard sur le téléphone à associer, puis cette rubrique, pour recevoir les notifications Approuver / Refuser. Le code Authenticator sert uniquement de secours.')+'</p><p>Sur iPhone : ajoute d’abord ton lien privé WolfGuard à l’écran d’accueil avec le menu Partager, puis ouvre cette icône pour associer le téléphone. Sur Android : ouvre WolfGuard dans Chrome et autorise les notifications.</p><p class="web-phone-status" role="status"></p>';
      const status=root.querySelector('[role=status]');
      if(!info.configured){status.textContent='Le service de notifications n’est pas disponible pour le moment.';return;}
      if(!info.otpEnabled){status.textContent='Commence par activer Authenticator à l’étape 1. L’association du téléphone sera ensuite disponible ici.';return;}
      const supported='serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;
      const form=document.createElement('form');form.innerHTML='<label>Code personnel actuel<input id="webPhoneCode" type="password" inputmode="numeric" pattern="[0-9]{8}" minlength="8" maxlength="8" autocomplete="current-password" required></label><label>Code OTP actuel ou code de secours<input id="webPhoneOTP" type="text" autocomplete="one-time-code" maxlength="16" required></label><div class="actions">'+(supported?'<button type="submit" class="settings-btn primary" id="webPhoneRegister">'+(info.device?'Associer ce téléphone à la place':'Associer ce téléphone')+'</button>':'')+(info.device?'<button type="button" class="settings-btn" id="webPhoneRemove">Retirer le téléphone associé</button>':'')+'</div>';
      root.append(form);if(!supported)status.textContent='Ce navigateur ne permet pas les notifications. Sur iPhone, ouvre WolfGuard depuis son icône sur l’écran d’accueil.';
      let working=false;
      const setBusy=value=>{working=value;form.querySelectorAll('button').forEach(button=>button.disabled=value);};
      form.onsubmit=async event=>{
        event.preventDefault();if(working||!supported)return;
        // Request permission in the actual button gesture, before network work.
        const permission=Notification.requestPermission();setBusy(true);status.textContent='Association du téléphone…';
        let code=form.querySelector('#webPhoneCode').value,otp=form.querySelector('#webPhoneOTP').value.trim();
        try{
          if(await permission!=='granted')throw new Error('Autorise les notifications dans les réglages du navigateur pour associer ce téléphone.');
          const registration=await navigator.serviceWorker.register('/push-worker.js',{scope:'/',updateViaCache:'none'});await navigator.serviceWorker.ready;
          let subscription=await registration.pushManager.getSubscription();if(!subscription)subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:WolfGuardPhone.bytes(info.publicKey)});
          const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']),publicKey=await crypto.subtle.exportKey('jwk',keys.publicKey),id=[...crypto.getRandomValues(new Uint8Array(16))].map(n=>n.toString(16).padStart(2,'0')).join('');
          // Persist before registration so a network interruption cannot lose
          // the private key of an enrollment that committed on the server.
          await WolfGuardPhone.save({id,key:keys.privateKey});
          await request('/register',{deviceId:id,subscription:subscription.toJSON(),publicKey,code,otp});
          if(!live())return;status.textContent='Téléphone associé. Les prochaines connexions demanderont ton approbation ; Authenticator reste disponible en secours.';
          form.remove();await refreshMFASettings();
        }catch(error){if(live())status.textContent=error.message;}
        finally{code='';otp='';setBusy(false);form.querySelectorAll('input').forEach(input=>input.value='');}
      };
      const remove=form.querySelector('#webPhoneRemove');if(remove)remove.onclick=async()=>{
        if(working||!form.reportValidity())return;
        if(!await appConfirm('Retirer le téléphone associé ? Il faudra associer un téléphone à la prochaine connexion.',{title:'Validation sur téléphone',confirmLabel:'Retirer'}))return;
        setBusy(true);
        try{await request('/remove',{code:form.querySelector('#webPhoneCode').value,otp:form.querySelector('#webPhoneOTP').value.trim()});if(!live())return;form.remove();status.textContent='Téléphone retiré. Authenticator reste activé.';await refreshMFASettings();}
        catch(error){if(live())status.textContent=error.message;}
        finally{setBusy(false);form.querySelectorAll('input').forEach(input=>input.value='');}
      };
    }catch(error){if(live())root.textContent=error.message;}
  }
  openSettings=async initialTab => {
    assertFreshSession();
    if (!session) return;
    await originalSettings(initialTab === 'modules' ? 'security' : initialTab);
    if (!session) { closeModal(); return; }
    $('#imp').onclick=() => $('#webBackupFile').click(); $('#exp').onclick=exportWorkspace;
    const security=$('#changeCodeBtn').closest('.settings-row');
    security.querySelector('.settings-row-title').textContent=cloud.enabled?'Mon code personnel':'Code d’accès';
    security.querySelector('.settings-row-desc').textContent=cloud.enabled?'8 chiffres · Compte '+(cloud.currentUser()?.username||''):'8 chiffres · Chiffrement de la base complète';
    const note=$('.settings-security-note div'); if (note) note.textContent=cloud.enabled?'Ton adresse e-mail identifie ton compte. La connexion utilise ton code personnel, puis les facteurs MFA activés sur ton compte.':'Conserve ton code : il ne peut pas être récupéré. Exporte régulièrement une sauvegarde chiffrée.';
    if(cloud.enabled&&cloud.hasUsers()){
      const mfa=document.createElement('section');mfa.id='webMFASettings';mfa.className='web-mfa-settings';
      mfa.innerHTML='<header><div><span>MON COMPTE · '+esc(cloud.currentUser()?.username||'')+'</span><h3>Authentification multi-facteur</h3></div><strong id="webMFAState" role="status">Vérification de la MFA…</strong></header><p id="webMFADescription"></p><ol class="web-mfa-progress"><li id="webMFAStepPhone"><strong>Notification principale</strong><span>Vérification…</span></li><li id="webMFAStepOTP"><strong>Code Authenticator de secours</strong><span>Vérification…</span></li></ol><div id="webMFASteps"></div>';
      security.before(mfa);await Promise.all([mountPhoneSettings(),mountOTPSettings(),refreshMFASettings()]);
    }
    for (const row of document.querySelectorAll('#settings-data .settings-row-desc')) row.textContent='Sauvegarde chiffrée .wgweb';
    $('#changeBaseBtn').textContent='Ouvrir une sauvegarde';
    const idle=$('#autoLockSelect');
    idle.replaceChildren(new Option('1 heure','60',true,true));idle.disabled=true;
    idle.closest('.settings-row').querySelector('.settings-row-desc').textContent='1 heure d’inactivité · Rafraîchissement conservé dans cet onglet · Session limitée à 8 heures';
    const recovery=await storage.readRecovery().catch(()=>null);
    if(recovery && session && $('#settings-data')){
      const button=document.createElement('button');button.type='button';button.id='exportRecovery';button.className='settings-btn';
      button.textContent='Exporter la copie de secours';
      button.onclick=()=>{try{download(cryptography.validateEnvelope(recovery));}catch(error){appNotify(error.message,{kind:'error'});}};
      $('#settings-data').append(button);
    }
    for(const recovery of await storage.recoveries()){
      if(!session || !$('#settings-data'))break;
      const button=document.createElement('button');button.type='button';button.className='settings-btn';
      button.textContent=recovery.key==='memo-consolidation-before-v1'?'Exporter avant le regroupement des fiches':recovery.key==='procedure-technology-before-v1'?'Exporter avant le classement des procédures':recovery.key==='memo-form-cleanup-before-v3'?'Exporter avant le nettoyage des formulaires':recovery.key==='memo-cleanup-before-v2'?'Exporter avant le nettoyage des mails':recovery.key==='memo-organization-before'?'Exporter avant le rangement du mémo':recovery.key==='cloud-original'?'Exporter l’ancienne copie locale':'Exporter la copie locale de secours';
      button.onclick=()=>download(cryptography.validateEnvelope(recovery.envelope));$('#settings-data').append(button);
    }
  };
  window.openAccountMFA=async()=>{
    if(!session||!cloud?.hasUsers())return;
    if(!$('#webMFASettings'))await openSettings('security');else setSettingsTab('security');
    const root=$('#webMFASettings');root?.scrollIntoView({block:'start'});root?.querySelector('input')?.focus({preventScroll:true});
  };
  generatePassword=cryptographicPassword;
  function cryptographicPassword(options={}) {
    const length=Math.max(8,Math.min(128,Number(options.length)||24));
    let alphabet='';
    if (options.lower!==false) alphabet+='abcdefghijkmnopqrstuvwxyz';
    if (options.upper!==false) alphabet+='ABCDEFGHJKLMNPQRSTUVWXYZ';
    if (options.numbers!==false) alphabet+='23456789';
    if (options.symbols!==false) alphabet+='!@#$%&*+-_=?.';
    if (!alphabet) alphabet='abcdefghijkmnopqrstuvwxyz';
    const limit=Math.floor(256/alphabet.length)*alphabet.length; let value='';
    while (value.length<length) for (const byte of crypto.getRandomValues(new Uint8Array(128))) { if (byte<limit) value+=alphabet[byte%alphabet.length]; if (value.length===length) break; }
    return value;
  }
  async function start() {
    if(window.top!==window.self)throw new Error('Ouvre WolfGuard directement dans son propre onglet.');
    [cryptography,storage,cloud,tabSessions,shared]=await Promise.all([import('./crypto.js'),import('./storage.js'),import('./cloud.js'),import('./tab-session.js'),import('./shared-workspace.js')]);
    $('#webUsername').value='';
    try{localStorage.removeItem('wolfguard-username-v1');}catch{}
    $('#webUsername').oninput=()=>{enteredCode='';creationCode='';renderKeypad();};
    window.addEventListener('focus',()=>refreshShared());
    window.addEventListener('wolfguard-access-revoked',event=>{if(session&&!locking){const message=String(event.detail||'Session déconnectée.');lock().then(()=>{$('#lockError').textContent=message;});}});
    tabSession = tabSessions.createTabSession(storage);
    window.addEventListener('hashchange',()=>{if(cloud.enabled && cloud.canActivate() && !session && !busy && !locking && !booting)showGate();});
    $('#pinDots').replaceChildren(...Array.from({length:8},()=>{const dot=document.createElement('span');dot.className='dot';return dot;}));
    $('#pinDots').setAttribute('role','status');
    $('#keypad').setAttribute('aria-label','Clavier du code à huit chiffres');
    const brandName=document.createElement('span');brandName.className='web-access-brandname';brandName.textContent='WolfGuard';$('#lock .access-brand').append(brandName);
    const keyHint=document.createElement('p');keyHint.id='webKeyHint';keyHint.className='web-key-hint';$('#keypad').after(keyHint);
    $('#keypad').setAttribute('aria-describedby','webKeyHint');
    $('#keypad').innerHTML=['1','2','3','4','5','6','7','8','9','Backspace','0','C'].map(key=>'<button type="button" class="key" data-key="'+key+'"'+(key==='Backspace'?' aria-label="Effacer le dernier chiffre"':key==='C'?' aria-label="Effacer le code"':'')+'>'+(key==='Backspace'?'⌫':key==='C'?settingsIcon('rotate-ccw'):key)+'</button>').join('');
    $('#keypad').onclick=event=>{const button=event.target.closest('[data-key]');if(button)keypadKey(button.dataset.key);};
    window.addEventListener('keydown',event=>{
      if (accountSetupActive || $('#lock').classList.contains('hidden') || event.ctrlKey || event.metaKey || event.altKey || event.isComposing || document.querySelector('.app-dialog[open]')) return;
      if(event.target.closest?.('#webAccountSetupForm,#webUsernameRow')){if(event.key==='Enter'&&event.target.id==='webUsername'){event.preventDefault();$('#lock').focus();}return;}
      // AZERTY reports &, é, etc. on Digit1, Digit2... without Shift. Numpad
      // codes identify the digits even when NumLock reports navigation keys.
      const physical=/^(?:Digit|Numpad)([0-9])$/.exec(event.code || '');
      const digit=/^[0-9]$/.test(event.key) ? event.key : physical?.[1];
      const action=digit ?? (event.key==='Backspace' ? 'Backspace' : ['Delete','Escape'].includes(event.key) ? 'C' : null);
      if (action!==null || event.key==='Enter') {
        event.preventDefault();event.stopPropagation();
        if(action!==null)keypadKey(action);
      }
    },true);
    document.addEventListener('paste',event=>{
      if (accountSetupActive || $('#lock').classList.contains('hidden') || busy || locking || booting || accessBlocked() || document.querySelector('.app-dialog[open]')) return;
      if(event.target.closest?.('#webAccountSetupForm,#webUsernameRow'))return;
      const code=event.clipboardData?.getData('text');
      if (!/^[0-9]{8}$/.test(code || '')) {
        // Keep old encrypted spaces accessible by pasting their original secret,
        // without displaying another field or button on the keypad screen.
        if ((pendingBackup || envelope) && code && code.length<=1024) {
          event.preventDefault(); enteredCode=''; creationCode='';
          $('#webPassword').value=code; $('#webConfirm').value='';
          authenticate({preventDefault(){}});
        }
        return;
      }
      event.preventDefault();enteredCode='';for(const digit of code)keypadKey(digit);
    });
    const form=document.createElement('form'); form.id='webAccessForm';
    form.hidden=true;
    form.innerHTML='<label>Ancien mot de passe<input id="webPassword" type="password" maxlength="1024" autocomplete="current-password" required></label><label id="webConfirmRow" hidden>Confirmer le code<input id="webConfirm" type="password" inputmode="numeric" minlength="8" maxlength="8" pattern="[0-9]{8}" autocomplete="new-password"></label><p class="web-access-hint"></p><button type="submit" class="primary" id="webUnlock">Déverrouiller</button>';
    $('#lockError').before(form); form.onsubmit=authenticate;
    const actions=document.createElement('div'); actions.className='web-access-actions';
    actions.hidden=true;
    actions.innerHTML='<button type="button" class="secondary" id="webCancelRestore" hidden>Annuler</button><input id="webBackupFile" type="file" accept=".wgweb,application/json" hidden>';
    $('#lock .lock-card').append(actions);
    $('#webCancelRestore').onclick=async () => { pendingBackup=null;await loadAttempts();showGate(); };
    $('#webBackupFile').onchange=event => { importWorkspace(event.target.files).catch(error => appNotify(error.message,{kind:'error'})); event.target.value=''; };
    const status=document.createElement('div'); status.id='webSaveState'; status.className='web-save-state'; status.setAttribute('role','status');status.innerHTML='<span id="webSaveLabel"></span><button type="button" id="webSharedRefresh" aria-label="Actualiser l’espace partagé" hidden>Actualiser</button>';document.body.append(status);
    $('#webSharedRefresh').onclick=()=>refreshShared({manual:true});
    topNavigation.init(); $('#brand').onclick=() => switchPrimaryWorkspace(workspaceModules.landingSection); $('#settingsBtn').onclick=() => openSettings();$('#agentsBtn').onclick=()=>openAgentsInterface();
    document.addEventListener('click',event => { if (!event.target.closest('.search')) hideSearch(); });
    applyExplorerWidth(getExplorerWidth()); registerActivityForAutoLock();
    // Rich clipboard HTML must be sanitized before it enters the live editor.
    document.addEventListener('paste',event => {
      if (!event.target.closest?.('#richEditor')) return;
      const html=event.clipboardData?.getData('text/html');
      if (html) { event.preventDefault(); event.stopImmediatePropagation(); document.execCommand('insertHTML',false,documentHTML(html)); }
    },true);
    document.addEventListener('visibilitychange',() => {
      if(session){if(sessionExpired())lock();else updateReloadTicket();if(document.hidden)secretClipboard.clear();}
      else if(document.hidden&&!mfaWaiting)epoch++;
      else if(storage && !session)loadAttempts().then(renderKeypad);
    });
    if(attemptChannel)attemptChannel.onmessage=event=>{
      if(storage && !session && event.data?.scope===accessScope())loadAttempts().then(renderKeypad);
    };
    window.addEventListener('pagehide',() => { window.remoteDesktopWorkspace?.reset();if(sessionExpired()){tabSession.forget().catch(()=>{});cloud.clear();}else{updateReloadTicket();cloud?.detach();}epoch++;session=null;sessionClock=null;clearTimeout(autoLockTimer);clearInterval(cloudHeartbeat);state.vaultKey=null;selectedEditorImage=null;resetPrimaryWorkspaces();$('#content').replaceChildren();closeModal();release(); });
    window.addEventListener('pageshow',event => { if (event.persisted) lock(); });
    window.addEventListener('unhandledrejection',event => { event.preventDefault(); appNotify(event.reason?.message || 'Opération impossible.',{kind:'error'}); });
    if (!isSecureContext || !crypto.subtle) throw new Error('Ouvre le site via HTTPS ou localhost.');
    envelope=await storage.read();await loadAttempts();
    const invited=cloud.enabled&&cloud.hasAccountInvitation();
    if(invited)await tabSession.forget({tabOnly:true}).catch(()=>{});
    const resumed = invited?false:await resumeAfterReload();
    if (!resumed) showGate();
    if(cloud.enabled && !resumed){
      try{await cloud.status();showGate();if(!cloud.isInitialized()&&!cloud.canActivate())$('#lockError').textContent='Active le partage avec le lien privé sur ton appareil principal.';}
      catch(error){$('#lockError').textContent=error.message;}
    }
    booting=false;renderKeypad();if(!resumed)$('#lock').focus({preventScroll:true});
    if(invited)await showAccountSetup();
  }
  return {start,refreshShared};
})();
webWorkspace.start().catch(error => { $('#startupSplash')?.remove();$('#lock').classList.remove('hidden');$('#lockError').textContent=error.message; });
