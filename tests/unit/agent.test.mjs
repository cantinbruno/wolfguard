import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {randomBytes,createHash} from 'node:crypto';
import {createServer} from 'node:net';
import {handleAPI} from '../../server/lib/wolfguard/core.mjs';
import {scanSpec,targets,singleTarget} from '../../server/lib/wolfguard/scan-spec.mjs';
import {runNetworkScan,fixedProcess,cachedTargetAddresses,activeTargetAddress,passiveTargetRows} from '../../agent/network.mjs';
import {fileURLToPath} from 'node:url';
import {PassThrough} from 'node:stream';
import {desktopAgent,runAgent} from '../../agent/agent.mjs';
import {selfUninstall} from '../../agent/self-uninstall.mjs';
import {pollIntervalSeconds} from '../../server/lib/wolfguard/presence.mjs';
import {mkdtempSync,readdirSync as listDirectory,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {evaluateSecurity} from '../../agent/security-rules.mjs';

test('four workspaces keep network scans separate from host security audits and evaluate only available Windows evidence',async()=>{
  assert.throws(()=>scanSpec({workspace:'active',strategy:'active',target:'192.168.1.0/24',ports:'22,80,443'}));
  assert.throws(()=>scanSpec({workspace:'active',strategy:'active',target:'192.168.1.0/24',ports:'1-17'}));
  assert.throws(()=>scanSpec({workspace:'passive',strategy:'passive',passiveScope:'listeners'}));
  assert.equal(scanSpec({workspace:'passive',strategy:'passive',target:'192.168.1.1',passiveScope:'all'}).passiveScope,'neighbours');
  assert.equal(scanSpec({workspace:'map',strategy:'active',mode:'discovery',target:'192.168.1.0/24'}).addresses.length,254);
  assert.throws(()=>scanSpec({workspace:'map',strategy:'active',mode:'tcp',target:'127.0.0.1',ports:'80'}));
  assert.throws(()=>scanSpec({workspace:'vulnerability',strategy:'passive',passiveScope:'all'}));
  const missing=evaluateSecurity({});assert.ok(missing.results.every(row=>row.status==='notchecked'));
  const now=Date.parse('2026-10-30T12:00:00Z');
  const snapshot={firewall:{available:true,profiles:[{name:'Domain',enabled:null}]},smb:{available:true,enabled:true},installer:{available:true,machine:1,user:0},defender:{available:true,mode:'Passive',realtime:false,signatureAge:0},updates:{available:true,lastSearch:'2025-01-01',pending:[]}};
  const checked=evaluateSecurity(snapshot,now),find=id=>checked.results.find(row=>row.checkId===id);
  assert.equal(find('smb1').status,'issue');assert.equal(find('installer-elevation').status,'issue');assert.equal(find('firewall-Domain').status,'notchecked');
  assert.equal(find('updates-cache').status,'notchecked');assert.equal(find('defender-realtime').status,'notchecked');assert.equal(find('defender-signatures').status,'notchecked');
  snapshot.updates={available:true,lastSearch:new Date(now).toISOString(),pending:[{title:'Security KB123',ids:['123'],severity:'Critical'}]};
  const securityCollector=async()=>evaluateSecurity(snapshot,now);
  const report=await runNetworkScan({workspace:'vulnerability',strategy:'passive',passiveScope:'security'},{securityCollector,passiveCollector:()=>{throw new Error('Wrong collector');}});
  assert.equal(report.workspace,'vulnerability');assert.ok(report.results.some(row=>row.title==='Security KB123'&&row.severity==='critical'&&row.status==='issue'));
  assert.equal(new Set(report.results.map(row=>row.checkId)).size,report.results.length);
});

async function until(predicate,timeout=6000){const end=Date.now()+timeout;while(!predicate()){if(Date.now()>end)throw new Error('Agent state timeout');await new Promise(resolve=>setTimeout(resolve,15));}}

test('tray sharing Stop cancels only the remote session and leaves the agent connected',async()=>{
  const input=new PassThrough(),events=[];let first=true,started=false,ended=false;
  const client={origin:'https://fixture.invalid',async post(route){assert.equal(route,'poll');if(first){first=false;return {remote:{id:'a'.repeat(32)}};}return {};}};
  const work=desktopAgent({protectionRunner:async()=>{},client,input,pollMs:2,emit:event=>events.push(event),store:{async load(){return {api:client.origin,token:'b'.repeat(64)};}},remoteRunner:async(_client,_session,{signal,onStatus})=>{
    started=true;onStatus('Remote fixture',{state:'remote'});
    await new Promise(resolve=>{if(signal.aborted)return resolve();signal.addEventListener('abort',resolve,{once:true});});ended=true;
  }});
  try{
    await until(()=>started);input.write(JSON.stringify({type:'stop-remote'})+'\n');
    await until(()=>ended&&events.some(event=>event.state==='connected'));
    assert.equal(events.some(event=>event.state==='stopped'),false);
  }finally{input.end();await work;}
});
class D1{
  constructor(){this.db=new DatabaseSync(':memory:');for(const file of readdirSync(new URL('../../server/drizzle/',import.meta.url)).filter(name=>name.endsWith('.sql')).sort())this.db.exec(readFileSync(new URL('../../server/drizzle/'+file,import.meta.url),'utf8'));}
  prepare(sql){const statement=this.db.prepare(sql);let values=[];return {bind(...args){values=args;return this;},async first(){return statement.get(...values)||null;},async all(){return {results:statement.all(...values)};},async run(){const result=statement.run(...values);return {meta:{changes:Number(result.changes)}};}};}
  async batch(statements){this.db.exec('BEGIN');try{const results=[];for(const statement of statements)results.push(await statement.run());this.db.exec('COMMIT');return results;}catch(e){this.db.exec('ROLLBACK');throw e;}}
}
async function setup(){
  const activation=randomBytes(32).toString('hex');let now=1800000000000;
  const env={DB:new D1(),BUCKET:{},AUTH_PEPPER:'1'.repeat(64),WORKSPACE_KEY_ENCRYPTION_KEY:'4'.repeat(64),STORAGE_KEY:'2'.repeat(64),BOOTSTRAP_HASH:createHash('sha256').update(activation).digest('hex')};
  const api=async(path,body,credential,method=body===undefined?'GET':'POST',origin='https://wolfguard.wavetools.fr')=>handleAPI(new Request('https://test.invalid/api/'+path,{method,headers:{...(origin?{Origin:origin}:{}),...(credential?{Authorization:credential}:{}),'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}),env,()=>now);
  // Activation header is intentionally supplied only through this local fixture.
  const response=await handleAPI(new Request('https://test.invalid/api/setup',{method:'POST',headers:{'X-WG-Activation':activation,'Content-Type':'application/json'},body:JSON.stringify({code:'07942685'})}),env,()=>now);
  const user='Bearer '+(await response.json()).token;
  async function pair(name='Agent de test',platform='win32'){const ticket=await (await api('agents/pair',{},user)).json();const result=await api('agent/enroll',{code:ticket.code,name,platform});assert.equal(result.status,200);const agent=await result.json();await api('agent/poll',{capabilities:['network-target-v1','network-scan-v3']},'Agent '+agent.token);return {...agent,auth:'Agent '+agent.token,code:ticket.code};}
  return {api,user,pair,env,advance:ms=>{now+=ms;}};
}
test('scan plans allow public unicast targets while rejecting injection, multicast and excessive scans',()=>{
  assert.equal(targets('192.168.1.0/24').length,254);assert.equal(targets('127.0.0.1')[0],'127.0.0.1');assert.equal(targets('::1')[0],'::1');
  for(const value of ['169.254.1.2;echo hi','example.com','0.0.0.0','224.0.0.1','255.255.255.255','::','ff02::1','::ffff:224.0.0.1','192.168.0.0/16','10.0.0.1-10.0.2.1'])assert.throws(()=>targets(value),value);
  for(const [value,expected] of [['8.8.8.8','8.8.8.8'],['::ffff:8.8.8.8','8.8.8.8'],['2001:db8::1','2001:db8::1']])assert.deepEqual(targets(value),[expected]);
  assert.equal(targets('8.8.8.0/24').length,254);
  const input={strategy:'active',target:'127.0.0.1',ports:'22,80,443',mode:'tcp',timeoutMs:200,concurrency:2};assert.deepEqual(scanSpec(scanSpec(input)),scanSpec(input));
  for(const change of [{ports:'1-65535'},{concurrency:99},{timeoutMs:9999},{target:'192.168.0.0/24',ports:'1-100'},{mode:'shell'},{ports:'22;curl invalid'}])assert.throws(()=>scanSpec({...input,...change}));
});

test('active and passive require one IP/FQDN and discard caller-supplied address lists',async()=>{
  for(const target of ['',null,'10.0.0.0/24','10.0.0.1-10.0.0.2','10.0.0.1 10.0.0.2','http://host.example','host.example:443','*.example','-a.example','bad..example','0.0.0.0','224.0.0.1','::','ff02::1']){
    for(const strategy of ['active','passive'])assert.throws(()=>scanSpec({strategy,workspace:strategy,target,ports:'443'}),String(target));
  }
  assert.equal(singleTarget(' Serveur-test.Exemple.Local. '),'serveur-test.exemple.local');
  assert.deepEqual(scanSpec({strategy:'active',target:'10.0.0.1',ports:'443',addresses:['10.0.0.2']}).addresses,['10.0.0.1']);
  for(const answers of [[{address:'224.0.0.1'}],[{address:'10.0.0.1'},{address:'::'}],[]])await assert.rejects(activeTargetAddress('host.example',{lookup:async()=>answers}));
  assert.equal(await activeTargetAddress('host.example',{lookup:async()=>[{address:'8.8.8.8'},{address:'1.1.1.1'}]}),'8.8.8.8');
  const s=await setup();try{
    const agent=await s.pair();await s.api('agent/poll',{capabilities:['network-scan-v2']},agent.auth);
    for(const strategy of ['active','passive'])assert.equal((await s.api('scans',{agentId:agent.id,strategy,target:'10.0.0.1',ports:'443'},s.user)).status,409);
  }finally{s.env.DB.db.close();}
});

test('passive FQDN reads only cached associations, returns only its address and never calls DNS',async()=>{
  const rows=[{address:'192.168.1.1',transport:'ARP',status:'observed'},{address:'192.168.1.2',transport:'ARP',status:'observed'}];
  for(const platform of ['linux','darwin','win32']){
    let reads=0,commands=0;
    const cacheOptions={platform,read:async()=>{reads++;return '192.168.1.1 serveur-test.example.local alias.example.local # note\n192.168.1.2 other.example.local';},run:async(file,args,options)=>{commands++;assert.equal(platform,'win32');assert.equal(file,'powershell.exe');assert.match(args.at(-1),/Get-DnsClientCache/);assert.doesNotMatch(args.at(-1),/Resolve-DnsName|ping|nslookup/);assert.equal(options.input,'serveur-test.example.local');return '[]';}};
    const report=await runNetworkScan({strategy:'passive',target:'serveur-test.example.local'},{passiveCollector:async()=>({results:rows}),cacheOptions,lookup:()=>{throw new Error('DNS forbidden');}});
    assert.equal(reads,1);assert.equal(commands,platform==='win32'?1:0);assert.deepEqual(report.results.map(row=>row.address),['192.168.1.1']);assert.equal(report.target,'serveur-test.example.local');
  }
  const cached=await cachedTargetAddresses('host.example',[],{platform:'win32',read:async()=>'',run:async()=>JSON.stringify(['192.168.1.2','8.8.8.8'])});assert.deepEqual(cached,['192.168.1.2','8.8.8.8']);
  const missing=await runNetworkScan({strategy:'passive',target:'unknown.example'},{passiveCollector:async()=>({results:rows}),cacheOptions:{platform:'linux',read:async()=>''},lookup:()=>{throw new Error('DNS forbidden');}});
  assert.equal(missing.results.length,0);assert.ok(missing.warnings.some(value=>value.includes('Aucune association locale')));
  const ipv6=await runNetworkScan({strategy:'passive',target:'fd00::1'},{passiveCollector:async()=>({results:[{address:'fd00:0000:0000:0000:0000:0000:0000:0001',transport:'NDP',status:'observed'},{address:'fd00::2',transport:'NDP',status:'observed'}]})});assert.deepEqual(ipv6.results.map(row=>row.address),['fd00::1']);
});

test('passive observations retain target DNS, remote ports and owners without leaking unrelated sockets',async()=>{
  const snapshot={localAddresses:['192.168.1.10'],results:[
    {address:'8.8.8.8',hostname:'dns.example',transport:'DNS',status:'observed',ttl:120},
    {address:'192.168.1.10',port:51000,remoteAddress:'8.8.8.8',remotePort:443,transport:'TCP',status:'connection',pid:42,processName:'browser'},
    {address:'192.168.1.10',port:51001,remoteAddress:'8.8.8.8',remotePort:443,transport:'TCP',status:'connection',pid:42,processName:'browser'},
    {address:'192.168.1.10',port:51002,remoteAddress:'1.1.1.1',remotePort:443,transport:'TCP',status:'connection',pid:43},
    {address:'0.0.0.0',port:8080,transport:'TCP',status:'listening',pid:77},
    {address:'::',port:5353,transport:'UDP',status:'bound',pid:78}]};
  const rows=passiveTargetRows(snapshot,['8.8.8.8'],'8.8.8.8');assert.equal(rows.length,3);
  assert.ok(rows.every(row=>row.address==='8.8.8.8'));assert.equal(rows[0].ttl,120);
  assert.equal(rows[1].port,443);assert.equal(rows[1].localPort,51000);assert.equal(rows[1].processName,'browser');
  assert.equal(passiveTargetRows(snapshot,['9.9.9.9'],'9.9.9.9').length,0);
  const local=passiveTargetRows(snapshot,['192.168.1.10'],'192.168.1.10');
  assert.equal(local.filter(row=>['listening','bound'].includes(row.status)).length,2);
  const report=await runNetworkScan({workspace:'passive',strategy:'passive',target:'dns.example'},
    {passiveCollector:async()=>snapshot,cacheOptions:{platform:'linux',read:async()=>''},lookup:()=>{throw new Error('Network DNS forbidden');}});
  assert.equal(report.results.length,3);assert.ok(report.results.every(row=>row.address==='8.8.8.8'));
});

test('one enrollment on each supported OS can execute all four scoped workspaces',async()=>{
  const s=await setup();
  try{
    const ticket=await (await s.api('agents/pair',{},s.user)).json();
    assert.equal((await s.api('agent/enroll',{code:ticket.code,name:'Unsupported',platform:'freebsd'})).status,400);
    for(const platform of ['win32','linux','darwin']){
      const agent=await s.pair('Poste '+platform,platform);
      await s.api('agent/poll',{capabilities:['security-audit-v1','network-target-v1','network-scan-v3']},agent.auth);
      const list=await (await s.api('agents',undefined,s.user)).json();
      assert.equal(list.agents.find(item=>item.id===agent.id).platform,platform);
      for(const workspace of ['passive','active','map','vulnerability']){
        const spec={agentId:agent.id,workspace,strategy:['active','map'].includes(workspace)?'active':'passive',...(workspace==='active'?{target:'127.0.0.1',ports:'22',mode:'tcp'}:workspace==='map'?{target:'127.0.0.1',mode:'discovery'}:{target:'127.0.0.1',passiveScope:workspace==='vulnerability'?'security':'all'})};
        const created=await s.api('scans',spec,s.user);assert.equal(created.status,201);
        const job=(await (await s.api('agent/poll',{},agent.auth)).json()).job;
        assert.equal(job.spec.workspace,workspace);
        const update=await s.api('agent/update',{id:job.id,lease:job.lease,revision:job.revision+1,status:'completed',completed:0,total:0,report:{strategy:spec.strategy,workspace,platform,results:[],warnings:[]}},agent.auth);
        assert.equal(update.status,200);
        const result=await (await s.api('scans/result?id='+job.id,undefined,s.user)).json();
        assert.equal(result.report.platform,platform);assert.equal(result.workspace,workspace);
      }
    }
  }finally{s.env.DB.db.close();}
});

test('CERT-FR analysis is authenticated, cached and encrypted separately from immutable agent evidence',async()=>{
  const s=await setup();try{
    const a=await s.pair('CERT-FR fixture');await s.api('agent/poll',{capabilities:['network-scan-v3','network-target-v1']},a.auth);
    const created=await(await s.api('scans',{agentId:a.id,workspace:'active',strategy:'active',target:'127.0.0.1',ports:'22',mode:'tcp'},s.user)).json();
    assert.equal((await s.api('scans/intelligence',{id:created.id},s.user)).status,409);
    const job=(await(await s.api('agent/poll',{},a.auth)).json()).job;
    const report={strategy:'active',workspace:'active',results:[{address:'127.0.0.1',port:22,transport:'TCP',status:'open',product:'OpenSSH',version:'9.7p1'}],warnings:[]};
    await s.api('agent/update',{id:job.id,lease:job.lease,revision:job.revision+1,status:'completed',completed:1,total:1,report},a.auth);
    const before=s.env.DB.db.prepare('SELECT result_cipher FROM scan_jobs WHERE id=?').get(job.id).result_cipher;
    let calls=0;s.env.LOCAL_TEST_ORIGIN='http://localhost';s.env.CERTFR_FETCH=async url=>{calls++;if(url.endsWith('/avis/json/'))return Response.json([{reference:'CERTFR-2026-AVI-0001',title:'OpenSSH',last_revision_date:'2026-11-06'}]);if(url.endsWith('/alerte/json/'))return Response.json([]);return Response.json({reference:'CERTFR-2026-AVI-0001',title:'OpenSSH security',affected_systems:[{product:{name:'OpenSSH'},description:'versions antérieures à 9.8p1'}],cves:[{name:'CVE-2024-6387'}],summary:'Evidence',content:'Update OpenSSH'});};
    assert.equal((await s.api('scans/intelligence',{id:job.id})).status,401);assert.equal((await s.api('scans/intelligence',{id:job.id},a.auth)).status,401);
    const response=await s.api('scans/intelligence',{id:job.id},s.user);assert.equal(response.status,200,await response.clone().text());const value=await response.json();assert.equal(value.intelligence.findings[0].reference,'CERTFR-2026-AVI-0001');
    const count=calls;assert.equal((await s.api('scans/intelligence',{id:job.id},s.user)).status,200);assert.equal(calls,count);
    const disk=s.env.DB.db.prepare('SELECT result_cipher FROM scan_intelligence WHERE job_id=?').get(job.id).result_cipher;assert.ok(!disk.includes('CVE-2024-6387'));assert.equal(s.env.DB.db.prepare('SELECT result_cipher FROM scan_jobs WHERE id=?').get(job.id).result_cipher,before);
    const loaded=await(await s.api('scans/result?id='+job.id,undefined,s.user)).json();assert.equal(loaded.intelligence.findings[0].url,'https://cert.cyber.gouv.fr/avis/CERTFR-2026-AVI-0001/');assert.deepEqual(loaded.report,report);
    assert.equal((await s.api('scans/delete',{id:job.id},s.user)).status,200);assert.equal(s.env.DB.db.prepare('SELECT COUNT(*) AS n FROM scan_intelligence').get().n,0);
  }finally{s.env.DB.db.close();}
});
test('download pairing links last one hour and expire exactly at the boundary',async()=>{
  const s=await setup();try{
    const tickets=[];
    for(let i=0;i<3;i++)tickets.push(await(await s.api('agents/pair',{},s.user)).json());
    for(const ticket of tickets)assert.equal(ticket.expiresAt,1800000000000+60*60*1000);
    s.advance(45*60*1000);
    const enroll=code=>s.api('agent/enroll',{code,name:'One-hour link',platform:'linux'});
    assert.equal((await enroll(tickets[0].code)).status,200,'a link still works after forty-five minutes');
    assert.equal((await enroll(tickets[0].code)).status,403,'links remain single use');
    s.advance(15*60*1000-1);
    assert.equal((await enroll(tickets[1].code)).status,200,'valid until the last millisecond');
    s.advance(1);
    assert.equal((await enroll(tickets[2].code)).status,403,'expired at exactly one hour');
  }finally{s.env.DB.db.close();}
});

test('a poste can ask to join without a code and only an authorised approval gives it a credential',async()=>{
  const s=await setup();try{
    assert.equal((await s.api('agent/enroll/request',{name:'Serveur api',platform:'linux'})).status,403,'nobody can queue a request while no window is open');
    assert.notEqual((await s.api('agents/enroll-window',{})).status,200,'only an authorised account opens the window');
    assert.equal((await s.api('agents/enroll-window',{},s.user)).status,200);
    const asked=await s.api('agent/enroll/request',{name:'Serveur api',platform:'linux'});
    assert.equal(asked.status,201);
    const request=await asked.json();
    assert.match(request.userCode,/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.match(request.pollToken,/^[a-f0-9]{64}$/);
    assert.equal((await s.api('agent/enroll/request',{name:'x',platform:'freebsd'})).status,400,'unknown systems are refused');
    // Until approval the poste only learns that it must wait: no credential, no agent row.
    const waiting=await (await s.api('agent/enroll/poll',{requestId:request.requestId,pollToken:request.pollToken})).json();
    assert.deepEqual(waiting,{status:'pending'});
    assert.equal((await s.api('agent/enroll/poll',{requestId:request.requestId,pollToken:'0'.repeat(64)})).status,200);
    assert.equal((await (await s.api('agent/enroll/poll',{requestId:request.requestId,pollToken:'0'.repeat(64)})).json()).status,'expired','a wrong poll token learns nothing');
    assert.equal(s.env.DB.db.prepare('SELECT COUNT(*) AS n FROM scan_agents').get().n,0);
    // Anonymous callers can neither list nor approve.
    assert.notEqual((await s.api('agents/pending')).status,200);
    assert.notEqual((await s.api('agents/pending/approve',{id:request.requestId})).status,200);
    const listed=await (await s.api('agents/pending',undefined,s.user)).json();
    assert.equal(listed.requests.length,1);
    assert.equal(listed.requests[0].name,'Serveur api');
    assert.equal(listed.requests[0].userCode,request.userCode);
    assert.equal((await s.api('agents/pending/approve',{id:request.requestId},s.user)).status,200);
    assert.equal((await s.api('agents/pending/approve',{id:request.requestId},s.user)).status,404,'a request is approved once');
    const approved=await (await s.api('agent/enroll/poll',{requestId:request.requestId,pollToken:request.pollToken})).json();
    assert.equal(approved.status,'approved');assert.match(approved.token,/^[a-f0-9]{64}$/);
    const again=await (await s.api('agent/enroll/poll',{requestId:request.requestId,pollToken:request.pollToken})).json();
    assert.equal(again.status,'expired','the credential is delivered once');
    assert.equal((await s.api('agent/poll',{capabilities:['network-scan-v3']},'Agent '+approved.token)).status,200,'the approved credential works');
    assert.equal(s.env.DB.db.prepare('SELECT COUNT(*) AS n FROM scan_enroll_requests').get().n,0);
  }finally{s.env.DB.db.close();}
});

test('a refused or expired enrollment request never produces a credential and requests are rate limited',async()=>{
  const s=await setup();try{
    await s.api('agents/enroll-window',{},s.user);
    const first=await (await s.api('agent/enroll/request',{name:'Refusé',platform:'linux'})).json();
    assert.equal((await s.api('agents/pending/deny',{id:first.requestId},s.user)).status,200);
    assert.equal((await (await s.api('agent/enroll/poll',{requestId:first.requestId,pollToken:first.pollToken})).json()).status,'denied');
    assert.equal(s.env.DB.db.prepare('SELECT COUNT(*) AS n FROM scan_agents').get().n,0);
    const slow=await (await s.api('agent/enroll/request',{name:'Trop lent',platform:'darwin'})).json();
    let refused=0;
    for(let index=0;index<8;index++)if((await s.api('agent/enroll/request',{name:'Poste '+index,platform:'linux'})).status===429)refused++;
    assert.ok(refused>0,'too many waiting requests are refused');
    s.advance(15*60*1000);
    assert.equal((await s.api('agent/enroll/request',{name:'Après la fenêtre',platform:'linux'})).status,403,'the window closes after fifteen minutes');
    assert.equal((await (await s.api('agent/enroll/poll',{requestId:slow.requestId,pollToken:slow.pollToken})).json()).status,'pending','a request has no delay: it waits for the owner');
    assert.equal((await (await s.api('agents/pending',undefined,s.user)).json()).requests.some(row=>row.id===slow.requestId),true);
    s.advance(31*24*3600*1000);
    assert.equal((await (await s.api('agent/enroll/poll',{requestId:slow.requestId,pollToken:slow.pollToken})).json()).status,'expired','forgotten requests are dropped after thirty days');
    assert.equal(s.env.DB.db.prepare("SELECT COUNT(*) AS n FROM scan_agents WHERE id IS NOT NULL").get().n,0,'an expired request never produced a credential');
  }finally{s.env.DB.db.close();}
});

test('installing the same poste again replaces its record instead of listing it twice',async()=>{
  const s=await setup();try{
    const first=await s.pair('api','linux'),other=await s.pair('autre','linux');
    await s.api('agents/enroll-window',{},s.user);
    const asked=await (await s.api('agent/enroll/request',{name:'API',platform:'linux'})).json();
    const listed=await (await s.api('agents/pending',undefined,s.user)).json();
    assert.equal(listed.requests[0].replaces,1,'the owner is told this is a reinstallation');
    const approved=await s.api('agents/pending/approve',{id:asked.requestId},s.user);
    assert.equal(approved.status,200);
    assert.equal((await approved.json()).replaced,1);
    const answer=await (await s.api('agent/enroll/poll',{requestId:asked.requestId,pollToken:asked.pollToken})).json();
    assert.equal(answer.id,first.id,'the same record is kept, with its group and history');
    assert.notEqual(answer.token,first.token);
    assert.equal((await s.api('agent/poll',{capabilities:['network-scan-v3']},first.auth)).status,401,'the previous credential stops working');
    assert.equal((await s.api('agent/poll',{capabilities:['network-scan-v3']},'Agent '+answer.token)).status,200);
    assert.equal((await s.api('agent/poll',{capabilities:['network-scan-v3']},other.auth)).status,200,'another poste is untouched');
    const names=(await (await s.api('agents',undefined,s.user)).json()).agents.map(agent=>agent.name).sort();
    assert.deepEqual(names,['autre','api'].sort(),'one record per poste');
  }finally{s.env.DB.db.close();}
});

test('a retired agent is told to remove itself only when it proves it holds the retired credential',async()=>{
  const s=await setup();try{
    const agent=await s.pair('Poste retiré','linux');
    const fetch0=token=>s.api('agent/poll',{capabilities:['network-scan-v3','self-uninstall-v1']},'Agent '+token,'POST');
    assert.equal((await fetch0(agent.token)).status,200);
    assert.equal((await s.api('agents/revoke',{id:agent.id},s.user)).status,200);
    // Older agents keep the plain 401; without the credential nobody learns anything.
    assert.equal((await fetch0(agent.token)).status,401);
    const call=(token,header)=>handleAPI(new Request('https://test.invalid/api/agent/poll',{method:'POST',headers:{Authorization:'Agent '+token,'Content-Type':'application/json','X-WolfGuard-Self-Uninstall':header},body:'{}'}),s.env,()=>1800000000000);
    const told=await call(agent.token,'1');
    assert.equal(told.status,410);assert.equal((await told.json()).uninstall,true);
    assert.equal((await call('f'.repeat(64),'1')).status,401,'an unknown credential is never told to uninstall');
    assert.equal((await call(agent.token,'0')).status,401);
  }finally{s.env.DB.db.close();}
});

test('self-uninstall only touches this installation, checks first and never removes a newer pairing',async()=>{
  const base=mkdtempSync(tmpdir()+'/wg-selfuninstall-');
  try{
    const token='a'.repeat(64),store={async load(){return {token};}},calls=[];
    const run=async(file,args)=>{calls.push([file,...args]);return '';};
    assert.deepEqual(await selfUninstall({token,store,platform:'win32',run,env:{TMPDIR:base}}),{done:false,reason:'unsupported'});
    assert.equal(calls.length,0,'Windows is never touched');
    assert.deepEqual(await selfUninstall({token:'b'.repeat(64),store,platform:'linux',run,env:{TMPDIR:base}}),{done:false,reason:'newer-credential'});
    assert.equal(calls.length,0,'a different credential on disk means a newer pairing: nothing runs');
    assert.deepEqual(await selfUninstall({token,store,platform:'linux',run,env:{TMPDIR:base}}),{done:true});
    assert.equal(calls.length,2);
    assert.match(calls[0].join(' '),/\/bin\/sh .*Uninstaller\.sh --check/,'the safety check runs first');
    assert.equal(calls[1][0],'/usr/bin/systemd-run','the removal runs outside the agent service');
    for(const name of listDirectory(base))rmSync(base+'/'+name,{recursive:true,force:true});
    const refused=await selfUninstall({token,store,platform:'linux',run:async(file,args)=>{if(args.includes('--check')){const error=new Error('refus');error.stderr='Retire d’abord le composant de protection système';throw error;}return '';},env:{TMPDIR:base}});
    assert.equal(refused.done,false);assert.match(refused.reason,/composant de protection/);
    assert.deepEqual(listDirectory(base),[],'a refused check leaves no temporary files behind');
  }finally{rmSync(base,{recursive:true,force:true});}
});

test('the agent removes itself once when the server says it was retired, from either loop',async()=>{
  const error=Object.assign(new Error('retiré'),{status:410,uninstall:true});
  const client={origin:'https://fixture.invalid',token:'c'.repeat(64),async post(){throw error;}};
  let handled=0;const statuses=[];
  await runAgent(client,{signal:new AbortController().signal,onStatus:(message,details)=>statuses.push(details?.state),pollMs:2,idlePollMs:2,updateChecker:null,
    protectionRunner:async()=>{},retiredHandler:async({client:received})=>{handled++;assert.equal(received,client);return {done:true};}});
  assert.equal(handled,1,'one removal even though several loops may learn it');
  assert.ok(statuses.includes('stopped'));
});

test('the server tells agents how often to come back: near-live for a small fleet, within the free budget for a large one',async()=>{
  assert.equal(pollIntervalSeconds(0),30);
  assert.equal(pollIntervalSeconds(2),30,'two postes are polled every thirty seconds');
  assert.equal(pollIntervalSeconds(20),90);
  assert.equal(pollIntervalSeconds(100),450);
  assert.equal(pollIntervalSeconds(200),900,'the largest fleet keeps the historic fifteen minutes');
  assert.equal(pollIntervalSeconds(5000),900,'never slower than fifteen minutes');
  // Whatever the interval, a day of polling must stay under the free daily write budget (about three writes per cycle).
  for(const agents of [1,2,10,50,200])assert.ok(agents*86400/pollIntervalSeconds(agents)*3<=100000*0.7,agents+' agents stay within the free tier');
  const s=await setup();try{
    const agent=await s.pair('Poste rapide','linux');
    const answer=await (await s.api('agent/poll',{capabilities:['network-scan-v3']},agent.auth)).json();
    assert.equal(answer.nextPollSeconds,30);
    assert.equal(answer.job,null);
  }finally{s.env.DB.db.close();}
});

test('the inventory survives reports from a component that does not send it, and the user agent can supply it',async()=>{
  const s=await setup();try{
    const agent=await s.pair('Serveur','linux');
    const base={collectedAt:1800000000000,platform:'linux',supported:true,events:[],warnings:[],antivirus:'enabled',realtime:'enabled',firewall:'enabled',signatures:'enabled'};
    const read=async()=>(await (await s.api('edr',undefined,s.user)).json()).endpoints.find(row=>row.id===agent.id)?.snapshot;
    // The administrator component reports the protection without any inventory.
    assert.equal((await s.api('agent/edr/report',base,agent.auth)).status,200);
    assert.equal((await read()).inventory,null);
    // Nothing to merge into yet is refused politely; once a report exists the user agent adds its inventory.
    const inventory={hostname:'api',os:'Ubuntu 22.04',cpu:'Xeon',logicalProcessors:4,memoryBytes:8*1073741824,addresses:['192.168.1.15'],drives:[{name:'/',size:100,free:50}]};
    const merged=await s.api('agent/edr/inventory',{inventory},agent.auth);
    assert.equal(merged.status,200);assert.equal((await merged.json()).accepted,true);
    const afterMerge=await read();
    assert.equal(afterMerge.inventory.os,'Ubuntu 22.04');
    assert.equal(afterMerge.firewall,'enabled','the protection reported by the other component is untouched');
    // The next report without inventory does not erase it.
    s.advance(60000);
    assert.equal((await s.api('agent/edr/report',{...base,collectedAt:1800000060000,firewall:'disabled'},agent.auth)).status,200);
    const afterReport=await read();
    assert.equal(afterReport.inventory.os,'Ubuntu 22.04','the known inventory is carried over');
    assert.equal(afterReport.firewall,'disabled','the new protection state is the one stored');
    assert.equal((await s.api('agent/edr/inventory',{inventory:'nonsense'},agent.auth)).status,400);
    assert.notEqual((await s.api('agent/edr/inventory',{inventory},'Agent '+'0'.repeat(64))).status,200,'only the agent itself can send it');
  }finally{s.env.DB.db.close();}
});

test('agent pairing is one-use, scoped, encrypted, revocable and separate from vault sessions',async()=>{
  const s=await setup();assert.equal((await s.api('agents')).status,401);
  const a=await s.pair('Poste confidentiel');assert.equal((await s.api('agent/enroll',{code:a.code,name:'Replay',platform:'win32'})).status,403);
  assert.equal((await s.api('agent/poll',{},s.user)).status,401);assert.equal((await s.api('vault',undefined,a.auth)).status,401);
  const list=await (await s.api('agents',undefined,s.user)).json();assert.equal(list.agents[0].name,'Poste confidentiel');assert.equal(list.agents[0].online,true);
  const audit={agentId:a.id,workspace:'vulnerability',strategy:'passive',passiveScope:'security'};
  assert.equal((await s.api('scans',audit,s.user)).status,409);
  await s.api('agent/poll',{capabilities:['security-audit-v1','auto-update-v1']},a.auth);
  assert.deepEqual((await (await s.api('agents',undefined,s.user)).json()).agents[0].capabilities,['security-audit-v1','auto-update-v1']);
  const job=await (await s.api('scans',audit,s.user)).json();assert.ok(job.id);
  assert.equal((await (await s.api('scans?agentId='+a.id,undefined,s.user)).json()).jobs[0].workspace,'vulnerability');
  await s.api('scans/cancel',{id:job.id},s.user);
  const stored=s.env.DB.db.prepare('SELECT * FROM scan_agents').get();assert.ok(!JSON.stringify(stored).includes(a.token));assert.ok(!JSON.stringify(stored).includes('Poste confidentiel'));
  assert.equal((await s.api('agents',undefined,s.user,'GET','https://evil.invalid')).status,403);
  assert.equal((await s.api('agents/revoke',{id:a.id},s.user)).status,200);assert.equal((await s.api('agent/poll',{},a.auth)).status,401);
  s.env.DB.db.close();
});
test('jobs have one lease, ordered snapshots, cancellation and no shell or vault access',async()=>{
  const s=await setup(),a=await s.pair(),b=await s.pair('Autre poste');
  const publicJob=await s.api('scans',{agentId:a.id,strategy:'active',target:'8.8.8.8',ports:'443'},s.user);assert.equal(publicJob.status,201);
  await s.api('scans/cancel',{id:(await publicJob.json()).id},s.user);
  const job=await (await s.api('scans',{agentId:a.id,strategy:'active',target:'127.0.0.1',ports:'22,443'},s.user)).json();
  assert.equal((await s.api('scans',{agentId:a.id,strategy:'passive',target:'127.0.0.1'},s.user)).status,409);
  const claims=await Promise.all([s.api('agent/poll',{},a.auth),s.api('agent/poll',{},a.auth)]);const claimed=(await Promise.all(claims.map(r=>r.json()))).map(data=>data.job).filter(Boolean);assert.equal(claimed.length,1);const lease=claimed[0];
  const update={id:job.id,lease:lease.lease,revision:lease.revision+1,status:'running',completed:1,total:2,report:{strategy:'active',results:[{address:'127.0.0.1',port:22,status:'open',detail:'Sensitive banner'}],warnings:[]}};
  assert.equal((await s.api('agent/update',update,b.auth)).status,403);
  assert.equal((await (await s.api('agent/update',update,a.auth)).json()).accepted,true);
  assert.equal((await (await s.api('agent/update',{...update,report:{strategy:'active',results:[]}},a.auth)).json()).accepted,false);
  const snapshot=await (await s.api('scans/result?id='+job.id,undefined,s.user)).json();assert.equal(snapshot.report.results[0].detail,'Sensitive banner');
  const stored=s.env.DB.db.prepare('SELECT * FROM scan_jobs').get();assert.ok(!JSON.stringify(stored).includes('127.0.0.1'));assert.ok(!JSON.stringify(stored).includes('Sensitive banner'));
  assert.equal((await s.api('scans/cancel',{id:job.id},s.user)).status,200);
  const late=await (await s.api('agent/update',{...update,revision:update.revision+1,status:'completed'},a.auth)).json();assert.equal(late.accepted,false);assert.equal(late.status,'cancelled');
  s.env.DB.db.close();
});
test('lost agents do not repeat a scan, sessions expire, and code rotation invalidates agent credentials',async()=>{
  const s=await setup(),a=await s.pair();const created=await (await s.api('scans',{agentId:a.id,strategy:'passive',target:'127.0.0.1'},s.user)).json();const claim=await (await s.api('agent/poll',{},a.auth)).json();assert.equal(claim.job.id,created.id);
  s.advance(31000);assert.equal((await (await s.api('agent/poll',{},a.auth)).json()).job,null);
  const job=await (await s.api('scans/result?id='+created.id,undefined,s.user)).json();assert.equal(job.status,'lost');
  s.env.DB.db.exec('UPDATE vault SET generation=generation+1 WHERE id=1');assert.equal((await s.api('agent/poll',{},a.auth)).status,401);assert.equal((await s.api('agents',undefined,s.user)).status,401);
  s.env.DB.db.close();
});

test('global history paginates all scan kinds across agents and retains encrypted results after seven days and PIN rotation',async()=>{
  const s=await setup();
  try{
    const a=await s.pair('Poste principal'),b=await s.pair('Ancien poste','linux');
    for(const agent of [a,b])await s.api('agent/poll',{capabilities:['network-target-v1','security-audit-v1','network-scan-v3']},agent.auth);
    const ids=[];
    for(let index=0;index<64;index++){
      const workspace=['passive','active','map','vulnerability'][index%4],agent=index%2?a:b;
      const spec={agentId:agent.id,workspace,strategy:['active','map'].includes(workspace)?'active':'passive',target:'127.0.0.1',...(workspace==='map'?{mode:'discovery'}:{}),...(workspace==='active'?{mode:'tcp',ports:'443'}:{}),...(workspace==='vulnerability'?{passiveScope:'security'}:{})};
      const created=await s.api('scans',spec,s.user);assert.equal(created.status,201);const {id}=await created.json();ids.push(id);
      const {job}=await (await s.api('agent/poll',{},agent.auth)).json();
      const report={strategy:spec.strategy,workspace,target:spec.target,results:[{address:'127.0.0.1',transport:workspace==='vulnerability'?'AUDIT':'ARP',checkId:workspace==='vulnerability'?'firewall':undefined,status:workspace==='vulnerability'?'passed':'observed'}],warnings:[]};
      const updated=await s.api('agent/update',{id,lease:job.lease,revision:job.revision+1,status:'completed',completed:1,total:1,report},agent.auth);assert.equal(updated.status,200);
    }
    for(const agent of [a,b]){
      const history=await(await s.api('scans?history=1&agentId='+agent.id,undefined,s.user)).json();
      assert.equal(history.jobs.length,32);assert.equal(history.next,null);assert.ok(history.jobs.every(job=>job.agentId===agent.id));
    }
    assert.equal((await s.api('scans?history=1&agentId=invalid',undefined,s.user)).status,400);
    await s.api('agents/revoke',{id:b.id},s.user);
    assert.equal((await s.api('scans?history=1')).status,401);
    assert.equal((await s.api('scans?history=1',undefined,a.auth)).status,401);
    for(const query of ['beforeAt=1','beforeId='+ids[0],'beforeAt=1x&beforeId='+ids[0],'beforeAt=100&beforeId=wrong'])assert.equal((await s.api('scans?history=1&'+query,undefined,s.user)).status,400);
    const first=await (await s.api('scans?history=1',undefined,s.user)).json();assert.equal(first.jobs.length,50);assert.ok(first.next);
    const second=await (await s.api('scans?history=1&beforeAt='+first.next.beforeAt+'&beforeId='+first.next.beforeId,undefined,s.user)).json();assert.equal(second.jobs.length,14);assert.equal(second.next,null);
    const all=[...first.jobs,...second.jobs];assert.equal(new Set(all.map(job=>job.id)).size,64);assert.deepEqual(new Set(all.map(job=>job.workspace)),new Set(['passive','active','map','vulnerability']));
    assert.ok(all.some(job=>job.agentName==='Ancien poste'));assert.ok(all.every(job=>job.hasReport&&job.target===(job.workspace==='vulnerability'?'':'127.0.0.1')));
    assert.ok(all.every(job=>!('report' in job)&&!('spec' in job)&&!('lease_hash' in job)));
    assert.ok(!JSON.stringify(s.env.DB.db.prepare('SELECT spec_cipher,result_cipher FROM scan_jobs').all()).includes('firewall'));
    s.advance(9*86400000);
    const login=await (await s.api('login',{code:'07942685'})).json(),fresh='Bearer '+login.token;
    assert.equal((await (await s.api('scans?history=1',undefined,fresh)).json()).jobs.length,50);
    s.env.DB.db.exec('UPDATE vault SET generation=generation+1 WHERE id=1');
    assert.equal((await s.api('scans?history=1',undefined,fresh)).status,401);
    const rotated='Bearer '+(await (await s.api('login',{code:'07942685'})).json()).token;
    assert.equal((await (await s.api('scans?history=1',undefined,rotated)).json()).jobs.length,50);
    assert.equal((await s.api('scans/result?id='+ids[0],undefined,rotated)).status,200);
    s.env.DB.db.prepare('UPDATE scan_jobs SET generation=100 WHERE id=?').run(ids[0]);
    assert.equal((await s.api('scans/result?id='+ids[0],undefined,rotated)).status,404);
  }finally{s.env.DB.db.close();}
});
test('history deletion requires a current vault session, removes one completed report and protects live or future jobs',async()=>{
  const s=await setup();
  try{
    const agent=await s.pair();await s.api('agent/poll',{capabilities:['network-target-v1','network-scan-v3']},agent.auth);
    const create=async()=>{const response=await s.api('scans',{agentId:agent.id,strategy:'passive',target:'127.0.0.1'},s.user);assert.equal(response.status,201);return (await response.json()).id;};
    const id=await create();
    assert.equal((await s.api('scans/delete',{id})).status,401);
    assert.equal((await s.api('scans/delete',{id},agent.auth)).status,401);
    assert.equal((await s.api('scans/delete',{id:'invalid'},s.user)).status,400);
    assert.equal((await s.api('scans/delete',{id},s.user)).status,409);
    const {job}=await (await s.api('agent/poll',{},agent.auth)).json();
    assert.equal((await s.api('scans/delete',{id},s.user)).status,409);
    assert.equal((await s.api('agent/update',{id,lease:job.lease,revision:job.revision+1,status:'completed',completed:1,total:1,report:{strategy:'passive',results:[{address:'127.0.0.1'}]}},agent.auth)).status,200);
    const queued=await create();
    s.env.DB.db.exec('UPDATE vault SET generation=generation+1 WHERE id=1');
    assert.equal((await s.api('scans/delete',{id},s.user)).status,401);
    const user='Bearer '+(await (await s.api('login',{code:'07942685'})).json()).token;
    s.env.DB.db.prepare('UPDATE scan_jobs SET generation=100 WHERE id=?').run(id);
    assert.equal((await s.api('scans/delete',{id},user)).status,404);
    s.env.DB.db.prepare('UPDATE scan_jobs SET generation=1 WHERE id=?').run(id);
    assert.equal((await s.api('scans/delete',{id},user)).status,200);
    assert.equal(s.env.DB.db.prepare('SELECT COUNT(*) AS count FROM scan_jobs WHERE id=?').get(id).count,0);
    assert.equal((await s.api('scans/result?id='+id,undefined,user)).status,404);
    assert.equal((await s.api('scans/delete',{id},user)).status,404);
    assert.deepEqual((await (await s.api('scans?history=1',undefined,user)).json()).jobs.map(job=>job.id),[queued]);
  }finally{s.env.DB.db.close();}
});

test('the actual network engine connects to a loopback service and cancels pending probes',async()=>{
  const server=createServer(socket=>{socket.on('data',()=>{});socket.on('error',()=>{});});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=server.address().port;try{
    const result=await runNetworkScan({strategy:'active',target:'127.0.0.1',mode:'tcp',ports:String(port),timeoutMs:200,concurrency:1});assert.equal(result.results[0].status,'open');assert.equal(result.completed,1);
    let lookups=0;
    const network=await runNetworkScan({workspace:'active',strategy:'active',target:'serveur-test.example.local',mode:'tcp',ports:String(port),timeoutMs:200,concurrency:2},{lookup:async()=>{lookups++;return [{address:'127.0.0.1'},{address:'127.0.0.2'}];}});
    assert.equal(network.completed,1);assert.deepEqual(network.results.map(row=>row.address),['127.0.0.1']);assert.equal(network.results[0].status,'open');assert.equal(lookups,1);
    const cancel=new AbortController();setTimeout(()=>cancel.abort(),100);
    const interrupted=await runNetworkScan({strategy:'active',target:'127.0.0.1',mode:'tcp',ports:String(port),timeoutMs:200,concurrency:1,identifyServices:true},{signal:cancel.signal});assert.equal(interrupted.cancelled,true);assert.equal(interrupted.completed,0);
  }finally{await new Promise(resolve=>server.close(resolve));}
  const passive=await runNetworkScan({workspace:'passive',strategy:'passive',target:'192.168.1.1',passiveScope:'neighbours'},{passiveCollector:async()=>({results:[{address:'127.0.0.1',port:22,transport:'TCP',status:'listening',pid:42},{address:'192.168.1.1',transport:'ARP',status:'observed'}]})});assert.equal(passive.results.length,1);assert.equal(passive.results[0].address,'192.168.1.1');assert.equal(passive.results[0].pid,undefined);
});
test('Windows protects the agent credential for the current user using real DPAPI',{skip:process.platform!=='win32'},async()=>{
  const script=fileURLToPath(new URL('../../agent/protect.ps1',import.meta.url));
  const run=(mode,input)=>fixedProcess('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-Mode',mode],{input});
  const synthetic=JSON.stringify({token:randomBytes(32).toString('hex'),api:'synthetic-test'});
  const cipher=await run('protect',synthetic);assert.ok(!cipher.includes('synthetic-test'));assert.equal(await run('unprotect',cipher),synthetic);
});

test('the displayed connected state requires a successful poll and recovers honestly after an outage',async()=>{
  const states=[],cancel=new AbortController();let acknowledge,count=0;
  const client={async post(){count++;if(count===1)return new Promise(resolve=>{acknowledge=resolve;});if(count===2)throw new Error('Synthetic outage');return {job:null};}};
  const work=runAgent(client,{protectionRunner:async()=>{},signal:cancel.signal,pollMs:20,onStatus:(_message,detail)=>states.push(detail.state)});
  try{
    await until(()=>!!acknowledge);
    assert.deepEqual(states,['connecting']);
    acknowledge({job:null});
    await until(()=>states.includes('offline')&&states.filter(state=>state==='connected').length>=2);
    assert.deepEqual(states.slice(0,4),['connecting','connected','offline','connected']);
  }finally{cancel.abort();await work;}
});

test('the desktop protocol pairs, reports real scans, stops and re-pairs without emitting credentials',async()=>{
  const s=await setup(),input=new PassThrough(),events=[];let credential=null;
  const client={origin:'https://test.invalid',token:'',async post(route,body){const response=await s.api('agent/'+route,body,this.token?'Agent '+this.token:undefined);const value=await response.json();if(!response.ok){const error=new Error(value.error);error.status=response.status;throw error;}return value;}};
  const store={async load(){return null;},async save(value){credential=value;}};
  const work=desktopAgent({protectionRunner:async()=>{},client,store,input,emit:event=>events.push(event),name:'Fenêtre de test',pollMs:20,passiveCollector:async()=>({results:[{address:'192.168.1.1',port:null,transport:'ARP',status:'observed'}],warnings:[]})});
  const send=value=>input.write(JSON.stringify(value)+'\n');
  try{
    await until(()=>events.at(-1)?.state==='pairing');
    send({type:'pair',code:'01234567'});
    await until(()=>events.at(-1)?.message.includes('32 caractères'));
    assert.equal(credential,null);
    const ticket=await (await s.api('agents/pair',{},s.user)).json();send({type:'pair',code:ticket.code});
    await until(()=>events.at(-1)?.state==='connected');
    assert.ok(credential&&/^[a-f0-9]{64}$/.test(credential.token));
    const job=await (await s.api('scans',{agentId:credential.id,strategy:'passive',target:'192.168.1.1'},s.user)).json();
    await until(()=>events.some(event=>event.state==='completed'));
    assert.ok(events.some(event=>event.state==='scanning'));
    const report=await (await s.api('scans/result?id='+job.id,undefined,s.user)).json();
    assert.equal(report.status,'completed');assert.equal(report.report.results[0].address,'192.168.1.1');assert.equal(report.report.results[0].transport,'ARP');
    send({type:'stop'});await until(()=>events.at(-1)?.state==='stopped');
    const last=events.length;await new Promise(resolve=>setTimeout(resolve,80));assert.equal(events.length,last);
    send({type:'start'});await until(()=>events.at(-1)?.state==='connected');
    await s.api('agents/revoke',{id:credential.id},s.user);
    await until(()=>events.at(-1)?.state==='revoked');
    send({type:'repair'});await until(()=>events.at(-1)?.state==='pairing');
    const serialized=JSON.stringify(events);assert.ok(!serialized.includes(credential.token));assert.ok(!serialized.includes(ticket.code));assert.ok(!serialized.includes('127.0.0.1'));
    send({type:'shutdown'});await work;
  }finally{input.end();await work;s.env.DB.db.close();}
});

test('agents slow down at night (Paris time) and in saving mode, never beyond fifteen minutes',()=>{
  const noon=Date.parse('2026-12-08T11:00:00Z'),night=Date.parse('2026-12-08T23:30:00Z');
  assert.equal(pollIntervalSeconds(2,{now:noon}),30);
  assert.equal(pollIntervalSeconds(2,{now:night}),30,'a small fleet stays at thirty seconds at night');
  assert.equal(pollIntervalSeconds(20,{now:night}),360,'a large fleet is four times slower at 0 h 30 in Paris');
  assert.equal(pollIntervalSeconds(100,{now:night}),900);
  assert.equal(pollIntervalSeconds(2,{now:noon,saving:true}),900);
});
