'use strict';
// Answers the WolfGuard browser extension (extension/ folder): only while the vault is unlocked, only entries whose
// address matches the site the person is on, and a password only for the entry they picked in the extension's popup.
function autofillHostMatches(url,host,protocol){
  try{
    const entry=new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url)?url:'https://'+url);
    // A plain http page (a router's admin page, for example) is filled only from an entry saved with http://.
    if(!['https:','http:'].includes(entry.protocol)||protocol==='http:'&&entry.protocol!=='http:')return false;
    const name=entry.hostname.toLowerCase();
    return !!name&&(host===name||host.endsWith('.'+name));
  }catch{return false;}
}
async function autofillAnswer(request){
  if(!state.vaultKey)return {error:'Déverrouille WolfGuard pour remplir.'};
  const host=String(request?.host||'').toLowerCase(),protocol=request?.protocol==='http:'?'http:':'https:';
  if(!/^[a-z0-9.-]{1,253}$/.test(host))return {error:'Site invalide.'};
  const save=request?.save,entries=[];
  for(const item of await all('items')){
    if(item.type!=='vault'||isDeleted(item)||item.secretsRestricted)continue;
    const data=await vaultData(item,false);
    if(!autofillHostMatches(data.url,host,protocol))continue;
    if(save&&data.username===String(save.username||''))return {error:'Ce compte est déjà dans le coffre. Change son mot de passe dans WolfGuard.'};
    if(request.id===item.id)return data.locked?{error:'Accès protégé de bout en bout : ouvre-le d’abord dans WolfGuard.'}:{username:data.username,password:data.password};
    entries.push({id:item.id,title:item.title||'Sans titre',username:data.username});
  }
  if(save){
    const username=String(save.username||'').slice(0,300),password=String(save.password||'').slice(0,1000);if(!password)return {error:'Aucun mot de passe saisi.'};
    await put('items',{id:uid(),type:'vault',title:String(save.title||'').trim().slice(0,120)||host,vaultBlobEnc:await encSecret(JSON.stringify({username,password,url:protocol+'//'+host,host:'',notes:'',totp:'',custom:[]})),encryptionVersion:2,tags:[],folderId:workspaceRootFolder('vault'),favorite:false,createdAt:now(),updatedAt:now()});
    return {saved:'Compte enregistré dans le coffre.'};
  }
  return request.id?{error:'Accès introuvable pour ce site.'}:{entries};
}
window.addEventListener('message',async event=>{
  if(event.source!==window||event.origin!==location.origin||event.data?.type!=='wolfguard-autofill-ask')return;
  const {id,request}=event.data,answer=await autofillAnswer(request).catch(error=>({error:error.message}));
  window.postMessage({type:'wolfguard-autofill-answer',id,answer},location.origin);
});
