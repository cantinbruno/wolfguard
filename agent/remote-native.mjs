import {spawn,execFile} from 'node:child_process';
import {access,lstat,readFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
// A server with no screen has nobody to click "Autoriser". The person who installed the agent on it can allow
// Terminal and Files sessions in advance with a small file in the agent's own folder (the installer does it for a
// machine without any graphical session). The desktop is never concerned, and a poste that can show the prompt
// always shows it. The file must belong to the agent's user and not be writable by anyone else.
const UNATTENDED_MODES=new Set(['terminal','files']);
export function unattendedFile({platform=process.platform,env=process.env,home=homedir()}={}){
  if(env.WOLFGUARD_AGENT_HOME&&path.isAbsolute(env.WOLFGUARD_AGENT_HOME))return path.join(env.WOLFGUARD_AGENT_HOME,'unattended-remote.json');
  return platform==='darwin'?path.join(home,'Library','Application Support','WolfGuardAgent','unattended-remote.json'):path.join(env.XDG_CONFIG_HOME&&path.isAbsolute(env.XDG_CONFIG_HOME)?env.XDG_CONFIG_HOME:path.join(home,'.config'),'WolfGuardAgent','unattended-remote.json');
}
export async function unattendedAllows(mode,{file=unattendedFile(),uid=process.getuid?.()}={}){
  if(!UNATTENDED_MODES.has(mode))return false;
  try{
    const info=await lstat(file);
    if(info.isSymbolicLink()||!info.isFile()||info.size>2000)return false;
    // Ownership and permissions only exist on POSIX systems, the only ones this applies to.
    if(uid!==undefined&&(info.uid!==uid||(info.mode&0o022)!==0))return false;
    const value=JSON.parse(await readFile(file,'utf8'));
    return value?.version===1&&Array.isArray(value.modes)&&value.modes.includes(mode);
  }catch{return false;}
}
export async function requestRemoteConsent({mode='desktop',signal,platform=process.platform,run=nativeCommand,find=executable,unattended=unattendedAllows}={}){
  const descriptions={desktop:'afficher tous les écrans et contrôler la souris et le clavier',terminal:'exécuter des commandes sur ce poste avec les droits de ton compte',files:'consulter les dossiers et transférer des fichiers sur ce poste'};
  if(!descriptions[mode])throw denied();
  signal?.throwIfAborted();
  const prompt='Une demande d’assistance WolfGuard souhaite '+descriptions[mode]+'. Autorises-tu cette session (20 minutes maximum) ? Sans réponse, l’accès est refusé.';
  try{
    if(platform==='win32')await run(process.env.WOLFGUARD_AGENT_EXE||fileURLToPath(new URL('../WolfGuard-Agent.exe',import.meta.url)),['--remote-consent',mode],{signal,timeout:65000});
    else if(platform==='darwin'){
      const result=await run('/usr/bin/osascript',['-e','display dialog '+JSON.stringify(prompt)+' buttons {"Refuser", "Autoriser"} default button "Refuser" cancel button "Refuser" with title "WolfGuard · Accord obligatoire" giving up after 60'],{signal});
      if(!result.includes('button returned:Autoriser')||result.includes('gave up:true'))throw denied();
    }else if(platform==='linux'){
      const zenity=await find('zenity'),kdialog=await find('kdialog'),xmessage=await find('xmessage');
      if(!zenity&&!kdialog&&!xmessage&&await unattended(mode))return true;
      if(zenity)await run(zenity,['--question','--title=WolfGuard · Accord obligatoire','--text='+prompt,'--ok-label=Autoriser','--cancel-label=Refuser','--default-cancel','--timeout=60'],{signal});
      else if(kdialog){if((await run(kdialog,['--title','WolfGuard · Accord obligatoire','--default','Refuser','--menu',prompt,'Refuser','Refuser','Autoriser','Autoriser cette session'],{signal})).trim()!=='Autoriser')throw denied();}
      else if(xmessage){if((await run(xmessage,['-center','-print','-buttons','Refuser:1,Autoriser:0','-default','Refuser','-timeout','60',prompt],{signal})).trim()!=='Autoriser')throw denied();}
      else throw denied();
    }else throw denied();
    signal?.throwIfAborted();return true;
  }catch{if(signal?.aborted)signal.throwIfAborted();throw denied();}
}
export function nativeCommand(file,args,{signal,timeout=65000,maxBuffer=8*1024*1024}={}){
  return new Promise((resolve,reject)=>execFile(file,args,{signal,timeout,maxBuffer,windowsHide:true,encoding:'utf8'},(error,stdout)=>error?reject(error):resolve(stdout)));
}
export async function executable(name){
  for(const folder of (process.env.PATH||'').split(path.delimiter))if(folder){const file=path.join(folder,name);try{await access(file);return file;}catch{}}
  return null;
}
export function nativeIndicator(file,args,{signal,onClose}){
  const process=spawn(file,args,{stdio:'ignore',windowsHide:true});let closing=false;
  const abort=()=>{closing=true;process.kill();};signal?.addEventListener('abort',abort,{once:true});
  process.once('error',()=>{if(!closing)onClose();});process.once('exit',()=>{signal?.removeEventListener('abort',abort);if(!closing)onClose();});
  return ()=>{signal?.removeEventListener('abort',abort);abort();};
}
export function denied(){const error=new Error('La prise en main a été refusée sur le poste distant.');error.code='CONSENT_DENIED';return error;}
// Image size and JPEG quality chosen from the viewer's toolbar: smaller and lighter, or sharper and heavier.
export const DESKTOP_LEVELS={fast:{width:1024,height:640,quality:35},balanced:{width:1600,height:1000,quality:60},sharp:{width:1920,height:1200,quality:75}};
export function encodeDesktop(rgba,width,height,jpeg,{stride=width*4,step=4,bgr=false,level='balanced'}={}){
  const box=DESKTOP_LEVELS[level]||DESKTOP_LEVELS.balanced;
  if(width<1||height<1||width>8192||height>8192||width*height>32000000)throw new Error('Dimensions du bureau non prises en charge.');
  const ratio=Math.min(1,box.width/width,box.height/height),w=Math.max(1,Math.floor(width*ratio)),h=Math.max(1,Math.floor(height*ratio)),pixels=Buffer.alloc(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const source=Math.floor(y/ratio)*stride+Math.floor(x/ratio)*step,destination=(y*w+x)*4;pixels[destination]=rgba[source+(bgr?2:0)];pixels[destination+1]=rgba[source+1];pixels[destination+2]=rgba[source+(bgr?0:2)];pixels[destination+3]=255;}
  let encoded=jpeg.encode({data:pixels,width:w,height:h},box.quality).data;if(encoded.length>470000)encoded=jpeg.encode({data:pixels,width:w,height:h},40).data;
  if(encoded.length>480000)throw new Error('Image du bureau trop volumineuse.');return {width:w,height:h,jpeg:Buffer.from(encoded).toString('base64')};
}
// Text of this poste's clipboard, read by a fixed system command when the viewer asks for it.
export async function readClipboard({platform=process.platform,run=nativeCommand,find=executable,signal}={}){
  let text='';
  if(platform==='win32')text=await run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Sta','-Command','[Console]::OutputEncoding=[Text.Encoding]::UTF8;Get-Clipboard -Raw'],{signal,timeout:15000});
  else if(platform==='darwin')text=await run('/usr/bin/pbpaste',[],{signal,timeout:5000});
  else{
    const wayland=await find('wl-paste'),xclip=wayland?null:await find('xclip');
    if(wayland)text=await run(wayland,['--no-newline'],{signal,timeout:5000});
    else if(xclip)text=await run(xclip,['-o','-selection','clipboard'],{signal,timeout:5000});
  }
  return String(text||'').replace(/\r?\n$/,'').slice(0,20000);
}
export async function openNativeDesktop(options){
  const module=await import('./remote-'+({win32:'windows',darwin:'macos',linux:'linux'})[process.platform]+'.mjs');
  return module.openDesktop(options);
}
