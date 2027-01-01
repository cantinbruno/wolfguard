import {readFile,lstat,writeFile,mkdir,statfs} from 'node:fs/promises';
import path from 'node:path';
import {applyWebFilter,webFilterDigest} from './webfilter.mjs';
import {DnsFilterController} from './dns-system.mjs';
import {collectPosixEndpoint,executePosixEndpoint,collectPosixSoftware,hardenSummary} from './endpoint-posix.mjs';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {fixedProcess} from './network.mjs';
import {runPosixTool} from './maintenance-posix.mjs';
import {endpointPolicy,endpointSnapshot,softwareInventory,DEFAULT_ENDPOINT_POLICY,ENDPOINT_COMMANDS,ENDPOINT_FIXES,endpointTool,RESPONSE_TOOLS} from '../server/lib/wolfguard/endpoint-spec.mjs';
import {antivirusCommand} from '../server/lib/wolfguard/antivirus-spec.mjs';
import {collectPosixInventory} from './inventory-posix.mjs';
import {getAntivirusManager} from './antivirus.mjs';
import {hostname,userInfo,homedir} from 'node:os';
import {collectAgentLogs} from './recent-log.mjs';
import {AGENT_VERSION} from './version.mjs';
import {SystemWatch} from './watch.mjs';
import {runLanTool} from './lan.mjs';
import {snapshotFile,within} from './antivirus-store.mjs';

// Slow Windows checks (BitLocker, TPM, updates, SMB) run about once an hour; their last values are reused between runs.
const DEEP_FIELDS=['diskEncryption','secureBoot','tpm','smb1Enabled','guestEnabled','lastUpdateAt','pendingUpdates','localAdmins'];
const deepState={at:0,values:{},hardware:null};
export function resetDeepPosture(){deepState.at=0;deepState.values={};deepState.hardware=null;}
async function windowsReport(run,signal){
  const deep=Date.now()-deepState.at>3600000;
  const output=await run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./endpoint.ps1',import.meta.url)),'-Operation','collect',...(deep?['-Deep']:[])],{signal,timeout:deep?50000:25000,maxBytes:250000});
  const value=JSON.parse(output.replace(/^﻿/,''));
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid native report');
  if(value.posture&&typeof value.posture==='object'){
    if(deep){deepState.at=Date.now();deepState.values=Object.fromEntries(DEEP_FIELDS.filter(field=>field in value.posture).map(field=>[field,value.posture[field]]));}
    else value.posture={...value.posture,...deepState.values};
  }
  // Static hardware details come with the deep run and are merged into the inventory on every run.
  if(deep&&value.inventoryExtra&&typeof value.inventoryExtra==='object')deepState.hardware=value.inventoryExtra;
  if(deepState.hardware&&value.inventory&&typeof value.inventory==='object')value.inventory={...value.inventory,...deepState.hardware};
  delete value.inventoryExtra;
  return value;
}
// Installed software, collected rarely and sent apart from the protection report.
export async function collectSoftware({platform=process.platform,run=fixedProcess,signal}={}){
  let raw;
  if(platform==='win32'){
    const output=await run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./endpoint.ps1',import.meta.url)),'-Operation','software'],{signal,timeout:40000,maxBytes:400000});
    raw=JSON.parse(output.replace(/^﻿/,''));
  }else raw=await collectPosixSoftware({platform,run,signal});
  const inventory=softwareInventory(raw);
  return {...inventory,digest:createHash('sha256').update(JSON.stringify(inventory.items)).digest('hex')};
}

export async function collectRecoveryKeys({run=fixedProcess,signal}={}){
  const output=await run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./endpoint.ps1',import.meta.url)),'-Operation','recovery'],{signal,timeout:30000,maxBytes:16000});
  return JSON.parse(output.replace(/^\uFEFF/,'')).keys||[];
}

export async function collectEndpoint({platform=process.platform,run=fixedProcess,signal,antivirus}={}){
  if(platform!=='win32')return endpointSnapshot(await collectPosixEndpoint({platform,run,signal}));
  const manager=antivirus||getAntivirusManager();
  const [native,antivirusState]=await Promise.allSettled([
    windowsReport(run,signal),
    Promise.resolve().then(()=>manager.snapshot())
  ]);
  signal?.throwIfAborted();
  const value=native.status==='fulfilled'?native.value:{supported:true,provider:'WolfGuard Antivirus / ClamAV',canEnforce:false,firewall:'unknown',events:[],warnings:[]};
  const warnings=[...(Array.isArray(value.warnings)?value.warnings:[])];
  if(native.status==='rejected')warnings.unshift('Collecte Windows indisponible : inventaire, pare-feu et surveillance système non confirmés. Nouvelle tentative automatique.');
  if(antivirusState.status==='rejected')warnings.unshift('État du moteur WolfGuard indisponible. Les informations Windows restent transmises.');
  const own=antivirusState.status==='fulfilled'?antivirusState.value:null;
  const events=(Array.isArray(value.events)?value.events:[]).filter(row=>typeof row?.id==='string'&&Number.isFinite(Date.parse(row.occurredAt))).map(row=>({...row,id:createHash('sha256').update(row.id).digest('hex'),occurredAt:Date.parse(row.occurredAt)}));
  let fallbackUser='';try{fallbackUser=(process.env.USERDOMAIN?process.env.USERDOMAIN+'\\':'')+userInfo().username;}catch{}
  return endpointSnapshot({...value,inventory:{hostname:hostname(),agentUser:fallbackUser,...value.inventory},warnings,...(own?{wolfguardAntivirus:own}:{}),collectedAt:Date.now(),platform,activeThreats:own?own.quarantine.filter(row=>row.status==='detected').length:value.activeThreats,events:[...events,...(manager.events?.values()||[])].slice(-100)});
}
// Maintenance tools of the poste record. The diagnosis is read here; the rest runs one fixed branch of endpoint.ps1.
async function diagnose({platform,run,signal,antivirus}){
  const rows=[],add=(check,ok,detail)=>rows.push({check,ok,detail});
  add('Agent',true,'Version '+AGENT_VERSION.slice(0,8)+' · démarré il y a '+Math.round(process.uptime()/3600)+' h');
  const memory=Math.round(process.memoryUsage().rss/1048576);add('Mémoire de l’agent',memory<400,memory+' Mo');
  try{const disk=await statfs(path.parse(homedir()).root),free=disk.bavail*disk.bsize/1073741824;add('Disque système',free>=5,free.toFixed(1).replace('.',',')+' Go libres');}catch{add('Disque système',false,'espace libre non lu');}
  if(platform==='win32')try{add('PowerShell',true,(await run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command','$PSVersionTable.PSVersion.ToString()'],{signal,timeout:20000,maxBytes:200})).trim());}catch{add('PowerShell',false,'ne répond pas : les relevés Windows échouent');}
  try{const manager=antivirus||getAntivirusManager();await manager.load?.();const state=manager.state||{};add('WolfGuard Antivirus',!!state.installed&&manager.enabled!==false,!state.installed?'moteur non installé':manager.enabled===false?'surveillance en pause':'actif');}catch{add('WolfGuard Antivirus',false,'état non lu');}
  const bad=rows.filter(row=>!row.ok).length;
  return {ok:true,code:'DONE',message:bad?bad+' point(s) à regarder.':'Aucun problème trouvé.',rows};
}
const TOOL_DONE={'tool-services':'Services lus.','tool-processes':'Processus lus.','tool-events':'Journal Windows lu.','tool-updates':'Mises à jour recherchées.','tool-admins':'Administrateurs lus.','svc-start':'Service démarré.','svc-stop':'Service arrêté.','svc-restart':'Service redémarré.','proc-kill':'Processus arrêté.','winget-upgrade':'Logiciel mis à jour.','winget-fix':'Logiciel mis à jour.','winget-install':'Logiciel installé.','winget-uninstall':'Logiciel désinstallé.','windows-update':'Mises à jour Windows installées.'};
const TOOL_FAILED={ADMIN_REQUIRED:'Droits administrateur requis : relance l’agent en administrateur.',PROTECTED_PROCESS:'Ce processus fait tourner Windows ou l’agent : il n’est pas arrêté.',NO_WINGET:'winget (App Installer) est absent de ce poste.',NO_UPDATE:'winget ne propose aucune mise à jour pour ce logiciel. Mets-le à jour depuis son propre menu ou le site de l’éditeur.',AMBIGUOUS:'Plusieurs logiciels portent ce nom : choisis-le dans « Mises à jour disponibles ».'};
export function toolMessage(name,out){
  const detail=String(out?.detail||'');
  if(!out?.ok)return TOOL_FAILED[detail]||'Échec'+(detail?' : '+detail:'.');
  if(name==='windows-update')return out.code==='NOTHING'?'Windows est déjà à jour.':(out.code==='PARTIAL'?'Une partie des mises à jour a échoué.':TOOL_DONE[name])+(detail==='REBOOT'?' Redémarrage nécessaire : le poste n’est pas redémarré automatiquement.':'');
  if(name==='tool-updates'&&detail==='NO_WINGET')return 'Mises à jour Windows recherchées. winget est absent de ce poste.';
  return TOOL_DONE[name]+(detail&&name.startsWith('winget-')?' '+detail:'');
}
// Incident response: response.ps1 has one fixed branch per action, and the argument matched the pattern of endpoint-spec.mjs.
const RESPONSE_DONE={'tool-hunt':'Recherche de traces terminée.','tool-evidence':'Preuves rassemblées.','tool-drivers':'Pilotes et BIOS lus.','tool-shares':'Partages lus.','tool-wifi':'Réseaux Wi-Fi lus.','tool-dns':'Serveurs DNS comparés.','net-isolate':'Poste isolé : seul WolfGuard reste joignable.','net-release':'Poste de nouveau relié au réseau.','harden-on':'Protection appliquée.','harden-off':'Réglages d’origine remis.','lost-mode':'Le poste redémarre dans une minute et demandera la clé BitLocker.'};
const RESPONSE_FAILED={ADMIN_REQUIRED:TOOL_FAILED.ADMIN_REQUIRED,ALREADY_ISOLATED:'Ce poste est déjà isolé.',NOT_ISOLATED:'Ce poste n’est pas isolé.',AGENT_NOT_FOUND:'Programme de l’agent non reconnu : rien n’a été changé.',COPY_FAILED:'Le pare-feu actuel n’a pas pu être sauvegardé : rien n’a été changé.',RESTORE_FAILED:'Le pare-feu d’origine n’a pas pu être remis.',BITLOCKER_OFF:'BitLocker n’est pas actif sur ce poste : rien n’a été changé.',NO_RECOVERY_KEY:'La clé BitLocker gardée par WolfGuard n’ouvre plus ce disque : rien n’a été changé.',LOST_MODE_FAILED:'Windows a refusé le mode perdu.',WINDOWS_TOO_OLD:'Cette protection demande Windows 11 22H2 ou plus récent.'};
async function respond(action,arg,{run,signal,timeout=90000}){
  try{return JSON.parse((await run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./response.ps1',import.meta.url)),'-Action',action,...(arg?['-Arg',arg]:[])],{signal,timeout,maxBytes:900000})).replace(/^\uFEFF/,''));}
  catch{return null;}
}
// Rows kept until the answer fits in what the server accepts.
export function boundedRows(value,max=200000){
  const rows=[];let size=0;
  for(const row of Array.isArray(value)?value:[]){size+=Buffer.byteLength(JSON.stringify(row))+1;if(size>max)break;rows.push(row);}
  return rows;
}
async function reachable(origin,signal){
  for(let attempt=0;attempt<4;attempt++){
    try{const answer=await fetch(origin+'/api/status',{signal:AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(8000)])});if(answer.ok)return true;}catch{}
    await delay(3000,undefined,{signal}).catch(()=>{});
  }
  return false;
}
async function quarantineFile(encoded,{antivirus,platform}){
  const file=Buffer.from(encoded,'base64url').toString('utf8'),manager=antivirus||getAntivirusManager();
  const refuse=message=>({ok:false,code:'FAILED',message});
  if(!path.isAbsolute(file)||/[\u0000-\u001f]/.test(file))return refuse('Chemin de fichier invalide.');
  const target=path.resolve(file),kept=platform==='win32'?[process.env.SystemRoot||'C:\\Windows',process.execPath&&path.dirname(process.execPath)]:['/bin','/sbin','/usr','/lib','/etc','/System'];
  // Moving a file of Windows or of the agent would break the poste.
  if([...kept,path.dirname(fileURLToPath(import.meta.url))].filter(Boolean).some(root=>within(target,root)))return refuse('Ce fichier appartient au système ou à l’agent : il n’est pas déplacé.');
  try{
    await manager.load?.();await manager.prepare?.();
    const record=await manager.store.quarantine(await snapshotFile(target,manager.scope),'Mis en quarantaine à la demande',manager.scope);manager.event?.(record);
    return record.status==='quarantined'?{ok:true,code:'DONE',message:'Fichier en quarantaine : '+path.basename(target)+'. Il peut être restauré depuis la fiche.'}:refuse(record.message||'Le fichier n’a pas pu être déplacé.');
  }catch(error){return refuse(error.code==='ENOENT'?'Fichier introuvable sur ce poste.':String(error.message).slice(0,300));}
}
async function runResponse({name,arg},{platform,run,signal,antivirus,origin}){
  if(name==='file-quarantine')return quarantineFile(arg,{antivirus,platform});
  if(platform!=='win32')return {ok:false,code:'UNSUPPORTED',message:'Cette action est disponible sur Windows uniquement.'};
  const out=await respond(name.replace(/^tool-/,''),arg,{run,signal,timeout:name==='tool-search'||name==='tool-drivers'?300000:120000});
  if(!out)return {ok:false,code:'ACTION_FAILED',message:'Windows n’a pas répondu à temps.'};
  const detail=String(out.detail||'');
  if(!out.ok)return {ok:false,code:'FAILED',message:RESPONSE_FAILED[detail]||'Échec'+(detail?' : '+detail.slice(0,300):'.')};
  // An isolated poste that cannot reach WolfGuard could never be freed from here: the firewall is put back at once.
  if(name==='net-isolate'&&!await reachable(origin,signal)){
    const back=await respond('net-release','',{run,signal});
    return {ok:false,code:'FAILED',message:back?.ok?'Isolement annulé : WolfGuard n’était plus joignable depuis ce poste.':'WolfGuard n’est plus joignable et le pare-feu n’a pas pu être remis. Interviens sur le poste.'};
  }
  const rows=boundedRows(out.rows);
  const message=name==='tool-search'?(rows.length?rows.length+' trace(s) trouvée(s).':'Aucune trace trouvée.')+' '+detail
    :name.startsWith('harden-')?(out.code==='NOTHING'?'Rien à changer.':RESPONSE_DONE[name]+' '+detail+' réglage(s), complets après un redémarrage.')
    :name==='tool-wifi'&&detail==='NO_SCAN'?'Réseaux mémorisés lus. Aucun réseau à portée : pas de carte Wi-Fi, ou localisation Windows désactivée.'
    :RESPONSE_DONE[name]+(rows.length<(out.rows||[]).length?' Liste raccourcie.':'');
  return {ok:true,code:String(out.code||'').slice(0,40),message,rows};
}
async function runTool(tool,{platform,run,signal,antivirus,origin}){
  if(RESPONSE_TOOLS.includes(tool.name))return runResponse(tool,{platform,run,signal,antivirus,origin});
  if(tool.name.startsWith('lan-')){const out=await runLanTool(tool,{signal});return {...out,rows:boundedRows(out.rows)};}
  if(tool.name==='tool-diagnose')return diagnose({platform,run,signal,antivirus});
  if(platform!=='win32')return runPosixTool(tool,{platform,run,signal});
  // Under the 20 minutes an action stays assigned to the poste (WAKE_MS on the server).
  const timeout=tool.name==='windows-update'?1080000:tool.name.startsWith('winget-')?600000:tool.name==='tool-updates'?300000:60000;
  let out;
  try{out=JSON.parse((await run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./endpoint.ps1',import.meta.url)),'-Operation','tool','-Tool',tool.name.replace(/^tool-/,''),...(tool.arg?['-Arg',tool.arg]:[])],{signal,timeout,maxBytes:600000})).replace(/^﻿/,''));}
  catch{return {ok:false,code:'ACTION_FAILED',message:'Windows n’a pas répondu à temps.'};}
  return {ok:out?.ok===true,code:String(out?.code||'').slice(0,40),message:toolMessage(tool.name,out),rows:Array.isArray(out?.rows)?out.rows:[]};
}
export async function executeEndpointAction(action,policy=DEFAULT_ENDPOINT_POLICY,{platform=process.platform,run=fixedProcess,signal,antivirus,origin='https://wolfguard-api.wgapi-k4x7q2.workers.dev'}={}){
  if(antivirusCommand(action)){
    const manager=antivirus||getAntivirusManager();
    if(platform!=='win32'&&!await manager.engine.paths().catch(()=>null))return {ok:false,code:'ENGINE_REQUIRED',message:'Installe ClamAV sur ce poste (bouton « Configurer la protection complète ») pour activer WolfGuard Antivirus.'};
    return manager.execute(action,{signal});
  }
  const tool=endpointTool(action);
  if(tool)return runTool(tool,{platform,run,signal,antivirus,origin});
  if(!ENDPOINT_COMMANDS.includes(action))throw new Error('Action de protection inconnue.');
  if(action==='harden'){
    if(platform!=='win32')return executePosixEndpoint(action,policy,{platform,run,signal});
    let result;
    try{result=JSON.parse(await run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./endpoint.ps1',import.meta.url)),'-Operation','harden',...(policy?.asr===false?['-NoAsr']:[]),...(policy?.firewall===false?['-NoFirewall']:[])],{signal,timeout:120000,maxBytes:32000}));}
    catch{return {ok:false,code:'ACTION_FAILED',message:'La configuration de la protection n’a pas pu être confirmée par Windows.'};}
    if(result?.ok===false)return result;
    const steps=Array.isArray(result?.steps)?result.steps:[];
    // WolfGuard Antivirus stays on guard next to Windows' own protections: resumed if paused, installed if missing.
    const manager=antivirus||getAntivirusManager();
    try{
      await manager.load?.();
      const state=manager.state||{};
      if(policy?.engine===false)steps.push({name:'WolfGuard Antivirus',ok:true,detail:'désactivé pour ce poste'});
      else if(state.installed&&!manager.enabled){const done=await manager.execute('av-resume',{signal});steps.push({name:'WolfGuard Antivirus',ok:!!done?.ok,detail:done?.ok?'surveillance reprise':String(done?.message||'').slice(0,60)});}
      else if(!state.installed){manager.execute('av-install',{signal}).catch(()=>{});steps.push({name:'WolfGuard Antivirus',ok:true,detail:'installation lancée'});}
      else steps.push({name:'WolfGuard Antivirus',ok:true,detail:'actif'});
    }catch{steps.push({name:'WolfGuard Antivirus',ok:false,detail:'état non confirmé'});}
    return hardenSummary(steps);
  }
  if(ENDPOINT_FIXES.includes(action)){
    if(platform!=='win32')return {ok:false,code:'UNSUPPORTED',message:'Cette correction est disponible sur Windows uniquement.'};
    // The name comes from a fixed list: it selects a branch of the script, it is never interpolated.
    return JSON.parse(await run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./endpoint.ps1',import.meta.url)),'-Operation','fix','-Fix',action.slice(4)],{signal,timeout:60000,maxBytes:16000}));
  }
  if(action==='clean'){
    if(platform!=='win32')return {ok:false,code:'UNSUPPORTED',message:'Le nettoyage est disponible sur Windows uniquement.'};
    return JSON.parse((await run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./endpoint.ps1',import.meta.url)),'-Operation','clean'],{signal,timeout:600000,maxBytes:16000})).replace(/^\uFEFF/,''));
  }
  if(action==='collect-logs')return {ok:true,message:'Journal de l’agent envoyé.',logs:await collectAgentLogs({platform,version:AGENT_VERSION})};
  if(action==='quick-scan'&&platform==='win32')return (antivirus||getAntivirusManager()).execute('av-quick',{signal});
  if(action==='refresh')return {ok:true,message:'Actualisation de la protection demandée.'};
  if(platform!=='win32')return executePosixEndpoint(action,policy,{platform,run,signal});
  return JSON.parse(await run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./endpoint.ps1',import.meta.url)),'-Operation',action],{input:JSON.stringify(endpointPolicy(policy)),signal,timeout:action==='quick-scan'?180000:30000,maxBytes:16000}));
}
export function boundedEndpointReport(snapshot,events,appliedRevision){
  const report={...snapshot,events:[...events],appliedRevision};
  if(snapshot.wolfguardAntivirus)report.wolfguardAntivirus={...snapshot.wolfguardAntivirus,quarantine:[...snapshot.wolfguardAntivirus.quarantine],quarantineTotal:snapshot.wolfguardAntivirus.quarantine.length};
  while(Buffer.byteLength(JSON.stringify(report))>240000&&report.events.length)report.events.pop();
  while(Buffer.byteLength(JSON.stringify(report))>240000&&report.wolfguardAntivirus?.quarantine.length)report.wolfguardAntivirus.quarantine.pop();
  if(Buffer.byteLength(JSON.stringify(report))>240000)throw new Error('Le relevé de protection dépasse la limite autorisée.');
  return report;
}
// Keep observations queued until the relay confirms receipt. Unknown states
// cannot resolve an incident: only a confirmed enabled state does so.
// Posture settings whose change is worth a line in the poste timeline: [value that is a weakness, label].
const POSTURE_WATCH={diskEncryption:['no','Chiffrement du disque'],secureBoot:['no','Démarrage sécurisé'],rdpEnabled:['yes','Bureau à distance'],uacEnabled:['no','Contrôle de compte (UAC)'],autoLogon:['yes','Ouverture de session automatique'],guestEnabled:['yes','Compte invité'],smb1Enabled:['yes','SMBv1']};
const ASR_LABEL={off:'désactivées',audit:'en mode audit',block:'en blocage'};
export function protectionAlertQueue(){
  const active=new Map(),pending=new Map(),lastPosture=new Map();let sequence=0;
  const labels={antivirus:'Antivirus',realtime:'Protection en temps réel',firewall:'Pare-feu',signatures:'Signatures antivirus',wolfguard:'Moteur WolfGuard Antivirus'};
  function posture(snapshot){
    const at=snapshot.collectedAt,values=snapshot.posture;if(!values)return;
    const note=(key,title,detail,severity)=>{const event={id:createHash('sha256').update('posture:'+key+':'+at+':'+(++sequence)).digest('hex'),occurredAt:at,provider:'WolfGuard · conformité',title,detail,resource:'',status:'alert',severity};pending.set(event.id,event);};
    for(const [key,[weak,label]] of Object.entries(POSTURE_WATCH)){
      const value=values[key];if(!['yes','no'].includes(value))continue;
      const previous=lastPosture.get(key);lastPosture.set(key,value);
      if(previous!==undefined&&previous!==value&&value===weak)note(key,label+' : réglage dégradé','Changement détecté sur le poste : '+(previous==='yes'?'oui':'non')+' → '+(value==='yes'?'oui':'non')+'.',value===weak?'low':'info');
    }
    if(values.asrMode&&values.asrMode!=='unknown'){
      const previous=lastPosture.get('asrMode');lastPosture.set('asrMode',values.asrMode);
      if(previous!==undefined&&previous!==values.asrMode&&values.asrMode==='off')note('asrMode','Règles anti-ransomware '+ASR_LABEL[values.asrMode],'Mode précédent : '+ASR_LABEL[previous]+'.',values.asrMode==='off'?'low':'info');
    }
  }
  function observe(snapshot){
    posture(snapshot);
    if(!snapshot.supported)return [...pending.values()];
    const states={...Object.fromEntries(['antivirus','realtime','firewall','signatures'].map(key=>[key,snapshot[key]])),wolfguard:snapshot.wolfguardAntivirus?.installed&&snapshot.wolfguardAntivirus.enabled?(snapshot.wolfguardAntivirus.state==='error'?'disabled':snapshot.wolfguardAntivirus.state==='ready'?'enabled':'unknown'):'unknown'};
    for(const [key,state] of Object.entries(states)){
      const incident=active.get(key),at=snapshot.collectedAt;
      if(state==='disabled'&&!incident){
        const event={id:createHash('sha256').update('protection:'+key+':'+at+':'+(++sequence)).digest('hex'),occurredAt:at,provider:'WolfGuard · état du poste',title:labels[key]+(key==='signatures'?' à actualiser':key==='wolfguard'?' en erreur':' désactivé'+(key==='realtime'?'e':'')),detail:'État signalé par le relevé de protection du poste. Fournisseur : '+snapshot.provider,resource:'',status:'alert',severity:key==='signatures'?'medium':'high'};
        active.set(key,event);pending.set(event.id,event);
      }else if(state==='enabled'&&incident){
        const minutes=Math.max(1,Math.round((at-incident.occurredAt)/60000)),lasted=minutes<120?minutes+' min':Math.round(minutes/60)+' h';
        const restored={...incident,title:String(incident.title).startsWith('Résolu : ')?incident.title:'Résolu : '+incident.title,status:'info',severity:'info',detail:incident.detail+' · Rétabli après '+lasted+', le '+new Date(at).toLocaleString('fr-FR')+'.'};
        pending.set(incident.id,restored);
        // The incident above is closed in place: no separate "restored" line in the journal.
        active.delete(key);
      }
    }
    while(pending.size>100)pending.delete(pending.keys().next().value);
    return [...pending.values()];
  }
  return {observe,push(event){pending.set(event.id,event);},acknowledge(events){for(const event of events)if(JSON.stringify(pending.get(event.id))===JSON.stringify(event))pending.delete(event.id);}};
}
// Run marker: lets the agent report its own interruptions (crash, stop, long pause) in the poste timeline.
export function runStatePath(env=process.env,platform=process.platform,home=homedir()){
  const base=env.WOLFGUARD_AGENT_HOME&&path.isAbsolute(env.WOLFGUARD_AGENT_HOME)?env.WOLFGUARD_AGENT_HOME:platform==='win32'?path.join(env.LOCALAPPDATA||path.join(home,'AppData','Local'),'WolfGuardAgent'):platform==='darwin'?path.join(home,'Library','Application Support','WolfGuardAgent'):path.join(env.XDG_CONFIG_HOME&&path.isAbsolute(env.XDG_CONFIG_HOME)?env.XDG_CONFIG_HOME:path.join(home,'.config'),'WolfGuardAgent');
  return path.join(base,'run-state.json');
}
export async function interruptionEvent(file,now=Date.now(),read=readFile){
  let state=null;try{state=JSON.parse(await read(file,'utf8'));}catch{}
  if(!state||!Number.isSafeInteger(state.lastAt)||state.lastAt>now)return null;
  const gap=now-state.lastAt,minutes=Math.max(1,Math.round(gap/60000));
  const title=state.clean===false&&gap>180000?'Agent relancé après un arrêt inattendu':state.clean===true&&gap>20*60000?'Agent relancé après un arrêt':null;
  if(!title)return null;
  return {id:createHash('sha256').update('agent-restart:'+state.lastAt+':'+now).digest('hex'),occurredAt:now,provider:'WolfGuard · agent',title,detail:'Dernier signe de vie de l’agent il y a '+minutes+' minute'+(minutes>1?'s':'')+'.',resource:'',status:'info',severity:state.clean===false?'medium':'low'};
}
async function writeRunState(file,clean){
  try{await mkdir(path.dirname(file),{recursive:true});await writeFile(file,JSON.stringify({lastAt:Date.now(),clean}),{mode:0o600});}catch{}
}
export async function runEndpointProtection(client,{signal,wakeHandler=null,baseline=false,onStatus=()=>{},collect=collectEndpoint,execute=executeEndpointAction,intervalMs=30000,onReport=()=>{},antivirus=process.platform==='win32'&&collect===collectEndpoint&&execute===executeEndpointAction?getAntivirusManager():null,software=collect===collectEndpoint?collectSoftware:null,recovery=collect===collectEndpoint&&process.platform==='win32'?collectRecoveryKeys:null,stateFile=collect===collectEndpoint?runStatePath():null,webfilter=collect===collectEndpoint&&execute===executeEndpointAction?applyWebFilter:null,dns=webfilter===applyWebFilter&&stateFile?new DnsFilterController({run:fixedProcess,stateFile:path.join(path.dirname(stateFile),'dns-filter.json')}):null,watch=stateFile&&process.platform==='win32'?new SystemWatch({file:path.join(path.dirname(stateFile),'watch-state.json'),collect:({signal})=>respond('watch','',{run:fixedProcess,signal})}):null}={}){
  let webFilterReport=null,dnsCode='',hostsCode='',webFilterDone='',dnsNote='',webFilterAt=0,webFilterNote='',webFilterFails=0,softwareAt=0,softwareDigest='',softwareSentAt=0,inventorySentAt=0,baselineAt=0,baselineNote='',recoveryAt=0,recoverySent='',recoverySentAt=0,asrApplied=null,firewallApplied=null,engineApplied=null;
  // The platform baseline (firewall, Defender, hardening, updates…) is applied on start and re-applied every 6 hours when the poste is in protect mode.
  const baselineAuto=baseline===true;
  let policy={...DEFAULT_ENDPOINT_POLICY},revision=0,appliedRevision=0,lastAttempt=0;const sent=new Map();
  const alerts=protectionAlertQueue();
  if(stateFile){const event=await interruptionEvent(stateFile);if(event)alerts.push(event);await writeRunState(stateFile,false);}
  let pending=null;antivirus?.start({signal});
  try{
  while(!signal?.aborted){
    try{
      if(!process.env.WOLFGUARD_PROTECTION_MARKER&&process.platform!=='win32'&&client.agentId&&process.getuid?.()>0){
        const base=process.platform==='darwin'?'/Library/Application Support/WolfGuardAgent':'/var/lib/wolfguard-agent',directory=base+'/'+process.getuid(),marker=directory+'/protection-heartbeat.json';
        try{const [parent,folder,file]=await Promise.all([lstat(base),lstat(directory),lstat(marker)]);if(parent.uid===0&&!(parent.mode&0o022)&&!parent.isSymbolicLink()&&folder.uid===0&&!(folder.mode&0o022)&&file.uid===0&&!(file.mode&0o022)&&!folder.isSymbolicLink()&&!file.isSymbolicLink()){const heartbeat=JSON.parse(await readFile(marker,'utf8'));if(heartbeat.agentId===client.agentId&&Date.now()-heartbeat.at<120000){
            // The administrator component reports the protection; this agent still sends the inventory, which it can read.
            if(Date.now()-inventorySentAt>10*60000){inventorySentAt=Date.now();try{await client.post('edr/inventory',{inventory:await collectPosixInventory({platform:process.platform,run:fixedProcess,signal})},{signal});}catch(error){if(signal?.aborted)break;}}
            await delay(intervalMs,undefined,{signal}).catch(()=>{});continue;}}}catch{}
      }
      if(stateFile)await writeRunState(stateFile,false);
      let snapshot=await collect({signal,antivirus});
      if(snapshot.wolfguardAntivirus)snapshot={...snapshot,wolfguardAntivirus:{...snapshot.wolfguardAntivirus,commandId:pending?.id||''}};
      // What the web filter really does on this poste (state of the previous cycle), shown on the poste record.
      if(webFilterReport)snapshot={...snapshot,webFilter:webFilterReport};
      if(watch)try{for(const event of await watch.events({signal}))alerts.push(event);}catch(error){if(signal?.aborted)break;}
      const dnsEvents=dns?dns.events():[];
      const events=[...alerts.observe(snapshot),...dnsEvents,...snapshot.events.filter(row=>sent.get(row.id)!==JSON.stringify(row))].slice(0,100);
      const report=boundedEndpointReport(snapshot,events,appliedRevision);
      const response=await client.post('edr/report',report,{signal});
      alerts.acknowledge(report.events);dns?.acknowledge(report.events);
      for(const row of report.events)sent.set(row.id,JSON.stringify(row));while(sent.size>5000)sent.delete(sent.keys().next().value);
      await onReport();
      // Installed software: collected at most hourly, sent only when it changed (or once a day as a heartbeat).
      if(software&&Date.now()-softwareAt>3600000){
        softwareAt=Date.now();
        try{
          const {digest,...inventory}=await software({signal});
          if(digest!==softwareDigest||Date.now()-softwareSentAt>20*3600000){await client.post('edr/software',inventory,{signal});softwareDigest=digest;softwareSentAt=Date.now();}
        }catch(error){if(signal?.aborted)break;if(error.status===401||error.status===403)throw error;}
      }
      // BitLocker recovery keys: read at most hourly, sent when they change (or once a day).
      if(recovery&&Date.now()-recoveryAt>3600000){
        recoveryAt=Date.now();
        try{
          const keys=await recovery({signal}),value=JSON.stringify(keys);
          if(keys.length&&(value!==recoverySent||Date.now()-recoverySentAt>20*3600000)){await client.post('edr/recovery',{keys},{signal});recoverySent=value;recoverySentAt=Date.now();}
        }catch(error){if(signal?.aborted)break;if(error.status===401||error.status===403)throw error;}
      }
      policy=endpointPolicy(response.policy);revision=response.revision;
      if(baselineAuto&&policy.mode==='protect'&&!pending&&Date.now()-baselineAt>(baselineAt?6*3600000:90000)){
        baselineAt=Date.now();
        try{
          const result=await execute('harden',policy,{signal,antivirus});
          // Only a real problem is reported, once: a poste without administrator rights simply cannot apply it.
          if(result&&result.ok===false&&result.code!=='ADMIN_REQUIRED'&&result.message&&result.message!==baselineNote){
            baselineNote=result.message;
            alerts.push({id:createHash('sha256').update('baseline:'+baselineAt).digest('hex'),occurredAt:baselineAt,provider:'WolfGuard · protection',title:'Protection : des réglages n’ont pas pu être appliqués',detail:result.message.slice(0,500),resource:'',status:'alert',severity:'low'});
          }else if(result?.ok)baselineNote='';
        }catch(error){if(signal?.aborted)break;}
      }
      // Anti-ransomware rules: a switch made on the poste record is applied at the next contact, without waiting for the baseline.
      if(baselineAuto&&process.platform==='win32'&&policy.mode==='protect'&&!pending&&policy.asr!==asrApplied){
        if(asrApplied!==null||policy.asr===false)try{await execute(policy.asr===false?'fix-asr-off':'fix-asr-block',policy,{signal,antivirus});}catch(error){if(signal?.aborted)break;}
        asrApplied=policy.asr;
      }
      // Firewall and WolfGuard engine switched off or on again for this poste: same rule as above.
      if(baselineAuto&&process.platform==='win32'&&policy.mode==='protect'&&!pending){
        const firewall=policy.firewall!==false,engine=policy.engine!==false;
        try{
          if(firewall!==firewallApplied){if(firewallApplied!==null||!firewall)await execute(firewall?'fix-firewall-on':'fix-firewall-off',policy,{signal,antivirus});firewallApplied=firewall;}
          if(engine!==engineApplied){if(engineApplied!==null||!engine)await execute(engine?'av-resume':'av-pause',policy,{signal,antivirus});engineApplied=engine;}
        }catch(error){if(signal?.aborted)break;}
      }
      // Web filter: domains (hosts file) and addresses (firewall) are reconciled when the policy changes and every 6 hours.
      let dnsActive=false;
      if(dns){
        try{
          const origin=new URL(client.origin||'https://localhost').hostname.toLowerCase();
          const state=await dns.reconcile(policy.webFilter,{protectedHosts:[origin,'wolfguard.wavetools.fr','github.com','githubusercontent.com'],signal});
          dnsActive=state.active===true;dnsCode=state.ok?'':state.code||'DNS_FAILED';
          if(state.ok)dnsNote='';
          else if(state.code!=='ADMIN_REQUIRED'&&state.message&&state.message!==dnsNote){
            dnsNote=state.message;
            alerts.push({id:createHash('sha256').update('dnsfilter:'+Date.now()).digest('hex'),occurredAt:Date.now(),provider:'WolfGuard · filtrage web',title:'Filtrage web : filtre DNS non démarré',detail:state.message.slice(0,500),resource:'',status:'alert',severity:'low'});
          }
        }catch(error){if(signal?.aborted)break;}
      }
      if(webfilter&&!pending){
        // With the DNS filter active the domains are blocked (and logged) there; the hosts file only takes over when it is not running.
        const effective=dnsActive?{...policy.webFilter,domains:[]}:policy.webFilter;
        const extraAddresses=dns&&policy.webFilter?.enabled!==false&&policy.webFilter?.threats!==false?await dns.addresses?.({signal}).catch(()=>[])??[]:[];
        const digest=webFilterDigest(effective)+(dnsActive?':dns':'')+':ip'+extraAddresses.length;
        if(digest!==webFilterDone||Date.now()-webFilterAt>6*3600000){
          webFilterAt=Date.now();
          try{
            const origin=new URL(client.origin||'https://localhost').hostname.toLowerCase();
            const result=await webfilter(effective,{run:fixedProcess,signal,extraAddresses,protectedHosts:[origin,'wolfguard.wavetools.fr','github.com','githubusercontent.com']});
            hostsCode=result.ok?'':result.code||'FAILED';
            if(result.ok||result.code==='ADMIN_REQUIRED')webFilterDone=digest;
            webFilterFails=result.ok?0:webFilterFails+1;
            if(result.ok)webFilterNote='';
            // The next pass retries: only a failure that lasts is reported.
            else if(webFilterFails>1&&result.code!=='ADMIN_REQUIRED'&&result.message&&result.message!==webFilterNote){
              webFilterNote=result.message;
              alerts.push({id:createHash('sha256').update('webfilter:'+webFilterAt).digest('hex'),occurredAt:webFilterAt,provider:'WolfGuard · filtrage web',title:'Filtrage web : réglages non appliqués',detail:result.message.slice(0,500),resource:'',status:'alert',severity:'low'});
            }
          }catch(error){if(signal?.aborted)break;}
        }
      }
      {
        const wf=policy.webFilter||{},counts=dns?.counts||{};
        const state=!wf.enabled?'disabled':!dns&&!webfilter?'unsupported':dnsActive?'active':dnsCode==='ADMIN_REQUIRED'||hostsCode==='ADMIN_REQUIRED'?'admin-required':!hostsCode&&webfilter?'hosts':'dns-failed';
        webFilterReport={state,domains:state==='active'?counts.domains||0:(wf.domains||[]).length,threats:state==='active'?counts.threats||0:0,phishing:state==='active'?counts.phishing||0:0,addresses:(wf.addresses||[]).length,listAt:counts.listAt||0,
          message:state==='admin-required'?'Droits administrateur nécessaires sur le poste : le filtrage n’est pas appliqué.':state==='hosts'?'Filtre DNS non démarré : seuls les domaines ajoutés sont bloqués (fichier hosts), sans les listes publiques ni journal.':state==='dns-failed'?(dnsNote||webFilterNote||'Filtrage non appliqué.'):state==='active'?webFilterNote:''};
      }
      await antivirus?.setPolicy(policy.mode==='protect'&&policy.realtime?'protect':'observe');
      onStatus('Relevé de protection reçu par WolfGuard.',{state:'protection-connected'});
      if(response.cancelCommand&&pending?.id===response.cancelCommand)pending.controller.abort();
      if(response.command){
        const command=response.command;
        if(antivirusCommand(command.action)){
          const controller=new AbortController(),job={id:command.id,controller,promise:null};
          const jobSignal=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
          if(pending)throw new Error('Une opération antivirus est déjà attribuée.');
          pending=job;
          job.promise=(async()=>{
            let result;try{result=await execute(command.action,policy,{signal:jobSignal,antivirus});}catch(error){result={ok:false,message:jobSignal.aborted?'Action antivirus annulée.':String(error.message).slice(0,650)};}
            await client.post('edr/result',{id:command.id,lease:command.lease,...result},{signal});
          })().catch(()=>{if(!jobSignal.aborted)onStatus('Le résultat antivirus doit être confirmé par le prochain relevé.',{state:'protection-warning'});}).finally(()=>{if(pending===job)pending=null;});
        }else{
          let result;try{result=await execute(command.action,policy,{signal,...(client.origin?{origin:client.origin}:{})});}catch{result={ok:false,message:'L’action de protection n’a pas été confirmée.'};}
          await client.post('edr/result',{id:command.id,lease:command.lease,...result},{signal});lastAttempt=0;
          if(command.action==='fix-bitlocker')recoveryAt=0;
        }
      }
      if(policy.mode==='protect'&&snapshot.canEnforce&&(appliedRevision!==revision||Date.now()-lastAttempt>300000)){
        lastAttempt=Date.now();const result=await execute('enable-protection',policy,{signal});
        if(result.ok)appliedRevision=revision;
        else onStatus('La politique de protection nécessite une intervention sur le poste.',{state:'protection-warning'});
      }
    }catch(error){if(signal?.aborted)break;if(error.status===401||error.status===403)throw error;onStatus('La surveillance locale continue ; la remontée EDR sera retentée.',{state:'protection-offline'});}
    // The pause ends early when the agent learns that a protection action is waiting for this poste.
    const pause=new AbortController();wakeHandler?.(()=>pause.abort());if(antivirus)antivirus.wake=()=>pause.abort();
    await delay(typeof intervalMs==='function'?intervalMs():intervalMs,undefined,{signal:signal?AbortSignal.any([signal,pause.signal]):pause.signal}).catch(()=>{});
  }
  }finally{pending?.controller.abort();await pending?.promise;await dns?.shutdown();if(stateFile)await writeRunState(stateFile,true);}
}
