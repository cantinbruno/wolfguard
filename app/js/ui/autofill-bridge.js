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
  const entries=[];
  for(const item of await all('items')){
    if(item.type!=='vault'||isDeleted(item)||item.secretsRestricted)continue;
    const data=await vaultData(item,false);
    if(!autofillHostMatches(data.url,host,protocol))continue;
    if(request.id===item.id)return data.locked?{error:'Accès protégé de bout en bout : ouvre-le d’abord dans WolfGuard.'}:{username:data.username,password:data.password};
    entries.push({id:item.id,title:item.title||'Sans titre',username:data.username});
  }
  return request.id?{error:'Accès introuvable pour ce site.'}:{entries};
}
window.addEventListener('message',async event=>{
  if(event.source!==window||event.origin!==location.origin||event.data?.type!=='wolfguard-autofill-ask')return;
  const {id,request}=event.data,answer=await autofillAnswer(request).catch(error=>({error:error.message}));
  window.postMessage({type:'wolfguard-autofill-answer',id,answer},location.origin);
});
