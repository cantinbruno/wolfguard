'use strict';

function terminalDisplayText(value){return String(value||'').replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g,'').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').replace(/\r\n/g,'\n').replace(/[^\n]*\r/g,'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'');}

const remoteDesktopWorkspace=(()=>{
  let generation=0,lifetime=null,session=null,timer=0,inputTimer=0,events=[],inputBusy=false,inputRequest=0,sequence=0;
  const request=(path,value,options)=>WolfGuardCloud.agentRequest(path,value,options);
  function reset(){
    const old=session;session=null;if(document.fullscreenElement?.closest('.remote-session'))document.exitFullscreen().catch(()=>{});generation++;clearTimeout(timer);clearTimeout(inputTimer);inputTimer=0;events=[];sequence=0;inputBusy=false;inputRequest++;
    lifetime?.abort();lifetime=null;
    const canvas=$('#wgRemoteCanvas');if(canvas){canvas.width=1;canvas.height=1;}
    if(old&&workspaceAgents.available())request('remote/stop',{id:old.id}).catch(()=>{});
  }
  let preferredMode = 'desktop';
  function preferMode(mode) { if (['desktop','terminal','files'].includes(mode)) preferredMode = mode; }
  async function render(host = $('#agentToolHost') || $('#content')){
    reset();lifetime=new AbortController();const token=generation,key=state.vaultKey,signal=lifetime.signal;
    const root=document.createElement('section');root.className='remote-workspace';root.dataset.phase='ready';
    host.replaceChildren(root);
    root.innerHTML='<header class="remote-heading"><div class="remote-heading-icon">'+workspaceSectionIcon('remote')+'</div><div><span>ASSISTANCE DU POSTE</span><h1>Prise en main</h1><p>Bureau, terminal et fichiers du poste choisi dans Agents.</p></div></header><section class="remote-connect"><div class="remote-agent"><span class="remote-agent-icon">'+settingsIcon('monitor')+'</span><div><small>POSTE CHOISI</small><strong id="wgRemoteAgent">Chargement du poste…</strong><span id="wgRemotePresence"></span></div></div><button type="button" id="wgRemoteConnect" class="remote-primary" disabled>Se connecter</button><p id="wgRemoteHint"></p></section><p id="wgRemoteStatus" role="status" aria-live="polite"></p><section id="wgRemoteSession" class="remote-session" hidden><div class="remote-toolbar"><p class="remote-title"><strong id="wgRemoteTitle"></strong><small id="wgRemoteSubtitle"></small></p><span id="wgRemoteSessionState"></span><div><button type="button" id="wgRemoteControl" disabled aria-pressed="true">Souris et clavier activés</button><button type="button" id="wgRemoteScale" aria-pressed="false">Taille réelle</button><button type="button" id="wgRemoteFullscreen" disabled>Plein écran</button><select id="wgRemoteQuality" class="remote-select" aria-label="Qualité de l’image" title="Rapide : image plus petite, pour une connexion lente. Nette : image plus grande." disabled><option value="fast">Image rapide</option><option value="balanced" selected>Image équilibrée</option><option value="sharp">Image nette</option></select><select id="wgRemoteKeys" class="remote-select" aria-label="Touches spéciales" disabled><option value="">Touches spéciales…</option><option value="Control+Shift+Escape">Gestionnaire des tâches (Ctrl+Maj+Échap)</option><option value="Alt+Tab">Changer de fenêtre (Alt+Tab)</option><option value="Meta">Menu Démarrer (Windows)</option><option value="Meta+KeyD">Afficher le bureau (Windows+D)</option><option value="Meta+KeyE">Explorateur (Windows+E)</option><option value="Meta+KeyR">Exécuter (Windows+R)</option><option value="Alt+F4">Fermer la fenêtre (Alt+F4)</option><option value="Control+KeyC">Copier (Ctrl+C)</option><option value="Control+KeyV">Coller (Ctrl+V)</option></select><button type="button" id="wgRemoteClipboard" disabled title="Copie le texte du presse-papiers du poste sur cet appareil">Récupérer le presse-papiers</button><button type="button" id="wgRemoteDisconnect" class="remote-disconnect">Déconnecter</button></div></div><div id="wgRemoteViewport" class="remote-viewport"><div id="wgRemoteWaiting"><h2></h2><p class="remote-wait-text"></p><ol class="remote-steps"><li><i></i><b>Demande envoyée</b><small></small></li><li><i></i><b>Contact du poste</b><small></small></li><li><i></i><b>Accord</b><small></small></li><li><i></i><b id="wgRemoteLastStep">Bureau affiché</b><small></small></li></ol><p class="remote-wait-note"></p></div><canvas id="wgRemoteCanvas" width="1" height="1" tabindex="0" aria-label="Bureau distant : cliquer pour utiliser la souris et le clavier" hidden></canvas></div><div class="remote-session-footer"><span id="wgRemoteImageInfo">En attente du bureau…</span><span id="wgRemoteInputHint">Cliquer sur le bureau pour le contrôler. Ctrl + Alt + Échap pour libérer le clavier.</span></div></section><section class="remote-explanation"><h2>Comment ça marche</h2><div><article><span>01</span><h3>Choisir le poste</h3><p>Dans Agents.</p></article><article><span>02</span><h3>Se connecter</h3><p>Bureau, Terminal ou Fichiers : l’utilisateur doit accepter la popup sur son poste.</p></article><article><span>03</span><h3>Déconnecter</h3><p>Depuis WolfGuard ou l’icône de l’agent.</p></article></div><details><summary>Autorisations système</summary><p><strong>Windows :</strong> accepter la popup ; les écrans verrouillés et l’UAC restent limités par Windows.</p><p><strong>macOS :</strong> autoriser Accessibilité et Enregistrement de l’écran.</p><p><strong>Linux (Wayland) :</strong> portail de bureau et GStreamer requis.</p></details></section>';
    const find=selector=>root.querySelector(selector),live=()=>generation===token&&root.isConnected&&state.section==='remote'&&state.vaultKey===key&&!$('#app').classList.contains('hidden');
    let screens=[],screenIndex=0,fullSize={w:0,h:0},lastFrame=null,inputRetry=false,agent=null,checking=0,revision=-1,frameAt=0,inputAt=0,controlling=true,drawing=false,viewBusy=false,ending=false,starting=false,lastImage=0,lastContact=Date.now(),polling=false,selectedMode=preferredMode,terminalSequence=0,terminalBusy=false,terminalSubmitting=false,terminalFingerprint='',historyIndex=0,peer=null,direct=null,pieces='';const pressed=new Map(),commandHistory=[];
        find('.remote-heading p').textContent='Bureau, terminal et fichiers du poste choisi dans Agents.';
    const actions=document.createElement('div');actions.className='remote-connect-actions';
    actions.innerHTML='<div class="remote-modes" role="group" aria-label="Mode de prise en main"><button type="button" id="wgRemoteModeDesktop" aria-pressed="true">Bureau</button><button type="button" id="wgRemoteModeTerminal" aria-pressed="false">Terminal</button><button type="button" id="wgRemoteModeFiles" aria-pressed="false">Fichiers</button></div>';
    actions.append(find('#wgRemoteConnect'));find('.remote-connect').insertBefore(actions,find('#wgRemoteHint'));
    const terminal=document.createElement('section');terminal.className='remote-terminal';terminal.id='wgRemoteTerminal';terminal.hidden=true;
    terminal.innerHTML='<header><div><strong id="wgTerminalShell">Terminal distant</strong><span id="wgTerminalCwd"></span></div><span>Session de l’agent · Sans élévation · Commandes inscrites au journal</span></header><div id="wgTerminalOutput" class="remote-terminal-output" tabindex="0" aria-label="Résultats des commandes"><p class="remote-terminal-empty">Le terminal attend la connexion du poste.</p></div><form id="wgTerminalForm"><label for="wgTerminalCommand">Commande</label><div><textarea id="wgTerminalCommand" rows="2" maxlength="8000" spellcheck="false" autocomplete="off" placeholder="Saisir une commande…" disabled></textarea><div><button id="wgTerminalRun" class="remote-primary" type="submit" disabled>Exécuter</button><button id="wgTerminalCancel" type="button" disabled>Interrompre</button></div></div><p>Entrée pour exécuter · Maj + Entrée pour une nouvelle ligne · ↑ ↓ pour l’historique.</p></form>';
    find('#wgRemoteSession').insertBefore(terminal,find('#wgRemoteViewport'));
    const filesPane=document.createElement('section');filesPane.className='remote-files';filesPane.id='wgRemoteFiles';filesPane.hidden=true;
    filesPane.classList.add('xp');filesPane.innerHTML="<div class=\"xp-toolbar\"><button type=\"button\" class=\"xp-btn\" id=\"wgFilesBack\" title=\"Précédent\" aria-label=\"Précédent\">‹</button><button type=\"button\" class=\"xp-btn\" id=\"wgFilesForward\" title=\"Suivant\" aria-label=\"Suivant\">›</button><button type=\"button\" class=\"xp-btn\" id=\"wgFilesUp\" title=\"Dossier parent\" aria-label=\"Dossier parent\">↑</button><nav id=\"wgFilesCrumbs\" class=\"xp-crumbs\" aria-label=\"Chemin\"></nav><span id=\"wgFilesPath\" hidden>—</span><label class=\"xp-search\"><input id=\"wgFilesSearch\" type=\"search\" placeholder=\"Rechercher dans ce dossier\" aria-label=\"Rechercher dans ce dossier\"></label><button type=\"button\" class=\"xp-btn\" id=\"wgFilesRefresh\" title=\"Actualiser\" aria-label=\"Actualiser\">⟳</button></div><div class=\"xp-actions\"><details class=\"xp-menu\" id=\"wgFilesSendMenu\"><summary class=\"xp-primary\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M12 16V4M7 9l5-5 5 5\"/><path d=\"M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3\"/></svg>Envoyer<i aria-hidden=\"true\">▾</i></summary><div class=\"xp-menulist\"><label><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z\"/><path d=\"M14 3v5h5\"/></svg><span><strong>Des fichiers</strong><small>Choisis un ou plusieurs fichiers de cet ordinateur</small></span><input type=\"file\" id=\"wgFilesQuickUpload\" multiple hidden></label><label><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M3 6.5A1.5 1.5 0 0 1 4.5 5h4.1c.4 0 .8.2 1.1.5L11 7h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5Z\"/></svg><span><strong>Un dossier entier</strong><small>Avec tout son contenu</small></span><input type=\"file\" id=\"wgFilesFolderUpload\" multiple webkitdirectory hidden></label></div></details><button type=\"button\" class=\"xp-btn xp-text\" id=\"wgFilesDownload\" disabled><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M12 4v12M7 11l5 5 5-5\"/><path d=\"M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3\"/></svg>Télécharger</button><span class=\"xp-hint\">ou glisse des fichiers dans la liste</span></div><div class=\"xp-body\"><aside id=\"wgFilesNav\" class=\"xp-nav\" aria-label=\"Accès rapide\"></aside><div class=\"xp-main\" id=\"wgFilesMain\"><div class=\"xp-head\" role=\"row\"><button type=\"button\" data-sort=\"name\">Nom</button><button type=\"button\" data-sort=\"modified\">Modifié le</button><button type=\"button\" data-sort=\"type\">Type</button><button type=\"button\" data-sort=\"size\">Taille</button></div><div id=\"wgFilesList\" class=\"xp-list\" role=\"listbox\" aria-multiselectable=\"true\" aria-label=\"Contenu du dossier\"><p class=\"remote-terminal-empty\">Le dossier attend la connexion du poste.</p></div></div></div><div class=\"xp-status\"><span id=\"wgFilesCount\"></span><span id=\"wgFilesSelection\"></span></div><p id=\"wgFilesStatus\" role=\"status\"></p>";
    find('#wgRemoteSession').insertBefore(filesPane,find('#wgRemoteViewport'));
    function terminalMode(){return selectedMode==='terminal';}
    function filesMode(){return selectedMode==='files';}
    function modeLayout(){
      const active=terminalMode(),files=filesMode(),pending=!!session&&root.dataset.phase!=='active';terminal.hidden=!active||pending;filesPane.hidden=!files||pending;
      find('#wgRemoteViewport').hidden=(active||files)&&!pending;find('.remote-session-footer').hidden=active||files||pending;
      for(const selector of ['#wgRemoteControl','#wgRemoteScale','#wgRemoteFullscreen','#wgRemoteQuality','#wgRemoteKeys','#wgRemoteClipboard'])find(selector).hidden=active||files;
      for(const mode of ['Desktop','Terminal','Files']){const button=find('#wgRemoteMode'+mode),capability={Desktop:'remote-desktop-v1',Terminal:'remote-terminal-v1',Files:'remote-files-v1'}[mode];button.setAttribute('aria-pressed',String((mode==='Terminal'?terminalMode():mode==='Files'?filesMode():!terminalMode()&&!filesMode())));button.disabled=!!session||starting||!!agent&&!agent.capabilities?.includes(capability)||!!window.WolfGuardAccess&&(!WolfGuardAccess.can('remote.'+mode.toLowerCase())||!!agent&&!!WolfGuardAccess.canAgent&&!WolfGuardAccess.canAgent(agent.id,'remote.'+mode.toLowerCase()));}
    }
    let filesPath='',filesEntries=[],fileBusy=false,filesInitialized=false,parentPath=null,filesRoot='',navBack=[],navForward=[],sortKey='name',sortDir=1,filesQuery='',quickFolders=[];const filesSelected=new Set();
    const fileJoin=(base,name)=>base.replace(/[\\/]$/,'')+'/'+name;
    const TYPE_NAMES={txt:'Document texte',md:'Document Markdown',pdf:'Document PDF',doc:'Document Word',docx:'Document Word',xls:'Feuille Excel',xlsx:'Feuille Excel',ppt:'Présentation PowerPoint',pptx:'Présentation PowerPoint',csv:'Fichier CSV',json:'Fichier JSON',xml:'Fichier XML',html:'Page web',css:'Feuille de style',js:'Fichier JavaScript',exe:'Application',msi:'Package Windows Installer',dll:'Extension de l’application',bat:'Fichier de commandes',cmd:'Fichier de commandes',ps1:'Script PowerShell',sh:'Script shell',zip:'Archive ZIP',rar:'Archive RAR','7z':'Archive 7-Zip',iso:'Image disque',png:'Image PNG',jpg:'Image JPEG',jpeg:'Image JPEG',gif:'Image GIF',webp:'Image WebP',svg:'Image SVG',bmp:'Image BMP',mp3:'Fichier audio MP3',wav:'Fichier audio WAV',mp4:'Vidéo MP4',mkv:'Vidéo MKV',avi:'Vidéo AVI',log:'Journal',ini:'Paramètres de configuration',lnk:'Raccourci'};
    const extensionOf=name=>{const dot=name.lastIndexOf('.');return dot>0&&dot<name.length-1?name.slice(dot+1).toLowerCase():'';};
    const typeOf=entry=>entry.kind==='directory'?'Dossier de fichiers':TYPE_NAMES[extensionOf(entry.name)]||(extensionOf(entry.name)?'Fichier '+extensionOf(entry.name).toUpperCase():'Fichier');
    const sizeText=entry=>{if(entry.kind==='directory')return '';const kb=Math.max(1,Math.ceil(entry.size/1024));return kb<1024?kb.toLocaleString('fr-FR')+' Ko':kb<1048576?(kb/1024).toLocaleString('fr-FR',{maximumFractionDigits:1})+' Mo':(kb/1048576).toLocaleString('fr-FR',{maximumFractionDigits:1})+' Go';};
    const dateText=entry=>entry.modified?new Date(entry.modified).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'}):'—';
    const iconHue=ext=>({pdf:'#f87171',doc:'#60a5fa',docx:'#60a5fa',xls:'#4ade80',xlsx:'#4ade80',ppt:'#fb923c',pptx:'#fb923c',zip:'#fbbf24',rar:'#fbbf24','7z':'#fbbf24',exe:'#a78bfa',msi:'#a78bfa',png:'#34d399',jpg:'#34d399',jpeg:'#34d399',gif:'#34d399',webp:'#34d399',svg:'#34d399',mp3:'#f472b6',mp4:'#f472b6',mkv:'#f472b6'})[ext]||'#94a3b8';
    const fileIcon=entry=>entry.kind==='directory'?'<span class="xp-icon xp-folder" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.1c.4 0 .8.2 1.1.5L11 7h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5Z"/></svg></span>':'<span class="xp-icon xp-file" style="--hue:'+iconHue(extensionOf(entry.name))+'" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 3h8l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M14 3v5h5" class="xp-fold"/></svg></span>';
    const shownEntries=()=>filesEntries.map((entry,index)=>({entry,index})).filter(({entry})=>!filesQuery||entry.name.toLocaleLowerCase().includes(filesQuery)).sort((a,b)=>{
      const folders=Number(b.entry.kind==='directory')-Number(a.entry.kind==='directory');if(folders)return folders;
      const value=row=>sortKey==='modified'?row.entry.modified||0:sortKey==='size'?row.entry.size||0:sortKey==='type'?typeOf(row.entry):row.entry.name.toLocaleLowerCase();
      const left=value(a),right=value(b),order=(typeof left==='number'?left-right:String(left).localeCompare(String(right),'fr',{numeric:true}))*sortDir;
      return order||a.entry.name.localeCompare(b.entry.name,'fr',{numeric:true});
    });
    function fileControls(){
      const usable=!fileBusy&&!!session&&root.dataset.phase==='active';
      for(const control of filesPane.querySelectorAll('button,input'))control.disabled=!usable;
      if(usable){find('#wgFilesBack').disabled=!navBack.length;find('#wgFilesForward').disabled=!navForward.length;find('#wgFilesUp').disabled=!parentPath;find('#wgFilesDownload').disabled=!filesSelected.size;find('#wgFilesSendMenu').classList.toggle('disabled',false);}
      find('#wgFilesSendMenu').classList.toggle('disabled',!usable);if(!usable)find('#wgFilesSendMenu').open=false;
    }
    function drawCrumbs(){
      const separator=filesPath.includes('\\')?'\\':'/',base=filesRoot||filesPath,relative=filesPath.slice(base.length).split(/[\\/]/).filter(Boolean);
      const parts=[{label:'Accueil',path:base},...relative.map((name,index)=>({label:name,path:base.replace(/[\\/]$/,'')+separator+relative.slice(0,index+1).join(separator)}))];
      find('#wgFilesCrumbs').innerHTML=parts.map((part,index)=>(index?'<i aria-hidden="true">›</i>':'')+'<button type="button" data-crumb="'+esc(part.path)+'"'+(index===parts.length-1?' aria-current="location"':'')+'>'+esc(part.label)+'</button>').join('');
    }
    function drawNav(){
      const items=[{label:'Accueil',path:filesRoot||filesPath},...quickFolders.map(name=>({label:({Desktop:'Bureau',Downloads:'Téléchargements',Pictures:'Images',Music:'Musique',Videos:'Vidéos'})[name]||name,path:fileJoin(filesRoot,name)}))];
      find('#wgFilesNav').innerHTML=items.map(item=>'<button type="button" data-crumb="'+esc(item.path)+'"'+(item.path===filesPath?' aria-current="location"':'')+'>'+esc(item.label)+'</button>').join('');
    }
    function drawFiles(view){
      filesEntries=view.entries||[];filesPath=view.path;parentPath=view.parent;filesRoot=view.root||filesRoot;filesSelected.clear();find('#wgFilesPath').textContent=filesPath;
      if(filesPath===filesRoot){const wanted=['Desktop','Bureau','Downloads','Téléchargements','Documents','Pictures','Images','Music','Musique','Videos','Vidéos'];quickFolders=filesEntries.filter(entry=>entry.kind==='directory'&&wanted.includes(entry.name)).map(entry=>entry.name);}
      drawCrumbs();drawNav();drawList();fileControls();
    }
    function drawList(){
      const rows=shownEntries();
      find('#wgFilesList').innerHTML=rows.length?rows.map(({entry,index})=>'<div class="xp-row'+(filesSelected.has(index)?' selected':'')+'" role="option" tabindex="0" aria-selected="'+filesSelected.has(index)+'" data-file-row="'+index+'"><span class="xp-name">'+fileIcon(entry)+'<strong>'+esc(entry.name)+'</strong></span><span>'+esc(dateText(entry))+'</span><span>'+esc(typeOf(entry))+'</span><span class="xp-size">'+esc(sizeText(entry))+'</span></div>').join(''):'<p class="remote-terminal-empty">'+(filesQuery?'Aucun élément ne correspond à la recherche.':'Ce dossier est vide.')+'</p>';
      for(const button of filesPane.querySelectorAll('[data-sort]')){const active=button.dataset.sort===sortKey;button.setAttribute('aria-sort',active?(sortDir>0?'ascending':'descending'):'none');button.dataset.arrow=active?(sortDir>0?'▲':'▼'):'';}
      find('#wgFilesCount').textContent=rows.length+' élément'+(rows.length>1?'s':'');
      find('#wgFilesSelection').textContent=filesSelected.size?filesSelected.size+' sélectionné'+(filesSelected.size>1?'s':''):'';
      find('#wgFilesDownload').disabled=fileBusy||!session||!filesSelected.size;
    }
    function openEntry(index){const entry=filesEntries[index];if(!entry||fileBusy)return;if(entry.kind==='directory')openFolder(fileJoin(filesPath,entry.name));else downloadFile(fileJoin(filesPath,entry.name));}
    async function downloadSelected(){for(const index of [...filesSelected].sort((a,b)=>a-b)){const entry=filesEntries[index];if(entry)await downloadFile(fileJoin(filesPath,entry.name));}}
    async function fileCommand(command){
      const current=session?.id;if(!current)throw new Error('Session fermée.');
      const queued=await request('remote/files/command',{id:current,command},{signal}),until=Date.now()+65000;
      while(live()&&session?.id===current&&Date.now()<until){
        const reply=await request('remote/files/result?id='+current+'&seq='+queued.seq,undefined,{signal});
        if(reply.status==='done'){if(!reply.result?.ok)throw new Error(reply.result?.message||'Transfert refusé.');return reply.result;}
        await new Promise(resolve=>setTimeout(resolve,150));
      }
      throw new Error('Transfert interrompu.');
    }
    async function fileOperation(action){
      if(fileBusy||!session)return;fileBusy=true;fileControls();
      try{await action();}catch(error){if(live())find('#wgFilesStatus').textContent=error.message;}finally{fileBusy=false;if(live())fileControls();}
    }
    // Opening a folder records the previous one for the back / forward buttons; refreshing does not.
    async function openFolder(target,{record=true}={}){const previous=filesPath;await fileOperation(async()=>{const view=await fileCommand({action:'list',path:target});if(record&&previous&&previous!==view.path){navBack.push(previous);navForward.length=0;}drawFiles(view);});}
    const listFiles=(path=filesPath)=>openFolder(path,{record:false});
    async function downloadFile(path){await fileOperation(async()=>{
      const resource=await fileCommand({action:'download',path}),parts=[];let offset=0;
      try{while(offset<resource.total){const chunk=await fileCommand({action:'read',handle:resource.handle,offset}),bytes=Uint8Array.from(atob(chunk.data),c=>c.charCodeAt(0));if(!bytes.length||offset+bytes.length>resource.total)throw new Error('Transfert incomplet.');parts.push(bytes);offset+=bytes.length;find('#wgFilesStatus').textContent='Réception : '+Math.round(offset/Math.max(1,resource.total)*100)+' %';}
        const url=URL.createObjectURL(new Blob(parts)),link=document.createElement('a');link.href=url;link.download=resource.name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);find('#wgFilesStatus').textContent='Téléchargement terminé.';
      }finally{await fileCommand({action:'close',handle:resource.handle}).catch(()=>{});}
    });}
    async function uploadFiles(files){await fileOperation(async()=>{
      if(files.length>2000)throw new Error('Maximum 2 000 fichiers par envoi.');
      for(const file of files){
        if(file.size>64*1024*1024)throw new Error('Maximum 64 Mo par fichier.');
        const resource=await fileCommand({action:'upload',path:fileJoin(filesPath,file.webkitRelativePath||file.name),total:file.size});
        try{for(let offset=0;offset<file.size;offset+=128*1024){const bytes=new Uint8Array(await file.slice(offset,offset+128*1024).arrayBuffer());let binary='';for(let start=0;start<bytes.length;start+=16000)binary+=String.fromCharCode(...bytes.subarray(start,start+16000));await fileCommand({action:'write',handle:resource.handle,offset,data:btoa(binary)});find('#wgFilesStatus').textContent=file.name+' : '+Math.round(Math.min(file.size,offset+bytes.length)/Math.max(1,file.size)*100)+' %';}
          await fileCommand({action:'finish',handle:resource.handle});
        }catch(error){await fileCommand({action:'close',handle:resource.handle}).catch(()=>{});throw error;}
      }
      drawFiles(await fileCommand({action:'list',path:filesPath}));find('#wgFilesStatus').textContent=files.length+' fichier(s) envoyé(s).';
    });}
    find('#wgFilesRefresh').onclick=()=>listFiles();
    find('#wgFilesBack').onclick=()=>{const target=navBack.pop();if(!target)return;navForward.push(filesPath);openFolder(target,{record:false});};
    find('#wgFilesForward').onclick=()=>{const target=navForward.pop();if(!target)return;navBack.push(filesPath);openFolder(target,{record:false});};
    find('#wgFilesUp').onclick=()=>{if(parentPath)openFolder(parentPath);};
    find('#wgFilesDownload').onclick=()=>downloadSelected();
    find('#wgFilesSearch').oninput=event=>{filesQuery=event.target.value.trim().toLocaleLowerCase();drawList();};
    for(const id of ['#wgFilesQuickUpload','#wgFilesFolderUpload'])find(id).onchange=event=>{find('#wgFilesSendMenu').open=false;uploadFiles([...event.target.files]);event.target.value='';};
    filesPane.addEventListener('click',event=>{
      const crumb=event.target.closest('[data-crumb]');if(crumb){if(!fileBusy)openFolder(crumb.dataset.crumb);return;}
      const sort=event.target.closest('[data-sort]');if(sort){if(sortKey===sort.dataset.sort)sortDir=-sortDir;else{sortKey=sort.dataset.sort;sortDir=1;}drawList();return;}
      const row=event.target.closest('[data-file-row]');
      if(!row){if(event.target.closest('#wgFilesList')){filesSelected.clear();drawList();}return;}
      const index=Number(row.dataset.fileRow);
      if(event.ctrlKey||event.metaKey){if(filesSelected.has(index))filesSelected.delete(index);else filesSelected.add(index);}
      else if(event.shiftKey&&filesSelected.size){const order=shownEntries().map(item=>item.index),last=[...filesSelected].pop(),from=order.indexOf(last),to=order.indexOf(index);for(const item of order.slice(Math.min(from,to),Math.max(from,to)+1))filesSelected.add(item);}
      else{filesSelected.clear();filesSelected.add(index);}
      drawList();
    });
    filesPane.addEventListener('dblclick',event=>{const row=event.target.closest('[data-file-row]');if(row)openEntry(Number(row.dataset.fileRow));});
    filesPane.addEventListener('keydown',event=>{
      const row=event.target.closest('[data-file-row]'),typing=!!event.target.closest('input');
      if(event.key==='Enter'&&row){openEntry(Number(row.dataset.fileRow));return;}
      if(event.key==='Backspace'&&!typing&&parentPath){event.preventDefault();openFolder(parentPath);return;}
      if(event.key==='a'&&(event.ctrlKey||event.metaKey)&&!typing){event.preventDefault();for(const item of shownEntries())filesSelected.add(item.index);drawList();return;}
      if((event.key==='ArrowDown'||event.key==='ArrowUp')&&row){event.preventDefault();const order=shownEntries().map(item=>item.index),position=order.indexOf(Number(row.dataset.fileRow))+(event.key==='ArrowDown'?1:-1);if(order[position]!==undefined){filesSelected.clear();filesSelected.add(order[position]);drawList();filesPane.querySelector('[data-file-row="'+order[position]+'"]')?.focus();}}
    });
    const dropZone=find('#wgFilesMain');
    dropZone.addEventListener('dragover',event=>{if(fileBusy||!session)return;event.preventDefault();dropZone.classList.add('dropping');});
    dropZone.addEventListener('dragleave',()=>dropZone.classList.remove('dropping'));
    dropZone.addEventListener('drop',event=>{event.preventDefault();dropZone.classList.remove('dropping');if(fileBusy||!session)return;const dropped=[...(event.dataTransfer?.files||[])];if(dropped.length)uploadFiles(dropped);});
    function terminalControls(connected){
      find('#wgTerminalCommand').disabled=!connected||terminalBusy||terminalSubmitting;
      find('#wgTerminalRun').disabled=!connected||terminalBusy||terminalSubmitting;
      find('#wgTerminalCancel').disabled=!connected||!terminalBusy||terminalSubmitting;
    }
    function terminalView(result){
      terminalSequence=Math.max(terminalSequence,result.sequence||0);
      const commands=result.commands||[],last=commands.at(-1);terminalBusy=!!last&&['queued','running'].includes(last.status);
      find('#wgTerminalShell').textContent=result.info?.shell||'Terminal distant';find('#wgTerminalCwd').textContent=last?.cwd||result.info?.cwd||'';
      terminalControls(result.status==='active');
      const fingerprint=JSON.stringify([result.status,commands.map(item=>[item.seq,item.revision,item.status,item.cancelRequested])]);if(fingerprint===terminalFingerprint)return;terminalFingerprint=fingerprint;
      const output=find('#wgTerminalOutput'),atBottom=output.scrollHeight-output.scrollTop-output.clientHeight<80,fragment=document.createDocumentFragment();
      if(!commands.length){const empty=document.createElement('p');empty.className='remote-terminal-empty';empty.textContent=result.status==='active'?'Terminal connecté. Saisis ta première commande ci-dessous.':'Connexion au terminal distant…';fragment.append(empty);}
      for(const item of commands){
        const article=document.createElement('article'),prompt=document.createElement('pre');prompt.className='remote-terminal-prompt';prompt.textContent=(result.info?.shell==='PowerShell'?'PS> ':'$ ')+item.command;article.append(prompt);
        for(const channel of ['stdout','stderr'])if(item[channel]){const content=document.createElement('pre');content.className='remote-terminal-'+channel;content.textContent=terminalDisplayText(item[channel]);article.append(content);}
        const outcome=document.createElement('p');outcome.className='remote-terminal-outcome';outcome.dataset.status=item.status;
        outcome.textContent=item.cancelRequested&&terminalBusy?'Interruption demandée…':({queued:'En attente de l’agent…',running:'Exécution en cours…',completed:'Terminée',failed:'Échec',cancelled:'Interrompue'})[item.status]||item.status;
        if(item.reason==='timeout')outcome.textContent+=' · Limite de 60 secondes atteinte';if(item.reason==='output-limit')outcome.textContent+=' · Limite de sortie atteinte (65 536 caractères)';if(item.exitCode!==null&&item.exitCode!==undefined)outcome.textContent+=' · Code de sortie '+item.exitCode;
        article.append(outcome);fragment.append(article);
      }
      output.replaceChildren(fragment);if(atBottom)output.scrollTop=output.scrollHeight;
    }
    function status(value,error=false){if(live()){find('#wgRemoteStatus').textContent=value;find('#wgRemoteStatus').classList.toggle('is-error',error);}}
    // The four steps of a connection, so that a poste that does not answer is visible instead of an endless spinner.
    let stage=0,stageAt=0;
    function waiting(){
      const next=({requested:1,preparing:2,connecting:3})[root.dataset.phase];if(!next)return;
      if(next!==stage){stage=next;stageAt=Date.now();}
      const seconds=Math.floor((Date.now()-stageAt)/1000),late=stage===1&&seconds>=60;
      const text=(selector,value)=>{const node=find(selector);if(node.textContent!==value)node.textContent=value;};
      text('#wgRemoteWaiting h2',['En attente du poste','Accepte la demande sur le poste distant','Accord donné, ouverture en cours'][stage-1]);
      text('.remote-wait-text',['La demande lui est remise à son prochain contact.','Une fenêtre « Accord obligatoire » est ouverte sur son écran : une minute pour répondre.','La première image arrive dans quelques secondes.'][stage-1]);
      text('#wgRemoteLastStep',terminalMode()?'Terminal ouvert':filesMode()?'Fichiers affichés':'Bureau affiché');
      root.querySelectorAll('.remote-steps li').forEach((step,index)=>{step.dataset.state=index<stage?'done':index===stage?'now':'';const mark=index<stage?'✓':String(index+1),time=index===stage?seconds+' s':'';if(step.firstChild.textContent!==mark)step.firstChild.textContent=mark;if(step.lastChild.textContent!==time)step.lastChild.textContent=time;});
      find('.remote-wait-note').dataset.late=String(late);
      text('.remote-wait-note',late?(agent?.lastSeen&&Date.now()-agent.lastSeen<5*60000?'Le poste est connecté (dernier contact à '+new Date(agent.lastSeen).toLocaleTimeString('fr-FR')+'). Il lit la demande à son prochain contact, qui peut prendre quelques minutes.':'Toujours pas de réponse. Vérifie que le poste est allumé et que l’agent tourne.'+(agent?.lastSeen?' Dernier contact enregistré à '+new Date(agent.lastSeen).toLocaleTimeString('fr-FR')+'.':'')):stage===1?'D’habitude le poste répond en moins de 30 secondes.':'');
    }
    function phase(value){root.dataset.phase=value;find('#wgRemoteSession').hidden=!session;find('.remote-explanation').hidden=!!session;find('#wgRemoteConnect').hidden=!!session;find('#wgRemoteSessionState').textContent=({requested:'En attente du poste',preparing:'En attente de l’accord',active:terminalMode()?'Terminal connecté':'Session active',connecting:'Réception du bureau'})[value]||'';find('#wgRemoteTitle').textContent=agent?.name||'';find('#wgRemoteSubtitle').textContent=(agent?workspaceAgents.platformName(agent.platform)+' · ':'')+(terminalMode()?'Terminal distant':filesMode()?'Fichiers':'Bureau distant');if(!session)stage=0;waiting();modeLayout();}
    function enableInput(value){for(const id of ['wgRemoteControl','wgRemoteFullscreen','wgRemoteScale','wgRemoteQuality','wgRemoteKeys','wgRemoteClipboard'])find('#'+id).disabled=!value;drawFilesEnabled(value);}
    function drawFilesEnabled(value){find('#wgFilesRefresh').disabled=!value;}
    function enqueue(event){if(!live()||!session||root.dataset.phase!=='active')return;inputAt=Date.now();if(events.length>=96){finish('Contrôle interrompu : trop d’actions en attente.',true);return;}if(event.type==='move'&&events.at(-1)?.type==='move')events[events.length-1]=event;else if(event.type==='text'&&events.at(-1)?.type==='text'&&events.at(-1).text.length+event.text.length<=500)events[events.length-1].text+=event.text;else events.push(event);if(!inputTimer&&!inputBusy)inputTimer=setTimeout(flush,16);}
    // Direct link: an offer sent through the relay, the agent's answer read back from it, then images and actions go
    // peer to peer over an encrypted WebRTC data channel. Without an answer or once it drops, the relay carries on.
    function closeDirect(){try{peer?.close();}catch{}peer=null;direct=null;pieces='';}
    async function startDirect(current){
      if(peer||typeof RTCPeerConnection!=='function'||!agent?.capabilities?.includes('remote-direct-v1'))return;
      const own=peer=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]}),channel=own.createDataChannel('wg',{ordered:true});
      signal.addEventListener('abort',()=>own.close(),{once:true});
      channel.onopen=()=>{if(peer===own&&session?.id===current){direct=channel;status('Liaison directe établie : image plus fluide, sans passer par le serveur.');}};
      channel.onclose=()=>{if(direct===channel){direct=null;pieces='';if(live()&&session)status('Liaison directe perdue : l’image repasse par le serveur.');}};
      channel.onmessage=({data})=>{
        if(typeof data!=='string'||peer!==own)return;pieces+=data.slice(1);
        if(pieces.length>700000){pieces='';return;}
        if(data[0]!=='e')return;const text=pieces;pieces='';
        try{show(JSON.parse(text));}catch{}
      };
      // The last image that arrived while another was being drawn is drawn right after it, never lost.
      let waiting=null;
      const show=async frame=>{frameAt=Date.now();if(drawing){waiting=frame;return;}await image(frame,current);if(waiting&&peer===own){const next=waiting;waiting=null;show(next);}};
      try{
        await own.setLocalDescription(await own.createOffer());
        await new Promise(resolve=>{if(own.iceGatheringState==='complete')return resolve();const timer=setTimeout(resolve,3000);own.addEventListener('icegatheringstatechange',()=>{if(own.iceGatheringState==='complete'){clearTimeout(timer);resolve();}});});
        if(peer===own&&session?.id===current&&root.dataset.phase==='active')enqueue({type:'rtc-offer',sdp:own.localDescription.sdp});else if(peer===own)closeDirect();
      }catch{if(peer===own)closeDirect();}
    }
    async function flush(){
      clearTimeout(inputTimer);inputTimer=0;
      if(inputBusy||!events.length||!session||!live())return;
      if(direct?.readyState==='open'){const batch=events.splice(0,32);try{direct.send(JSON.stringify(batch));}catch{events.unshift(...batch);direct=null;}if(events.length)inputTimer=setTimeout(flush,0);return;}
      inputRetry=false;inputBusy=true;const owner=++inputRequest,current=session.id,batch=events.splice(0,32),seq=++sequence;
      try{await request('remote/input',{id:current,seq,events:batch},{signal});}
      catch(error){if(live()&&session?.id===current){if([401,403,404].includes(error.status)||Date.now()-lastContact>90000)await finish('La transmission des actions a été interrompue.',true);else{sequence--;events.unshift(...batch);inputRetry=true;status('Transmission suspendue. Reconnexion en cours…');}}}
      finally{if(inputRequest===owner){inputBusy=false;if(live()&&session?.id===current&&events.length)inputTimer=setTimeout(flush,inputRetry?1000:0);}}
    }
    function release(){pressed.clear();if(session&&root.dataset.phase==='active')enqueue({type:'release'});}
    async function finish(message,error=false){
      if(ending)return;ending=true;closeDirect();if(document.fullscreenElement&&root.contains(document.fullscreenElement))document.exitFullscreen().catch(()=>{});const old=session;session=null;events=[];clearTimeout(inputTimer);inputTimer=0;inputBusy=false;inputRequest++;enableInput(false);pressed.clear();
      terminalControls(false);terminalBusy=false;terminalSubmitting=false;const canvas=find('#wgRemoteCanvas');canvas.width=1;canvas.height=1;canvas.hidden=true;find('#wgRemoteWaiting').hidden=false;phase('ready');
      try{if(old)await request('remote/stop',{id:old.id},{signal});}catch{}
      ending=false;if(live()){status(message,error);await refreshAgent(true).catch(()=>{find('#wgRemoteConnect').disabled=true;find('#wgRemotePresence').textContent='○ État indisponible';find('#wgRemotePresence').dataset.online='false';});}
    }
    async function refreshAgent(force=false){
      if(!force&&Date.now()-checking<(session?15000:3500))return;checking=Date.now();
      if(!workspaceAgents.available()){agent=null;find('#wgRemoteAgent').textContent='Aucun agent disponible';find('#wgRemoteHint').textContent='Connecte le site au partage, puis choisis un poste dans la fenêtre Agents.';return;}
      const snapshot=await workspaceAgents.snapshot();if(!live())return;
      const selected=snapshot.selected;
      if(session&&agent?.id!==selected?.id){await finish('Le poste sélectionné a changé. La session a été déconnectée.');return;}
      agent=selected;find('#wgRemoteAgent').textContent=agent?agent.name+' · '+workspaceAgents.platformName(agent.platform):'Aucun poste sélectionné';
      find('#wgRemotePresence').textContent=agent?agent.online?'● Agent connecté':'○ Agent hors ligne':'';find('#wgRemotePresence').dataset.online=String(!!agent?.online);
      const compatible=agent?.capabilities?.includes('remote-consent-v1')&&agent?.capabilities?.includes(filesMode()?'remote-files-v1':terminalMode()?'remote-terminal-v1':'remote-desktop-v1');
      find('#wgRemoteConnect').disabled=!!session||ending||starting||!agent?.online||!compatible||!!window.WolfGuardAccess&&(!WolfGuardAccess.can('remote.'+selectedMode)||!!agent&&!!WolfGuardAccess.canAgent&&!WolfGuardAccess.canAgent(agent.id,'remote.'+selectedMode));
      find('#wgRemoteHint').textContent=!agent?'Choisis le poste dans Agents.':!agent.online?'Démarre l’agent sur le poste.':!compatible?'Mets à jour l’agent depuis Agents.':'';
      modeLayout();
    }
    async function image(frame,current){
      if(drawing||!frame||!Number.isInteger(frame.width)||!Number.isInteger(frame.height)||frame.width<1||frame.height<1||frame.width>8192||frame.height>8192||typeof frame.jpeg!=='string'||frame.jpeg.length>640000)return;
      drawing=true;lastFrame=frame;let bitmap;
      try{const bytes=Uint8Array.from(atob(frame.jpeg),value=>value.charCodeAt(0));bitmap=await createImageBitmap(new Blob([bytes],{type:'image/jpeg'}));if(!live()||session?.id!==current)return;
        const canvas=find('#wgRemoteCanvas');screens=Array.isArray(frame.screens)&&frame.screens.length>1?frame.screens:[];if(screenIndex>=screens.length)screenIndex=0;fullSize={w:bitmap.width,h:bitmap.height};const area=screens.length?screens[screenIndex]:{x:0,y:0,w:bitmap.width,h:bitmap.height};if(canvas.width!==area.w||canvas.height!==area.h){canvas.width=area.w;canvas.height=area.h;}canvas.getContext('2d').drawImage(bitmap,area.x,area.y,area.w,area.h,0,0,area.w,area.h);screenControls();canvas.hidden=false;find('#wgRemoteWaiting').hidden=true;
        phase('active');enableInput(true);if(!lastImage){status('Connexion établie. Clique sur le bureau pour utiliser le clavier et la souris.');if(controlling)canvas.focus({preventScroll:true});}lastImage=Date.now();find('#wgRemoteImageInfo').textContent=area.w+' × '+area.h+' · '+(screens.length?'Écran '+(screenIndex+1)+' sur '+screens.length+' · ':'')+'Reçu à '+new Date().toLocaleTimeString('fr-FR');
      }finally{bitmap?.close();drawing=false;}
    }
    async function poll(){
      if(!live()||polling)return;polling=true;const started=Date.now();
      try{
        if(session)refreshAgent().catch(()=>{});else await refreshAgent();if(!live())return;
        if(session&&!viewBusy){viewBusy=true;const current=session.id;
          try{const result=await request('remote/session?id='+current+(revision>0&&!terminalMode()&&!filesMode()?'&have='+revision:''),undefined,{signal});if(!live()||session?.id!==current)return;lastContact=Date.now();
            if(!['requested','preparing','active'].includes(result.status)){await finish(result.message||'La session est terminée.',['error','denied'].includes(result.status));return;}
            if(filesMode()){phase(result.status);fileControls();if(result.status==='active'&&!filesInitialized){filesInitialized=true;listFiles();}return;}
            if(terminalMode()){phase(result.status);terminalView(result);return;}
            if(result.clipboard)receiveClipboard(result.clipboard);
            if(result.status==='active'&&lastImage)startDirect(current);
            if(result.rtc&&peer&&!peer.remoteDescription)peer.setRemoteDescription({type:'answer',sdp:result.rtc}).catch(()=>closeDirect());
            if(result.status!=='active')phase(result.status);else if(lastImage===0)phase('connecting');
            if(result.frame&&result.revision!==revision){await image(result.frame,current);revision=result.revision;frameAt=Date.now();}
            if(lastImage&&Date.now()-lastImage>10000)status('En attente du prochain écran… La session reste connectée.');
          }finally{viewBusy=false;}
        }
      }catch(error){if(live()){if(session){if([401,403,404].includes(error.status)||Date.now()-lastContact>90000)await finish('Connexion interrompue trop longtemps. Reconnecte la session.',true);else status('Connexion temporairement indisponible. Reconnexion en cours…');}else{find('#wgRemoteConnect').disabled=true;status(error.message,true);}}}
      finally{polling=false;if(live()){clearTimeout(timer);timer=setTimeout(poll,session?Math.max(0,(terminalMode()||filesMode()?500:direct||Date.now()-Math.max(frameAt,inputAt)>5000?1000:250)-(Date.now()-started)):3500);}}
    }
    find('#wgRemoteConnect').onclick=async()=>{
      if(!agent||session||ending||starting)return;starting=true;modeLayout();find('#wgRemoteConnect').disabled=true;status('Envoi de la demande…');
      try{const chosen=(await workspaceAgents.snapshot()).selected;if(chosen?.id!==agent.id)throw new Error('Le poste a changé. Vérifie le poste sélectionné avant de te connecter.');
        const result=await request('remote/start',{agentId:agent.id,...(filesMode()?{mode:'files'}:terminalMode()?{mode:'terminal'}:{})},{signal});if(!live()){request('remote/stop',{id:result.id}).catch(()=>{});return;}
        session={id:result.id,expiresAt:result.expiresAt};if(selectedMode==='desktop'&&WolfGuardCloud.isAdmin?.())WolfGuardCloud.agentRequest('service/usage').then(info=>{const u=info.usage;if(!live()||!u?.configured||u.error)return;const ratio=Math.max(u.requests/u.limits.requests,u.rowsWritten/u.limits.rowsWritten);if(ratio>=.7)appNotify('Quota gratuit du jour déjà utilisé à '+Math.round(ratio*100)+' % : une longue prise en main du bureau peut l’épuiser et couper le service jusqu’à 1 h du matin.',{kind:'warning'});}).catch(()=>{});lastContact=Date.now();filesInitialized=false;filesPath='';terminalSequence=0;terminalBusy=false;terminalFingerprint='';terminalSubmitting=false;terminalControls(false);find('#wgTerminalOutput').replaceChildren();sequence=0;revision=-1;lastImage=0;events=[];controlling=true;find('#wgRemoteControl').setAttribute('aria-pressed','true');find('#wgRemoteControl').textContent='Souris et clavier activés';stage=0;phase('requested');status('');clearTimeout(timer);poll();
      }catch(error){if(live()){status(error.message,true);}}
      finally{starting=false;if(live()){modeLayout();await refreshAgent(true).catch(()=>{find('#wgRemoteConnect').disabled=true;});}}
    };
    find('#wgRemoteDisconnect').onclick=()=>finish('Session déconnectée.');
    for(const mode of ['Desktop','Terminal','Files'])find('#wgRemoteMode'+mode).onclick=()=>{if(session||ending||starting)return;selectedMode=mode==='Terminal'?'terminal':mode==='Files'?'files':'desktop';modeLayout();if(filesMode()&&session)listFiles();refreshAgent(true).catch(error=>status(error.message,true));};
    find('#wgTerminalForm').onsubmit=async event=>{
      event.preventDefault();if(!session||!terminalMode()||root.dataset.phase!=='active'||terminalBusy||terminalSubmitting)return;
      const input=find('#wgTerminalCommand'),command=input.value;if(!command.trim())return;
      const current=session.id,seq=terminalSequence+1;terminalSubmitting=true;terminalControls(true);
      try{await request('remote/terminal/command',{id:current,seq,command},{signal});if(!live()||session?.id!==current)return;terminalSequence=seq;terminalBusy=true;commandHistory.push(command);if(commandHistory.length>50)commandHistory.shift();historyIndex=commandHistory.length;input.value='';status('Commande envoyée au poste.');}
      catch(error){if(live()&&session?.id===current)status(error.message,true);}
      finally{terminalSubmitting=false;if(live()&&session?.id===current)terminalControls(true);}
    };
    find('#wgTerminalCancel').onclick=async()=>{if(!session||!terminalBusy)return;const current=session.id;find('#wgTerminalCancel').disabled=true;try{await request('remote/terminal/cancel',{id:current,seq:terminalSequence},{signal});if(live()&&session?.id===current)status('Interruption de la commande demandée.');}catch(error){if(live())status(error.message,true);}};
    find('#wgTerminalCommand').onkeydown=event=>{if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();find('#wgTerminalForm').requestSubmit();}else if(['ArrowUp','ArrowDown'].includes(event.key)&&!event.currentTarget.value.includes('\n')){event.preventDefault();historyIndex=Math.max(0,Math.min(commandHistory.length,historyIndex+(event.key==='ArrowUp'?-1:1)));event.currentTarget.value=commandHistory[historyIndex]||'';}};
    find('#wgRemoteControl').onclick=()=>{release();controlling=!controlling;find('#wgRemoteControl').setAttribute('aria-pressed',String(controlling));find('#wgRemoteControl').textContent=controlling?'Souris et clavier activés':'Lecture seule';};
    find('#wgRemoteScale').onclick=()=>{const viewport=find('#wgRemoteViewport'),actual=viewport.classList.toggle('remote-actual-size');find('#wgRemoteScale').setAttribute('aria-pressed',String(actual));find('#wgRemoteScale').textContent=actual?'Adapter à la fenêtre':'Taille réelle';};
    // Ctrl+Alt+Suppr cannot be sent: Windows reserves it for the system. Ctrl+Maj+Échap opens the task manager instead.
    find('#wgRemoteKeys').onchange=event=>{const keys=event.target.value.split('+').filter(Boolean);event.target.value='';if(!keys.length)return;for(const key of keys)enqueue({type:'key',key,down:true});for(const key of keys.reverse())enqueue({type:'key',key,down:false});find('#wgRemoteCanvas').focus({preventScroll:true});};
    find('#wgRemoteQuality').onchange=event=>{enqueue({type:'quality',level:event.target.value});status('Qualité de l’image changée : la prochaine image l’applique.');};
    find('#wgRemoteClipboard').onclick=()=>{enqueue({type:'clipboard'});status('Lecture du presse-papiers du poste…');};
    async function receiveClipboard(copied){
      const text=String(copied?.text||'');
      if(!text){status('Le presse-papiers du poste ne contient pas de texte.');return;}
      try{await navigator.clipboard.writeText(text);status('Presse-papiers du poste copié sur cet appareil ('+text.length+' caractère'+(text.length>1?'s':'')+').');}
      catch{modal('Presse-papiers du poste','<p class="muted">Le navigateur refuse la copie automatique : sélectionne le texte puis Ctrl+C.</p><textarea id="wgRemoteClipboardText" rows="8" readonly style="width:100%"></textarea><div class="actions"><button class="secondary" data-wg-click="closeModal()">Fermer</button></div>');const area=document.getElementById('wgRemoteClipboardText');area.value=text;area.select();}
    }
    find('#wgRemoteFullscreen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await find('#wgRemoteSession').requestFullscreen();}catch{status('Le plein écran n’est pas disponible dans ce navigateur.',true);}};
    const canvas=find('#wgRemoteCanvas'),position=event=>{const box=canvas.getBoundingClientRect(),px=Math.max(0,Math.min(1,(event.clientX-box.left)/box.width)),py=Math.max(0,Math.min(1,(event.clientY-box.top)/box.height));if(!screens.length||!fullSize.w)return {x:px,y:py};const area=screens[screenIndex];return {x:Math.max(0,Math.min(1,(area.x+px*area.w)/fullSize.w)),y:Math.max(0,Math.min(1,(area.y+py*area.h)/fullSize.h))};};
    function screenControls(){const bar=find('#wgRemoteScreens');if(!bar)return;bar.hidden=screens.length<2;if(screens.length>1)find('#wgRemoteScreenLabel').textContent='Écran '+(screenIndex+1)+' / '+screens.length;}
    function switchScreen(step){if(screens.length<2)return;screenIndex=(screenIndex+step+screens.length)%screens.length;screenControls();if(lastFrame&&session)image(lastFrame,session.id);}
    const bar=document.createElement('div');bar.id='wgRemoteScreens';bar.className='remote-screens';bar.hidden=true;bar.innerHTML='<button type="button" id="wgRemoteScreenPrev" aria-label="Écran précédent" title="Écran précédent">‹</button><span id="wgRemoteScreenLabel">Écran 1 / 2</span><button type="button" id="wgRemoteScreenNext" aria-label="Écran suivant" title="Écran suivant">›</button>';
    find('#wgRemoteControl').before(bar);find('#wgRemoteScreenPrev').onclick=()=>switchScreen(-1);find('#wgRemoteScreenNext').onclick=()=>switchScreen(1);
    canvas.oncontextmenu=event=>event.preventDefault();
    canvas.onpointerdown=event=>{if(!controlling||event.button>2)return;event.preventDefault();canvas.focus({preventScroll:true});canvas.setPointerCapture(event.pointerId);enqueue({type:'button',...position(event),button:event.button,down:true});};
    canvas.onpointerup=event=>{if(!controlling||event.button>2)return;event.preventDefault();enqueue({type:'button',...position(event),button:event.button,down:false});if(canvas.hasPointerCapture(event.pointerId))canvas.releasePointerCapture(event.pointerId);};
    let moved=0;canvas.onpointermove=event=>{if(!controlling||Date.now()-moved<20)return;moved=Date.now();enqueue({type:'move',...position(event)});};
    canvas.onpointercancel=release;canvas.onblur=release;
    canvas.addEventListener('wheel',event=>{if(!controlling)return;event.preventDefault();enqueue({type:'wheel',...position(event),delta:Math.max(-5,Math.min(5,Math.sign(event.deltaY)||1))});},{passive:false});
    const special=new Set(['Enter','Escape','Tab','Backspace','Delete','Insert','Home','End','PageUp','PageDown','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Control','Alt','Shift','Meta','CapsLock','ContextMenu',...Array.from({length:12},(_,index)=>'F'+(index+1))]);
    canvas.onkeydown=event=>{if(!controlling)return;if(event.ctrlKey&&event.altKey&&event.key==='Escape'){event.preventDefault();event.stopPropagation();release();find('#wgRemoteDisconnect').focus();return;}event.preventDefault();event.stopPropagation();if([...event.key].length===1&&(!event.ctrlKey&&!event.metaKey&&!event.altKey||event.getModifierState('AltGraph'))){if(event.getModifierState('AltGraph'))release();enqueue({type:'text',text:event.key});return;}const key=special.has(event.key)?event.key:/^[a-z]$/i.test(event.key)?'Key'+event.key.toUpperCase():event.code;if(special.has(key)||/^(?:Key[A-Z]|Digit[0-9]|Space|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|Backquote)$/.test(key)){pressed.set(event.code||event.key,key);enqueue({type:'key',key,down:true});}};
    canvas.onkeyup=event=>{if(!controlling)return;event.preventDefault();event.stopPropagation();const physical=event.code||event.key,key=pressed.get(physical);if(key){pressed.delete(physical);enqueue({type:'key',key,down:false});}};
    // Files travel through the Fichiers mode (its own consent on the poste): a file dropped on the desktop says where to go.
    canvas.addEventListener('dragover',event=>{if(session&&event.dataTransfer?.types?.includes('Files'))event.preventDefault();},{signal});
    canvas.addEventListener('drop',event=>{event.preventDefault();if(event.dataTransfer?.files?.length)status('Pour envoyer ce fichier, passe en mode Fichiers et glisse-le dans la liste des dossiers du poste.');},{signal});
    canvas.addEventListener('paste',event=>{if(!controlling||!session)return;const text=event.clipboardData?.getData('text/plain');if(text){event.preventDefault();for(let i=0;i<text.length;i+=500)enqueue({type:'text',text:text.slice(i,i+500)});}},{signal});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)release();else{clearTimeout(timer);poll();}},{signal});
    window.addEventListener('blur',release,{signal});window.addEventListener('pagehide',reset,{signal,once:true});
    modeLayout();
    if(workspaceAgents.available())poll();else await refreshAgent(true);
  }
  return {render,reset,preferMode};
})();
window.remoteDesktopWorkspace=remoteDesktopWorkspace;
