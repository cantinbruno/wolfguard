'use strict';

// Settings → Journal: connections, failed codes, IP blocks and server errors of
// the last year. Reserved to administrators; the server enforces it too.
const workspaceJournal=(()=>{
  const LABELS={
    'login':'Connexion','login-failed':'Code ou OTP incorrect','logout':'Déconnexion',
    'ip-blocked':'Adresse IP bloquée','ip-unblocked':'Adresse IP débloquée',
    'session-revoked':'Session déconnectée','share-created':'Lien de partage créé','share-opened':'Lien de partage ouvert','website':'Site web','access-refused':'Accès refusé','remote-session':'Prise en main','emergency-stop':'Arrêt d’urgence','key-rotated':'Clé de l’espace changée','account':'Compte modifié','poste':'Poste associé ou retiré','protection':'Protection d’un poste modifiée','terminal-command':'Commande du terminal','dns-change':'Zone DNS modifiée','recovery-key':'Clé BitLocker affichée','error':'Erreur du serveur','client-error':'Erreur dans un navigateur'
  };
  const LEVELS={info:'Information',warning:'Avertissement',error:'Erreur'};
  let generation=0,controller=null,mountedRoot=null;
  function unmount(){generation++;controller?.abort();controller=null;mountedRoot?.replaceChildren();mountedRoot=null;}
  function describe(event){
    const d=event.details||{},parts=[];
    if(d.user)parts.push(d.user);
    if(d.poste)parts.push('poste '+d.poste);
    if(d.by)parts.push('par '+d.by);
    if(d.mode)parts.push(({desktop:'bureau',terminal:'terminal',files:'fichiers'})[d.mode]||d.mode);
    if(Number.isSafeInteger(d.minutes))parts.push('durée '+(d.minutes<1?'moins d’une minute':d.minutes+' min'));
    if(d.where)parts.push(d.where);if(d.page)parts.push('écran '+d.page);
    if(d.ip)parts.push('IP '+d.ip);
    if(Number.isSafeInteger(d.hours))parts.push('valable '+d.hours+' h');
    if(Number.isSafeInteger(d.failures))parts.push(d.failures+' échec'+(d.failures>1?'s':'')+' de suite');
    if(Number.isSafeInteger(d.disconnected)&&d.disconnected)parts.push(d.disconnected+' session'+(d.disconnected>1?'s':'')+' fermée'+(d.disconnected>1?'s':''));
    if(d.reason)parts.push(({blocked:'adresse bloquée dans Connexions',spamhaus:'adresse de la liste Spamhaus DROP'})[d.reason]||d.reason);
    if(d.reference)parts.push('référence '+d.reference);
    if(d.path)parts.push(d.path);
    if(d.message)parts.push((d.name&&d.name!=='Error'?d.name+' : ':'')+d.message);
    if(d.action){const names={publish:'a publié le site',restore:'est revenu à une version précédente',rename:'a renommé une version','counter-on':'a activé le compteur de visites','counter-off':'a désactivé le compteur de visites',create:'compte créé',invite:'invitation créée','revoke-invitation':'invitation annulée',update:'adresse du compte modifiée',disable:'compte désactivé',enable:'compte réactivé','reset-code':'code personnel réinitialisé','reset-otp':'Authenticator réinitialisé',disconnect:'sessions fermées','delete':'compte supprimé','change-code':'code personnel changé',activate:'compte activé par invitation','otp/enable':'Authenticator activé','otp/disable':'Authenticator désactivé','otp/recovery':'nouveaux codes de secours','otp/replace/confirm':'téléphone Authenticator changé','recovery-used':'connexion avec un code de secours','poste-add':'poste associé','poste-remove':'poste retiré'};parts.push(names[d.action]||d.action);}
    if(d.summary)parts.push(d.summary);if(d.command)parts.push(d.command);
    if(Number.isSafeInteger(d.pages)&&d.pages)parts.push(d.pages+' fichier'+(d.pages>1?'s':''));
    return parts.join(' · ');
  }
  function mount(root){
    unmount();mountedRoot=root;const token=generation;controller=new AbortController();const signal=controller.signal;
    const live=()=>generation===token&&root.isConnected;
    const cloud=typeof WolfGuardCloud==='undefined'?null:WolfGuardCloud;
    let kind='',events=[],done=false,busy=false;
    root.innerHTML='<header class="settings-panel-head"><div class="settings-heading">'+settingsIcon('history')+'<h3>Journal</h3></div>'
      +'<button type="button" class="settings-btn settings-btn-icon" id="wgJournalRefresh" aria-label="Actualiser le journal" title="Actualiser le journal">'+settingsIcon('refresh-cw')+'</button></header>'
      +'<p class="access-intro">Connexions, codes incorrects, comptes, postes, blocages d’adresses et erreurs du serveur. Les événements sont supprimés automatiquement après un an.</p>'
      +'<label class="reputation-search" for="wgJournalKind">Type d’événement<select id="wgJournalKind"><option value="">Tous</option>'
      +Object.entries(LABELS).map(([value,label])=>'<option value="'+value+'">'+esc(label)+'</option>').join('')+'</select></label>'
      +'<p class="journal-integrity" id="wgJournalIntegrity" role="status"></p><p class="access-error" id="wgJournalError" role="alert"></p><div class="journal-list" id="wgJournalList" aria-live="polite"></div>'
      +'<div class="reputation-pagination"><span id="wgJournalCount"></span><button type="button" class="settings-btn" id="wgJournalExport" disabled>Exporter en CSV</button><button type="button" class="settings-btn" id="wgJournalMore" hidden>Plus ancien</button></div>';
    const find=selector=>root.querySelector(selector);
    function render(){
      const list=find('#wgJournalList');list.replaceChildren();
      if(!events.length){if(busy)list.innerHTML=skeletonHTML('Chargement du journal…',6);else{const empty=document.createElement('p');empty.className='access-empty';empty.textContent='Aucun événement sur cette période.';list.append(empty);}}
      // One line per event, grouped by day; only warnings and errors are coloured.
      let day='',rows=null;
      for(const event of events){
        const date=new Date(event.createdAt),label=date.toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
        if(label!==day){
          day=label;
          const heading=document.createElement('h4');heading.className='journal-day';heading.textContent=label;
          rows=document.createElement('ul');rows.className='journal-rows';list.append(heading,rows);
        }
        const row=document.createElement('li');row.className='journal-row';row.dataset.level=event.level;
        const when=document.createElement('time');when.dateTime=date.toISOString();when.textContent=date.toLocaleTimeString('fr-FR');
        const title=document.createElement('strong');title.textContent=LABELS[event.kind]||event.kind;title.title=LEVELS[event.level]||event.level;
        const details=document.createElement('span');text=describe(event)||'—';
        // A long script stays complete in the tooltip and in the CSV export.
        details.textContent=text.length>300?text.slice(0,300)+'…':text;if(text.length>300)details.title=text;
        row.append(when,title,details);rows.append(row);
      }
      find('#wgJournalCount').textContent=events.length?events.length+' événement'+(events.length>1?'s':'')+' affiché'+(events.length>1?'s':''):'';
      find('#wgJournalMore').hidden=done||!events.length;
      find('#wgJournalExport').disabled=!events.length;
    }
    // CSV of the events currently listed (use « Plus ancien » first to include older ones).
    function exportCsv(){
      if(!events.length)return;
      const cell=value=>'"'+String(value??'').replace(/^(\s*[=+@-]|[\t\r\n])/,"'$1").replaceAll('"','""')+'"';
      const lines=[['Date','Type','Niveau','Détails'],...events.map(event=>[new Date(event.createdAt).toISOString(),LABELS[event.kind]||event.kind,LEVELS[event.level]||event.level,describe(event)||''])];
      const url=URL.createObjectURL(new Blob(['\ufeff'+lines.map(row=>row.map(cell).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
      const link=document.createElement('a');link.href=url;link.download='WolfGuard-journal-'+new Date().toISOString().slice(0,10)+'.csv';link.click();
      setTimeout(()=>URL.revokeObjectURL(url),60000);
    }
    async function load(more=false){
      if(busy||!cloud?.enabled||!cloud.hasSession())return;
      busy=true;find('#wgJournalError').textContent='';if(!more){events=[];done=false;}render();
      const params=[];if(more&&events.length)params.push('before='+events[events.length-1].createdAt);if(kind)params.push('kind='+kind);
      try{
        const result=await cloud.agentRequest('logs'+(params.length?'?'+params.join('&'):''),undefined,{signal});
        if(!live())return;
        events=more?events.concat(result.events):result.events;done=result.events.length<100;
        const check=result.integrity;if(check){const box=find('#wgJournalIntegrity');box.dataset.ok=String(check.ok);box.textContent=check.ok?'Intégrité vérifiée sur les '+check.checked+' dernières entrées : aucune modifiée, aucune supprimée.':'Alerte : '+(check.altered?check.altered+' entrée(s) modifiée(s)':'')+(check.altered&&check.missing?' et ':'')+(check.missing?check.missing+' entrée(s) supprimée(s)':'')+' en dehors de la purge automatique. Quelqu’un a peut-être touché la base.';}
      }catch(error){if(!live()||error.name==='AbortError')return;find('#wgJournalError').textContent=error.message||'Journal indisponible.';}
      finally{if(live()){busy=false;render();}}
    }
    find('#wgJournalRefresh').addEventListener('click',()=>load());
    find('#wgJournalMore').addEventListener('click',()=>load(true));
    find('#wgJournalExport').addEventListener('click',exportCsv);
    find('#wgJournalKind').addEventListener('change',event=>{kind=event.target.value;load();});
    load();
  }
  return {mount,unmount};
})();
