'use strict';

const agentsWorkspace = (() => {
  let generation = 0, timer = 0, current = null, remoteMode = 'desktop', controller = null;
  const actions = [
    {id:'passive', section:'scan-passive', label:'Scan passif', description:'Observer les connexions et les voisins du poste.', capability:'network-scan-v3'},
    {id:'active', section:'scan-active', label:'Scan actif', description:'Identifier les ports et services d’une cible.', capability:'network-scan-v3'},
    {id:'map', section:'scan-map', label:'Cartographie', description:'Explorer les équipements et les liens du réseau.', capability:['network-topology-v1','network-auto-map-v1']},
    {id:'vulnerability', section:'scan-vulnerability', label:'Vulnérabilités', description:'Examiner les contrôles et les risques du poste.', capability:'security-audit-v1'},
    {id:'edr', section:'edr', label:'Protection du poste', description:'Gérer l’antivirus et la quarantaine dans la fiche du poste.', capability:'endpoint-protection-v1', offline:true},
    {id:'desktop', section:'remote', mode:'desktop', label:'Bureau distant', description:'Ouvrir la prise en main du bureau.', capability:'remote-desktop-v1'},
    {id:'terminal', section:'remote', mode:'terminal', label:'Terminal', description:'Ouvrir un terminal sur ce poste.', capability:'remote-terminal-v1'},
    {id:'files', section:'remote', mode:'files', label:'Fichiers', description:'Parcourir et transférer les fichiers du poste.', capability:'remote-files-v1'}
  ];
  function reset() { generation++; clearTimeout(timer); controller?.abort(); current?.closeMenu(); current?.dismissDetails(); current?.dismissTool();  current = null; }
  async function render() {
    if (current?.root.isConnected && current.key === state.vaultKey) return current.renderTool();
    reset();
    controller = new AbortController();
    const signal = controller.signal;
    const token = generation, key = state.vaultKey;
    const root = document.createElement('section');
    root.className = 'agents-workspace';
    $('#content').replaceChildren(root);
    const live = () => token === generation && root.isConnected && isSecurityWorkspace(state.section) && state.vaultKey === key && !$('#app').classList.contains('hidden');
    const find = selector => root.querySelector(selector);
    const can = (right,agent=null) => !window.WolfGuardAccess || WolfGuardAccess.can(right)&&(!agent||!WolfGuardAccess.canAgent||WolfGuardAccess.canAgent(agent.id,right));
    let agents = [], selected = null, query = '', filter = 'all', platform = 'all', protectionFilter = 'all', sort = 'name', descending = false, stale = false, busy = false, selecting = false, protections = new Map(), protectionStale = false, publishedRelease = null, releaseStale = false;
    let menu = null, menuAgentId = null, menuPoint = null, pressTimer = 0, touchStart = null, suppressClick = false;
    const journal={show(){},hide(){},close(){}};
    const protectionControls=WolfGuardAgentProtection.create({signal,can,onRefresh:refresh});
    const maintenance=WolfGuardAgentMaintenance.create({signal,can});
    let detailAgentId = null, detailHTML = '', detailTab = 'overview';
    let revoking = false, revokeError = null;
    const groups=WolfGuardFleetGroups.create();let groupsReady=false,groupsBusy=false,menuPage='main';
    // Protection actions sent to every selected poste; each applies it at its next contact.
    const BULK_FIXES={'enable-protection':'Appliquer la politique de protection','fix-firewall-on':'Activer le pare-feu','fix-smb1':'Désactiver SMBv1','fix-rdp':'Désactiver le RDP','fix-guest':'Désactiver le compte invité','fix-autologon':'Désactiver l’ouverture automatique','fix-cfa-on':'Activer les dossiers protégés','fix-usb-block':'Bloquer les clés USB','fix-usb-allow':'Autoriser les clés USB','quick-scan':'Analyse antivirus rapide','refresh':'Demander un relevé'};
    const checked = new Set();
    let selectionAnchor = '', bulkBusy = false, bulkCancel = false, bulkResults = [], bulkMessage = '';
    const timestamp = value => value ? new Date(value).toLocaleString('fr-FR') : 'Aucun contact';
    const normalized = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
    const columns = [['name','Poste'],['online','Connexion'],['health','Protection du poste'],['alerts','Alertes'],['version','Agent'],['lastSeen','Dernier contact']];
    const mobileTable=matchMedia('(max-width:700px)');
    function tableKeyboard(){root.querySelectorAll('[data-agent-sort]').forEach(button=>{button.tabIndex=mobileTable.matches?-1:0;});find('.agent-record-tabs')?.setAttribute('aria-orientation',mobileTable.matches?'horizontal':'vertical');}
    mobileTable.addEventListener('change',tableKeyboard,{signal});
    root.innerHTML = `<h1 class="agents-visually-hidden">Sécurité des postes</h1>
    <section class="agents-pending" id="agentsPending" aria-label="Postes en attente d’approbation" hidden></section>
    <div class="agents-console">
      <section class="agents-fleet" aria-label="Liste des agents">
        <div id="agentsActiveFilters" class="agents-active-filters" aria-label="Filtres appliqués" hidden></div>
        <div class="agents-group-toolbar"><div class="agents-quick"><div class="agents-search-filter"><label for="agentsSearch">Rechercher</label><div class="agents-search">${settingsIcon('search')}<input id="agentsSearch" type="search" placeholder="Rechercher un poste…"></div></div><details class="agents-filters-menu" id="agentsFiltersMenu"><summary>Filtres</summary><div><div><label for="agentsFilter">Connexion</label><select id="agentsFilter"><option value="all">Toutes les connexions</option><option value="online">Connectés</option><option value="offline">Hors ligne</option></select></div><div><label for="agentsPlatform">Système</label><select id="agentsPlatform"><option value="all">Tous les systèmes</option><option value="win32">Windows</option><option value="linux">Linux</option><option value="darwin">macOS</option></select></div><div><label for="agentsProtection">Protection</label><select id="agentsProtection"><option value="all">Tous les états</option><option value="protected">Protégés</option><option value="attention">À protéger</option><option value="unknown">À confirmer</option><option value="unsupported">Non intégrée</option><option value="alerts">Avec alertes</option></select></div></div></details><div class="agents-filter-actions"><button type="button" id="agentsRefresh" aria-label="Actualiser les agents" title="Actualiser les agents">${settingsIcon('refresh-cw')}</button><button type="button" id="agentsClearFilters" title="Effacer les filtres" aria-label="Effacer les filtres">${settingsIcon('x')}</button></div></div><span class="agents-bar-sep" aria-hidden="true"></span><span id="agentsGroupCount"></span><span class="agents-bar-sep" aria-hidden="true"></span><button type="button" id="agentsGroupCreate">${settingsIcon('folder-plus')}Nouvelle section</button><button type="button" id="agentsGroupsExpand" class="agents-bar-icon" aria-label="Tout déplier" title="Tout déplier"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 6 5 5 5-5"/><path d="m7 13 5 5 5-5"/></svg></button><button type="button" id="agentsGroupsCollapse" class="agents-bar-icon" aria-label="Tout replier" title="Tout replier"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m17 11-5-5-5 5"/><path d="m17 18-5-5-5 5"/></svg></button><div class="agents-heading-actions agents-table-actions"><button type="button" id="agentsThreatSearch">${settingsIcon('search')}Chercher une menace</button><button type="button" id="agentsOverview">${settingsIcon('layout-dashboard')}État du parc</button><button type="button" id="agentsPendingBtn" aria-expanded="false" aria-controls="agentsPending">${settingsIcon('clock')}Postes en attente<span class="agents-pending-count" id="agentsPendingCount" hidden>0</span></button><button type="button" id="agentsManage" class="agents-primary">${settingsIcon('plus')}Ajouter un poste</button></div></div>
        <div class="agents-mobile-sort"><label for="agentsMobileSort">Trier par</label><select id="agentsMobileSort">${columns.map(([field,label])=>'<option value="'+field+'">'+label+'</option>').join('')}</select><button type="button" id="agentsMobileDirection" aria-label="Inverser le sens du tri">↑</button></div>
        <div class="agents-selection-bar"><label class="agents-select-all"><input type="checkbox" id="agentsSelectAll"><span id="agentsSelectionCount" role="status" aria-live="polite">Sélectionner les postes affichés</span></label><div class="agents-selection-actions" id="agentsSelectionActions" hidden><select id="agentsBulkCommand" aria-label="Commande pour les postes sélectionnés"><option value="">Action groupée…</option><option value="update">Mettre à jour les agents</option><option value="uninstall">Désinstaller les agents</option><optgroup label="Corriger">${Object.entries(BULK_FIXES).map(([value,label])=>'<option value="'+value+'">'+label+'</option>').join('')}</optgroup><option value="export">Exporter la sélection en CSV</option></select><button type="button" id="agentsBulkRun" disabled>Appliquer</button><button type="button" id="agentsClearSelection">Effacer</button></div></div>
        <div class="agents-bulk-feedback" id="agentsBulkFeedback" hidden><div><p id="agentsBulkStatus" role="status" aria-live="polite"></p><button type="button" id="agentsBulkCancel" hidden>Arrêter la file</button></div><details id="agentsBulkResults" hidden><summary>Résultats par poste</summary><ul></ul></details></div>
        <div class="agents-table-scroll" tabindex="0" role="region" aria-label="Liste des postes, défilement vertical et horizontal">
          <table class="agents-table"><caption class="agents-visually-hidden">Agents associés et derniers états de protection. Sélectionne un poste pour utiliser ses outils.</caption><thead><tr>${columns.map(([field,label])=>'<th scope="col" data-agent-column="'+field+'" aria-sort="'+(field==='name'?'ascending':'none')+'"><button type="button" data-agent-sort="'+field+'">'+label+'<span class="agents-sort-indicator" aria-hidden="true">'+(field==='name'?'↑':'↕')+'</span></button></th>').join('')}</tr></thead><tbody id="agentsList"><tr><td colspan="${columns.length}">${skeletonHTML('Chargement des agents…',5)}</td></tr></tbody></table>
        </div>
        <footer class="agents-table-footer"><span id="agentsCount">0 poste</span><span class="agents-visually-hidden" id="agentsFleetSummary"></span><span id="agentsStatus" role="status" aria-live="polite">Chargement des agents…</span><span class="agents-check-legend" aria-label="Légende des protections"><span data-check="enabled">✓ Activé</span><span data-check="disabled">! À traiter</span><span data-check="unknown">? À confirmer</span></span><span>Clic : fiche · Clic droit : options · Ctrl/⌘ + clic : sélectionner · Maj : plage.</span></footer>
      </section>
      <div class="agents-main">
        <dialog id="agentToolPanel" class="agents-tool-panel" aria-labelledby="agentToolTitle" aria-describedby="agentToolTarget" hidden><header class="agents-tool-heading"><div><span class="agents-eyebrow" id="agentToolTarget"></span><h2 id="agentToolTitle"></h2></div><button type="button" id="agentToolClose" autofocus>${settingsIcon('x')}Retour aux postes</button></header><div id="agentToolHost"></div></dialog>
      </div>
    </div><dialog id="agentDetailsPanel" class="agents-tool-panel agent-details-panel" aria-labelledby="agentDetailsTitle" aria-describedby="agentDetailsTarget" hidden><header class="agents-tool-heading agent-record-heading"><span class="agent-record-heading-icon" aria-hidden="true">${settingsIcon('monitor')}</span><div><span class="agents-eyebrow">PARC INFORMATIQUE / FICHE DU POSTE</span><span class="agents-visually-hidden" id="agentDetailsTarget"></span><h2 id="agentDetailsTitle"></h2></div><div class="agent-record-heading-actions"><button type="button" id="agentDetailsRefresh">${settingsIcon('refresh-cw')}<span>Actualiser</span></button><button type="button" id="agentDetailsClose" autofocus>${settingsIcon('x')}<span>Retour aux postes</span></button></div></header><div id="agentDetailsBody" class="agent-details-body"></div></dialog>`;
    find('#agentsManage').hidden = !can('agents.pair');
    find('#agentsOverview').onclick = () => fleetOverview.open();
    find('#agentsThreatSearch').hidden=!workspaceModules.allows('edr');find('#agentsThreatSearch').onclick=()=>WolfGuardThreatResponse.openSearch({agents:agents.filter(agent=>!agent.local&&can('edr.manage',agent)),signal});
    find('#agentsManage').onclick = () => openAgentsInterface({onAdded:agent=>{if(!live())return;if(!agents.some(row=>row.id===agent.id))agents.push(agent);draw();openDetails(agent.id);}});

    function protection(agent) {
      const endpoint = protections.get(agent.id);
      const unknown = {health:'unknown', label:'À confirmer', alerts:null, snapshot:null, collectedAt:null};
      if (!can('edr.read') || !workspaceModules.allows('edr')) return {...unknown, label:'Accès non accordé'};
      if (stale || protectionStale || !endpoint?.collectedAt) return endpoint?.protectionOff ? {...unknown, label:'Désactivée'} : unknown;
      const age = Date.now() - endpoint.collectedAt;
      const fresh = agent.online && age >= -300000 && age < AGENT_REPORT_FRESH_MS && (!endpoint.receivedAt || Date.now() - endpoint.receivedAt < AGENT_REPORT_FRESH_MS);
      const labels = {protected:'Protégé', attention:'À protéger', unknown:'À confirmer', unsupported:'Non intégrée'};
      return {health:fresh && labels[endpoint.health] ? endpoint.health : 'unknown', label:endpoint.protectionOff ? 'Désactivée' : fresh ? labels[endpoint.health] || labels.unknown : 'État non confirmé', alerts:Number.isSafeInteger(endpoint.alerts) && endpoint.alerts >= 0 ? endpoint.alerts : null, snapshot:fresh ? endpoint.snapshot : null, last:endpoint.snapshot||null, collectedAt:endpoint.collectedAt};
    }
    function protectionHTML(agent) {
      const status = protection(agent), unavailable = reason(actions.find(action => action.id === 'edr'), agent);
      const labels = {enabled:'Activé',disabled:'Désactivé / à actualiser',passive:'Passif · antivirus tiers',unsupported:'Non intégré',unknown:'À confirmer'};
      return '<div class="agents-protection-summary"><button type="button" class="agents-health" data-agent-security="' + esc(agent.id) + '" data-health="' + status.health + '" title="' + esc(unavailable || 'Voir la protection et les événements de ce poste') + '" ' + (unavailable || selecting ? 'disabled' : '') + '>' + status.label + '</button><span class="agents-provider" title="' + esc(status.snapshot?.provider || (status.collectedAt ? 'Dernier relev\u00e9 : ' + timestamp(status.collectedAt) : 'En attente de relev\u00e9')) + '">' + esc(status.snapshot?.provider || (status.collectedAt ? 'Dernier relevé : ' + timestamp(status.collectedAt) : 'En attente de relevé')) + '</span></div><div class="agents-protection-checks">' + [['antivirus','Antivirus'],['realtime','Temps réel'],['firewall','Pare-feu'],['signatures','Signatures']].map(([field,label]) => {
        const value = Object.hasOwn(labels,status.snapshot?.[field]) ? status.snapshot[field] : 'unknown';
        return '<span data-agent-check="' + field + '" data-check="' + value + '" title="' + label + ' : ' + labels[value] + '" aria-label="' + label + ' : ' + labels[value] + '"><i aria-hidden="true"></i>' + label + '</span>';
      }).join('') + otherChecksHTML(agent,status.snapshot) + '</div>';
    }
    // The four other protection checks of the record, so the list shows all eight.
    function otherChecksHTML(agent,snapshot){
      const checks=evaluateCompliance(snapshot,Date.now(),{lastSeen:agent.lastSeen}).checks;
      return [['engine','Moteur'],['contact','Joignable'],['asr','Anti-ransomware'],['threats','Menaces']].map(([id,label])=>{
        const check=snapshot?checks.find(row=>row.id===id):null,value=check?.status==='pass'?'enabled':check&&check.status!=='unknown'?'disabled':'unknown',text=label+' : '+(check?.detail||'À confirmer');
        return '<span data-agent-check="'+id+'" data-check="'+value+'" title="'+esc(text)+'" aria-label="'+esc(text)+'"><i aria-hidden="true"></i>'+label+'</span>';
      }).join('');
    }
    function updateInfo(agent) {
      const task = WolfGuardAgentUpdates.state(agent.id), current = !stale && !releaseStale && !!publishedRelease && agent.version === publishedRelease.version;
      const reason = stale ? 'Connexion au service à vérifier' : !can('agents.write',agent) || !can('remote.terminal',agent) ? 'Droits Agents et Prise en main en écriture nécessaires' : !publishedRelease || releaseStale ? 'Version publiée indisponible' : !agent.online ? 'Le poste doit être connecté' : (!agent.capabilities?.includes('remote-consent-v1')||!agent.capabilities?.includes('remote-terminal-v1')) ? 'Installer une première fois un agent récent sur ce poste' : !['win32','linux','darwin'].includes(agent.platform) ? 'Système non pris en charge' : '';
      return {task,current,reason,canUpdate:!reason && !current && !task?.running, outdated:!!publishedRelease && !releaseStale && !stale && !!agent.version && agent.version!==publishedRelease.version};
    }
    function updateHTML(agent,{record=false}={}) {
      const info = updateInfo(agent);
      const label = info.task?.running ? 'Mise à jour…' : info.current ? 'À jour' : 'Mettre à jour';
      // Agents update themselves (administrator rights, no one to ask on the poste): nothing to click.
      const selfUpdating = agent.capabilities?.includes('auto-update-v1');
      const message = selfUpdating ? (info.current ? 'Version confirmée par le poste' : info.outdated ? 'Une version plus récente existe : le poste l’installe à son prochain contact.' : 'Version en cours de vérification.') : info.task?.running || info.task?.status === 'failed' && !info.current ? info.task.message : info.current ? 'Version confirmée par le poste' : info.reason || 'Mise à jour automatique dès que le poste est disponible';
      const manual = agent.online && (!agent.capabilities?.includes('remote-consent-v1')||!agent.capabilities?.includes('remote-terminal-v1')) && ['win32','linux','darwin'].includes(agent.platform);
      const file = {win32:'WolfGuard-Agent-Windows.exe',linux:'WolfGuard-Agent-Linux.zip',darwin:'WolfGuard-Agent-macOS.zip'}[agent.platform];
      const control=selfUpdating ? '<span class="agents-update-button agents-update-auto" data-current="' + info.current + '" data-state="' + (info.current ? 'current' : info.outdated ? 'pending' : 'unknown') + '" title="' + esc(message) + '">' + (info.current ? 'À jour' : info.outdated ? 'Mise à jour en attente' : 'Version à vérifier') + '</span>' : manual ? '<a class="agents-update-button" href="downloads/' + file + '" download title="Télécharger l’agent récent à installer sur ce poste">Installer</a>' : '<button type="button" class="agents-update-button" data-agent-install-update="' + esc(agent.id) + '" data-current="' + info.current + '" ' + (!info.canUpdate ? 'disabled' : '') + ' title="' + esc(message) + '">' + label + '</button>';
      const feedback=!message ? '' : '<small class="agents-update-status" data-agent-update-status="' + esc(agent.id) + '" data-state="' + (info.current ? 'completed' : info.task?.status || 'idle') + '" title="' + esc(message) + '" role="status">' + esc(message) + '</small>';
      if(record)return '<div class="agent-record-update" data-update="'+(info.current?'current':info.task?.running?'running':info.task?.status==='failed'?'failed':info.outdated?'available':'unknown')+'"><div><span>Maintenance</span><strong data-current="'+info.current+'">'+(info.current?'Agent à jour':info.task?.running?'Mise à jour en cours':info.outdated?'Mise à jour disponible':'Version à vérifier')+'</strong></div>'+control+'</div>'+(info.task?.running||!info.current&&(info.task?.status==='failed'||info.reason)?feedback:'');
      return '<div class="agents-version-line"><code title="' + esc(agent.version || 'Version non remontée') + '">' + esc(agent.version?.slice(0,8) || 'Non remontée') + '</code>' + control + '</div>' + feedback;
    }
    function contactHTML(value){
      const date=new Date(value);if(!value||!Number.isFinite(date.getTime()))return '<span>Aucun contact</span>';
      const minutes=Math.max(0,Math.floor((Date.now()-date.getTime())/60000));
      const day=minutes<1?'À l’instant':minutes<60?'il y a '+minutes+' min':date.toDateString()===new Date().toDateString()?(minutes<720?'il y a '+Math.floor(minutes/60)+' h':'Aujourd’hui'):date.toLocaleDateString('fr-FR',{day:'2-digit',month:'short'});
      return '<time datetime="'+date.toISOString()+'" title="'+esc(timestamp(value))+'">'+esc(day)+'<small>'+esc(date.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'}))+'</small></time>';
    }
    async function updateAgent(id) {
      const agent = agents.find(item => item.id === id);
      if (!live() || !agent || !updateInfo(agent).canUpdate) return;
      closeMenu();
      try {
        const operation = WolfGuardAgentUpdates.start(agent,{onChange:()=>{ if(live()){ draw(); if(!WolfGuardAgentUpdates.state(id)?.running) refresh(); } }});
        draw(); await operation;
      } catch (error) { if(live())find('#agentsStatus').textContent = error.message; }
      finally { if(live())await refresh(); }
    }
    function filteredAgents() {
      const rows = agents.filter(agent => {
        const status = protection(agent);
        return normalized(agent.name + ' ' + workspaceAgents.platformName(agent.platform) + ' ' + (agent.version || '')).includes(normalized(query))
          && (filter === 'all' || !stale && (filter === 'online' ? agent.online : !agent.online))
          && (platform === 'all' || agent.platform === platform)
          && (protectionFilter === 'all' || (protectionFilter === 'alerts' ? status.alerts > 0 : status.health === protectionFilter));
      });
      const value = agent => sort === 'health' ? protection(agent).label : sort === 'alerts' ? protection(agent).alerts : agent[sort];
      return rows.sort((a,b) => {
        const left = value(a), right = value(b);
        if (left == null || right == null) return left == null && right == null ? a.name.localeCompare(b.name, 'fr') : left == null ? 1 : -1;
        const result = typeof left === 'string' ? left.localeCompare(right, 'fr', {numeric:true, sensitivity:'base'}) : Number(left) - Number(right);
        return (descending ? -result : result) || a.name.localeCompare(b.name, 'fr');
      });
    }

    function reason(action, agent) {
      if (!workspaceModules.allows(action.section) || (action.mode && !can('remote.'+action.mode,agent))) return 'Droit d’accès non accordé';
      if (stale) return 'Connexion au service à vérifier';
      if (action.id !== 'edr' && WolfGuardAgentUpdates.state(agent.id)?.running) return 'Mise à jour de l’agent en cours';
      if (!action.offline && !agent.online) return 'Le poste doit être connecté';
      if (agent.local && !['active','passive'].includes(action.id)) return 'Associe un agent pour utiliser cet outil';
      const capabilities = Array.isArray(action.capability) ? action.capability : [action.capability];
      if(action.mode&&!agent.capabilities?.includes('remote-consent-v1'))return 'Mise à jour nécessaire pour demander l’accord sur le poste';
      if (!capabilities.some(value => agent.capabilities?.includes(value))) return 'Mise à jour de l’agent nécessaire';
      return '';
    }
    const filterControls = {query:'#agentsSearch', filter:'#agentsFilter', platform:'#agentsPlatform', protection:'#agentsProtection'};
    function clearFilters(field = null) {
      if (!field || field === 'query') query = '';
      if (!field || field === 'filter') filter = 'all';
      if (!field || field === 'platform') platform = 'all';
      if (!field || field === 'protection') protectionFilter = 'all';
      find('#agentsSearch').value = query; find('#agentsFilter').value = filter;
      find('#agentsPlatform').value = platform; find('#agentsProtection').value = protectionFilter;
      draw();
    }
    const hasFilters=()=>!!query||filter!=='all'||platform!=='all'||protectionFilter!=='all';
    const displayedRows=()=>groups.buckets(filteredAgents()).flatMap(group=>groups.closed(group.id)?[]:group.rows);
    function groupHeading(group){
      const total=groups.buckets(agents).find(row=>row.id===group.id)?.rows.length||0;
      return '<tr class="agents-group-heading" data-agent-group="'+esc(group.id)+'" tabindex="0" style="--section-color:'+(group.color||'transparent')+'"><td colspan="6"><div><input type="checkbox" data-group-check="'+esc(group.id)+'" aria-label="Sélectionner les postes de la section '+esc(group.name)+'"><button type="button" data-group-toggle="'+esc(group.id)+'" aria-expanded="'+!groups.closed(group.id)+'">'+settingsIcon(groups.closed(group.id)?'chevron-right':'chevron-down')+'<strong>'+esc(group.name)+'</strong><span>'+group.rows.length+(group.rows.length!==total?' / '+total:'')+' poste(s)</span></button>'+'<div class="agents-group-actions">'+(group.id!=='ungrouped'?'<button type="button" data-group-color="'+esc(group.id)+'">Couleur</button><button type="button" data-group-duplicate="'+esc(group.id)+'">Dupliquer</button><button type="button" data-group-rename="'+esc(group.id)+'" aria-label="Renommer la section '+esc(group.name)+'">Renommer</button><button type="button" data-group-remove="'+esc(group.id)+'" aria-label="Supprimer la section '+esc(group.name)+'">'+settingsIcon('x')+'</button>':'')+'</div></div></td></tr>';
    }
    function syncGroups(){
      find('#agentsGroupCreate').disabled=!groupsReady||!groups.canManage()||groupsBusy||bulkBusy;
      find('#agentsGroupCount').textContent=groups.list().length+' section(s)';
      for(const input of root.querySelectorAll('[data-group-check]')){
        const rows=(groups.buckets(filteredAgents()).find(group=>group.id===input.dataset.groupCheck)?.rows||[]).filter(agent=>!agent.local),count=rows.filter(agent=>checked.has(agent.id)).length;
        input.checked=!!rows.length&&count===rows.length;input.indeterminate=count>0&&count<rows.length;input.disabled=!groupsReady||groupsBusy||bulkBusy||!rows.length;
      }
      for(const button of root.querySelectorAll('[data-group-toggle],[data-group-rename],[data-group-remove],[data-group-duplicate],[data-group-color]'))button.disabled=!groupsReady||groupsBusy||bulkBusy||(button.hasAttribute('data-group-toggle')?false:!groups.canManage());
    }
    async function groupChange(action,message='Sections enregistrées.'){
      if(!live()||!groupsReady||groupsBusy||bulkBusy)return;
      groupsBusy=true;closeMenu();syncGroups();
      try{await action();if(live())find('#agentsStatus').textContent=message;}
      catch(error){if(live())find('#agentsStatus').textContent='Modification non enregistrée : '+error.message;}
      finally{groupsBusy=false;if(live())draw();}
    }
    async function newGroup(ids=[]){
      if(!live()||!groupsReady||groupsBusy||bulkBusy)return;
      const name=await appPrompt('Nom de la nouvelle section', '',{title:'Créer une section de postes',confirmLabel:'Créer',placeholder:'Ex. Atelier, Bureau, Serveurs'});
      if(name===null||!live())return;
      await groupChange(()=>groups.add(name,ids),'Section créée'+(ids.length?' avec '+ids.length+' poste(s)':'')+'.');
    }
    async function renameGroup(id){
      const name=await appPrompt('Nouveau nom de la section',groups.name(id),{title:'Renommer la section',confirmLabel:'Renommer'});
      if(name!==null&&live())await groupChange(()=>groups.rename(id,name),'Section renommée.');
    }
    async function colorGroup(id){
      const colors=['#80bfff','#77d6b0','#f5c779','#c7a0ef','#f29ca6'];
      const dialog=document.createElement('dialog');dialog.className='app-dialog';
      dialog.innerHTML='<form method="dialog"><h2>Couleur de la section</h2><p>'+esc(groups.name(id))+'</p><div class="agents-section-colors">'+colors.map(color=>'<button type="button" data-section-color="'+color+'" style="background:'+color+'" aria-label="Couleur '+color+'"></button>').join('')+'</div><label>Couleur personnalisée <input type="color" value="'+(groups.list().find(g=>g.id===id)?.color||colors[0])+'"></label><div class="app-dialog-actions"><button value="cancel">Annuler</button><button value="reset">Sans couleur</button><button value="save" class="primary">Enregistrer</button></div></form>';
      dialog.querySelectorAll('[data-section-color]').forEach(button=>button.onclick=()=>{dialog.querySelector('input').value=button.dataset.sectionColor;});
      dialog.addEventListener('close',()=>{const value=dialog.returnValue,color=dialog.querySelector('input').value;dialog.remove();if(value==='save'||value==='reset')groupChange(()=>groups.color(id,value==='reset'?null:color),'Couleur enregistrée.');},{once:true});
      document.body.append(dialog);dialog.showModal();
    }
    function openSectionMenu(section,event){
      if(!groupsReady||groupsBusy||bulkBusy)return;
      const id=section.dataset.agentGroup,box=section.getBoundingClientRect();
      const members=agents.filter(row=>(groups.groupOf(row.id)||'ungrouped')===id),sectionName=id==='ungrouped'?'« Sans section »':'la section « '+groups.name(id)+' »';
      const entries=[
        ...(protectionTargets(members,false).length?[['protection-off','Désactiver la protection de la section']]:[]),
        ...(protectionTargets(members,true).length?[['protection-on','Activer la protection de la section']]:[]),
        ...(members.some(row=>!bulkReason('uninstall',row))?[['uninstall','Désinstaller les agents de la section']]:[]),
        ...(groups.canManage()&&id!=='ungrouped'?[['rename','Renommer'],['color','Couleur de section'],['remove','Supprimer la section']]:[])];
      if(!entries.length)return;
      closeMenu();
      menu=document.createElement('div');menu.className='context-menu agents-context-menu';menu.setAttribute('role','menu');menu.tabIndex=-1;
      menu.innerHTML=entries.map(([action,label])=>'<button type="button" role="menuitem" data-section-action="'+action+'">'+label+'</button>').join('');
      menu.style.left=Math.max(8,Math.min(event.clientX||box.left+24,innerWidth-260))+'px';menu.style.top=Math.max(8,Math.min(event.clientY||box.bottom,innerHeight-160))+'px';
      menu.onclick=e=>{const action=e.target.closest('[data-section-action]')?.dataset.sectionAction;if(!action)return;closeMenu();if(action==='uninstall'){runBulk('uninstall',members);return;}if(action.startsWith('protection-')){setProtection(members,action==='protection-on',sectionName);return;}({rename:renameGroup,color:colorGroup,remove:removeGroup})[action](id);};
      document.body.append(menu);menu.style.left=Math.max(8,Math.min(event.clientX||box.left+24,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(event.clientY||box.bottom,innerHeight-menu.offsetHeight-8))+'px';menu.querySelector('button').focus();
    }
    async function removeGroup(id){
      if(!await appConfirm('Supprimer la section « '+groups.name(id)+' » ? Ses postes seront remis dans « Sans section » et recevront les droits définis par les groupes d’utilisateurs sur cette section. Aucun agent ne sera supprimé.',{title:'Supprimer cette section',confirmLabel:'Supprimer la section'})||!live())return;
      await groupChange(()=>groups.remove(id),'Section supprimée ; ses postes restent dans le parc.');
    }
    const checkedAgents = () => agents.filter(agent => checked.has(agent.id));
    function bulkReason(command, agent) {
      if(agent.local)return 'Poste local non associé';
      if(command==='export')return '';
      if(stale)return 'Connexion au service à vérifier';
      if(command==='update'){
        const info=updateInfo(agent);
        return info.current?'Agent déjà à jour':info.reason||(!info.canUpdate?'Une mise à jour est déjà en cours':'');
      }
      if(command==='uninstall')return WolfGuardAgentRemoval.reason(agent);
      if(BULK_FIXES[command]){
        if(!can('edr.manage',agent))return 'Droits insuffisants sur ce poste';
        if(command.startsWith('fix-')&&agent.platform!=='win32')return 'Correction réservée à Windows';
        return '';
      }
      return 'Choisis une commande';
    }
    function syncSelection() {
      const rows=filteredAgents().filter(agent=>!agent.local), targets=checkedAgents(), visible=new Set(rows.map(agent=>agent.id));
      const count=rows.filter(agent=>checked.has(agent.id)).length, hidden=targets.filter(agent=>!visible.has(agent.id)).length;
      const all=find('#agentsSelectAll');all.checked=!!rows.length&&count===rows.length;all.indeterminate=count>0&&count<rows.length;all.disabled=bulkBusy||groupsBusy||!rows.length;
      find('#agentsSelectionCount').textContent=targets.length?targets.length+' sélectionné'+(targets.length>1?'s':'')+(hidden?' · '+hidden+' hors filtre':''):'Sélectionner les postes affichés';
      find('#agentsSelectionActions').hidden=!targets.length;
      find('#agentsClearSelection').disabled=bulkBusy;find('#agentsBulkCommand').disabled=bulkBusy;
      root.dataset.bulkSelection=String(!!targets.length);
      for(const option of find('#agentsBulkCommand').options){
        if(!option.value)continue;
        const eligible=targets.filter(agent=>!bulkReason(option.value,agent)).length;
        option.disabled=!eligible;
      }
      const command=find('#agentsBulkCommand').value;
      const eligible=targets.filter(agent=>!bulkReason(command,agent)).length;
      find('#agentsBulkRun').disabled=bulkBusy||groupsBusy||busy||!command||!eligible;
      find('#agentsBulkRun').title=command?eligible+' poste(s) éligible(s) sur '+targets.length:'';
      root.querySelectorAll('[data-agent-row]').forEach(row=>{
        const chosen=checked.has(row.dataset.agentRow),input=row.querySelector('[data-fleet-check]');
        row.dataset.checked=String(chosen);input.checked=chosen;input.disabled=bulkBusy||!!agents.find(agent=>agent.id===row.dataset.agentRow)?.local;
      });
      find('#agentsBulkFeedback').hidden=!bulkMessage;
      find('#agentsBulkStatus').textContent=bulkMessage;
      find('#agentsBulkCancel').hidden=!bulkBusy;find('#agentsBulkCancel').disabled=bulkCancel;
      find('#agentsBulkCancel').textContent=bulkCancel?'Arrêt après ce poste…':'Arrêter la file';
      find('#agentsBulkResults').hidden=!bulkResults.length;
      find('#agentsBulkResults ul').innerHTML=bulkResults.map(result=>'<li data-result="'+result.status+'"><strong>'+esc(result.name)+'</strong><span>'+esc(result.message)+'</span></li>').join('');
      syncGroups();
    }
    function selectRange(id, value, range=false) {
      if(bulkBusy)return;
      const rows=displayedRows().filter(agent=>!agent.local), start=rows.findIndex(agent=>agent.id===selectionAnchor), end=rows.findIndex(agent=>agent.id===id);
      if(end<0)return;
      const targets=range&&start>=0?rows.slice(Math.min(start,end),Math.max(start,end)+1):[rows[end]];
      for(const agent of targets)if(value)checked.add(agent.id);else checked.delete(agent.id);
      selectionAnchor=id;syncSelection();
    }
    function exportSelection(targets) {
      const cell=value=>'"'+String(value??'').replace(/^(\s*[=+@-]|[\t\r\n])/,"'$1").replaceAll('"','""')+'"';
      const lines=[['Poste','Système','Connexion','Version de l’agent','Dernier contact'],...targets.map(agent=>[agent.name,workspaceAgents.platformName(agent.platform),agent.online?'Connecté':'Hors ligne',agent.version||'',agent.lastSeen&&Number.isFinite(new Date(agent.lastSeen).getTime())?new Date(agent.lastSeen).toISOString():''])];
      const url=URL.createObjectURL(new Blob(['\ufeff'+lines.map(row=>row.map(cell).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
      const link=document.createElement('a');link.href=url;link.download='WolfGuard-postes-'+new Date().toISOString().slice(0,10)+'.csv';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
    async function runBulk(commandOverride=null,targetsOverride=null) {
      const command=commandOverride||find('#agentsBulkCommand').value, targets=targetsOverride||checkedAgents();
      if(!live()||bulkBusy||groupsBusy||busy||!targets.length||!['update','uninstall','export',...Object.keys(BULK_FIXES)].includes(command)||!targets.some(agent=>!bulkReason(command,agent)))return;
      if(command==='export'){exportSelection(targets);bulkMessage=targets.length+' poste(s) exporté(s).';bulkResults=[];syncSelection();return;}
      bulkBusy=true;bulkCancel=false;syncSelection();
      const titles={update:'Mettre à jour les agents',uninstall:'Désinstaller les agents',...BULK_FIXES};
      const available=targets.filter(agent=>!bulkReason(command,agent)).length;
      const names=targets.slice(0,8).map(agent=>'• '+agent.name).join('\n')+(targets.length>8?'\n… et '+(targets.length-8)+' autre(s) poste(s).':'');
      const warning=command==='uninstall'?' Les scans, la protection assurée par ces agents et la prise en main s’arrêteront.':'';
      const confirmed=await appConfirm(titles[command]+' sur '+targets.length+' poste(s) sélectionné(s) ?'+warning+'\n'+available+' poste(s) éligible(s) ; les autres seront ignorés.\n\n'+names,{title:titles[command],confirmLabel:'Confirmer pour '+available+' poste(s)',danger:command==='uninstall'});
      if(!live())return;
      if(!confirmed){bulkBusy=false;syncSelection();find('#agentsBulkRun').focus();return;}
      bulkResults=[];
      try{
        for(const target of targets){
          if(!live())return;
          if(bulkCancel)break;
          const agent=agents.find(item=>item.id===target.id), unavailable=agent?bulkReason(command,agent):'Poste devenu inaccessible';
          if(unavailable){bulkResults.push({name:target.name,status:'skip',message:'Ignoré · '+unavailable});syncSelection();continue;}
          bulkMessage='Traitement '+(bulkResults.length+1)+' / '+targets.length+' · '+agent.name;syncSelection();
          try{
            if(command==='update'){
              await WolfGuardAgentUpdates.start(agent,{onChange:value=>{if(live()){bulkMessage=agent.name+' · '+value.message;syncSelection();}}});
              const result=WolfGuardAgentUpdates.state(agent.id);
              if(result?.status!=='completed')throw new Error(result?.message||'Mise à jour non confirmée');
              bulkResults.push({name:agent.name,status:'success',message:'Agent mis à jour'});
            }else if(BULK_FIXES[command]){
              await WolfGuardCloud.agentRequest('edr/command',{agentId:agent.id,action:command},{signal});
              bulkResults.push({name:agent.name,status:'success',message:'Demandé : appliqué au prochain contact du poste'});
            }else if(command==='uninstall'){
              const result=await WolfGuardAgentRemoval.start(agent,{onChange:value=>{if(live()){bulkMessage=agent.name+' · '+value.message;syncSelection();}}});
              if(result?.status!=='launched')throw new Error(result?.message||'Lancement non confirmé');
              bulkResults.push({name:agent.name,status:'success',message:'Désinstallation lancée sur le poste'});
            }
          }catch(error){bulkResults.push({name:agent.name,status:'error',message:error.message});}
          if(live())syncSelection();
        }
      }finally{
        bulkBusy=false;
        if(live()){
          const successes=bulkResults.filter(result=>result.status==='success').length, errors=bulkResults.filter(result=>result.status==='error').length, skipped=bulkResults.filter(result=>result.status==='skip').length;
          bulkMessage=(bulkCancel?'File arrêtée. ':'Traitement terminé. ')+successes+' réussi(s) · '+errors+' erreur(s) · '+skipped+' ignoré(s)'+(bulkCancel?' · '+(targets.length-bulkResults.length)+' non traité(s)':'');
          draw();await refresh();
        }
      }
    }
    function alertsHTML(agent,status){
      const attributes='class="agents-alerts" data-alert="'+(status.alerts>0)+'"',count=status.alerts??'—';
      return !agent.local&&can('edr.read',agent)&&workspaceModules.allows('edr')?'<button type="button" '+attributes+' data-open-agent-journal="'+esc(agent.id)+'" aria-label="Voir le journal de '+esc(agent.name)+'" title="Voir les logs de ce poste">'+count+'</button>':'<span '+attributes+'>'+count+'</span>';
    }
    async function openJournal(id){
      const agent=agents.find(row=>row.id===id);if(!agent||agent.local||!can('edr.read',agent)||!workspaceModules.allows('edr'))return;
      if(await openDetails(id)){journalPane='timeline';selectRecordTab('journal',true);}
    }
    function draw(preserveRows = false) {
      if (!live()) return;
      const online = agents.filter(agent => agent.online).length;
      root.dataset.stale = String(stale);
      const unknown = agents.filter(agent => protection(agent).health === 'unknown').length;
      find('#agentsFleetSummary').textContent = stale ? 'Disponibilité des postes à confirmer' : online + ' connecté' + (online === 1 ? '' : 's') + ' · ' + (agents.length - online) + ' hors ligne · ' + unknown + ' protection' + (unknown === 1 ? '' : 's') + ' à confirmer';
      const rows = filteredAgents();
      root.dataset.empty = String(!rows.length);
      const focusId = document.activeElement?.dataset.fleetAgent, focusedUpdate = document.activeElement?.dataset.agentInstallUpdate, focusedCheck=document.activeElement?.dataset.fleetCheck;
      find('#agentsCount').textContent = rows.length + ' poste' + (rows.length === 1 ? '' : 's') + (rows.length !== agents.length ? ' sur ' + agents.length : '') + (selected&&!rows.some(agent=>agent.id===selected.id)?' · Poste actif (hors filtre)':'');
      const applied = Object.entries({query,filter,platform,protection:protectionFilter}).filter(([field,value]) => field === 'query' ? value : value !== 'all');
      find('#agentsActiveFilters').hidden = !applied.length;
      find('#agentsActiveFilters').innerHTML = applied.map(([field,value]) => {
        const control = find(filterControls[field]), label = field === 'query' ? 'Recherche : ' + value : control.options[control.selectedIndex].text;
        return '<button type="button" data-agent-clear="' + field + '" aria-label="' + esc('Retirer le filtre ' + label) + '"><span>' + esc(label) + '</span>' + settingsIcon('x') + '</button>';
      }).join('');
      find('#agentsProtection').disabled = !can('edr.read') || !workspaceModules.allows('edr');
      find('#agentsClearFilters').disabled = !query && filter === 'all' && platform === 'all' && protectionFilter === 'all';
      if (preserveRows) root.querySelectorAll('[data-agent-row]').forEach(row => {
        const chosen = row.dataset.agentRow === selected?.id;
        row.dataset.selected = String(chosen);
        row.querySelector('[data-fleet-agent]').setAttribute('aria-pressed', String(chosen));
        row.querySelector('.agents-row-selector').textContent = chosen ? '✓' : '';
      });
      else {
        const renderRows=list=>list.map(agent => {
        const status = protection(agent), chosen = agent.id === selected?.id;
        return '<tr draggable="'+(groupsReady&&groups.canManage()&&!bulkBusy)+'" class="agents-fleet-row" data-agent-group-id="'+esc(groups.groupOf(agent.id))+'" data-agent-row="' + esc(agent.id) + '" data-selected="' + chosen + '"><td data-label="Poste"><div class="agents-post-cell"><input type="checkbox" class="agents-row-check" title="Maj + clic : sélectionner une plage" data-fleet-check="' + esc(agent.id) + '" aria-label="' + esc('Sélectionner ' + agent.name) + '" ' + (checked.has(agent.id) ? 'checked ' : '') + (bulkBusy ? 'disabled' : '') + '><button type="button" class="agents-endpoint" title="' + esc(agent.name) + '" data-fleet-agent="' + esc(agent.id) + '" aria-haspopup="dialog" aria-keyshortcuts="Shift+F10" aria-pressed="' + chosen + '" ' + (selecting ? 'disabled' : '') + '><span class="agents-row-selector" aria-hidden="true">' + (chosen ? '✓' : '') + '</span><span class="agents-device-icon" aria-hidden="true">' + settingsIcon('monitor') + '</span><span class="agents-endpoint-name"><strong>' + esc(agent.name) + '</strong><small>' + esc(workspaceAgents.platformName(agent.platform)) + (' · '+esc(groups.name(groups.groupOf(agent.id)))) + '</small></span><span class="agents-row-open" aria-hidden="true">↗</span></button></div></td><td data-label="Connexion"><span class="agents-presence" data-state="' + (stale ? 'unknown' : agent.online ? 'online' : 'offline') + '">' + (stale ? 'À vérifier' : agent.online ? 'Connecté' : 'Hors ligne') + '</span></td><td data-label="Protection">' + protectionHTML(agent) + '</td><td data-label="Alertes">' + alertsHTML(agent,status) + '</td><td data-label="Agent">' + updateHTML(agent) + '</td><td data-label="Dernier contact" class="agents-last-contact">' + contactHTML(agent.lastSeen) + '</td></tr>';
      }).join('');
        find('#agentsList').innerHTML=(agents.length||groups.list().length)&&(!hasFilters()||rows.length)?groups.buckets(rows).filter(group=>!hasFilters()||group.rows.length).map(group=>groupHeading(group)+(groups.closed(group.id)?'':renderRows(group.rows)||(hasFilters()?'':'<tr class="agents-group-empty"><td colspan="6">Aucun poste dans cette section. Utilise le clic droit pour y déplacer des postes.</td></tr>'))).join(''):renderRows(rows)||'<tr><td colspan="6"><div class="agents-empty"><span class="agents-empty-icon" aria-hidden="true">' + settingsIcon('monitor') + '</span><h2>' + (agents.length ? 'Aucun poste pour ces filtres' : 'Aucun agent associé') + '</h2><p>' + (agents.length ? 'Modifie ou efface les filtres pour retrouver tes postes.' : 'Ajoute un agent Windows, Linux ou macOS pour retrouver ce poste et ses actions ici.') + '</p></div></td></tr>';
      }
      root.querySelectorAll('[data-agent-column]').forEach(heading => {
        const active = heading.dataset.agentColumn === sort;
        heading.setAttribute('aria-sort', active ? descending ? 'descending' : 'ascending' : 'none');
        heading.querySelector('.agents-sort-indicator').textContent = active ? descending ? '↓' : '↑' : '↕';
      });
      find('#agentsMobileSort').value=sort;find('#agentsMobileDirection').textContent=descending?'↓':'↑';find('#agentsMobileDirection').setAttribute('aria-label',descending?'Passer au tri croissant':'Passer au tri décroissant');
      tableKeyboard();
      syncSelection();
      if (focusId) find('[data-fleet-agent="' + CSS.escape(focusId) + '"]')?.focus({preventScroll:true});
      if (focusedUpdate) find('[data-agent-install-update="' + CSS.escape(focusedUpdate) + '"]:not(:disabled)')?.focus({preventScroll:true});
      if (focusedCheck) find('[data-fleet-check="' + CSS.escape(focusedCheck) + '"]:not(:disabled)')?.focus({preventScroll:true});
      const agent = selected;
      find('#agentToolTarget').textContent = agent?.name || 'Aucun agent sélectionné';
      renderMenu();
      renderDetails();
    }
    function closeMenu(restore = false) {
      clearTimeout(pressTimer); touchStart = null;
      const id = menuAgentId;
      menu?.remove(); menu = null; menuAgentId = null;
      root.querySelectorAll('[data-context]').forEach(row => row.removeAttribute('data-context'));
      if (restore) find('[data-fleet-agent="' + CSS.escape(id || '') + '"]')?.focus({preventScroll:true});
    }
    function menuTargets(){
      const agent=agents.find(row=>row.id===menuAgentId);
      return agent?(checked.has(agent.id)&&checked.size>1?checkedAgents():[agent]):[];
    }
    function menuButton(id,label,icon,disabled=false,help='',danger=false){
      return '<button type="button" role="menuitem" data-fleet-action="'+esc(id)+'" '+(disabled?'disabled aria-disabled="true"':'')+' '+(danger?'class="agents-menu-danger"':'')+'><span class="agents-menu-icon" aria-hidden="true">'+(['terminal','files'].includes(icon)?workspaceNavigationIcon(icon):settingsIcon(icon))+'</span><span class="agents-menu-copy"><strong>'+esc(label)+'</strong>'+(help?'<small>'+esc(help)+'</small>':'')+'</span></button>';
    }
    function renderMenu() {
      if(!menu||menu.id!=='agentActions')return;
      const agent=agents.find(item=>item.id===menuAgentId),targets=menuTargets();
      if(!live()||!agent||!filteredAgents().some(item=>item.id===agent.id)){closeMenu();return;}
      const focused=menu.contains(document.activeElement),focusedAction=document.activeElement?.dataset.fleetAction,multiple=targets.length>1;
      const title=multiple?targets.length+' postes sélectionnés':agent.name;
      const section=label=>'<div class="agents-menu-section" role="presentation">'+label+'</div>';
      let html='<header class="agents-menu-heading"><span>'+(multiple?'ACTIONS GROUPÉES':'OPTIONS DU POSTE')+'</span><h2>'+esc(title)+'</h2><small>'+(multiple?'Les actions portent sur les postes cochés.':esc(workspaceAgents.platformName(agent.platform))+(' · '+esc(groups.name(groups.groupOf(agent.id)))))+'</small></header>';
      const organizationDisabled=!groupsReady||!groups.canManage()||groupsBusy||bulkBusy;
      if(menuPage==='groups'){
        html+=menuButton('back','Retour aux actions','arrow-left')+section('DÉPLACER VERS');
        for(const group of groups.list())html+=menuButton('group:'+group.id,group.name,'folder',organizationDisabled);
        html+=menuButton('group:ungrouped','Sans section','folder-open',organizationDisabled)+menuButton('new-group','Nouvelle section…','folder-plus',organizationDisabled);
      }else if(menuPage==='tools'){
        html+=menuButton('back','Retour aux actions','arrow-left')+section('OUTILS DU POSTE');
        html+=actions.map(action=>{const unavailable=reason(action,agent);return menuButton(action.id,action.label,['terminal','files'].includes(action.mode)?action.mode:action.id==='desktop'?'monitor':action.id==='edr'?'shield-check':'search',!!unavailable||selecting||bulkBusy,unavailable||'');}).join('');
      }else{
        if(!multiple){
          html+=menuButton('details','Fiche du poste','monitor')+menuButton('journal','Journal et alertes','list',agent.local||!can('edr.read',agent)||!workspaceModules.allows('edr'));
          html+=menuButton('tools','Outils et diagnostics','wrench');
        }
        html+=section('ORGANISATION')+menuButton('groups','Déplacer '+(multiple?'la sélection':'ce poste')+' vers…','folder',organizationDisabled);
        html+=menuButton('select',checked.has(agent.id)?'Retirer ce poste de la sélection':'Ajouter ce poste à la sélection','check-square',bulkBusy||!!agent.local);
        if(checked.size)html+=menuButton('clear','Effacer la sélection','x',bulkBusy);
        const toEnable=protectionTargets(targets,true).length,toDisable=protectionTargets(targets,false).length;
        if(toEnable||toDisable){
          html+=section('PROTECTION');
          if(toDisable)html+=menuButton('protection:off','Désactiver la protection','shield-alert',busy||bulkBusy,multiple?toDisable+' poste(s)':'',true);
          if(toEnable)html+=menuButton('protection:on','Activer la protection','shield-check',busy||bulkBusy,multiple?toEnable+' poste(s)':'');
        }
        html+=section(multiple?'GESTION DES POSTES SÉLECTIONNÉS':'GESTION DU POSTE');
        for(const [command,label,icon] of [['update','Mettre à jour les agents','refresh-cw'],['export','Exporter en CSV','download'],['uninstall','Désinstaller les agents','trash-2']]){
          const eligible=targets.filter(row=>!bulkReason(command,row)).length;
          const help=multiple?eligible+' / '+targets.length+' poste(s) éligible(s)':eligible?'':bulkReason(command,agent);
          html+=menuButton('bulk:'+command,label,icon,!eligible||busy||bulkBusy||groupsBusy,help,command==='uninstall');
        }
      }
      menu.innerHTML=html;menu.setAttribute('aria-label','Options pour '+title);
      const box=menu.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(menuPoint.x,innerWidth-box.width-8))+'px';menu.style.top=Math.max(8,Math.min(menuPoint.y,innerHeight-box.height-8))+'px';
      root.querySelectorAll('[data-agent-row]').forEach(row=>row.toggleAttribute('data-context',row.dataset.agentRow===menuAgentId));
      if(focused)(menu.querySelector('[data-fleet-action="'+CSS.escape(focusedAction||'')+'"]:not(:disabled)')||menu.querySelector('button:not(:disabled)')||menu).focus({preventScroll:true});
    }
    function openMenu(id,point){
      if(!live()||selecting||!agents.some(agent=>agent.id===id))return;
      closeMenu();closeContextMenu();menuAgentId=id;menuPoint=point;menuPage='main';
      menu=document.createElement('div');menu.id='agentActions';menu.className='context-menu agents-context-menu';menu.tabIndex=-1;menu.setAttribute('role','menu');
      menu.onclick=async event=>{
        const button=event.target.closest('[data-fleet-action]');if(!button||button.disabled)return;
        const action=button.dataset.fleetAction,targets=menuTargets(),ids=targets.map(row=>row.id),target=menuAgentId;
        if(['groups','tools','back'].includes(action)){menuPage=action==='back'?'main':action;renderMenu();menu?.querySelector('button:not(:disabled)')?.focus({preventScroll:true});return;}
        if(action==='select'){if(checked.has(target))checked.delete(target);else checked.add(target);syncSelection();renderMenu();return;}
        closeMenu();
        if(action==='clear'){checked.clear();syncSelection();return;}
        if(action==='new-group'){await newGroup(ids);return;}
        if(action.startsWith('group:')){const group=action.slice(6);await groupChange(()=>groups.assign(ids,group),ids.length+' poste(s) déplacé(s) vers '+groups.name(group)+'.');return;}
        if(action.startsWith('bulk:')){await runBulk(action.slice(5),targets);return;}
        if(action.startsWith('protection:')){await setProtection(targets,action==='protection:on',targets.length>1?'la sélection':'« '+targets[0].name+' »');return;}
        if(action==='journal'){openJournal(target);return;}
        runAction(action,target);
      };
      document.body.appendChild(menu);renderMenu();(menu?.querySelector('button:not(:disabled)')||menu)?.focus({preventScroll:true});
    }
    async function runAction(actionId, id) {
      if (actionId === 'details') { await openDetails(id); return; }
      const action = actions.find(item => item.id === actionId), agent = agents.find(item => item.id === id);
      if (!live() || !action || !agent || selecting || bulkBusy || reason(action, agent)) return;
      if(actionId==='edr'){await openDetails(id,'protection');return;}
      if(!await protectionControls.beforeLeave())return;
      dismissDetails();
      closeMenu(); selecting = true; draw();
      try {
        await setSetting('scanAgentId', id);
        if (!live()) return;
        const unavailable = reason(action, agent);
        if (unavailable) throw new Error(unavailable);
        selected = agent;
        if (action.mode) remoteMode = action.mode;
        await openSection(action.section);
      } catch (error) { if (live()) find('#agentsStatus').textContent = error.message; }
      finally { selecting = false; draw(); }
    }
    async function choose(id) {
      const agent = agents.find(item => item.id === id);
      if (!agent || selecting || !live() || selected?.id === id) return;
      // Keep the clicked row available while its selection is being saved.
      selecting = true;
      try { await setSetting('scanAgentId', id); if (live()) { selected = agent; if (state.section !== 'security') await renderTool(true); } }
      catch (error) { if (live()) find('#agentsStatus').textContent = error.message; }
      finally { selecting = false; draw(state.section === 'security'); }
    }
    function dismissDetails(restore = false) {
      const id = detailAgentId, panel = find('#agentDetailsPanel');
      journal.close();protectionControls.close();webScanHistory.unmount();historyAgent=null;detailAgentId = null; detailHTML = '';
      if (panel.open) panel.close();
      panel.hidden = true; find('#agentDetailsBody').replaceChildren();
      if (restore && live()) (find('[data-fleet-agent="' + CSS.escape(id || '') + '"]') || find('#agentsSearch')).focus({preventScroll:true});
    }
    async function openDetails(id,tab=null) {
      if (!live() || !agents.some(agent => agent.id === id)) return false;
      if(detailAgentId&&detailAgentId!==id&&!await protectionControls.beforeLeave())return false;
      if(!live())return false;
      closeMenu();
      if(detailAgentId!==id)detailTab='overview';
      if(detailAgentId!==id)protectionControls.close();
      recoveryView={id:null,keys:null,error:'',loading:false};
      detailAgentId = id;if(tab){if(tab==='timeline'){journalPane='timeline';detailTab='journal';}else detailTab=tab;}renderDetails();
      const panel = find('#agentDetailsPanel'); panel.hidden = false;
      if (!panel.open) panel.showModal();
      find('#agentDetailsClose').focus({preventScroll:true});return true;
    }
    let journalPane='timeline';
    function selectRecordTab(id,focus=false){
      const merged=!find('[data-record-tab="compliance"]')&&!!find('[data-record-tab="protection"]');
      if(id==='compliance'&&merged)id='protection';
      if(id==='timeline'){journalPane='timeline';id='journal';}
      if(!find('[data-record-tab="'+id+'"]'))return;
      detailTab=id;
      if(id==='journal'&&journalPane==='timeline')timelineView.at=0;
      for(const button of find('#agentDetailsBody').querySelectorAll('[data-record-tab]')){const active=button.dataset.recordTab===id;button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1;if(active&&focus)button.focus({preventScroll:true});}
      for(const panel of find('#agentDetailsBody').querySelectorAll('[role="tabpanel"]'))panel.hidden=panel.id!=='agentRecord-'+id&&!(merged&&id==='protection'&&panel.id==='agentRecord-compliance');
      syncJournal();syncProtection();syncHistory();syncSoftware();syncVulns();syncTimeline();syncMaintenance();
    }
    let historyAgent=null;
    function syncHistory(){
      const host=find('[data-agent-history]');
      if(detailTab==='history'&&detailAgentId&&host){if(historyAgent!==detailAgentId||!host.hasChildNodes()){webScanHistory.mount(host,{agentId:detailAgentId});host.dataset.mounted='true';historyAgent=detailAgentId;}}
      else if(historyAgent){webScanHistory.unmount();historyAgent=null;}
    }
    async function openHistory(id){dismissTool();if(await openDetails(id,'history'))selectRecordTab('history',true);}
    function syncProtection(){
      const agent=agents.find(row=>row.id===detailAgentId);
      if(agent&&!agent.local&&can('edr.read',agent)&&workspaceModules.allows('edr')&&['protection','agent','quarantine','webfilter'].includes(detailTab))protectionControls.show(find(detailTab==='quarantine'?'[data-agent-quarantine]':detailTab==='webfilter'?'[data-agent-webfilter]':detailTab==='agent'?'[data-agent-engine]':'[data-agent-protection]'),{agent,endpoint:protections.get(agent.id),stale:stale||protectionStale},detailTab);else protectionControls.hide();
    }
    function syncMaintenance(){
      const agent=agents.find(row=>row.id===detailAgentId);
      if(detailTab==='tools'&&agent&&!agent.local&&can('edr.read',agent)&&workspaceModules.allows('edr'))maintenance.show(find('[data-agent-maint]'),agent);
    }
    function syncJournal(){
      const agent=agents.find(item=>item.id===detailAgentId);
      if(detailTab==='journal'&&journalPane==='journal'&&agent&&!agent.local&&can('edr.read',agent)&&workspaceModules.allows('edr'))journal.show(find('[data-agent-journal]'),agent);else journal.hide();
    }
    // Remediation and activity: the poste record does not only show problems, it lets an administrator fix them.
    const ACTION_NAMES={'av-quick':'Analyse rapide des zones à risque','av-test':'Test de détection (EICAR)','harden':'Protection complète','fix-smb1':'Désactivation de SMBv1','fix-bitlocker':'Activation de BitLocker','fix-cfa-on':'Activation des dossiers protégés','fix-usb-block':'Blocage des clés USB','fix-usb-allow':'Autorisation des clés USB','fix-rdp':'Désactivation du bureau à distance','fix-guest':'Désactivation du compte invité','fix-autologon':'Fin de l’ouverture automatique de session','fix-asr-audit':'Règles anti-ransomware en audit','fix-asr-block':'Règles anti-ransomware en blocage','enable-protection':'Activation du pare-feu','av-update':'Actualisation des signatures','av-install':'Installation du moteur','av-resume':'Reprise de la surveillance','av-pause':'Suspension de la surveillance','av-scan':'Analyse des disques','quick-scan':'Analyse rapide','refresh':'Collecte de l’état','collect-logs':'Journal de l’agent','clean':'Nettoyage du poste'};
    const COMMAND_STATE={queued:'En attente du poste',running:'En cours',completed:'Confirmée',failed:'Échec',expired:'Expirée',cancelled:'Annulée'};
    let activityView={id:null,loading:false,data:null,at:0,error:''};
    const pendingCommand=action=>!!activityView.data?.commands?.some(command=>command.action===action&&['queued','running'].includes(command.status));
    function fixAvailability(check,agent,snapshot){
      const fix=check.fix;if(!fix)return null;
      if(!can('edr.manage',agent))return {disabled:true,why:'Droit « Protection : administrer » nécessaire.'};
      if(!snapshot||!agent.online||stale)return {disabled:true,why:'Le poste doit être connecté avec un relevé récent.'};
      if(fix.needs==='av'&&!snapshot.wolfguardAntivirus?.capable)return {disabled:true,why:'Mets à jour l’agent pour piloter son antivirus.'};
      if(fix.needs==='enforce'&&!snapshot.canEnforce)return {disabled:true,why:'L’agent n’a pas les droits administrateur nécessaires.'};
      if(fix.needs==='remediation'&&!agent.capabilities?.includes('endpoint-remediation-v1'))return {disabled:true,why:'Mets à jour l’agent pour appliquer des corrections.'};
      if(fix.needs==='remediation'&&!snapshot.canEnforce)return {disabled:true,why:'L’agent n’a pas les droits administrateur nécessaires.'};
      if(pendingCommand(fix.action))return {disabled:true,why:'Déjà demandée : le poste l’applique à son prochain contact.',pending:true};
      return {disabled:false,why:''};
    }
    function fixButtonHTML(check,agent,snapshot){
      const availability=fixAvailability(check,agent,snapshot);if(!availability)return '';
      return '<button type="button" class="agent-fix" data-agent-fix="'+esc(check.fix.action)+'" data-fix-label="'+esc(check.label)+'" data-fix-warning="'+esc(check.fix.warning||'')+'" '+(availability.disabled?'disabled':'')+' title="'+esc(availability.why||'Appliquer cette correction sur le poste')+'">'+(availability.pending?'Demandée…':esc(check.fix.label))+'</button>';
    }
    // Maintenance in the tools tab: same confirmation, queue and journal as a compliance fix.
    function cleanHTML(agent,snapshot){
      if(agent.local||agent.platform!=='win32'||!can('edr.manage',agent))return '';
      const state=!agent.capabilities?.includes('endpoint-clean-v1')?{disabled:true,why:'Mets à jour l’agent pour nettoyer ce poste.'}:fixAvailability({fix:{action:'clean',needs:'enforce'}},agent,snapshot);
      const last=activityView.id===agent.id?activityView.data?.commands?.find(command=>command.action==='clean'&&command.result?.message):null;
      return '<section class="agent-record-card"><header><h3><span aria-hidden="true">'+settingsIcon('wrench')+'</span>Entretien</h3></header><div class="agent-details-actions"><button type="button" data-agent-fix="clean" data-fix-label="Nettoyage du poste" data-fix-warning="Les fichiers temporaires de plus d’un jour, le cache des mises à jour et les rapports d’erreurs de plus de sept jours seront supprimés. Documents et corbeille ne sont pas touchés." '+(state.disabled?'disabled':'')+'><i aria-hidden="true">'+settingsIcon('wrench')+'</i><span><strong>Nettoyer le poste</strong><small>'+esc(state.why||last?.result.message||'Fichiers temporaires, cache des mises à jour, rapports d’erreurs.')+'</small></span><span class="agent-record-tool-state">'+(state.pending?'Demandé…':state.disabled?'Indisponible':'Lancer')+'</span></button></div></section>';
    }
    // Anti-ransomware rules: on by default, switched off or on again for one poste from its record.
    const asrWanted=agent=>protections.get(agent.id)?.policy?.asr!==false;
    function asrNoteHTML(agent,snapshot,check){
      const note=!asrWanted(agent)?'Désactivées volontairement sur ce poste.':check.status==='pass'?'':!snapshot?.canEnforce?'Activation demandée, mais l’agent n’a pas les droits administrateur : réinstalle-le en administrateur sur ce poste.':'Activation demandée : le poste l’applique à son prochain contact.';
      return note?'<em>'+esc(note)+'</em>':'';
    }
    function asrSwitchHTML(agent,snapshot){
      if(!can('edr.manage',agent))return '';
      const on=asrWanted(agent);
      return '<button type="button" class="agent-fix" data-asr-toggle="'+(on?'off':'on')+'">'+(on?'Désactiver':'Activer')+'</button>';
    }
    async function toggleAsr(button){
      const agentId=detailAgentId,enabled=button.dataset.asrToggle==='on';
      const confirmed=await appConfirm(enabled?'Activer les règles anti-ransomware (blocage) sur ce poste ?':'Désactiver les règles anti-ransomware sur ce poste ?',{title:'Règles anti-ransomware',confirmLabel:enabled?'Activer':'Désactiver',danger:!enabled});
      if(!confirmed||!live()||detailAgentId!==agentId)return;
      button.disabled=true;
      try{
        await WolfGuardCloud.agentRequest('edr/asr',{agentId,enabled},{signal});
        const row=protections.get(agentId);if(row?.policy)row.policy={...row.policy,asr:enabled};
        appNotify('Règles anti-ransomware '+(enabled?'activées':'désactivées')+' : le poste l’applique à son prochain contact.');
      }catch(error){appNotify('Réglage refusé : '+error.message,{kind:'warning'});}
      if(live())renderDetails();
    }
    // Firewall and WolfGuard engine: one switch each, for this poste only.
    const FUNCTIONS={firewall:'Pare-feu',engine:'Moteur WolfGuard'};
    const functionWanted=(agent,name)=>protections.get(agent.id)?.policy?.[name]!==false;
    function functionHTML(agent,snapshot,check){
      if(snapshot?.platform!=='win32'||!can('edr.manage',agent))return '';
      const on=functionWanted(agent,check.id);
      return '<button type="button" class="agent-fix" data-function-toggle="'+check.id+'" data-function-on="'+(on?'off':'on')+'">'+(on?'Désactiver':'Activer')+'</button>';
    }
    async function toggleFunction(button){
      const agentId=detailAgentId,name=button.dataset.functionToggle,enabled=button.dataset.functionOn==='on',label=FUNCTIONS[name];
      const confirmed=await appConfirm((enabled?'Activer':'Désactiver')+' « '+label+' » sur ce poste ?'+(enabled?'':' Le poste sera moins protégé.'),{title:label,confirmLabel:enabled?'Activer':'Désactiver',danger:!enabled});
      if(!confirmed||!live()||detailAgentId!==agentId)return;
      button.disabled=true;
      try{
        await WolfGuardCloud.agentRequest('edr/function',{agentId,name,enabled},{signal});
        const row=protections.get(agentId);if(row?.policy)row.policy={...row.policy,[name]:enabled};
        appNotify(label+(enabled?' : activation':' : désactivation')+' au prochain contact du poste.');
      }catch(error){appNotify('Réglage refusé : '+error.message,{kind:'warning'});}
      if(live())renderDetails();
    }
    function activityHTML(){
      const view=activityView;
      if(view.error)return '<p class="agent-activity-empty">'+esc(view.error)+'</p>';
      if(!view.data)return '<p class="agent-activity-empty" role="status">Chargement de l’activité…</p>';
      const rows=[...(view.data.events||[]).map(event=>({at:event.occurredAt,title:event.title,detail:event.resource||'',tone:['alert','failed'].includes(event.status)?'bad':['blocked','quarantined','removed','cleaned'].includes(event.status)?'good':'info',badge:({alert:'Alerte',failed:'Échec',blocked:'Bloqué',quarantined:'Mis en quarantaine',removed:'Supprimé',cleaned:'Nettoyé',info:'Info'})[event.status]||'Info'})),
        ...(view.data.commands||[]).map(command=>({at:command.createdAt,title:ACTION_NAMES[command.action]||WolfGuardAgentProtection.actionName(command.action),detail:command.result?.message||'',tone:command.status==='failed'?'bad':command.status==='completed'?'good':'info',badge:COMMAND_STATE[command.status]||command.status}))].sort((a,b)=>b.at-a.at).slice(0,8);
      if(!rows.length)return '<p class="agent-activity-empty">Aucune activité récente pour ce poste.</p>';
      return '<ol class="agent-activity-list">'+rows.map(row=>'<li data-tone="'+row.tone+'"><i aria-hidden="true"></i><div><strong>'+esc(row.title)+'</strong>'+(row.detail?'<small>'+esc(row.detail.slice(0,140))+'</small>':'')+'</div><span class="agent-activity-badge" data-tone="'+row.tone+'">'+esc(row.badge)+'</span><time>'+esc(timestamp(row.at))+'</time></li>').join('')+'</ol>';
    }
    function paintActivity(){const host=find('[data-agent-activity]');if(host)host.innerHTML=activityHTML();}
    async function syncActivity(force=false){
      const agent=agents.find(row=>row.id===detailAgentId);
      if(!agent||agent.local||!can('edr.read',agent)||!workspaceModules.allows('edr'))return;
      if(activityView.id!==agent.id)activityView={id:agent.id,loading:false,data:null,at:0,error:''};
      if(activityView.loading||(!force&&Date.now()-activityView.at<30000)){paintActivity();return;}
      activityView.loading=true;const id=agent.id;
      try{const data=await WolfGuardCloud.agentRequest('edr/events?agentId='+encodeURIComponent(id),undefined,{signal});if(activityView.id===id){activityView.data=data;activityView.error='';}}
      catch(error){if(activityView.id===id&&!signal.aborted)activityView.error='Activité indisponible : '+error.message;}
      finally{if(activityView.id===id){activityView.loading=false;activityView.at=Date.now();}if(live()){paintActivity();if(find('[data-agent-fix]'))renderDetails();}}
    }
    async function requestFix(button){
      const agentId=detailAgentId,action=button.dataset.agentFix,label=button.dataset.fixLabel,warning=button.dataset.fixWarning;
      const confirmed=await appConfirm('Appliquer « '+(ACTION_NAMES[action]||action)+' » sur ce poste ? '+(warning?warning+' ':'')+'L’agent l’exécute à son prochain contact avec WolfGuard et le résultat apparaît dans l’activité.',{title:'Corriger : '+label,confirmLabel:'Appliquer'});
      if(!confirmed||!live()||detailAgentId!==agentId)return;
      button.disabled=true;
      try{await WolfGuardCloud.agentRequest('edr/command',{agentId,action},{signal});appNotify('Correction demandée : le poste l’appliquera à son prochain contact.');}
      catch(error){appNotify('Correction refusée : '+error.message,{kind:'warning'});}
      await syncActivity(true);if(live())renderDetails();
    }
    // Vulnerabilities: installed software matched against the CERT-FR bulletins (computed on the server, cached).
    let vulnView={id:null,loading:false,error:'',data:null,at:0,cachedAt:0};
    const APPLICABILITY={'version-in-range':['Version concernée','bad'],'needs-verification':['À vérifier','warn']};
    const SYSTEM_SOURCE='Système du poste';
    function certfrHTML(){
      // Only the installed system here; the software advisories stay on their lines in the software tab.
      const view=vulnView,data=view.id===detailAgentId?view.data:null,findings=(data?.findings||[]).filter(item=>item.source===SYSTEM_SOURCE);
      const body=view.error?'<p class="agent-software-empty" role="alert">'+esc(view.error)+'</p>'
        :!data?.available?'<p class="agent-software-empty" role="status">'+(view.loading?'Analyse avec les avis du CERT-FR…':data?.reason==='no-software'?'Aucun inventaire reçu pour l’instant : l’analyse commence dès que l’agent l’a envoyé.':'Analyse pas encore disponible.')+'</p>'
        :findings.length?[...findings].sort((a,b)=>(b.applicability==='version-in-range')-(a.applicability==='version-in-range')).map(item=>{const [label,tone]=APPLICABILITY[item.applicability]||APPLICABILITY['needs-verification'];return '<div class="agent-adv-row"><span class="agent-sys-pill" data-tone="'+tone+'">'+label+'</span><details><summary><strong>'+esc(item.title)+'</strong><code>'+esc(item.reference)+'</code> '+exploitHTML(item)+'</summary>'+advisoryHTML(item)+'</details><a class="agent-fix" href="'+esc(item.url)+'" target="_blank" rel="noopener noreferrer">Lire l’avis ↗</a></div>';}).join('')
        :'<p class="agent-software-empty">Aucun avis sur le système dans les bulletins examinés. Cela ne prouve pas qu’il est sans faille.</p>';
      const bad=findings.filter(item=>item.applicability==='version-in-range').length;
      const count=!data?.available?'':'<span class="agent-sys-pill" data-tone="'+(bad?'bad':findings.length?'warn':'ok')+'">'+(bad?bad+' · version concernée':findings.length?findings.length+' à vérifier':'Aucun avis')+'</span>';
      return '<section class="agent-sys-panel agent-certfr"><header><h4>Avis CERT-FR sur ce système</h4>'+count+'<button type="button" class="agent-fix" data-vuln-refresh '+(view.loading?'disabled':'')+'>'+(view.loading?'Analyse…':'Relancer l’analyse')+'</button></header>'+body+'</section>';
    }
    // BitLocker recovery keys are fetched only when asked, and forgotten when the record is reopened.
    let recoveryView={id:null,keys:null,error:'',loading:false};
    function recoveryHTML(agent){
      if(agent.platform!=='win32'||!can('edr.manage',agent))return '';
      const view=recoveryView.id===agent.id?recoveryView:{},keys=view.keys;
      return '<div class="agent-recovery-panel"><button type="button" class="agent-fix" data-recovery-toggle '+(view.loading?'disabled':'')+'>'+(view.loading?'Lecture…':keys?'Masquer la clé':'Afficher la clé de récupération')+'</button>'
        +(view.error?'<p class="agent-software-empty" role="alert">'+esc(view.error)+'</p>'
        :!keys?''
        :keys.length?keys.map((row,index)=>'<div class="agent-adv-row"><span class="agent-sys-pill">'+esc(row.drive||'Disque')+'</span><div><code>'+esc(row.key)+'</code><small>Identifiant '+esc(row.id.slice(1,9))+'</small></div><button type="button" class="agent-fix" data-recovery-copy="'+index+'">Copier</button></div>').join('')
        :'<p class="agent-software-empty">Aucune clé reçue. L’agent l’envoie dans l’heure si le disque est protégé par BitLocker et qu’il a les droits administrateur.</p>')+'</div>';
    }
    async function toggleRecovery(){
      const id=detailAgentId;
      if(recoveryView.id===id&&recoveryView.keys){recoveryView={id,keys:null,error:'',loading:false};renderDetails();return;}
      recoveryView={id,keys:null,error:'',loading:true};renderDetails();
      try{const data=await WolfGuardCloud.agentRequest('edr/recovery?id='+encodeURIComponent(id),undefined,{signal});if(recoveryView.id===id)recoveryView.keys=data.keys;}
      catch(error){if(recoveryView.id===id)recoveryView.error='Clé indisponible : '+error.message;}
      if(recoveryView.id===id)recoveryView.loading=false;
      if(live())renderDetails();
    }
    function paintVulns(){const host=find('[data-agent-certfr]');if(host)host.innerHTML=certfrHTML();paintSoftware();}
    async function syncVulns(force=false){
      const agent=agents.find(row=>row.id===detailAgentId);
      if(!agent||agent.local||!can('edr.read',agent)||!workspaceModules.allows('edr'))return;
      if(vulnView.id!==agent.id)vulnView={id:agent.id,loading:false,error:'',data:null,at:0,cachedAt:0};
      const onTab=['software','updates'].includes(detailTab),inventory=softwareView.id===agent.id?softwareView.data?.collectedAt||0:0;
      if(vulnView.loading)return;
      // Everywhere else the cache is read first (cheap); without a result yet, the analysis runs once so the score has it.
      const full=onTab||vulnView.compute;
      if(!full){if(Date.now()-vulnView.cachedAt<300000)return;}
      else if(!force&&vulnView.data?.available&&!Number.isSafeInteger(vulnView.data.nextOffset)&&vulnView.inventory===inventory&&Date.now()-vulnView.at<300000){paintVulns();return;}
      vulnView.loading=true;if(onTab)paintVulns();const id=agent.id,mark=()=>JSON.stringify(vulnView.data?.findings?.length??vulnView.data?.reason??null),before=mark();
      try{const data=await WolfGuardCloud.agentRequest('edr/vulnerabilities?id='+encodeURIComponent(id)+(full?(force?'&refresh=1':''):'&cached=1'),undefined,{signal});if(vulnView.id===id){if(full||data.available||!vulnView.data?.available)vulnView.data=data;vulnView.compute=!full?data.reason==='not-computed':!onTab&&Number.isSafeInteger(data.nextOffset);vulnView.error='';}}
      catch(error){if(vulnView.id===id&&!signal.aborted){vulnView.compute=false;if(onTab)vulnView.error='Analyse indisponible : '+error.message;else if(!vulnView.data?.available)vulnView.data={available:false,reason:'failed'};}}
      finally{if(vulnView.id===id){vulnView.loading=false;if(onTab){vulnView.at=Date.now();vulnView.inventory=inventory;if(Number.isSafeInteger(vulnView.data?.nextOffset)&&!vulnView.error)setTimeout(()=>{if(live()&&['software','updates'].includes(detailTab)&&vulnView.id===id)syncVulns();},1500);}else{vulnView.cachedAt=Date.now();if(vulnView.compute)setTimeout(()=>{if(live()&&vulnView.id===id&&vulnView.compute)syncVulns();},1500);}}if(live()){if(onTab)paintVulns();if(before!==mark())renderDetails();}}
    }
    // Timeline: alerts, protection and conformity changes, actions asked of the agent, in one list.
    let timelineView={id:null,loading:false,error:'',events:[],commands:[],next:null,filter:'all',loaded:false,selected:new Set(),query:''},timelinePreset='';
    const TIMELINE_FILTERS={all:'Tout',alert:'Alertes',fix:'Corrections',scan:'Analyses',compliance:'Conformité',agent:'Agent'};
    function timelineItems(){
      const view=timelineView;
      const fromEvents=view.events.map(event=>({key:event.key,acknowledged:!!event.acknowledgedAt,provider:event.provider||'',resource:event.resource||'',rule:{provider:event.provider,title:event.title},open:['alert','failed'].includes(event.status)&&!event.acknowledgedAt,at:event.occurredAt,title:event.title,detail:event.detail||event.resource||'',kind:/conformité/i.test(event.provider||'')||/état du poste/i.test(event.provider||'')?'compliance':/agent/i.test(event.provider||'')?'agent':['alert','failed'].includes(event.status)?'alert':['blocked','quarantined','removed','cleaned'].includes(event.status)?'alert':'scan',tone:['alert','failed'].includes(event.status)?'bad':['blocked','quarantined','removed','cleaned'].includes(event.status)?'good':event.severity==='low'||event.severity==='medium'?'warn':'info',badge:['alert','failed'].includes(event.status)&&event.acknowledgedAt?'Acquittée':({alert:'Alerte',failed:'Échec',blocked:'Bloqué',quarantined:'Quarantaine',removed:'Supprimé',cleaned:'Nettoyé',info:'Info'})[event.status]||'Info'}));
      const fromCommands=view.commands.map(command=>({at:command.createdAt,title:ACTION_NAMES[command.action]||WolfGuardAgentProtection.actionName(command.action),detail:command.result?.message||'',kind:['av-scan','quick-scan'].includes(command.action)?'scan':'fix',tone:command.status==='failed'?'bad':command.status==='completed'?'good':'info',badge:COMMAND_STATE[command.status]||command.status}));
      return [...fromEvents,...fromCommands].sort((a,b)=>b.at-a.at);
    }
    function timelineRows(){
      const view=timelineView,query=(view.query||'').toLocaleLowerCase();
      return timelineItems().filter(row=>(view.filter==='all'||row.kind===view.filter)&&(!query||[row.title,row.detail,row.provider,row.resource].some(value=>String(value||'').toLocaleLowerCase().includes(query))));
    }
    function timelineListHTML(rows){
      const view=timelineView,agent=agents.find(row=>row.id===view.id),canManage=can('edr.manage',agent),canAck=can('edr.acknowledge',agent);
      if(!rows.length)return '<p class="agent-activity-empty">'+(view.query?'Aucun événement ne correspond à la recherche.':'Aucun événement pour ce filtre.')+'</p>';
      // One line per event: time, title and a short summary; everything technical opens on click.
      let day='';
      return '<ol class="agent-activity-list agent-timeline-list">'+rows.map(row=>{
        const date=new Date(row.at),label=date.toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long',year:'numeric'}),newDay=label!==day;
        day=label;
        const summary=String(row.detail||row.resource||'').replace(/^(Observation comportementale à examiner, sans verdict de malveillance|État signalé par le relevé de protection du poste)\.\s*/,'').slice(0,160);
        const full=[row.detail,row.resource!==row.detail?row.resource:'',row.provider?'Source : '+row.provider:''].filter(Boolean);
        return '<li data-tone="'+row.tone+'"'+(newDay?' data-day="'+esc(label.charAt(0).toUpperCase()+label.slice(1))+'"':'')+'>'+(row.key&&canManage?'<input type="checkbox" class="agent-row-select" data-timeline-select="'+esc(row.key)+'" '+(view.selected.has(row.key)?'checked':'')+' aria-label="Sélectionner « '+esc(row.title)+' »">':'<span class="agent-row-select"></span>')+'<i aria-hidden="true"></i><time datetime="'+date.toISOString()+'" title="'+esc(timestamp(row.at))+'">'+esc(date.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'}))+'</time>'
          +'<details class="agent-row-detail"><summary><strong>'+esc(row.title)+'</strong><small>'+esc(summary)+'</small></summary>'+full.map(text=>'<p>'+esc(text)+'</p>').join('')+'</details>'
          +(row.badge==='Info'?'<span></span>':'<span class="agent-activity-badge" data-tone="'+(row.tone==='warn'?'info':row.tone)+'">'+esc(row.badge)+'</span>')
          +(row.key&&(canManage||canAck)?'<details class="agent-row-menu"><summary aria-label="Actions sur cet événement">⋯</summary><div>'+(row.key&&!row.acknowledged&&canAck?'<button type="button" data-timeline-ack-one="'+esc(row.key)+'">Acquitter</button>':'')+(canManage?'<button type="button" data-timeline-delete-one="'+esc(row.key)+'">Supprimer cette ligne</button><button type="button" data-timeline-ignore="'+esc(row.key)+'" data-ignore-scope="agent">Ignorer ce type sur ce poste</button><button type="button" data-timeline-ignore="'+esc(row.key)+'" data-ignore-scope="all">Ignorer ce type sur tous les postes</button>':'')+'</div></details>':'')+'</li>';
      }).join('')+'</ol>';
    }
    function timelineHTML(){
      const view=timelineView;
      if(view.error)return '<p class="agent-activity-empty" role="alert">'+esc(view.error)+'</p>';
      if(!view.loaded)return '<p class="agent-activity-empty" role="status">Chargement du journal…</p>';
      const agent=agents.find(row=>row.id===view.id),canManage=can('edr.manage',agent),rows=timelineRows(),openAlerts=rows.filter(row=>row.open&&row.key).length;
      const chosen=rows.filter(row=>row.key&&view.selected.has(row.key)).length;
      return '<div class="agent-timeline-bar"><div class="agent-seg" role="group" aria-label="Filtrer le journal">'+Object.entries(TIMELINE_FILTERS).map(([id,label])=>'<button type="button" data-timeline-filter="'+id+'" aria-pressed="'+(view.filter===id)+'">'+label+'</button>').join('')+'</div>'
        +'<label class="agent-timeline-search"><input type="search" data-timeline-search value="'+esc(view.query||'')+'" placeholder="Rechercher dans le journal…" aria-label="Rechercher dans le journal"></label>'
        +'<div class="agent-timeline-tools">'+(openAlerts&&can('edr.acknowledge',agent)?'<button type="button" class="agent-fix" data-timeline-ack>Acquitter '+openAlerts+' alerte'+(openAlerts>1?'s':'')+'</button>':'')
        +(chosen&&canManage?'<button type="button" class="agent-fix agent-protection-danger" data-timeline-delete>Supprimer la sélection ('+chosen+')</button>':'')
        +'<button type="button" class="agent-fix agent-fix-link" data-timeline-export '+(rows.length?'':'disabled')+'>Exporter '+(chosen?'la sélection':'(CSV)')+'</button></div></div>'
        +'<div data-timeline-list>'+timelineListHTML(rows)+'</div>'
        +rulesHTML()+(view.next?'<p class="agent-timeline-more"><button type="button" class="agent-fix" data-timeline-more '+(view.loading?'disabled':'')+'>'+(view.loading?'Chargement…':'Charger les événements plus anciens')+'</button></p>':'');
    }
    function rulesHTML(){
      const rules=timelineView.rules||[];
      if(!rules.length)return '';
      return '<details class="agent-ignore-rules"><summary>Types d’événements ignorés ('+rules.length+')</summary><p>Ces événements sont considérés comme légitimes : ils ne sont plus remontés ni comptés comme alertes.</p>'+rules.map(rule=>'<div class="agent-ignore-rule"><span><strong>'+esc(rule.title)+'</strong><small>'+esc(rule.provider)+' · '+(rule.scope==='all'?'tous les postes':'ce poste')+' · depuis le '+esc(timestamp(rule.createdAt))+'</small></span>'+(can('edr.manage',agents.find(row=>row.id===timelineView.id))?'<button type="button" class="agent-fix agent-fix-link" data-ignore-remove="'+esc(rule.id)+'">Retirer</button>':'')+'</div>').join('')+'</details>';
    }
    async function ignoreEvent(button){
      const key=button.dataset.timelineIgnore,scope=button.dataset.ignoreScope,row=timelineView.events.find(item=>item.key===key),id=timelineView.id;
      if(!row)return;
      button.closest('details')?.removeAttribute('open');
      if(!await appConfirm('Ne plus remonter « '+row.title+' » '+(scope==='all'?'sur tous les postes':'pour ce poste')+' ? Ce type d’événement est considéré comme légitime : il disparaît de la chronologie et ne compte plus comme alerte. Tu pourras retirer cette règle plus bas.',{title:'Ignorer ce type d’événement',confirmLabel:scope==='all'?'Ignorer sur tous les postes':'Ignorer sur ce poste'})||!live()||id!==detailAgentId)return;
      try{const result=await WolfGuardCloud.agentRequest('edr/ignore',{agentId:id,key,scope},{signal});appNotify('Ce type d’événement est maintenant ignoré'+(result.acknowledged?' ('+result.acknowledged+' alerte'+(result.acknowledged>1?'s':'')+' acquittée'+(result.acknowledged>1?'s':'')+')':'')+'.');}
      catch(error){appNotify('Règle refusée : '+error.message,{kind:'warning'});return;}
      timelineView.at=0;await syncTimeline();refresh();
    }
    async function removeIgnoreRule(button){
      const id=timelineView.id;
      try{await WolfGuardCloud.agentRequest('edr/ignore/remove',{agentId:id,id:button.dataset.ignoreRemove},{signal});appNotify('Règle retirée : ce type d’événement sera de nouveau remonté.');}
      catch(error){appNotify('Retrait impossible : '+error.message,{kind:'warning'});return;}
      timelineView.at=0;await syncTimeline();
    }
    async function deleteTimelineKeys(keys){
      const id=timelineView.id,agent=agents.find(row=>row.id===id);
      if(!keys.length||!can('edr.manage',agent))return;
      if(!await appConfirm('Supprimer '+keys.length+' ligne'+(keys.length>1?'s':'')+' du journal de ce poste ? Cette suppression est définitive.',{title:'Supprimer du journal',confirmLabel:'Supprimer',danger:true})||!live()||id!==detailAgentId)return;
      try{for(let index=0;index<keys.length;index+=100)await WolfGuardCloud.agentRequest('edr/events/delete',{agentId:id,keys:keys.slice(index,index+100)},{signal});}
      catch(error){appNotify('Suppression impossible : '+error.message,{kind:'warning'});return;}
      timelineView.events=timelineView.events.filter(event=>!keys.includes(event.key));for(const key of keys)timelineView.selected.delete(key);
      appNotify(keys.length+' ligne'+(keys.length>1?'s':'')+' supprimée'+(keys.length>1?'s':'')+'.');paintTimeline();refresh();
    }
    async function acknowledgeOne(key){
      const id=timelineView.id;
      try{await WolfGuardCloud.agentRequest('edr/acknowledge',{agentId:id,key},{signal});}catch(error){appNotify('Acquittement impossible : '+error.message,{kind:'warning'});return;}
      const row=timelineView.events.find(event=>event.key===key);if(row)row.acknowledgedAt=Date.now();paintTimeline();refresh();
    }
    root.addEventListener('input',event=>{
      const search=event.target.closest('[data-timeline-search]');if(!search)return;
      timelineView.query=search.value.trim();const host=find('[data-timeline-list]');if(host)host.innerHTML=timelineListHTML(timelineRows());
    });
    root.addEventListener('change',event=>{
      const box=event.target.closest('[data-timeline-select]');if(!box)return;
      if(box.checked)timelineView.selected.add(box.dataset.timelineSelect);else timelineView.selected.delete(box.dataset.timelineSelect);
      const focus=box.dataset.timelineSelect;paintTimeline();find('[data-timeline-select="'+CSS.escape(focus)+'"]')?.focus({preventScroll:true});
    });
    function paintTimeline(){const host=find('[data-agent-timeline]');if(host)host.innerHTML=timelineHTML();}
    async function syncTimeline(more=false){
      const agent=agents.find(row=>row.id===detailAgentId);
      if(!agent||agent.local||detailTab!=='journal'||journalPane!=='timeline'||!can('edr.read',agent)||!workspaceModules.allows('edr'))return;
      if(timelineView.id!==agent.id)timelineView={id:agent.id,loading:false,error:'',events:[],commands:[],next:null,filter:'all',loaded:false,selected:new Set(),query:''};
      if(timelinePreset){timelineView.filter=timelinePreset;timelinePreset='';timelineView.at=0;}
      if(timelineView.loading||(!more&&timelineView.loaded&&Date.now()-(timelineView.at||0)<30000)){paintTimeline();return;}
      timelineView.loading=true;paintTimeline();const id=agent.id,query=more&&timelineView.next?'&beforeAt='+timelineView.next.beforeAt+'&beforeKey='+timelineView.next.beforeKey:'';
      try{const [data,rules]=await Promise.all([WolfGuardCloud.agentRequest('edr/events?agentId='+encodeURIComponent(id)+query,undefined,{signal}),more?Promise.resolve(null):WolfGuardCloud.agentRequest('edr/ignore?agentId='+encodeURIComponent(id),undefined,{signal}).catch(()=>null)]);if(timelineView.id===id){if(rules)timelineView.rules=rules.rules||[];timelineView.events=more?[...new Map([...timelineView.events,...(data.events||[])].map(event=>[event.key||event.id,event])).values()]:(data.events||[]);if(!more)timelineView.commands=data.commands||[];timelineView.next=data.next||null;timelineView.loaded=true;timelineView.error='';timelineView.at=Date.now();}}
      catch(error){if(timelineView.id===id&&!signal.aborted)timelineView.error='Chronologie indisponible : '+error.message;}
      finally{if(timelineView.id===id)timelineView.loading=false;if(live())paintTimeline();}
    }
    async function acknowledgeAlerts(){
      const targets=timelineItems().filter(row=>(timelineView.filter==='all'||row.kind===timelineView.filter)&&row.open&&row.key).slice(0,100),id=timelineView.id;
      if(!targets.length)return;
      if(!await appConfirm('Acquitter '+targets.length+' alerte'+(targets.length>1?'s':'')+' de ce poste ? Elles restent dans la chronologie, mais ne comptent plus comme alertes ouvertes.',{title:'Acquitter les alertes',confirmLabel:'Acquitter'})||!live()||id!==detailAgentId)return;
      let failed=0;
      for(const row of targets){try{await WolfGuardCloud.agentRequest('edr/acknowledge',{agentId:id,key:row.key},{signal});}catch{failed++;}}
      appNotify(failed?failed+' alerte(s) n’ont pas pu être acquittées.':targets.length+' alerte'+(targets.length>1?'s':'')+' acquittée'+(targets.length>1?'s':'')+'.',failed?{kind:'warning'}:undefined);
      timelineView.at=0;await syncTimeline();refresh();
    }
    function exportTimeline(){
      const csv=value=>'"'+String(value??'').replace(/"/g,'""')+'"',agent=agents.find(row=>row.id===detailAgentId);
      const lines=[['Date','Type','Événement','Détail','État'],...timelineRows().filter(row=>!timelineView.selected.size||(row.key&&timelineView.selected.has(row.key))).map(row=>[new Date(row.at).toISOString(),TIMELINE_FILTERS[row.kind]||row.kind,row.title,row.detail,row.badge])].map(line=>line.map(csv).join(';')).join('\r\n');
      const url=URL.createObjectURL(new Blob(['\ufeff'+lines],{type:'text/csv;charset=utf-8'})),link=document.createElement('a');
      link.href=url;link.download='WolfGuard-chronologie-'+(agent?.name||'poste').replace(/[^A-Za-z0-9_-]+/g,'-')+'-'+new Date().toISOString().slice(0,10)+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
    }
    // Memory and disks as plain bars: used in the summary and in the details.
    const GIB=value=>(value/1073741824).toFixed(value>=10737418240?0:1)+' Go';
    function resourcesHTML(inventory){
      const drives=(inventory?.drives||[]).filter(row=>row.size>0).map(row=>{const used=Math.round((row.size-row.free)/row.size*100);return '<div class="agent-resource-drive"><span>Disque '+esc(row.name)+'</span><i class="agent-resource-bar" data-level="'+(used>=95?'bad':used>=90?'warn':'good')+'"><b style="width:'+used+'%"></b></i><small>'+GIB(row.free)+' libres sur '+GIB(row.size)+'</small></div>';}).join('');
      const boot=inventory?.bootTime&&Number.isFinite(Date.parse(inventory.bootTime))?Date.parse(inventory.bootTime):0,days=boot?Math.floor((Date.now()-boot)/86400000):null;
      return '<div class="agent-resources-block"><div class="agent-resource-line"><span>Allumé depuis</span><b>'+(days===null?'Non renseigné':days<1?'aujourd’hui':days+' jour'+(days>1?'s':''))+'</b></div>'+drives+'</div>';
    }
    // Poste information only: identity, network, hardware, agent. No security content here.
    function infoCards(agent,snapshot,endpoint,fields){
      const inv=snapshot?.inventory,boot=inv?.bootTime&&Number.isFinite(Date.parse(inv.bootTime))?timestamp(Date.parse(inv.bootTime)):null;
      const card=(title,body,extra='')=>'<section class="agent-record-card agent-info-card'+extra+'"><header><h3>'+title+'</h3></header>'+body+'</section>';
      const adapters=(inv?.adapters||[]).map(row=>[row.name||'Carte réseau',[row.mac,row.speed].filter(Boolean).join(' · ')||null]);
      // Graphics cards, memory modules, physical disks and battery. AdapterRAM overflows at 4 Go on Windows: it is not shown then.
      const gpus=(inv?.gpus||[]).map(row=>[(inv.gpus.length>1?'Carte graphique':'Carte graphique'),[row.name,row.memoryBytes&&row.memoryBytes<4290000000?GIB(row.memoryBytes):'',row.driver?'pilote '+row.driver:''].filter(Boolean).join(' · ')]);
      const modules=inv?.memoryModules||[],moduleTotal=modules.reduce((sum,row)=>sum+row.capacity,0),speed=Math.max(0,...modules.map(row=>row.speed)),same=modules.length>0&&modules.every(row=>row.capacity===modules[0].capacity);
      const memory=modules.length?(same&&modules.length>1?modules.length+' × '+GIB(modules[0].capacity):GIB(moduleTotal))+(speed?' · '+speed+' MHz':'')+(inv.memorySlots?' · '+modules.length+' / '+inv.memorySlots+' emplacements':''):(inv?.memoryBytes?GIB(inv.memoryBytes):null);
      const health={Healthy:'en bonne santé',Warning:'à surveiller',Unhealthy:'défaillant'},disks=(inv?.physicalDisks||[]).map(row=>['Disque physique',[row.name,row.kind&&row.kind!=='Unspecified'?row.kind:'',row.size?GIB(row.size):'',health[row.health]||row.health,row.wear>=0?'usure '+row.wear+' %':'',row.temperature>0?row.temperature+' °C':''].filter(Boolean).join(' · ')]);
      // The BIOS date is close to the build date of the machine: a fair estimate of its age.
      const age=inv?.biosDate&&Number.isFinite(Date.parse(inv.biosDate))?Math.floor((Date.now()-Date.parse(inv.biosDate))/31557600000):null;
      // Load and temperature at the last report.
      const monitor=snapshot?.systemMonitor;
      const firmware=[inv?.firmware,inv?.biosVersion?'version '+inv.biosVersion:'',inv?.biosDate].filter(Boolean).join(' · ')||null;
      const cards=[
        card('Identité',fields([['Nom du poste',inv?.hostname||agent.name],['Système',[inv?.os||workspaceAgents.platformName(agent.platform),inv?.osVersion].filter(Boolean).join(' · ')],['Architecture',inv?.architecture],['Utilisateur connecté',inv?.username||'Aucune session interactive'],['Domaine',inv?.domain?inv.domain+(inv.domainJoined?' (domaine)':' (groupe de travail)'):null],['Section',groups.name(groups.groupOf(agent.id))],['Dernier démarrage',boot],['Installé le',inv?.installDate?new Date(inv.installDate).toLocaleDateString('fr-FR'):null],['Fuseau horaire',timeZoneLabel(inv?.timeZone)]]),' agent-record-general'),
        card('Réseau',fields([['Adresse IP publique',snapshot?.publicIp||null],['Adresses IP privées',(inv?.addresses||[]).join(' · ')||null],['Passerelle',inv?.gateway||null],['Serveurs DNS',(inv?.dnsServers||[]).join(' · ')||null],...adapters])),
        card('Matériel',fields([['Fabricant / modèle',[inv?.manufacturer,inv?.model].filter(Boolean).join(' ')],['Type',inv?.chassis||null],['Carte mère',inv?.boardModel||null],['Firmware',firmware],['Numéro de série',inv?.serialNumber||null],['Processeur',[inv?.cpu,monitor&&monitor.cpuLoad>=0?monitor.cpuLoad+' % de charge':''].filter(Boolean).join(' · ')||null],['Cœurs logiques',inv?.logicalProcessors||null],...gpus,['Mémoire',[memory,monitor&&monitor.memoryUsed>=0?monitor.memoryUsed+' % utilisée':''].filter(Boolean).join(' · ')||null],['Température',monitor&&monitor.temperature>0?monitor.temperature+' °C':null],...disks,...(inv?.battery?[['Batterie',inv.battery.percent+' % · '+inv.battery.status+(inv.battery.health>=0?' · capacité '+inv.battery.health+' % de l’origine':'')]]:[]),['Âge estimé',age===null?null:age<1?'Moins d’un an':age+' an'+(age>1?'s':'')+' (date du BIOS)']])+resourcesHTML(inv)),
        card('Agent',fields([['Version installée',agent.version?agent.version.slice(0,12):null,'version'],['Mises à jour',agent.capabilities?.includes('auto-update-v1')?'Automatiques':'Manuelles'],['Dernier contact',timestamp(agent.lastSeen)],['Dernier relevé',timestamp(endpoint?.collectedAt)],['Identifiant',agent.id.slice(0,12)+'…']])+updateHTML(agent,{record:true}),' agent-record-maintenance')

      ];
      const weight=html=>(html.match(/<dt/g)||[]).length+(html.match(/agent-resource-drive/g)||[]).length*2+2,columns=[[],[]],heights=[0,0];
      for(const html of cards.filter(Boolean)){const side=heights[0]<=heights[1]?0:1;columns[side].push(html);heights[side]+=weight(html);}
      return '<div class="agent-info-grid">'+columns.map(list=>'<div class="agent-info-col">'+list.join('')+'</div>').join('')+'</div>';
    }
    // Windows reports its own zone ids ("Romance Standard Time"); show them as a place, a name and the UTC offset.
    const WINDOWS_ZONES={'Romance Standard Time':'Europe/Paris','W. Europe Standard Time':'Europe/Berlin','Central Europe Standard Time':'Europe/Budapest','Central European Standard Time':'Europe/Warsaw','GMT Standard Time':'Europe/London','Greenwich Standard Time':'Atlantic/Reykjavik','E. Europe Standard Time':'Europe/Chisinau','FLE Standard Time':'Europe/Kyiv','GTB Standard Time':'Europe/Bucharest','Russian Standard Time':'Europe/Moscow','Turkey Standard Time':'Europe/Istanbul','Israel Standard Time':'Asia/Jerusalem','Egypt Standard Time':'Africa/Cairo','South Africa Standard Time':'Africa/Johannesburg','W. Central Africa Standard Time':'Africa/Lagos','Morocco Standard Time':'Africa/Casablanca','E. Africa Standard Time':'Africa/Nairobi','Arab Standard Time':'Asia/Riyadh','Arabian Standard Time':'Asia/Dubai','Iran Standard Time':'Asia/Tehran','India Standard Time':'Asia/Kolkata','Pakistan Standard Time':'Asia/Karachi','Bangladesh Standard Time':'Asia/Dhaka','SE Asia Standard Time':'Asia/Bangkok','China Standard Time':'Asia/Shanghai','Singapore Standard Time':'Asia/Singapore','Taipei Standard Time':'Asia/Taipei','Tokyo Standard Time':'Asia/Tokyo','Korea Standard Time':'Asia/Seoul','AUS Eastern Standard Time':'Australia/Sydney','E. Australia Standard Time':'Australia/Brisbane','Cen. Australia Standard Time':'Australia/Adelaide','W. Australia Standard Time':'Australia/Perth','New Zealand Standard Time':'Pacific/Auckland','Hawaiian Standard Time':'Pacific/Honolulu','Alaskan Standard Time':'America/Anchorage','Pacific Standard Time':'America/Los_Angeles','Mountain Standard Time':'America/Denver','US Mountain Standard Time':'America/Phoenix','Central Standard Time':'America/Chicago','Eastern Standard Time':'America/New_York','Atlantic Standard Time':'America/Halifax','Newfoundland Standard Time':'America/St_Johns','Canada Central Standard Time':'America/Regina','Central America Standard Time':'America/Guatemala','Mexico Standard Time':'America/Mexico_City','SA Pacific Standard Time':'America/Bogota','SA Western Standard Time':'America/La_Paz','E. South America Standard Time':'America/Sao_Paulo','Argentina Standard Time':'America/Argentina/Buenos_Aires','Pacific SA Standard Time':'America/Santiago','Venezuela Standard Time':'America/Caracas','UTC':'UTC','Azores Standard Time':'Atlantic/Azores','Cape Verde Standard Time':'Atlantic/Cape_Verde','Romance Daylight Time':'Europe/Paris'};
    function timeZoneLabel(value){
      if(!value)return null;const zone=WINDOWS_ZONES[value]||value;
      try{
        const at=new Date(),part=(options)=>new Intl.DateTimeFormat('fr-FR',{timeZone:zone,...options}).formatToParts(at).find(item=>item.type==='timeZoneName')?.value||'';
        const offset=part({timeZoneName:'shortOffset'}).replace('UTC','UTC').replace('GMT','UTC')||'UTC',name=part({timeZoneName:'longGeneric'}),city=zone==='UTC'?'':zone.split('/').pop().replace(/_/g,' ');
        const label=[city,name&&name.toLocaleLowerCase()!==city.toLocaleLowerCase()?name:''].filter(Boolean).join(' · ');
        return (label?label+' ':'')+'('+(offset==='UTC'?'UTC':offset)+')';
      }catch{return value;}
    }
    // Compliance tab: score, then each check with its explanation and the advice to fix it.
    const CHECK_ICON={pass:'✓',warn:'!',fail:'✕',unknown:'?'},GRADE_LABEL={good:'Conforme',fair:'À améliorer',poor:'Non conforme',unknown:'Non évaluable'};
    function complianceHTML(compliance,agent,snapshot,edrAllowed,extra=''){
      const groupsHTML=COMPLIANCE_GROUPS.map(([id,label])=>{
        const rows=compliance.checks.filter(check=>check.group===id);if(!rows.length)return '';
        return '<section class="agent-compliance-group"><h4>'+esc(label)+'<small>'+rows.filter(row=>row.status==='pass').length+' / '+rows.length+'</small></h4>'+rows.map(check=>'<div class="agent-compliance-check" data-status="'+check.status+'" data-check-id="'+check.id+'"><span class="agent-compliance-mark" aria-hidden="true">'+CHECK_ICON[check.status]+'</span><div><strong>'+esc(check.label)+'</strong><small>'+esc(check.detail)+'</small>'+(check.advice&&check.status!=='pass'?'<em>'+esc(check.advice)+'</em>':'')+(check.id==='asr'&&check.status!=='unknown'?asrNoteHTML(agent,snapshot,check):FUNCTIONS[check.id]&&!functionWanted(agent,check.id)?'<em>Désactivé volontairement sur ce poste.</em>':check.fix&&fixAvailability(check,agent,snapshot)?.disabled?'<em>'+esc(fixAvailability(check,agent,snapshot).why)+'</em>':'')+'</div><span class="agent-compliance-state">'+({pass:'Conforme',warn:'À surveiller',fail:'Non conforme',unknown:'Non confirmé'})[check.status]+(check.fix&&(!FUNCTIONS[check.id]||functionWanted(agent,check.id))?fixButtonHTML(check,agent,snapshot):'')+(FUNCTIONS[check.id]?functionHTML(agent,snapshot,check):'')+(check.id==='asr'&&check.status!=='unknown'?asrSwitchHTML(agent,snapshot):'')+'</span>'+(check.id==='diskEncryption'&&!agent.local?recoveryHTML(agent):'')+'</div>').join('')+(id==='protection'&&edrAllowed&&!agent.local?'<div data-agent-protection></div>':'')+'</section>';
      }).join('');
      const collected=protections.get(agent.id)?.collectedAt;
      return '<div class="agent-record-page-heading"><h3>Protection du poste</h3><span class="agent-record-report-time">'+settingsIcon('clock')+'<span>'+esc(snapshot&&collected?'Relevé du '+timestamp(collected):'Aucun relevé récent')+'</span></span></div>'
        +'<section class="agent-compliance-summary" data-grade="'+compliance.grade+'"><div class="agent-compliance-ring" style="--score:'+(compliance.score??0)+'%" role="img" aria-label="Score de conformité '+(compliance.score===null?'indisponible':compliance.score+' sur 100')+'"><strong>'+(compliance.score===null?'—':compliance.score)+'</strong><small>/ 100</small></div><div class="agent-compliance-verdict"><strong>'+GRADE_LABEL[compliance.grade]+'</strong><p>'+(compliance.score===null?'Le poste n’a remonté aucune information exploitable pour le moment.':'Profil '+compliance.profileLabel+' · '+compliance.checked+' contrôle'+(compliance.checked>1?'s':'')+' évalué'+(compliance.checked>1?'s':'')+' sur '+compliance.total+(compliance.counts.unknown?' · '+compliance.counts.unknown+' non confirmé'+(compliance.counts.unknown>1?'s':'')+' par l’agent':'')+'.')+'</p><div class="agent-compliance-counts"><span data-status="pass">'+compliance.counts.pass+' conforme'+(compliance.counts.pass>1?'s':'')+'</span><span data-status="warn">'+compliance.counts.warn+' à surveiller</span><span data-status="fail">'+compliance.counts.fail+' non conforme'+(compliance.counts.fail>1?'s':'')+'</span></div></div>'+'</section>'
        +extra+'<div class="agent-compliance-groups">'+groupsHTML+'</div>';
    }
    // The system and its updates, with the CERT-FR advisories below; the fix buttons stay in the protection tab.
    function updatesHTML(agent,snapshot,compliance){
      const inventory=snapshot?.inventory,posture=snapshot?.posture,tiles=[];
      const find=id=>compliance.checks.find(check=>check.id===id);
      const tile=(status,label,value,detail)=>tiles.push({status,html:'<div class="agent-sys-card" data-status="'+status+'"><h4>'+label+'</h4><b>'+esc(value)+'</b><small>'+esc(detail)+'</small></div>'});
      // Only the Windows agent counts pending updates.
      if(agent.platform==='win32'){const pending=posture?.pendingUpdates,known=Number.isSafeInteger(pending)&&pending>=0;tile(known?(pending?'warn':'pass'):'unknown','En attente',known?String(pending):'—',known?(pending>1?'mises à jour à installer':'mise à jour à installer'):'Non confirmé par le poste.');}
      const updates=find('updates');
      if(updates)tile(updates.status,'Dernière installée',updates.status==='unknown'?'—':Math.max(0,Math.floor((Date.now()-posture.lastUpdateAt)/86400000))+' j',updates.detail);
      const auto=find('autoUpdates');
      if(auto)tile(auto.status,'Automatiques',auto.status==='unknown'?'—':auto.status==='pass'?'Actives':'Coupées',auto.detail);
      const reboot=find('pendingReboot');
      if(reboot)tile(reboot.status,'Redémarrage requis',reboot.status==='unknown'?'—':reboot.status==='pass'?'Non':'Oui',reboot.detail);
      const uptime=find('uptime');
      if(uptime){const days=Math.max(0,Math.floor((Date.now()-Date.parse(inventory.bootTime))/86400000));tile(uptime.status,'Allumé depuis',days?days+' j':'< 1 j',uptime.detail);}
      const [tone,verdict]=tiles.some(item=>item.status==='fail')?['bad','Mises à jour à faire']:tiles.some(item=>item.status==='warn')?['warn','À surveiller']:tiles.some(item=>item.status==='pass')?['ok','Système à jour']:['info','État non confirmé'];
      return '<div class="agent-updates"><section class="agent-sys-panel agent-sys-hero"><span class="agent-sys-logo" aria-hidden="true">'+settingsIcon('monitor')+'</span><div><strong>'+esc(inventory?.os||workspaceAgents.platformName(agent.platform))+'</strong><small>'+esc(inventory?.osVersion?'Version '+inventory.osVersion:'Version non remontée')+'</small></div><span class="agent-sys-pill" data-tone="'+tone+'">'+verdict+'</span></section><div class="agent-sys-tiles">'+tiles.map(item=>item.html).join('')+'</div></div>';
    }
    // Software tab: loaded on demand (the list is stored apart from the protection report) and filtered locally.
    let softwareView={id:null,loading:false,error:'',data:null,query:'',at:0,onlyRisk:false};
    // One advisory, as shown under the software it concerns.
    function advisoryHTML(item){
      const [label,tone]=APPLICABILITY[item.applicability]||['À vérifier','warn'];
      return '<div class="agent-vuln-body agent-vuln-item"><div class="agent-vuln-itemhead"><span class="agent-vuln-kind">'+(item.kind==='alerte'?'Alerte':'Avis')+'</span><strong>'+esc(item.title)+'</strong><span class="agent-activity-badge" data-tone="'+(tone==='bad'?'bad':'info')+'">'+label+'</span>'+exploitHTML(item)+'</div><dl><div><dt>Référence</dt><dd><a href="'+esc(item.url)+'" target="_blank" rel="noopener noreferrer">'+esc(item.reference)+'</a></dd></div>'
        +((item.cves||[]).length?'<div><dt>CVE</dt><dd>'+item.cves.slice(0,8).map(cve=>'<code>'+esc(cve)+'</code>').join(' ')+((item.cves||[]).length>8?' …':'')+'</dd></div>':'')
        +((item.affected||[]).length?'<div><dt>Versions concernées</dt><dd>'+item.affected.slice(0,4).map(esc).join(' · ')+'</dd></div>':'')
        +((item.risks||[]).length?'<div><dt>Risques</dt><dd>'+item.risks.slice(0,4).map(esc).join(' · ')+'</dd></div>':'')+'</dl>'
        +(item.solution?'<p class="agent-vuln-solution"><b>Correctif.</b> '+esc(item.solution.slice(0,600))+'</p>':'')+'</div>';
    }
    function softwareFindings(row,findings){
      const name=normalized(row.name),version=normalized(row.version||'');
      return findings.filter(item=>{const product=normalized(item.product||'');return product&&(name===product||name.startsWith(product+' ')||product.startsWith(name+' '))&&(!item.version||!version||normalized(item.version)===version);});
    }
    // Updates the program through winget, by its name; the answer of the poste is shown next to the button.
    let fixView={id:null,name:'',busy:false,text:''};
    function fixHTML(row){
      const agent=agents.find(item=>item.id===detailAgentId);if(!agent?.capabilities?.includes('endpoint-network-v1')||agent.platform!=='win32'||!can('edr.manage',agent))return '';
      const mine=fixView.id===agent.id&&fixView.name===row.name;
      return '<p class="agent-software-foot"><button type="button" class="agent-fix" data-software-fix="'+esc(row.name)+'" '+(fixView.busy?'disabled':'')+'>Corriger : mettre à jour</button>'+(mine?' <span role="status">'+esc(fixView.text)+'</span>':'')+'</p>';
    }
    async function fixSoftware(name){
      const id=detailAgentId;if(!await appConfirm('Mettre à jour « '+name+' » sur ce poste ? Le logiciel peut se fermer.',{confirmLabel:'Mettre à jour'}))return;
      let bytes=new TextEncoder().encode(name).slice(0,60);
      const mine=fixView={id,name,busy:true,text:'En attente du poste…'},repaint=()=>{if(fixView===mine&&live())paintSoftware();};repaint();
      try{
        const sent=await WolfGuardCloud.agentRequest('edr/command',{agentId:id,action:'winget-fix:'+btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')},{signal});
        const reply=await WolfGuardThreatResponse.answer(sent.id,signal);if(!reply)return;
        mine.text=(reply.result?.message||'Le poste n’a pas répondu à temps.')+(reply.status==='completed'?' L’analyse se met à jour après le prochain inventaire.':'');
      }catch(error){mine.text=error.message;}
      mine.busy=false;repaint();
    }
    function softwareHTML(){
      const view=softwareView,data=view.data;
      if(view.loading&&!data)return '<p class="agent-software-empty" role="status">Chargement de l’inventaire…</p>';
      if(view.error)return '<p class="agent-software-empty" role="alert">'+esc(view.error)+'</p>';
      if(!data?.available)return '<p class="agent-software-empty">Aucun inventaire reçu pour l’instant. Les agents récents envoient leur liste de logiciels dans l’heure qui suit leur démarrage.</p>';
      const findings=vulnView.id===softwareView.id&&vulnView.data?.available?(vulnView.data.findings||[]).filter(item=>item.source!==SYSTEM_SOURCE):[],analysed=vulnView.id===softwareView.id&&!!vulnView.data?.available,used=new Set();
      const query=normalized(view.query);
      const enriched=data.items.filter(row=>!query||normalized(row.name+' '+row.publisher+' '+row.version).includes(query)).map(row=>{const list=softwareFindings(row,findings);for(const item of list)used.add(item);return {row,list,bad:list.some(item=>item.applicability==='version-in-range'),exploited:list.some(item=>item.exploited?.length)};});
      const withAdvisories=enriched.filter(item=>item.list.length).length;
      const rows=(view.onlyRisk?enriched.filter(item=>item.list.length):enriched).slice().sort((a,b)=>Number(b.bad)-Number(a.bad)||Number(b.exploited)-Number(a.exploited)||Number(b.list.length>0)-Number(a.list.length>0));
      const badge=item=>!item.list.length?'<span class="agent-sw-ok">'+(analysed?'Aucun avis':'—')+'</span>':item.bad?'<span class="agent-activity-badge" data-tone="bad">'+item.list.filter(entry=>entry.applicability==='version-in-range').length+' avis · version concernée</span>':'<span class="agent-activity-badge" data-tone="info">'+item.list.length+' à vérifier</span>';
      const cells=item=>'<span title="'+esc(item.row.name)+'">'+esc(item.row.name)+'</span><span><code>'+esc(item.row.version||'—')+'</code></span><span title="'+esc(item.row.publisher)+'">'+esc(item.row.publisher||'—')+'</span><span class="agent-sw-security">'+(item.exploited?'<span class="agent-activity-badge" data-tone="bad">Déjà exploitée</span> ':'')+badge(item)+'</span>';
      const orphans=findings.filter(item=>!used.has(item)&&!query);
      return '<div class="agent-software-bar"><label class="agent-software-search">'+settingsIcon('search')+'<input type="search" data-software-search placeholder="Rechercher un logiciel, un éditeur ou une version" value="'+esc(view.query)+'" aria-label="Rechercher dans les logiciels"></label>'
        +(analysed?'<button type="button" class="agent-chip" data-software-risk aria-pressed="'+!!view.onlyRisk+'">Avec avis de sécurité ('+withAdvisories+')</button>':'')
        +'<span>'+rows.length+' sur '+data.total+' logiciel'+(data.total>1?'s':'')+(data.truncated?' (liste limitée à '+data.items.length+')':'')+'</span><span>Relevé du '+esc(timestamp(data.collectedAt))+'</span></div>'
        +(rows.length?'<div class="agent-software-table" role="table"><div class="agent-software-head" role="row"><span>Logiciel</span><span>Version</span><span>Éditeur</span><span>Sécurité</span></div>'+rows.map(item=>item.list.length?'<details class="agent-sw-risk" data-risk="'+(item.bad?'bad':'warn')+'"><summary role="row" class="agent-sw-line">'+cells(item)+'</summary>'+fixHTML(item.row)+item.list.map(advisoryHTML).join('')+'</details>':'<div role="row">'+cells(item)+'</div>').join('')+'</div>':'<p class="agent-software-empty">Aucun logiciel ne correspond.</p>')
        +(orphans.length?'<details class="agent-sw-orphans"><summary>'+orphans.length+' autre'+(orphans.length>1?'s':'')+' avis sans logiciel exactement identifié</summary>'+orphans.map(item=>'<div class="agent-sw-orphan"><strong>'+esc(item.product)+(item.version?' '+esc(item.version):'')+'</strong>'+advisoryHTML(item)+'</div>').join('')+'</details>':'')
        +'<p class="agent-software-foot"><button type="button" class="agent-fix" data-vuln-refresh '+(vulnView.loading?'disabled':'')+'>'+(vulnView.loading?'Analyse…':'Relancer l’analyse')+'</button></p>';
    }
    function paintSoftware(){const host=find('[data-agent-software]');if(!host)return;const typing=document.activeElement?.hasAttribute?.('data-software-search');host.innerHTML=softwareHTML();if(typing){const input=host.querySelector('[data-software-search]');input?.focus({preventScroll:true});input?.setSelectionRange(input.value.length,input.value.length);}}
    async function syncSoftware(){
      const host=find('[data-agent-software]'),agent=agents.find(row=>row.id===detailAgentId);
      if(!host||detailTab!=='software'||!agent||agent.local||!can('edr.read',agent)||!workspaceModules.allows('edr'))return;
      if(softwareView.id!==agent.id)softwareView={id:agent.id,loading:false,error:'',data:null,query:'',at:0,onlyRisk:false};
      if(!softwareView.loading&&Date.now()-softwareView.at>60000){
        softwareView.loading=true;paintSoftware();const id=agent.id;
        try{const data=await WolfGuardCloud.agentRequest('edr/software?id='+encodeURIComponent(id),undefined,{signal});if(softwareView.id===id){softwareView.data=data;softwareView.error='';}}
        catch(error){if(softwareView.id===id&&!signal.aborted)softwareView.error='Inventaire indisponible : '+error.message;}
        finally{if(softwareView.id===id){softwareView.loading=false;softwareView.at=Date.now();}if(live()){paintSoftware();syncVulns();}}
      }else paintSoftware();
    }
    function renderDetails() {
      if (!detailAgentId || !live()) return;
      const agent = agents.find(item => item.id === detailAgentId);
      if (!agent) { dismissDetails(true); return; }
      const status = protection(agent);
      const edrAllowed = can('edr.read',agent) && workspaceModules.allows('edr');
      const endpoint = edrAllowed && !protectionStale && !stale ? protections.get(agent.id) : null;
      const snapshot = status.snapshot;
      const metric = value => Number.isSafeInteger(value) && value >= 0 ? value : '—';
      const fields = rows => '<dl>' + rows.map(([label,value,format]) => '<div><dt>' + esc(label) + '</dt><dd>' + (format==='version'?'<code class="agent-record-code">'+esc(String(value??'Non remontée'))+'</code>':format?'<span class="agent-record-value" data-tone="'+esc(format)+'">'+esc(String(value??'Non renseigné'))+'</span>':esc(String(value??'Non renseigné'))) + '</dd></div>').join('') + '</dl>';
      const tool = action => {
        const unavailable = reason(action,agent);
        const icon = ['terminal','files'].includes(action.mode) ? workspaceNavigationIcon(action.mode) : workspaceSectionIcon(action.section);
        return '<button type="button" data-detail-action="'+action.id+'" '+(unavailable||selecting?'disabled':'')+'><i aria-hidden="true">'+icon+'</i><span><strong>'+action.label+'</strong><small>'+esc(unavailable||action.description)+'</small></span><span class="agent-record-tool-state">'+(unavailable?'Indisponible':'Ouvrir')+'</span></button>';
      };
      const connected = stale ? 'À confirmer' : agent.online ? 'Connecté' : 'Hors ligne';
      const compliance = evaluateCompliance(snapshot, Date.now(), {lastSeen: agent.lastSeen, vulnerabilities: vulnView.id===agent.id?vulnView.data:null});
      find('#agentDetailsTarget').textContent = agent.name;
      find('#agentDetailsTitle').textContent = agent.name;
      const tabs=[['overview','Vue d’ensemble','layout-dashboard'],['history','Historique','history'],['tools','Outils','wrench']];
      if(edrAllowed&&!agent.local)tabs.splice(1,0,['protection','Protection et conformité','shield-check'],['agent','Agent','activity'],['quarantine','Quarantaine','lock'],['webfilter','Filtrage web','globe'],['journal','Journal','list']);else protectionControls.close();
      const mergedProtection=edrAllowed&&!agent.local;
      const removal=!agent.local&&can('agents.revoke',agent)?'<section class="agent-record-removal"><div><h3>Retirer ce poste</h3><p>Révoquer son accès arrête ses scans et ses partages en cours. Une nouvelle association sera nécessaire pour le reconnecter.</p></div><div class="agent-record-removal-actions"><button type="button" class="settings-btn" data-record-uninstall="'+esc(agent.id)+'">Désinstaller l’agent</button><button type="button" data-record-revoke="'+esc(agent.id)+'" '+(busy||stale||revoking?'disabled':'')+'>'+esc(revoking?'Révocation…':'Révoquer l’accès')+'</button></div>'+(revokeError?.id===agent.id?'<p class="access-error" role="alert">'+esc(revokeError.message)+'</p>':'')+'</section>':'';
      if(!mergedProtection)tabs.splice(1,0,['compliance','Conformité','shield-check']);
      else if(detailTab==='compliance')detailTab='protection';
      if(edrAllowed&&!agent.local)tabs.splice(tabs.findIndex(([id])=>id==='history'),0,['software','Logiciels','package'],['updates','Système','refresh-cw']);
      const TAB_META={overview:['Poste','layout-dashboard'],compliance:['Sécurité','check-square'],vulns:['Sécurité','shield-alert'],protection:['Sécurité','shield-check'],agent:['Sécurité','activity'],quarantine:['Sécurité','lock'],webfilter:['Sécurité','globe'],timeline:['Activité','clock'],journal:['Activité','list'],history:['Activité','history'],software:['Inventaire','package'],updates:['Inventaire','refresh-cw'],tools:['Gestion','wrench'],details:['Gestion','sliders-horizontal']};
      const GROUP_ORDER=['Poste','Sécurité','Activité','Inventaire','Gestion'],TAB_ORDER=Object.keys(TAB_META);
      tabs.sort((a,b)=>GROUP_ORDER.indexOf(TAB_META[a[0]]?.[0])-GROUP_ORDER.indexOf(TAB_META[b[0]]?.[0])||TAB_ORDER.indexOf(a[0])-TAB_ORDER.indexOf(b[0]));
      for(const tab of tabs)if(TAB_META[tab[0]])tab[2]=TAB_META[tab[0]][1];
      if(!tabs.some(([id])=>id===detailTab)){detailTab='overview';journal.close();}
      const panel=name=>'id="agentRecord-'+name+'" role="tabpanel" aria-labelledby="agentRecordTab-'+name+'" '+(detailTab===name||mergedProtection&&name==='compliance'&&detailTab==='protection'?'':'hidden');
      const sectionHeading=(icon,title,extra='')=>'<header><h3><span aria-hidden="true">'+settingsIcon(icon)+'</span>'+title+'</h3>'+extra+'</header>';
      const html = `<div class="agent-record-layout">
        <aside class="agent-record-sidebar" aria-label="Navigation du poste">
          <nav class="agent-record-tabs" role="tablist" aria-label="Fiche du poste" aria-orientation="${mobileTable.matches?'horizontal':'vertical'}">
            ${tabs.map(([id,label,icon])=>{return '<button type="button" role="tab" id="agentRecordTab-'+id+'" data-record-tab="'+id+'" aria-controls="agentRecord-'+id+'" aria-selected="'+(detailTab===id)+'" tabindex="'+(detailTab===id?'0':'-1')+'"><span aria-hidden="true">'+settingsIcon(icon)+'</span>'+label+'</button>';}).join('')}
          </nav>
          <div class="agent-record-sidebar-info"><span class="agents-eyebrow">ACCÈS AU POSTE</span><p>${esc(groups.name(groups.groupOf(agent.id)))} · accès défini par les groupes d’utilisateurs</p></div>
        </aside>
        <div class="agent-record-content">
          ${stale||!agent.online?'<p class="agent-record-notice">'+(stale?'Le service est indisponible. Les états restent à confirmer.':'Poste hors ligne. Les protections actuelles ne sont pas confirmées.'+(status.last?' Les informations affichées datent du dernier relevé'+(status.collectedAt?' ('+timestamp(status.collectedAt)+')':'')+'.':''))+'</p>':''}
          <section ${panel('overview')}>
            <div class="agent-summary-line agent-overview-line"><span class="agent-chip" data-tone="${stale?'neutral':agent.online?'good':'bad'}">${connected}</span><span class="agent-chip">${esc(workspaceAgents.platformName(agent.platform))}</span><span class="agent-chip">${esc(groups.name(groups.groupOf(agent.id)))}</span>${agent.version?'<span class="agent-chip">Agent '+esc(agent.version.slice(0,8))+'</span>':''}<span class="agent-summary-meta">Dernier contact ${esc(timestamp(agent.lastSeen))}</span></div>
            ${infoCards(agent,snapshot||status.last,endpoint,fields)}
            ${(snapshot?.warnings||[]).map(message=>'<p class="agent-record-notice">'+esc(message)+'</p>').join('')}
          </section>
          <section ${panel(mergedProtection?'protection':'compliance')}>${complianceHTML(compliance,agent,snapshot,edrAllowed,`<div class="agent-summary agent-summary-figures"><div class="agent-summary-kpis"><div class="agent-record-counters">
                <div data-metric="alerts" data-alert="${status.alerts>0}" data-known="${Number.isSafeInteger(status.alerts)&&status.alerts>=0}"><strong>${metric(status.alerts)}</strong><span>${settingsIcon('circle-alert')}Alertes ouvertes</span></div>
                <div data-metric="blocks" data-known="${Number.isSafeInteger(endpoint?.blocks)&&endpoint.blocks>=0}"><strong>${metric(endpoint?.blocks)}</strong><span>${settingsIcon('lock')}Blocages · 24 h</span></div>
                <div data-metric="threats" data-alert="${snapshot?.activeThreats>0}" data-known="${Number.isSafeInteger(snapshot?.activeThreats)&&snapshot.activeThreats>=0}"><strong>${metric(snapshot?.activeThreats)}</strong><span>${settingsIcon('shield-alert')}Menaces actives</span></div>
              </div></div></div>`)}</section>
          ${edrAllowed&&!agent.local?'':''}
          ${edrAllowed&&!agent.local?'<section '+panel('software')+'><div class="agent-record-page-heading"><h3>Logiciels installés</h3></div><div data-agent-software></div></section><section '+panel('updates')+'><div class="agent-record-page-heading"><h3>Système d’exploitation et mises à jour</h3></div>'+updatesHTML(agent,snapshot,compliance)+'<div data-agent-certfr></div></section>':''}
          ${edrAllowed&&!agent.local?'<section '+panel('agent')+'><div class="agent-record-page-heading"><h3>Agent WolfGuard</h3></div><div data-agent-engine></div>'+removal+'</section><section '+panel('quarantine')+'><div class="agent-record-page-heading"><h3>Quarantaine</h3></div><div data-agent-quarantine></div></section><section '+panel('webfilter')+'><div class="agent-record-page-heading"><h3>Filtrage web</h3></div><div data-agent-webfilter></div></section><section '+panel('journal')+'><div class="agent-record-page-heading"><h3>Journal du poste</h3></div><div data-agent-timeline></div></section>':''}
          <section ${panel('history')}><div data-agent-history></div></section>
          <section ${panel('tools')} class="agent-record-tools">
            <div class="agent-record-page-heading"><h3>Outils et diagnostics</h3></div>
            <section class="agent-record-card">${sectionHeading('monitor','Accès à distance')}<div class="agent-details-actions">${actions.filter(a=>a.mode).map(tool).join('')}</div></section>
            <section class="agent-record-card">${sectionHeading('scan','Analyse et protection')}<div class="agent-details-actions">${actions.filter(a=>!a.mode&&a.id!=='edr').map(tool).join('')}</div></section>
            ${cleanHTML(agent,snapshot)}
            ${edrAllowed&&!agent.local?'<section class="agent-record-card">'+sectionHeading('wrench','Maintenance à distance')+'<div data-agent-maint></div></section>':''}
            ${mergedProtection?'':removal}
          </section>
        </div>
      </div>`;
      if (html !== detailHTML) {
        const preserved=[find('[data-agent-protection]'),find('[data-agent-engine]'),find('[data-agent-quarantine]'),find('[data-agent-history]'),find('[data-agent-software]'),find('[data-agent-certfr]'),find('[data-agent-timeline]'),find('[data-agent-maint]')].filter(Boolean);
        const activeProtection=document.activeElement?.dataset.protectionField||document.activeElement?.dataset.protectionAction;
        const scrollTop=find('.agent-record-content')?.scrollTop||0;
        const focused = document.activeElement, action = focused?.dataset.detailAction, update = focused?.dataset.agentInstallUpdate, tab = focused?.dataset.recordTab, log = focused?.hasAttribute('data-record-journal'), revoke = focused?.dataset.recordRevoke, disclosure = focused?.tagName==='SUMMARY'&&focused.parentElement?.id;
        find('#agentDetailsBody').innerHTML = html; detailHTML = html;
        for(const node of preserved){const selector=node.hasAttribute('data-agent-protection')?'[data-agent-protection]':node.hasAttribute('data-agent-engine')?'[data-agent-engine]':node.hasAttribute('data-agent-quarantine')?'[data-agent-quarantine]':node.hasAttribute('data-agent-software')?'[data-agent-software]':node.hasAttribute('data-agent-certfr')?'[data-agent-certfr]':node.hasAttribute('data-agent-timeline')?'[data-agent-timeline]':node.hasAttribute('data-agent-maint')?'[data-agent-maint]':'[data-agent-history]';find(selector)?.replaceWith(node);}
        if(activeProtection)find('[data-protection-field="'+CSS.escape(activeProtection)+'"],[data-protection-action="'+CSS.escape(activeProtection)+'"]')?.focus({preventScroll:true});
        find('.agent-record-content').scrollTop=scrollTop;
        if (action) (find('[data-detail-action="' + CSS.escape(action) + '"]:not(:disabled)') || find('#agentDetailsClose')).focus({preventScroll:true});
        else if (update || log) (find(log?'[data-record-journal]:not(:disabled)':'#agentRecord-overview [data-agent-install-update="'+CSS.escape(update)+'"]:not(:disabled)') || find('#agentDetailsClose')).focus({preventScroll:true});
        else if(revoke)find('[data-record-revoke="'+CSS.escape(revoke)+'"]:not(:disabled)')?.focus({preventScroll:true});
        else if(tab)find('[data-record-tab="'+CSS.escape(tab)+'"]')?.focus({preventScroll:true});
        else if(disclosure)find('#'+CSS.escape(disclosure)+' summary')?.focus({preventScroll:true});
      }
      syncJournal();syncProtection();syncHistory();syncSoftware();syncVulns();syncTimeline();paintActivity();syncActivity();syncMaintenance();
    }
    // Postes that asked to join without a code: the owner approves or refuses them here.
    let pendingRequests = [], pendingBusy = false, pendingOpen = false;
    const PLATFORM_NAMES = {win32:'Windows', linux:'Linux', darwin:'macOS'};
    function drawPending() {
      const host = find('#agentsPending'), count = find('#agentsPendingCount'), button = find('#agentsPendingBtn');
      if (!host) return;
      count.hidden = !pendingRequests.length; count.textContent = String(pendingRequests.length);
      button.dataset.waiting = String(pendingRequests.length > 0); button.setAttribute('aria-expanded', String(pendingOpen));
      host.hidden = !pendingOpen;
      if (!pendingOpen) return;
      if (!pendingRequests.length) { host.innerHTML = '<p class="agents-pending-title">' + settingsIcon('clock') + 'Aucun poste en attente. Un poste apparaît ici dès qu’il demande à rejoindre WolfGuard.</p>'; return; }
      host.innerHTML = pendingRequests.map(item => '<article class="agents-pending-item"><span class="agents-pending-icon" aria-hidden="true">' + settingsIcon('monitor') + '</span><div class="agents-pending-copy"><strong>' + esc(item.name) + '</strong><small>' + esc(PLATFORM_NAMES[item.platform] || item.platform) + (item.ip ? ' · ' + esc(item.ip) : '') + ' · code ' + esc(item.userCode) + (item.replaces ? ' · réinstallation' : '') + ' · demandé ' + esc(new Date(item.createdAt).toLocaleTimeString('fr-FR')) + '</small></div><div class="agents-pending-actions"><button type="button" class="agents-pending-approve" data-pending-approve="' + esc(item.id) + '" ' + (pendingBusy ? 'disabled' : '') + '>Approuver</button><button type="button" data-pending-deny="' + esc(item.id) + '" ' + (pendingBusy ? 'disabled' : '') + '>Refuser</button></div></article>').join('');
      host.insertAdjacentHTML('afterbegin', '<p class="agents-pending-title">' + settingsIcon('plus') + pendingRequests.length + ' poste' + (pendingRequests.length > 1 ? 's demandent' : ' demande') + ' à rejoindre WolfGuard. Vérifie que le code correspond à celui affiché sur le poste, puis approuve.</p>');
    }
    async function loadPending() {
      if (!live() || pendingBusy || !can('agents.pair') || !workspaceAgents.available()) return;
      try { pendingRequests = (await WolfGuardCloud.agentRequest('agents/pending', undefined, {signal})).requests || []; }
      catch { pendingRequests = []; }
      if (live()) drawPending();
    }
    find('#agentsPendingBtn').hidden = !can('agents.pair');
    find('#agentsPendingBtn').onclick = async () => { pendingOpen = !pendingOpen; drawPending(); if (pendingOpen) await loadPending(); };
    root.addEventListener('click', async event => {
      const approve = event.target.closest('[data-pending-approve]'), deny = event.target.closest('[data-pending-deny]');
      if (!approve && !deny || pendingBusy || !can('agents.pair')) return;
      const id = (approve || deny).dataset.pendingApprove || (approve || deny).dataset.pendingDeny, item = pendingRequests.find(row => row.id === id);
      if (!item) return;
      if (approve && !await appConfirm('Approuver « ' + item.name + ' » (' + (PLATFORM_NAMES[item.platform] || item.platform) + (item.ip ? ', ' + item.ip : '') + ') ? Vérifie que le code ' + item.userCode + ' est bien celui affiché sur le poste : ' + (item.replaces ? 'ce poste est déjà dans ta liste, il sera remplacé sans doublon (réinstallation).' : 'ce poste rejoindra ton espace.'), {title: 'Approuver ce poste', confirmLabel: 'Approuver'})) return;
      pendingBusy = true; drawPending();
      try {
        await WolfGuardCloud.agentRequest('agents/pending/' + (approve ? 'approve' : 'deny'), {id}, {signal});
        find('#agentsStatus').textContent = approve ? '« ' + item.name + ' » approuvé : il apparaît dans la liste dans un instant.' : 'Demande refusée.';
      } catch (error) { if (live()) find('#agentsStatus').textContent = error.message; }
      pendingBusy = false; await loadPending(); if (approve && live()) refresh();
    }, {signal});
    // Protection of one poste, a selection or a section, from the right-click menu. Switched off, the poste is only
    // observed: no antivirus watch, web filter or automatic settings. Windows' own antivirus and firewall stay as is.
    function protectionTargets(rows, enable) {
      return rows.filter(row => {
        const endpoint = protections.get(row.id);
        return endpoint && !protectionStale && endpoint.capabilities?.includes('endpoint-protection-v1') && !!endpoint.protectionOff === enable && can('edr.manage', row);
      });
    }
    async function setProtection(rows, enable, label) {
      const targets = protectionTargets(rows, enable);
      if (!targets.length) return;
      const count = targets.length + ' poste' + (targets.length > 1 ? 's' : '');
      if (!await appConfirm(enable ? 'Activer la protection de ' + label + ' (' + count + ') ?' : 'Désactiver la protection de ' + label + ' (' + count + ') ? La surveillance antivirus et le filtrage web s’arrêtent jusqu’à réactivation.', {title: 'Protection', confirmLabel: enable ? 'Activer' : 'Désactiver', danger: !enable}) || !live()) return;
      let done = 0;
      try {
        for (const target of targets) { await WolfGuardCloud.agentRequest('edr/protection', {agentId: target.id, enabled: enable}, {signal}); done++; }
        appNotify('Protection ' + (enable ? 'activée' : 'désactivée') + ' sur ' + count + ' : appliquée au prochain relevé.');
      } catch (error) { if (live()) appNotify('Changement refusé après ' + done + ' poste(s) : ' + error.message, {kind: 'warning'}); }
      if (live()) await refresh();
    }
    async function refresh() {
      if (!live()) return;
      // A skipped tick must not end the automatic refresh: look again in ten seconds.
      if (busy || selecting || revoking || bulkBusy || groupsBusy || dragged.length) { clearTimeout(timer); timer = setTimeout(refresh, 10000); return; }
      // A hidden tab asks nothing: the list is refreshed as soon as the tab is shown again.
      if (document.hidden) { clearTimeout(timer); timer = null; return; }
      loadPending();
      busy = true; find('#agentsRefresh').disabled = true; find('#agentDetailsRefresh').disabled = true;
      root.dataset.refreshing = 'true';
      find('.agents-table-scroll').setAttribute('aria-busy', 'true');
      try {
        const [data, summary, release] = await Promise.all([
          workspaceAgents.snapshot(),
          workspaceAgents.available() && can('edr.read') && workspaceModules.allows('edr')
            ? WolfGuardCloud.agentRequest('edr', undefined, {signal}).then(data => ({data}), () => ({failed:true}))
            : Promise.resolve(null),
          WolfGuardAgentUpdates.release().then(data => ({data}), () => ({failed:true}))
        ]);
        if (!live()) return;
        protections = new Map((summary?.data?.endpoints || []).map(endpoint => [endpoint.id, endpoint]));
        protectionStale = !!summary?.failed;
        publishedRelease = release.data || null; releaseStale = !!release.failed;
        if (!data.agents.length && summary?.data?.endpoints?.length) {
          const serverTime = summary.data.serverTime || Date.now(), preferred = await setting('scanAgentId','');
          if (!live()) return;
          data.agents = summary.data.endpoints.map(endpoint => ({...endpoint, online:endpoint.online && endpoint.lastSeen > serverTime - AGENT_REACHABLE_MS}));
          data.selected = data.agents.find(agent => agent.id === preferred) || data.agents.at(-1);
        }
        if (desktopBridge.available && !data.agents.length) {
          const local = {id:'local-desktop', name:'Ce PC', platform:'win32', online:true, local:true, capabilities:['network-scan-v3']};
          data.agents = [local]; data.selected = local;
        }
        const previous = selected?.id;
        if(groupsReady&&!groupsBusy)await groups.load();
        if(!live())return;
        agents = data.agents; selected = data.selected; stale = false;
        for(const id of checked)if(!agents.some(agent=>agent.id===id))checked.delete(id);
        if (previous !== selected?.id) await renderTool(true);
        find('#agentsStatus').textContent = selected?.local ? 'Les scans de ce PC sont disponibles localement.' : workspaceAgents.available() ? 'Liste actualisée à ' + new Date().toLocaleTimeString('fr-FR') : 'Connecte-toi au service pour retrouver tes agents associés.';
        if (protectionStale) find('#agentsStatus').textContent += ' · Les relevés de protection ne sont pas disponibles.';
      } catch (error) {
        if (!live()) return;
        stale = true; find('#agentsStatus').textContent = error.message + ' La disponibilité des postes n’est plus confirmée.';
      } finally {
        busy = false;
        if (live()) { root.dataset.refreshing = 'false'; find('.agents-table-scroll').setAttribute('aria-busy', 'false'); find('#agentsRefresh').disabled = false; find('#agentDetailsRefresh').disabled = false; draw(); if(!bulkBusy&&!stale&&!releaseStale)WolfGuardAgentUpdates.automatic(agents,{onChange:()=>{if(live())draw();}}); clearTimeout(timer); timer = setTimeout(refresh, 30000); }
      }
    }
    find('#agentsSearch').oninput = event => { query = event.target.value.trim(); draw(); };
    // The filter list closes on an outside click or Escape.
    document.addEventListener('click', event => { const menu = find('#agentsFiltersMenu'); if (menu?.open && !menu.contains(event.target)) menu.open = false; }, {signal});
    find('#agentsFiltersMenu').addEventListener('keydown', event => { if (event.key === 'Escape') { event.stopPropagation(); find('#agentsFiltersMenu').open = false; find('#agentsFiltersMenu summary').focus(); } }, {signal});
    find('#agentsFilter').onchange = event => { filter = event.target.value; draw(); };
    find('#agentsPlatform').onchange = event => { platform = event.target.value; draw(); };
    find('#agentsProtection').onchange = event => { protectionFilter = event.target.value; draw(); };
    find('#agentsClearFilters').onclick = () => { clearFilters(); find('#agentsSearch').focus(); };
    find('#agentsActiveFilters').onclick = event => {
      const field = event.target.closest('[data-agent-clear]')?.dataset.agentClear;
      if (!Object.hasOwn(filterControls, field)) return;
      clearFilters(field); find(filterControls[field]).focus();
    };
    find('.agents-table thead').onclick = event => {
      const button = event.target.closest('[data-agent-sort]');
      if (!button) return;
      descending = sort === button.dataset.agentSort ? !descending : false;
      sort = button.dataset.agentSort; draw();
    };
    find('#agentsGroupsExpand').onclick=()=>groupChange(()=>groups.expandAll(),'Sections dépliées.');
    find('#agentsGroupsCollapse').onclick=()=>groupChange(()=>groups.collapseAll(),'Sections repliées.');
    root.addEventListener('click',async event=>{
      const button=event.target.closest('[data-group-duplicate]');if(!button||button.disabled)return;
      const id=button.dataset.groupDuplicate,name=await appPrompt('Nom de la section dupliquée',groups.name(id)+' (copie)',{title:'Dupliquer la section',confirmLabel:'Créer'});
      if(name!==null)await groupChange(()=>groups.duplicate(id,name),'Section dupliquée sans postes ni accès attribués. Configure ses droits dans les groupes d’utilisateurs.');
    },{signal});
    let dragged=[];
    function clearDrag(){dragged=[];root.querySelectorAll('[data-drop-target]').forEach(row=>row.removeAttribute('data-drop-target'));}
    root.addEventListener('dragstart',event=>{
      const row=event.target.closest('[data-agent-row]');
      if(!row||!groups.canManage()||groupsBusy||bulkBusy){event.preventDefault();return;}
      const id=row.dataset.agentRow;dragged=(checked.has(id)?checkedAgents():agents.filter(agent=>agent.id===id)).filter(agent=>!agent.local).map(agent=>agent.id);
      if(!dragged.length){event.preventDefault();return;}
      closeMenu();event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('application/x-wolfguard-posts',JSON.stringify(dragged));
    },{signal});
    root.addEventListener('dragover',event=>{
      const target=event.target.closest('[data-agent-group]');if(!dragged.length||!target||groupsBusy||bulkBusy)return;
      event.preventDefault();event.dataTransfer.dropEffect='move';
      root.querySelectorAll('[data-drop-target]').forEach(row=>row.removeAttribute('data-drop-target'));target.dataset.dropTarget='true';
    },{signal});
    root.addEventListener('drop',async event=>{
      const target=event.target.closest('[data-agent-group]'),ids=[...dragged];clearDrag();
      if(!ids.length||!target||!groups.canManage())return;event.preventDefault();
      const id=target.dataset.agentGroup;
      await groupChange(()=>groups.assign(ids,id),ids.length+' poste(s) déplacé(s) vers '+groups.name(id)+'. Droits de la section appliqués.');
    },{signal});
    root.addEventListener('dragend',clearDrag,{signal});
    document.addEventListener('visibilitychange', () => { if (!document.hidden && live() && !timer) refresh(); }, {signal});
    find('#agentsRefresh').onclick = async () => { await refresh(); if (live()) appNotify('Liste actualisée à ' + new Date().toLocaleTimeString('fr-FR') + '. Les postes se reconnectent d’eux-mêmes, toutes les 30 secondes à 15 minutes selon leur nombre.'); };
    find('#agentsMobileSort').onchange=event=>{sort=event.target.value;draw();};
    find('#agentsMobileDirection').onclick=()=>{descending=!descending;draw();};
    find('#agentsSelectAll').onchange=event=>{if(bulkBusy)return;for(const agent of filteredAgents().filter(agent=>!agent.local))if(event.target.checked)checked.add(agent.id);else checked.delete(agent.id);syncSelection();};
    find('#agentsClearSelection').onclick=()=>{if(bulkBusy)return;checked.clear();selectionAnchor='';syncSelection();find('#agentsSelectAll').focus();};
    find('#agentsBulkCommand').onchange=syncSelection;
    find('#agentsBulkRun').onclick=()=>runBulk();
    find('#agentsBulkCancel').onclick=()=>{bulkCancel=true;syncSelection();};
    find('.agents-fleet').addEventListener('keydown',event=>{
      if(bulkBusy||event.target.closest('input:not([type="checkbox"]),select,textarea'))return;
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='a'){
        event.preventDefault();event.stopPropagation();for(const agent of filteredAgents().filter(agent=>!agent.local))checked.add(agent.id);syncSelection();
      }else if(event.key==='Escape'&&checked.size){event.preventDefault();event.stopPropagation();checked.clear();syncSelection();}
    },{signal});
    find('#agentsGroupCreate').onclick=()=>newGroup();
    find('#agentsList').onclick = event => {
      const groupToggle=event.target.closest('[data-group-toggle]');if(groupToggle){groupChange(()=>groups.toggle(groupToggle.dataset.groupToggle));return;}
      const color=event.target.closest('[data-group-color]');if(color){colorGroup(color.dataset.groupColor);return;}
      const rename=event.target.closest('[data-group-rename]');if(rename){renameGroup(rename.dataset.groupRename);return;}
      const remove=event.target.closest('[data-group-remove]');if(remove){removeGroup(remove.dataset.groupRemove);return;}
      const groupCheck=event.target.closest('[data-group-check]');if(groupCheck){if(!bulkBusy&&!groupsBusy){for(const agent of groups.buckets(filteredAgents()).find(group=>group.id===groupCheck.dataset.groupCheck)?.rows||[])if(!agent.local){if(groupCheck.checked)checked.add(agent.id);else checked.delete(agent.id);}syncSelection();}return;}
      const checkbox=event.target.closest('[data-fleet-check]');if(checkbox){selectRange(checkbox.dataset.fleetCheck,checkbox.checked,event.shiftKey);return;}
      const log=event.target.closest('[data-open-agent-journal]');if(log){openJournal(log.dataset.openAgentJournal);return;}
      const update = event.target.closest('[data-agent-install-update]'); if(update){ if(!update.disabled)updateAgent(update.dataset.agentInstallUpdate); return; }
      if(event.target.closest('a[download]'))return;
      const security = event.target.closest('[data-agent-security]'); if(security){ if(!security.disabled)runAction('edr',security.dataset.agentSecurity); return; }
      if (event.target.closest('a,select,input')) return;
      const row = event.target.closest('[data-agent-row]');
      if (row) {
        if(event.ctrlKey||event.metaKey||event.shiftKey){selectRange(row.dataset.agentRow,event.shiftKey||!checked.has(row.dataset.agentRow),event.shiftKey);return;}
        choose(row.dataset.agentRow); openDetails(row.dataset.agentRow);
      }
    };
    find('#agentsList').oncontextmenu = event => {
      const section=event.target.closest('[data-agent-group]');
      if(section&&!event.target.closest('[data-agent-row]')){event.preventDefault();event.stopPropagation();openSectionMenu(section,event);return;}
      const row = event.target.closest('[data-agent-row]');
      if (!row) return;
      event.preventDefault(); event.stopPropagation();
      const box = row.getBoundingClientRect();
      openMenu(row.dataset.agentRow, {x:event.clientX || box.left + 24, y:event.clientY || box.bottom});
    };
    find('#agentsList').onkeydown = event => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
      const section=event.target.closest('[data-agent-group]');
      if(section&&!event.target.closest('[data-agent-row]')){event.preventDefault();event.stopPropagation();openSectionMenu(section,event);return;}
      const row = event.target.closest('[data-agent-row]');
      if (!row) return;
      event.preventDefault(); event.stopPropagation();
      const box = row.getBoundingClientRect(); openMenu(row.dataset.agentRow, {x:box.left + 24, y:box.bottom});
    };
    document.addEventListener('pointerdown', event => {
      suppressClick = false;
      if (menu && !menu.contains(event.target)) closeMenu();
      if (event.pointerType !== 'touch' || !event.isPrimary) return;
      const row = event.target.closest('[data-agent-row]');
      if (!row || !root.contains(row)) return;
      const id = row.dataset.agentRow, point = {x:event.clientX, y:event.clientY};
      touchStart = point;
      pressTimer = setTimeout(() => { openMenu(id, point); suppressClick = true; }, 550);
    }, {signal, capture:true});
    document.addEventListener('pointermove', event => {
      if (touchStart && Math.hypot(event.clientX - touchStart.x, event.clientY - touchStart.y) > 10) { clearTimeout(pressTimer); touchStart = null; }
    }, {signal, capture:true});
    for (const type of ['pointerup','pointercancel']) document.addEventListener(type, () => { clearTimeout(pressTimer); touchStart = null; }, {signal, capture:true});
    document.addEventListener('click', event => {
      if (!suppressClick || !event.detail) return;
      suppressClick = false; event.preventDefault(); event.stopPropagation();
    }, {signal, capture:true});
    document.addEventListener('focusin', event => { if (menu && !menu.contains(event.target)) closeMenu(); }, {signal});
    document.addEventListener('keydown', event => {
      if (!menu) return;
      if (event.key === 'Escape' || event.key === 'Tab') {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); }
        closeMenu(true); return;
      }
      if (!menu.contains(document.activeElement)) return;
      const buttons = [...menu.querySelectorAll('button:not(:disabled)')];
      let index = buttons.indexOf(document.activeElement);
      if (event.key === 'ArrowDown') index = (index + 1) % buttons.length;
      else if (event.key === 'ArrowUp') index = (index - 1 + buttons.length) % buttons.length;
      else if (event.key === 'Home') index = 0;
      else if (event.key === 'End') index = buttons.length - 1;
      else return;
      event.preventDefault(); buttons[index]?.focus();
    }, {signal, capture:true});
    document.addEventListener('scroll', event => { if (menu && !menu.contains(event.target)) closeMenu(); }, {signal, capture:true});
    window.addEventListener('resize', () => closeMenu(true), {signal});
    let renderedSection = null, renderedAgent = null, renderedMode = null;
    function dismissTool() {
      const panel = find('#agentToolPanel');
      if (panel.open) panel.close();
      panel.hidden = true;
    }
    async function closeTool() {
      if (!live()) return;
      try {
        if (!await openSection('security') || !live()) return;
        (find('[data-fleet-agent="' + CSS.escape(selected?.id || '') + '"]') || find('#agentsSearch')).focus({preventScroll:true});
      } catch (error) { if (live()) find('#agentsStatus').textContent = error.message; }
    }
    async function renderTool(force = false) {
      if (!live()) return;
      if(state.section==='edr'){dismissTool();if(selected)await openDetails(selected.id,'protection');return;}
      const action = actions.find(item => item.section === state.section && (!item.mode || item.mode === remoteMode));
      const panel = find('#agentToolPanel'), host = find('#agentToolHost');
      root.dataset.activeAction = action?.id || '';
      if (!action) {
        dismissTool();
        host.replaceChildren(); renderedSection = null; draw(); return;
      }
      find('#agentToolTitle').textContent = action.label;
      panel.hidden = false;
      if (!panel.open) { panel.showModal(); find('#agentToolClose').focus({preventScroll:true}); }
      if (!force && renderedSection === state.section && renderedAgent === selected?.id && renderedMode === remoteMode && host.firstChild) { draw(); return; }
      renderedSection = state.section; renderedAgent = selected?.id; renderedMode = remoteMode;
      host.className = ''; host.replaceChildren();
      draw();
      if (isScanSection(state.section)) await renderScanWorkspace(host);
      else if (state.section === 'remote') { remoteDesktopWorkspace.preferMode(remoteMode); await remoteDesktopWorkspace.render(host); }
    }
    find('#agentToolClose').onclick = closeTool;
    const closeRecord=async()=>{if(await protectionControls.beforeLeave()&&live())dismissDetails(true);};
    find('#agentDetailsClose').onclick = closeRecord;
    find('#agentDetailsRefresh').onclick = async()=>{
      // Say that it ran: with an offline poste nothing else changes on screen.
      const label=find('#agentDetailsRefresh span');label.textContent='Actualisation…';
      try{await refresh();await protectionControls.refresh();}
      finally{label.textContent=stale?'Échec, réessayer':'Actualisé à '+new Date().toLocaleTimeString('fr-FR');setTimeout(()=>{label.textContent='Actualiser';},4000);}
    };
    find('#agentDetailsPanel').addEventListener('input', event => { if (event.target.matches?.('[data-software-search]')) { softwareView.query = event.target.value; paintSoftware(); } }, {signal});
    find('#agentDetailsPanel').addEventListener('cancel', event => { event.preventDefault(); closeRecord(); }, {signal});
    find('#agentDetailsPanel').addEventListener('keydown', event => event.stopPropagation(), {signal});
    find('#agentDetailsBody').onclick = async event => {
      const tab=event.target.closest('[data-record-tab]');if(tab){selectRecordTab(tab.dataset.recordTab);return;}
      const log=event.target.closest('[data-record-journal]');if(log){if(!log.disabled)openJournal(detailAgentId);return;}
      const pane=event.target.closest('[data-open-record-pane]');if(pane){if(pane.dataset.timelinePreset)timelinePreset=pane.dataset.timelinePreset;selectRecordTab(pane.dataset.openRecordPane);return;}
      const update = event.target.closest('[data-agent-install-update]');
      if(update){if(!update.disabled)updateAgent(update.dataset.agentInstallUpdate);return;}
      const uninstall=event.target.closest('[data-record-uninstall]');if(uninstall){const id=uninstall.dataset.recordUninstall;if(!await protectionControls.beforeLeave())return;dismissDetails();openAgentRemovalInterface({agentId:id,onClose:()=>{if(live())openDetails(id);}});return;}
      const revoke=event.target.closest('[data-record-revoke]');if(revoke){if(!revoke.disabled)revokeAgent(revoke.dataset.recordRevoke);return;}
      const riskToggle = event.target.closest('[data-software-risk]');
      if (riskToggle) { softwareView.onlyRisk = !softwareView.onlyRisk; paintSoftware(); return; }
      const fixButton = event.target.closest('[data-software-fix]');
      if (fixButton) { fixSoftware(fixButton.dataset.softwareFix); return; }
      const refreshVulns = event.target.closest('[data-vuln-refresh]');
      if (refreshVulns) { if (!refreshVulns.disabled) syncVulns(true); return; }
      const paneButton = event.target.closest('[data-journal-pane]');
      if (paneButton) {
        journalPane = paneButton.dataset.journalPane;
        for (const button of root.querySelectorAll('[data-journal-pane]')) button.setAttribute('aria-pressed', String(button.dataset.journalPane === journalPane));
        find('[data-agent-timeline]').hidden = journalPane !== 'timeline'; find('[data-agent-journal]').hidden = journalPane !== 'journal';
        if (journalPane === 'timeline') timelineView.at = 0;
        syncJournal(); syncTimeline(); return;
      }
      const more = event.target.closest('[data-timeline-more]');
      if (more) { if (!more.disabled) syncTimeline(true); return; }
      const filter = event.target.closest('[data-timeline-filter]');
      if (filter) { timelineView.filter = filter.dataset.timelineFilter; paintTimeline(); return; }
      if (event.target.closest('[data-timeline-export]')) { exportTimeline(); return; }
      const ignoreButton = event.target.closest('[data-timeline-ignore]');
      if (ignoreButton) { ignoreEvent(ignoreButton); return; }
      const removeRule = event.target.closest('[data-ignore-remove]');
      if (removeRule) { removeIgnoreRule(removeRule); return; }
      if (event.target.closest('[data-timeline-ack]')) { acknowledgeAlerts(); return; }
      const ackOne = event.target.closest('[data-timeline-ack-one]');
      if (ackOne) { acknowledgeOne(ackOne.dataset.timelineAckOne); return; }
      const deleteOne = event.target.closest('[data-timeline-delete-one]');
      if (deleteOne) { deleteTimelineKeys([deleteOne.dataset.timelineDeleteOne]); return; }
      if (event.target.closest('[data-timeline-delete]')) { deleteTimelineKeys([...timelineView.selected]); return; }
      const asr = event.target.closest('[data-asr-toggle]');
      if (asr) { if (!asr.disabled) toggleAsr(asr); return; }
      const single = event.target.closest('[data-function-toggle]');
      if (single) { if (!single.disabled) toggleFunction(single); return; }
      if (event.target.closest('[data-recovery-toggle]')) { toggleRecovery(); return; }
      const copyKey = event.target.closest('[data-recovery-copy]');
      if (copyKey) { const row=recoveryView.keys?.[Number(copyKey.dataset.recoveryCopy)]; if(row)appNotify(await copySecret(row.key)?'Clé copiée.':'Copie impossible : sélectionne la clé à la main.'); return; }
      const fix = event.target.closest('[data-agent-fix]');
      if (fix) { if (!fix.disabled) requestFix(fix); return; }
      const button = event.target.closest('[data-detail-action],[data-hero-action]');
      if (button && !button.disabled) runAction(button.dataset.detailAction||button.dataset.heroAction,detailAgentId);
    };
    async function revokeAgent(id){
      const agent=agents.find(row=>row.id===id);
      if(!agent||!live()||busy||stale||revoking||!can('agents.revoke',agent))return;
      const confirmed=await appConfirm('Révoquer l’accès de « '+agent.name+' » ? Ses scans et partages en cours seront arrêtés.',{title:'Révoquer ce poste',confirmLabel:'Révoquer l’accès',danger:true});
      if(!confirmed||!live()||revoking||stale||!can('agents.revoke',agent))return;
      revoking=true;revokeError=null;renderDetails();
      try{
        await WolfGuardCloud.agentRequest('agents/revoke',{id},{signal});if(!live())return;
        agents=agents.filter(row=>row.id!==id);protections.delete(id);
        if(selected?.id===id){selected=null;try{await setSetting('scanAgentId','');}catch{}dismissTool();}
        dismissDetails(true);draw();find('#agentsStatus').textContent='Accès de « '+agent.name+' » révoqué.';
      }catch(error){if(live())revokeError={id,message:error.message};}
      finally{revoking=false;if(live()){renderDetails();if(detailAgentId===id)find('[data-record-revoke]')?.focus({preventScroll:true});clearTimeout(timer);timer=setTimeout(refresh,30000);}}
    }
    find('#agentDetailsBody').addEventListener('keydown',event=>{
      const tab=event.target.closest('[data-record-tab]');if(!tab||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
      event.preventDefault();const tabs=[...find('#agentDetailsBody').querySelectorAll('[data-record-tab]')].map(button=>button.dataset.recordTab),index=tabs.indexOf(tab.dataset.recordTab);
      selectRecordTab(tabs[event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(['ArrowRight','ArrowDown'].includes(event.key)?1:tabs.length-1))%tabs.length],true);
    },{signal});
    find('#agentToolPanel').addEventListener('cancel', event => { event.preventDefault(); closeTool(); }, {signal});
    find('#agentToolPanel').addEventListener('keydown', event => event.stopPropagation(), {signal});
    groups.load().then(()=>{if(live()){groupsReady=true;draw();}}).catch(error=>{if(live())find('#agentsStatus').textContent='Sections indisponibles : '+error.message;});
    current = {root, key, renderTool, closeMenu, dismissTool, dismissDetails,openHistory,openDetails,beforeLeave:protectionControls.beforeLeave};
    // The fleet shell is usable immediately. Its server refresh must not hold
    // the shared navigation queue or prevent leaving the Security section.
    if(state.section==='security'){refresh().catch(console.error);return;}
    await refresh();
    await renderTool();
  }
  return {render, reset,openHistory:id=>current?.openHistory(id),openRecord:id=>current?.openDetails(id),beforeLeave:()=>current?.beforeLeave()??true};
})();
