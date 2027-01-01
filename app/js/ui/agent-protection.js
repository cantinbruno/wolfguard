'use strict';

// Agents contact the server every 30 s to 15 minutes depending on the fleet size (see server/lib/wolfguard/presence.mjs): a poste is reachable for
// 16 minutes after its last contact and its report stays fresh for one more minute.
const AGENT_REACHABLE_MS=16*60*1000,AGENT_REPORT_FRESH_MS=17*60*1000;

window.WolfGuardAgentProtection=(()=>{
  const names={'collect-logs':'Journal de l’agent','av-install':'Installation du moteur','av-scan':'Analyse des disques','av-update':'Actualisation des signatures','av-pause':'Suspension de la surveillance','av-resume':'Activation de la surveillance',refresh:'Collecte de l’état'};
  const MAINTENANCE={'winget-fix':'Mise à jour d’un logiciel vulnérable','lan-devices':'Relevé des appareils du réseau','lan-upnp':'Ports ouverts par UPnP','lan-snmp':'Lecture d’un switch','lan-defaults':'Test des mots de passe d’usine','tool-diagnose':'Diagnostic de l’agent','tool-services':'Liste des services','tool-processes':'Liste des processus','tool-events':'Lecture du journal Windows','tool-updates':'Recherche de mises à jour','tool-admins':'Liste des administrateurs','svc-start':'Démarrage du service','svc-stop':'Arrêt du service','svc-restart':'Redémarrage du service','proc-kill':'Arrêt du processus','winget-upgrade':'Mise à jour du logiciel','winget-install':'Installation du logiciel','winget-uninstall':'Désinstallation du logiciel','windows-update':'Mises à jour Windows','tool-hunt':'Recherche de traces suspectes','tool-evidence':'Dossier de preuves','tool-search':'Recherche de menace','tool-drivers':'Lecture des pilotes','tool-shares':'Lecture des partages','tool-wifi':'Lecture des réseaux Wi-Fi','tool-dns':'Comparaison des DNS','net-isolate':'Isolement du réseau','net-release':'Retour sur le réseau','harden-on':'Durcissement','harden-off':'Annulation du durcissement','lost-mode':'PC perdu ou volé','file-quarantine':'Mise en quarantaine'};
  const argument=action=>{const [name,...rest]=action.split(':'),value=rest.join(':');if(!value||name==='lost-mode')return '';if(name!=='file-quarantine')return ' · '+value;try{return ' · '+new TextDecoder().decode(Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0)));}catch{return '';}};
  const states={queued:'En attente du poste',running:'En cours',completed:'Confirmée par le poste',failed:'Échec signalé par le poste',expired:'Expirée',cancelled:'Annulée'};
  const time=value=>value?new Date(value).toLocaleString('fr-FR'):'Non renseigné';
  const actionName=action=>names[action]||(action.startsWith('av-restore:')?'Restauration du fichier':action.startsWith('av-delete:')?'Suppression de la copie':MAINTENANCE[action.split(':')[0]]?MAINTENANCE[action.split(':')[0]]+argument(action):action);
  function create({signal,can,onRefresh}){
    let host=null,mode='protection',model=null,id=null,controller=null,revision=0,busy=false,confirming=false,draft=null,draftRevision=0,commands=[],last=0,historyWork=null,historyStale=true,message='',error='',query='',submittedId=null;
    const active=()=>!signal.aborted&&id&&can('edr.read',model?.agent);
    const live=()=>active()&&host?.isConnected;
    const fresh=()=>active()&&!model.stale&&model.agent?.online&&model.endpoint?.online&&Date.now()-model.endpoint.receivedAt<AGENT_REPORT_FRESH_MS&&Date.now()-model.endpoint.collectedAt<AGENT_REPORT_FRESH_MS;
    const manage=()=>active()&&can('edr.manage',model.agent);
    const request=(path,value)=>WolfGuardCloud.agentRequest('edr'+path,value,{signal:AbortSignal.any([signal,controller.signal])});
    function close(){revision++;controller?.abort();controller=null;host=null;model=null;id=null;busy=false;confirming=false;draft=null;commands=[];blocked=[];last=0;historyWork=null;historyStale=true;message='';error='';query='';submittedId=null;}
    function hide(){host=null;}
    async function beforeLeave(){
      if(busy||confirming){if(live()){error='Une action est en cours. Patientez un instant.';draw();}return false;}
      return !draft||await appConfirm('Quitter les modifications de protection non enregistrées ?', {title:'Politique du poste',confirmLabel:'Quitter sans enregistrer'});
    }
    // Restore/delete join the queue (the server keeps 3 and the agent runs them in order): only this file's own pending action blocks.
    const mine=file=>commands.some(command=>command.action.endsWith(':'+file.id)&&['queued','running'].includes(command.status));
    function button(action,label,disabled=false,danger=false){return '<button type="button" class="settings-btn'+(danger?' agent-protection-danger':'')+'" data-protection-action="'+esc(action)+'" '+(!manage()||!fresh()||historyStale||busy||disabled?'disabled':'')+'>'+label+'</button>';}
    // Information only: the filter is always on; it is switched off or on from « Protection et conformité ».
    function webFilterHTML(){
      const on=model.endpoint?.policy?.webFilter?.enabled!==false,capable=model.agent.capabilities?.includes('endpoint-dnsfilter-v1');
      const real=model.endpoint?.snapshot?.webFilter,REAL={active:['Actif sur ce poste','ready'],hosts:['Partiel sur ce poste','warning'],'admin-required':['Non appliqué sur ce poste','warning'],'dns-failed':['Non appliqué sur ce poste','warning'],disabled:['Désactivé','unknown'],unsupported:['Non pris en charge sur ce poste','unknown']};
      // Asked for is not applied: the banner follows what the poste reports.
      const failed=on&&['admin-required','dns-failed'].includes(real?.state);
      const help=(failed&&real.state==='admin-required'?'Sur le poste, relance une fois WolfGuard-Agent.exe avec « Exécuter en tant qu’administrateur ».':failed?'Le filtre n’a pas démarré sur ce poste : voir le détail ci-dessous.':on?'Sites malveillants et d’hameçonnage bloqués.':model.endpoint?.filterAllOff?'Désactivé pour tous les postes.':'Aucun blocage sur ce poste. Réactive-le depuis « Protection et conformité ».');
      const known=real&&REAL[real.state],active=real?.state==='active',date=real?.listAt?'Listes du '+new Date(real.listAt).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'}):'Listes publiques';
      const tile=(label,value,detail,state)=>'<section class="agent-webfilter-card agent-webfilter-tile" data-state="'+state+'"><h4>'+label+'</h4><strong>'+esc(value)+'</strong><p>'+esc(detail)+'</p></section>';
      // What the poste says about itself comes first: partial, refused, not received yet, agent to update.
      const note=!capable?'Cet agent doit être mis à jour pour appliquer le filtrage web.':!known?'État du filtrage pas encore reçu : il apparaît au prochain relevé du poste.':active&&!real.message?'':known[0]+(real.message?' — '+real.message:'');
      return tile('Ce poste',failed?'Pas encore actif':on?'Activé':'Désactivé',note||help,failed?'warning':on?'ready':'unknown')
        +tile('Domaines bloqués',active?(real.threats+real.phishing+real.domains).toLocaleString('fr-FR'):'—',active?date:'Non confirmé par le poste','unknown')
        +tile('Blocages récents',String(blocked.length),blocked.length?'Détail ci-dessous':'Aucun sur ce poste','unknown');
    }
    // shortcut: only what is among the 50 latest events of the poste; page through the history if that gets too short.
    let blocked=[];
    function blockedHTML(){
      const rows=blocked.map(event=>'<li class="agent-webfilter-row"><div><strong>'+esc(event.resource||event.title)+'</strong><span>'+esc(event.detail||'')+'</span></div><span>'+esc(time(event.occurredAt))+'</span></li>').join('');
      return '<h4>Derniers blocages</h4>'+(rows?'<ul class="agent-webfilter-blocked">'+rows+'</ul>':'<p class="agent-webfilter-empty">Aucun blocage récent sur ce poste.</p>');
    }
    // Rules shared by every poste. Typed text is kept in wfDraft: the panel is redrawn on each refresh.
    let wfDraft='';
    const WF_KINDS={domains:'Bloqué',allow:'Autorisé',addresses:'Bloqué (IP)'};
    function webFilterCommonHTML(){
      if(!model.endpoint||!manage())return '';
      const filter=model.endpoint.policy?.webFilter||{},allOff=!!model.endpoint.filterAllOff,off=busy?'disabled':'';
      const rows=Object.keys(WF_KINDS).flatMap(key=>(filter[key]||[]).map(value=>'<li class="agent-webfilter-row" data-kind="'+key+'"><strong>'+esc(value)+'</strong><span>'+WF_KINDS[key]+'</span><button type="button" class="settings-btn" data-wf-remove="'+key+'" data-wf-value="'+esc(value)+'" aria-label="Retirer '+esc(value)+'" '+off+'>✕</button></li>')).join('');
      return '<section class="agent-webfilter-card agent-webfilter-common"><h4>Règles de tous les postes</h4>'+(allOff?'<div class="agent-webfilter-row"><strong>Filtrage désactivé partout</strong><button type="button" class="settings-btn" data-webfilter-all="on" '+off+'>Activer partout</button></div>':'')+'<div class="agent-webfilter-add"><input type="text" data-protection-field="wf-add" value="'+esc(wfDraft)+'" placeholder="exemple.com ou 203.0.113.7" aria-label="Site ou adresse IP" autocomplete="off" spellcheck="false"><button type="button" class="settings-btn" data-wf-add="block" '+off+'>Bloquer</button><button type="button" class="settings-btn" data-wf-add="allow" '+off+'>Autoriser</button></div>'+(rows?'<ul class="agent-webfilter-rules">'+rows+'</ul>':'<p class="agent-webfilter-empty">Aucune règle ajoutée : seules les listes publiques s’appliquent.</p>')
        +'<fieldset class="agent-webfilter-categories"><legend>Catégories bloquées sur tous les postes</legend>'+Object.entries(WF_CATEGORIES).map(([name,label])=>'<label><input type="checkbox" data-wf-category="'+name+'" '+((filter.categories||[]).includes(name)?'checked ':'')+off+'> '+label+'</label>').join('')+'</fieldset></section>';
    }
    // Public lists downloaded by each poste (StevenBlack): nothing is blocked by category unless ticked here.
    const WF_CATEGORIES={adult:'Sites pour adultes',gambling:'Jeux d’argent',social:'Réseaux sociaux',fakenews:'Fausses informations',drugs:'Drogues',piracy:'Piratage',torrent:'Torrents',crypto:'Cryptomonnaies',scam:'Arnaques',tiktok:'TikTok'};
    async function toggleCategory(name,on){
      const current=model.endpoint?.policy?.webFilter?.categories||[],categories=on?[...new Set([...current,name])]:current.filter(item=>item!==name);
      await saveCommon({categories},(on?'Bloquer la catégorie « ':'Ne plus bloquer la catégorie « ')+WF_CATEGORIES[name]+' » sur tous les postes ?');
      // A cancelled change puts the box back: the panel is rebuilt even if its HTML did not change.
      if(host)host.wgHTML='';draw();
    }
    async function saveCommon(change,prompt){
      if(!manage()||busy||confirming)return;
      const target=id,current=revision;
      confirming=true;try{if(!await appConfirm(prompt,{title:'Tous les postes',confirmLabel:'Appliquer',danger:change.enabled===false}))return;}finally{confirming=false;}
      if(!active()||current!==revision||target!==id)return;
      busy=true;error='';draw();
      try{await request('/webfilter',{agentId:target,all:true,...change});if(!active()||current!==revision)return;if(change.lists)wfDraft='';message='Réglage commun enregistré : chaque poste l’applique à son prochain contact.';await onRefresh();}
      catch(problem){if(active()&&current===revision)error=problem.message;}
      finally{if(current===revision){busy=false;draw();}}
    }
    function commonLists(){
      const filter=model.endpoint?.policy?.webFilter||{};
      return {domains:[...(filter.domains||[])],allow:[...(filter.allow||[])],addresses:[...(filter.addresses||[])]};
    }
    function addRule(kind){
      const value=wfDraft.trim().toLowerCase();if(!value)return;
      const address=/^[\d.]+(\/\d+)?$/.test(value)||value.includes(':')&&!value.includes('//');
      if(address&&kind==='allow'){error='Une adresse IP peut seulement être bloquée.';draw();return;}
      const lists=commonLists(),key=kind==='allow'?'allow':address?'addresses':'domains';
      // A site is either blocked or allowed, never both.
      for(const name of Object.keys(lists))lists[name]=lists[name].filter(item=>item!==value);
      lists[key].push(value);
      return saveCommon({lists},(kind==='allow'?'Autoriser ':'Bloquer ')+value+' sur tous les postes ?');
    }
    function removeRule(key,value){
      const lists=commonLists();lists[key]=lists[key].filter(item=>item!==value);
      return saveCommon({lists},'Retirer la règle « '+value+' » de tous les postes ?');
    }
    function webFilterSwitchHTML(){
      if(!model.endpoint)return '';
      if(model.endpoint.policy?.mode==='observe')return '<div class="agent-webfilter-row"><div><strong>Protection désactivée sur ce poste</strong><span>Réactive-la par un clic droit sur le poste ou sa section, dans la liste.</span></div></div>';
      const on=model.endpoint.policy?.webFilter?.enabled!==false;
      // Same row as the compliance checks: it sits at the end of their list.
      return '<div class="agent-compliance-check" data-status="'+(on?'pass':'warn')+'"><span class="agent-compliance-mark" aria-hidden="true">'+(on?'✓':'!')+'</span><div><strong>Filtrage web</strong><small>'+(on?'Les sites malveillants sont bloqués sur ce poste.':'Désactivé sur ce poste.')+'</small></div><span class="agent-compliance-state">'+(on?'Conforme':'À surveiller')+(manage()?'<button type="button" class="agent-fix" data-webfilter-toggle="'+(on?'off':'on')+'" '+(busy?'disabled':'')+'>'+(on?'Désactiver':'Activer')+'</button>':'')+'</span></div>';
    }
    async function toggleWebFilter(enabled){
      if(!manage()||busy||confirming)return;
      const target=id,current=revision;
      confirming=true;try{if(!await appConfirm(enabled?'Activer le filtrage web sur ce poste ?':'Désactiver le filtrage web sur ce poste ? Les sites malveillants ne seront plus bloqués.',{title:model.agent.name,confirmLabel:enabled?'Activer':'Désactiver',danger:!enabled}))return;}finally{confirming=false;}
      if(!active()||current!==revision||target!==id)return;
      busy=true;error='';draw();
      try{await request('/webfilter',{agentId:target,enabled});if(!active()||current!==revision)return;if(model.endpoint?.policy)model.endpoint.policy={...model.endpoint.policy,webFilter:{...model.endpoint.policy.webFilter,enabled}};message='Filtrage web '+(enabled?'activé':'désactivé')+' : le poste l’applique à son prochain relevé.';}
      catch(problem){if(active()&&current===revision)error=problem.message;}
      finally{if(current===revision){busy=false;draw();}}
    }
    function draw(){
      if(!live())return;
      const oldFocus=host.contains(document.activeElement)?document.activeElement:null;
      const focusKey=oldFocus?.dataset.protectionAction||oldFocus?.dataset.protectionField,selection=typeof oldFocus?.selectionStart==='number'?[oldFocus.selectionStart,oldFocus.selectionEnd]:null;
      const row=model.endpoint,av=row?.snapshot?.wolfguardAntivirus,known=fresh(),working=av&&['installing','updating','scanning'].includes(av.state);
      const queued=commands.some(command=>command.action.startsWith('av-')&&['queued','running'].includes(command.status));
      const pauseQueued=commands.some(command=>command.action==='av-pause'&&['queued','running'].includes(command.status));
      const label=!known?'État à confirmer':!av?'Agent à mettre à jour':({ready:'Surveillance active',paused:'Surveillance suspendue',missing:'Installation en attente',installing:'Installation en cours',updating:'Signatures en cours',scanning:'Analyse en cours',error:'Intervention nécessaire'})[av.state]||'État à confirmer';
      let html='<div class="agent-protection-feedback"><p role="status" data-protection-feedback>'+esc(message)+'</p><p role="alert" data-protection-error>'+esc(error)+'</p></div>';
      if(model.stale&&mode!=='webfilter')html+='<p class="agent-record-notice">Les relevés sont indisponibles. Les dernières informations ne sont plus confirmées.</p>';
      if(mode==='webfilter')html+='<div class="agent-webfilter-cards">'+webFilterHTML()+webFilterCommonHTML()+'<section class="agent-webfilter-card agent-webfilter-history">'+blockedHTML()+'</section></div>';
      else if(mode==='quarantine'){
        const all=av?.quarantine||[],rows=all.filter(file=>!query||[file.path,file.threat].some(value=>String(value).toLocaleLowerCase().includes(query)));
        html+='<div class="agent-quarantine-intro"><p>Les fichiers isolés sont conservés sous forme chiffrée sur ce poste. Restaurer remet le fichier à son emplacement initial ; supprimer la copie est définitif.</p><span>'+all.length+' fichier(s) affiché(s)</span></div><label class="agent-quarantine-search">Rechercher un fichier<input type="search" data-protection-field="search" placeholder="Nom, chemin ou détection…" value="'+esc(query)+'"></label><div class="agent-quarantine-list">';
        // Threat timeline: newest first, one heading per day. Hash links only open a page: nothing is sent by WolfGuard.
        let day='';
        if(rows.length&&manage()&&!known)html+='<p class="agent-quarantine-blocked" role="status">Restaurer et supprimer sont disponibles quand le poste est en ligne et a envoyé un relevé récent.</p>';
        html+=rows.map(file=>{const label=file.detectedAt?new Date(file.detectedAt).toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long',year:'numeric'}):'Date inconnue',heading=label!==day?'<h4 class="agent-quarantine-day">'+esc(label)+'</h4>':'';day=label;return heading+'<article class="agent-quarantine-file"><div class="agent-quarantine-file-heading"><span class="agent-protection-state" data-state="'+esc(file.status)+'">'+esc(({quarantined:'En quarantaine',detected:'Déplacement non confirmé',restored:'Restauré'})[file.status]||file.status)+'</span><time>'+esc(time(file.detectedAt))+'</time></div><h4>'+esc(file.threat)+'</h4><p class="agent-quarantine-path" title="'+esc(file.path)+'">'+esc(file.path)+'</p>'+(file.message?'<p>'+esc(file.message)+'</p>':'')+(file.sha256?'<p class="agent-quarantine-hash"><code title="'+esc(file.sha256)+'">SHA-256 '+esc(file.sha256)+'</code> <a href="https://www.virustotal.com/gui/file/'+esc(file.sha256)+'" target="_blank" rel="noopener noreferrer">VirusTotal</a><a href="https://www.clamav.net/reports/fp" target="_blank" rel="noopener noreferrer" title="Signaler un faux positif à ClamAV">Faux positif ?</a></p>':'')+'<div class="agent-protection-actions">'+(manage()?button('av-restore:'+file.id,'Restaurer',mine(file)||file.status==='restored')+button('av-delete:'+file.id,'Supprimer la copie',mine(file),true):'<span>Consultation uniquement</span>')+'</div></article>';}).join('');
        if(!rows.length)html+='<p class="agent-protection-empty">'+(!av?'Aucun relevé de quarantaine disponible.':all.length?'Aucun fichier ne correspond à votre recherche.':'Aucun fichier en quarantaine remonté par ce poste.')+'</p>';
        html+='</div>'+(av?.quarantineTotal>all.length?'<p class="agent-record-caption">Le relevé est limité : '+av.quarantineTotal+' entrée(s) sur le poste.</p>':'');
      }else if(mode==='protection'){
        html+=webFilterSwitchHTML()+(model.extra||'');
      }else{
        const tone=!known?'unknown':av?.state||'unknown',heroText=av?.message||(!known?'':!av?'Mettez à jour l’agent pour disposer des commandes antivirus.':av.state==='ready'?'Les fichiers nouveaux ou modifiés sont analysés en continu.':'');
        const tiles=[['Moteur',av?.installed?av.engineVersion||'ClamAV installé':av?'Non installé':'Non confirmé','cpu'],['Signatures',av?.signatureVersion||'Non renseignées','file-text'],['Mises à jour',time(av?.signatureAt),'refresh-cw'],['Temps réel',av?.realtimeZones?av.realtimeZones+' disque(s) ou dossier(s) surveillé(s)':av?'Non confirmé':'Non renseigné','shield-check'],['Dernière analyse',time(av?.lastScanAt),'clock'],['Dernier passage',av?av.scannedFiles+' fichier(s)'+(av.errors?' · '+av.errors+' non confirmé(s)':''):'Non renseigné','search']];
        html+='<section class="agent-protection-hero" data-state="'+tone+'"><span class="agent-protection-hero-icon" aria-hidden="true">'+settingsIcon(av?.state==='error'||!known?'shield-alert':'shield-check')+'</span><div class="agent-protection-hero-copy"><span class="agent-protection-hero-kicker">WolfGuard Antivirus</span><h3>'+esc(label)+'</h3>'+(heroText?'<p>'+esc(heroText)+'</p>':'')+'</div></section><div class="agent-protection-tiles">'+tiles.map(([name,value])=>'<div class="agent-protection-tile"><small>'+name+'</small><strong>'+esc(String(value))+'</strong></div>').join('')+'</div>';
        if(av?.scope?.length)html+='<p class="agent-protection-description"><strong>Disques surveillés</strong> '+av.scope.map(path=>'<code>'+esc(path)+'</code>').join(' ')+'</p>';
        if(av&&manage())html+='<div class="agent-protection-actions">'+(!av.installed?button('av-install','Réessayer l’installation',working||queued)+(working?button('av-pause','Annuler l’opération',pauseQueued):''):button('av-quick','Analyse rapide',working||queued)+button('av-test','Tester la protection (EICAR)',working||queued||!av.enabled)+button('av-scan','Analyser les disques',working||queued)+button('av-update','Actualiser les signatures',working||queued)+button(av.enabled?'av-pause':'av-resume',av.enabled?'Suspendre la surveillance':'Activer la surveillance',av.enabled?pauseQueued:working||queued||row?.policy.mode==='observe'))+button('refresh','Forcer la synchronisation',queued)+(model.agent.capabilities?.includes('agent-logs-v1')?button('collect-logs','Récupérer le journal',queued):'')+'</div>';
        html+='</section>';
      }
      // Compare with what was last written, not with host.innerHTML (the browser rewrites it): an unchanged panel is
      // left alone, so scrolling a long list is never interrupted by a rebuild.
      if(host.wgHTML===html&&host.firstChild)return;
      host.wgHTML=html;
      host.innerHTML=html;
      if(focusKey){const target=host.querySelector('[data-protection-action="'+CSS.escape(focusKey)+'"],[data-protection-field="'+CSS.escape(focusKey)+'"]');target?.focus({preventScroll:true});if(selection&&(target?.type==='search'||target?.tagName==='TEXTAREA'))target.setSelectionRange(...selection);}
    }
    function history(force=false){
      if(!active())return Promise.resolve();
      if(historyWork)return force?historyWork.then(()=>history(true)):historyWork;
      if(!force&&Date.now()-last<8000)return Promise.resolve();
      const current=revision,target=id;
      historyWork=(async()=>{
        try{const result=await request('/events?agentId='+encodeURIComponent(target));if(!active()||current!==revision||target!==id)return;commands=result.commands||[];blocked=(result.events||[]).filter(event=>event.provider==='WolfGuard · filtrage web'&&event.status==='blocked');last=Date.now();historyStale=false;if(error.startsWith('Suivi des actions'))error='';const sent=commands.find(command=>command.id===submittedId);if(sent&&['completed','failed','expired','cancelled'].includes(sent.status)){message=actionName(sent.action)+' : '+states[sent.status]+'.';if(sent.status==='failed')error=sent.result?.message||'Le poste n’a pas confirmé cette action.';submittedId=null;}}
        catch(problem){if(active()&&current===revision&&problem.name!=='AbortError'){historyStale=true;error='Suivi des actions indisponible : '+problem.message;}}
        finally{if(current===revision){draw();}}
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
      catch(problem){if(active()&&current===revision){error=problem.message;appNotify(problem.message,{kind:'error'});}}
      finally{if(current===revision){busy=false;draw();}}
    }
    async function savePolicy(event){
      event.preventDefault();const web=mode==='webfilter';if(!draft||busy||confirming||!manage()||!(web||fresh()))return;
      const target=id,current=revision,policy={...draft},expected=draftRevision;
      if(policy._text){const lines=value=>value.split(/[\n,;\s]+/).filter(Boolean);policy.webFilter={enabled:policy.webFilter?.enabled!==false,dns:policy.webFilter?.dns!==false,threats:policy.webFilter?.threats!==false,phishing:policy.webFilter?.phishing!==false,domains:lines(policy._text.domains),addresses:lines(policy._text.addresses),allow:lines(policy._text.allow||'')};}
      delete policy._text;
      confirming=true;try{if(!await appConfirm(web?'Appliquer ce filtrage web à tous les postes ?':'Appliquer cette politique de protection au poste ?', {title:model.agent.name,confirmLabel:'Appliquer'}))return;}finally{confirming=false;}
      if(!active()||current!==revision||target!==id||!manage()||!(web||fresh()))return;
      busy=true;error='';draw();
      try{const result=await request('/policy',{agentId:target,revision:expected,policy});if(!active()||current!==revision)return;draft=null;if(model.endpoint){model.endpoint.policy=result.policy;model.endpoint.revision=result.revision;}message=web?'Filtrage web enregistré. Chaque poste l’applique à son prochain contact.':'Politique enregistrée. L’agent doit encore confirmer son application.';await onRefresh();}
      catch(problem){if(active()&&current===revision)error=problem.message;}
      finally{if(current===revision){busy=false;draw();}}
    }
    function show(target,value,pane='protection'){
      if(!target||signal.aborted)return;
      if(id!==value.agent.id){close();wfDraft='';id=value.agent.id;controller=new AbortController();}
      model=value;mode=pane;
      if(!active()){close();return;}
      if(host!==target){host=target;host.classList.add('agent-protection-panel');
        host.onclick=event=>{const add=event.target.closest('[data-wf-add]');if(add){if(!add.disabled)addRule(add.dataset.wfAdd);return;}const remove=event.target.closest('[data-wf-remove]');if(remove){if(!remove.disabled)removeRule(remove.dataset.wfRemove,remove.dataset.wfValue);return;}const all=event.target.closest('[data-webfilter-all]');if(all){const enabled=all.dataset.webfilterAll==='on';saveCommon({enabled},enabled?'Activer le filtrage web sur tous les postes ?':'Désactiver le filtrage web sur tous les postes ? Les sites malveillants ne seront plus bloqués.');return;}const filter=event.target.closest('[data-webfilter-toggle]');if(filter){if(!filter.disabled)toggleWebFilter(filter.dataset.webfilterToggle==='on');return;}const logs=event.target.closest('[data-protection-logs]');if(logs){showAgentLog(logs.dataset.protectionLogs);return;}const action=event.target.closest('[data-protection-action]');if(action&&!action.disabled){execute(action.dataset.protectionAction);return;}if(event.target.closest('[data-discard-protection]')){draft=null;draw();}};
        host.onkeydown=event=>{if(event.key==='Enter'&&event.target.dataset.protectionField==='wf-add'){event.preventDefault();addRule('block');}};
        host.oninput=event=>{if(event.target.dataset.wfCategory){toggleCategory(event.target.dataset.wfCategory,event.target.checked);return;}const field=event.target.dataset.protectionField;if(field==='wf-add'){wfDraft=event.target.value;return;}if(field==='search'){query=event.target.value.toLocaleLowerCase();draw();return;}
          if(!['mode','realtime','firewall'].includes(field)||!manage()||busy)return;if(!draft){draft={...model.endpoint.policy};draftRevision=model.endpoint.revision;}draft[field]=field==='mode'?event.target.value:event.target.checked;draw();};
        host.onsubmit=savePolicy;
      }
      draw();history();
    }
    signal.addEventListener('abort',close,{once:true});
    return {show,hide,close,beforeLeave,refresh:()=>live()?history(true):Promise.resolve()};
  }
  return {create,actionName};
})();
