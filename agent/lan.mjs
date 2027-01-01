// Survey of the local network, asked from the poste record: devices, old encryption, SNMP, UPnP and factory passwords.
// Only private addresses of the network this poste is on are ever contacted.
import net from 'node:net';
import tls from 'node:tls';
import http from 'node:http';
import https from 'node:https';
import dgram from 'node:dgram';
import {randomInt} from 'node:crypto';
import {reverse} from 'node:dns/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {automaticMap,discoverHost,fixedProcess} from './network.mjs';
import {collectTopology} from './topology.mjs';
import {targets} from '../server/lib/wolfguard/scan-spec.mjs';

const PORTS=[21,22,23,80,135,139,443,445,515,554,631,1883,3389,5000,5001,8000,8008,8080,8443,8554,8883,9100];
const PLAIN=[80,5000,8000,8080],SECURE=[443,5001,8443];
const clean=(value,max=120)=>String(value??'').replace(/[\u0000-\u001f\u007f]+/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
const hex=mac=>String(mac||'').replace(/[^0-9a-f]/gi,'').toUpperCase().match(/../g)?.join(':')||'';
async function pool(items,size,work){let next=0;await Promise.all(Array.from({length:Math.min(size,items.length)},async()=>{while(next<items.length)await work(items[next++]);}));}

function opened(host,port,signal){
  return new Promise(resolve=>{
    const socket=net.connect({host,port,signal});const end=value=>{socket.destroy();resolve(value);};
    socket.setTimeout(700,()=>end(false));socket.once('connect',()=>end(true));socket.once('error',()=>end(false));
  });
}
// The certificate of a box or a printer is signed by nobody: it is not checked, and nothing private is sent.
export function page(url,{headers={},method='GET',body='',signal}={}){
  return new Promise(resolve=>{
    const secure=url.startsWith('https:'),request=(secure?https:http).request(url,{method,headers:{'User-Agent':'WolfGuard',Connection:'close',...headers},timeout:3000,signal,...(secure?{rejectUnauthorized:false,minVersion:'TLSv1',ciphers:'DEFAULT@SECLEVEL=0'}:{})},response=>{
      let text='';response.setEncoding('latin1');
      const end=()=>{response.destroy();resolve({status:response.statusCode,headers:response.headers,text});};
      response.on('data',chunk=>{text+=chunk;if(text.length>65536)end();});response.once('end',end);response.once('error',end);
    });
    const timer=setTimeout(()=>request.destroy(),6000);request.once('close',()=>clearTimeout(timer));
    request.once('timeout',()=>request.destroy());request.once('error',()=>resolve(null));request.once('close',()=>resolve(null));request.end(body);
  });
}
function oldTLS(host,port,signal){
  return new Promise(resolve=>{
    const socket=tls.connect({host,port,rejectUnauthorized:false,minVersion:'TLSv1',maxVersion:'TLSv1.1',ciphers:'DEFAULT@SECLEVEL=0'}),end=value=>{signal?.removeEventListener('abort',stop);socket.destroy();resolve(value);},stop=()=>end('');
    signal?.addEventListener('abort',stop,{once:true});
    socket.setTimeout(2500,()=>end(''));socket.once('secureConnect',()=>end(socket.getProtocol()||''));socket.once('error',()=>end(''));
  });
}

// SNMP v2c, read only: just enough BER for GetNext and GetBulk.
const length=n=>n<128?[n]:n<256?[0x81,n]:[0x82,n>>8,n&255];
const tlv=(tag,bytes)=>[tag,...length(bytes.length),...bytes];
const integer=n=>{const bytes=[];do{bytes.unshift(n&255);n=Math.floor(n/256);}while(n);if(bytes[0]&128)bytes.unshift(0);return tlv(2,bytes);};
const oidBytes=oid=>{const [a,b,...rest]=oid.split('.').map(Number);return tlv(6,[a*40+b,...rest.flatMap(n=>{const bytes=[n%128];while(n>=128){n=Math.floor(n/128);bytes.unshift(n%128|128);}return bytes;})]);};
export function snmpRequest(oid,id,repeat=20,community='public'){
  return Buffer.from(tlv(0x30,[...integer(1),...tlv(4,[...Buffer.from(community)]),...tlv(0xa5,[...integer(id),...integer(0),...integer(repeat),...tlv(0x30,tlv(0x30,[...oidBytes(oid),5,0]))])]));
}
function node(buffer,at){
  const tag=buffer[at];let size=buffer[at+1],start=at+2;
  if(size&128){const count=size&127;if(!count||count>3)throw new Error('SNMP');size=0;for(let i=0;i<count;i++)size=size*256+buffer[start++];}
  if(tag===undefined||!(start+size<=buffer.length))throw new Error('SNMP');
  return {tag,start,end:start+size};
}
const children=(buffer,parent)=>{const list=[];for(let at=parent.start;at<parent.end;){const child=node(buffer,at);list.push(child);at=child.end;}return list;};
function oidText(bytes){const parts=[Math.floor(bytes[0]/40),bytes[0]%40];let n=0;for(const byte of bytes.subarray(1)){n=n*128+(byte&127);if(!(byte&128)){parts.push(n);n=0;}}return parts.join('.');}
export function snmpAnswer(buffer){
  const pdu=children(buffer,node(buffer,0))[2],fields=children(buffer,pdu);if(pdu.tag!==0xa2)throw new Error('SNMP');
  const number=item=>{let n=0;for(const byte of buffer.subarray(item.start,item.end))n=n*256+byte;return n;};
  return {id:number(fields[0]),rows:children(buffer,fields[3]).map(row=>{const [name,value]=children(buffer,row);return {oid:oidText(buffer.subarray(name.start,name.end)),end:value.tag>=0x80,value:value.tag===4?buffer.subarray(value.start,value.end).toString('utf8'):[2,0x41,0x42,0x43,0x46].includes(value.tag)?number(value):''};})};
}
function snmp(host,oid,{repeat,signal}={}){
  return new Promise(resolve=>{
    const socket=dgram.createSocket('udp4'),id=randomInt(1,2**30);let timer,done=false;
    const end=value=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',stop);socket.close();resolve(value);},stop=()=>end(null);
    signal?.addEventListener('abort',stop,{once:true});timer=setTimeout(stop,1500);
    socket.once('error',stop);socket.on('message',(message,from)=>{if(from.address!==host)return;try{const answer=snmpAnswer(message);if(answer.id===id)end(answer.rows);}catch{}});
    socket.send(snmpRequest(oid,id,repeat),161,host,error=>{if(error)end(null);});
  });
}
async function column(host,base,signal){
  const values=new Map();let oid=base;
  while(values.size<400&&!signal?.aborted){
    const rows=await snmp(host,oid,{signal});if(!rows?.length)break;
    let last='';for(const row of rows){if(row.end||!row.oid.startsWith(base+'.')||values.has(row.oid.slice(base.length+1))){last='';break;}values.set(row.oid.slice(base.length+1),row.value);last=row.oid;}
    if(!last)break;oid=last;
  }
  return values;
}

// SSDP: the devices that answer a UPnP search, with the address of their description.
function ssdp(origin,target,signal){
  return new Promise(resolve=>{
    const socket=dgram.createSocket('udp4'),found=new Map();let done=false;
    const end=()=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',end);socket.close();resolve(found);},timer=setTimeout(end,3500);
    signal?.addEventListener('abort',end,{once:true});socket.once('error',end);
    socket.on('message',(message,from)=>{const location=/^location:\s*(\S+)/im.exec(message.toString('latin1'))?.[1];
      // The description is read only on the device that answered.
      try{const url=new URL(location);if(url.protocol==='http:'&&url.hostname===from.address&&!found.has(from.address))found.set(from.address,url.href);}catch{}});
    socket.bind(0,origin,()=>{const message=Buffer.from('M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: '+target+'\r\n\r\n');for(let i=0;i<2;i++)socket.send(message,1900,'239.255.255.250',()=>{});});
  });
}
const entities={lt:'<',gt:'>',quot:'"',apos:"'",amp:'&'};
const tag=(xml,name)=>clean((new RegExp('<(?:\\w+:)?'+name+'(?:\\s[^>]*)?>([^<]*)<','i').exec(xml)?.[1]||'').replace(/&(lt|gt|quot|apos|amp);/g,(all,key)=>entities[key]));

// Kind of a device, from what it said itself; the order matters, a NAS also shares files like a PC.
export function deviceKind({ports=[],text='',gateway=false}){
  const has=(...list)=>list.some(port=>ports.includes(port)),said=text.toLowerCase();
  if(gateway)return 'Box ou routeur';
  if(/camera|caméra|hikvision|dahua|reolink|ipcam|webcam|onvif|\bnvr\b|\bdvr\b/.test(said)||has(554,8554))return 'Caméra';
  if(/synology|diskstation|qnap|\bnas\b|truenas|freenas/.test(said))return 'NAS';
  if(has(9100,515)||/printer|laserjet|officejet|epson|brother|lexmark|xerox/.test(said))return 'Imprimante';
  if(/switch|procurve|catalyst|routeros|unifi|access point/.test(said))return 'Équipement réseau';
  if(has(1883,8883,8008)||/chromecast|sonos|allshare|philips hue|shelly|tasmota|tuya|roku|smart ?tv|bravia|webos|media ?renderer|echo|alexa/.test(said))return 'Objet connecté';
  if(has(135,3389)||has(445)&&has(139))return 'PC Windows';
  if(has(22))return 'Linux ou serveur';
  return 'Autre';
}
// A page that asks for a login or carries a title, served in clear and not sent on to HTTPS.
export function clearAdmin(answer){
  if(!answer||answer.status>=300&&answer.status<400)return false;
  return answer.status===401||/type\s*=\s*["']?password/i.test(answer.text)||answer.status===200&&/<title>[^<]*(?:admin|login|connexion|router|routeur|setup|config|gateway|box)[^<]*</i.test(answer.text);
}
const title=text=>clean(/<title[^>]*>([^<]*)</i.exec(text||'')?.[1],80);

async function inspect(address,{signal,description}){
  const ports=[],alerts=[];let text='';
  await pool(PORTS,PORTS.length,async port=>{if(await opened(address,port,signal))ports.push(port);});ports.sort((a,b)=>a-b);
  let product='',name='';const keep=value=>{if(value&&!text.includes(value))text+=' '+value;};
  if(description){const xml=(await page(description,{signal}))?.text||'';name=tag(xml,'friendlyName');product=clean([tag(xml,'manufacturer'),tag(xml,'modelName'),tag(xml,'modelNumber')].filter((value,index,list)=>value&&list.indexOf(value)===index).join(' '));keep(name);keep(product);}
  const seen=await snmp(address,'1.3.6.1.2.1.1.1',{repeat:1,signal}),system=clean(seen?.[0]?.oid?.startsWith('1.3.6.1.2.1.1.1.')?seen[0].value:'');
  if(system){alerts.push('SNMP lisible avec le mot « public »');product||=system;keep(system);}
  for(const port of ports.filter(port=>PLAIN.includes(port))){
    const answer=await page('http://'+address+':'+port+'/',{signal});if(!answer)continue;
    keep(title(answer.text));keep(clean(answer.headers.server));keep(clean(answer.headers['www-authenticate']));product||=title(answer.text)||clean(answer.headers.server);
    if(clearAdmin(answer))alerts.push('Réglages sans HTTPS (port '+port+')');
  }
  for(const port of ports.filter(port=>SECURE.includes(port))){
    const answer=await page('https://'+address+':'+port+'/',{signal});if(answer){keep(title(answer.text));keep(clean(answer.headers.server));product||=title(answer.text)||clean(answer.headers.server);}
    const old=await oldTLS(address,port,signal);if(old)alerts.push('Chiffrement dépassé '+old.replace('TLSv1.1','TLS 1.1').replace('TLSv1','TLS 1.0')+' (port '+port+')');
  }
  if(ports.includes(23))alerts.push('Telnet ouvert');
  if(ports.includes(21))alerts.push('FTP ouvert');
  if(!name)try{name=clean((await Promise.race([reverse(address),delay(1500,[])]))[0]);}catch{}
  return {address,name,product,ports,alerts,text};
}
// Windows notes each address conflict it meets (Tcpip, 4199).
async function windowsConflicts(run,signal){
  if(process.platform!=='win32')return [];
  try{
    const out=await run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',"[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false);@(Get-WinEvent -FilterHashtable @{LogName='System';ProviderName='Tcpip';Id=4199;StartTime=(Get-Date).AddDays(-7)} -MaxEvents 20 -ErrorAction SilentlyContinue|ForEach-Object{($_.Properties|ForEach-Object{$_.Value}) -join ' '}) -join \"`n\""],{signal,timeout:20000,maxBytes:20000});
    return out.split(/\r?\n/).flatMap(line=>{const address=/\b\d{1,3}(?:\.\d{1,3}){3}\b/.exec(line)?.[0],mac=/\b[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5}\b/i.exec(line)?.[0];return address?[{address,macs:[hex(mac)].filter(Boolean)}]:[];});
  }catch{return [];}
}
// Two readings of the neighbour table: one address that changed card between them is used twice.
export function neighbourConflicts(...readings){
  const cards=new Map();
  for(const reading of readings)for(const row of reading){const mac=hex(row.macAddress);if(!/^\d+(?:\.\d+){3}$/.test(row.address||'')||mac.length!==17||/^(?:00:){5}00$|^(?:FF:){5}FF$/.test(mac))continue;if(!cards.has(row.address))cards.set(row.address,new Set());cards.get(row.address).add(mac);}
  return [...cards].filter(([,macs])=>macs.size>1).map(([address,macs])=>({address,macs:[...macs]}));
}
async function devices({signal,run}){
  const map=automaticMap(),addresses=targets(map.target),inside=new Set(addresses);
  const read=()=>collectTopology({run,signal}).catch(()=>({routes:[],neighbors:[]}));
  const before=await read(),alive=new Set([map.origin.address]);
  const [described]=await Promise.all([ssdp(map.origin.address,'ssdp:all',signal),pool(addresses,32,async address=>{if(!signal?.aborted&&await discoverHost(address,{signal,timeoutMs:600}))alive.add(address);})]);
  const after=await read(),cards=new Map();
  // A phone that answers nothing still shows its card in the neighbour table.
  for(const row of after.neighbors){const mac=hex(row.macAddress);if(inside.has(row.address)&&mac.length===17&&!/^(?:00:){5}00$|^(?:FF:){5}FF$|^01:00:5E/.test(mac)){cards.set(row.address,mac);alive.add(row.address);}}
  for(const address of described.keys())if(inside.has(address))alive.add(address);
  const gateways=new Set(after.routes.filter(row=>row.prefix==='0.0.0.0/0').map(row=>row.gateway)),rows=[];
  cards.set(map.origin.address,hex(Object.values((await import('node:os')).networkInterfaces()).flat().find(item=>item?.address===map.origin.address)?.mac));
  await pool([...alive],12,async address=>{
    if(signal?.aborted)return;
    const found=await inspect(address,{signal,description:described.get(address)}),gateway=gateways.has(address);
    rows.push({address,mac:cards.get(address)||'',name:found.name,kind:deviceKind({...found,gateway}),product:found.product,ports:found.ports.join(', '),alerts:found.alerts.join(' ; '),ok:!found.alerts.length});
  });
  const order=value=>value.split('.').reduce((n,part)=>n*256+Number(part),0);rows.sort((a,b)=>order(a.address)-order(b.address));
  const conflicts=new Map();for(const row of [...neighbourConflicts(before.neighbors,after.neighbors),...await windowsConflicts(run,signal)])conflicts.set(row.address,row);
  for(const row of conflicts.values())rows.unshift({address:row.address,mac:'',name:'',kind:'Conflit d’adresse',product:row.macs.join(' et '),ports:'',alerts:'Deux appareils ont utilisé cette adresse',ok:false});
  const bad=rows.filter(row=>!row.ok).length;
  return {ok:true,code:'DONE',message:rows.length+' ligne(s) sur '+map.target+(bad?', '+bad+' à regarder.':'.'),rows};
}
async function upnp({signal}){
  const origin=automaticMap().origin.address,found=new Map();
  for(const version of [1,2])for(const [address,url] of await ssdp(origin,'urn:schemas-upnp-org:device:InternetGatewayDevice:'+version,signal))found.set(address,url);
  if(!found.size)return {ok:true,code:'DONE',message:'Aucune box ne répond en UPnP : rien n’est ouvert par ce moyen.',rows:[]};
  const rows=[];let read=0;
  for(const url of found.values()){
    const xml=(await page(url,{signal}))?.text||'',service=[...xml.matchAll(/<service>([\s\S]*?)<\/service>/gi)].map(match=>match[1]).find(part=>/WAN(?:IP|PPP)Connection/.test(part));if(!service)continue;
    const type=tag(service,'serviceType');let control;try{control=new URL(tag(service,'controlURL'),url);}catch{continue;}
    if(control.hostname!==new URL(url).hostname||!/^urn:[\w:.-]+$/.test(type))continue;
    read++;
    for(let index=0;index<200&&!signal?.aborted;index++){
      const body='<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:GetGenericPortMappingEntry xmlns:u="'+type+'"><NewPortMappingIndex>'+index+'</NewPortMappingIndex></u:GetGenericPortMappingEntry></s:Body></s:Envelope>';
      const answer=await page(control.href,{method:'POST',body,headers:{'Content-Type':'text/xml; charset="utf-8"',SOAPAction:'"'+type+'#GetGenericPortMappingEntry"','Content-Length':Buffer.byteLength(body)},signal});
      if(answer?.status!==200)break;
      rows.push({port:tag(answer.text,'NewExternalPort'),protocol:tag(answer.text,'NewProtocol'),address:tag(answer.text,'NewInternalClient'),internal:tag(answer.text,'NewInternalPort'),name:tag(answer.text,'NewPortMappingDescription'),ok:false});
    }
  }
  return {ok:true,code:'DONE',message:!read?'La box répond en UPnP mais ne donne pas ses ports.':rows.length?rows.length+' port(s) ouvert(s) sur Internet par UPnP.':'UPnP est actif, mais aucun port n’est ouvert sur Internet.',rows};
}
const size=n=>n>=1e9?(n/1e9).toFixed(1).replace('.',',')+' Gbit/s':n>=1e6?(n/1e6).toFixed(n>=1e7?0:1).replace('.',',')+' Mbit/s':Math.round(n/1e3)+' kbit/s';
async function switchPorts(host,signal){
  const IF='1.3.6.1.2.1.2.2.1.',X='1.3.6.1.2.1.31.1.1.1.',get=oid=>column(host,oid,signal);
  const descr=await get(IF+'2');
  if(!descr.size)return {ok:false,code:'FAILED',message:'Cet appareil ne répond pas en SNMP avec le mot « public ». C’est le bon réglage pour la sécurité ; sinon, active SNMP en lecture sur l’appareil.',rows:[]};
  const [names,state,speed,inErrors,outErrors]=await Promise.all([X+'1',IF+'8',X+'15',IF+'14',IF+'20'].map(get));
  const traffic=async()=>{let [down,up]=await Promise.all([get(X+'6'),get(X+'10')]);if(!down.size)[down,up]=await Promise.all([get(IF+'10'),get(IF+'16')]);return {down,up,at:performance.now()};};
  const first=await traffic();await delay(5000,undefined,{signal});const second=await traffic(),seconds=(second.at-first.at)/1000;
  const rate=(before,after)=>Number.isFinite(after-before)&&after>=before?size((after-before)*8/seconds):'—';
  const rows=[...descr].map(([index,label])=>{const errors=(inErrors.get(index)||0)+(outErrors.get(index)||0),up=state.get(index)===1;return {name:clean(names.get(index)||label,60),state:up?'Actif':'Inactif',speed:up&&speed.get(index)?size(speed.get(index)*1e6):'—',down:rate(first.down.get(index),second.down.get(index)),up:rate(first.up.get(index),second.up.get(index)),errors,ok:!errors};});
  return {ok:true,code:'DONE',message:rows.length+' port(s), '+rows.filter(row=>row.state==='Actif').length+' actif(s). Débit mesuré sur 5 secondes ; erreurs depuis le démarrage de l’appareil.',rows};
}
// A few well-known factory logins, tried slowly and only where the browser itself asks for the password (HTTP Basic).
const FACTORY=[['admin','admin'],['admin','password'],['admin',''],['admin','1234'],['root','root'],['user','user']];
async function factory(host,signal){
  const rows=[];
  for(const [scheme,port] of [['http',80],['http',8080],['https',443],['https',8443]]){
    if(!await opened(host,port,signal))continue;
    const url=scheme+'://'+host+':'+port+'/',attempt=pair=>page(url,{signal,headers:{Authorization:'Basic '+Buffer.from(pair.join(':')).toString('base64')}});
    const first=await page(url,{signal}),row={name:'Port '+port,ok:true,detail:''};rows.push(row);
    if(first?.status!==401||!/^basic/i.test(first.headers['www-authenticate']||'')){row.detail=first&&/type\s*=\s*["']?password/i.test(first.text)?'Connexion par formulaire : à vérifier à la main':'Aucune demande de mot de passe testable';continue;}
    const wrong=await attempt(['admin','wg-'+randomInt(1e9)]);if(wrong?.status!==401){row.detail='Réponse inattendue : test non concluant';continue;}
    row.detail='Mots de passe d’usine refusés';
    for(const pair of FACTORY){await delay(1000,undefined,{signal});const answer=await attempt(pair);if(!answer||answer.status===429||answer.status===403){row.detail='Test arrêté : l’appareil bloque les essais';break;}if(answer.status!==401){row.ok=false;row.detail='Mot de passe d’usine accepté pour « '+pair[0]+' » : change-le';break;}}
  }
  if(!rows.length)return {ok:true,code:'DONE',message:'Aucune page de réglage trouvée sur cet appareil.',rows};
  return {ok:true,code:'DONE',message:rows.some(row=>!row.ok)?'Un mot de passe d’usine marche encore.':'Aucun mot de passe d’usine accepté parmi ceux testés.',rows};
}
export async function runLanTool({name,arg},{signal,run=fixedProcess}={}){
  try{
    if(arg&&!targets(automaticMap().target).includes(arg))return {ok:false,code:'FAILED',message:'Cette adresse n’est pas sur le réseau de ce poste.',rows:[]};
    return await (name==='lan-devices'?devices({signal,run}):name==='lan-upnp'?upnp({signal}):name==='lan-snmp'?switchPorts(arg,signal):factory(arg,signal));
  }catch(error){return {ok:false,code:'FAILED',message:String(error.message||'Relevé impossible.').slice(0,300),rows:[]};}
}
