const WolfGuardStorage = (() => {
// Persist the encrypted envelope and non-secret access-attempt metadata.
let connection;
function connect() {
  if (connection) return Promise.resolve(connection);
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('wolfguard-web-encrypted-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('encrypted');
    request.onerror = () => reject(new Error('Le stockage local est indisponible.'));
    request.onblocked = () => reject(new Error('Ferme les autres onglets WolfGuard puis réessaie.'));
    request.onsuccess = () => {
      connection = request.result;
      connection.onversionchange = () => { connection.close(); connection = null; };
      resolve(connection);
    };
  });
}
async function read() {
  const database = await connect();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction('encrypted', 'readonly');
    const request = transaction.objectStore('encrypted').get('workspace');
    transaction.oncomplete = () => resolve(request.result ?? null);
    transaction.onabort = () => reject(new Error('Lecture locale impossible.'));
  });
}
async function write(envelope, expectedRevision) {
  const database = await connect();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction('encrypted', 'readwrite');
    const store = transaction.objectStore('encrypted');
    const request = store.get('workspace');
    let conflict = false;
    request.onsuccess = () => {
      if ((request.result?.revision ?? 0) !== expectedRevision) { conflict = true; transaction.abort(); }
      else store.put(envelope, 'workspace');
    };
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(new Error(conflict ? 'Cet espace a changé dans un autre onglet. Verrouille puis rouvre-le avant de modifier.' : 'Enregistrement impossible. Vérifie l’espace disque et les permissions du navigateur.'));
  });
}

// Shared tabs have independent sessions; their encrypted cache follows the
// server version so a delayed response cannot replace a newer confirmed copy.
async function cacheShared(envelope,version) {
  if(!Number.isSafeInteger(version)||version<1)throw new Error('Version distante invalide.');
  const database=await connect();
  return new Promise((resolve,reject)=>{
    const transaction=database.transaction('encrypted','readwrite'),store=transaction.objectStore('encrypted');
    const request=store.get('shared-version');
    request.onsuccess=()=>{if((request.result||0)<=version){store.put(version,'shared-version');store.put(envelope,'workspace');}};
    transaction.oncomplete=()=>resolve();
    transaction.onabort=()=>reject(new Error('Enregistrement local impossible. Vérifie le stockage du navigateur.'));
  });
}

function attemptKey(scope) {
  if (typeof scope !== 'string' || scope.length > 100) throw new Error('Espace de verrouillage invalide.');
  return 'attempts:' + scope;
}
function normalizeAttempts(value) {
  return {
    failures: Number.isSafeInteger(value?.failures) && value.failures >= 0 ? value.failures : 0,
    blockedUntil: Number.isSafeInteger(value?.blockedUntil) && value.blockedUntil >= 0 ? value.blockedUntil : 0
  };
}
async function readAttempts(scope) {
  if (!scope) return normalizeAttempts(null);
  const database = await connect();
  return new Promise((resolve,reject) => {
    const transaction = database.transaction('encrypted','readonly');
    const request = transaction.objectStore('encrypted').get(attemptKey(scope));
    transaction.oncomplete = () => resolve(normalizeAttempts(request.result));
    transaction.onabort = () => reject(new Error('Lecture des tentatives impossible.'));
  });
}
async function registerFailure(scope) {
  const database = await connect();
  return new Promise((resolve,reject) => {
    const transaction = database.transaction('encrypted','readwrite');
    const store = transaction.objectStore('encrypted');
    const key = attemptKey(scope), request = store.get(key);
    let result;
    request.onsuccess = () => {
      result = normalizeAttempts(request.result);
      if (result.blockedUntil > Date.now()) return;
      const failures = result.failures + 1, blockedUntil = Date.now() + failures * 5000;
      if (!Number.isSafeInteger(blockedUntil)) { transaction.abort(); return; }
      result = {failures, blockedUntil}; store.put(result,key);
    };
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(new Error('Enregistrement des tentatives impossible.'));
  });
}
async function resetAttempts(scope) {
  if (!scope) return;
  const database = await connect();
  return new Promise((resolve,reject) => {
    const transaction = database.transaction('encrypted','readwrite');
    transaction.objectStore('encrypted').delete(attemptKey(scope));
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(new Error('Réinitialisation des tentatives impossible.'));
  });
}

async function blockAttempts(scope,seconds) {
  const database=await connect();
  if(!Number.isFinite(seconds)||seconds<=0||!Number.isSafeInteger(Date.now()+Math.ceil(seconds*1000)))throw new Error('Délai invalide.');
  return new Promise((resolve,reject)=>{
    const transaction=database.transaction('encrypted','readwrite'),store=transaction.objectStore('encrypted'),key=attemptKey(scope),request=store.get(key);
    let value;
    request.onsuccess=()=>{const previous=normalizeAttempts(request.result);value={failures:previous.failures+1,blockedUntil:Math.max(previous.blockedUntil,Date.now()+Math.ceil(seconds*1000))};store.put(value,key);};
    transaction.oncomplete=()=>resolve(value);transaction.onabort=()=>reject(new Error('Conservation du délai impossible.'));
  });
}

// Read the encrypted safety copy left by the previous synchronization release.
// Keeping this key does not make a network request or change the current vault.
async function readRecovery() {
  const database=await connect();
  return new Promise((resolve,reject)=>{
    const transaction=database.transaction('encrypted','readonly');
    const request=transaction.objectStore('encrypted').get('github-recovery');
    transaction.oncomplete=()=>resolve(request.result??null);
    transaction.onabort=()=>reject(new Error('Lecture de la copie de secours impossible.'));
  });
}

async function preserveAtKey(envelope,key,replace) {
  if(!envelope)return;
  const database=await connect();
  return new Promise((resolve,reject)=>{
    const transaction=database.transaction('encrypted','readwrite'),store=transaction.objectStore('encrypted');
    const request=store.get(key);
    request.onsuccess=()=>{if(replace || !request.result)store.put(envelope,key);};
    transaction.oncomplete=resolve;transaction.onabort=()=>reject(new Error('Conservation de la copie locale impossible.'));
  });
}
async function preserve(envelope,pending=false) {return preserveAtKey(envelope,pending?'cloud-pending':'cloud-original',pending);}
async function preserveOrganization(envelope,version=1) {return preserveAtKey(envelope,version>=5?'memo-consolidation-before-v1':version>=4?'procedure-technology-before-v1':version>=3?'memo-form-cleanup-before-v3':version>=2?'memo-cleanup-before-v2':'memo-organization-before',false);}
// Old encrypted safety copies (before migrations, before a synchronisation) are kept 30 days from the day this
// browser first saw them, then deleted. clearCopies() deletes them at once (Settings > Données).
const COPY_KEYS=['cloud-original','cloud-pending','github-recovery','memo-organization-before','memo-cleanup-before-v2','memo-form-cleanup-before-v3','procedure-technology-before-v1','memo-consolidation-before-v1'];
async function pruneCopies(maxAge=30*86400000,now=Date.now()) {
  const database=await connect();
  return new Promise((resolve,reject)=>{
    const transaction=database.transaction('encrypted','readwrite'),store=transaction.objectStore('encrypted');let removed=0;
    for(const key of COPY_KEYS){
      const copy=store.get(key);
      copy.onsuccess=()=>{
        const seen=store.get('copy-seen:'+key);
        seen.onsuccess=()=>{
          const at=seen.result;
          if(copy.result===undefined){if(at!==undefined)store.delete('copy-seen:'+key);}
          else if(!Number.isSafeInteger(at))store.put(now,'copy-seen:'+key);
          else if(now-at>maxAge){store.delete(key);store.delete('copy-seen:'+key);removed++;}
        };
      };
    }
    transaction.oncomplete=()=>resolve(removed);transaction.onabort=()=>reject(new Error('Nettoyage des copies locales impossible.'));
  });
}
async function clearCopies() {
  const database=await connect();
  return new Promise((resolve,reject)=>{
    const transaction=database.transaction('encrypted','readwrite'),store=transaction.objectStore('encrypted');
    for(const key of COPY_KEYS){store.delete(key);store.delete('copy-seen:'+key);}
    transaction.oncomplete=()=>resolve();transaction.onabort=()=>reject(new Error('Effacement des copies locales impossible.'));
  });
}
async function recoveries() {
  const database=await connect();
  return new Promise((resolve,reject)=>{
    const transaction=database.transaction('encrypted','readonly'),store=transaction.objectStore('encrypted');
    const requests=['cloud-original','cloud-pending','memo-organization-before','memo-cleanup-before-v2','memo-form-cleanup-before-v3','procedure-technology-before-v1','memo-consolidation-before-v1'].map(key=>({key,request:store.get(key)}));
    transaction.oncomplete=()=>resolve(requests.filter(row=>row.request.result).map(row=>({key:row.key,envelope:row.request.result})));
    transaction.onabort=()=>reject(new Error('Lecture des copies locales impossible.'));
  });
}

return Object.freeze({connect,read,write,cacheShared,readAttempts,registerFailure,resetAttempts,blockAttempts,readRecovery,preserve,preserveOrganization,pruneCopies,clearCopies,recoveries});
})();
