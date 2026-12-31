import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {randomBytes,createHash} from 'node:crypto';
import {handleAPI} from '../../server/lib/wolfguard/core.mjs';
import {create,open} from '../../browser/crypto.js';

class D1 {
  constructor(){this.db=new DatabaseSync(':memory:');for(const file of readdirSync(new URL('../../server/drizzle/',import.meta.url)).filter(name=>name.endsWith('.sql')).sort())this.db.exec(readFileSync(new URL('../../server/drizzle/'+file,import.meta.url),'utf8'));}
  prepare(sql){const statement=this.db.prepare(sql);let values=[];return {bind(...args){values=args;return this;},async first(){return statement.get(...values)||null;},async all(){return {results:statement.all(...values)};},async run(){const r=statement.run(...values);return {meta:{changes:Number(r.changes)}};}};}
  async batch(statements){this.db.exec('BEGIN');try{const results=[];for(const statement of statements)results.push(await statement.run());this.db.exec('COMMIT');return results;}catch(error){this.db.exec('ROLLBACK');throw error;}}
}
class Bucket {
  objects=new Map();
  async put(key,body,options){const value=new Uint8Array(await new Response(body).arrayBuffer());this.objects.set(key,{value,...options});return {key};}
  async get(key){const data=this.objects.get(key);return data?{...data,body:new Response(data.value).body}:null;}
  async delete(key){this.objects.delete(key);}
}
function setup(){
  const activation=randomBytes(32).toString('hex');let now=1700000000000;
  const env={DB:new D1(),BUCKET:new Bucket(),AUTH_PEPPER:randomBytes(32).toString('hex'),WORKSPACE_KEY_ENCRYPTION_KEY:'4'.repeat(64),STORAGE_KEY:randomBytes(32).toString('hex'),BOOTSTRAP_HASH:createHash('sha256').update(activation).digest('hex')};
  return {env,activation,advance(ms){now+=ms;},async api(path,method='GET',data,token,headers={}){
    const options={method,headers:{Origin:'https://wolfguard.wavetools.fr',...headers}};
    if(token)options.headers.Authorization='Bearer '+token;
    if(data!==undefined){options.body=typeof data==='string'?data:JSON.stringify(data);options.headers['Content-Type']='application/json';}
    return handleAPI(new Request('https://backend.test/api/'+path,options),env,()=>now);
  },upload(data,version,token,rotation){const text=typeof data==='string'?data:JSON.stringify(data);return this.api('vault','PUT',text,token,{'X-WG-Version':String(version),'X-WG-Size':String(Buffer.byteLength(text)),...(rotation?{'X-WG-Rotation':rotation}:{})});}};
}
const payload={version:2,items:[],folders:[],settings:[],activity:[]};
async function activate(s,code='07942685') {const r=await s.api('setup','POST',{code},null,{'X-WG-Activation':s.activation});assert.equal(r.status,200);return r.json();}
async function login(s,code='07942685'){const r=await s.api('login','POST',{code});assert.equal(r.status,200);return r.json();}

test('unclaimed vault requires private one-time activation; anonymous and cross-origin reads/writes fail',async()=>{
  const s=setup();assert.deepEqual(await (await s.api('status')).json(),{initialized:false});
  assert.equal((await s.api('setup','POST',{code:'07942685'})).status,403);
  const auth=await activate(s);assert.equal(auth.exists,false);
  assert.equal((await s.api('setup','POST',{code:'11111111'},null,{'X-WG-Activation':s.activation})).status,409);
  assert.equal((await s.api('vault')).status,401);
  assert.equal((await s.api('vault','GET',undefined,auth.token,{Origin:'https://evil.test'})).status,403);
  const preflight=await s.api('vault','OPTIONS');assert.equal(preflight.status,204);assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),'https://wolfguard.wavetools.fr');
  assert.equal((await s.api('vault','GET',undefined,auth.token)).status,404);
  s.env.DB.db.close();
});

test('failed PIN attempts serialize globally and impose growing persistent deadlines across devices',async()=>{
  const s=setup();await activate(s);
  const responses=await Promise.all([s.api('login','POST',{code:'00000000'}),s.api('login','POST',{code:'00000001'})]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[401,429]);
  assert.equal((await s.api('login','POST',{code:'07942685'})).status,429);
  s.advance(5001);
  const second=await s.api('login','POST',{code:'00000000'});assert.equal(second.status,401);assert.equal((await second.json()).retryAfter,10);
  s.advance(10001);await login(s);
  const row=await s.env.DB.prepare('SELECT * FROM vault').first();assert.equal(row.failures,0);assert.equal(row.blocked_until,0);
  s.env.DB.db.close();
});

test('two independent sessions recover identical ciphertext; immutable uploads use CAS and resist lost updates',async()=>{
  const s=setup(),a=await activate(s),encrypted=await create(payload,'07942685');
  assert.equal((await s.upload(encrypted.envelope,0,a.token)).status,200);
  const b=await login(s);assert.equal(b.version,1);assert.equal(b.exists,true);
  const remote=await s.api('vault','GET',undefined,b.token);assert.equal(remote.headers.get('X-WG-Version'),'1');
  assert.deepEqual((await open(await remote.json(),'07942685')).payload,payload);
  const atRest=[...s.env.BUCKET.objects.values()][0].value;
  assert.equal(new TextDecoder().decode(atRest).includes('wolfguard'),false);
  const edits=await Promise.all([s.upload(encrypted.envelope,1,a.token),s.upload(encrypted.envelope,1,b.token)]);
  assert.deepEqual(edits.map(r=>r.status).sort(),[200,409]);
  assert.equal((await s.env.DB.prepare('SELECT version FROM vault').first()).version,2);
  assert.equal(s.env.BUCKET.objects.size,2);
  s.advance(60*60000+1);assert.equal((await s.api('vault','GET',undefined,a.token)).status,200);
  s.env.DB.db.close();
});

test('a client already at the current version gets an empty answer without the server opening the copy',async()=>{
  const s=setup(),a=await activate(s),encrypted=await create(payload,'07942685');
  try{
    assert.equal((await s.upload(encrypted.envelope,0,a.token)).status,200);
    const gets=s.env.BUCKET.objects,reads=[];const original=s.env.BUCKET.get.bind(s.env.BUCKET);
    s.env.BUCKET.get=key=>{reads.push(key);return original(key);};
    const same=await s.api('vault?have=1','GET',undefined,a.token);
    assert.equal(same.status,204);assert.equal(same.headers.get('X-WG-Version'),'1');assert.equal(await same.text(),'');
    assert.equal(reads.length,0,'no object is read when the version is unchanged');
    const older=await s.api('vault?have=0','GET',undefined,a.token);
    assert.equal(older.status,200);assert.deepEqual((await open(await older.json(),'07942685')).payload,payload);
    const junk=await s.api('vault?have=abc','GET',undefined,a.token);assert.equal(junk.status,200);await junk.arrayBuffer();
    assert.equal(gets.size,1);
  }finally{s.env.DB.db.close();}
});

test('background requests do not extend four idle hours and sessions can still be revoked earlier',async()=>{
  const s=setup(),auth=await activate(s);
  try{
    for(let minute=10;minute<240;minute+=10){s.advance(10*60000);assert.equal((await s.api('touch','POST',{},auth.token)).status,200);}
    s.advance(10*60000-1);assert.equal((await s.api('touch','POST',{},auth.token)).status,200);
    s.advance(1);assert.equal((await s.api('touch','POST',{},auth.token)).status,401);
    const fresh=await login(s);s.advance(59*60000);assert.equal((await s.api('touch','POST',{},fresh.token)).status,200);
    s.advance(60*60000);assert.equal((await s.api('touch','POST',{},fresh.token)).status,200);
    await s.api('logout','POST',{},fresh.token);assert.equal((await s.api('touch','POST',{},fresh.token)).status,401);
  }finally{s.env.DB.db.close();}
});
test('real activity keeps a session alive beyond four hours; expired sessions cannot be renewed',async()=>{
  const s=setup(),auth=await activate(s);
  try{
    for(let i=0;i<60;i++){s.advance(10*60000);assert.equal((await s.api('touch','POST',{},auth.token,{'X-WG-Activity':'0'})).status,200);}
    const before=s.env.DB.db.prepare('SELECT active_at,expires_at FROM sessions').get();
    s.advance(4*3600000-1000);
    assert.equal((await s.api('touch','POST',{},auth.token)).status,200);
    assert.deepEqual(s.env.DB.db.prepare('SELECT active_at,expires_at FROM sessions').get(),before);
    s.advance(1000);
    assert.equal((await s.api('touch','POST',{},auth.token,{'X-WG-Activity':'0'})).status,401);
  }finally{s.env.DB.db.close();}
});
test('delayed activity uses its real age, cannot shorten a newer deadline and is validated',async()=>{
  const s=setup(),auth=await activate(s);
  try{
    const initial=s.env.DB.db.prepare('SELECT active_at,expires_at FROM sessions').get();s.advance(3600000);
    assert.equal((await s.api('touch','POST',{},auth.token,{'X-WG-Activity':'30000'})).status,200);
    const renewed=s.env.DB.db.prepare('SELECT active_at,expires_at FROM sessions').get();
    assert.equal(renewed.expires_at,initial.expires_at+3600000-30000);
    assert.equal((await s.api('touch','POST',{},auth.token,{'X-WG-Activity':'60000'})).status,200);
    assert.deepEqual(s.env.DB.db.prepare('SELECT active_at,expires_at FROM sessions').get(),renewed);
    for(const age of ['-1','NaN','14400000','999999999'])assert.equal((await s.api('touch','POST',{},auth.token,{'X-WG-Activity':age})).status,400);
    assert.equal((await s.api('touch','OPTIONS')).headers.get('Access-Control-Allow-Headers').includes('X-WG-Activity'),true);
  }finally{s.env.DB.db.close();}
});

test('an in-flight request stays authorized when a newer heartbeat renews the session first',async()=>{
  for(const path of ['vault','touch']){
    const s=setup(),auth=await activate(s);
    let release;
    try{
      const encrypted=await create(payload,'07942685');
      assert.equal((await s.upload(encrypted.envelope,0,auth.token)).status,200);
      s.advance(1000);
      const prepare=s.env.DB.prepare.bind(s.env.DB);
      let notify,paused=false;
      const entered=new Promise(resolve=>notify=resolve),gate=new Promise(resolve=>release=resolve);
      s.env.DB.prepare=sql=>{
        const statement=prepare(sql);
        if(!paused&&sql.startsWith('UPDATE sessions SET active_at=MAX')){
          paused=true;const first=statement.first.bind(statement);
          statement.first=async()=>{notify();await gate;return first();};
        }
        return statement;
      };
      const older=s.api(path,path==='vault'?'GET':'POST',path==='vault'?undefined:{},auth.token);
      await entered;s.advance(57);
      assert.equal((await s.api('touch','POST',{},auth.token,{'X-WG-Activity':'3'})).status,200);
      const renewed=s.env.DB.db.prepare('SELECT active_at,expires_at FROM sessions').get();
      release();
      assert.equal((await older).status,200,path);
      assert.deepEqual(s.env.DB.db.prepare('SELECT active_at,expires_at FROM sessions').get(),renewed);
    }finally{release?.();s.env.DB.db.close();}
  }
});

test('legacy indefinite session tokens are rejected even when the stored token is otherwise valid',async()=>{
  const s=setup(),auth=await activate(s);
  try{
    s.env.DB.db.prepare('UPDATE sessions SET expires_at=?').run(Number.MAX_SAFE_INTEGER);
    assert.equal((await s.api('vault','GET',undefined,auth.token)).status,401);
    assert.equal((await s.api('touch','POST',{},auth.token)).status,401);
  }finally{s.env.DB.db.close();}
});

test('streaming storage authenticates multiple frames and failed uploads leave committed data intact',async()=>{
  const s=setup(),auth=await activate(s),text=JSON.stringify({opaque:'abc😀'.repeat(70000)});
  assert.equal((await s.upload(text,0,auth.token)).status,200);
  assert.equal(await (await s.api('vault','GET',undefined,auth.token)).text(),text);
  const oldPut=s.env.BUCKET.put;s.env.BUCKET.put=async()=>{throw new Error('offline');};
  assert.equal((await s.upload('new copy',1,auth.token)).status,503);
  s.env.BUCKET.put=oldPut;
  assert.equal(await (await s.api('vault','GET',undefined,auth.token)).text(),text);
  const row=await s.env.DB.prepare('SELECT * FROM vault').first();s.env.BUCKET.objects.get(row.object_key).value[90]^=1;
  const damaged=await s.api('vault','GET',undefined,auth.token);await assert.rejects(damaged.text());
  s.env.DB.db.close();
});

test('code rotation changes credential and encrypted snapshot together, then revokes older sessions',async()=>{
  const s=setup(),a=await activate(s),old=await create(payload,'07942685');
  await s.upload(old.envelope,0,a.token);const b=await login(s);
  const staged=await s.api('rotation','POST',{oldCode:'07942685',newCode:'09876543',version:1},a.token);
  assert.equal(staged.status,200);const {rotation}=await staged.json();
  await login(s); // Old code remains valid until its replacement snapshot commits.
  const next=await create(payload,'09876543',2);
  const result=await s.upload(next.envelope,1,a.token,rotation);assert.equal(result.status,200);
  const changed=await result.json();assert.equal(changed.version,2);assert.ok(changed.token);
  assert.equal((await s.api('vault','GET',undefined,b.token)).status,401);
  assert.equal((await s.api('login','POST',{code:'07942685'})).status,401);
  s.advance(5001);const fresh=await login(s,'09876543');
  assert.deepEqual((await open(await (await s.api('vault','GET',undefined,fresh.token)).json(),'09876543')).payload,payload);
  s.env.DB.db.close();
});

test('failed codes are throttled per address with a capped delay: one address cannot lock out another',async()=>{
  const s=setup();await activate(s);
  const from=ip=>({'CF-Connecting-IP':ip});
  // The attacker's delay grows by 5 s per failure but never beyond 15 minutes.
  for(let i=1;i<=200;i++){
    const r=await s.api('login','POST',{code:'00000000'},null,from('203.0.113.9'));
    assert.equal(r.status,401);assert.equal((await r.json()).retryAfter,Math.min(i*5,900));
    s.advance(Math.min(i*5000,900000)+1);
  }
  assert.equal((await s.api('login','POST',{code:'00000000'},null,from('203.0.113.9'))).status,401);
  assert.equal((await s.api('login','POST',{code:'07942685'},null,from('203.0.113.9'))).status,429);
  // Another address is unaffected and can log in immediately.
  assert.equal((await s.api('login','POST',{code:'07942685'},null,from('198.51.100.4'))).status,200);
  const vault=await s.env.DB.prepare('SELECT failures,blocked_until FROM vault').first();assert.deepEqual({...vault},{failures:0,blocked_until:0});
  s.env.DB.db.close();
});

test('pre-login routes require the private-link key (JSON field "entry") once a link is configured',async()=>{
  const s=setup(),key=randomBytes(32).toString('hex');await activate(s);
  s.env.ENTRY_LINK_HASH=createHash('sha256').update(key).digest('hex');
  for(const extra of [{},{entry:'f'.repeat(64)},{entry:'not-hex'},{entry:42},{entry:null}]){
    const r=await s.api('login','POST',{code:'07942685',...extra});assert.equal(r.status,404);assert.equal((await r.json()).error,'Adresse inconnue.');
  }
  assert.equal((await s.api('account/inspect','POST',{ticket:'a'.repeat(64)})).status,404);
  assert.equal((await s.api('setup','POST',{code:'07942685'},null,{'X-WG-Activation':s.activation})).status,404);
  assert.equal((await s.api('login','POST',{code:'07942685',entry:key})).status,200);
  // A wrong code without the key is not even counted as an attempt.
  assert.equal((await s.env.DB.prepare("SELECT COUNT(*) n FROM login_throttle WHERE failures>0").first()).n,0);
  // No custom request header is needed: an API that is not updated yet has no CORS rule for one,
  // and a browser would then refuse the request before it is sent.
  const preflight=await s.api('login','OPTIONS');
  assert.ok(!preflight.headers.get('Access-Control-Allow-Headers').includes('X-WG-Entry'));
  s.env.DB.db.close();
});

test('activity renews a session for up to 24 hours, then a new login is required',async()=>{
  const s=setup();await activate(s);const {token}=await login(s);
  for(let hour=3;hour<24;hour+=3){s.advance(3*3600000);assert.equal((await s.api('touch','POST',{},token,{'X-WG-Activity':'0'})).status,200,'hour '+hour);}
  s.advance(3*3600000);
  assert.equal((await s.api('touch','POST',{},token,{'X-WG-Activity':'0'})).status,401);
  assert.equal((await login(s)).token.length,64);
  s.env.DB.db.close();
});

test('unexpected API failures return a support reference and are journaled without internal details',async()=>{
  const s=setup();await activate(s);
  const original=s.env.BUCKET.get;s.env.BUCKET.get=async()=>{throw new Error('synthetic storage outage');};
  const {token}=await login(s);
  await s.upload(payload,0,token);
  const r=await s.api('vault','GET',undefined,token);s.env.BUCKET.get=original;
  assert.equal(r.status,503);const body=await r.json();assert.match(body.reference,/^[a-f0-9]{8}$/);assert.ok(body.error.includes(body.reference));
  assert.ok(!JSON.stringify(body).includes('synthetic'));
  const row=await s.env.DB.prepare("SELECT kind,level,details_cipher FROM app_logs WHERE kind='error'").first();
  assert.equal(row.level,'error');assert.ok(!row.details_cipher.includes('synthetic'),'details are encrypted at rest');
  s.env.DB.db.close();
});
