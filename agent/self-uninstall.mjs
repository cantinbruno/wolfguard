import {mkdtemp,copyFile,writeFile,chmod,rm} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {fixedProcess} from './network.mjs';

// The poste was retired from WolfGuard ("Désinstaller"): the agent removes itself from the machine.
// Nothing here comes from the network except the fact that this agent's own credential was retired:
//  - only Linux and macOS, only the current user's installation, no root;
//  - only when the credential saved on disk is the one that was retired (a newer pairing is never touched);
//  - only the packaged, fixed uninstaller, checked first: it refuses, deleting nothing, when something is unsafe.
const HELPER='#!/bin/sh\nset -eu\nstage=$1\ncase "$stage" in /*/WolfGuard-uninstall.*) ;; *) exit 1;; esac\n[ ! -L "$stage" ] || exit 1\nsh "$stage/Uninstaller.sh" --delay >"$stage/result.log" 2>&1\nrm -rf -- "$stage"\n';
export async function selfUninstall({token,store,platform=process.platform,env=process.env,run=fixedProcess,source=new URL('./Uninstaller.sh',import.meta.url),detach=(file,args)=>{spawn(file,args,{detached:true,stdio:'ignore'}).unref();}}={}){
  if(!['linux','darwin'].includes(platform))return {done:false,reason:'unsupported'};
  const saved=await store.load();
  if(!saved||saved.token!==token)return {done:false,reason:'newer-credential'};
  const base=env.TMPDIR&&path.isAbsolute(env.TMPDIR)?env.TMPDIR:tmpdir();
  const stage=await mkdtemp(path.join(base,'WolfGuard-uninstall.'));
  try{
    await chmod(stage,0o700);
    const script=path.join(stage,'Uninstaller.sh'),helper=path.join(stage,'helper.sh');
    await copyFile(fileURLToPath(source),script);await chmod(script,0o700);
    await writeFile(helper,HELPER,{mode:0o700});
    await run('/bin/sh',[script,'--check'],{timeout:15000,maxBytes:8000});
    const command=['/usr/bin/env','WOLFGUARD_AGENT_HOME='+(env.WOLFGUARD_AGENT_HOME||''),'XDG_CONFIG_HOME='+(env.XDG_CONFIG_HOME||''),'/bin/sh',helper,stage];
    // The removal must run outside the agent's own service, which it stops.
    if(platform==='darwin')await run('/bin/launchctl',['submit','-l','fr.wavetools.wolfguard.uninstall.'+process.pid,'--',...command]);
    else{
      try{await run('/usr/bin/systemd-run',['--user','--collect','--unit=wolfguard-uninstall-'+process.pid,...command]);}
      catch(error){if(error.code!=='ENOENT')throw error;detach(command[0],command.slice(1));}
    }
    return {done:true};
  }catch(error){
    await rm(stage,{recursive:true,force:true}).catch(()=>{});
    return {done:false,reason:String(error.stderr||error.message||'').trim().slice(0,300)||'failed'};
  }
}
