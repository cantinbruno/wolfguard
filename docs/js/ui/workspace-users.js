'use strict';

// "Comptes" tab: one table of accounts. Each row shows the person, their single group (a selector),
// their state, their last connection and a small actions menu. Rights themselves live in the "Droits" tab.
const workspaceUsers=(()=>{
  let generation=0,timer=0,controller=null,canLeave=async()=>true;
  function unmount(){generation++;clearTimeout(timer);controller?.abort();controller=null;canLeave=async()=>true;}
  function mount(root){
    unmount();const token=generation,key=state.vaultKey;controller=new AbortController();const signal=controller.signal;
    const live=()=>generation===token&&root.isConnected&&state.vaultKey===key&&!$('#app').classList.contains('hidden');
    const cloud=()=>typeof WolfGuardCloud==='undefined'?null:WolfGuardCloud;
    const available=()=>cloud()?.enabled&&cloud().hasSession()&&(cloud().isAdmin()||cloud().can?.('users.read'));
    const manage=(action='manage')=>cloud()?.can?.('users.'+({edit:'edit',toggle:'disable',reset:'reset','reset-otp':'mfa',disconnect:'sessions',delete:'delete',create:'create'}[action]||action));
    const rights=()=>cloud()?.can?.('users.permissions');
    const request=(path,value)=>cloud().agentRequest('users'+path,value,{signal});
    const find=selector=>root.querySelector(selector);
    const date=value=>value?new Date(value).toLocaleString('fr-FR',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}):'Jamais';
    const accountState=user=>user.disabled?'disabled':user.credentialPending?'pending':'active';
    const STATE_LABEL={active:'Actif',pending:'À activer',disabled:'Désactivé'};
    const protectedAdmin=user=>user?.role==='admin';
    let chosen='',rightsReady=false;
    let users=[],groups=null,groupsAt=0,filter='all',search='',busy=false,stale=true,editing=null,refreshing=null,confirming=false;
    root.classList.add('users-manager','accounts-manager');
    root.innerHTML=`<header class="accounts-head-bar"><div class="accounts-title"><span class="accounts-title-icon" aria-hidden="true">${settingsIcon('users')}</span><div><h3>Comptes et droits</h3><p id="wgUsersSummary">Chargement…</p></div></div><div class="actions"><button type="button" class="settings-btn settings-btn-icon" id="wgUsersRefresh" aria-label="Actualiser les comptes" title="Actualiser">${settingsIcon('refresh-cw')}</button><button type="button" class="settings-btn primary" id="wgUserAdd">${settingsIcon('plus')}Nouvel utilisateur</button></div></header>
      <p id="wgUsersError" class="access-error" role="alert"></p><p id="wgUsersStatus" class="access-feedback" role="status"></p>
      <section id="wgUserInvitation" class="accounts-card accounts-invitation" aria-labelledby="wgUserInvitationTitle" hidden><header><div><span class="users-eyebrow">INVITATION · 24 H · USAGE UNIQUE</span><h4 id="wgUserInvitationTitle">Lien prêt à partager</h4></div><button type="button" class="settings-btn" id="wgUserInvitationClose">Fermer</button></header><p id="wgUserInvitationHelp"></p><textarea id="wgUserInvitationLink" rows="2" readonly aria-label="Lien personnel de connexion"></textarea><div class="actions"><button type="button" class="settings-btn primary" id="wgUserInvitationCopy">Copier le lien</button><a class="settings-btn" id="wgUserInvitationEmail">Préparer l’e-mail</a></div></section>
      <form id="wgUserForm" class="accounts-card accounts-form" hidden><h4 id="wgUserFormTitle"></h4><p class="accounts-hint" id="wgUserGuestHelp">Le nouveau compte n’a aucun groupe : il ne voit rien tant que tu ne lui en attribues pas un.</p><p class="accounts-hint" id="wgUserLinkHelp" hidden>Un lien personnel est créé, valable 24 h et à usage unique. La personne saisit elle-même son adresse e-mail et choisit son code en l’ouvrant.</p><div class="agent-seg accounts-mode" id="wgUserMode" role="group" aria-label="Mode d’invitation"><button type="button" data-user-mode="email" aria-pressed="true">Par adresse e-mail</button><button type="button" data-user-mode="link" aria-pressed="false">Copier un lien</button></div><label id="wgUserNameLabel">Adresse e-mail<input id="wgUserName" type="email" inputmode="email" maxlength="254" autocomplete="off" required></label><p id="wgUserFormError" class="access-error" role="alert"></p><div class="actions"><button type="submit" class="settings-btn primary" id="wgUserSave">Créer</button><button type="button" class="settings-btn" id="wgUserCancel">Annuler</button></div></form>
      <div class="people-layout"><aside class="people-list" aria-label="Comptes"><label class="users-search accounts-search">${settingsIcon('search')}<input id="wgUsersSearch" type="search" placeholder="Rechercher un compte ou un groupe" aria-label="Rechercher un compte ou un groupe"></label><div class="accounts-filters" id="wgUsersFilter" role="group" aria-label="Filtrer par état"></div><div id="wgUsersList"><p class="accounts-empty">Chargement…</p></div></aside>
      <div class="people-detail"><section id="wgUserCard" class="accounts-card people-card" aria-label="Compte choisi" hidden></section><div id="settings-rights" ${rights()?'':'hidden'}></div></div></div>`;
    const feedback=(message,error=false)=>{if(live())find(error?'#wgUsersError':'#wgUsersStatus').textContent=message;};
    canLeave=async()=>{
      if(busy){feedback('Enregistrement en cours.',true);return false;}
      if(find('#wgUserForm').dataset.dirty!=='true'||find('#wgUserForm').hidden)return true;
      if(confirming)return false;confirming=true;
      try{return await appConfirm('Quitter la saisie du compte sans l’enregistrer ?',{title:'Modifications en cours',confirmLabel:'Quitter sans enregistrer'});}finally{confirming=false;}
    };
    function showInvitation(invitation,username){
      const url=new URL(location.href),key=/^#access=([a-f0-9]{64})/.exec(url.hash)?.[1]||url.searchParams.get('access');if(url.searchParams.has('access'))url.searchParams.delete('access');url.hash=(key?'access='+key+'&':'')+'account='+invitation.ticket;find('#wgUserInvitationLink').value=url.href;invitation.ticket='';
      find('#wgUserInvitationEmail').href='mailto:'+encodeURIComponent(username||'')+'?subject='+encodeURIComponent('Votre accès WolfGuard')+'&body='+encodeURIComponent('Voici votre lien personnel WolfGuard :\n'+url.href+'\nValable 24 h, une seule utilisation.\n');
      find('#wgUserInvitationHelp').textContent='Valable jusqu’au '+date(invitation.expiresAt)+'.';
      find('#wgUserInvitationEmail').hidden=!username;find('#wgUserInvitation').dataset.invitationId=invitation.id||'';find('#wgUserInvitation').hidden=false;find('#wgUserInvitation').scrollIntoView({block:'nearest'});find('#wgUserInvitationCopy').focus();
    }
    // Group choices: the automatic administrator group, then the groups created below.
    const choices=()=>{if(!groups)return [];return [...['admin','default'].map(kind=>groups.groups.find(group=>group.presetKind===kind)).filter(Boolean),...groups.groups.filter(group=>!group.preset)];}
    const presetLabel=group=>group.presetKind==='admin'?'Administrateur':group.presetKind==='default'?'Default':group.name;;
    const groupOf=user=>choices().find(group=>group.memberIds.includes(user.id));
    const groupName=user=>{const group=groupOf(user);return group?presetLabel(group):(user.permissions?.accessGroup?.names||[])[0]||'';};
    function groupCell(user){
      if(protectedAdmin(user))return '<span class="accounts-badge" data-tone="owner">Propriétaire · accès complet</span>';
      if(!rights()||!groups)return '<span class="accounts-muted">'+esc(groupName(user)||'Aucun groupe')+'</span>';
      const current=groupOf(user),options=choices();
      if(!options.length)return '<span class="accounts-muted">Crée un groupe ci-dessous</span>';
      return '<select class="accounts-group-select" data-user-group="'+esc(user.id)+'" aria-label="Groupe de '+esc(user.username)+'" '+(busy||stale?'disabled':'')+'>'+(current?'':'<option value="" selected disabled>Aucun groupe</option>')+options.map(group=>'<option value="'+esc(group.id)+'" '+(current?.id===group.id?'selected':'')+'>'+esc(group.presetKind==='admin'?'Administrateur':group.name)+'</option>').join('')+'</select>';
    }
    function actionsMenu(user){
      const off=busy||stale,button=(role,style)=>(action,label,disabled=false,danger=false)=>'<button type="button" '+role+' class="'+style+(danger?' is-danger':'')+'" data-user-action="'+action+'" data-user-id="'+esc(user.id)+'" '+(off||disabled||(!manage(action)&&action!=='security')?'disabled':'')+'>'+label+'</button>';
      const mfa=user.mfa?.complete,item=button('role="menuitem"','accounts-menu-item'),direct=button('','settings-btn');
      return direct('disconnect','Déconnecter',!user.sessions)+(protectedAdmin(user)?'':direct('toggle',user.disabled?'Activer':'Désactiver',false,!user.disabled))+'<details class="accounts-menu"><summary aria-label="Actions pour '+esc(user.username)+'">⋯</summary><div role="menu">'
        +item('edit','Renommer')
        +(user.current?item('security',mfa?'Gérer ma MFA':'Configurer ma MFA'):'')
        +item('reset',user.credentialPending?'Nouveau lien d’invitation':'Réinitialiser le code',user.current)
        +(!protectedAdmin(user)?item('reset-otp','Réinitialiser Authenticator'):'')
        +item('delete','Supprimer le compte',protectedAdmin(user),true)
        +'</div></details>';
    }
    function visibleUsers(){
      return users.filter(user=>(!search||[user.username,groupName(user)].some(value=>String(value).toLocaleLowerCase().includes(search)))&&(filter==='all'||accountState(user)===filter));
    }
    // An active account unused for 90 days is an open door nobody watches.
    const idleDays=user=>accountState(user)==='active'&&!user.current?Math.floor((Date.now()-(user.lastLogin||user.createdAt||Date.now()))/86400000):0;
    function render(){
      if(!live())return;
      find('#wgUserAdd').disabled=busy||stale||!available()||!manage('create');
      const counts={all:users.length,active:0,pending:0,disabled:0};for(const user of users)counts[accountState(user)]++;
      find('#wgUsersSummary').textContent=users.length?users.length+' compte'+(users.length>1?'s':'')+' · '+counts.active+' actif'+(counts.active>1?'s':'')+(counts.pending?' · '+counts.pending+' à activer':'')+(counts.disabled?' · '+counts.disabled+' désactivé'+(counts.disabled>1?'s':''):'')+(n=>n?' · '+n+' inactif'+(n>1?'s':'')+' depuis 90 jours':'')(users.filter(user=>idleDays(user)>=90).length):'Aucun compte';
      find('#wgUsersFilter').innerHTML=[['all','Tous'],['active','Actifs'],['pending','À activer'],['disabled','Désactivés']].map(([value,label])=>'<button type="button" data-filter="'+value+'" aria-pressed="'+(filter===value)+'">'+label+' <b>'+counts[value]+'</b></button>').join('');
      const list=visibleUsers(),openMenu=find('.accounts-menu[open] summary')?.getAttribute('aria-label');
      find('#wgUsersList').innerHTML=list.length?list.map(user=>'<button type="button" class="people-row" data-user-row="'+esc(user.id)+'" aria-pressed="'+(user.id===chosen)+'"><span class="user-avatar" aria-hidden="true">'+esc(user.username.slice(0,2).toUpperCase())+'</span><span class="accounts-identity"><strong title="'+esc(user.username)+'">'+esc(user.username)+'</strong><small>'+(user.current?'Mon compte · ':'')+esc(protectedAdmin(user)?'Propriétaire':groupName(user)||'Aucun groupe')+(accountState(user)==='active'?'':' · '+STATE_LABEL[accountState(user)])+'</small></span></button>').join(''):'<p class="accounts-empty">'+(users.length?'Aucun compte ne correspond.':'Aucun compte.')+'</p>';
      const card=find('#wgUserCard'),user=users.find(row=>row.id===chosen);card.hidden=!user;
      if(user){
        const status=accountState(user),mfa=user.mfa?.complete;
        card.innerHTML='<header><div class="accounts-user"><span class="user-avatar" aria-hidden="true">'+esc(user.username.slice(0,2).toUpperCase())+'</span><div class="accounts-identity"><h4>'+esc(user.username)+'</h4><small class="accounts-muted">Dernière connexion : '+esc(date(user.lastLogin))+(user.sessions?' · '+user.sessions+' session'+(user.sessions>1?'s':''):'')+'</small></div></div><div class="actions accounts-actions">'+actionsMenu(user)+'</div></header>'
          +'<div class="accounts-cell"><span class="accounts-badge" data-tone="'+status+'">'+STATE_LABEL[status]+'</span><span class="accounts-badge" data-tone="'+(mfa?'mfa-on':'mfa-off')+'" data-mfa-state="'+(mfa?'complete':'missing')+'">MFA '+(mfa?'active':'à configurer')+'</span>'+(idleDays(user)>=90?'<span class="accounts-badge" data-tone="pending" title="Désactive ce compte s’il ne sert plus">Inactif depuis '+idleDays(user)+' j</span>':'')+'</div>'
          +'<div class="people-group"><strong>Groupe</strong>'+groupCell(user)+'</div>';
      }
      if(openMenu)[...root.querySelectorAll('.accounts-menu summary')].find(node=>node.getAttribute('aria-label')===openMenu)?.parentElement.setAttribute('open','');
    }
    // The rights below follow the chosen person: they are those of their group.
    const rightsOf=user=>protectedAdmin(user)?'owner':groupOf(user)?.id||null;
    async function choose(id){
      const user=users.find(row=>row.id===id);if(!user||id===chosen)return;
      if(rightsReady&&!await workspaceRights.show(rightsOf(user))||!live())return;
      chosen=id;render();
    }
    find('#wgUsersList').addEventListener('click',event=>{const row=event.target.closest('[data-user-row]');if(row)choose(row.dataset.userRow);},{signal});
    root.addEventListener('wolfguard-groups',event=>{groups=event.detail;groupsAt=Date.now();render();},{signal});
    async function loadGroups(){
      if(!rights()||!live())return;
      try{groups=await workspaceGroups.ensure(signal);groupsAt=Date.now();}catch(error){if(!signal.aborted)groups=null;}
    }
    async function refresh({reloadGroups=false}={}){
      if(!live()||busy)return;if(refreshing)return refreshing;
      if(!available()){find('#wgUsersList').innerHTML='<p class="accounts-empty">Gestion réservée aux comptes autorisés.</p>';return;}
      find('#wgUsersRefresh').disabled=true;
      refreshing=(async()=>{try{
        const recovered=stale,result=await request('');if(!live())return;users=result.users;stale=false;
        if(reloadGroups||!groups||Date.now()-groupsAt>60000)await loadGroups();
        if(!live())return;if(!users.some(user=>user.id===chosen))chosen=(users.find(user=>user.current)||users[0])?.id||'';
        // Mounted once the groups exist, so that both parts never initialise them at the same time.
        if(rights()&&!rightsReady){rightsReady=true;workspaceRights.mount(find('#settings-rights'),rightsOf(users.find(user=>user.id===chosen)));}
        else if(rightsReady&&reloadGroups&&groups)workspaceRights.sync(groups,users);
        render();if(recovered)feedback('',true);
      }catch(error){stale=true;feedback(error.message,true);render();}finally{if(live())find('#wgUsersRefresh').disabled=false;}})();
      try{await refreshing;}finally{refreshing=null;}
    }
    let inviteMode='email';
    function setMode(mode){
      inviteMode=mode;const link=mode==='link';
      for(const button of find('#wgUserMode').querySelectorAll('[data-user-mode]'))button.setAttribute('aria-pressed',String(button.dataset.userMode===mode));
      find('#wgUserNameLabel').hidden=link;find('#wgUserName').required=!link;find('#wgUserLinkHelp').hidden=!link;
      find('#wgUserSave').textContent=link?'Créer le lien':'Créer';
    }
    find('#wgUserMode').addEventListener('click',event=>{const button=event.target.closest('[data-user-mode]');if(button&&!editing)setMode(button.dataset.userMode);},{signal});
    function editor(user=null){
      editing=user;find('#wgUserMode').hidden=!!user;if(!user)setMode('email');find('#wgUserGuestHelp').hidden=!!user;const form=find('#wgUserForm');form.hidden=false;form.reset();form.dataset.dirty='false';find('#wgUserFormError').textContent='';find('#wgUserFormTitle').textContent=user?'Renommer le compte':'Nouvel utilisateur';find('#wgUserSave').textContent=user?'Enregistrer':'Créer';find('#wgUserName').value=user?.username||'';find('#wgUserName').readOnly=!!user&&protectedAdmin(user);find('#wgUserName').focus();form.scrollIntoView({block:'nearest'});
    }
    find('#wgUserForm').oninput=()=>{find('#wgUserForm').dataset.dirty='true';};
    find('#wgUsersSearch').oninput=event=>{search=event.target.value.trim().toLowerCase();render();};
    find('#wgUsersFilter').addEventListener('click',event=>{const button=event.target.closest('[data-filter]');if(!button)return;filter=button.dataset.filter;render();},{signal});
    find('#wgUserInvitationCopy').onclick=async()=>{const copied=await copyText(find('#wgUserInvitationLink').value);feedback(copied?'Lien copié.':'Copie impossible.',!copied);};
    find('#wgUserInvitationClose').onclick=()=>{find('#wgUserInvitationLink').value='';find('#wgUserInvitationEmail').removeAttribute('href');find('#wgUserInvitation').hidden=true;};
    find('#wgUserForm').onsubmit=async event=>{
      event.preventDefault();if(busy||stale||!live()||!manage(editing?'edit':'create'))return;
      if(!editing&&inviteMode==='link'){
        busy=true;find('#wgUserSave').disabled=true;render();
        try{const result=await request('/invite',{});if(!live())return;find('#wgUserForm').reset();find('#wgUserForm').hidden=true;find('#wgUserForm').dataset.dirty='false';feedback('Lien créé. Copie-le et transmets-le à la personne : elle choisira son code, puis tu lui attribueras un groupe.');showInvitation(result.invitation,'');}
        catch(error){if(live())find('#wgUserFormError').textContent=error.message;}
        finally{busy=false;if(live()){find('#wgUserSave').disabled=false;await refresh({reloadGroups:true});}}
        return;
      }
      const target=editing,value={username:find('#wgUserName').value.trim(),role:target?.role||'member'};if(target){value.id=target.id;value.disabled=target.disabled;}
      busy=true;find('#wgUserSave').disabled=true;render();
      try{const result=await request(target?'/update':'/create',value);if(!live())return;find('#wgUserForm').reset();find('#wgUserForm').hidden=true;find('#wgUserForm').dataset.dirty='false';if(result.reconnect){await lockApplication();return;}feedback(target?'Compte modifié.':'Compte créé. Transmets le lien personnel à la personne, puis attribue-lui un groupe.');if(result.invitation)showInvitation(result.invitation,value.username);}
      catch(error){if(live())find('#wgUserFormError').textContent=error.message;}
      finally{busy=false;if(live()){find('#wgUserSave').disabled=false;await refresh({reloadGroups:true});}}
    };
    find('#wgUserForm').onkeydown=event=>{if(event.key==='Escape'){event.stopPropagation();find('#wgUserCancel').click();}};
    find('#wgUserCancel').onclick=()=>{find('#wgUserForm').reset();find('#wgUserForm').hidden=true;find('#wgUserForm').dataset.dirty='false';editing=null;};
    find('#wgUserAdd').onclick=async()=>{if(await canLeave()&&live())editor();};
    find('#wgUsersRefresh').onclick=()=>refresh({reloadGroups:true});
    // One group per person: the selector applies the choice after a confirmation and signs the person out.
    find('#wgUserCard').addEventListener('change',async event=>{
      const select=event.target.closest('[data-user-group]');if(!select||busy||stale||!groups)return;
      const user=users.find(row=>row.id===select.dataset.userGroup);if(!user||!select.value)return;
      const target=choices().find(group=>group.id===select.value);
      if(!await appConfirm('Attribuer le groupe « '+presetLabel(target)+' » à '+user.username+' ? Ses sessions seront déconnectées.',{title:'Changer de groupe',confirmLabel:'Attribuer'})||!live()){render();return;}
      busy=true;render();feedback('');feedback('',true);
      try{const result=await cloud().agentRequest('users/groups/memberships',{userId:user.id,groupIds:[select.value],revision:groups.revision},{signal});if(!live())return;if(result.reconnect){await lockApplication();return;}groups=result;groupsAt=Date.now();if(rightsReady){workspaceRights.sync(result,users);await workspaceRights.show(select.value);}feedback('Groupe enregistré pour '+user.username+'. Ses sessions ont été déconnectées.');}
      catch(error){feedback(error.message,true);await loadGroups();}
      finally{busy=false;if(live())await refresh({reloadGroups:true});}
    },{signal});
    root.addEventListener('click',async event=>{
      for(const menu of root.querySelectorAll('.accounts-menu[open]'))if(!menu.contains(event.target))menu.removeAttribute('open');
      const button=event.target.closest('[data-user-action]');if(!button||button.disabled||busy||stale)return;
      button.closest('details')?.removeAttribute('open');
      const user=users.find(row=>row.id===button.dataset.userId);if(!user)return;
      const action=button.dataset.userAction;
      if(action==='edit'){editor(user);return;}
      if(action==='security'&&user.current){if(await canLeave()&&live())window.openAccountMFA?.();return;}
      if(!manage(action)||!await canLeave()||!live())return;
      const labels={disconnect:'Déconnecter toutes les sessions',toggle:user.disabled?'Activer':'Désactiver',reset:'Réinitialiser le code','reset-otp':'Réinitialiser Authenticator',delete:'Supprimer définitivement'};
      if(!labels[action]||!await appConfirm(labels[action]+' de « '+user.username+' » ?',{title:'Gestion de '+user.username,confirmLabel:labels[action],danger:action==='delete'||action==='toggle'&&!user.disabled})||!live()||busy)return;
      busy=true;render();feedback('');feedback('',true);
      try{
        const path=action==='reset'?'reset-code':action==='toggle'?'update':action,value=action==='toggle'?{id:user.id,username:user.username,role:user.role,disabled:!user.disabled}:{id:user.id};
        const result=await request('/'+path,value);if(!live())return;if(result.reconnect){await lockApplication();return;}
        feedback(action==='reset'?'Nouveau lien créé.':'Action effectuée pour '+user.username+'.');
        if(result.invitation)showInvitation(result.invitation,user.username);
        if(action==='delete'&&result.purgeVaultHome)feedback('Coffre-fort personnel de '+user.username+' supprimé avec le compte.');
      }
      catch(error){feedback(error.message,true);}finally{busy=false;if(live())await refresh({reloadGroups:action==='delete'});}
    },{signal});
    async function poll(){try{if(!document.hidden)await refresh();}finally{if(live())timer=setTimeout(poll,20000);}}poll();
  }
  return {mount,unmount,beforeLeave:()=>canLeave()};
})();
