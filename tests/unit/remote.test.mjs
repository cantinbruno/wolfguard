import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {randomBytes,createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {Readable} from 'node:stream';
import {AgentClient,runAgent} from '../../agent/agent.mjs';
import {handleAPI} from '../../server/lib/wolfguard/core.mjs';
import {desktopInput,desktopFrame} from '../../server/lib/wolfguard/remote-spec.mjs';
import {executeRemoteSession,approveRemoteSession} from '../../agent/remote.mjs';
import {requestRemoteConsent} from '../../agent/remote-native.mjs';
import {openDesktop as windowsDesktop} from '../../agent/remote-windows.mjs';

class D1 {
  constructor(){this.db=new DatabaseSync(':memory:');for(const file of readdirSync(new URL('../../server/drizzle/',import.meta.url)).filter(name=>name.endsWith('.sql')).sort())this.db.exec(readFileSync(new URL('../../server/drizzle/'+file,import.meta.url),'utf8'));}
  prepare(sql){const statement=this.db.prepare(sql);let args=[];return {bind(...values){args=values;return this;},async first(){return statement.get(...args)||null;},async all(){return {results:statement.all(...args)};},async run(){return {meta:{changes:Number(statement.run(...args).changes)}};}};}
  async batch(statements){this.db.exec('BEGIN');try{const values=[];for(const value of statements)values.push(await value.run());this.db.exec('COMMIT');return values;}catch(error){this.db.exec('ROLLBACK');throw error;}}
}
async function setup(){
  const activation=randomBytes(32).toString('hex'),objects=new Map();let now=Date.now();
  const env={DB:new D1(),BUCKET:{async put(key,data){objects.set(key,String(data));},async get(key){return objects.has(key)?{text:async()=>objects.get(key)}:null;},async delete(key){objects.delete(key);}},AUTH_PEPPER:'1'.repeat(64),WORKSPACE_KEY_ENCRYPTION_KEY:'4'.repeat(64),STORAGE_KEY:'2'.repeat(64),BOOTSTRAP_HASH:createHash('sha256').update(activation).digest('hex')};
  const api=(route,body,credential,method=body===undefined?'GET':'POST',origin='https://wolfguard.wavetools.fr')=>handleAPI(new Request('https://test.invalid/api/'+route,{method,headers:{Origin:origin,'Content-Type':'application/json',...(credential?{Authorization:credential}:{}),'X-WG-Activation':activation},...(body===undefined?{}:{body:JSON.stringify(body)})}),env,()=>now);
  const user='Bearer '+(await (await api('setup',{code:'07942685'})).json()).token;
  async function pair(capabilities=['remote-consent-v1','remote-desktop-v1','network-scan-v3','network-target-v1']){const ticket=await (await api('agents/pair',{},user)).json(),agent=await (await api('agent/enroll',{code:ticket.code,name:'Poste test',platform:'win32'})).json();agent.auth='Agent '+agent.token;await api('agent/poll',{capabilities},agent.auth);return agent;}
  async function start(agent,{consent=true}={}){const response=await api('remote/start',{agentId:agent.id},user);assert.equal(response.status,201);const session=await response.json(),claim=await (await api('agent/poll',{},agent.auth)).json();assert.equal(claim.remote.id,session.id);if(consent)assert.equal((await api('agent/remote/consent',{id:session.id,lease:claim.remote.lease,status:'accepted'},agent.auth)).status,200);return {...session,lease:claim.remote.lease};}
  const exchange=(agent,session,change={})=>api('agent/remote/exchange',{id:session.id,lease:session.lease,status:'active',ack:0,...change},agent.auth);
  return {env,api,user,pair,start,exchange,objects,clock:()=>now,advance:value=>{now+=value;}};
}
const frame={width:10,height:10,jpeg:'/9j/2Q=='};

test('all three remote modes fail closed before local approval, including refusal, missing UI and timeout',async()=>{
  for(const mode of ['desktop','terminal','files'])for(const outcome of ['refuse','error','timeout']){
    const calls=[];let resources=0;
    const client={async post(route,data){calls.push({route,...data});return {status:data.status==='accepted'?'active':data.status};}};
    await executeRemoteSession(client,{id:'a'.repeat(32),lease:'b'.repeat(64),mode,expiresAt:Date.now()+10000},{consentTimeoutMs:10,consentIntervalMs:2,
      requestConsent:async({signal})=>{if(outcome==='error')throw new Error('No interactive UI');if(outcome==='timeout')await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));return false;},
      prepare:async()=>{resources++;},terminalRunner:async()=>{resources++;},fileRunner:async()=>{resources++;}});
    assert.equal(resources,0);assert.ok(!calls.some(value=>value.status==='accepted'));assert.equal(calls.at(-1).status,'denied');
  }
});

test('one explicit approval authorizes only the requested mode and remote cancellation closes the pending popup',async()=>{
  for(const mode of ['terminal','files']){
    const used=[],client={async post(_route,data){return {status:data.status==='accepted'?'active':'preparing'};}};
    await executeRemoteSession(client,{id:'a'.repeat(32),lease:'b'.repeat(64),mode},{requestConsent:async options=>{assert.equal(options.mode,mode);return true;},terminalRunner:async()=>used.push('terminal'),fileRunner:async()=>used.push('files')});
    assert.deepEqual(used,[mode]);
  }
  let prompts=0;
  assert.equal(await approveRemoteSession({async post(_route,data){return {status:++prompts===1?'preparing':'closed'};}},{id:'a'.repeat(32),lease:'b'.repeat(64)},{consentIntervalMs:1,requestConsent:({signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))}),false);
});

test('native consent selects a mode-specific popup with refusal as default and treats failures as denial',async()=>{
  for(const platform of ['win32','darwin','linux'])for(const mode of ['desktop','terminal','files']){
    const calls=[];
    assert.equal(await requestRemoteConsent({platform,mode,find:async name=>name==='zenity'?'/usr/bin/zenity':null,run:async(file,args)=>{calls.push({file,args});return 'button returned:Autoriser';}}),true);
    assert.equal(calls.length,1);
    if(platform==='win32')assert.deepEqual(calls[0].args,['--remote-consent',mode]);
    else assert.ok(calls[0].args.join(' ').includes('Refuser'));
    await assert.rejects(requestRemoteConsent({platform,mode,find:async()=>null,run:async()=>{throw new Error('UI unavailable');}}),{code:'CONSENT_DENIED'});
  }
});

test('server rejects older agents and every exchange or action before mandatory consent for the three modes',async()=>{
  const s=await setup();try{
    const old=await s.pair(['remote-desktop-v1','remote-terminal-v1','remote-files-v1']);
    for(const mode of ['desktop','terminal','files'])assert.equal((await s.api('remote/start',{agentId:old.id,mode},s.user)).status,409);
    const agent=await s.pair(['remote-consent-v1','remote-desktop-v1','remote-terminal-v1','remote-files-v1']);
    for(const mode of ['desktop','terminal','files']){
      const started=await(await s.api('remote/start',{agentId:agent.id,mode},s.user)).json(),session=(await(await s.api('agent/poll',{},agent.auth)).json()).remote;
      const route=mode==='desktop'?'':mode+'/';
      for(const status of [undefined,'preparing','active','closed','error'])assert.equal((await s.api('agent/remote/'+route+'exchange',{id:session.id,lease:session.lease,status,ack:0},agent.auth)).status,409);
      const input=mode==='desktop'?['input',{seq:1,events:[{type:'move',x:0,y:0}]}]:mode==='terminal'?['terminal/command',{seq:1,command:'never-run'}]:['files/command',{command:{action:'list',path:''}}];
      assert.equal((await s.api('remote/'+input[0],{id:session.id,...input[1]},s.user)).status,409);
      assert.equal(s.objects.size,0);
      await s.api('agent/remote/consent',{id:session.id,lease:session.lease,status:'denied'},agent.auth);
      assert.equal((await(await s.api('remote/session?id='+started.id,undefined,s.user)).json()).status,'denied');
    }
  }finally{s.env.DB.db.close();}
});

test('an agent that contacts the server every 15 minutes is online, and a requested session waits for its next contact',async()=>{
  const s=await setup();try{
    const agent=await s.pair(['remote-consent-v1','remote-desktop-v1']);
    await s.api('agent/poll',{},agent.auth);
    s.advance(10*60000);
    const list=await(await s.api('agents',undefined,s.user)).json();assert.equal(list.agents.find(a=>a.id===agent.id).online,true,'seen 10 minutes ago is still online');
    const started=await(await s.api('remote/start',{agentId:agent.id,mode:'desktop'},s.user)).json();assert.ok(started.id);
    // The viewer page keeps asking every minute; the agent only shows up 14 minutes later (inside its 15 minute period).
    for(let i=0;i<14;i++){s.advance(60000);assert.equal((await(await s.api('remote/session?id='+started.id,undefined,s.user)).json()).status,'requested');}
    const claimed=(await(await s.api('agent/poll',{},agent.auth)).json()).remote;assert.equal(claimed.id,started.id,'the next contact picks the request up');
    assert.ok(claimed.expiresAt-s.clock()>=19*60000,'the 20 minutes of the session start at acceptance, not at the request');
    s.advance(17*60000+1);
    const gone=await(await s.api('agents',undefined,s.user)).json();assert.equal(gone.agents.find(a=>a.id===agent.id).online,false,'silent for more than one period plus a minute is offline');
    assert.equal((await s.api('remote/start',{agentId:agent.id,mode:'desktop'},s.user)).status,409,'no session can be requested from an offline agent');
  }finally{s.env.DB.db.close();}
});

test('a throttled background viewer survives ninety seconds while the agent remains alive',async()=>{
  const s=await setup();try{
    const agent=await s.pair(),session=await s.start(agent);
    await s.exchange(agent,session);
    for(let i=0;i<9;i++){s.advance(10000);assert.equal((await(await s.exchange(agent,session)).json()).status,'active');}
    assert.equal((await(await s.api('remote/session?id='+session.id,undefined,s.user)).json()).status,'active');
    for(let i=0;i<12;i++){s.advance(10000);const status=(await(await s.exchange(agent,session)).json()).status;assert.equal(status,i===11?'closed':'active');}
  }finally{s.env.DB.db.close();}
});

test('remote input accepts only finite pointer, keyboard and text events',()=>{
  for(const value of [{type:'exec',command:'whoami'},{type:'key',key:'$(cmd)',down:true},{type:'move',x:Infinity,y:0},{type:'button',x:0,y:0,button:9,down:true},{type:'wheel',x:0,y:0,delta:50},{type:'text',text:'x\u0000y'}])assert.throws(()=>desktopInput(value));
  assert.deepEqual(desktopInput({type:'key',key:'KeyC',down:true,command:'ignored'}),{type:'key',key:'KeyC',down:true});
  assert.deepEqual(desktopInput({type:'move',x:0,y:1}),{type:'move',x:0,y:1});
  assert.throws(()=>desktopFrame({...frame,jpeg:'<script>'}));assert.throws(()=>desktopFrame({...frame,width:9000}));
});

test('Windows adapter uses native encoding, valid Win32 input layout and releases held keys and buttons',async()=>{
  let accepted=false,stopped=0,pixels;const sent=[],positions=[],bgra=Buffer.from([10,20,30,0,40,50,60,0]);
  const ffi={view:value=>value,load:()=>({func(signature){
    if(signature.includes('GetSystemMetrics'))return dimension=>({76:0,77:0,78:2,79:1})[dimension];
    if(signature.includes('CreateDIBSection'))return (_screen,_info,_flags,out)=>{out[0]=bgra;return 1;};
    if(signature.includes('SendInput'))return (count,buffer,size)=>{assert.equal(size,40);sent.push(Buffer.from(buffer));return count;};
    if(signature.includes('SetCursorPos'))return (x,y)=>{positions.push([x,y]);return true;};
    return ()=>1;
  }})};
  const adapter=await windowsDesktop({ffi,encoderFactory:async()=>{accepted=true;return {encode(value){pixels=value;return frame;},close(){stopped++;}};}});
  assert.equal(accepted,true);await adapter.capture();assert.deepEqual([...pixels],[10,20,30,0,40,50,60,0]);
  await adapter.input({type:'button',x:1,y:0,button:0,down:true});await adapter.input({type:'key',key:'Control',down:true});
  await adapter.input({type:'text',text:'é\n'});await adapter.close();
  assert.deepEqual(positions,[[1,0]]);assert.equal(stopped,1);
  assert.ok(sent.some(value=>value.readUInt32LE(0)===1&&value.readUInt16LE(10)===233&&value.readUInt32LE(12)===4));
  assert.ok(sent.some(value=>value.readUInt32LE(0)===1&&value.readUInt16LE(8)===13&&value.readUInt32LE(12)===0));
  assert.ok(sent.some(value=>value.readUInt32LE(0)===1&&value.readUInt16LE(8)===17&&value.readUInt32LE(12)===2));
  assert.ok(sent.some(value=>value.readUInt32LE(0)===0&&value.readUInt32LE(20)===4));
});

function virtualWindows(bounds){
  const calls={copies:[],positions:[],bitmaps:[],views:[],encoded:[],closed:0};
  const ffi={view(_bits,length){calls.views.push(length);return Buffer.alloc(8);},load:()=>({func(signature){
    if(signature.includes('GetSystemMetrics'))return dimension=>bounds[dimension];
    if(signature.includes('CreateDIBSection'))return (_screen,info,_flags,out)=>{calls.bitmaps.push([info.readInt32LE(4),-info.readInt32LE(8)]);out[0]=1;return 1;};
    if(signature.includes('BitBlt(')||signature.includes('StretchBlt('))return (...args)=>{calls.copies.push({scaled:signature.includes('StretchBlt('),args});return true;};
    if(signature.includes('SetCursorPos'))return (x,y)=>{calls.positions.push([x,y]);return true;};
    return ()=>1;
  }})};
  return {calls,adapter:()=>windowsDesktop({ffi,encoderFactory:async()=>({encode(_bgra,width,height){calls.encoded.push([width,height]);return frame;},close(){calls.closed++;}})})};
}

test('Windows captures the whole virtual desktop and maps every corner including screens left and above the primary',async()=>{
  for(const [left,top,width,height] of [[0,0,3840,1080],[-1920,-1080,3840,2160],[0,-1920,1080,3840]]){
    const bounds={76:left,77:top,78:width,79:height},s=virtualWindows(bounds),adapter=await s.adapter();
    try{
      await adapter.capture();
      assert.deepEqual(s.calls.bitmaps,[[width,height]]);assert.deepEqual(s.calls.encoded,[[width,height]]);
      assert.deepEqual(s.calls.copies,[{scaled:false,args:[1,0,0,width,height,1,left,top,0x40cc0020]}]);
      assert.deepEqual(s.calls.views,[width*height*4]);
      for(const [x,y] of [[0,0],[1,0],[0,1],[1,1]])await adapter.input({type:'move',x,y});
      assert.deepEqual(s.calls.positions,[[left,top],[left+width-1,top],[left,top+height-1],[left+width-1,top+height-1]]);
      bounds[76]++; // Same resolution, changed monitor arrangement: stale input must stop.
      await assert.rejects(adapter.capture(),/Reconnecte/);
      await assert.rejects(adapter.input({type:'move',x:0,y:0}),/Reconnecte/);
      await adapter.input({type:'release'});assert.equal(s.calls.positions.length,4);
    }finally{await adapter.close();await adapter.close();assert.equal(s.calls.closed,1);}
  }
});

test('Windows gives the screen layout in the pixels of the shrunk image, so the viewer keeps its one-screen-at-a-time switch',async()=>{
  const monitors=[[-1920,0,0,1080],[0,0,1920,1080]],bounds={76:-1920,77:0,78:3840,79:1080};
  const ffi={view:()=>Buffer.alloc(8),load:()=>({func(signature){
    if(signature.includes('GetSystemMetrics'))return dimension=>bounds[dimension];
    if(signature.includes('MonitorFromPoint'))return point=>Number(BigInt.asIntN(32,point&0xffffffffn))<0?1:2;
    if(signature.includes('GetMonitorInfoW'))return (handle,info)=>{monitors[handle-1].forEach((value,index)=>info.writeInt32LE(value,4+index*4));info.writeUInt32LE(handle===2?1:0,36);return true;};
    if(signature.includes('CreateDIBSection'))return (_screen,_info,_flags,out)=>{out[0]=1;return 1;};
    return ()=>1;
  }})};
  // the image encoder shrinks 3840x1080 down to 1600x450
  const adapter=await windowsDesktop({ffi,encoderFactory:async()=>({encode(){return {width:1600,height:450,jpeg:'/9j/AA=='};},close(){}})});
  try{
    const result=await adapter.capture();
    assert.deepEqual(result.screens,[{x:800,y:0,w:800,h:450},{x:0,y:0,w:800,h:450}],'primary first, in the pixels of the 1600x450 image');
    assert.equal(desktopFrame(result).screens.length,2,'the server keeps the layout');
  }finally{await adapter.close();}
});

test('Windows bounds very large multi-monitor bitmaps and keeps pointer coordinates in the original desktop',async()=>{
  for(const [width,height] of [[20000,2160],[8000,8000]]){
    const left=-3840,top=-2160,s=virtualWindows({76:left,77:top,78:width,79:height}),adapter=await s.adapter();
    try{
      await adapter.capture();const [w,h]=s.calls.bitmaps[0];
      assert.ok(w<=8192&&h<=8192&&w*h<=32000000);assert.ok(w<width||h<height);
      assert.deepEqual(s.calls.encoded,[[w,h]]);assert.deepEqual(s.calls.views,[w*h*4]);
      assert.deepEqual(s.calls.copies,[{scaled:true,args:[1,0,0,w,h,1,left,top,width,height,0x40cc0020]}]);
      await adapter.input({type:'move',x:1,y:1});assert.deepEqual(s.calls.positions,[[left+width-1,top+height-1]]);
    }finally{await adapter.close();}
  }
});

test('Windows closes the sharing indicator if setup fails or cancellation arrives during its launch',async()=>{
  for(const reason of ['native-load','cancelled']){
    const cancel=new AbortController();let stopped=0;
    await assert.rejects(windowsDesktop({
      signal:cancel.signal,
      ffi:{load(){throw new Error('Native desktop unavailable');}},
      encoderFactory:async()=>{if(reason==='cancelled')cancel.abort();return {close(){stopped++;}};}
    }));
    assert.equal(stopped,1,reason);
  }
});

test('desktop relay authenticates both peers, encrypts images and input, orders and acknowledges actions without replay',async()=>{
  const s=await setup();try{
    const a=await s.pair(),b=await s.pair();
    assert.equal((await s.api('remote/start',{agentId:a.id})).status,401);
    assert.equal((await s.api('remote/start',{agentId:a.id},a.auth)).status,401);
    const old=await s.pair([]);assert.equal((await s.api('remote/start',{agentId:old.id},s.user)).status,409);
    const session=await s.start(a);
    assert.equal((await s.exchange(a,session,{status:'preparing',frame})).status,409);assert.equal(s.objects.size,0);
    assert.equal((await s.api('remote/start',{agentId:a.id},s.user)).status,409);
    assert.equal((await s.api('scans',{agentId:a.id,strategy:'active',target:'127.0.0.1',ports:'22'},s.user)).status,409);
    assert.equal((await s.exchange(b,session)).status,404);
    assert.equal((await s.exchange(a,{...session,lease:'0'.repeat(64)})).status,403);
    assert.equal((await s.exchange(a,session,{frame})).status,200);
    assert.ok(![...s.objects.values()].join('').includes(frame.jpeg));
    const view=await (await s.api('remote/session?id='+session.id,undefined,s.user)).json();assert.deepEqual(view.frame,frame);assert.equal(view.status,'active');
    const other='Bearer '+(await (await s.api('login',{code:'07942685'})).json()).token;
    assert.equal((await s.api('remote/session?id='+session.id,undefined,other)).status,404);
    const event={type:'text',text:'synthetic-private-text'};
    assert.equal((await s.api('remote/input',{id:session.id,seq:1,events:[{type:'exec',command:'cmd'}]},s.user)).status,400);
    assert.equal((await s.api('remote/input',{id:session.id,seq:2,events:[event]},s.user)).status,409);
    assert.equal((await s.api('remote/input',{id:session.id,seq:1,events:[event]},s.user)).status,200);
    assert.ok(!JSON.stringify(s.env.DB.db.prepare('SELECT * FROM remote_inputs').all()).includes(event.text));
    const first=await (await s.exchange(a,session)).json();assert.deepEqual(first.inputs,[{seq:1,events:[event]}]);
    assert.equal((await s.exchange(a,session,{ack:1})).status,200);assert.equal(s.env.DB.db.prepare('SELECT COUNT(*) n FROM remote_inputs').get().n,0);
    assert.equal((await (await s.api('remote/input',{id:session.id,seq:1,events:[event]},s.user)).json()).accepted,false);
    assert.equal((await (await s.exchange(a,session,{ack:1})).json()).inputs.length,0);
    await s.api('remote/stop',{id:session.id},s.user);assert.equal(s.objects.size,0);
    assert.equal((await (await s.exchange(a,session,{ack:1})).json()).status,'closed');
    assert.equal((await s.api('remote/input',{id:session.id,seq:2,events:[event]},s.user)).status,409);
  }finally{s.env.DB.db.close();}
});

test('stale viewers, input delays, refusal, revocation and logout end sharing and remove transient data',async()=>{
  for(const reason of ['viewer','lag','denied','revoke','logout']){
    const s=await setup();try{
      const a=await s.pair(),session=await s.start(a);await s.exchange(a,session,{frame});
      if(reason==='viewer'){s.advance(15001);assert.equal((await (await s.exchange(a,session)).json()).status,'closed');}
      if(reason==='lag'){await s.api('remote/input',{id:session.id,seq:1,events:[{type:'key',key:'Enter',down:true}]},s.user);s.advance(4001);assert.equal((await (await s.exchange(a,session)).json()).status,'closed');}
      if(reason==='denied')assert.equal((await (await s.exchange(a,session,{status:'denied'})).json()).status,'denied');
      if(reason==='revoke'){await s.api('agents/revoke',{id:a.id},s.user);assert.equal((await s.exchange(a,session)).status,401);}
      if(reason==='logout'){await s.api('logout',{},s.user);assert.equal((await (await s.exchange(a,session)).json()).status,'closed');}
      assert.equal(s.objects.size,0,reason);assert.equal(s.env.DB.db.prepare('SELECT COUNT(*) n FROM remote_inputs').get().n,0);
    }finally{s.env.DB.db.close();}
  }
});

test('agent waits for local consent, validates ordered actions and closes the native adapter on cancellation',async()=>{
  const cancel=new AbortController(),calls=[],inputs=[],states=[];let ready=false,closed=0;
  const client={async post(route,data){if(route==='remote/consent'){calls.push(data);return {status:data.status==='accepted'?'active':data.status};}assert.equal(route,'remote/exchange');calls.push(data);if(data.status==='active'&&data.frame){assert.equal(ready,true);if(!inputs.length)return {status:'active',inputs:[{seq:1,events:[{type:'key',key:'Enter',down:true}]}]};cancel.abort();}return {status:data.status,inputs:[]};}};
  await executeRemoteSession(client,{id:'a'.repeat(32),lease:'b'.repeat(64),expiresAt:Date.now()+10000},{signal:cancel.signal,onStatus:(message,detail)=>states.push({message,...detail}),requestConsent:async()=>true,intervalMs:2,prepare:async()=>({}),openDesktop:async()=>{assert.equal(states.at(-1).state,'remote-preparing');await new Promise(resolve=>setTimeout(resolve,8));ready=true;return {capture:async()=>frame,input:async value=>inputs.push(value),close:async()=>closed++};}});
  assert.ok(calls.some(value=>value.status==='preparing'&&!value.frame));assert.equal(inputs.length,1);assert.equal(closed,1);assert.equal(calls.at(-1).status,'closed');assert.equal(calls.at(-1).ack,1);
  assert.deepEqual(states.map(value=>value.state),['remote-consent','remote-preparing','remote','connected']);
});

test('a busy relay receives the freshest capture without queueing old desktop frames',async()=>{
  const cancel=new AbortController(),sent=[];let captures=0,release,closed=0;
  const blocked=new Promise(resolve=>{release=resolve;});
  const client={async post(_route,data){
    if(_route==='remote/consent')return {status:data.status==='accepted'?'active':data.status};
    if(data.frame){sent.push(data.frame.width);if(sent.length===1)await blocked;else cancel.abort();}
    return {status:data.status,inputs:[]};
  }};
  const until=async predicate=>{const end=Date.now()+2000;while(!predicate()){if(Date.now()>end)throw new Error('Fresh frame timeout');await new Promise(resolve=>setTimeout(resolve,2));}};
  const work=executeRemoteSession(client,{id:'a'.repeat(32),lease:'b'.repeat(64),expiresAt:Date.now()+10000},{
    requestConsent:async()=>true,signal:cancel.signal,intervalMs:1,captureIntervalMs:2,prepare:async()=>({}),
    openDesktop:async()=>({capture:async()=>({...frame,width:++captures}),input:async()=>{},close:async()=>{closed++;}})
  });
  try{
    await until(()=>sent.length===1);await until(()=>captures>=sent[0]+4);
    const latest=captures;release();await until(()=>sent.length===2);await work;
    assert.ok(sent[1]>=latest,'The relay received an obsolete queued frame');
    assert.equal(closed,1);
  }finally{release();cancel.abort();await work;}
});

test('real HTTP agent polling connects the desktop relay only after consent, delivers input and stops the adapter',async()=>{
  const s=await setup(),cancel=new AbortController();let allow,closed=0,requested=false,work;const inputs=[];
  const consent=new Promise(resolve=>{allow=resolve;});
  const server=createServer(async(req,res)=>{try{const request=new Request('http://127.0.0.1'+req.url,{method:req.method,headers:req.headers,...(req.method==='GET'?{}:{body:Readable.toWeb(req),duplex:'half'})});const response=await handleAPI(request,s.env,s.clock);res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text());}catch{res.writeHead(500);res.end('{}');}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const until=async predicate=>{const end=Date.now()+5000;while(!predicate()){if(Date.now()>end)throw new Error('Desktop integration timeout');await new Promise(resolve=>setTimeout(resolve,10));}};
  try{
    const agent=await s.pair(),client=new AgentClient('http://127.0.0.1:'+server.address().port,{allowLoopback:true});client.token=agent.token;
    const created=await (await s.api('remote/start',{agentId:agent.id},s.user)).json();
    work=runAgent(client,{protectionRunner:async()=>{},signal:cancel.signal,pollMs:20,remoteRunner:(client,session,options)=>executeRemoteSession(client,session,{...options,requestConsent:async()=>{requested=true;await consent;return true;},intervalMs:20,prepare:async()=>({}),openDesktop:async()=>{return {capture:async()=>frame,input:async event=>inputs.push(event),close:async()=>closed++};}})});
    await until(()=>requested);assert.equal(s.objects.size,0);
    assert.equal((await (await s.api('remote/session?id='+created.id,undefined,s.user)).json()).status,'preparing');
    allow();await until(()=>s.objects.size===1);
    const view=await (await s.api('remote/session?id='+created.id,undefined,s.user)).json();assert.deepEqual(view.frame,frame);
    await s.api('remote/input',{id:created.id,seq:1,events:[{type:'text',text:'fixture'}]},s.user);await until(()=>inputs.length===1);
    assert.deepEqual(inputs,[{type:'text',text:'fixture'}]);
    await s.api('remote/stop',{id:created.id},s.user);await until(()=>closed===1);assert.equal(s.objects.size,0);
  }finally{allow();cancel.abort();if(work)await work;await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});s.env.DB.db.close();}
});

test('a frame can describe where each screen sits in the image; invalid layouts are ignored',()=>{
  const base={width:1600,height:450,jpeg:'/9j/AAAA'};
  const two=[{x:0,y:0,w:800,h:450},{x:800,y:0,w:800,h:450}];
  assert.deepEqual(desktopFrame({...base,screens:two}).screens,two);
  assert.equal(desktopFrame(base).screens,undefined,'a single screen needs no layout');
  assert.equal(desktopFrame({...base,screens:[two[0]]}).screens,undefined);
  assert.equal(desktopFrame({...base,screens:[two[0],{x:900,y:0,w:800,h:450}]}).screens,undefined,'a screen outside the image is refused');
  assert.equal(desktopFrame({...base,screens:[two[0],{x:'a',y:0,w:1,h:1}]}).screens,undefined);
});

test('the emergency stop closes live sessions, refuses new ones and is lifted by an admin only', async () => {
  const s = await setup(); try {
    const agent = await s.pair(), session = await s.start(agent);
    assert.equal((await (await s.api('remote/emergency', undefined, s.user)).json()).pausedAt, null);
    assert.ok((await (await s.api('remote/emergency', {on: true}, s.user)).json()).pausedAt);
    assert.equal(s.env.DB.db.prepare('SELECT status FROM remote_sessions WHERE id=?').get(session.id).status, 'closed');
    assert.equal((await s.api('remote/start', {agentId: agent.id}, s.user)).status, 423);
    assert.equal((await s.api('remote/emergency', {on: true}, 'Agent ' + agent.token)).status >= 400, true);
    assert.equal((await (await s.api('remote/emergency', {on: false}, s.user)).json()).pausedAt, null);
    assert.equal((await s.api('remote/start', {agentId: agent.id}, s.user)).status, 201);
  } finally { s.env.DB.db.close(); }
});

test('the viewer sets the image quality and fetches the poste clipboard without touching keyboard or mouse',async()=>{
  const cancel=new AbortController(),levels=[],inputs=[],sent=[];let step=0;
  const client={async post(route,data){
    if(route==='remote/consent')return {status:data.status==='accepted'?'active':data.status};
    if(data.clipboard!==undefined){sent.push(data.clipboard);cancel.abort();}
    if(data.status==='active'&&step===0){step=1;return {status:'active',inputs:[{seq:1,events:[{type:'quality',level:'sharp'},{type:'clipboard'},{type:'key',key:'Enter',down:true}]}]};}
    return {status:data.status,inputs:[]};
  }};
  await executeRemoteSession(client,{id:'a'.repeat(32),lease:'b'.repeat(64),expiresAt:Date.now()+10000},{signal:cancel.signal,requestConsent:async()=>true,intervalMs:2,captureIntervalMs:2,prepare:async()=>({}),readClip:async()=>'copié sur le poste',
    openDesktop:async()=>({capture:async({level})=>{levels.push(level);return {...frame,width:levels.length};},input:async value=>inputs.push(value),close:async()=>{}})});
  assert.deepEqual(inputs.map(value=>value.type),['key'],'settings never reach the adapter');
  assert.ok(levels.includes('sharp'));assert.deepEqual(sent,['copié sur le poste']);
  assert.throws(()=>desktopInput({type:'quality',level:'ultra'}));
});

test('the direct link offer goes to the agent and its answer is handed to the viewer once, sealed at rest',async()=>{
  const s=await setup(),agent=await s.pair(),session=await s.start(agent);
  assert.equal((await s.exchange(agent,session,{frame})).status,200);
  assert.equal((await s.api('remote/input',{id:session.id,seq:1,events:[{type:'rtc-offer',sdp:'not sdp'}]},s.user)).status,400);
  assert.equal((await s.api('remote/input',{id:session.id,seq:1,events:[{type:'rtc-offer',sdp:'v=0\r\no=offer'}]},s.user)).status,200);
  assert.equal((await s.exchange(agent,session,{rtc:'v=0\r\no=answer-secret'})).status,200);
  assert.ok(![...s.objects.values()].some(value=>value.includes('answer-secret')),'encrypted at rest');
  assert.equal((await (await s.api('remote/session?id='+session.id,undefined,s.user)).json()).rtc,'v=0\r\no=answer-secret');
  assert.equal((await (await s.api('remote/session?id='+session.id,undefined,s.user)).json()).rtc,undefined,'handed over once');
});

test('once the direct link opens, images and actions travel over it instead of the relay',async()=>{
  const cancel=new AbortController(),inputs=[],relayFrames=[],answers=[],peers=[];let step=0;
  class FakePeer{constructor(){peers.push(this);this.iceGatheringState='complete';}addEventListener(){}async setRemoteDescription(value){this.offer=value;}async createAnswer(){return {type:'answer',sdp:'v=0 answer'};}async setLocalDescription(value){this.localDescription=value;}close(){this.closed=true;}}
  const channel={readyState:'open',bufferedAmount:0,sent:[],send(message){this.sent.push(message);}};
  const client={async post(route,data){
    if(route==='remote/consent')return {status:data.status==='accepted'?'active':data.status};
    if(data.frame)relayFrames.push(step);
    if(data.rtc){answers.push(data.rtc);step=2;peers[0].ondatachannel({channel});channel.onmessage({data:JSON.stringify([{type:'key',key:'Enter',down:true}])});}
    if(data.status==='active'&&step===0){step=1;return {status:'active',inputs:[{seq:1,events:[{type:'rtc-offer',sdp:'v=0 offer'}]}]};}
    if(step===2&&inputs.length&&channel.sent.some(message=>message[0]==='e'))cancel.abort();
    return {status:data.status,inputs:[]};
  }};
  let count=0;
  await executeRemoteSession(client,{id:'a'.repeat(32),lease:'b'.repeat(64),expiresAt:Date.now()+10000},{signal:cancel.signal,requestConsent:async()=>true,intervalMs:2,idleIntervalMs:2,captureIntervalMs:2,directIntervalMs:2,prepare:async()=>({}),prepareDirect:async()=>({RTCPeerConnection:FakePeer}),
    openDesktop:async()=>({capture:async()=>({...frame,width:++count}),input:async value=>inputs.push(value),close:async()=>{}})});
  assert.equal(peers[0].offer.sdp,'v=0 offer');assert.deepEqual(answers,['v=0 answer']);
  assert.deepEqual(inputs.map(value=>value.type),['key'],'the action from the direct link reached the desktop');
  assert.ok(channel.sent.some(message=>message[0]==='e'),'images go over the direct link');
  assert.ok(!relayFrames.includes(2),'no image through the relay once the link is open');
  assert.ok(peers[0].closed,'the link is closed with the session');
});

test('the clipboard is relayed once to the viewer and a finished session is written to the journal with its length',async()=>{
  const s=await setup(),agent=await s.pair(),session=await s.start(agent);
  assert.equal((await s.exchange(agent,session,{frame})).status,200);
  assert.equal((await s.exchange(agent,session,{clipboard:'x'.repeat(30000)})).status,200);
  const first=await (await s.api('remote/session?id='+session.id,undefined,s.user)).json();
  assert.equal(first.clipboard.text.length,20000);
  assert.equal((await (await s.api('remote/session?id='+session.id,undefined,s.user)).json()).clipboard,undefined,'handed over once');
  assert.ok(![...s.objects.values()].some(value=>value.includes('xxxx')),'encrypted at rest');
  s.advance(3*60000);
  assert.equal((await s.api('remote/stop',{id:session.id},s.user)).status,200);
  const logs=await (await s.api('logs',undefined,s.user)).json();
  const entry=logs.events.find(event=>event.kind==='remote-session');
  assert.equal(entry.details.mode,'desktop');assert.equal(entry.details.poste,'Poste test');assert.ok(entry.details.minutes>=3);
});
