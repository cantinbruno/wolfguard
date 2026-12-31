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
