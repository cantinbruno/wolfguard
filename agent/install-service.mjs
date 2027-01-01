import {mkdir,copyFile,writeFile,readFile,lstat,chmod,rename,unlink,readdir,rm} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline/promises';
import {spawn} from 'node:child_process';
import {homedir,hostname} from 'node:os';
import {AgentClient,agentDirectory,diskCredentialStore,requestEnrollment,API,LEGACY_APIS} from './agent.mjs';
import {fixedProcess} from './network.mjs';
import {AGENT_VERSION} from './version.mjs';

const FILES=['agent.mjs','release-key.mjs','self-uninstall.mjs','Uninstaller.sh','antivirus.mjs','antivirus-engine.mjs','antivirus-store.mjs','decoys.mjs','watch.mjs','lan.mjs','maintenance-posix.mjs','antivirus-dependencies.json','auto-update.mjs','recent-log.mjs','update-command.mjs','endpoint.mjs','endpoint-posix.mjs','webfilter.mjs','dns-filter.mjs','dns-system.mjs','inventory-posix.mjs','install-service.mjs','network.mjs','topology.mjs','version.mjs','posix.mjs','security-rules.mjs','remote.mjs','files.mjs','terminal.mjs','remote-runtime.mjs','remote-native.mjs','remote-windows.mjs','remote-windows-encoder.mjs','remote-macos.mjs','remote-linux.mjs','remote-portal.mjs','remote-dependencies.json'];
const SPECS=['scan-spec.mjs','remote-spec.mjs','files-spec.mjs','terminal-spec.mjs','endpoint-spec.mjs','antivirus-spec.mjs'];
const xml=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const systemd=value=>'"'+String(value).replaceAll('\\','\\\\').replaceAll('"','\\"').replaceAll('%','%%').replaceAll('$','$$')+'"';
async function safeDirectory(directory,rootOnly=false){
  const absolute=path.resolve(directory);let current=path.parse(absolute).root;
  for(const part of absolute.slice(current.length).split(path.sep).filter(Boolean)){
    current=path.join(current,part);let info;try{info=await lstat(current);}catch(error){if(error.code!=='ENOENT')throw error;await mkdir(current,{mode:rootOnly?0o755:0o700});info=await lstat(current);}
    if(!info.isDirectory()||info.isSymbolicLink())throw new Error('Chemin d’installation non sûr.');
    if(rootOnly&&(info.uid!==0||(info.mode&0o022)!==0))throw new Error('Le composant privilégié nécessite des dossiers appartenant à root, non modifiables par les utilisateurs.');
  }
  return absolute;
}
// Replace a file without writing into it: a running executable (the agent's own node) cannot be overwritten
// (ETXTBSY) but can be replaced by renaming a complete copy over it; the running process keeps the old file.
// Every update installs a new version folder next to the previous ones. Keep the current one and the most recent
// other (the process that was running during the update), remove the rest. Only folders named like a version, never
// links, never anything outside background-app.
export async function pruneOldVersions(directory,current,{keep=2}={}){
  const base=path.join(directory,'background-app');
  let entries;try{entries=await readdir(base,{withFileTypes:true});}catch{return [];}
  const rows=[];
  for(const entry of entries){
    if(!entry.isDirectory()||!/^[a-f0-9]{16}$/.test(entry.name))continue;
    const info=await lstat(path.join(base,entry.name));
    if(info.isSymbolicLink()||!info.isDirectory())continue;
    rows.push({name:entry.name,at:info.mtimeMs});
  }
  rows.sort((a,b)=>b.at-a.at);
  const kept=new Set([current]);
  for(const row of rows){if(kept.size>=keep)break;kept.add(row.name);}
  const removed=[];
  for(const row of rows){
    if(kept.has(row.name))continue;
    try{await rm(path.join(base,row.name),{recursive:true,force:true});removed.push(row.name);}catch{/* retried at the next update */}
  }
  return removed;
}
// A reinstall must leave exactly one agent running, on the new files. Processes of this user's agent that are not the
// service's main process (left over by an earlier install) are asked to stop: two copies reporting with the same
// credential overwrite each other's reports.
export async function stopStrayAgents(directory,keepPids,{proc='/proc',kill=process.kill.bind(process),uid=process.getuid?.()}={}){
  const base=path.posix.join(directory,'background-app')+'/',stopped=[];
  let names;try{names=await readdir(proc);}catch{return stopped;}
  for(const name of names){
    if(!/^\d+$/.test(name))continue;
    const pid=Number(name);
    if(pid===process.pid||keepPids.includes(pid))continue;
    try{
      const worker=(await readFile(path.join(proc,name,'cmdline'),'utf8')).split('\0').find(value=>value.endsWith('/agent/agent.mjs')&&value.startsWith(base));
      if(!worker)continue;
      if(uid!==undefined&&(await lstat(path.join(proc,name))).uid!==uid)continue;
      kill(pid,'SIGTERM');stopped.push(pid);
    }catch{/* gone already, or not ours */}
  }
  return stopped;
}
export async function copyReplacing(source,target,mode=0o644){
  try{const old=await lstat(target);if(old.isSymbolicLink()||!old.isFile())throw new Error('Fichier d’installation non sûr.');}catch(error){if(error.code!=='ENOENT')throw error;}
  const staging=target+'.wolfguard-new';
  await unlink(staging).catch(()=>{});
  try{await copyFile(source,staging);await chmod(staging,mode);await rename(staging,target);}
  catch(error){await unlink(staging).catch(()=>{});throw error;}
}
async function copyPayload(destination,rootOnly){
  await safeDirectory(destination,rootOnly);await safeDirectory(path.join(destination,'agent'),rootOnly);await safeDirectory(path.join(destination,'server','lib','wolfguard'),rootOnly);
  const copy=copyReplacing;
  for(const name of FILES)await copy(new URL('./'+name,import.meta.url),path.join(destination,'agent',name));
  for(const name of SPECS)await copy(new URL('../server/lib/wolfguard/'+name,import.meta.url),path.join(destination,'server','lib','wolfguard',name));
  await copy(process.execPath,path.join(destination,'node'),0o755);
  return {node:path.join(destination,'node'),worker:path.join(destination,'agent','agent.mjs')};
}
async function launchUser(directory,runtime,restart=false){
  const env={WOLFGUARD_AGENT_HOME:directory,NODE_OPTIONS:'',NODE_PATH:''};
  if(process.platform==='linux'){
    const units=path.join(homedir(),'.config','systemd','user');await safeDirectory(units);
    await writeFile(path.join(units,'wolfguard-agent.service'),'[Unit]\nDescription=WolfGuard agent en arrière-plan\nAfter=network-online.target\n[Service]\nType=simple\nExecStart='+systemd(runtime.node)+' '+systemd(runtime.worker)+'\nEnvironment='+systemd('WOLFGUARD_AGENT_HOME='+directory)+' "NODE_OPTIONS=" "NODE_PATH="\nRestart=on-failure\nRestartSec=5\nUMask=0077\n[Install]\nWantedBy=default.target\n',{mode:0o600});
    try{await fixedProcess('/usr/bin/systemctl',['--user','daemon-reload']);await fixedProcess('/usr/bin/systemctl',['--user','enable','--now','wolfguard-agent.service']);
      // Always restart: the running process would otherwise keep the previous files after a reinstall.
      await fixedProcess('/usr/bin/systemctl',['--user','restart','wolfguard-agent.service']);
      const main=Number((await fixedProcess('/usr/bin/systemctl',['--user','show','wolfguard-agent.service','-p','MainPID','--value']).catch(()=>'0')).trim())||0;
      if(main>1)await stopStrayAgents(directory,[main]);
      return;}catch{}
    const pidFile=path.join(directory,'background.pid');
    try{const pid=Number(await readFile(pidFile,'utf8'));if(Number.isSafeInteger(pid)&&pid>1){const command=await readFile('/proc/'+pid+'/cmdline','utf8'),worker=command.split('\0').find(value=>value.endsWith('/agent/agent.mjs'));if(worker&&worker.startsWith(path.join(directory,'background-app')+path.sep)){process.kill(pid,0);if(restart)process.kill(pid,'SIGTERM');else{console.log('Agent déjà actif en arrière-plan.');return;}}}}catch{}
    const child=spawn(runtime.node,[runtime.worker],{detached:true,stdio:'ignore',env:{...process.env,...env}});child.unref();if(child.pid)await writeFile(pidFile,String(child.pid),{mode:0o600});
    console.log('Agent lancé en arrière-plan. systemd utilisateur indisponible : le démarrage automatique reste à configurer.');
  }else{
    const agents=path.join(homedir(),'Library','LaunchAgents');await safeDirectory(agents);const plist=path.join(agents,'fr.wavetools.wolfguard.agent.plist');
    await writeFile(plist,'<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>Label</key><string>fr.wavetools.wolfguard.agent</string><key>ProgramArguments</key><array><string>'+xml(runtime.node)+'</string><string>'+xml(runtime.worker)+'</string></array><key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer><key>EnvironmentVariables</key><dict>'+Object.entries(env).map(([key,value])=>'<key>'+xml(key)+'</key><string>'+xml(value)+'</string>').join('')+'</dict><key>StandardErrorPath</key><string>'+xml(path.join(directory,'service-error.log'))+'</string></dict></plist>',{mode:0o600});
    const domain='gui/'+process.getuid();await fixedProcess('/bin/launchctl',['bootout',domain+'/fr.wavetools.wolfguard.agent']).catch(()=>{});await fixedProcess('/bin/launchctl',['bootstrap',domain,plist]);
  }
}
async function installProtection(sourceDirectory,uid){
  if(process.getuid?.()!==0||!Number.isSafeInteger(uid)||uid<1)throw new Error('Exécute cette installation avec sudo et indique l’identifiant du compte à protéger.');
  const source=path.resolve(sourceDirectory),info=await lstat(source);if(info.isSymbolicLink()||!info.isDirectory()||info.uid!==uid)throw new Error('Le dossier d’association doit appartenir au compte indiqué.');
  const sourceCredential=path.join(source,'credential.json'),credentialInfo=await lstat(sourceCredential);if(credentialInfo.isSymbolicLink()||!credentialInfo.isFile()||credentialInfo.uid!==uid)throw new Error('Association utilisateur invalide.');
  const credential=JSON.parse(await readFile(sourceCredential,'utf8'));if(![API,...LEGACY_APIS].includes(credential.api)||!/^[a-f0-9]{64}$/.test(credential.token)||!/^[a-f0-9]{32}$/.test(credential.id))throw new Error('Association du poste invalide.');credential.api=API;
  const base=process.platform==='darwin'?'/Library/Application Support/WolfGuardAgent':'/var/lib/wolfguard-agent';
  const directory=await safeDirectory(path.join(base,String(uid)),true),runtime=await copyPayload(path.join(directory,'runtime'),true);
  await writeFile(path.join(directory,'credential.json'),JSON.stringify(credential),{mode:0o600});await chmod(path.join(directory,'credential.json'),0o600);
  const marker=path.join(directory,'protection-heartbeat.json');
  if(process.platform==='linux'){
    const unit='wolfguard-protection-'+uid+'.service',file=path.join('/etc/systemd/system',unit);
    await writeFile(file,'[Unit]\nDescription=WolfGuard protection du poste\nAfter=network-online.target\n[Service]\nType=simple\nExecStart='+systemd(runtime.node)+' '+systemd(runtime.worker)+' --protection-only\nEnvironment='+systemd('WOLFGUARD_AGENT_HOME='+directory)+' '+systemd('WOLFGUARD_PROTECTION_MARKER='+marker)+' "NODE_OPTIONS=" "NODE_PATH=" "PATH=/usr/sbin:/usr/bin:/sbin:/bin"\nRestart=on-failure\nRestartSec=10\nUMask=0077\n[Install]\nWantedBy=multi-user.target\n',{mode:0o644});
    await fixedProcess('/usr/bin/systemctl',['daemon-reload']);await fixedProcess('/usr/bin/systemctl',['enable','--now',unit]);
    // Restart so a reinstall runs the new files instead of the copy already in memory.
    await fixedProcess('/usr/bin/systemctl',['restart',unit]);
  }else{
    const label='fr.wavetools.wolfguard.protection.'+uid,plist='/Library/LaunchDaemons/'+label+'.plist';
    await writeFile(plist,'<?xml version="1.0"?><plist version="1.0"><dict><key>Label</key><string>'+label+'</string><key>ProgramArguments</key><array><string>'+xml(runtime.node)+'</string><string>'+xml(runtime.worker)+'</string><string>--protection-only</string></array><key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>EnvironmentVariables</key><dict><key>WOLFGUARD_AGENT_HOME</key><string>'+xml(directory)+'</string><key>WOLFGUARD_PROTECTION_MARKER</key><string>'+xml(marker)+'</string><key>NODE_OPTIONS</key><string></string><key>NODE_PATH</key><string></string></dict></dict></plist>',{mode:0o644});
    await fixedProcess('/bin/launchctl',['bootout','system/'+label]).catch(()=>{});await fixedProcess('/bin/launchctl',['bootstrap','system',plist]);
  }
  console.log('Composant de protection installé. La prise en main reste dans la session utilisateur, sans privilèges root.');
}
// Refresh the administrator component's own runtime from a verified release (run as root by the component itself).
async function refreshProtection(uid){
  if(process.getuid?.()!==0||!Number.isSafeInteger(uid)||uid<1)throw new Error('Actualisation réservée au composant de protection.');
  const base=process.platform==='darwin'?'/Library/Application Support/WolfGuardAgent':'/var/lib/wolfguard-agent';
  const directory=await safeDirectory(path.join(base,String(uid)),true),credential=await lstat(path.join(directory,'credential.json'));
  if(credential.isSymbolicLink()||!credential.isFile()||credential.uid!==0)throw new Error('Installe d’abord le composant de protection.');
  await copyPayload(path.join(directory,'runtime'),true);
  console.log('Composant de protection actualisé.');
}
async function main(){
  if(!['linux','darwin'].includes(process.platform))throw new Error('Utilise le lanceur Windows sur ce système.');
  const args=process.argv.slice(2);
  if(args[0]==='--install-protection'){await installProtection(args[1]||'',Number(args[2]));return;}
  if(args[0]==='--refresh-protection'){await refreshProtection(Number(args[1]));return;}
  if(process.getuid?.()===0)throw new Error('Installe d’abord l’agent dans la session utilisateur. Utilise --install-protection uniquement pour son composant système.');
  const directory=agentDirectory(),store=diskCredentialStore(directory);let credential=await store.load();
  if(!credential||args.includes('--pair')||args.includes('--pair-code')||args.includes('--request')){
    if(!args.includes('--pair')&&!args.includes('--pair-code')){
      // Default: no code. The poste asks to join and the owner approves it in WolfGuard > Agents.
      const client=new AgentClient();
      const enrolled=await requestEnrollment(client,{name:hostname(),onCode:request=>{
        console.log('\nDemande envoyée à WolfGuard. Ouvre Sécurité > Agents et approuve ce poste.');
        console.log('Code de vérification affiché dans le site : '+request.userCode);
        console.log('En attente de ton approbation…');
      }});
      credential={api:client.origin,...enrolled};await store.save(credential);console.log('Poste approuvé.');
    } else {
    let code=args.includes('--pair-code')?args[args.indexOf('--pair-code')+1]:null;if(!code){const prompt=createInterface({input:process.stdin,output:process.stdout});try{code=(await prompt.question('Code temporaire WolfGuard > Agents : ')).trim().toLowerCase();}finally{prompt.close();}}
    if(!/^[a-f0-9]{32}$/.test(code))throw new Error('Code temporaire invalide.');
    const client=new AgentClient();credential={api:client.origin,...await client.post('enroll',{code,name:hostname(),platform:process.platform})};await store.save(credential);
    }
  }
  const runtime=await copyPayload(path.join(directory,'background-app',AGENT_VERSION.slice(0,16)),false);await launchUser(directory,runtime,args.includes('--update'));
  await pruneOldVersions(directory,AGENT_VERSION.slice(0,16));
  console.log('WolfGuard fonctionne en arrière-plan. La gestion se fait depuis le site.');
  console.log('Pour administrer les protections natives avec un composant système : sudo sh Start-Agent.sh --install-protection '+JSON.stringify(directory)+' '+process.getuid());
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(error.message);process.exitCode=1;});
