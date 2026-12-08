'use strict';

const workspaceAccess=(()=>{
  let generation=0,timer=0,controller=null,mountedRoot=null;
  function unmount(){generation++;clearTimeout(timer);timer=0;controller?.abort();controller=null;mountedRoot?.replaceChildren();mountedRoot=null;}
  function mount(root,mode='access'){
    unmount();mountedRoot=root;const token=generation,key=state.vaultKey;controller=new AbortController();const signal=controller.signal;
    const live=()=>generation===token&&root.isConnected&&state.vaultKey===key&&!$('#app').classList.contains('hidden');
    const cloud=()=>typeof WolfGuardCloud==='undefined'?null:WolfGuardCloud;
    const available=()=>!!(cloud()?.enabled&&cloud().hasSession());
    const request=(path,value)=>cloud().agentRequest('access'+path,value,{signal});
    const find=selector=>root.querySelector(selector);
    let query='',presence='all',data=null,busy=false,refreshing=null,stale=true,reputationQuery='',reputationPage=0;
    root.innerHTML='<header class="settings-panel-head"><div class="settings-heading">'+settingsIcon('key-round')+'<h3>Accès</h3></div><button type="button" class="settings-btn settings-btn-icon" id="wgAccessRefresh" aria-label="Actualiser les connexions" title="Actualiser les connexions">'+settingsIcon('refresh-cw')+'</button></header><p class="access-intro">Chaque connexion est rattachée à un utilisateur, son navigateur et son adresse IP.</p><p class="access-permissions">Cette gestion est réservée aux administrateurs.</p><p id="wgAccessError" class="access-error" role="alert"></p><p id="wgAccessStatus" class="access-feedback" role="status" aria-live="polite"></p><section class="access-section" aria-labelledby="wgAccessConnectionsTitle"><div class="access-section-heading"><h4 id="wgAccessConnectionsTitle">Connexions</h4><span id="wgAccessCount"></span></div><p id="wgAccessIP" class="access-help"></p><div class="access-session-filters"><label>Rechercher<input type="search" id="wgAccessSearch" placeholder="Compte, navigateur, adresse IP?"></label><label>État<select id="wgAccessPresence"><option value="all">Toutes les sessions</option><option value="online">En ligne</option><option value="inactive">Inactives</option><option value="current">Cet onglet</option></select></label></div><div id="wgAccessConnections" class="access-list">'+skeletonHTML('Chargement des connexions…',3)+'</div></section><section class="access-section" aria-labelledby="wgAccessBlocksTitle"><div class="access-section-heading"><h4 id="wgAccessBlocksTitle">Adresses IP bloquées</h4><span id="wgAccessBlockCount"></span></div><form id="wgAccessBlockForm" class="access-block-form"><label for="wgAccessBlockIP">Bloquer une adresse IP</label><div><input id="wgAccessBlockIP" type="text" maxlength="64" placeholder="IPv4 ou IPv6" autocomplete="off" spellcheck="false" required><button type="submit" class="settings-btn" id="wgAccessBlockSubmit">Bloquer l’IP</button></div></form><p class="access-help">Bloquer une IP coupe ses connexions et empêche une nouvelle connexion. Une IP peut être commune à plusieurs personnes. Ta propre IP reste protégée contre le blocage.</p><div id="wgAccessBlocks" class="access-list">'+skeletonHTML('Chargement des blocages…',2)+'</div></section>';
    const blocking=mode==='blocking';
    find('.settings-heading h3').textContent=blocking?'Blocage des adresses IP':'Connexions';
    find('.access-intro').textContent=blocking?'Les adresses bloquées reçoivent la même réponse qu’une adresse de site inconnue.':'Consultez les sessions par compte, navigateur et adresse IP.';
    find('#wgAccessConnectionsTitle').closest('section').hidden=blocking;
    find('#wgAccessBlocksTitle').closest('section').hidden=!blocking;
    if(blocking){
      find('#wgAccessBlocksTitle').closest('section').insertAdjacentHTML('beforebegin','<section class="access-section reputation-section"><header class="access-section-heading"><h4>Réseaux malveillants connus</h4><button type="button" class="settings-btn" id="wgReputationRefresh">Mettre à jour la liste</button></header><p id="wgReputationInfo" role="status"></p><p class="access-help">Source : <a href="https://www.spamhaus.org/blocklists/do-not-route-or-peer/" target="_blank" rel="noopener noreferrer">Spamhaus Project · DROP</a>. Réseaux signalés pour des activités malveillantes. Mise à jour quotidienne ; une liste périmée de plus de 72 h cesse de bloquer.</p><label class="reputation-search">Rechercher un réseau<input type="search" id="wgReputationSearch" placeholder="Adresse, réseau ou référence SBL" maxlength="100"></label><div id="wgReputationList"></div><div class="reputation-pagination"><button type="button" class="settings-btn" id="wgReputationPrevious">Précédent</button><span id="wgReputationPage"></span><button type="button" class="settings-btn" id="wgReputationNext">Suivant</button></div><p id="wgReputationCopyright" class="access-help"></p></section>');
      find('#wgReputationSearch').oninput=()=>{reputationQuery=find('#wgReputationSearch').value.trim();reputationPage=0;clearTimeout(timer);timer=setTimeout(()=>refresh(),300);};
      find('#wgReputationPrevious').onclick=()=>{reputationPage=Math.max(0,reputationPage-1);refresh();};find('#wgReputationNext').onclick=()=>{reputationPage++;refresh();};
      find('#wgReputationRefresh').onclick=async()=>{if(busy)return;busy=true;render();try{await request('/reputation/refresh',{});feedback('Liste de réputation vérifiée. La source est interrogée au maximum une fois par heure.');}catch(error){feedback(error.message,true);}finally{busy=false;await refresh({clearError:false});}};
    }
    if(!blocking){
      find('#wgAccessConnectionsTitle').closest('section').insertAdjacentHTML('beforebegin','<section class="access-section emergency-panel"><header class="access-section-heading"><h4>En cas d’incident</h4></header>'
        +'<div class="emergency-row"><div><strong>Arrêt d’urgence</strong><p id="wgEmergencyState" class="access-help">Lecture…</p></div><button type="button" class="settings-btn access-danger" id="wgEmergencyToggle" disabled>Tout arrêter</button></div>'
        +'<div class="emergency-row"><div><strong>Changer la clé de l’espace</strong><p class="access-help">Rechiffre toutes les données et les copies des 7 derniers jours avec une clé neuve, puis déconnecte tout le monde. Les sauvegardes faites avant restent lisibles avec leur propre clé.</p></div><button type="button" class="settings-btn access-danger" id="wgRotateKey">Changer la clé</button></div>'
        +'<details class="emergency-steps"><summary>Procédure « j’ai été piraté »</summary><ol>'
        +'<li><strong>Tout arrêter</strong> avec le bouton ci-dessus : prise en main, terminal et fichiers sont coupés sur tous les postes.</li>'
        +'<li>Dans la liste ci-dessous, <strong>déconnecter</strong> chaque session que tu ne reconnais pas et <strong>bloquer son IP</strong>.</li>'
        +'<li><button type="button" class="settings-btn" data-open-settings="account">Mon compte</button> Changer ton code personnel, puis créer de nouveaux codes de secours. Si ton téléphone est compromis, changer de téléphone Authenticator.</li>'
        +'<li><button type="button" class="settings-btn" data-open-settings="journal">Journal</button> Repérer depuis quand : connexions, accès refusés, clés BitLocker affichées, liens de partage créés.</li>'
        +'<li><button type="button" class="settings-btn" data-open-settings="users">Utilisateurs</button> Désactiver tout compte suspect ou inconnu.</li>'
        +'<li>Dans Sécurité, retirer tout poste que tu ne reconnais pas (fiche du poste, onglet Agent).</li>'
        +'<li><strong>Changer la clé de l’espace</strong> avec le bouton ci-dessus si les données ont pu être lues.</li>'
        +'<li>Sur ton PC : <code>node scripts/create-private-link.mjs --rotate</code>, puis publier. L’ancien lien privé cesse de marcher.</li>'
        +'<li>Changer en priorité, dans les vrais services, les mots de passe du coffre : messagerie, comptes administrateur, banque.</li>'
        +'<li>Si des fiches ont été modifiées : leur historique, ou en dernier recours la sauvegarde (README : « Si le PC principal est perdu »).</li>'
        +'<li>Quand tout est propre, lever l’arrêt d’urgence.</li></ol></details></section>');
      root.querySelectorAll('[data-open-settings]').forEach(button=>button.onclick=()=>openSettings(button.dataset.openSettings));
      const toggle=find('#wgEmergencyToggle');let pausedAt=null;
      const show=()=>{if(!live())return;find('#wgEmergencyState').textContent=pausedAt?'Actif depuis le '+new Date(pausedAt).toLocaleString('fr-FR')+' : aucune prise en main possible.':'Inactif. Coupe d’un coup toute prise en main, tout terminal et tout transfert de fichiers.';toggle.textContent=pausedAt?'Lever l’arrêt':'Tout arrêter';toggle.disabled=!cloud()?.isAdmin?.();toggle.title=toggle.disabled?'Réservé aux administrateurs':'';};
      cloud()?.agentRequest('remote/emergency',undefined,{signal}).then(result=>{pausedAt=result.pausedAt;show();},()=>{if(live())find('#wgEmergencyState').textContent='État non disponible.';});
      const rotate=find('#wgRotateKey');rotate.disabled=!cloud()?.isAdmin?.();rotate.title=rotate.disabled?'Réservé aux administrateurs':'';
      rotate.onclick=async()=>{
        const code=await appPrompt('Ton code personnel de 8 chiffres. Toutes les données seront rechiffrées avec une clé neuve et chaque session, la tienne comprise, sera fermée.','',{title:'Changer la clé de l’espace',inputType:'password',confirmLabel:'Changer la clé'});
        if(code===null)return;
        rotate.disabled=true;
        try{await cloud().agentRequest('workspace/rotate-key',{code},{signal});location.reload();}catch(error){feedback(error.message,true);rotate.disabled=false;}
      };
      toggle.onclick=async()=>{
        const on=!pausedAt;
        if(on&&!await appConfirm('Couper tout de suite toutes les prises en main, terminaux et transferts de fichiers, et refuser les nouveaux jusqu’à ce que tu lèves l’arrêt ?',{title:'Arrêt d’urgence',confirmLabel:'Tout arrêter',danger:true}))return;
        toggle.disabled=true;
        try{pausedAt=(await cloud().agentRequest('remote/emergency',{on},{signal})).pausedAt;}catch(error){feedback(error.message,true);}
        show();
      };
    }
    function feedback(message,error=false){if(live())find(error?'#wgAccessError':'#wgAccessStatus').textContent=message;}
    const date=value=>value?new Date(value).toLocaleString('fr-FR',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'Non renseigné';
    function render(){
      if(!live())return;
      const disabled=busy||stale||!available();
      find('.access-permissions').textContent=cloud()?.can('access.manage')?'Tu peux gérer les connexions. Les sessions du propriétaire restent protégées.':'Les actions disponibles dépendent des autorisations de tes groupes.';
      find('#wgAccessBlockSubmit').disabled=disabled||!cloud()?.can('access.block');find('#wgAccessBlockIP').disabled=disabled||!cloud()?.can('access.block');
      if(blocking)find('#wgReputationRefresh').disabled=disabled||!cloud()?.can('access.block');
      if(!data)return;
      if(blocking&&data.reputation){
        const list=data.reputation;reputationPage=list.page;
        find('#wgReputationInfo').textContent=list.total+' réseaux · Source du '+date(list.updatedAt)+(list.expired?' · Liste périmée, blocage automatique suspendu':' · Blocage actif')+(list.error?' · '+list.error:'');
        find('#wgReputationList').innerHTML=list.entries.map(row=>'<div class="reputation-row"><code>'+esc(row.cidr)+'</code><span>'+esc(row.sblid)+'</span><span class="access-badge">'+(list.expired?'Périmé':'Bloqué')+'</span></div>').join('')||'<p class="access-empty">Aucun réseau ne correspond.</p>';
        find('#wgReputationPage').textContent=(list.page+1)+' / '+list.pages+' · '+list.filtered+' résultat(s)';find('#wgReputationPrevious').disabled=busy||list.page===0;find('#wgReputationNext').disabled=busy||list.page+1>=list.pages;
        find('#wgReputationCopyright').textContent=[...new Set(list.sources.map(source=>source.copyright))].join(' · ');
      }
      find('#wgAccessCount').textContent=data.connections.length+' session'+(data.connections.length>1?'s':'');
      find('#wgAccessBlockCount').textContent=String(data.blocks.length);
      find('#wgAccessIP').textContent=data.currentIP?'Ton IP : '+data.currentIP:'L’hébergement ne transmet pas l’IP de cette connexion. Les sessions restent déconnectables.';
      const focused=document.activeElement,focusAction=focused?.dataset.accessAction,focusId=focused?.dataset.accessId;
      find('#wgAccessConnections').innerHTML=data.connections.filter(row=>(!query||[row.username,row.device,row.ip].some(value=>String(value||'').toLocaleLowerCase().includes(query)))&&(presence==='all'||presence==='current'&&row.current||presence==='online'&&row.online||presence==='inactive'&&!row.online)).map(row=>'<article class="access-card" data-access-session="'+esc(row.id||'')+'"><div class="access-card-heading"><strong>'+esc(row.username||row.device)+'</strong><span class="access-device">'+esc(row.device)+'</span>'+(row.current?'<span class="access-badge">Cet onglet</span>':'')+'<span class="access-presence" data-online="'+row.online+'">'+(stale?'État non confirmé':row.online?'En ligne':'Inactive')+'</span></div><code class="access-ip">'+esc(row.ip||'IP non disponible')+'</code><p class="access-details">Connexion : '+esc(date(row.createdAt))+'<br>Dernière activité : '+esc(date(row.lastSeen))+'</p><div class="access-actions"><button type="button" class="settings-btn" data-access-action="disconnect" data-access-id="'+esc(row.id||'')+'" '+(disabled||!cloud()?.can('access.disconnect')||!row.id?'disabled':'')+'>'+(row.current?'Déconnecter cet onglet':'Déconnecter')+'</button><button type="button" class="settings-btn access-danger" data-access-action="block" data-access-id="'+esc(row.id||'')+'" '+(disabled||!cloud()?.can('access.block')||!row.ip||row.sameIP||row.current?'disabled':'')+' title="'+(row.sameIP||row.current?'Cette IP est utilisée par ta connexion':'Couper les connexions et bloquer cette IP')+'">Bloquer l’IP</button>'+(row.current?'<button type="button" class="settings-btn" data-access-action="name" data-access-id="'+esc(row.id||'')+'">Nommer cet appareil</button>':'')+(row.sameIP&&!row.current?'<small>Même IP que toi</small>':'')+'</div></article>').join('')||'<p class="access-empty">Aucune connexion active.</p>';
      find('#wgAccessBlocks').innerHTML=data.blocks.map(row=>'<article class="access-card access-blocked"><div><code class="access-ip">'+esc(row.ip)+'</code><p class="access-details">Bloquée le '+esc(date(row.createdAt))+'</p></div><button type="button" class="settings-btn" data-access-action="unblock" data-access-id="'+esc(row.id)+'" '+(disabled||!cloud()?.can('access.unblock')?'disabled':'')+'>Débloquer</button></article>').join('')||'<p class="access-empty">Aucune adresse IP bloquée.</p>';
      if(focusAction&&focusId){const button=[...root.querySelectorAll('[data-access-action]')].find(button=>button.dataset.accessAction===focusAction&&button.dataset.accessId===focusId);if(button&&!button.disabled)button.focus({preventScroll:true});}
    }
    find('#wgAccessSearch').oninput=event=>{query=event.target.value.trim().toLocaleLowerCase();render();};
    find('#wgAccessPresence').onchange=event=>{presence=event.target.value;render();};
    async function refresh({clearError=true}={}){
      if(!live()||busy)return;if(refreshing)return refreshing;
      if(!available()){find('#wgAccessConnections').textContent='La gestion des accès est disponible dans l’espace partagé en ligne.';find('#wgAccessBlocks').textContent='Connecte cet espace au service partagé.';render();return;}
      find('#wgAccessRefresh').disabled=true;
      refreshing=(async()=>{
        try{const endpoint=blocking?'/reputation?page='+reputationPage+'&q='+encodeURIComponent(reputationQuery):'';const result=await request(endpoint);if(!live())return;data=result;stale=false;if(clearError)feedback('',true);render();}
        catch(error){if(live()){stale=true;feedback('Les accès n’ont pas pu être actualisés. '+error.message,true);if(!data){find('#wgAccessConnections').textContent='Connexions indisponibles.';find('#wgAccessBlocks').textContent='Blocages indisponibles.';}render();}}
        finally{if(live())find('#wgAccessRefresh').disabled=false;}
      })();
      try{await refreshing;}finally{refreshing=null;}
    }
    async function nameDevice(){
      let current='';try{current=localStorage.getItem('wg-device-name')||'';}catch{}
      const name=String(await appPrompt('Nom de cet appareil (gardé dans ce navigateur, repris à chaque connexion)',current,{title:'Nommer cet appareil'})||'').trim().slice(0,40);
      if(!name||!live())return;
      try{localStorage.setItem('wg-device-name',name);await request('/name',{name});feedback('Appareil nommé.');}catch(error){feedback(error.message,true);}
      if(live())await refresh({clearError:false});
    }
    async function perform(action,value,label){
      if(busy||!live()||stale||!cloud()?.can('access.'+action))return;
      const message=action==='disconnect'?'Déconnecter '+label+' ? Cette session devra saisir le code à nouveau.':action==='block'?'Bloquer l’IP '+label+' ? Toutes ses connexions seront coupées et elle ne pourra plus se reconnecter.':'Débloquer l’IP '+label+' ? Une nouvelle connexion avec le code sera autorisée.';
      if(!await appConfirm(message,{title:action==='block'?'Bloquer une IP':action==='unblock'?'Débloquer une IP':'Déconnecter une session',confirmLabel:action==='block'?'Bloquer':action==='unblock'?'Débloquer':'Déconnecter',danger:action!=='unblock'})||!live()||busy)return;
      busy=true;feedback('');feedback('',true);render();
      try{const result=await request('/'+action,value);if(!live())return;if(result.current){await lockApplication();return;}feedback(action==='block'?'IP bloquée et connexions coupées.':action==='unblock'?'IP débloquée. Les anciennes sessions restent déconnectées.':'Session déconnectée.');if(action==='block')find('#wgAccessBlockIP').value='';}
      catch(error){feedback(error.message,true);}
      finally{busy=false;if(live())await refresh({clearError:false});}
    }
    root.addEventListener('click',event=>{
      const button=event.target.closest('[data-access-action]');if(!button||button.disabled||!data)return;
      const action=button.dataset.accessAction,id=button.dataset.accessId;
      if(action==='name'){nameDevice();return;}
      if(action==='unblock'){const row=data.blocks.find(row=>row.id===id);if(row)perform(action,{id},row.ip);}
      else{const row=data.connections.find(row=>row.id===id);if(row)perform(action,action==='block'?{ip:row.ip}:{id},action==='block'?row.ip:row.current?'cet onglet':row.device+' · '+(row.ip||'IP non disponible'));}
    },{signal});
    find('#wgAccessBlockForm').onsubmit=event=>{event.preventDefault();const ip=find('#wgAccessBlockIP').value.trim();if(ip)perform('block',{ip},ip);};
    find('#wgAccessRefresh').onclick=()=>refresh();
    async function poll(){try{if(!document.hidden)await refresh();}finally{if(live())timer=setTimeout(poll,20000);}}
    render();poll();
  }
  return {mount,unmount};
})();
