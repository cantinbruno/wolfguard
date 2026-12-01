'use strict';

window.WolfGuardAgentJournal=(()=>{
  const statuses={alert:'Alerte',failed:'Échec',blocked:'Bloqué',quarantined:'Quarantaine',removed:'Supprimé',cleaned:'Nettoyé',info:'Information'};
  const severities={critical:'Critique',high:'Élevée',medium:'Moyenne',low:'Faible',info:'Info'};
  function create({signal,can=()=>false}){
    let host=null,agent=null,events=[],next=null,error='',last=0,loading=false,paused=false,history=false,query='',filter='all',controller=null,revision=0,helpOpen=false;const selected=new Set();
    const live=()=>!signal.aborted&&host?.isConnected;
    const find=selector=>host?.querySelector(selector);
    const shown=()=>events.filter(event=>(filter==='all'||filter==='alerts'&&['alert','failed'].includes(event.status)||filter==='info'&&event.status==='info')&&(!query||[event.title,event.provider,event.resource,event.detail].some(value=>String(value||'').toLocaleLowerCase().includes(query))));
    const stamp=event=>event.key||event.id;
    function bar(visible){
      const keys=new Set(events.map(stamp));for(const key of [...selected])if(!keys.has(key))selected.delete(key);
      const all=find('[data-journal-select-all]'),count=selected.size;
      all.checked=!!visible.length&&visible.every(event=>selected.has(stamp(event)));all.indeterminate=!all.checked&&visible.some(event=>selected.has(stamp(event)));all.disabled=!visible.length;
      find('[data-journal-selection]').textContent=count?count+' événement'+(count>1?'s':'')+' sélectionné'+(count>1?'s':''):'Sélectionner les événements affichés';
      find('[data-journal-export]').disabled=!count;
      find('[data-journal-delete]').hidden=!can('edr.manage',agent);find('[data-journal-delete]').disabled=!count||loading||!events.some(event=>selected.has(stamp(event))&&event.key);
    }
    function exportSelected(){
      const rows=events.filter(event=>selected.has(stamp(event)));if(!rows.length)return;
      const cell=value=>'"'+String(value??'').replace(/"/g,'""').replace(/^[=+\-@\t\r]/,"'$&")+'"';
      const lines=[['Date','Statut','Gravité','Événement','Fournisseur','Ressource','Détail','Acquitté le'],...rows.map(event=>[new Date(event.occurredAt).toLocaleString('fr-FR'),statuses[event.status]||event.status,severities[event.severity]||'',event.title,event.provider,event.resource,event.detail,event.acknowledgedAt?new Date(event.acknowledgedAt).toLocaleString('fr-FR'):''])];
      const url=URL.createObjectURL(new Blob(['\ufeff'+lines.map(line=>line.map(cell).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'})),link=document.createElement('a');
      link.href=url;link.download='WolfGuard-journal-'+String(agent.name||agent.id).replace(/[^\w.-]+/g,'_')+'-'+new Date().toISOString().slice(0,10)+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
    async function deleteSelected(){
      const keys=events.filter(event=>selected.has(stamp(event))&&event.key).map(event=>event.key);if(!keys.length||loading||!can('edr.manage',agent))return;
      if(!await appConfirm('Supprimer '+keys.length+' événement'+(keys.length>1?'s':'')+' du journal de ce poste ? Cette suppression est définitive.',{title:'Supprimer du journal',confirmLabel:'Supprimer',danger:true})||!live())return;
      const id=agent.id,run=revision;loading=true;error='';draw();
      try{for(let index=0;index<keys.length;index+=100)await WolfGuardCloud.agentRequest('edr/events/delete',{agentId:id,keys:keys.slice(index,index+100)},{signal});if(live()&&run===revision&&agent.id===id){events=events.filter(event=>!keys.includes(event.key));for(const key of keys)selected.delete(key);}}
      catch(problem){if(live()&&run===revision)error=problem.message;}
      finally{if(run===revision){loading=false;draw();}}
    }
    function draw(){
      if(!live())return;
      const visible=shown().filter(event=>(filter==='all'||filter==='alerts'&&['alert','failed'].includes(event.status)||filter==='info'&&event.status==='info')&&(!query||[event.title,event.provider,event.resource,event.detail].some(value=>String(value||'').toLocaleLowerCase().includes(query))));
      bar(visible);
      const list=find('.agent-journal-list'),top=list.scrollTop;
      const open=new Set([...list.querySelectorAll('details[open]')].map(row=>row.dataset.logKey));
      const focused=document.activeElement?.closest('[data-log-key]')?.dataset.logKey;
      const html=visible.map(event=>'<article class="agent-log-row" data-log-status="'+esc(event.status)+'" data-severity="'+esc(event.severity)+'"><input type="checkbox" class="agent-log-check" data-journal-select="'+esc(stamp(event))+'" aria-label="Sélectionner cet événement" '+(selected.has(stamp(event))?'checked':'')+'><time datetime="'+new Date(event.occurredAt).toISOString()+'">'+esc(new Date(event.occurredAt).toLocaleString('fr-FR'))+'</time><span class="agent-log-level">'+esc(statuses[event.status]||event.status)+'<small>'+esc(severities[event.severity]||'')+'</small></span><div><strong>'+esc(event.title)+'</strong><span class="agent-log-provider">'+esc(event.provider)+'</span><details data-log-key="'+esc(event.key||event.id)+'" '+(open.has(event.key||event.id)?'open':'')+'><summary>Détails</summary>'+(event.resource?'<p>'+esc(event.resource)+'</p>':'')+'<p>'+esc(event.detail||'Aucun détail complémentaire.')+'</p>'+(event.acknowledgedAt?'<p>Acquitté le '+esc(new Date(event.acknowledgedAt).toLocaleString('fr-FR'))+'</p>':can('edr.acknowledge',agent)?'<button type="button" class="settings-btn" data-journal-ack="'+esc(event.key)+'" '+(loading?'disabled':'')+'>Acquitter</button>':'')+(can('edr.manage',agent)&&event.key?' <button type="button" class="settings-btn" data-journal-ignore="'+esc(event.key)+'" '+(loading?'disabled':'')+' title="Ne plus remonter ce type d’événement, car il est légitime">Ignorer ce type</button>':'')+'</details></div></article>').join('')||'<p class="agent-journal-empty">'+(loading?'Chargement du journal…':events.length?'Aucun événement pour ces filtres.':'Aucun événement remonté par ce poste.')+'</p>';
      if(list.innerHTML!==html){list.innerHTML=html;list.scrollTop=top;if(focused)list.querySelector('[data-log-key="'+CSS.escape(focused)+'"] summary')?.focus({preventScroll:true});}
      find('[data-journal-status]').textContent=error?'Actualisation impossible : '+error+(events.length?' · Derniers événements conservés.':''):loading?'Chargement…':events.length+' événement(s) chargé(s)'+(paused?' · Actualisation en pause':history?' · Consultation de l’historique':last?' · Actualisé à '+new Date(last).toLocaleTimeString('fr-FR'):'');
      find('[data-journal-refresh]').disabled=loading;
      find('[data-journal-more]').hidden=!next;find('[data-journal-more]').disabled=loading;
      find('[data-journal-pause]').textContent=paused?'Reprendre':'Pause';find('[data-journal-pause]').setAttribute('aria-pressed',String(paused));
      list.setAttribute('aria-busy',String(loading));
    }
    async function refresh({append=false,force=false}={}){
      if(!live()||loading||!force&&(paused||history||Date.now()-last<8000))return;
      loading=true;error='';draw();const id=agent.id,run=++revision;controller=new AbortController();
      try{
        const cursor=append&&next?'&beforeAt='+encodeURIComponent(next.beforeAt)+'&beforeKey='+encodeURIComponent(next.beforeKey):'';
        const result=await WolfGuardCloud.agentRequest('edr/events?agentId='+encodeURIComponent(id)+cursor,undefined,{signal:AbortSignal.any([signal,controller.signal])});
        if(!live()||run!==revision||agent.id!==id)return;
        events=[...new Map((append?[...events,...result.events]:result.events).map(event=>[event.key||event.id,event])).values()].sort((a,b)=>b.occurredAt-a.occurredAt||String(b.key||b.id).localeCompare(String(a.key||a.id)));
        next=result.next;history=append;last=Date.now();
      }catch(problem){if(live()&&run===revision&&problem.name!=='AbortError'){error=problem.message;if(problem.status===401||problem.status===403){events=[];next=null;}}}
      finally{if(run===revision){loading=false;draw();}}
    }
    function hide(){revision++;controller?.abort();controller=null;loading=false;host=null;}
    function close(){hide();agent=null;events=[];next=null;last=0;history=false;error='';selected.clear();query='';filter='all';paused=false;helpOpen=false;}
    function show(target,post){
      if(!target||signal.aborted)return;
      if(agent?.id!==post.id)close();
      agent=post;
      if(target!==host){
        host=target;
        host.innerHTML='<details class="agent-journal-help" '+(helpOpen?'open':'')+'><summary>Quels logs sont remontés ?</summary><ul><li>Détections, blocages et quarantaines signalés par les antivirus.</li><li>Protections désactivées et réglages de sécurité dégradés (pare-feu, chiffrement, UAC, bureau à distance…).</li><li>Événements système sensibles : service installé, compte créé, droits administrateur donnés, journaux effacés, tentatives de connexion répétées.</li><li>Rien d’autre n’est conservé : pas d’informations de routine.</li></ul><p>Chaque ligne indique la date, la gravité, le fournisseur et les détails reçus, avec le chemin concerné lorsqu’il est fourni.</p></details><div class="agent-journal-controls"><label>Rechercher<input type="search" data-journal-search placeholder="Événement, fichier, fournisseur…"></label><label>Afficher<select data-journal-filter><option value="all">Tous les événements de sécurité</option><option value="alerts">Alertes et échecs seulement</option></select></label><button type="button" data-journal-pause aria-pressed="false">Pause</button><button type="button" data-journal-refresh>Actualiser</button></div><div class="agent-journal-selection"><label><input type="checkbox" data-journal-select-all><span data-journal-selection>Sélectionner les événements affichés</span></label><div><button type="button" data-journal-export disabled>Exporter (CSV)</button><button type="button" data-journal-delete class="agent-journal-danger" disabled>Supprimer</button></div></div><p data-journal-status role="status"></p><div class="agent-journal-list" role="log" aria-live="off" tabindex="0" aria-label="Journal horodaté remonté par l’agent"></div><button type="button" data-journal-more hidden>Événements plus anciens</button>';
        host.onchange=event=>{
          const box=event.target.closest('[data-journal-select]');
          if(box){box.checked?selected.add(box.dataset.journalSelect):selected.delete(box.dataset.journalSelect);bar(shown());return;}
          if(event.target.matches('[data-journal-select-all]')){for(const row of shown())event.target.checked?selected.add(stamp(row)):selected.delete(stamp(row));draw();}
        };
        host.onclick=async event=>{
          if(event.target.closest('[data-journal-export]')){exportSelected();return;}
          if(event.target.closest('[data-journal-delete]')){deleteSelected();return;}
          const ignore=event.target.closest('[data-journal-ignore]');
          if(ignore){
            if(ignore.disabled||loading||!can('edr.manage',agent))return;
            const key=ignore.dataset.journalIgnore,row=events.find(item=>item.key===key),id=agent.id,run=revision;if(!row)return;
            if(!await appConfirm('Ne plus remonter « '+row.title+' » pour ce poste ? Ce type d’événement est considéré comme légitime : il disparaît de la chronologie et du journal. Tu peux retirer la règle à tout moment dans l’onglet Chronologie.',{title:'Ignorer ce type d’événement',confirmLabel:'Ignorer sur ce poste'})||!live()||run!==revision)return;
            loading=true;error='';draw();
            try{await WolfGuardCloud.agentRequest('edr/ignore',{agentId:id,key,scope:'agent'},{signal});if(live()&&run===revision&&agent.id===id){events=events.filter(item=>!(item.title===row.title&&item.provider===row.provider));}}
            catch(problem){if(live()&&run===revision)error=problem.message;}
            finally{if(run===revision){loading=false;draw();}}
            return;
          }
          const button=event.target.closest('[data-journal-ack]');if(!button||button.disabled||loading||!can('edr.acknowledge',agent))return;
          const id=agent.id,key=button.dataset.journalAck,run=revision;loading=true;error='';draw();
          try{await WolfGuardCloud.agentRequest('edr/acknowledge',{agentId:id,key},{signal});if(live()&&run===revision&&agent.id===id){const row=events.find(row=>row.key===key);if(row)row.acknowledgedAt=Date.now();}}
          catch(problem){if(live()&&run===revision)error=problem.message;}
          finally{if(run===revision){loading=false;draw();}}
        };
        find('.agent-journal-help').ontoggle=event=>{helpOpen=event.target.open;};
        find('[data-journal-search]').value=query;find('[data-journal-search]').oninput=event=>{query=event.target.value.trim().toLocaleLowerCase();draw();};
        find('[data-journal-filter]').value=filter;find('[data-journal-filter]').onchange=event=>{filter=event.target.value;draw();};
        find('[data-journal-refresh]').onclick=()=>refresh({force:true});
        find('[data-journal-pause]').onclick=()=>{paused=!paused;draw();if(!paused)refresh();};
        find('[data-journal-more]').onclick=()=>refresh({append:true,force:true});draw();
      }
      refresh();
    }
    signal.addEventListener('abort',close,{once:true});
    return {show,hide,close};
  }
  return {create};
})();
