import {runEndpointProtection} from './endpoint.mjs';
import {executeRemoteSession} from './remote.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {readFile,writeFile,mkdir,rename,lstat,chmod} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {hostname,homedir,setPriority,constants} from 'node:os';
import {randomBytes} from 'node:crypto';
import {createInterface} from 'node:readline/promises';
import {runNetworkScan,fixedProcess} from './network.mjs';
import {AGENT_VERSION} from './version.mjs';
import {createAutoUpdater,installProtectionUpdate} from './auto-update.mjs';
import {selfUninstall} from './self-uninstall.mjs';
import {rememberStatus} from './recent-log.mjs';

export const API='https://wolfguard-api.wgapi-k4x7q2.workers.dev';
// Agents paired before the move to Cloudflare keep a credential whose `api` is the former host; the same token is
// valid on the new API (the data was copied), so the credential is rewritten once instead of asking for a new pairing.
export const LEGACY_APIS=['https://wolfguard-web-cantin.cantin-bruno.chatgpt.site'];
export async function currentCredential(store,origin=API){
  const found=await store.load();
  if(found&&origin===API&&LEGACY_APIS.includes(found.api)&&/^[a-f0-9]{64}$/.test(found.token||'')){const moved={...found,api:API};await store.save(moved);return moved;}
  return found;
}
export class AgentClient {
  constructor(origin=API,{allowLoopback=false}={}){const url=new URL(origin);if(origin!==API&&!(allowLoopback&&url.protocol==='http:'&&url.hostname==='127.0.0.1'))throw new Error('Relais non autorisé.');this.origin=origin;this.token='';}
  async post(route,body,{signal}={}){const response=await fetch(this.origin+'/api/agent/'+route,{method:'POST',headers:{'Content-Type':'application/json','User-Agent':'WolfGuard-Agent/2.0','X-WolfGuard-Self-Uninstall':'1',...(this.token?{Authorization:'Agent '+this.token}:{})},body:JSON.stringify(body),redirect:'error',credentials:'omit',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(10000)]):AbortSignal.timeout(10000)});const result=await response.json().catch(()=>({}));if(!response.ok){const error=new Error(result.error||'Relais indisponible.');error.status=result.error?response.status:503;error.uninstall=result.uninstall===true;throw error;}return result;}
}
// Enrollment by approval: no code to type. The poste asks to join, the owner approves it in WolfGuard > Agents.
export async function requestEnrollment(client,{name,platform=process.platform,onCode=()=>{},signal,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
  const request=await client.post('enroll/request',{name:String(name).slice(0,100),platform},{signal});
  onCode(request);
  // No delay: the poste keeps asking until the owner approves or refuses (the server drops forgotten requests after 30 days).
  const deadline=Number(request.expiresAt)||Date.now()+60000;
  while(Date.now()<deadline){
    await sleep(Math.max(2,Number(request.pollSeconds)||3)*1000);
    signal?.throwIfAborted();
    let answer;
    try{answer=await client.post('enroll/poll',{requestId:request.requestId,pollToken:request.pollToken},{signal});}
    catch(error){if(error.status&&error.status<500)throw error;continue;}
    if(answer.status==='approved')return {id:answer.id,token:answer.token,pollSeconds:answer.pollSeconds};
    if(answer.status==='denied')throw new Error('La demande a été refusée dans WolfGuard.');
    if(answer.status==='expired')break;
  }
  throw new Error('Demande expirée. Relance l’installation pour en envoyer une nouvelle.');
}
export async function executeJob(client,job,{signal,onStatus=()=>{},passiveCollector,securityCollector}={}){
  const cancel=new AbortController(),deadline=setTimeout(()=>cancel.abort(),180000),externalAbort=()=>cancel.abort();signal?.addEventListener('abort',externalAbort,{once:true});if(signal?.aborted)cancel.abort();
  const label=({map:'Cartographie',vulnerability:'Audit de sécurité'})[job.spec.workspace]||('Scan '+(job.spec.strategy==='passive'?'passif':'actif'));
  let latest={strategy:job.spec.strategy,results:[],warnings:[],completed:0,total:0},revision=job.revision,lastAck=Date.now(),finished=false,remoteStopped=false;
  const heartbeat=async status=>{
    const result=await client.post('update',{id:job.id,lease:job.lease,revision:++revision,status,completed:latest.completed,total:latest.total,report:latest});
    revision=Math.max(revision,result.revision||0);lastAck=Date.now();
    if(!['running','completed'].includes(result.status)){remoteStopped=true;cancel.abort();}return result;
  };
const monitor=(async()=>{while(!finished&&!cancel.signal.aborted){await delay(2000).catch(()=>{});if(finished)break;try{await heartbeat('running');}catch(error){if(error.status===401||error.status===403||Date.now()-lastAck>=20000){cancel.abort();onStatus('Connexion au relais perdue : scan arrêté.',{state:'offline'});}}}})();
  try{
    onStatus(label+' en cours.',{state:'scanning',strategy:job.spec.strategy,completed:0,total:0});
    let lastProgress=0;
    latest=await runNetworkScan(job.spec,{signal:cancel.signal,onProgress:report=>{latest=report;if(Date.now()-lastProgress>=250||report.completed===report.total){lastProgress=Date.now();onStatus(label+' en cours.',{state:'scanning',strategy:job.spec.strategy,completed:report.completed,total:report.total});}},passiveCollector,securityCollector});
  }catch(error){if(cancel.signal.aborted)latest={...latest,cancelled:true};else latest={...latest,warnings:[...latest.warnings,String(error.message||'Collecte impossible.').slice(0,500)],error:String(error.message||'Collecte impossible.').slice(0,500)};}
  finally{finished=true;clearTimeout(deadline);await monitor;signal?.removeEventListener('abort',externalAbort);}
  if(!remoteStopped){const status=latest.error?'failed':cancel.signal.aborted?'cancelled':'completed';for(let attempt=0;attempt<3;attempt++){try{await heartbeat(status);break;}catch(error){if(error.status===401||error.status===403)throw error;if(attempt===2)throw new Error('Résultat non confirmé par le relais.');await delay(1500);}}}
  const outcome=latest.error?'failed':cancel.signal.aborted||remoteStopped?'cancelled':'completed';
  onStatus(outcome==='failed'?'Le scan a échoué. Consulte le rapport sur le site.':outcome==='cancelled'?'Scan arrêté.':'Scan terminé. Les résultats sont disponibles sur le site.',{state:outcome,completed:latest.completed,total:latest.total});return latest;
}
export const IDLE_POLL_MS=15*60*1000,ACTIVE_PROTECTION_MS=30000,IDLE_PROTECTION_MS=5*60*1000;
// At rest the protection report goes out every 5 minutes (15 at most for a large fleet): it is the heavier contact
// (a full local collection). A protection action queued on the site wakes it up at once (see endpointPending).
export async function runAgent(client,{signal,onStatus=()=>{},passiveCollector,securityCollector,pollMs=4000,idleAfterMs=120000,idlePollMs=IDLE_POLL_MS,remoteRunner=executeRemoteSession,protectionRunner=runEndpointProtection,updateChecker=client.origin===API&&process.env.WOLFGUARD_AGENT_HOME?createAutoUpdater():null,retiredHandler=client.origin===API&&process.env.WOLFGUARD_AGENT_HOME&&['linux','darwin'].includes(process.platform)?({client})=>selfUninstall({token:client.token,store:diskCredentialStore()}):null}={}){
  // Every status message is also kept for the on-request journal (Récupérer le journal).
  const report=onStatus;onStatus=(message,...rest)=>{rememberStatus(message);return report(message,...rest);};
  const protectionController=new AbortController(),combined=signal?AbortSignal.any([signal,protectionController.signal]):protectionController.signal;
  let lastWork=Date.now(),idleMs=idlePollMs,wakeProtection=()=>{};
  // "Désinstaller" in WolfGuard retires this poste: the server tells the agent holding the retired credential, once,
  // and the agent removes itself (see self-uninstall.mjs). Either loop may be the first to learn it.
  let retired=false;
  const retire=async()=>{
    if(retired)return;retired=true;
    onStatus('Ce poste a été retiré de WolfGuard : désinstallation de l’agent.',{state:'stopped'});
    try{const outcome=await retiredHandler?.({client});if(outcome&&!outcome.done)onStatus('Désinstallation automatique impossible ('+outcome.reason+'). Retire l’agent sur le poste avec le désinstalleur.',{state:'stopped'});}catch{}
    protectionController.abort();
  };
  // Windows has no separate protection service: this agent applies the automatic baseline itself.
  const protection=protectionRunner(client,{baseline:process.platform==='win32',signal:combined,onStatus,wakeHandler:wake=>{wakeProtection=wake;},intervalMs:()=>Date.now()-lastWork>idleAfterMs?Math.min(idlePollMs,Math.max(IDLE_PROTECTION_MS,idleMs)):ACTIVE_PROTECTION_MS}).catch(async error=>{if(error.uninstall)await retire();else if(error.status===401||error.status===403)protectionController.abort();});
  try{
  onStatus('Connexion à WolfGuard…',{state:'connecting'});
  // Polling every few seconds is only needed around work. After two idle minutes the agent follows the rhythm the
  // server gives (30 s for a small fleet, up to 15 minutes for 200 postes; online means a contact within 16 minutes);
  // work requested from the site, including a forced synchronisation, is picked up at the next contact.
  while(!combined.aborted){
    try{const {job,remote,nextPollSeconds,endpointPending}=await client.post('poll',{version:AGENT_VERSION,capabilities:['security-audit-v1','network-scan-v2','network-target-v1','network-scan-v3','network-auto-map-v1','network-topology-v1','remote-desktop-v1','remote-terminal-v1','remote-files-v1','remote-consent-v1','agent-logs-v1','endpoint-protection-v1','endpoint-remediation-v1','endpoint-harden-v1','endpoint-clean-v1','endpoint-webfilter-v1','endpoint-dnsfilter-v1','endpoint-tools-v1','endpoint-network-v1',...(process.platform==='win32'?['endpoint-response-v1']:['endpoint-tools-posix-v1']),'remote-direct-v1',...(updateChecker?['auto-update-v1']:[]),...(retiredHandler?['self-uninstall-v1']:[])]}, {signal:combined});if(combined.aborted)break;{const hint=Number(nextPollSeconds);idleMs=Number.isFinite(hint)&&hint>=30&&hint*1000<=idlePollMs?hint*1000:idlePollMs;}if(endpointPending)wakeProtection();if(remote||job)lastWork=Date.now();if(remote)await remoteRunner(client,remote,{signal:combined,onStatus,directory:agentDirectory()});else if(job)await executeJob(client,job,{signal:combined,onStatus,passiveCollector,securityCollector});else{onStatus('Agent connecté. Prêt à recevoir un scan ou une prise en main depuis le site.',{state:'connected'});if(updateChecker)await updateChecker({signal:combined,onStatus});}}
    catch(error){if(error.uninstall){await retire();break;}if(combined.aborted)break;if(error.status===401||error.status===403)throw error;onStatus('Connexion interrompue. Nouvelle tentative automatique.',{state:'offline'});}
    try{await delay(Date.now()-lastWork>idleAfterMs?idleMs:pollMs,undefined,{signal:combined});}catch{break;}
  }
  }finally{protectionController.abort();await protection;}
}
async function protectedData(value,mode){return fixedProcess('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./protect.ps1',import.meta.url)),'-Mode',mode],{input:value,timeout:10000,maxBytes:16000});}
export function agentDirectory(platform=process.platform,env=process.env,home=homedir()){
  if(env.WOLFGUARD_AGENT_HOME&&path.isAbsolute(env.WOLFGUARD_AGENT_HOME))return env.WOLFGUARD_AGENT_HOME;
  if(platform==='win32')return path.join(env.LOCALAPPDATA||path.join(home,'AppData','Local'),'WolfGuardAgent');
  if(platform==='darwin')return path.join(home,'Library','Application Support','WolfGuardAgent');
  return path.join(env.XDG_CONFIG_HOME&&path.isAbsolute(env.XDG_CONFIG_HOME)?env.XDG_CONFIG_HOME:path.join(home,'.config'),'WolfGuardAgent');
}
export function diskCredentialStore(directory=agentDirectory(),{platform=process.platform}={}){
  if(platform!=='win32'){
    const filename=path.join(directory,'credential.json');
    async function prepare(){const mode=process.getuid?.()===0&&process.env.WOLFGUARD_PROTECTION_MARKER?0o755:0o700;await mkdir(directory,{recursive:true,mode});if(!(await lstat(directory)).isDirectory())throw new Error('Dossier d’association invalide.');await chmod(directory,mode);}
    return {
      async load(){try{await prepare();const info=await lstat(filename);if(!info.isFile()||info.isSymbolicLink())throw new Error();await chmod(filename,0o600);return JSON.parse(await readFile(filename,'utf8'));}catch(error){if(error.code==='ENOENT')return null;throw new Error('Association locale illisible. Relance l’agent avec --pair.');}},
      async save(credential){await prepare();const temporary=filename+'.'+randomBytes(12).toString('hex')+'.tmp';await writeFile(temporary,JSON.stringify(credential),{mode:0o600,flag:'wx'});await rename(temporary,filename);}
    };
  }
  const filename=path.join(directory,'credential.dpapi');
  return {
    async load(){try{return JSON.parse(await protectedData(await readFile(filename,'utf8'),'unprotect'));}catch(error){if(error.code==='ENOENT')return null;throw new Error('L’association enregistrée est illisible. Génère un nouveau code sur le site.');}},
    async save(credential){await mkdir(directory,{recursive:true});await writeFile(filename+'.tmp',await protectedData(JSON.stringify(credential),'protect'),{mode:0o600});await rename(filename+'.tmp',filename);}
  };
}

// The background launcher sends only pairing/control commands over stdin. Status
// events on stdout contain no credential, pairing code, target or scan report.
export async function desktopAgent({client=new AgentClient(),store=diskCredentialStore(),input=process.stdin,emit=event=>process.stdout.write(JSON.stringify(event)+'\n'),name=hostname(),pollMs=4000,passiveCollector,securityCollector,remoteRunner=executeRemoteSession,protectionRunner=runEndpointProtection}={}){
  // Installed agent: below normal priority, so it and the scans and scripts it starts give way to the user's programs.
  if(process.env.WOLFGUARD_AGENT_HOME)try{setPriority(constants.priority.PRIORITY_BELOW_NORMAL);}catch{}
  let controller=null,remoteController=null,work=null,closing=false;
  const state=(message,detail={})=>emit({type:'state',state:detail.state||'error',message,...detail});
  async function stop(){if(controller)controller.abort();if(work)await work;controller=null;work=null;}
  function connect(credential){
    client.token=credential.token;client.agentId=credential.id;controller=new AbortController();
    work=runAgent(client,{signal:controller.signal,pollMs,passiveCollector,securityCollector,protectionRunner,onStatus:state,remoteRunner:async(client,session,options)=>{
      const current=new AbortController();remoteController=current;
      try{await remoteRunner(client,session,{...options,signal:AbortSignal.any([options.signal,current.signal])});}
      finally{if(remoteController===current)remoteController=null;}
    }}).catch(error=>state(error.status===401||error.status===403?'Ce poste doit être associé de nouveau. Génère un code sur le site.':'La connexion n’a pas pu démarrer.',{state:error.status===401||error.status===403?'revoked':'error'}));
  }
  let credential=null;
  const lines=createInterface({input,crlfDelay:Infinity,terminal:false});
  let queue=(async()=>{
    try{credential=await currentCredential(store,client.origin);if(credential&&(credential.api!==client.origin||!/^[a-f0-9]{64}$/.test(credential.token)))throw new Error('Association enregistrée invalide.');if(credential)connect(credential);else state('Colle le code temporaire généré dans WolfGuard.',{state:'pairing'});}
    catch(error){state(error.message,{state:'pairing'});}
  })();
  lines.on('line',line=>{
    queue=queue.then(async()=>{
      if(closing)return;
      let command;try{if(line.length>2048)throw new Error();command=JSON.parse(line);}catch{state('Commande de la fenêtre invalide.',{state:'error'});return;}
      if(command.type==='shutdown'){closing=true;await stop();lines.close();return;}
      if(command.type==='stop-remote'){remoteController?.abort();return;}
      if(command.type==='stop'){await stop();state('L’agent est arrêté. Aucun scan ne sera exécuté.',{state:'stopped'});return;}
      if(command.type==='repair'){await stop();state('Génère un nouveau code temporaire sur le site, puis colle-le ici.',{state:'pairing'});return;}
      if(command.type==='start'){if(work)await stop();if(credential)connect(credential);else state('Colle un code temporaire pour associer ce poste.',{state:'pairing'});return;}
      if(command.type==='pair'){
        const code=String(command.code||'').trim().toLowerCase();
        if(!/^[a-f0-9]{32}$/.test(code)){state('Le code temporaire doit contenir 32 caractères. Copie-le depuis le site.',{state:'pairing'});return;}
        await stop();state('Association du poste…',{state:'enrolling'});
        try{const enrolled=await client.post('enroll',{code,name:String(name).slice(0,100),platform:process.platform});const next={api:client.origin,...enrolled};await store.save(next);credential=next;connect(next);}
        catch(error){state(error.status===403?'Ce code a expiré ou a déjà été utilisé. Génère un nouveau code.':'Association impossible. Vérifie ta connexion puis réessaie.',{state:'pairing'});}
      }
    }).catch(()=>state('L’action n’a pas pu se terminer. Réessaie.',{state:'error'}));
  });
  await new Promise(resolve=>lines.once('close',resolve));closing=true;await queue;await stop();
}
async function main(){
  if(!['win32','linux','darwin'].includes(process.platform))throw new Error('Cet agent prend en charge Windows, Linux et macOS.');
  if(process.argv.includes('--gui'))return desktopAgent();
  const store=diskCredentialStore();
  let credential=null;
  try{credential=await currentCredential(store);if(credential&&(credential.api!==API||!/^[a-f0-9]{64}$/.test(credential.token)))throw new Error('Association invalide.');}catch(error){if(!process.argv.includes('--pair'))throw error;}
  const client=new AgentClient();
  if(!credential||process.argv.includes('--pair')){
    console.log('Ouvre WolfGuard > Agents, puis génère un code temporaire.');
    const prompt=createInterface({input:process.stdin,output:process.stdout});let code;try{code=(await prompt.question('Colle le code d’association : ')).trim();}finally{prompt.close();}
    if(!/^[a-f0-9]{32}$/.test(code))throw new Error('Code d’association invalide.');
    credential={api:API,...await client.post('enroll',{code,name:hostname().slice(0,100),platform:process.platform})};
    await store.save(credential);
    console.log('Poste associé. Aucun code WolfGuard ni compte GitHub n’est enregistré dans l’agent.');
  }
  client.token=credential.token;client.agentId=credential.id;
  const cancel=new AbortController();process.once('SIGINT',()=>cancel.abort());process.once('SIGTERM',()=>cancel.abort());
  if(process.argv.includes('--protection-only')){
    // The administrator component keeps itself up to date (it cannot be updated by the user's agent): after a verified
    // refresh of its own files it stops with a failure code and the service manager starts it again on the new code.
    const updater=client.origin===API&&process.getuid?.()===0?createAutoUpdater({install:installProtectionUpdate}):null;let refreshed=false;
    await runEndpointProtection(client,{signal:cancel.signal,baseline:true,onReport:async()=>{
      const marker=process.env.WOLFGUARD_PROTECTION_MARKER;if(marker&&path.isAbsolute(marker)){await writeFile(marker,JSON.stringify({agentId:credential.id,at:Date.now()}),{mode:0o644});await chmod(marker,0o644);}
      if(updater&&!refreshed&&await updater({signal:cancel.signal,onStatus:message=>console.log(message)})){refreshed=true;cancel.abort();}
    }});
    if(refreshed)process.exitCode=75;
    return;
  }
  await runAgent(client,{signal:cancel.signal,onStatus:message=>console.log(new Date().toLocaleTimeString('fr-FR')+' · '+message)});
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===path.resolve(process.argv[1]))main().catch(error=>{console.error(error.status===401?'Cet agent a été révoqué ou ton code a changé. Associe-le de nouveau.':error.message);process.exitCode=1;});
