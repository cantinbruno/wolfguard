import {readFile,writeFile,rename,lstat,opendir,mkdir,unlink,stat} from 'node:fs/promises';
import {watch,existsSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes,createHash} from 'node:crypto';
import {ClamEngine,antivirusProcess} from './antivirus-engine.mjs';
import {AntivirusStore,privateDirectory,safeAncestors,snapshotFile,within,MAX_FILE_BYTES} from './antivirus-store.mjs';
import {antivirusCommand,antivirusSnapshot} from '../server/lib/wolfguard/antivirus-spec.mjs';
import {checkDecoys} from './decoys.mjs';
const provider='WolfGuard Antivirus / ClamAV';
// The whole machine is covered: every drive on Windows, the system folders where files live elsewhere.
function defaultScope({platform,home,temporary}){
  if(platform==='win32')return [path.parse(home).root];
  const own=[path.join(home,'Downloads'),path.join(home,'Desktop'),path.join(home,'Documents'),temporary];
  const system=platform==='darwin'?['/Users','/Applications','/Volumes','/private/tmp','/usr/local']:['/home','/root','/tmp','/var/tmp','/opt','/srv','/mnt','/media','/var/www','/usr/local'];
  return process.getuid?.()===0||platform==='darwin'?system.filter(dir=>existsSync(dir)):own;
}
// Noise that is never worth a scan: system logs and indexes, caches, our own data, partial files.
const SKIPPED_PATH=/[\\/](?:winsxs|\$recycle\.bin|system volume information|winevt|wer|inetcache|cache|code cache|gpucache|cache2|node_modules|\.git|windows defender|windows defender advanced threat protection|sru|prefetch|servicing|logs|catroot2|softwaredistribution[\\/]download)[\\/]/i;
const SKIPPED_EXTENSION=new Set(['.log','.etl','.evtx','.pf','.ldb','.lock','.swp','.db-wal','.db-shm','.sqlite-wal','.sqlite-shm','.crdownload','.part','.partial','.download','.tmp','.mui']);
const RISKY_EXTENSION=new Set(['.exe','.dll','.sys','.scr','.com','.bat','.cmd','.ps1','.psm1','.vbs','.vbe','.js','.jse','.wsf','.hta','.jar','.msi','.msp','.lnk','.docm','.xlsm','.pptm','.doc','.xls','.ppt','.docx','.xlsx','.pptx','.pdf','.zip','.rar','.7z','.iso','.img','.apk','.sh','.py','.pl','.rb','.php','.so','.dylib','.pkg','.dmg','.app','.deb','.rpm']);
const text=error=>String(error?.message||error||'Action antivirus non confirmée.').slice(0,650);
export function antivirusDirectory({platform=process.platform,env=process.env,home=homedir()}={}){
  const agent=env.WOLFGUARD_AGENT_HOME&&path.isAbsolute(env.WOLFGUARD_AGENT_HOME)?env.WOLFGUARD_AGENT_HOME:platform==='win32'?path.join(env.LOCALAPPDATA||path.join(home,'AppData','Local'),'WolfGuardAgent'):platform==='darwin'?path.join(home,'Library','Application Support','WolfGuardAgent'):path.join(env.XDG_CONFIG_HOME&&path.isAbsolute(env.XDG_CONFIG_HOME)?env.XDG_CONFIG_HOME:path.join(home,'.config'),'WolfGuardAgent');
  return path.join(agent,'antivirus');
}
export class AntivirusManager{
  constructor({directory=antivirusDirectory(),platform=process.platform,arch=process.arch,home=homedir(),temporary=tmpdir(),engine,store,run=antivirusProcess,scope,clock=Date.now,decoys=false}={}){
    this.decoys=decoys;
    this.directory=path.resolve(directory);this.platform=platform;this.arch=arch;this.clock=clock;this.run=run;this.home=home;this.temporary=temporary;this.allowed=new Map();this.hot=new Map();this.churn=new Map();this.watchers=[];this.hotBusy=false;this.hotTimer=null;
    this.scopeConfigured=!!scope;this.scopeDiscovered=false;this.walkCursor=null;this.completedPasses=0;this.skippedFiles=0;
    this.scope=[...new Set((scope||defaultScope({platform,home,temporary})).map(p=>path.resolve(p)))].filter(p=>!within(p,this.directory)&&p!==this.directory).slice(0,26);
    this.engine=engine||new ClamEngine(path.join(this.directory,'runtime'),{platform,arch,run});this.store=store||new AntivirusStore(path.join(this.directory,'quarantine'),{platform,run});
    this.state={version:1,capable:true,installed:false,enabled:false,state:'missing',engineVersion:'',signatureVersion:'',signatureAt:0,lastScanAt:0,lastUpdateAt:0,scannedFiles:0,pendingFiles:0,errors:0,message:'Le moteur WolfGuard Antivirus n’est pas encore installé.',scope:this.scope,quarantine:[]};
    this.enabled=false;this.paused=false;this.policyConfirmed=false;this.monitorAllowed=true;this.loaded=false;this.loadFailed=false;this.busy=false;this.scanAbort=null;this.operationAbort=null;this.cache=new Map();this.events=new Map();this.timer=null;this.lastUpdateAttempt=0;this.lastInstallAttempt=0;
  }
  async load(){
    if(this.loaded)return;this.loaded=true;
    const filename=path.join(this.directory,'state.json');
    try{await safeAncestors(filename);const info=await lstat(filename);if(!info.isFile()||info.size>16000)throw new Error('État antivirus local invalide.');const saved=JSON.parse(await readFile(filename,'utf8'));this.enabled=saved.enabled===true;this.paused=saved.paused===true||saved.paused===undefined&&saved.enabled===false;this.monitorAllowed=saved.monitorAllowed!==false;for(const key of ['lastUpdateAttempt','lastInstallAttempt'])if(Number.isSafeInteger(saved[key])&&saved[key]>=0)this[key]=saved[key];for(const key of ['lastScanAt','lastUpdateAt','scannedFiles','errors'])if(Number.isSafeInteger(saved[key])&&saved[key]>=0)this.state[key]=saved[key];}
    catch(error){if(error.code!=='ENOENT'){this.loadFailed=true;this.state.state='error';this.state.message=text(error);}}
    await this.loadAllowed();
    await this.forgetUnwantedDetections();
  }
  // "Potentially unwanted" verdicts (PUA.*) are no longer looked for: they flagged ordinary programs by the way they
  // were packed. Entries whose file never moved are forgotten (the file is still in place, only the copy is deleted);
  // files really isolated stay in quarantine until the owner restores or deletes them.
  async forgetUnwantedDetections(){
    try{for(const row of await this.store.list())if(row.status==='detected'&&!row.recoveryRequired&&String(row.threat).startsWith('PUA.'))await this.store.remove(row.id);}
    catch{ /* retried at the next start */ }
  }
  // Files the owner restored from quarantine are remembered by content: they are never isolated again on this poste.
  async loadAllowed(){
    try{
      const file=path.join(this.directory,'allowed.json');await safeAncestors(file);const info=await lstat(file);
      if(!info.isFile()||info.size>131072)return;
      for(const row of JSON.parse(await readFile(file,'utf8')))if(/^[a-f0-9]{64}$/.test(row?.sha256))this.allowed.set(row.sha256,{path:String(row.path||'').slice(0,300),at:Number(row.at)||0});
    }catch{ /* no list yet */ }
  }
  async saveAllowed(){
    try{
      const file=path.join(this.directory,'allowed.json'),temporary=path.join(this.directory,'allowed-'+randomBytes(16).toString('hex')+'.tmp');
      await safeAncestors(file);await writeFile(temporary,JSON.stringify([...this.allowed].map(([sha256,row])=>({sha256,...row}))),{flag:'wx',mode:0o600});await rename(temporary,file);
    }catch{ /* the file stays allowed for this session */ }
  }
  async allow(record){
    if(!/^[a-f0-9]{64}$/.test(record?.sha256||''))return;
    this.allowed.set(record.sha256,{path:String(record.path||'').slice(0,300),at:this.clock()});
    while(this.allowed.size>400)this.allowed.delete(this.allowed.keys().next().value);
    await this.saveAllowed();
  }
  async prepare(){
    await privateDirectory(this.directory);
    if(this.platform==='win32')await this.run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./antivirus-windows.ps1',import.meta.url)),'-Operation','secure','-Directory',this.directory],{timeout:20000,maxBytes:16000});
    await this.store.prepare();
    if(this.platform==='win32'&&!this.scopeConfigured&&!this.scopeDiscovered){
      const raw=await this.run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',"@(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { $_.DeviceID + '\\' }) | ConvertTo-Json -Compress"],{timeout:15000,maxBytes:4000});
      if(raw.trim()){const drives=JSON.parse(raw);const roots=(Array.isArray(drives)?drives:[drives]).filter(value=>typeof value==='string'&&/^[a-z]:[\\/]$/i.test(value)).map(value=>path.resolve(value));if(roots.length){this.scope=[...new Set(roots)].slice(0,26);this.state.scope=this.scope;this.walkCursor=null;this.scopeDiscovered=true;}}
    }
  }
  async persist(){
    const data={enabled:this.enabled,paused:this.paused,monitorAllowed:this.monitorAllowed,lastInstallAttempt:this.lastInstallAttempt,lastUpdateAttempt:this.lastUpdateAttempt,lastScanAt:this.state.lastScanAt,lastUpdateAt:this.state.lastUpdateAt,scannedFiles:this.state.scannedFiles,errors:this.state.errors};
    const file=path.join(this.directory,'state.json'),temporary=path.join(this.directory,'state-'+randomBytes(16).toString('hex')+'.tmp');
    await safeAncestors(file);await writeFile(temporary,JSON.stringify(data),{flag:'wx',mode:0o600});await rename(temporary,file);this.loadFailed=false;
  }
  async setPolicy(mode){await this.load();this.policyConfirmed=true;const allowed=mode==='protect';if(this.monitorAllowed!==allowed){this.monitorAllowed=allowed;if(!allowed){this.scanAbort?.abort();this.operationAbort?.abort();}if(this.state.installed&&!this.loadFailed)await this.persist();}}
  maintenanceEvent(title,status,detail){
    const at=this.clock(),id=createHash('sha256').update('wolfguard-maintenance:'+title+':'+at).digest('hex');
    this.events.set(id,{id,occurredAt:at,provider,title,detail,resource:'',status,severity:status==='failed'?'medium':'info'});while(this.events.size>100)this.events.delete(this.events.keys().next().value);
  }
  event(record){
    const status=record.status==='quarantined'?'quarantined':record.status==='restored'?'info':'alert';
    const event={id:createHash('sha256').update('wolfguard-av:'+record.id).digest('hex'),occurredAt:record.restoredAt||record.detectedAt,provider,title:record.status==='quarantined'?'Menace mise en quarantaine par WolfGuard':record.status==='restored'?'Fichier restauré depuis la quarantaine WolfGuard':'Menace détectée par WolfGuard',resource:record.path,detail:record.threat+(record.message?' · '+record.message:''),status,severity:status==='info'?'info':'high'};
    this.events.set(event.id,event);while(this.events.size>100)this.events.delete(this.events.keys().next().value);
  }
  async snapshot(){
    await this.load();
    await this.checkDecoys();
    try{
      const engine=await this.engine.paths();this.state.installed=!!engine;this.state.engineVersion=engine?.version||'';
      if(engine){const signatures=await this.engine.signatures();this.state.signatureAt=signatures.at;this.state.signatureVersion=signatures.version;this.state.quarantine=(await this.store.list()).sort((a,b)=>b.detectedAt-a.detectedAt);for(const row of this.state.quarantine)this.event(row);}
      if(!this.busy&&this.state.state!=='error'){
        const fresh=this.state.signatureAt&&this.clock()-this.state.signatureAt<=2*86400000;
        this.state.state=!engine?'missing':!this.enabled||!this.monitorAllowed?'paused':fresh&&this.scope.length?'ready':'error';
        if(!engine)this.state.message='Le moteur WolfGuard Antivirus n’est pas encore installé.';
        else if(!this.enabled||!this.monitorAllowed)this.state.message=this.paused?'Surveillance WolfGuard suspendue par le compte.':'Surveillance WolfGuard suspendue par la politique du poste.';
        else if(!this.scope.length)this.state.message='Aucun disque ou dossier à surveiller : la protection des fichiers ne peut pas être confirmée.';
        else if(!fresh)this.state.message='Signatures absentes ou trop anciennes ; actualisation automatique en attente. Les fichiers ne sont pas déclarés sains.';
        else if(!this.state.lastScanAt)this.state.message='Moteur ClamAV installé et signatures à jour. Le premier passage de surveillance est en attente.';
        else if(this.state.message==='Le moteur WolfGuard Antivirus n’est pas encore installé.')this.state.message='Moteur ClamAV installé et signatures à jour. Surveillance périodique sur les disques indiqués.';
      }
    }catch(error){this.state.state='error';this.state.message=text(error);}
    this.state.enabled=this.enabled&&this.monitorAllowed;
    return antivirusSnapshot(this.state);
  }
  async *walkFiles(directory,depth=0){
    this.scanAbort?.signal.throwIfAborted();
    if(depth>64){this.skippedFiles++;return;}
    let handle;
    try{
      await safeAncestors(directory);handle=await opendir(directory);
      for await(const entry of handle){
        this.scanAbort?.signal.throwIfAborted();
        const file=path.join(directory,entry.name);
        if(file===this.directory||within(file,this.directory))continue;
        if(entry.isSymbolicLink()||/[\u0000-\u001f]/.test(entry.name)){this.skippedFiles++;continue;}
        if(entry.isDirectory())yield* this.walkFiles(file,depth+1);
        else if(entry.isFile())yield file;
      }
    }catch(error){if(this.scanAbort?.signal.aborted)throw error;if(error.code!=='ENOENT')this.skippedFiles++;}
  }
  async *walkScope(){for(const root of this.scope)yield* this.walkFiles(root);}
  async candidates({signal,limit=2000}={}){
    const files=[];let visited=0,incomplete=false;
    this.walkCursor??=this.walkScope();
    while(visited++<10000&&files.length<limit){
      signal?.throwIfAborted();const next=await this.walkCursor.next();
      if(next.done){this.walkCursor=null;this.completedPasses++;break;}
      try{const info=await lstat(next.value),fingerprint=[info.dev,info.ino,info.size,info.mtimeMs,info.ctimeMs].join(':');
        if(info.size>MAX_FILE_BYTES||info.nlink!==1){this.skippedFiles++;continue;}
        if(this.cache.get(next.value)!==fingerprint)files.push({file:next.value,fingerprint});
      }catch{this.skippedFiles++;}
    }
    incomplete=!!this.walkCursor;
    if(incomplete)this.state.message='Parcours système en cours : la prochaine passe reprend après les fichiers déjà examinés.';
    this.state.skippedFiles=this.skippedFiles;this.state.completedPasses=this.completedPasses;
    return {files,incomplete};
  }
  async scan({signal,automatic=false}={}){
    await this.load();if(this.busy)throw new Error('Une opération antivirus est déjà en cours.');
    this.scanAbort=new AbortController();signal=AbortSignal.any([...(signal?[signal]:[]),this.scanAbort.signal,AbortSignal.timeout(600000)]);
    this.busy=true;this.state.state='scanning';this.state.errors=0;this.state.scannedFiles=0;this.state.message='Analyse progressive des disques couverts par WolfGuard.';
    try{
      if(!await this.engine.paths())throw new Error('Le moteur WolfGuard n’est pas installé.');
      if(!this.scope.length)throw new Error('Aucun disque ou dossier à surveiller.');
      const {files,incomplete}=await this.candidates({signal,limit:automatic?1500:4000});this.state.pendingFiles=files.length;
      for(let start=0;start<files.length;){
        if(signal?.aborted)throw signal.reason;const batch=[];let bytes=0;
        while(start<files.length&&batch.length<100){
          const item=files[start];let snapshot;
          try{snapshot=await snapshotFile(item.file,this.scope);}catch{this.state.errors++;start++;this.state.pendingFiles--;continue;}
          if(batch.length&&bytes+snapshot.size>128*1024*1024)break;
          batch.push({...snapshot,fingerprint:item.fingerprint});bytes+=snapshot.size;start++;
        }
        if(!batch.length)continue;
        const results=await this.engine.scan(batch,{signal});
        for(const result of results){
          if(signal?.aborted)throw signal.reason;
          this.state.pendingFiles--;this.state.scannedFiles++;
          if(result.status==='clean')this.cache.set(result.snapshot.path,result.snapshot.fingerprint);
          else if(result.status==='infected'&&this.allowed.has(result.snapshot.sha256))this.cache.set(result.snapshot.path,result.snapshot.fingerprint);
          else if(result.status==='infected'){const record=await this.store.quarantine(result.snapshot,result.threat,this.scope);this.event(record);this.cache.set(result.snapshot.path,result.snapshot.fingerprint);if(record.status!=='quarantined')this.state.errors++;}
          else this.state.errors++;
        }
        while(this.cache.size>20000)this.cache.delete(this.cache.keys().next().value);
      }
      this.state.lastScanAt=this.clock();this.state.message=this.state.errors?'Analyse terminée avec '+this.state.errors+' fichier(s) ou action(s) non confirmés.':incomplete?this.state.message:'Analyse des fichiers nouveaux ou modifiés terminée. La surveillance est réactive, sans blocage préalable à l’exécution.';
      this.state.state=this.enabled&&this.monitorAllowed?'ready':'paused';await this.persist();
      return {ok:true,message:this.state.message};
    }catch(error){this.state.state=!this.enabled||!this.monitorAllowed?'paused':'error';this.state.message=signal?.aborted?'Analyse antivirus interrompue.':text(error);throw error;}
    finally{if(signal.aborted){await this.walkCursor?.return();this.walkCursor=null;}this.busy=false;this.scanAbort=null;this.state.pendingFiles=0;}
  }
  async execute(value,{signal,automatic=false}={}){
    const command=antivirusCommand(value);if(!command)throw new Error('Action antivirus invalide.');
    await this.load();
    if(automatic&&(this.loadFailed||!this.policyConfirmed||!this.monitorAllowed||this.paused||signal?.aborted))return {ok:false,message:'Installation automatique suspendue par la politique du poste.'};
    if(command.action==='av-pause'){this.paused=true;this.enabled=false;this.scanAbort?.abort();this.operationAbort?.abort();await this.prepare();await this.persist();this.state.state='paused';this.state.message='Surveillance WolfGuard suspendue ; les protections natives restent actives.';return {ok:true,message:this.state.message};}
    if(this.busy)throw new Error('Une opération antivirus est déjà en cours.');
    if(command.action==='av-scan')return this.scan({signal});
    if(command.action==='av-quick')return this.quickScan({signal});
    if(command.action==='av-test')return this.selfTest({signal});
    this.busy=true;this.operationAbort=new AbortController();signal=AbortSignal.any([...(signal?[signal]:[]),this.operationAbort.signal]);
    try{
      if(command.action==='av-install'){
        this.state.state='installing';this.state.message='Installation automatique du moteur ClamAV officiel ; les protections existantes restent actives.';this.lastInstallAttempt=this.clock();await this.prepare();await this.persist();
        await this.engine.install({signal,onProgress:(bytes,total)=>{this.state.message='Téléchargement du moteur ClamAV : '+Math.floor(100*bytes/total)+' %.';}});
        signal.throwIfAborted();this.state.state='updating';this.state.message='Téléchargement et validation des signatures officielles.';this.lastUpdateAttempt=this.clock();await this.persist();await this.engine.update({signal});
        signal.throwIfAborted();this.state.lastUpdateAt=this.clock();this.enabled=true;this.paused=false;this.cache.clear();
        this.maintenanceEvent('WolfGuard Antivirus installé et signatures vérifiées','info','Installation du moteur officiel et première actualisation confirmées par le poste.');
      }else{
        if(!await this.engine.paths())throw new Error('Le moteur WolfGuard n’est pas installé.');
        if(command.action==='av-update'){this.state.state='updating';this.state.message='Actualisation des signatures ClamAV.';this.lastUpdateAttempt=this.clock();await this.prepare();await this.persist();await this.engine.update({signal});signal.throwIfAborted();this.state.lastUpdateAt=this.clock();this.cache.clear();this.maintenanceEvent('Signatures WolfGuard vérifiées','info','Actualisation FreshClam confirmée par le poste.');}
        else if(command.action==='av-resume'){this.enabled=true;this.paused=false;}
        else if(command.action==='av-restore'){const record=await this.store.restore(command.id,this.scope);await this.allow(record);this.event(record);this.cache.delete(record.path);}
        else if(command.action==='av-delete'){const record=await this.store.remove(command.id);this.cache.delete(record.path);}
      }
      await this.persist();this.state.state=this.enabled&&this.monitorAllowed?'ready':'paused';this.state.message='Action antivirus confirmée. Le parcours progressif reprend sur les disques indiqués, selon les droits de l’agent.';
      return {ok:true,message:this.state.message};
    }catch(error){this.state.state=this.paused||!this.monitorAllowed?'paused':'error';this.state.message=text(error);if(!signal.aborted&&['av-install','av-update'].includes(command.action))this.maintenanceEvent(command.action==='av-install'?'Installation antivirus non confirmée':'Mise à jour des signatures non confirmée','failed',this.state.message);return {ok:false,code:'ANTIVIRUS_ACTION_FAILED',message:this.state.message};}
    finally{this.busy=false;this.operationAbort=null;}
  }
  // ---------- real-time protection ----------
  // New or changed files in the places malware usually lands (downloads, desktop, documents, temporary and startup folders)
  // are scanned within seconds of appearing. The slow progressive pass over the whole disk continues in the background.
  hotZones(){
    const env=process.env,home=this.home,candidates=this.platform==='win32'
      ?[path.join(home,'Downloads'),path.join(home,'Desktop'),path.join(home,'Documents'),this.temporary,path.join(env.APPDATA||path.join(home,'AppData','Roaming'),'Microsoft','Windows','Start Menu','Programs','Startup'),path.join(env.PUBLIC||'C:\\Users\\Public','Downloads'),path.join(env.ProgramData||'C:\\ProgramData','Microsoft','Windows','Start Menu','Programs','StartUp')]
      :[path.join(home,'Downloads'),path.join(home,'Desktop'),path.join(home,'Documents'),this.temporary,...(process.getuid?.()===0?['/tmp','/var/tmp']:[])];
    const roots=this.scope.map(item=>path.resolve(item));
    return [...new Set(candidates.map(item=>path.resolve(item)))].filter(zone=>roots.some(rootDir=>within(zone,rootDir)));
  }
  // Every drive / system folder of the scope is watched; the priority folders are watched with the rest.
  startRealtime({signal}={}){
    if(this.watchers.length)return;
    for(const zone of [...new Set(this.scope.map(item=>path.resolve(item)))]){
      try{
        const watcher=watch(zone,{recursive:true,persistent:false},(_event,name)=>{if(name)this.queueHot(path.join(zone,String(name)));});
        watcher.on('error',()=>{});this.watchers.push(watcher);
      }catch{ /* the folder does not exist or cannot be watched: the periodic pass still covers it */ }
    }
    this.state.realtimeZones=this.watchers.length;
    signal?.addEventListener('abort',()=>this.stopRealtime(),{once:true});
  }
  stopRealtime(){for(const watcher of this.watchers)try{watcher.close();}catch{}this.watchers=[];this.state.realtimeZones=0;clearTimeout(this.hotTimer);this.hotTimer=null;}
  decoyFolder(){return path.join(this.home,'Documents','WolfGuard - ne pas modifier');}
  // Ransomware decoys (Windows, surveillance on): checked at each report and right after a change seen by the watchers.
  async checkDecoys(){
    if(!this.decoys||this.platform!=='win32'||!this.enabled||!this.monitorAllowed||this.loadFailed||this.decoyBusy||!existsSync(path.join(this.home,'Documents')))return;
    this.decoyBusy=true;
    try{
      const changed=await checkDecoys({folder:this.decoyFolder(),listFile:path.join(this.directory,'decoys.json'),now:this.clock(),confirmMs:this.decoyConfirmMs});
      // shortcut: one lone decoy is only noted, ransomware that stops after one file goes unnoticed; alert from two.
      const attack=changed.length>=2;
      for(const file of changed){
        const at=this.clock(),id=createHash('sha256').update('wolfguard-decoy:'+file+':'+at).digest('hex');
        this.events.set(id,attack?{id,occurredAt:at,provider,title:'Possible rançongiciel : fichiers leurres modifiés',detail:'Plusieurs fichiers pièges que personne n’ouvre ont été modifiés, renommés ou supprimés. Débrancher le poste du réseau et vérifier ses documents.',resource:file,status:'alert',severity:'critical'}
          :{id,occurredAt:at,provider,title:'Un fichier leurre a changé',detail:'Un seul fichier piège a été modifié, sans autre signe. Il a été replacé. Aucune action nécessaire.',resource:file,status:'info',severity:'low'});
        while(this.events.size>100)this.events.delete(this.events.keys().next().value);
        this.wake?.();
      }
    }catch{ /* Documents unreachable: checked again at the next report */ }
    finally{this.decoyQuiet=this.clock()+3000;this.decoyBusy=false;}
  }
  queueHot(file){
    if(!this.enabled||!this.monitorAllowed||file===this.directory||within(file,this.directory))return;
    // Our own planting also raises events: they are ignored for a few seconds.
    if(within(path.resolve(file),this.decoyFolder())){if(this.clock()>(this.decoyQuiet||0)){clearTimeout(this.decoyTimer);this.decoyTimer=setTimeout(()=>this.checkDecoys(),1500);}return;}
    // A download in progress has a temporary name; the final rename raises its own event.
    if(SKIPPED_EXTENSION.has(path.extname(file).toLowerCase())||SKIPPED_PATH.test(file))return;
    // A file that keeps changing (a database, a log) is looked at again only once it is quiet.
    const now=this.clock(),churn=this.churn.get(file)||{count:0,since:now};
    if(now-churn.since>60000){churn.count=0;churn.since=now;}
    churn.count++;this.churn.set(file,churn);while(this.churn.size>5000)this.churn.delete(this.churn.keys().next().value);
    if(churn.count>6)return;
    this.hot.set(file,now);while(this.hot.size>20000)this.hot.delete(this.hot.keys().next().value);
    clearTimeout(this.hotTimer);this.hotTimer=setTimeout(()=>{this.flushHot().catch(()=>{});},1500);
    this.hotTimer.unref?.();
  }
  async handleResults(results){
    for(const result of results){
      if(result.status==='clean'||result.status==='infected'&&this.allowed.has(result.snapshot.sha256))this.cache.set(result.snapshot.path,result.snapshot.fingerprint);
      else if(result.status==='infected'){const record=await this.store.quarantine(result.snapshot,result.threat,this.scope);this.event(record);this.cache.set(result.snapshot.path,result.snapshot.fingerprint);if(record.status!=='quarantined')this.state.errors++;}
      else this.state.errors++;
    }
    while(this.cache.size>20000)this.cache.delete(this.cache.keys().next().value);
  }
  // Reads, scans and handles a list of files. Files that vanish, are locked or still change are skipped: the next event retries.
  async scanFiles(files,{signal,perBatch=40}={}){
    let scanned=0,infected=0;
    for(let start=0;start<files.length;){
      signal?.throwIfAborted();
      const batch=[];let bytes=0;
      while(start<files.length&&batch.length<perBatch){
        const file=files[start++];
        try{
          const info=await lstat(file);
          if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size===0||info.size>MAX_FILE_BYTES)continue;
          const fingerprint=[info.dev,info.ino,info.size,info.mtimeMs,info.ctimeMs].join(':');
          if(this.cache.get(file)===fingerprint)continue;
          if(batch.length&&bytes+info.size>64*1024*1024){start--;break;}
          batch.push({...await snapshotFile(file,this.scope),fingerprint});bytes+=info.size;
        }catch{ /* gone, locked or still being written */ }
      }
      if(!batch.length)continue;
      const results=await this.engine.scan(batch,{signal});
      scanned+=results.length;infected+=results.filter(result=>result.status==='infected').length;
      await this.handleResults(results);
    }
    return {scanned,infected};
  }
  async flushHot({signal}={}){
    if(this.hotBusy||!this.hot.size||!this.enabled||!this.monitorAllowed)return;
    this.hotBusy=true;
    try{
      if(!await this.engine.paths())return;
      // Programs, scripts, documents and archives first: they are what an attack is made of.
      const rank=file=>(RISKY_EXTENSION.has(path.extname(file).toLowerCase())?0:1);
      const files=[...this.hot.keys()].sort((a,b)=>rank(a)-rank(b)).slice(0,500);for(const file of files)this.hot.delete(file);
      const outcome=await this.scanFiles(files,{signal:signal||AbortSignal.timeout(540000),perBatch:100});
      if(outcome.scanned)this.state.lastScanAt=this.clock();
    }catch(error){this.state.errors++;}
    finally{this.hotBusy=false;if(this.hot.size){clearTimeout(this.hotTimer);this.hotTimer=setTimeout(()=>{this.flushHot().catch(()=>{});},1500);this.hotTimer.unref?.();}}
  }
  // "Analyse rapide": every file of the risky folders, newest first.
  async quickScan({signal}={}){
    await this.load();
    if(!await this.engine.paths())throw new Error('Le moteur WolfGuard n’est pas installé.');
    const zones=this.hotZones();if(!zones.length)throw new Error('Aucune zone à risque à analyser sur ce poste.');
    const found=[];
    for(const zone of zones){
      for await(const file of this.walkFiles(zone)){
        signal?.throwIfAborted();
        try{const info=await lstat(file);if(info.isFile()&&info.size>0&&info.size<=MAX_FILE_BYTES&&info.nlink===1)found.push({file,time:info.mtimeMs});}catch{}
        if(found.length>=6000)break;
      }
    }
    found.sort((a,b)=>b.time-a.time);
    const files=found.slice(0,3000).map(row=>row.file);
    const outcome=await this.scanFiles(files,{signal:AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(540000)]),perBatch:200});
    this.state.lastScanAt=this.clock();try{await this.persist();}catch{ /* the state file is only a cache */ }
    this.state.message='Analyse rapide terminée : '+outcome.scanned+' fichier(s) analysé(s), '+outcome.infected+' menace(s) isolée(s).';
    return {ok:true,message:this.state.message};
  }
  // Drops the standard EICAR test string in a watched folder and checks that WolfGuard isolates it.
  async selfTest({signal}={}){
    await this.load();
    if(!await this.engine.paths())return {ok:false,message:'Le moteur WolfGuard n’est pas installé.'};
    if(!this.enabled||!this.monitorAllowed)return {ok:false,message:'La surveillance WolfGuard est suspendue : le test ne peut pas être concluant.'};
    const zone=[path.join(this.home,'Downloads'),path.join(this.home,'Desktop'),this.temporary,...this.hotZones()].map(item=>path.resolve(item)).find(item=>this.scope.some(rootDir=>within(item,path.resolve(rootDir))));
    if(!zone)return {ok:false,message:'Aucune zone surveillée pour le test.'};
    const eicar='X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
    const file=path.join(zone,'wolfguard-test-eicar-'+randomBytes(4).toString('hex')+'.txt');
    const known=new Set((await this.store.list()).map(row=>row.id)),started=this.clock();
    try{await mkdir(zone,{recursive:true});await writeFile(file,eicar,{flag:'wx',mode:0o600});}
    catch(error){return {ok:false,message:'Impossible de créer le fichier de test : '+text(error)};}
    this.queueHot(file);
    try{
      const until=Date.now()+90000;let vanished=0;
      while(Date.now()<until){
        signal?.throwIfAborted();
        const row=(await this.store.list()).find(item=>!known.has(item.id)&&path.resolve(item.path)===file);
        // 'detected' without a message means the isolation is still running: wait for its outcome.
        if(row&&!(row.status==='detected'&&!row.message)){const seconds=Math.max(1,Math.round((this.clock()-started)/1000));return row.status==='quarantined'?{ok:true,message:'Test réussi : fichier EICAR détecté (' +row.threat+') et mis en quarantaine en '+seconds+' s.'}:{ok:false,message:'Fichier EICAR détecté mais non isolé : '+(row.message||'quarantaine non confirmée')};}
        const present=await stat(file).then(()=>true,()=>false);
        if(!present&&++vanished>=8)return {ok:false,message:'Le fichier de test a disparu avant l’analyse WolfGuard : une autre protection (Microsoft Defender) l’a supprimé en premier. Les deux protections sont donc actives.'};
        await new Promise(resolve=>setTimeout(resolve,1000));
      }
      return {ok:false,message:'Fichier EICAR non détecté en 90 s : vérifie que le moteur est installé, les signatures à jour et la surveillance active.'};
    }finally{await unlink(file).catch(()=>{});}
  }
  async maintain({signal}={}){
    await this.load();if(this.busy||this.loadFailed||signal?.aborted)return;
    const engine=await this.engine.paths(),now=this.clock();if(this.busy||signal?.aborted)return;
    if((!engine||!this.enabled&&!this.paused)&&this.platform==='win32'&&this.arch==='x64'&&this.policyConfirmed&&this.monitorAllowed&&!this.paused){
      if(this.lastInstallAttempt&&now-this.lastInstallAttempt<3600000)return;
      return this.execute('av-install',{signal,automatic:true});
    }
    if(!engine)return;
    // Linux and macOS: an installed ClamAV is switched on without a manual step (unless the account paused it).
    if(this.platform!=='win32'&&!this.enabled&&!this.paused&&this.policyConfirmed&&this.monitorAllowed){this.enabled=true;await this.persist();}
    if(!this.lastUpdateAttempt||now-this.lastUpdateAttempt>=3600000)await this.execute('av-update',{signal});
    if(signal?.aborted)return;
    if(!this.busy&&this.enabled&&this.monitorAllowed)await this.scan({signal,automatic:true});
  }
  start({signal}={}){
    if(this.timer)return;
    const tick=async()=>{
      if(signal?.aborted)return;
      try{await this.maintain({signal});}catch(error){if(!signal?.aborted){this.state.state='error';this.state.message=text(error);}}
      if(!signal?.aborted)this.timer=setTimeout(tick,30000);
    };
    this.startRealtime({signal});
    this.timer=setTimeout(tick,1000);signal?.addEventListener('abort',()=>{clearTimeout(this.timer);this.timer=null;this.scanAbort?.abort();this.operationAbort?.abort();if(!this.busy){this.walkCursor?.return().catch(()=>{});this.walkCursor=null;}},{once:true});
  }
}
let current;
export function getAntivirusManager(){return current??=new AntivirusManager({decoys:true});}
