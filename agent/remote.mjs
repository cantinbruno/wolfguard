import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {desktopInput,desktopFrame} from '../server/lib/wolfguard/remote-spec.mjs';
import {prepareDesktopRuntime,prepareDirectRuntime} from './remote-runtime.mjs';
import {openNativeDesktop,requestRemoteConsent,readClipboard} from './remote-native.mjs';
import {executeFileSession} from './files.mjs';
import {executeTerminalSession} from './terminal.mjs';

// The whole offer or answer (all candidates) travels once through the relay: no trickle exchange to keep in sync.
export function gathered(peer,timeoutMs=3000){
  return new Promise(resolve=>{
    if(peer.iceGatheringState==='complete')return resolve();
    const timer=setTimeout(resolve,timeoutMs);
    peer.addEventListener('icegatheringstatechange',()=>{if(peer.iceGatheringState==='complete'){clearTimeout(timer);resolve();}});
  });
}
// An image is larger than one data channel message can be: it goes in pieces, "c" for more to come, "e" for the last.
export const DIRECT_CHUNK=60000;
export function sendDirect(channel,frame){
  const text=JSON.stringify(frame);
  for(let index=0;index<text.length;index+=DIRECT_CHUNK)channel.send((index+DIRECT_CHUNK>=text.length?'e':'c')+text.slice(index,index+DIRECT_CHUNK));
}
export async function approveRemoteSession(client,session,{signal,onStatus=()=>{},requestConsent=requestRemoteConsent,consentIntervalMs=3000,consentTimeoutMs=60000}={}){
  const cancel=new AbortController(),combined=AbortSignal.any([cancel.signal,...(signal?[signal]:[])]);
  const timer=setTimeout(()=>cancel.abort(),consentTimeoutMs);let monitoring=null,approved=false;
  const exchange=status=>client.post('remote/consent',{id:session.id,lease:session.lease,status},{signal:AbortSignal.any([combined,AbortSignal.timeout(5000)])});
  try{
    const initial=await exchange('preparing');if(initial.status!=='preparing')return false;
    onStatus('Accord obligatoire : accepte ou refuse la demande affichée sur ce poste.',{state:'remote-consent'});
    monitoring=(async()=>{while(!combined.aborted){await delay(consentIntervalMs,undefined,{signal:combined}).catch(()=>{});if(combined.aborted)break;try{if((await exchange('preparing')).status!=='preparing'){cancel.abort();break;}}catch{cancel.abort();break;}}})();
    approved=await requestConsent({mode:session.mode||'desktop',signal:combined})===true;
    combined.throwIfAborted();
  }catch{approved=false;}
  finally{clearTimeout(timer);cancel.abort();await monitoring;}
  if(signal?.aborted)approved=false;
  try{const response=await client.post('remote/consent',{id:session.id,lease:session.lease,status:approved?'accepted':'denied'},{signal:AbortSignal.timeout(5000)});approved=approved&&response.status==='active';}catch{approved=false;}
  if(!approved)onStatus('Accès distant refusé ou demande expirée.',{state:'connected'});
  return approved;
}

export async function executeRemoteSession(client,session,options={}){
  const {signal,onStatus=()=>{},directory,openDesktop=openNativeDesktop,prepare=prepareDesktopRuntime,prepareDirect=prepareDirectRuntime,intervalMs=250,idleIntervalMs=1000,captureIntervalMs=250,directIntervalMs=100,terminalRunner=executeTerminalSession,fileRunner=executeFileSession,readClip=readClipboard}=options;
  if(!await approveRemoteSession(client,session,options))return;
  if(session.mode==='files')return fileRunner(client,session,{signal,onStatus});
  if(session.mode==='terminal')return terminalRunner(client,session,{signal,onStatus});
  const cancel=new AbortController(),external=()=>cancel.abort();signal?.addEventListener('abort',external,{once:true});if(signal?.aborted)cancel.abort();
  const deadline=setTimeout(()=>cancel.abort(),Math.max(0,Math.min(20*60000,session.expiresAt-Date.now())));
  let adapter=null,status='active',message='',frame=null,ack=0,lastFingerprint='',changedAt=Date.now(),inputAt=Date.now(),level='balanced',wantClipboard=false,clipboard=null;
  let peer=null,direct=null,rtcAnswer=null,directInputs=Promise.resolve();
  const exchange=async value=>client.post('remote/exchange',{id:session.id,lease:session.lease,ack,status,...value},{signal:cancel.signal});
  // One control action, from the relay or the direct link. Session settings stay in the agent: they never reach the
  // keyboard or the mouse.
  const handle=async value=>{
    if(value.type==='quality'){level=value.level;lastFingerprint='';return;}
    if(value.type==='clipboard'){wantClipboard=true;return;}
    if(value.type==='rtc-offer'){openDirect(value.sdp).catch(()=>{});return;}
    await adapter.input(value);
  };
  // Direct link: the viewer's offer arrives through the authenticated relay, the answer goes back the same way, then
  // images and actions travel peer to peer over an encrypted WebRTC data channel. The relay stays as the fallback.
  async function openDirect(sdp){
    peer?.close();peer=null;direct=null;
    const {RTCPeerConnection}=await prepareDirect(directory,{signal:cancel.signal});cancel.signal.throwIfAborted();
    const own=peer=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]});
    own.ondatachannel=({channel})=>{
      const opened=()=>{if(peer===own){direct=channel;lastFingerprint='';}};
      channel.onopen=opened;channel.onclose=()=>{if(direct===channel)direct=null;};
      channel.onmessage=({data})=>{directInputs=directInputs.then(async()=>{
        const events=JSON.parse(String(data));
        if(!adapter||status!=='active'||!Array.isArray(events)||!events.length||events.length>32)return;
        for(const event of events){cancel.signal.throwIfAborted();await handle(desktopInput(event));}
        inputAt=Date.now();
      }).catch(()=>{});};
      if(channel.readyState==='open')opened();
    };
    await own.setRemoteDescription({type:'offer',sdp});
    await own.setLocalDescription(await own.createAnswer());
    await gathered(own);
    if(peer===own&&!cancel.signal.aborted)rtcAnswer=own.localDescription.sdp;
  }
  const monitor=(async()=>{
    while(!cancel.signal.aborted){
      const started=Date.now();
      try{
        const latest=frame,copied=clipboard,answer=rtcAnswer;frame=null;clipboard=null;rtcAnswer=null;const response=await exchange({...(latest?{frame:latest}:{}),...(copied!==null?{clipboard:copied}:{}),...(answer?{rtc:answer}:{})});
        if(!['preparing','active'].includes(response.status)){cancel.abort();break;}
        if(status==='active'&&adapter)for(const batch of response.inputs||[]){
          if(batch.seq<=ack)continue;
          if(batch.seq!==ack+1)throw new Error('Ordre des actions interrompu.');
          for(const event of batch.events){cancel.signal.throwIfAborted();await handle(desktopInput(event));}
          inputAt=Date.now();
          ack=batch.seq;
        }
      }catch(error){if(!cancel.signal.aborted){status='error';message='Connexion de prise en main interrompue.';}cancel.abort();break;}
      // At most 4 exchanges a second while something moves, one a second when the screen and the controls are still.
      // With the direct link open the relay only keeps the session alive (and carries the clipboard).
      const quiet=direct||Date.now()-Math.max(changedAt,inputAt)>5000;
      await delay(Math.max(0,(quiet?idleIntervalMs:intervalMs)-(Date.now()-started)),undefined,{signal:cancel.signal}).catch(()=>{});
    }
  })();
  try{
    onStatus('Préparation de la prise en main. Chargement des composants du bureau…',{state:'remote-preparing'});
    const runtime=await prepare(directory,{signal:cancel.signal});cancel.signal.throwIfAborted();
    adapter=await openDesktop({...runtime,consentGranted:true,signal:cancel.signal,onClose:()=>cancel.abort()});
    cancel.signal.throwIfAborted();status='active';
    onStatus('Prise en main active. Le bureau, la souris et le clavier sont partagés. Tu peux arrêter la session ici.',{state:'remote'});
    while(!cancel.signal.aborted){
      const started=Date.now();
      // Keep a single latest frame while the relay is busy; never queue old images. An image identical to the last one
      // sent is not sent again: every image goes through the server's database and its free daily quota.
      if(wantClipboard){wantClipboard=false;try{clipboard=await readClip({signal:cancel.signal});}catch{clipboard='';}}
      const next=desktopFrame(await adapter.capture({level})),fingerprint=createHash('sha256').update(next.width+'x'+next.height+':'+JSON.stringify(next.screens||[])+':'+String(next.jpeg)).digest('hex');
      const link=direct?.readyState==='open'?direct:null;
      // A slow direct link skips images instead of queueing them; the next capture is tried again.
      if(fingerprint!==lastFingerprint&&!(link&&link.bufferedAmount>2000000)){
        lastFingerprint=fingerprint;changedAt=Date.now();
        if(link)try{sendDirect(link,next);}catch{direct=null;frame=next;}else frame=next;
      }
      await delay(Math.max(0,(link?directIntervalMs:captureIntervalMs)-(Date.now()-started)),undefined,{signal:cancel.signal}).catch(()=>{});
    }
  }catch(error){if(!cancel.signal.aborted){status=error.code==='CONSENT_DENIED'?'denied':'error';message=String(error.message||'Bureau indisponible.').slice(0,500);}cancel.abort();}
  finally{
    clearTimeout(deadline);signal?.removeEventListener('abort',external);
    try{await adapter?.close();}catch{}
    try{peer?.close();}catch{}
    await monitor;
    try{await client.post('remote/exchange',{id:session.id,lease:session.lease,ack,status:['denied','error'].includes(status)?status:'closed',message:message||'Session terminée sur le poste distant.'},{signal:AbortSignal.timeout(2500)});}catch{}
    onStatus(message||'Prise en main terminée.',{state:'connected'});
  }
}
