'use strict';

// Agents contact the server every 15 minutes (see server/lib/wolfguard/presence.mjs): a poste is reachable for
// 16 minutes after its last contact and its report stays fresh for one more minute.
const AGENT_REACHABLE_MS=16*60*1000,AGENT_REPORT_FRESH_MS=17*60*1000;

window.WolfGuardAgentProtection=(()=>{
  const names={'collect-logs':'Journal de l’agent','av-install':'Installation du moteur','av-scan':'Analyse des disques','av-update':'Actualisation des signatures','av-pause':'Suspension de la surveillance','av-resume':'Activation de la surveillance',refresh:'Collecte de l’état'};
  const states={queued:'En attente du poste',running:'En cours',completed:'Confirmée par le poste',failed:'Échec signalé par le poste',expired:'Expirée',cancelled:'Annulée'};
  const time=value=>value?new Date(value).toLocaleString('fr-FR'):'Non renseigné';
  function create({signal,can,onRefresh}){
    let host=null,mode='protection',model=null,id=null,controller=null,revision=0,busy=false,confirming=false,draft=null,draftRevision=0,commands=[],last=0,loading=false,historyWork=null,historyStale=true,message='',error='',query='',submittedId=null;
    const active=()=>!signal.aborted&&id&&can('edr.read',model?.agent);
    const live=()=>active()&&host?.isConnected;
    const find=selector=>host?.querySelector(selector);
    const fresh=()=>active()&&!model.stale&&model.agent?.online&&model.endpoint?.online&&Date.now()-model.endpoint.receivedAt<AGENT_REPORT_FRESH_MS&&Date.now()-model.endpoint.collectedAt<AGENT_REPORT_FRESH_MS;
    const manage=()=>active()&&can('edr.manage',model.agent);
    const request=(path,value)=>WolfGuardCloud.agentRequest('edr'+path,value,{signal:AbortSignal.any([signal,controller.signal])});
    const actionName=action=>names[action]||(action.startsWith('av-restore:')?'Restauration du fichier':action.startsWith('av-delete:')?'Suppression de la copie':action);
    function close(){revision++;controller?.abort();controller=null;host=null;model=null;id=null;busy=false;confirming=false;draft=null;commands=[];last=0;loading=false;historyWork=null;historyStale=true;message='';error='';query='';submittedId=null;}
    function hide(){host=null;}
    async function beforeLeave(){
      if(busy||confirming){if(live()){error='Une action est en cours. Patientez un instant.';draw();}return false;}
      return !draft||await appConfirm('Quitter les modifications de protection non enregistrées ?', {title:'Politique du poste',confirmLabel:'Quitter sans enregistrer'});
    }
    function button(action,label,disabled=false,danger=false){return '<button type="button" class="settings-btn'+(danger?' agent-protection-danger':'')+'" data-protection-action="'+esc(action)+'" '+(!manage()||!fresh()||historyStale||busy||disabled?'disabled':'')+'>'+label+'</button>';}
    function draw(){
      if(!live())return;
      const oldFocus=host.contains(document.activeElement)?document.activeElement:null;
      const focusKey=oldFocus?.dataset.protectionAction||oldFocus?.dataset.protectionField,selection=typeof oldFocus?.selectionStart==='number'?[oldFocus.selectionStart,oldFocus.selectionEnd]:null;
      const opened=new Set([...host.querySelectorAll('details[open]')].map(node=>node.dataset.protectionDisclosure));
      const row=model.endpoint,av=row?.snapshot?.wolfguardAntivirus,known=fresh(),working=av&&['installing','updating','scanning'].includes(av.state);
      const queued=commands.some(command=>command.action.startsWith('av-')&&['queued','running'].includes(command.status));
      const pauseQueued=commands.some(command=>command.action==='av-pause'&&['queued','running'].includes(command.status));
      const label=!known?'État à confirmer':!av?'Agent à mettre à jour':({ready:'Surveillance active',paused:'Surveillance suspendue',missing:'Installation en attente',installing:'Installation en cours',updating:'Signatures en cours',scanning:'Analyse en cours',error:'Intervention nécessaire'})[av.state]||'État à confirmer';
      let html='<div class="agent-protection-feedback"><p role="status" data-protection-feedback>'+esc(message)+'</p><p role="alert" data-protection-error>'+esc(error)+'</p></div>';
      if(!known)html+='<p class="agent-record-notice">'+(model.stale?'Les relevés sont indisponibles. Les dernières informations ne sont plus confirmées.':'Un poste connecté et un relevé récent sont nécessaires pour envoyer une action.')+'</p>';
      if(mode==='quarantine'){
        const all=av?.quarantine||[],rows=all.filter(file=>!query||[file.path,file.threat].some(value=>String(value).toLocaleLowerCase().includes(query)));
        html+='<div class="agent-quarantine-intro"><p>Les fichiers isolés sont conservés sous forme chiffrée sur ce poste. Restaurer remet le fichier à son emplacement initial ; supprimer la copie est définitif.</p><span>'+all.length+' fichier(s) affiché(s)</span></div><label class="agent-quarantine-search">Rechercher un fichier<input type="search" data-protection-field="search" placeholder="Nom, chemin ou détection…" value="'+esc(query)+'"></label><div class="agent-quarantine-list">';
        html+=rows.map(file=>'<article class="agent-quarantine-file"><div class="agent-quarantine-file-heading"><span class="agent-protection-state" data-state="'+esc(file.status)+'">'+esc(({quarantined:'En quarantaine',detected:'Déplacement non confirmé',restored:'Restauré'})[file.status]||file.status)+'</span><time>'+esc(time(file.detectedAt))+'</time></div><h4>'+esc(file.threat)+'</h4><p class="agent-quarantine-path">'+esc(file.path)+'</p>'+(file.message?'<p>'+esc(file.message)+'</p>':'')+'<div class="agent-protection-actions">'+(manage()?button('av-restore:'+file.id,'Restaurer',working||queued||file.status==='restored')+button('av-delete:'+file.id,'Supprimer la copie',working||queued,true):'<span>Consultation uniquement</span>')+'</div></article>').join('');
        if(!rows.length)html+='<p class="agent-protection-empty">'+(!av?'Aucun relevé de quarantaine disponible.':all.length?'Aucun fichier ne correspond à votre recherche.':'Aucun fichier en quarantaine remonté par ce poste.')+'</p>';
        html+='</div>'+(av?.quarantineTotal>all.length?'<p class="agent-record-caption">Le relevé est limité : '+av.quarantineTotal+' entrée(s) sur le poste.</p>':'');
      }else{
        const tone=!known?'unknown':av?.state||'unknown',heroText=av?.message||(!known?'Un poste connecté et un relevé récent sont nécessaires pour confirmer l’état.':!av?'Mettez à jour l’agent pour disposer des commandes antivirus.':av.state==='ready'?'Les fichiers nouveaux ou modifiés sont analysés en continu.':'');
        const tiles=[['Moteur',av?.installed?av.engineVersion||'ClamAV installé':av?'Non installé':'Non confirmé','cpu'],['Signatures',av?.signatureVersion||'Non renseignées','file-text'],['Mises à jour',time(av?.signatureAt),'refresh-cw'],['Temps réel',av?.realtimeZones?av.realtimeZones+' disque(s) ou dossier(s) surveillé(s)':av?'Non confirmé':'Non renseigné','shield-check'],['Dernière analyse',time(av?.lastScanAt),'clock'],['Dernier passage',av?av.scannedFiles+' fichier(s)'+(av.errors?' · '+av.errors+' non confirmé(s)':''):'Non renseigné','search']];
        html+='<section class="agent-protection-hero" data-state="'+tone+'"><span class="agent-protection-hero-icon" aria-hidden="true">'+settingsIcon(av?.state==='error'||!known?'shield-alert':'shield-check')+'</span><div class="agent-protection-hero-copy"><span class="agent-protection-hero-kicker">WolfGuard Antivirus</span><h3>'+esc(label)+'</h3>'+(heroText?'<p>'+esc(heroText)+'</p>':'')+'</div></section><div class="agent-protection-tiles">'+tiles.map(([name,value])=>'<div class="agent-protection-tile"><small>'+name+'</small><strong>'+esc(String(value))+'</strong></div>').join('')+'</div>';
        if(av?.scope?.length)html+='<p class="agent-protection-description"><strong>Disques surveillés</strong> '+av.scope.map(path=>'<code>'+esc(path)+'</code>').join(' ')+'</p>';
        if(av&&manage())html+='<div class="agent-protection-actions">'+(!av.installed?button('av-install','Réessayer l’installation',working||queued)+(working?button('av-pause','Annuler l’opération',pauseQueued):''):button('av-quick','Analyse rapide',working||queued)+button('av-test','Tester la protection (EICAR)',working||queued||!av.enabled)+button('av-scan','Analyser les disques',working||queued)+button('av-update','Actualiser les signatures',working||queued)+button(av.enabled?'av-pause':'av-resume',av.enabled?'Suspendre la surveillance':'Activer la surveillance',av.enabled?pauseQueued:working||queued||row?.policy.mode==='observe'))+button('refresh','Forcer la synchronisation',queued)+(model.agent.capabilities?.includes('agent-logs-v1')?button('collect-logs','Récupérer le journal',queued):'')+'</div>';
        html+='<p class="agent-record-caption">Tout le poste est surveillé : chaque fichier nouveau ou modifié sur les disques est analysé en quelques secondes (programmes, scripts, documents et archives en premier), pendant qu’un parcours de fond examine progressivement les fichiers déjà présents. Les protections du système restent actives. Les signatures sont vérifiées chaque heure. Le poste contacte WolfGuard toutes les 15 minutes : une action ou une synchronisation forcée est prise en compte à son prochain contact (15 minutes au plus), puis le poste passe en rythme rapide le temps de la tâche.</p></section>';
        const platform=model.agent.platform,harden=model.agent.capabilities?.includes('endpoint-harden-v1');
        const baseline={win32:'pare-feu sur tous les profils, Microsoft Defender (temps réel, cloud, programmes indésirables, protection réseau, règles anti-ransomware en blocage), SMBv1, compte invité et ouverture automatique de session désactivés, SmartScreen, contrôle de compte (UAC), WolfGuard Antivirus actif',linux:'pare-feu (SSH toujours autorisé), moteur ClamAV installé et à jour, analyse en continu, signatures automatiques, mises à jour de sécurité automatiques, protection SSH (fail2ban)',darwin:'pare-feu et mode furtif, Gatekeeper, mises à jour de sécurité automatiques'}[platform]||'';
        if(manage()&&baseline)html+='<section class="agent-protection-harden"><div><h4>Protection complète</h4><p>'+(harden?'Applique en une fois le socle de sécurité de ce poste ('+esc(({win32:'Windows',linux:'Linux',darwin:'macOS'})[platform])+') : '+esc(baseline)+'. Chaque étape est rapportée ; rien n’est modifié en dehors de cette liste.':'Mets à jour l’agent de ce poste pour pouvoir configurer sa protection complète.')+'</p></div>'+button('harden','Configurer la protection complète',!harden||queued)+'</section>';
        html+=model.extra||'';
        const monitor=row?.snapshot?.systemMonitor;
        if(monitor)html+='<details class="agent-record-disclosure" data-protection-disclosure="system" '+(opened.has('system')?'open':'')+'><summary>Surveillance système</summary><dl>'+[['Processus',monitor.processes],['Services',monitor.services],['Connexions',monitor.connections],['Éléments au démarrage',monitor.startupEntries],['Journaux accessibles',(monitor.eventLogs||[]).join(', ')||'Aucun confirmé']].map(([name,value])=>'<div><dt>'+name+'</dt><dd>'+esc(String(value))+'</dd></div>').join('')+'</dl>'+(monitor.limitations||[]).map(value=>'<p class="agent-record-caption">'+esc(value)+'</p>').join('')+'</details>';
        if(commands.length)html+='<section class="agent-protection-history"><h4>Dernières actions</h4>'+commands.map(command=>'<div><span><strong>'+esc(actionName(command.action))+'</strong><small>'+esc(command.result?.message||time(command.createdAt))+'</small></span>'+(command.action==='collect-logs'&&command.status==='completed'&&command.result?.hasLogs?'<button type="button" class="settings-btn" data-protection-logs="'+esc(command.id)+'">Voir le journal</button>':'')+'<span class="agent-protection-state" data-state="'+esc(command.status)+'">'+esc(states[command.status]||command.status)+'</span></div>').join('')+'</section>';
      }
      if(host.innerHTML===html)return;
      host.innerHTML=html;
      if(focusKey){const target=host.querySelector('[data-protection-action="'+CSS.escape(focusKey)+'"],[data-protection-field="'+CSS.escape(focusKey)+'"]');target?.focus({preventScroll:true});if(selection&&target?.type==='search')target.setSelectionRange(...selection);}
    }
    function history(force=false){
      if(!active())return Promise.resolve();
      if(historyWork)return force?historyWork.then(()=>history(true)):historyWork;
      if(!force&&Date.now()-last<8000)return Promise.resolve();
      const current=revision,target=id;loading=true;
      historyWork=(async()=>{
        try{const result=await request('/events?agentId='+encodeURIComponent(target));if(!active()||current!==revision||target!==id)return;commands=result.commands||[];last=Date.now();historyStale=false;if(error.startsWith('Suivi des actions'))error='';const sent=commands.find(command=>command.id===submittedId);if(sent&&['completed','failed','expired','cancelled'].includes(sent.status)){message=actionName(sent.action)+' : '+states[sent.status]+'.';if(sent.status==='failed')error=sent.result?.message||'Le poste n’a pas confirmé cette action.';submittedId=null;}}
        catch(problem){if(active()&&current===revision&&problem.name!=='AbortError'){historyStale=true;error='Suivi des actions indisponible : '+problem.message;}}
        finally{if(current===revision){loading=false;draw();}}
      })().finally(()=>{if(current===revision)historyWork=null;});
      return historyWork;
    }
    async function showAgentLog(commandId){
      if(!manage())return;
      const name=model.agent.name||'poste';
      try{
        const result=await request('/command-logs?id='+encodeURIComponent(commandId));
        modal('Journal de l’agent · '+name,'<p class="muted">Reçu le '+esc(time(result.receivedAt))+'. Les jetons et secrets reconnus sont masqués sur le poste avant l’envoi.</p><pre class="agent-log-view" id="agentLogView"></pre><div class="actions"><button class="secondary" id="agentLogDownload">Télécharger (.txt)</button><button class="secondary" data-wg-click="closeModal()">Fermer</button></div>');
        $('#agentLogView').textContent=result.logs||'(journal vide)';
        $('#agentLogDownload').onclick=()=>{const url=URL.createObjectURL(new Blob([result.logs||''],{type:'text/plain;charset=utf-8'})),link=document.createElement('a');link.href=url;link.download='WolfGuard-journal-'+name.replace(/[^A-Za-z0-9_-]+/g,'-')+'-'+new Date().toISOString().slice(0,10)+'.txt';link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);};
      }catch(problem){if(live()){error=problem.message||'Journal indisponible.';draw();}}
    }
    async function execute(action){
      if(!manage()||!fresh()||historyStale||busy||confirming)return;
      const target=id,current=revision;
      const prompt=action.startsWith('av-restore:')?'Restaurer ce fichier à son emplacement initial ? Il peut être détecté à nouveau. Aucun fichier existant ne sera écrasé.':action.startsWith('av-delete:')?'Supprimer définitivement cette copie chiffrée de quarantaine ?':action==='av-install'?'Installer le moteur ClamAV et ses signatures sur ce poste ?':action==='av-pause'?'Suspendre la surveillance WolfGuard sur ce poste ? Le pare-feu et les protections du système restent actifs.':null;
      if(prompt){confirming=true;message='';draw();try{if(!await appConfirm(prompt,{title:model.agent.name,confirmLabel:action.startsWith('av-delete:')?'Supprimer':'Confirmer',danger:action.startsWith('av-delete:')||action.startsWith('av-restore:')}))return;}finally{confirming=false;}}
      if(!active()||target!==id||current!==revision||!manage()||!fresh()||historyStale)return;
      busy=true;error='';message='Envoi au poste…';draw();
      try{const result=await request('/command',{agentId:target,action});if(!active()||current!==revision)return;submittedId=result.id;message='Action transmise. En attente de confirmation par le poste.';await history(true);}
      catch(problem){if(active()&&current===revision)error=problem.message;}
      finally{if(current===revision){busy=false;draw();}}
    }
    async function savePolicy(event){
      event.preventDefault();if(!draft||busy||confirming||!manage()||!fresh())return;
      const target=id,current=revision,policy={...draft},expected=draftRevision;
      confirming=true;try{if(!await appConfirm('Appliquer cette politique de protection au poste ?', {title:model.agent.name,confirmLabel:'Appliquer'}))return;}finally{confirming=false;}
      if(!active()||current!==revision||target!==id||!manage()||!fresh())return;
      busy=true;error='';draw();
      try{const result=await request('/policy',{agentId:target,revision:expected,policy});if(!active()||current!==revision)return;draft=null;if(model.endpoint){model.endpoint.policy=result.policy;model.endpoint.revision=result.revision;}message='Politique enregistrée. L’agent doit encore confirmer son application.';await onRefresh();}
      catch(problem){if(active()&&current===revision)error=problem.message;}
      finally{if(current===revision){busy=false;draw();}}
    }
    function show(target,value,pane='protection'){
      if(!target||signal.aborted)return;
      if(id!==value.agent.id){close();id=value.agent.id;controller=new AbortController();}
      model=value;mode=pane;
      if(!active()){close();return;}
      if(host!==target){host=target;host.classList.add('agent-protection-panel');
        host.onclick=event=>{const logs=event.target.closest('[data-protection-logs]');if(logs){showAgentLog(logs.dataset.protectionLogs);return;}const action=event.target.closest('[data-protection-action]');if(action&&!action.disabled){if(action.dataset.protectionAction==='harden'){appConfirm('Configurer la protection complète de ce poste ? Les réglages de sécurité listés seront appliqués maintenant ; le système peut demander un redémarrage pour certains (UAC).',{title:'Protection complète',confirmLabel:'Configurer'}).then(ok=>{if(ok&&live())execute('harden');});return;}execute(action.dataset.protectionAction);return;}if(event.target.closest('[data-discard-protection]')){draft=null;draw();}};
        host.oninput=event=>{const field=event.target.dataset.protectionField;if(field==='search'){query=event.target.value.toLocaleLowerCase();draw();return;}if(!['mode','realtime','firewall'].includes(field)||!manage()||busy)return;if(!draft){draft={...model.endpoint.policy};draftRevision=model.endpoint.revision;}draft[field]=field==='mode'?event.target.value:event.target.checked;draw();};
        host.onsubmit=savePolicy;
      }
      draw();history();
    }
    signal.addEventListener('abort',close,{once:true});
    return {show,hide,close,beforeLeave,refresh:()=>live()?history(true):Promise.resolve()};
  }
  return {create};
})();
