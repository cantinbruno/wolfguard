import {readFile,stat,readdir} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {collectPosixInventory} from './inventory-posix.mjs';
const signalState=value=>value===true?'enabled':value===false?'disabled':'unknown';
async function command(run,file,args,signal){try{return {ok:true,output:await run(file,args,{signal,timeout:10000,maxBytes:200000})};}catch{return {ok:false,output:''};}}

const yesNo=value=>value===true?'yes':value===false?'no':'unknown';
// Read-only security posture for Linux and macOS. A check that cannot be read stays "unknown".
export async function collectPosixPosture({platform=process.platform,run,read=readFile,metadata=stat,signal}={}){
  const posture={diskEncryption:'unknown',secureBoot:'unknown',tpm:'unknown',pendingReboot:'unknown',rdpEnabled:'unknown',uacEnabled:'unknown',autoLogon:'unknown',guestEnabled:'unknown',smb1Enabled:'unknown',sshRootLogin:'unknown',autoUpdates:'unknown',lastUpdateAt:0,pendingUpdates:-1,listeningPorts:-1,localAdmins:-1,screenLockSeconds:-1};
  const exists=async file=>{try{await metadata(file);return true;}catch{return false;}};
  if(platform==='darwin'){
    const vault=await command(run,'/usr/bin/fdesetup',['status'],signal);
    if(vault.ok)posture.diskEncryption=/FileVault is On/i.test(vault.output)?'yes':/FileVault is Off/i.test(vault.output)?'no':'unknown';
    const guest=await command(run,'/usr/bin/defaults',['read','/Library/Preferences/com.apple.loginwindow','GuestEnabled'],signal);
    if(guest.ok)posture.guestEnabled=yesNo(guest.output.trim()==='1');
    const auto=await command(run,'/usr/bin/defaults',['read','/Library/Preferences/com.apple.SoftwareUpdate','AutomaticCheckEnabled'],signal);
    if(auto.ok)posture.autoUpdates=yesNo(auto.output.trim()==='1');
    const logon=await command(run,'/usr/bin/defaults',['read','/Library/Preferences/com.apple.loginwindow','autoLoginUser'],signal);
    posture.autoLogon=logon.ok&&logon.output.trim()?'yes':'no';
    const admins=await command(run,'/usr/bin/dscl',['.','-read','/Groups/admin','GroupMembership'],signal);
    if(admins.ok)posture.localAdmins=admins.output.replace(/^GroupMembership:/,'').trim().split(/\s+/).filter(Boolean).length;
    const listen=await command(run,'/usr/sbin/netstat',['-an','-p','tcp'],signal);
    if(listen.ok)posture.listeningPorts=listen.output.split('\n').filter(line=>/\bLISTEN\b/.test(line)).length;
  }else{
    const blocks=await command(run,'/usr/bin/lsblk',['-rno','TYPE'],signal);
    if(blocks.ok)posture.diskEncryption=blocks.output.split('\n').some(line=>line.trim()==='crypt')?'yes':'no';
    if(await exists('/sys/firmware/efi')){
      try{
        const names=await readdir('/sys/firmware/efi/efivars');
        const name=names.find(value=>value.startsWith('SecureBoot-'));
        if(name){const data=await read('/sys/firmware/efi/efivars/'+name);posture.secureBoot=yesNo(data.at(-1)===1);}
      }catch{}
    }
    if(await exists('/sys/class/tpm/tpm0'))posture.tpm='yes';else posture.tpm='no';
    posture.pendingReboot=yesNo(await exists('/var/run/reboot-required')||await exists('/run/reboot-required'));
    try{const ssh=await read('/etc/ssh/sshd_config','utf8');posture.sshRootLogin=/^\s*PermitRootLogin\s+yes\b/mi.test(ssh)?'yes':'no';}catch{}
    try{const apt=await read('/etc/apt/apt.conf.d/20auto-upgrades','utf8');posture.autoUpdates=/Unattended-Upgrade\s+"1"/.test(apt)?'yes':'no';}catch{}
    for(const file of ['/var/lib/apt/periodic/update-success-stamp','/var/log/dpkg.log','/var/log/yum.log','/var/log/dnf.log'])try{const info=await metadata(file);posture.lastUpdateAt=Math.round(info.mtimeMs);break;}catch{}
    try{const group=await read('/etc/group','utf8');const names=new Set();for(const line of group.split('\n')){const [name,,,members]=line.split(':');if(['sudo','wheel','admin'].includes(name)&&members)members.split(',').filter(Boolean).forEach(member=>names.add(member));}posture.localAdmins=names.size;}catch{}
    const sockets=await command(run,'/usr/bin/ss',['-H','-ltn'],signal);
    if(sockets.ok)posture.listeningPorts=sockets.output.split('\n').filter(line=>line.trim()).length;
  }
  return posture;
}
// Installed software. Bounded by the caller; only names, versions and publishers leave the machine.
export async function collectPosixSoftware({platform=process.platform,run,signal}={}){
  const items=[];
  if(platform==='darwin'){
    const apps=await command(run,'/usr/sbin/system_profiler',['SPApplicationsDataType','-json'],signal);
    if(apps.ok)try{for(const row of JSON.parse(apps.output).SPApplicationsDataType||[])items.push({name:String(row._name||''),version:String(row.version||''),publisher:String(row.obtained_from||'')});}catch{}
  }else{
    let packages=await command(run,'/usr/bin/dpkg-query',['-W','-f=${binary:Package}\t${Version}\n'],signal);
    if(!packages.ok)packages=await command(run,'/usr/bin/rpm',['-qa','--qf','%{NAME}\t%{VERSION}-%{RELEASE}\n'],signal);
    if(packages.ok)for(const line of packages.output.split(/\r?\n/)){const [name,version]=line.split('\t');if(name)items.push({name,version:version||'',publisher:''});}
  }
  return {collectedAt:Date.now(),total:items.length,items};
}

let inventoryCache=null;
export async function collectPosixEndpoint({platform=process.platform,run,read=readFile,metadata=stat,signal}={}){
  const result={collectedAt:Date.now(),platform,supported:true,provider:'Antivirus non confirmé',antivirus:'unknown',realtime:'unknown',firewall:'unknown',signatures:'unknown',canEnforce:false,events:[],warnings:[]};
  const executable=platform==='darwin'?'/usr/local/bin/mdatp':'/usr/bin/mdatp';
  const defender=await command(run,executable,['health','--output','json'],signal);
  if(defender.ok)try{
    const health=JSON.parse(defender.output);result.provider='Microsoft Defender for Endpoint';result.antivirus=signalState(health.healthy);result.realtime=signalState(health.real_time_protection_enabled);result.signatures=health.definitions_status==='up_to_date'?'enabled':health.definitions_status==='updating'?'unknown':'disabled';result.signatureVersion=String(health.definitions_version||'');
    if(health.licensed===false){result.antivirus='unknown';result.warnings.push('L’association de cet antivirus à son fournisseur n’est pas confirmée.');}
    const threats=await command(run,executable,['threat','list','--output','json'],signal);
    if(threats.ok){const value=JSON.parse(threats.output),rows=Array.isArray(value)?value:Array.isArray(value.threats)?value.threats:[];if(!Array.isArray(value)&&!Array.isArray(value.threats))result.warnings.push('Format de l’historique antivirus non reconnu : les événements ne sont pas confirmés.');
      for(const row of rows.slice(0,100)){
        const status=({quarantined:'quarantined',removed:'removed',cleaned:'cleaned',blocked:'blocked',active:'alert',detected:'alert',failed:'failed'})[row.status]||'alert';
        const time=Date.parse(row.detection_time||row.created_at||row.timestamp||'');if(!Number.isFinite(time)){if(!result.warnings.includes('Certains événements antivirus ne comportent pas de date exploitable.'))result.warnings.push('Certains événements antivirus ne comportent pas de date exploitable.');continue;}
        const id=String(row.id||row.threat_id||'')+':'+String(row.name||row.threat_name||'');
        result.events.push({id:createHash('sha256').update('mdatp:'+id).digest('hex'),occurredAt:time,provider:result.provider,title:String(row.name||row.threat_name||'Menace détectée'),resource:String(row.file_path||row.path||''),detail:'État communiqué par l’antivirus : '+String(row.status||'non confirmé'),status,severity:'high'});
      }
    }else result.warnings.push('Historique des menaces de cet antivirus inaccessible.');
  }catch{result.warnings.push('Télémétrie antivirus non exploitable.');}
  else if(platform==='darwin'){
    result.provider='Apple XProtect / Gatekeeper';
    const gatekeeper=await command(run,'/usr/sbin/spctl',['--status'],signal);
    result.realtime=/assessments enabled/i.test(gatekeeper.output)?'enabled':/assessments disabled/i.test(gatekeeper.output)?'disabled':'unknown';
    for(const bundle of ['/Library/Apple/System/Library/CoreServices/XProtect.bundle','/System/Library/CoreServices/XProtect.bundle'])try{const info=await metadata(bundle);if(info.isDirectory()){result.antivirus='enabled';break;}}catch{}
    result.warnings.push('Les protections Apple sont conservées. La fraîcheur des signatures et l’exhaustivité des blocages XProtect ne sont pas exposées par cette interface.');
    const log=await command(run,'/usr/bin/log',['show','--style','json','--last','5m','--predicate','process == "XProtectService" OR process == "XProtectRemediator"'],signal);
    if(log.ok)try{const rows=JSON.parse(log.output);for(const row of (Array.isArray(rows)?rows:[]).slice(-50)){
      const message=String(row.eventMessage||''),at=Date.parse(row.timestamp||'');if(!Number.isFinite(at)||!/detected|infected|quarantin|blocked|remediat.*fail/i.test(message)||/no (?:malware|threats?|infections?)|not (?:detected|infected)|nothing found|0 threats/i.test(message))continue;
      // A textual detection is an alert unless the native message explicitly
      // confirms prevention. Never infer quarantine from a process name.
      const blocked=/\bblocked\b|\bquarantined\b/i.test(message)&&!/not blocked|failed|unable|cannot/i.test(message);
      result.events.push({id:createHash('sha256').update('xprotect:'+row.timestamp+':'+message).digest('hex'),occurredAt:at,provider:result.provider,title:blocked?'Blocage confirmé par XProtect':'Événement de protection Apple',detail:message.slice(0,1800),resource:'',status:blocked?'blocked':'alert',severity:'high'});
    }}catch{result.warnings.push('Journal XProtect non exploitable.');}
    else result.warnings.push('Journal XProtect inaccessible.');
  }else{
    const clamd=await command(run,'/usr/bin/clamdscan',['--version'],signal);
    if(clamd.ok){
      result.provider='ClamAV';result.signatureVersion=clamd.output.trim().slice(0,80);
      const active=await command(run,'/usr/bin/systemctl',['is-active','clamav-daemon.service'],signal),onAccess=await command(run,'/usr/bin/systemctl',['is-active','clamav-clamonacc.service'],signal);
      result.antivirus=active.ok&&active.output.trim()==='active'?'enabled':'unknown';
      let config='';for(const file of ['/etc/clamav/clamd.conf','/etc/clamd.d/scan.conf'])try{config+=await read(file,'utf8');}catch{}
      const configured=/^\s*OnAccessPrevention\s+yes\s*$/mi.test(config)&&/^\s*OnAccessIncludePath\s+\S+/mi.test(config)&&/^\s*OnAccessExcludeU(?:name|ID)\s+\S+/mi.test(config);
      result.realtime=onAccess.ok&&onAccess.output.trim()==='active'&&configured?'enabled':'unknown';
      const version=clamd.output.trim().split('/'),date=Date.parse(version.at(-1));result.signatures=Number.isFinite(date)?Date.now()-date<3*86400000?'enabled':'disabled':'unknown';
      if(result.realtime==='enabled')result.warnings.push('La prévention ClamOnAcc couvre uniquement les chemins définis dans sa configuration.');
      if(result.realtime!=='enabled')result.warnings.push('ClamAV installé, prévention en accès temps réel non confirmée. Vérifie clamonacc et ses chemins protégés.');
      const logs=await command(run,'/usr/bin/journalctl',['-u','clamav-clamonacc.service','--since','5 minutes ago','-n','100','-o','json','--no-pager'],signal);
      if(logs.ok)for(const line of logs.output.split('\n'))try{const row=JSON.parse(line),message=String(row.MESSAGE||'');if(!/FOUND|virus detected|access denied/i.test(message))continue;const at=Math.floor(Number(row.__REALTIME_TIMESTAMP)/1000);if(!Number.isFinite(at))continue;result.events.push({id:createHash('sha256').update('clamonacc:'+row.__CURSOR+':'+message).digest('hex'),occurredAt:at,provider:'ClamAV',title:/access denied/i.test(message)?'Accès bloqué par ClamOnAcc':'Menace signalée par ClamAV',detail:message.slice(0,1800),resource:'',status:/access denied/i.test(message)?'blocked':'alert',severity:'high'});}catch{}
    }else result.warnings.push('Aucun antivirus compatible confirmé. Installe et configure ClamAV / ClamOnAcc ou un antivirus pris en charge.');
  }
  if(platform==='darwin'){
    const firewall=await command(run,'/usr/libexec/ApplicationFirewall/socketfilterfw',['--getglobalstate'],signal);result.firewall=/enabled|State\s*=\s*1/i.test(firewall.output)?'enabled':/disabled|State\s*=\s*0/i.test(firewall.output)?'disabled':'unknown';
  }else{
    const ufw=await command(run,'/usr/sbin/ufw',['status'],signal);
    if(/Status:\s*active/i.test(ufw.output))result.firewall='enabled';else if(/Status:\s*inactive/i.test(ufw.output))result.firewall='disabled';
    else{const firewalld=await command(run,'/usr/bin/firewall-cmd',['--state'],signal);if(firewalld.ok&&firewalld.output.trim()==='running')result.firewall='enabled';}
  }
  result.posture=await collectPosixPosture({platform,run,read,metadata,signal});
  // The inventory changes slowly: read it at most every ten minutes, not at every report.
  if(!inventoryCache||inventoryCache.platform!==platform||Date.now()-inventoryCache.at>10*60000){
    try{inventoryCache={platform,at:Date.now(),value:await collectPosixInventory({platform,run,read,metadata,signal})};}
    catch(error){if(signal?.aborted)throw error;result.warnings.push('Inventaire du poste indisponible : '+String(error?.message||error).slice(0,150));}
  }
  if(inventoryCache?.platform===platform)result.inventory=inventoryCache.value;
  try{const info=await metadata(new URL('./endpoint-posix.mjs',import.meta.url));result.canEnforce=process.getuid?.()===0&&info.uid===0&&(info.mode&0o022)===0;}catch{}
  result.events=result.events.slice(0,100);return result;
}
// ClamAV signatures older than a day are refreshed by the administrator component itself (freshclam, then a reload of
// the daemon), at most every two hours so the update servers are never hammered. Fixed commands, no input.
let lastSignatureRefresh=0;
export async function refreshClamSignatures({run,signal,now=Date.now}={}){
  if(now()-lastSignatureRefresh<2*3600000)return false;
  const version=await command(run,'/usr/bin/clamdscan',['--version'],signal);
  if(!version.ok)return false;
  const built=Date.parse(version.output.trim().split('/').at(-1));
  if(Number.isFinite(built)&&now()-built<24*3600000)return false;
  lastSignatureRefresh=now();
  await command(run,'/usr/bin/systemctl',['stop','clamav-freshclam.service'],signal);
  await command(run,'/usr/bin/freshclam',['--quiet'],signal);
  await command(run,'/usr/bin/systemctl',['start','clamav-freshclam.service'],signal);
  await command(run,'/usr/bin/systemctl',['reload-or-restart','clamav-daemon.service'],signal);
  return true;
}
// Never switch a firewall on in a way that cuts the administrator's own SSH session: the ports sshd listens on are
// allowed first. Without a readable port list the firewall is left as it is.
export async function sshPorts({run,signal}={}){
  const config=await command(run,'/usr/sbin/sshd',['-T'],signal);
  if(!config.ok)return [];
  return [...new Set([...config.output.matchAll(/^port\s+(\d{1,5})\s*$/gmi)].map(match=>Number(match[1])).filter(port=>port>0&&port<65536))];
}
export async function executePosixEndpoint(action,policy,{platform=process.platform,run,signal}={}){
  const own=await stat(new URL('./endpoint-posix.mjs',import.meta.url));
  if(process.getuid?.()!==0||own.uid!==0||(own.mode&0o022)!==0)return {ok:false,code:'ADMIN_REQUIRED',message:'Installe le composant de protection système avec des droits administrateur dans un dossier protégé.'};
  const binary=platform==='darwin'?'/usr/local/bin/mdatp':'/usr/bin/mdatp',status=await command(run,binary,['health','--output','json'],signal);
  try{
    if(action==='quick-scan'){
      if(!status.ok)return {ok:false,code:'UNSUPPORTED',message:'L’analyse rapide nécessite un antivirus compatible installé.'};
      await run(binary,['scan','quick'],{signal,timeout:180000,maxBytes:16000});return {ok:true,message:'Analyse rapide confirmée par l’antivirus.'};
    }
    if(policy.realtime){
      if(status.ok)await run(binary,['config','real-time-protection','--value','enabled'],{signal,timeout:15000,maxBytes:16000});
      else if(platform==='linux'){
        let config='';for(const file of ['/etc/clamav/clamd.conf','/etc/clamd.d/scan.conf'])try{config+=await readFile(file,'utf8');}catch{}
        if(!/^\s*OnAccessPrevention\s+yes\s*$/mi.test(config)||!/^\s*OnAccessIncludePath\s+\S+/mi.test(config)||!/^\s*OnAccessExcludeU(?:name|ID)\s+\S+/mi.test(config))return {ok:false,code:'CONFIGURATION_REQUIRED',message:'Configure ClamOnAcc avec ses chemins surveillés et exclusions de boucle avant son activation.'};
        await refreshClamSignatures({run:(file,args,options)=>run(file,args,{...options,timeout:300000}),signal});
        await run('/usr/bin/systemctl',['start','clamav-daemon.service','clamav-clamonacc.service'],{signal,timeout:30000,maxBytes:16000});
      }else return {ok:false,code:'APPLE_MANAGED',message:'Gatekeeper et XProtect sont gérés par macOS. Aucun réglage système de sécurité n’a été réduit.'};
    }
    if(policy.firewall){
      if(platform==='darwin')await run('/usr/libexec/ApplicationFirewall/socketfilterfw',['--setglobalstate','on'],{signal,timeout:15000,maxBytes:16000});
      else{
        const ufw=await command(run,'/usr/sbin/ufw',['status'],signal);
        if(ufw.ok){
          const ports=await sshPorts({run,signal});
          // sshd running but its port unknown: do not risk locking the administrator out.
          const sshActive=await command(run,'/usr/bin/systemctl',['is-active','ssh.service'],signal),sshdActive=await command(run,'/usr/bin/systemctl',['is-active','sshd.service'],signal);
          if(!ports.length&&(sshActive.ok||sshdActive.ok))return {ok:false,code:'SSH_PORT_UNKNOWN',message:'Pare-feu non activé : le port SSH n’a pas pu être déterminé, pour ne pas couper l’accès à distance.'};
          for(const port of ports)await run('/usr/sbin/ufw',['allow',port+'/tcp'],{signal,timeout:20000,maxBytes:16000});
          await run('/usr/sbin/ufw',['--force','enable'],{signal,timeout:20000,maxBytes:16000});
        }else await run('/usr/bin/systemctl',['start','firewalld.service'],{signal,timeout:20000,maxBytes:16000});
      }
    }
    return {ok:true,message:'Activation des protections demandée au système. Le prochain relevé confirmera leur état.'};
  }catch{return {ok:false,code:'ACTION_FAILED',message:'Le système n’a pas confirmé l’action de protection.'};}
}
