const WolfGuardCloud = (() => {
// Public API location, never a credential. Reload tickets are scoped to one tab.
const API_ORIGIN = 'https://wolfguard-api.wgapi-k4x7q2.workers.dev';
const local = ['127.0.0.1','localhost'].includes(location.hostname);
const enabled = location.hostname==='wolfguard.wavetools.fr' || (local && new URLSearchParams(location.search).has('sync-test'));
let token='',version=0,initialized=null,activation='',user=null,usersEnabled=false,accountTicket='';
let changingFactor=null;
function captureActivation(){
  const match=/^#activate=([a-f0-9]{64})$/.exec(location.hash);
  if(match){activation=match[1];history.replaceState(null,'',location.pathname+location.search);}
}
// The private-link key lives in the fragment (#access=…); an invitation adds &account=…. The ticket is taken and
// removed from the address, the key stays so that a reload still opens the private entry.
const linkKey=/^#access=([a-f0-9]{64})/.exec(globalThis.location?.hash||'')?.[1]||/^\?access=([a-f0-9]{64})$/.exec(globalThis.location?.search||'')?.[1]||'';
if(enabled){const match=/^#(?:access=[a-f0-9]{64}&)?account=([a-f0-9]{64})$/.exec(location.hash);if(match){accountTicket=match[1];history.replaceState(null,'',location.pathname+location.search+(linkKey&&!location.search?'#access='+linkKey:''));}captureActivation();window.addEventListener('hashchange',captureActivation);}
const isInitialized = () => initialized;
const canActivate = () => !!activation;
const hasSession = () => !!token;
const currentVersion = () => version;
const currentUser=()=>user;
const hasUsers=()=>usersEnabled;
const isAdmin=()=>!enabled||user?.role==='admin';
const can=key=>!enabled||(typeof WolfGuardPermissions!=='undefined'?WolfGuardPermissions.can(user,key):user?.role==='admin');
function sessionState() { return token ? {token, version,user,usersEnabled} : null; }
function restoreSession(value) {
  if (!enabled || !/^[a-f0-9]{64}$/.test(value?.token || '') || !Number.isSafeInteger(value.version) || value.version < 1) throw new Error('Session de reprise invalide.');
  token = value.token; version = value.version; initialized = true;
  user=value.user||null;usersEnabled=!!value.usersEnabled;
}
function detach() { token = ''; version = 0;user=null;usersEnabled=false; }
async function request(path,{method='GET',body,headers={},anonymous=false,signal,skipVersion}={}) {
  const credential=token,controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),45000);
  const cancel=()=>controller.abort();
  signal?.addEventListener('abort',cancel,{once:true});
  if(signal?.aborted)cancel();
  let response;
  try{
    if(controller.signal.aborted)throw new DOMException('Requête annulée.','AbortError');
    response=await fetch(API_ORIGIN+'/api/'+path,{method,headers:{...(credential&&!anonymous?{Authorization:'Bearer '+credential}:{}),...headers},...(body===undefined?{}:{body}),credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal});
    if(!response.ok){
      const data=await response.json().catch(()=>({}));
      const error=new Error(data.error || 'Le stockage partagé est indisponible. Réessaie.');
      error.status=response.status;
      const hiddenAddress=response.status===404&&data.error==='Adresse inconnue.';
      // The fake "not found" redirect protects the entry address only. A signed-in request already passed it,
      // so an unknown route there means the deployed API is older than this site (explained to the user).
      if(hiddenAddress&&!local&&!credential)location.replace('https://site-introuvable.invalid/');
      if(hiddenAddress&&credential)error.message='Cette fonction n’est pas encore disponible sur le serveur. Le serveur doit être mis à jour.';
      error.code=response.status===409?'CLOUD_CONFLICT':hiddenAddress||response.status===401||response.status===403&&['ACCESS_BLOCKED','ACCOUNT_DISABLED'].includes(data.code)?'CLOUD_ACCESS':'CLOUD_ERROR';
      if(response.status===401&&data.retryAfter&&path.startsWith('users/otp/'))error.code='CLOUD_ERROR';
      if(error.code==='CLOUD_ACCESS'&&credential&&(credential!==token||changingFactor?.credential===credential&&path!=='users/otp/replace/confirm'))error.code='CLOUD_STALE_SESSION';
      if(data.retryAfter)error.retryAfter=Number(data.retryAfter);
      if(error.code==='CLOUD_ACCESS'&&credential&&credential===token&&!anonymous)window.dispatchEvent?.(new CustomEvent('wolfguard-access-revoked',{detail:error.message}));
      throw error;
    }
    if (skipVersion!==undefined && Number(response.headers.get('X-WG-Version'))===skipVersion) {
      await response.body?.cancel();return {data:null,headers:response.headers};
    }
    // Keep the deadline and cancellation active while the response body arrives too.
    return {data:await response.json(),headers:response.headers};
  }catch(error){
    if(signal?.aborted)throw new DOMException('Requête annulée.','AbortError');
    if(error.name==='AbortError'||error instanceof TypeError)throw new Error('Connexion au stockage partagé impossible. Tes données existantes sont conservées.');throw error;
  }
  finally{clearTimeout(timeout);signal?.removeEventListener('abort',cancel);}
}
// Pre-login calls prove the private link with the key already in this tab's URL.
// It travels in the JSON body: no extra header means no CORS difference with an
// API that has not been updated yet, which simply ignores the field.
const ENTRY_ROUTES=new Set(['login','setup','account/inspect','account/complete']);
const entryKey=()=>/^#access=([a-f0-9]{64})/.exec(globalThis.location?.hash||'')?.[1]||/^\?access=([a-f0-9]{64})$/.exec(globalThis.location?.search||'')?.[1]||linkKey||undefined;
const post = async(path,value,options={}) => (await request(path,{...options,method:'POST',body:JSON.stringify(options.anonymous&&ENTRY_ROUTES.has(path)&&entryKey()?{...value,entry:entryKey()}:value),headers:{'Content-Type':'application/json',...options.headers}})).data;
async function status(){const {data}=await request('status',{anonymous:true});initialized=!!data.initialized;return initialized;}
function acceptIdentity(data){
  if(Object.hasOwn(data,'user'))user=data.user;
  if(Object.hasOwn(data,'usersEnabled'))usersEnabled=!!data.usersEnabled;
  window.dispatchEvent?.(new CustomEvent('wolfguard-user-changed'));
}
const hasAccountInvitation=()=>!!accountTicket;
function clearAccountInvitation(){accountTicket='';}
async function inspectAccountInvitation(){return post('account/inspect',{ticket:accountTicket},{anonymous:true});}
async function completeAccountInvitation(username,code){const result=await post('account/complete',{ticket:accountTicket,username,code},{anonymous:true});accountTicket='';return result;}
function acceptLogin(data){
  if(data.accountSelection||data.otpRequired||data.otpSetupRequired){detach();return data;}
  token=data.token;version=data.version;initialized=true;acceptIdentity(data);return data;
}
async function login(code,username,otp){
  const data=await post('login',{code,...(username===undefined?{}:{username}),...(otp===undefined?{}:{otp})},{anonymous:true});
  return acceptLogin(data);
}
async function initialize(code){
  if(!activation)throw new Error('Le partage doit être activé une seule fois depuis le lien privé sur ton appareil principal.');
  const data=await post('setup',{code},{anonymous:true,headers:{'Content-Type':'application/json','X-WG-Activation':activation}});
  token=data.token;version=data.version;initialized=true;activation='';return data;
}
async function load(){
  const response=await request('vault'),data=response.data;
  const remoteVersion=Number(response.headers.get('X-WG-Version'));
  if(!Number.isSafeInteger(remoteVersion)||remoteVersion<1)throw new Error('Version distante invalide.');
  version=remoteVersion;return data;
}
async function readSnapshot(since){
  // `have` lets the server answer "unchanged" without preparing the whole workspace.
  const response=await request('vault'+(Number.isSafeInteger(since)&&since>0?'?have='+since:''),{skipVersion:since});
  const latest=Number(response.headers.get('X-WG-Version'));
  if(!Number.isSafeInteger(latest)||latest<1)throw new Error('Version distante invalide.');
  if(response.data===null)return null;
  return {envelope:response.data,version:latest};
}
function acceptSnapshotVersion(value){
  if(!Number.isSafeInteger(value)||value<1)throw new Error('Version distante invalide.');
  version=value;
}
async function refresh(since){
  const snapshot=await readSnapshot(since);
  if(!snapshot)return null;
  acceptSnapshotVersion(snapshot.version);return snapshot.envelope;
}
// Partial saves (only what changed) exist for shared workspaces, where the server holds the keys to apply them.
function canPatch(){return !!usersEnabled;}
async function save(envelope,rotation,expectedVersion=version,{patch=false}={}){
  if(!token)throw new Error('Saisis à nouveau ton code pour enregistrer.');
  if(!Number.isSafeInteger(expectedVersion)||expectedVersion<0)throw new Error('Version distante invalide.');
  const body=JSON.stringify(envelope),size=new TextEncoder().encode(body).length;
  const {data}=await request('vault'+(patch?'?patch=1':''),{method:'PUT',body,headers:{'Content-Type':'application/json','X-WG-Version':String(expectedVersion),'X-WG-Size':String(size),...(rotation?{'X-WG-Rotation':rotation}:{})}});
  if(!Number.isSafeInteger(data.version)||data.version!==expectedVersion+1)throw new Error('Confirmation distante invalide.');
  version=data.version;if(data.token)token=data.token;
}
async function prepareRotation(oldCode,newCode){return (await post('rotation',{oldCode,newCode,version})).rotation;}
async function me(withWorkspace=false){const data=(await request(withWorkspace?'me?workspace=1':'me')).data;acceptIdentity(data);return data;}
async function initializeUsers(value){const data=await post('users/initialize',{...value,version});acceptIdentity(data);return data;}
async function changePersonalCode(oldCode,code){const data=await post('users/change-code',{oldCode,code});token=data.token;acceptIdentity(data);return data;}
async function touch({activityAge}={}){
  if(!token)return;
  const credential=token,headers=Number.isSafeInteger(activityAge)&&activityAge>=0&&activityAge<4*3600000?{'X-WG-Activity':String(activityAge)}:{};
  const data=await post('touch',{}, {headers});
  if(token===credential)acceptIdentity(data);
}
async function agentRequest(path,value,{signal}={}){
  if(!enabled||!token)throw new Error('Ouvre WolfGuard sur le site et saisis ton code pour utiliser les agents.');
    if(!/^(?:share\/(?:create|revoke)|logs(?:\?(?:before=\d{1,16}(?:&kind=[a-z-]{1,20})?|kind=[a-z-]{1,20}))?|storage\/usage|edr(?:\/(?:events(?:\/delete)?|policy|command-logs|command|acknowledge|software|vulnerabilities|ignore(?:\/remove)?))?|users(?:\/(?:permissions(?:\/audit)?|groups(?:\/(?:bootstrap|prepare|create|duplicate|rename|remove|assign|unassign|memberships|policy|nest|unnest|effective))?|create|invite|revoke-invitation|update|reset-code|reset-otp|delete|disconnect|verify-code|restricted|push(?:\/(?:register|remove|test))?|otp(?:\/(?:setup|enable|disable|replace(?:\/(?:confirm|cancel))?))?))?|website\/(?:stats(?:\?days=\d{1,2})?|origins|log)|service\/usage|ai(?:\/cancel)?|access(?:\/(?:disconnect|block|unblock|reputation(?:\/refresh)?))?|agents(?:\/(?:pending(?:\/(?:approve|deny))?|enroll-window|pair|revoke|restricted|groups(?:\/(?:bootstrap|create|duplicate|rename|remove|move|color))?))?|scans(?:\/(?:result|intelligence|cancel|delete))?|remote\/(?:start|session|input|stop|files\/(?:command|result)|terminal\/(?:command|cancel)))(?:\?[a-zA-Z0-9%:.=&_-]+)?$/.test(path))throw new Error('Adresse agent invalide.');
  const credential=token,replacement=path==='users/otp/replace/confirm'?{credential}:null;
  if(replacement)changingFactor=replacement;
  try{
    const result=value===undefined?(await request(path,{signal})).data:await post(path,value,{signal});
    if(replacement&&credential===token&&/^[a-f0-9]{64}$/.test(result.token||''))token=result.token;
    return result;
  }finally{if(changingFactor===replacement)changingFactor=null;}
}
async function chatHistory(action='',value){
  if(!enabled||!token)throw new Error('Connecte-toi pour retrouver ton historique.');
  if(!/^(?:\?id=[a-f0-9]{32}|\/(?:save|delete|purge))?$/.test(action))throw new Error('Adresse d’historique invalide.');
  return value===undefined?(await request('chat/history'+action)).data:post('chat/history'+action,value);
}
async function chatSettings(value){
  if(!enabled||!token)throw new Error('Connecte-toi pour utiliser le chatbot.');
  return value===undefined?(await request('chat/settings')).data:post('chat/settings',value);
}
async function chatCompletion(messages,{signal,onToken=()=>{}}={}){
  if(!enabled||!token)throw new Error('Connecte-toi pour utiliser le chatbot.');
  const credential=token,controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),95000);
  const abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
  let reader,content='',done=false,truncated=false;
  try{
    if(controller.signal.aborted)throw new DOMException('Réponse arrêtée.','AbortError');
    const response=await fetch(API_ORIGIN+'/api/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+credential,'Content-Type':'application/json'},body:JSON.stringify({messages}),credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal});
    if(!response.ok){const data=await response.json().catch(()=>({})),error=new Error(data.error||'Le service IA est indisponible.');error.code=response.status===401||response.status===403&&['ACCESS_BLOCKED','ACCOUNT_DISABLED'].includes(data.code)?'CLOUD_ACCESS':'CLOUD_ERROR';if(error.code==='CLOUD_ACCESS'&&credential===token)window.dispatchEvent?.(new CustomEvent('wolfguard-access-revoked',{detail:error.message}));throw error;}
    if(!response.headers.get('Content-Type')?.includes('text/event-stream')||!response.body)throw new Error('Réponse du service IA invalide.');
    reader=response.body.getReader();const decoder=new TextDecoder();let buffer='';
    while(!done){
      const part=await reader.read();if(signal?.aborted||credential!==token)throw new DOMException('Réponse arrêtée.','AbortError');
      buffer+=part.done?decoder.decode():decoder.decode(part.value,{stream:true});if(buffer.length>262144)throw new Error('Réponse du service IA invalide.');
      let index;while((index=buffer.indexOf('\n'))!==-1){const line=buffer.slice(0,index).replace(/\r$/,'');buffer=buffer.slice(index+1);if(!line.startsWith('data:'))continue;const data=JSON.parse(line.slice(5));
        if(data.type==='error')throw new Error(data.message||'La réponse a été interrompue.');
        if(data.type==='token'&&typeof data.content==='string'){content+=data.content;if(content.length>12000)throw new Error('Réponse trop longue.');onToken({type:'token',content});}
        if(data.type==='done'){done=true;truncated=!!data.truncated;break;}
      }
      if(part.done&&!done)throw new Error('La réponse a été interrompue. Réessaie.');
    }
    if(!content.trim())throw new Error('Le service IA a renvoyé une réponse vide.');
    return {content,truncated};
  }catch(error){if(signal?.aborted||credential!==token)throw new DOMException('Réponse arrêtée.','AbortError');if(error.name==='AbortError')throw new Error('Le service IA a mis trop de temps à répondre. Réessaie.');if(error instanceof TypeError)throw new Error('Connexion à l’API IA impossible. Vérifie ta connexion.');throw error;}
  finally{controller.abort();await reader?.cancel().catch(()=>{});reader?.releaseLock();clearTimeout(timeout);signal?.removeEventListener('abort',abort);}
}
function clear(){
  if(token)request('logout',{method:'POST'}).catch(()=>{});
  token='';version=0;user=null;usersEnabled=false;
}

return Object.freeze({API_ORIGIN,enabled,isInitialized,canActivate,hasSession,currentVersion,currentUser,hasUsers,isAdmin,can,sessionState,restoreSession,detach,status,hasAccountInvitation,clearAccountInvitation,inspectAccountInvitation,completeAccountInvitation,login,initialize,load,readSnapshot,acceptSnapshotVersion,refresh,canPatch,save,prepareRotation,me,initializeUsers,changePersonalCode,touch,agentRequest,chatHistory,chatSettings,chatCompletion,clear});
})();
