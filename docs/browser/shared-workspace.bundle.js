const WolfGuardSharedWorkspace = (() => {
// Three-way merge of decrypted snapshots, in memory only. Rich text, arrays and
// encrypted fields remain indivisible: concurrent edits must never be guessed.
const stores = ['items','folders','settings','activity'];
function sameValue(a,b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length && keys.every(key=>Object.hasOwn(b,key)&&sameValue(a[key],b[key]));
}
// What changed between two decrypted snapshots, in the form the server applies to the copy the user sees:
// records to put and ids to delete per collection. Null when nothing differs.
function diffWorkspace(base,next) {
  const patch={version:2,patch:1};let changes=0;
  for (const store of stores) {
    const field=store==='settings'?'key':'id';
    const before=new Map((base[store]||[]).map(row=>[row[field],row])),puts=[],seen=new Set();
    for (const row of next[store]||[]) {
      seen.add(row[field]);
      const old=before.get(row[field]);
      if (!old||!sameValue(old,row)) puts.push(row);
    }
    const deletions=[...before.keys()].filter(id=>!seen.has(id));
    patch[store]=puts;patch[store+'Delete']=deletions;changes+=puts.length+deletions.length;
  }
  return changes?patch:null;
}
function sharedConflict() {
  const error=new Error('Une autre personne a modifié les mêmes données. Ton brouillon est conservé ; enregistre-le en copie ou rouvre la fiche pour voir sa version actuelle.');
  error.code='SHARED_CONFLICT';return error;
}
// Projet ideas: everybody edits this one list, so it is merged idea by idea. The order is the one of whoever moved something.
function mergeIdeas(base,local,remote) {
  const index=list=>new Map(list.map(idea=>[idea.id,idea])),b=index(base),l=index(local),r=index(remote);
  const common=list=>list.map(idea=>idea.id).filter(id=>b.has(id)&&l.has(id)&&r.has(id));
  const [first,second]=sameValue(common(local),common(base))?[remote,local]:[local,remote];
  return [...new Set([...first,...second].map(idea=>idea.id))]
    .filter(id=>!b.has(id)||(l.has(id)&&r.has(id)))
    .map(id=>!l.has(id)?r.get(id):!r.has(id)||!sameValue(l.get(id),b.get(id))?l.get(id):r.get(id));
}
function mergeRecord(base,local,remote,store) {
  if (sameValue(local,base)) return remote;
  if (sameValue(remote,base)||sameValue(local,remote)) return local;
  if (store==='settings' && (local||remote)?.key==='projet.ideas' && [local?.value,remote?.value].every(Array.isArray)) return {...remote,value:mergeIdeas(base?.value||[],local.value,remote.value)};
  if (!base || !local || !remote) throw sharedConflict();
  const result={};
  for (const key of new Set([...Object.keys(base),...Object.keys(local),...Object.keys(remote)])) {
    let value;
    if (sameValue(local[key],base[key])) value=remote[key];
    else if (sameValue(remote[key],base[key])||sameValue(local[key],remote[key])) value=local[key];
    else if (store==='items' && key==='viewCount' && [base[key],local[key],remote[key]].every(Number.isSafeInteger) && local[key]>=base[key] && remote[key]>=base[key]) value=local[key]+remote[key]-base[key];
    else if (store==='items' && ['updatedAt','lastViewedAt'].includes(key) && [local[key],remote[key]].every(value=>typeof value==='string'&&Number.isFinite(Date.parse(value)))) value=Date.parse(local[key])>Date.parse(remote[key])?local[key]:remote[key];
    else throw sharedConflict();
    if (value!==undefined) Object.defineProperty(result,key,{value,enumerable:true,writable:true,configurable:true});
  }
  // Moving a record to the trash while someone edits it is also a conflict.
  if (!!local.deletedAt!==!!remote.deletedAt && (!!local.deletedAt!==!!base.deletedAt || !!remote.deletedAt!==!!base.deletedAt)) throw sharedConflict();
  return result;
}
function mergeWorkspace(base,local,remote) {
  const result=structuredClone(remote);
  for (const store of stores) {
    const field=store==='settings'?'key':'id';
    const before=new Map(base[store].map(row=>[row[field],row]));
    const wanted=new Map(local[store].map(row=>[row[field],row]));
    const latest=new Map(remote[store].map(row=>[row[field],row]));
    const merged=[];
    for (const id of new Set([...latest.keys(),...wanted.keys(),...before.keys()])) {
      const value=mergeRecord(before.get(id),wanted.get(id),latest.get(id),store);
      if (value!==undefined) merged.push(structuredClone(value));
    }
    result[store]=merged;
  }
  const folders=new Set(result.folders.filter(row=>!row.deletedAt).map(row=>row.id));
  const known=new Set([...base.folders,...local.folders,...remote.folders].map(row=>row.id));
  for (const row of [...result.folders,...result.items]) {
    const parent=Object.hasOwn(row,'parentId')?row.parentId:row.folderId;
    if (!row.deletedAt && parent && known.has(parent) && !folders.has(parent)) throw sharedConflict();
  }
  return result;
}

return Object.freeze({sameValue,diffWorkspace,sharedConflict,mergeWorkspace});
})();
