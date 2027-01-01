import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {consultCERTFR} from '../../server/lib/wolfguard/certfr.mjs';
import {checkLink,checkAddress,linkFlags,scanPublicPorts,PUBLIC_PORTS} from '../../server/lib/wolfguard/web-tools.mjs';
import {endpointTool} from '../../server/lib/wolfguard/endpoint-spec.mjs';
import {deviceKind,clearAdmin,neighbourConflicts,snmpRequest,snmpAnswer,runLanTool} from '../../agent/lan.mjs';

const CERT='MIIBnDCCAUKgAwIBAgIUQXk6g8BO5km5U5AnFmEfDvXij2kwCgYIKoZIzj0EAwIwFTETMBEGA1UEAwwKZXhlbXBsZS5mcjAeFw0yNzAxMDEwMTUzMzJaFw0yODAxMDEwMTUzMzJaMBUxEzARBgNVBAMMCmV4ZW1wbGUuZnIwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAASvvr7+IPQ0Jh69N4Mxx/O9QXc/0Dzz6Gq3zTEed+jBdOaGtX+fC6ySmFAOmCmivExQ8tXF8DhB/wrJPmnH2/WXo3AwbjAdBgNVHQ4EFgQUHPUJxBfMNZhQJgNsZpXYd1xc9vcwHwYDVR0jBBgwFoAUHPUJxBfMNZhQJgNsZpXYd1xc9vcwDwYDVR0TAQH/BAUwAwEB/zAbBgNVHREEFDASggpleGVtcGxlLmZyhwTAAAIBMAoGCCqGSM49BAMCA0gAMEUCIQDgDyqahNfEyS1vfZ60I3uzcOZBU/vlmfyGb6ZQ3I4LWgIgXEFMN/sHC3D5YvYvgyQtTC87cHJE7XH32fIAYYABv9k=';
const REQUEST='MIIChjCCAW4CAQAwFTETMBEGA1UEAwwKZXhlbXBsZS5mcjCCASIwDQYJKoZIhvcNAQEBBQADggEPADCCAQoCggEBANsfs6ZLDPZDYfucb8VhetaxSl/6rHbgDJNegB0uROBc4kIWkuN2fAoscGvyCwoPjfHGJQwMI1M8vrV9PW6H/3VrDxLGlMCTtB+C2Oo9GZlWRJ2LuWnMjLJ1Pjpj2AVr2uVZTO9s5uHZf657gB4hJmNswv9aveMBDw2Vv1tyWDMLHllN0j9ykvijUH7Eh6MdwZX2ahqSgfmkwub6GDyrmHZoQdI8VKP5lkesFxjKwOuqcskNPi8E8/AkamBZmbQVR5HeB/YTYAPvdzi+kPLED6U+6SXtLjBKJGPDnZooiWBvHM2rmYtHlNyqx39T3Qwq605kfEB74Nof//FZe+XB6lUCAwEAAaAsMCoGCSqGSIb3DQEJDjEdMBswGQYDVR0RBBIwEIIOd3d3LmV4ZW1wbGUuZnIwDQYJKoZIhvcNAQELBQADggEBACZ+BXirxugENYcp1rZ0a/KGnWEDwkhZZB7oRxSzQ+0RQbhHrfRXK33oHuCihqjA1qtkdxEYt0YpzmGpwwkzuUuY3NBWD83iKCnkzokaDLo7d3XfqkL9Vy9e10zlau9ouJE/iEjnh0ZYe0rPe1AmljW1ZuNQevwgyHht/MIb4cJRoOXNQLQ+otzoFvXaI3yje/Up420aWCmdP+R0ae1R64AjWBF72ffweQs7PYbUe2dCadL6szwu0mJkYRSPnZBWoThMq9c1mz6GHueOBx4QCcTQhDNMAYMlFTg6y4bZRtag8ZJxnfd6/6KkJC/N+0nX+nXS16R9q2xl9B/9rhMhtIs=';
const source=name=>readFileSync(new URL('../../app/js/'+name,import.meta.url),'utf8');
const plain=value=>JSON.parse(JSON.stringify(value));

test('flaws already used in attacks come first, and a silent list never hides the advisories',async()=>{
  const objects=new Map(),asked=[];let lists=true;
  const row=n=>({reference:'CERTFR-2026-AVI-000'+n,title:'Vulnérabilité dans OpenSSH',last_revision_date:'2026-11-0'+(9-n)});
  const env={LOCAL_TEST_ORIGIN:'http://localhost',BUCKET:{async get(key){const value=objects.get(key);return value?{body:new Response(value).body}:null;},async put(key,body){objects.set(key,body);}},CERTFR_FETCH:async url=>{
    asked.push(url);
    if(/known_exploited/.test(url)){if(!lists)throw new Error('down');return new Response('{"vulnerabilities":[{"cveID": "CVE-2024-0002","vendorProject":"x"}]}');}
    if(/first\.org/.test(url))return lists?Response.json({data:[{cve:'CVE-2024-0002',epss:'0.420000000'},{cve:'CVE-2024-0001',epss:'0.001'}]}):new Response('',{status:500});
    if(/avis\/json/.test(url))return Response.json([row(1),row(2)]);if(/alerte\/json/.test(url))return Response.json([]);
    const reference=/CERTFR-[^/]+/.exec(url)[0];return Response.json({reference,title:'x',affected_systems:[{description:'OpenSSH versions antérieures à 9.9',product:{name:'OpenSSH'}}],cves:[{name:'CVE-2024-000'+reference.at(-1)}]});
  }};
  const report={software:[{name:'OpenSSH',version:'9.7'}]};
  const result=await consultCERTFR(report,env,Date.parse('2026-11-10'));
  assert.deepEqual(result.findings.map(item=>[item.cves[0],item.exploited.length,item.epss]),[['CVE-2024-0002',1,0.42],['CVE-2024-0001',0,0.001]]);
  assert.equal(result.exploitChecked,true);
  const count=asked.length;await consultCERTFR(report,env,Date.parse('2026-11-10')+1000);assert.equal(asked.length,count,'kept for a day');
  objects.clear();lists=false;
  const offline=await consultCERTFR(report,env,Date.parse('2026-11-10'));assert.equal(offline.findings.length,2);assert.equal(offline.exploitChecked,false);
});

test('a network tool takes only a private address, of the network of the poste',async()=>{
  for(const good of ['lan-devices','lan-snmp:192.168.1.2','lan-defaults:10.0.0.4','winget-fix:TW96aWxsYQ'])assert.ok(endpointTool(good),good);
  for(const bad of ['lan-snmp','lan-snmp:8.8.8.8','lan-defaults:172.32.0.1','lan-defaults:192.168.1.1/24','lan-devices:x','winget-fix:a b'])assert.equal(endpointTool(bad),null,bad);
  const refused=await runLanTool({name:'lan-defaults',arg:'10.255.255.254'});assert.equal(refused.ok,false);
});

test('devices are named from what they say, and clear-text settings pages are found',()=>{
  assert.equal(deviceKind({ports:[80,554],text:''}),'Caméra');assert.equal(deviceKind({ports:[445,139,5000],text:'Synology DS220'}),'NAS');
  assert.equal(deviceKind({ports:[80,9100]}),'Imprimante');assert.equal(deviceKind({ports:[135,445]}),'PC Windows');assert.equal(deviceKind({ports:[80],gateway:true}),'Box ou routeur');assert.equal(deviceKind({}),'Autre');
  assert.equal(clearAdmin({status:401,text:''}),true);assert.equal(clearAdmin({status:200,text:'<input type="password">'}),true);
  assert.equal(clearAdmin({status:301,text:''}),false);assert.equal(clearAdmin({status:200,text:'<title>Bonjour</title>'}),false);assert.equal(clearAdmin(null),false);
  const a={address:'192.168.1.5',macAddress:'AA-BB-CC-00-00-01'},b={address:'192.168.1.5',macAddress:'aa:bb:cc:00:00:02'};
  assert.equal(neighbourConflicts([a],[{...a,macAddress:'aa:bb:cc:00:00:01'}]).length,0);assert.equal(neighbourConflicts([a],[b])[0].macs.length,2);
});

test('SNMP messages are written and read, and a broken answer is refused',()=>{
  const request=snmpRequest('1.3.6.1.2.1.2.2.1.2',300,20);
  assert.equal(request.toString('hex'),'302802010104067075626c6963a51b0202012c020100020114300f300d06092b060102010202010205 00'.replace(' ',''));
  const answer=Buffer.from(request);answer[answer.indexOf(0xa5)]=0xa2;
  assert.deepEqual(snmpAnswer(answer),{id:300,rows:[{oid:'1.3.6.1.2.1.2.2.1.2',end:false,value:''}]});
  for(const bad of [Buffer.alloc(0),answer.subarray(0,20),Buffer.from('3084ffffffff','hex')])assert.throws(()=>snmpAnswer(bad));
});

test('a suspicious link is followed by the server, never into a private network',async()=>{
  assert.match(linkFlags(new URL('https://paypal.com.verif-compte.net/')).join(),/paypal/);assert.equal(linkFlags(new URL('https://www.paypal.com/')).length,0);assert.match(linkFlags(new URL('https://аpple.com')).join(),/xn--/);
  for(const bad of ['http://192.168.1.1','http://127.0.0.1','http://localhost','file:///etc/passwd','http://[::1]/','http://169.254.169.254/'])await assert.rejects(checkLink(bad,{},0,()=>assert.fail('asked')),bad);
  const seen=[],fetcher=async url=>{seen.push(url);if(url.includes('rdap'))return Response.json({events:[{eventAction:'registration',eventDate:'2026-12-20T00:00:00Z'}]});
    if(url==='https://court.example/a')return new Response('',{status:302,headers:{location:'https://site.example/login'}});
    if(url==='https://piege.example/')return new Response('',{status:302,headers:{location:'http://192.168.1.1/'}});
    return new Response('<title>Connexion</title><input type="password">',{headers:{'content-type':'text/html'}});};
  const result=await checkLink('https://court.example/a',{},Date.parse('2027-01-01'),fetcher);
  assert.equal(result.hops.length,2);assert.equal(result.page.title,'Connexion');assert.match(result.flags.join(),/mot de passe/);assert.match(result.flags.join(),/moins de 3 mois/);
  const trap=await checkLink('https://piege.example/',{},0,fetcher);assert.match(trap.flags.join(),/non publique/);assert.ok(!seen.some(url=>url.includes('192.168')));
});

test('an address is judged by several sources, and only the address of the visitor is scanned',async()=>{
  await assert.rejects(checkAddress('10.0.0.1',{}));await assert.rejects(checkAddress('x',{}));
  const result=await checkAddress('203.0.113.9',{},Date.parse('2027-01-01'),async url=>{if(url.includes('isc.sans'))return Response.json({ip:{attacks:3,threatfeeds:{}}});if(url.includes('greynoise'))throw new Error('down');return Response.json({name:'EXEMPLE',country:'FR'});});
  assert.equal(result.bad,true);assert.equal(result.owner,'EXEMPLE');assert.equal(result.sources.find(row=>row.name==='GreyNoise').bad,null);
  const asked=[],connect=({hostname,port})=>{asked.push(hostname);return {opened:port===443?Promise.resolve():Promise.reject(new Error('closed')),close:async()=>{}};};
  const scan=await scanPublicPorts('203.0.113.9',connect);assert.deepEqual(scan.ports.filter(row=>row.open).map(row=>row.port),[443]);assert.equal(asked.length,PUBLIC_PORTS.length);assert.ok(asked.every(host=>host==='203.0.113.9'));
  await assert.rejects(scanPublicPorts('192.168.1.1',connect));
});

test('certificates and requests are read, private keys refused, logs masked',()=>{
  const context=vm.createContext({TextDecoder,atob,BigInt});vm.runInContext(source('data/text-inspect.js')+';globalThis.textInspect=textInspect',context);const {cert,anon}=context.textInspect;
  const pem=(label,body)=>'-----BEGIN '+label+'-----\n'+body.replace(/.{64}/g,'$&\n')+'\n-----END '+label+'-----';
  const out=cert(pem('CERTIFICATE',CERT),Date.parse('2027-02-01'));
  assert.match(out,/Délivré à : CN = exemple\.fr/);assert.match(out,/Courbe elliptique P-256/);assert.match(out,/Noms couverts : exemple\.fr, 192\.0\.2\.1/);assert.match(out,/dans ses dates/);assert.match(out,/Auto-signé/);
  assert.match(cert(pem('CERTIFICATE',CERT),Date.parse('2030-01-01')),/EXPIRÉ/);
  const request=cert(pem('CERTIFICATE REQUEST',REQUEST));assert.match(request,/CSR/);assert.match(request,/RSA 2048 bits/);assert.match(request,/www\.exemple\.fr/);
  assert.throws(()=>cert(pem('PRIVATE'+' KEY','AA')),/clé privée/);assert.throws(()=>cert('bonjour'),/illisible/);
  const masked=anon('masquer: Dupont, SRV01\n12:30:45 user=marie 10.0.0.5 -> 10.0.0.5 marie@exemple.fr C:\\Users\\marie\\x fe80::1 Dupont sur srv01 password=abc123 aa:bb:cc:dd:ee:ff');
  for(const secret of ['10.0.0.5','marie','Dupont','srv01','abc123','fe80::1','aa:bb'])assert.ok(!masked.includes(secret),secret+' : '+masked);
  assert.match(masked,/12:30:45/);assert.match(masked,/IP-1 -> IP-1/);
});

test('a Google Authenticator export gives its codes',()=>{
  const tools=vm.runInNewContext(source('views/vault/vault-tools.js')+'\nWolfGuardVaultTools;',{crypto:globalThis.crypto,TextEncoder,TextDecoder,URL,atob,Uint8Array});
  const field=(n,bytes)=>[n<<3|2,bytes.length,...bytes],number=(n,value)=>[n<<3,value],text=value=>[...Buffer.from(value)];
  const account=(type=2)=>field(1,[...field(1,text('12345678901234567890')),...field(2,text('GitHub:moi@exemple.fr')),...field(3,text('GitHub')),...number(4,1),...number(5,1),...number(6,type)]);
  const link='otpauth-migration://offline?data='+encodeURIComponent(Buffer.from([...account(),...account(1),...number(2,1)]).toString('base64'));
  const found=plain(tools.parseMigration(link));
  assert.equal(found.skipped,1);assert.equal(found.entries.length,1);assert.equal(found.entries[0].title,'GitHub');assert.equal(found.entries[0].username,'moi@exemple.fr');
  assert.match(found.entries[0].totp,/secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&/);
  assert.equal(tools.parseMigration('https://exemple.fr'),null);assert.equal(tools.parseMigration('otpauth-migration://offline?data=CgU'),null);
});

test('the extension saves a new login once, encrypted, for the site it came from',async()=>{
  const saved=[],context={state:{vaultKey:'k'},window:{addEventListener(){}},URL,isDeleted:()=>false,all:async()=>saved,vaultData:async item=>JSON.parse(item.vaultBlobEnc.slice(4)),encSecret:async value=>'enc:'+value,uid:()=>'1',now:()=>1,workspaceRootFolder:()=>'home',put:async(store,item)=>saved.push(item)};
  vm.runInNewContext(source('ui/autofill-bridge.js'),context);
  const request={host:'site.example',protocol:'https:',save:{username:'moi',password:'p',title:'Site'}};
  assert.match((await context.autofillAnswer(request)).saved,/enregistré/);assert.equal(saved.length,1);assert.equal(saved[0].folderId,'home');assert.match(saved[0].vaultBlobEnc,/https:\/\/site\.example/);
  assert.match((await context.autofillAnswer(request)).error,/déjà/);assert.equal(saved.length,1);
  assert.match((await context.autofillAnswer({...request,save:{username:'autre',password:''}})).error,/Aucun mot de passe/);
});
