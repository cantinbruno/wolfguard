'use strict';

// Poste record → Outils → « Maintenance à distance ». Each button queues one agent action (server/lib/wolfguard/endpoint-spec.mjs
// ENDPOINT_TOOLS); the poste answers with a short message and, for the lists, a table read through /api/edr/command-result.
window.WolfGuardAgentMaintenance=(()=>{
  const READ=[['tool-diagnose','Diagnostiquer l’agent'],['tool-services','Services'],['tool-processes','Processus'],['tool-events:System','Journal système'],['tool-events:Application','Journal des applications'],['tool-updates','Mises à jour disponibles'],['tool-admins','Administrateurs locaux']];
  // Incident response, Windows agents with the endpoint-response-v1 capability (agent/response.ps1).
  const INVESTIGATE=[['tool-hunt','Traces suspectes'],['tool-evidence','Dossier de preuves'],['tool-search:?','Chercher une menace…'],['file-quarantine:?','Mettre un fichier en quarantaine…']];
  const CHECK=[['tool-drivers','Pilotes et BIOS'],['tool-shares','Partages ouverts'],['tool-wifi','Réseaux Wi-Fi'],['tool-dns','DNS et VPN']];
  const HARDEN=[['harden-on:lsass','Protéger LSASS'],['harden-off:lsass','Annuler LSASS'],['harden-on:llmnr','Couper LLMNR et NetBIOS'],['harden-off:llmnr','Annuler LLMNR et NetBIOS'],['harden-on:anssi','Appliquer le durcissement'],['harden-off:anssi','Annuler le durcissement']];
  const URGENT=[['net-isolate','Isoler du réseau'],['net-release','Remettre sur le réseau'],['lost-mode','PC perdu ou volé']];
  // Survey of the network around the poste, every system (capability endpoint-network-v1, agent/lan.mjs).
  const NETWORK=[['lan-devices','Appareils du réseau'],['lan-upnp','Ports ouverts par UPnP'],['lan-snmp:?','Ports d’un switch…'],['lan-defaults:?','Mots de passe d’usine…']];
  const QUESTIONS={
    'net-isolate':'Couper ce poste du réseau ? Internet, partages et imprimantes ne marcheront plus. Seul WolfGuard reste joignable. Si le poste perd WolfGuard, l’isolement s’annule tout seul.',
    'net-release':'Remettre ce poste sur le réseau, avec son pare-feu d’avant ?',
    'lost-mode':'Le poste redémarrera dans une minute et demandera la clé BitLocker. Le travail non enregistré sera perdu. La clé est dans la fiche, Protection et conformité. Pour revenir à la normale ensuite : « Activer BitLocker ».',
    'harden-on:lsass':'Protéger les mots de passe gardés en mémoire ? Un vieux lecteur de carte ou logiciel de connexion peut cesser de marcher. Effet au redémarrage.',
    'harden-on:llmnr':'Couper LLMNR et NetBIOS ? Un vieil appareil trouvé par son nom peut devenir introuvable. Effet au redémarrage.',
    'harden-on:anssi':'Appliquer 12 réglages inspirés des recommandations de l’ANSSI, plus LSASS, LLMNR et NetBIOS ? Essaie d’abord sur un seul poste. « Annuler le durcissement » remet les valeurs d’avant.'
  };
  const COLUMNS={
    'tool-diagnose':[['check','Point'],['ok','État'],['detail','Détail']],
    'tool-services':[['label','Service'],['state','État'],['start','Démarrage']],
    'tool-processes':[['name','Processus'],['pid','PID'],['memory','Mémoire'],['cpu','Processeur (s)']],
    'tool-events':[['at','Date'],['level','Niveau'],['source','Source'],['message','Message']],
    'tool-updates':[['name','Logiciel'],['version','Installée'],['available','Disponible'],['source','Origine']],
    'tool-admins':[['name','Compte'],['kind','Type'],['source','Origine']],
    'windows-update':[['name','Mise à jour'],['result','Résultat']],
    'tool-hunt':[['kind','Type'],['name','Élément'],['why','Raison'],['detail','Détail']],
    'tool-evidence':[['section','Rubrique'],['name','Élément'],['detail','Détail'],['at','Date']],
    'tool-search':[['kind','Type'],['name','Élément'],['detail','Détail']],
    'tool-drivers':[['name','Matériel'],['version','Installé'],['date','Date'],['available','Mise à jour']],
    'tool-shares':[['check','Partage'],['ok','État'],['detail','Détail']],
    'tool-wifi':[['name','Réseau'],['ok','État'],['kind','Type'],['security','Protection'],['channel','Canal'],['signal','Signal'],['detail','Détail']],
    'tool-dns':[['name','Serveur'],['address','Adresse'],['time','Temps moyen'],['detail','Détail']],
    'lan-devices':[['known','Connu'],['address','Adresse'],['name','Nom'],['maker','Fabricant'],['kind','Type'],['product','Modèle'],['ports','Ports ouverts'],['alerts','À regarder']],
    'lan-upnp':[['port','Port Internet'],['protocol','Protocole'],['address','Appareil'],['internal','Port interne'],['name','Nom']],
    'lan-snmp':[['name','Port'],['state','État'],['speed','Vitesse'],['down','Reçu'],['up','Envoyé'],['errors','Erreurs']],
    'lan-defaults':[['name','Page'],['ok','État'],['detail','Résultat']],
    'harden-on':[['name','Réglage'],['ok','État'],['value','Valeur'],['expected','Attendue']],
    'harden-off':[['name','Réglage'],['value','Valeur']]
  };
  const WORDS={Running:'En marche',Stopped:'Arrêté',Paused:'En pause','Start Pending':'Démarrage…','Stop Pending':'Arrêt…',Auto:'Automatique',Manual:'Manuel',Disabled:'Désactivé',Boot:'Démarrage',System:'Système',windows:'Windows Update',winget:'winget'};
  const LEVELS={1:'Critique',2:'Erreur',3:'Avertissement'},RESULTS={2:'Installée',3:'Installée avec erreurs',4:'Échec',5:'Annulée'};
  const PACKAGE=/^[A-Za-z0-9][A-Za-z0-9_.+-]{0,99}$/;
  const kind=action=>action.split(':')[0];
  const PRIVATE=/^(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})$/;
  function cell(key,value){
    if(key==='ok')return value?'OK':'À regarder';
    if(key==='memory')return Math.round(value/1048576).toLocaleString('fr-FR')+' Mo';
    if(key==='level')return LEVELS[value]||String(value);
    if(key==='result')return RESULTS[value]||String(value);
    if(key==='time')return value<0?'—':value+' ms';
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
    if(list==='lan-devices'&&row.address&&row.kind!=='Conflit d’adresse')return [...(/SNMP/.test(row.alerts)?[['lan-snmp:'+row.address,'Ports du switch']]:[]),...(/(?:^|, )(?:80|443|8080|8443)(?:,|$)/.test(row.ports)?[['lan-defaults:'+row.address,'Mot de passe d’usine ?']]:[])];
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
        host.onclick=event=>{const mark=event.target.closest('[data-maint-known]');if(mark&&list){const row=list.rows.find(item=>item.mac===mark.dataset.maintKnown);if(row){mark.disabled=true;WolfGuardNetworkDevices.setKnown(row,!WolfGuardNetworkDevices.isKnown(row)).then(draw,problem=>appNotify(problem.message,{kind:'error'}));}return;}if(event.target.closest('[data-maint-advisories]')&&list){WolfGuardNetworkDevices.advisories(list.id,signal);return;}if(event.target.closest('[data-maint-public]')){WolfGuardNetworkDevices.publicScan(signal);return;}if(event.target.closest('[data-maint-report]')&&list){WolfGuardThreatResponse.report(agent,list.rows,signal);return;}const button=event.target.closest('[data-maint]');if(button&&!button.disabled)run(button.dataset.maint,button.dataset.confirm||'');};
        host.oninput=event=>{if(event.target.matches('[data-maint-filter]')&&list){list.query=event.target.value.toLocaleLowerCase('fr');drawRows();}};
      }
      draw();
    }
    async function run(action,question){
      if(busy()||!agent)return;
      if(action==='tool-search:?'){
        const typed=await appPrompt('Empreinte de fichier, adresse IP ou domaine à chercher sur ce poste :','',{title:agent.name,confirmLabel:'Chercher'});if(!typed)return;
        const target=WolfGuardThreatResponse.indicator(typed);if(!target){appNotify('Saisis une empreinte (MD5, SHA-1, SHA-256), une adresse IP ou un domaine.');return;}
        action='tool-search:'+target.value;
      }else if(action==='file-quarantine:?'){
        const typed=(await appPrompt('Chemin complet du fichier sur ce poste (exemple : C:\\Users\\Marie\\Downloads\\facture.exe) :','',{title:agent.name,confirmLabel:'Mettre en quarantaine'}))?.trim().replace(/^"|"$/g,'');if(!typed)return;
        const bytes=new TextEncoder().encode(typed);if(!/^[a-z]:\\/i.test(typed)||bytes.length>600){appNotify('Saisis le chemin complet du fichier, avec la lettre du disque.');return;}
        action='file-quarantine:'+btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
      }else if(/^lan-.*:\?$/.test(action)){
        const address=(await appPrompt(action.startsWith('lan-snmp')?'Adresse du switch ou de la box (exemple : 192.168.1.2) :':'Adresse de l’appareil à tester (exemple : 192.168.1.20) :','',{title:agent.name,confirmLabel:'Continuer'}))?.trim();if(!address)return;
        if(!PRIVATE.test(address)){appNotify('Saisis une adresse du réseau local, par exemple 192.168.1.20.');return;}
        action=action.slice(0,-1)+address;
      }else if(/:\?$/.test(action)){
        const install=action.startsWith('winget-install');
        const id=(await appPrompt(install?'Identifiant winget du logiciel à installer (exemple : Mozilla.Firefox) :':'Identifiant winget du logiciel à désinstaller :','',{title:agent.name,confirmLabel:install?'Installer':'Désinstaller'}))?.trim();
        if(!id)return;
        if(!PACKAGE.test(id)){appNotify('Identifiant winget invalide.');return;}
        action=action.slice(0,-1)+id;
        question=install?'':'Désinstaller « '+id+' » de ce poste ?';
      }
      if(action==='windows-update')question='Télécharger et installer les mises à jour Windows sur ce poste ? Il ne sera pas redémarré automatiquement.';
      if(action.startsWith('lan-defaults:'))question='Essayer six mots de passe d’usine sur '+action.slice(13)+' ? À faire seulement si cet appareil t’appartient. Il peut bloquer la connexion quelques minutes.';
      if(!question)question=QUESTIONS[action]||'';
      if(question&&!await appConfirm(question,{title:agent.name,confirmLabel:'Confirmer',danger:/^(svc-stop|proc-kill|winget-uninstall|net-isolate|lost-mode)/.test(action)}))return;
      const target=agent.id,current={action,status:'sending',message:'Envoi au poste…',then:list&&/^(svc-|proc-|winget-|windows-update)/.test(action)&&/^tool-(services|processes|updates)$/.test(list.action)?list.action:null};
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
            if(Array.isArray(answer.result?.rows)&&COLUMNS[kind(current.action)]){list={id:current.id,action:current.action,rows:answer.result.rows,query:''};if(current.action==='lan-devices'){await WolfGuardNetworkDevices.load().catch(()=>{});await macVendor.load();}}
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
      if(windows&&agent.capabilities.includes('endpoint-response-v1')){
        const group=(title,rows)=>'<p class="agent-maint-group">'+title+'</p><div class="agent-maint-buttons">'+rows.map(([action,label])=>button(action,label)).join('')+'</div>';
        html+=group('Enquêter',INVESTIGATE)+group('Vérifier',CHECK)+group('Durcir (annulable)',HARDEN)+group('Urgence',URGENT);
      }else if(windows)html+='<p class="muted agent-maint-group">Mets à jour l’agent de ce poste pour enquêter, le durcir ou l’isoler.</p>';
      if(agent.capabilities.includes('endpoint-network-v1'))html+='<p class="agent-maint-group">Réseau</p><div class="agent-maint-buttons">'+NETWORK.map(([action,label])=>button(action,label)).join('')+'<button type="button" class="settings-btn" data-maint-public>Mon adresse vue d’Internet</button></div>';
      if(job)html+='<p class="agent-maint-status" role="status" data-state="'+esc(job.status)+'">'+esc(job.message)+'</p>';
      if(list){
        const label=([...READ,...INVESTIGATE,...CHECK,...HARDEN,...NETWORK].find(([action])=>action===list.action||action===kind(list.action)+':?')||[,'Résultat'])[1];
        html+='<div class="agent-maint-list"><div class="agent-maint-head"><strong>'+esc(label)+'</strong><input type="search" data-maint-filter placeholder="Filtrer" aria-label="Filtrer la liste" value="'+esc(list.query)+'">'+(list.action==='tool-evidence'?'<button type="button" class="settings-btn" data-maint-report>Rapport d’incident PDF</button>':'')+(list.action==='lan-devices'?'<button type="button" class="settings-btn" data-maint-advisories>Chercher leurs failles</button>':'')+'</div>'+(list.action==='lan-devices'?WolfGuardNetworkDevices.summary(list.rows):'')+'<div class="agent-maint-scroll"><table class="agent-maint-table"><thead><tr>'+COLUMNS[kind(list.action)].map(([,title])=>'<th>'+title+'</th>').join('')+'<th aria-label="Actions"></th></tr></thead><tbody data-maint-rows></tbody></table></div></div>';
      }
      host.innerHTML=html;
      drawRows();
    }
    function drawRows(){
      const body=host?.querySelector('[data-maint-rows]');if(!body||!list)return;
      const columns=COLUMNS[kind(list.action)],devices=list.action==='lan-devices',rows=(devices?WolfGuardNetworkDevices.sorted(list.rows).map(row=>({...row,maker:macVendor.label(row.mac)})):list.rows).filter(row=>!list.query||Object.values(row).join(' ').toLocaleLowerCase('fr').includes(list.query));
      body.innerHTML=rows.length?rows.map(row=>'<tr'+(row.ok===false?' data-state="warning"':'')+'>'+columns.map(([key])=>'<td>'+(key==='known'?(row.mac?'<button type="button" class="settings-btn" data-maint-known="'+esc(row.mac)+'" aria-pressed="'+WolfGuardNetworkDevices.isKnown(row)+'">'+(WolfGuardNetworkDevices.isKnown(row)?'Connu':'Inconnu')+'</button>':'—'):esc(cell(key,row[key])))+'</td>').join('')+'<td class="agent-maint-actions">'+rowActions(list.action,row).map(([action,label,question])=>button(action,label,question)).join('')+'</td></tr>').join(''):'<tr><td colspan="'+(columns.length+1)+'" class="muted">'+(list.rows.length?'Aucune ligne ne correspond au filtre.':'Liste vide.')+'</td></tr>';
    }
    signal.addEventListener('abort',()=>{job=null;host=null;},{once:true});
    return {show};
  }
  return {create};
})();
