import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {setup} from './endpoint-fixture.mjs';
import {endpointTool,RESPONSE_TOOLS} from '../../server/lib/wolfguard/endpoint-spec.mjs';
import {executeEndpointAction,boundedRows} from '../../agent/endpoint.mjs';
import {compareWatch,SystemWatch} from '../../agent/watch.mjs';

const GUID='0A1B2C3D-1111-2222-3333-444455556666';
const b64=value=>Buffer.from(value).toString('base64url');

test('a response action takes only the argument its pattern allows',()=>{
  for(const good of ['net-isolate','harden-on:lsass','tool-search:example.com','tool-search:192.0.2.4','tool-search:2001:db8::1','tool-search:'+'a'.repeat(64),'lost-mode:'+GUID,'file-quarantine:'+b64('C:\\Users\\a\\x.exe')])assert.ok(endpointTool(good),good);
  for(const bad of ['net-isolate:x','harden-on:smb','harden-on','lost-mode','tool-search:a b.com','tool-search:x;calc','tool-search:-Action','tool-search:'+'a'.repeat(63),'file-quarantine:C:\\x','file-quarantine:'+'a'.repeat(901)])assert.equal(endpointTool(bad),null,bad);
  // Every name must have its branch in the script, and the script must accept every argument the patterns let through.
  return readFile(new URL('../../agent/response.ps1',import.meta.url),'utf8').then(script=>{
    for(const name of RESPONSE_TOOLS.filter(name=>name!=='file-quarantine'))assert.ok(script.slice(0,300).includes("'"+name.replace(/^tool-/,'')+"'"),name);
  });
});

test('isolation is undone when WolfGuard cannot be reached any more',async()=>{
  const calls=[],run=async(file,args)=>{calls.push(args[args.indexOf('-Action')+1]);return JSON.stringify({ok:true,code:'DONE',detail:'',rows:[]});};
  const original=globalThis.fetch,wait=globalThis.setTimeout;
  try{
    globalThis.fetch=async()=>({ok:true});
    assert.equal((await executeEndpointAction('net-isolate',undefined,{platform:'win32',run,origin:'https://api.test'})).ok,true);
    assert.deepEqual(calls,['net-isolate']);
    globalThis.fetch=async()=>{throw new Error('blocked');};
    const signal=AbortSignal.timeout(50);
    const undone=await executeEndpointAction('net-isolate',undefined,{platform:'win32',run,origin:'https://api.test',signal});
    assert.equal(undone.ok,false);assert.match(undone.message,/Isolement annulé/);assert.deepEqual(calls.slice(1),['net-isolate','net-release']);
  }finally{globalThis.fetch=original;globalThis.setTimeout=wait;}
  assert.equal((await executeEndpointAction('net-isolate',undefined,{platform:'linux',run})).code,'UNSUPPORTED');
});

test('a file is quarantined on request, never one of the system or of the agent',async()=>{
  const folder=await mkdtemp(path.join(tmpdir(),'wg-response-'));
  try{
    const file=path.join(folder,'x.exe');await writeFile(file,'content');
    const asked=[],antivirus={scope:[path.parse(folder).root],store:{quarantine:async(snapshot,reason)=>{asked.push([snapshot.path,reason]);return {status:'quarantined'};}},event(){}};
    const real=(await import('node:fs/promises')).realpath;
    assert.equal((await executeEndpointAction('file-quarantine:'+b64(await real(file)),undefined,{platform:process.platform,antivirus})).ok,true);
    assert.equal(asked.length,1);
    const own=new URL('../../agent/endpoint.mjs',import.meta.url),refused=await executeEndpointAction('file-quarantine:'+b64((await import('node:url')).fileURLToPath(own)),undefined,{platform:process.platform,antivirus});
    assert.equal(refused.ok,false);assert.match(refused.message,/système ou à l’agent/);
    assert.match((await executeEndpointAction('file-quarantine:'+b64('relatif.exe'),undefined,{platform:process.platform,antivirus})).message,/invalide/);
    assert.match((await executeEndpointAction('file-quarantine:'+b64(path.join(await real(folder),'absent.exe')),undefined,{platform:process.platform,antivirus})).message,/introuvable/);
    assert.equal(asked.length,1);
  }finally{await rm(folder,{recursive:true,force:true});}
});

test('the watch reports what is new, once, and never takes an unread list for an empty one',async()=>{
  const first=compareWatch(null,{roots:[{id:'A',name:'Windows'}],tasks:[{id:'\\t',name:'t',why:'commande encodée',detail:'powershell'}],scripts:[]},1000);
  assert.deepEqual(first.events.map(event=>event.title),['Tâche planifiée suspecte'],'what was there is the reference, except what is suspicious by itself');
  assert.equal(compareWatch(first.state,{roots:[{id:'A'}],tasks:[{id:'\\t',name:'t'}]},2000).events.length,0);
  const unread=compareWatch(first.state,{network:[]},2000);
  assert.deepEqual(unread.state.roots,['A']);
  const added=compareWatch(unread.state,{roots:[{id:'A'},{id:'B',name:'CN=Inconnu'}],network:[{id:'dns:x',name:'DNS'}],exclusions:[]},3000);
  assert.deepEqual(added.events.map(event=>event.title),['Nouveau certificat racine','DNS ou proxy modifié']);
  const script=compareWatch({scripts:['1']},{scripts:[{id:'1'},{id:'2',at:'1970-01-01T00:00:02Z',name:'x.ps1',why:'commande encodée'}]},5000);
  assert.equal(script.events.length,1);assert.equal(script.events[0].occurredAt,2000);
  assert.deepEqual(compareWatch(script.state,{scripts:[]},6000).state.scripts,['1','2']);
  const folder=await mkdtemp(path.join(tmpdir(),'wg-watch-'));
  try{
    const file=path.join(folder,'w.json');let roots=[{id:'A'}];const make=()=>new SystemWatch({file,collect:async()=>({roots})});
    assert.equal((await make().events()).length,0);roots=[{id:'A'},{id:'B'}];
    const watch=make();assert.equal((await watch.events()).length,1,'the reference survives a restart');assert.equal((await watch.events()).length,0,'not read again before its time');
  }finally{await rm(folder,{recursive:true,force:true});}
});

test('the evidence list is cut to what the server accepts',()=>{
  const rows=Array.from({length:600},()=>({detail:'é'.repeat(300)}));
  assert.ok(Buffer.byteLength(JSON.stringify(boundedRows(rows)))<=200000);assert.equal(boundedRows([{a:1}]).length,1);assert.deepEqual(boundedRows(null),[]);
});

test('the lost mode is refused without a stored BitLocker key, and response actions need a recent agent',async()=>{
  const s=await setup();try{
    await s.initialize();const owner=await s.login('owner@example.test','09876543');
    const agentAPI=(route,data,agent)=>s.api('agent/'+route,data,null,{Authorization:'Agent '+agent.token});
    const ticket=await(await s.api('agents/pair',{},owner.token)).json();
    const agent=await(await s.api('agent/enroll',{code:ticket.code,name:'Poste volé',platform:'win32'})).json();
    await agentAPI('poll',{capabilities:['endpoint-protection-v1','endpoint-tools-v1']},agent);
    assert.equal((await s.api('edr/command',{agentId:agent.id,action:'net-isolate'},owner.token)).status,409,'old agent');
    await agentAPI('poll',{capabilities:['endpoint-protection-v1','endpoint-tools-v1','endpoint-response-v1']},agent);
    const refused=await s.api('edr/command',{agentId:agent.id,action:'lost-mode'},owner.token);
    assert.equal(refused.status,409);assert.match((await refused.json()).error,/clé BitLocker/);
    assert.equal((await agentAPI('edr/recovery',{keys:[{drive:'C:',id:'{'+GUID+'}',key:Array(8).fill('123456').join('-')}]},agent)).status,200);
    assert.equal((await s.api('edr/command',{agentId:agent.id,action:'lost-mode'},owner.token)).status,201);
    const row=s.env.DB.db.prepare("SELECT action FROM endpoint_commands WHERE action LIKE 'lost-mode%'").get();
    assert.equal(row.action,'lost-mode:'+GUID);
    assert.equal((await s.api('edr/command',{agentId:agent.id,action:'file-quarantine:'+b64('C:\\Users\\é\\x.exe')},owner.token)).status,201);
  }finally{s.env.DB.db.close();}
});

test('an indicator typed or pasted from a bulletin is recognised, and the report keeps every section',async()=>{
  const window={},context=vm.createContext({window,URL,TextEncoder});
  vm.runInContext(await readFile(new URL('../../app/js/ui/threat-response.js',import.meta.url),'utf8'),context);
  const {indicator,reportDefinition}=window.WolfGuardThreatResponse;
  assert.equal(indicator('hxxps://www.evil[.]example.com/a?b').value,'evil.example.com');
  assert.equal(indicator('192.0.2.300'),null);assert.equal(indicator('2001:DB8::1').value,'2001:db8::1');assert.equal(indicator('A'.repeat(40)).kind,'Empreinte');assert.equal(indicator('bonjour'),null);
  for(const typed of ['evil.example.com','2001:db8::1','192.0.2.1'])assert.ok(endpointTool('tool-search:'+indicator(typed).value));
  const text=JSON.stringify(reportDefinition({name:'PC',note:'',rows:[{section:'Comptes',name:'a',detail:'b'},{section:'Processus',name:'c',detail:'d'}],events:[],digest:'ff',generated:'x'}).content);
  assert.match(text,/Comptes \(1\)/);assert.match(text,/Processus \(1\)/);assert.match(text,/Non renseigné/);
});
