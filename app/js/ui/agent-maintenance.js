'use strict';

// Poste record → Outils → « Maintenance à distance ». Each button queues one agent action (server/lib/wolfguard/endpoint-spec.mjs
// ENDPOINT_TOOLS); the poste answers with a short message and, for the lists, a table read through /api/edr/command-result.
window.WolfGuardAgentMaintenance=(()=>{
  const READ=[['tool-diagnose','Diagnostiquer l’agent'],['tool-services','Services'],['tool-processes','Processus'],['tool-events:System','Journal système'],['tool-events:Application','Journal des applications'],['tool-updates','Mises à jour disponibles'],['tool-admins','Administrateurs locaux']];
  const COLUMNS={
    'tool-diagnose':[['check','Point'],['ok','État'],['detail','Détail']],
    'tool-services':[['label','Service'],['state','État'],['start','Démarrage']],
    'tool-processes':[['name','Processus'],['pid','PID'],['memory','Mémoire'],['cpu','Processeur (s)']],
    'tool-events':[['at','Date'],['level','Niveau'],['source','Source'],['message','Message']],
    'tool-updates':[['name','Logiciel'],['version','Installée'],['available','Disponible'],['source','Origine']],
    'tool-admins':[['name','Compte'],['kind','Type'],['source','Origine']],
    'windows-update':[['name','Mise à jour'],['result','Résultat']]
  };
  const WORDS={Running:'En marche',Stopped:'Arrêté',Paused:'En pause','Start Pending':'Démarrage…','Stop Pending':'Arrêt…',Auto:'Automatique',Manual:'Manuel',Disabled:'Désactivé',Boot:'Démarrage',System:'Système',windows:'Windows Update',winget:'winget'};
  const LEVELS={1:'Critique',2:'Erreur',3:'Avertissement'},RESULTS={2:'Installée',3:'Installée avec erreurs',4:'Échec',5:'Annulée'};
  const PACKAGE=/^[A-Za-z0-9][A-Za-z0-9_.+-]{0,99}$/;
  const kind=action=>action.split(':')[0];
  function cell(key,value){
    if(key==='ok')return value?'OK':'À regarder';
    if(key==='memory')return Math.round(value/1048576).toLocaleString('fr-FR')+' Mo';
    if(key==='level')return LEVELS[value]||String(value);
    if(key==='result')return RESULTS[value]||String(value);
    if(key==='at')return value?new Date(value).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'}):'';
    return WORDS[value]||String(value??'');
  }
  // Changes offered on a row of a list, with the list to read again once the change is done.
  function rowActions(list,row){
    if(list==='tool-services'&&row.name){
      if(row.state==='Running')return [['svc-restart:'+row.name,'Redémarrer'],['svc-stop:'+row.name,'Arrêter','Arrêter le service « '+row.label+' » ?']];
      return row.start==='Disabled'?[]:[['svc-start:'+row.name,'Démarrer']];
    }
    if(list==='tool-processes'&&row.pid)return [['proc-kill:'+row.pid,'Arrêter','Arrêter « '+row.name+' » (PID '+row.pid+') ? Le travail non enregistré dans ce programme sera perdu.']];
    if(list==='tool-updates'&&row.source==='winget'&&PACKAGE.test(row.id||''))return [['winget-upgrade:'+row.id,'Mettre à jour']];
    return [];
  }
  function create({signal,can}){
    let host=null,agent=null,job=null,list=null;
    const busy=()=>job&&['sending','queued','running'].includes(job.status);
    function show(target,value){
      if(!target||signal.aborted)return;
      if(agent?.id!==value.id){job=null;list=null;}
      agent=value;
      if(host!==target){
        host=target;
        host.onclick=event=>{const button=event.target.closest('[data-maint]');if(button&&!button.disabled)run(button.dataset.maint,button.dataset.confirm||'');};
        host.oninput=event=>{if(event.target.matches('[data-maint-filter]')&&list){list.query=event.target.value.toLocaleLowerCase('fr');drawRows();}};
      }
      draw();
    }
    async function run(action,question){
      if(busy()||!agent)return;
      if(/:\?$/.test(action)){
        const install=action.startsWith('winget-install');
        const id=(await appPrompt(install?'Identifiant winget du logiciel à installer (exemple : Mozilla.Firefox) :':'Identifiant winget du logiciel à désinstaller :','',{title:agent.name,confirmLabel:install?'Installer':'Désinstaller'}))?.trim();
        if(!id)return;
        if(!PACKAGE.test(id)){appNotify('Identifiant winget invalide.');return;}
        action=action.slice(0,-1)+id;
        question=install?'':'Désinstaller « '+id+' » de ce poste ?';
      }
      if(action==='windows-update')question='Télécharger et installer les mises à jour Windows sur ce poste ? Il ne sera pas redémarré automatiquement.';
      if(question&&!await appConfirm(question,{title:agent.name,confirmLabel:'Confirmer',danger:/^(svc-stop|proc-kill|winget-uninstall)/.test(action)}))return;
      const target=agent.id,current={action,status:'sending',message:'Envoi au poste…',then:list&&action.split(':')[0]!==list.action&&!action.startsWith('tool-')?list.action:null};
      job=current;draw();
      try{const sent=await WolfGuardCloud.agentRequest('edr/command',{agentId:target,action},{signal});current.id=sent.id;current.status='queued';current.message='En attente du poste. Il répond à son prochain contact (quelques secondes à quelques minutes).';}
      catch(problem){current.status='failed';current.message=problem.message;}
      if(job===current){draw();if(current.id)follow(current);}
    }
    async function follow(current){
      while(job===current&&!signal.aborted){
        await new Promise(resolve=>setTimeout(resolve,4000));
        if(job!==current||signal.aborted)return;
        try{
          const answer=await WolfGuardCloud.agentRequest('edr/command-result?id='+encodeURIComponent(current.id),undefined,{signal});
          if(job!==current)return;
          current.status=answer.status;
          if(answer.status==='running')current.message='En cours sur le poste…';
          if(['completed','failed','expired','cancelled'].includes(answer.status)){
            current.message=answer.result?.message||(answer.status==='expired'?'Le poste n’a pas répondu à temps.':answer.status==='cancelled'?'Action annulée.':'Terminé.');
            if(Array.isArray(answer.result?.rows)&&COLUMNS[kind(current.action)])list={action:current.action,rows:answer.result.rows,query:''};
            draw();
            // A change on a row reads its list again, so the table shows the new state.
            if(answer.status==='completed'&&current.then)run(current.then,'');
            return;
          }
          draw();
        }catch(problem){if(problem.name==='AbortError')return;current.message='Suivi indisponible : '+problem.message;draw();}
      }
    }
    function button(action,label,question=''){return '<button type="button" class="settings-btn" data-maint="'+esc(action)+'"'+(question?' data-confirm="'+esc(question)+'"':'')+(busy()?' disabled':'')+'>'+esc(label)+'</button>';}
    function draw(){
      if(!host?.isConnected||!agent)return;
      if(!can('edr.manage',agent)){host.innerHTML='<p class="muted">Réservé aux comptes qui gèrent la protection de ce poste.</p>';return;}
      if(!agent.capabilities?.includes('endpoint-tools-v1')){host.innerHTML='<p class="muted">Mets à jour l’agent de ce poste pour utiliser la maintenance à distance.</p>';return;}
      const windows=agent.platform==='win32',posix=!windows&&agent.capabilities?.includes('endpoint-tools-posix-v1');
      let html='<p class="agent-maint-group">Consulter</p><div class="agent-maint-buttons">'+READ.filter(([action])=>windows||action==='tool-diagnose'||posix&&action!=='tool-events:Application').map(([action,label])=>button(action,label)).join('')+'</div>';
      if(windows)html+='<p class="agent-maint-group">Agir</p><div class="agent-maint-buttons">'+button('windows-update','Installer les mises à jour Windows')+button('winget-install:?','Installer un logiciel…')+button('winget-uninstall:?','Désinstaller un logiciel…')+'</div>';
      if(job)html+='<p class="agent-maint-status" role="status" data-state="'+esc(job.status)+'">'+esc(job.message)+'</p>';
      if(list){
        const label=(READ.find(([action])=>action===list.action)||[,'Résultat'])[1];
        html+='<div class="agent-maint-list"><div class="agent-maint-head"><strong>'+esc(label)+'</strong><input type="search" data-maint-filter placeholder="Filtrer" aria-label="Filtrer la liste" value="'+esc(list.query)+'"></div><div class="agent-maint-scroll"><table class="agent-maint-table"><thead><tr>'+COLUMNS[kind(list.action)].map(([,title])=>'<th>'+title+'</th>').join('')+'<th aria-label="Actions"></th></tr></thead><tbody data-maint-rows></tbody></table></div></div>';
      }
      host.innerHTML=html;
      drawRows();
    }
    function drawRows(){
      const body=host?.querySelector('[data-maint-rows]');if(!body||!list)return;
      const columns=COLUMNS[kind(list.action)],rows=list.rows.filter(row=>!list.query||Object.values(row).join(' ').toLocaleLowerCase('fr').includes(list.query));
      body.innerHTML=rows.length?rows.map(row=>'<tr'+(row.ok===false?' data-state="warning"':'')+'>'+columns.map(([key])=>'<td>'+esc(cell(key,row[key]))+'</td>').join('')+'<td class="agent-maint-actions">'+rowActions(list.action,row).map(([action,label,question])=>button(action,label,question)).join('')+'</td></tr>').join(''):'<tr><td colspan="'+(columns.length+1)+'" class="muted">'+(list.rows.length?'Aucune ligne ne correspond au filtre.':'Liste vide.')+'</td></tr>';
    }
    signal.addEventListener('abort',()=>{job=null;host=null;},{once:true});
    return {show};
  }
  return {create};
})();
