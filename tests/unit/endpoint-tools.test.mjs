import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setup} from './endpoint-fixture.mjs';
import {endpointTool,toolRows} from '../../server/lib/wolfguard/endpoint-spec.mjs';
import {executeEndpointAction,toolMessage} from '../../agent/endpoint.mjs';

const snapshot=now=>({collectedAt:now,platform:'win32',provider:'Microsoft Defender',supported:true,canEnforce:true,antivirus:'enabled',realtime:'enabled',firewall:'enabled',signatures:'enabled',activeThreats:0,events:[]});

test('a maintenance tool takes only the argument its pattern allows',()=>{
  assert.deepEqual(endpointTool('svc-stop:Spooler'),{name:'svc-stop',arg:'Spooler'});
  assert.deepEqual(endpointTool('tool-services'),{name:'tool-services',arg:''});
  assert.deepEqual(endpointTool('winget-upgrade:Microsoft.VCRedist.2015+.x64'),{name:'winget-upgrade',arg:'Microsoft.VCRedist.2015+.x64'});
  for(const bad of ['svc-stop','svc-stop:a b','svc-stop:x;calc','tool-services:x','proc-kill:0','proc-kill:-1','winget-install:-h','tool-events:Security','toString','__proto__:x',42])assert.equal(endpointTool(bad),null,String(bad));
  const rows=toolRows([{name:'a'.repeat(400),pid:3,ok:true,'bad key':1,nested:{x:1}},null,[1]]);
  assert.equal(rows.length,1);assert.equal(rows[0].name.length,300);assert.equal(rows[0].pid,3);assert.equal(rows[0].ok,true);assert.equal(rows[0]['bad key'],undefined);assert.equal(rows[0].nested,'[object Object]');
  assert.match(toolMessage('windows-update',{ok:true,code:'DONE',detail:'REBOOT'}),/Redémarrage nécessaire/);
  assert.match(toolMessage('proc-kill',{ok:false,detail:'PROTECTED_PROCESS'}),/n’est pas arrêté/);
});

test('the agent runs a fixed script branch with the argument as one value, and diagnoses itself',async()=>{
  const calls=[],run=async(file,args)=>{calls.push(args);return JSON.stringify({ok:true,code:'DONE',detail:'',rows:[{name:'Spooler',state:'Stopped'}]});};
  const done=await executeEndpointAction('svc-stop:Spooler',undefined,{platform:'win32',run});
  assert.equal(done.ok,true);assert.equal(done.message,'Service arrêté.');assert.equal(done.rows.length,1);
  assert.deepEqual(calls[0].slice(-6),['-Operation','tool','-Tool','svc-stop','-Arg','Spooler']);
  assert.equal((await executeEndpointAction('winget-upgrade:Mozilla.Firefox',undefined,{platform:'linux',run})).code,'UNSUPPORTED','Windows only');
  const diagnosis=await executeEndpointAction('tool-diagnose',undefined,{platform:'linux',run,antivirus:{state:{installed:true},enabled:true}});
  assert.equal(diagnosis.ok,true);assert.ok(diagnosis.rows.some(row=>row.check==='Disque système'));
});

test('a manager asks a poste for its services, then reads the table',async()=>{
  const s=await setup();try{
    await s.initialize();const owner=await s.login('owner@example.test','09876543');
    const agentAPI=(route,data,agent)=>s.api('agent/'+route,data,null,{Authorization:'Agent '+agent.token});
    const ticket=await(await s.api('agents/pair',{},owner.token)).json();
    const agent=await(await s.api('agent/enroll',{code:ticket.code,name:'Poste outils',platform:'win32'})).json();
    await agentAPI('poll',{capabilities:['endpoint-protection-v1']},agent);
    assert.equal((await s.api('edr/command',{agentId:agent.id,action:'tool-services'},owner.token)).status,409,'an old agent is asked to update');
    await agentAPI('poll',{capabilities:['endpoint-protection-v1','endpoint-tools-v1']},agent);
    assert.equal((await s.api('edr/command',{agentId:agent.id,action:'svc-stop:x;calc'},owner.token)).status,400);
    const sent=await(await s.api('edr/command',{agentId:agent.id,action:'tool-services'},owner.token)).json();
    assert.equal((await(await s.api('edr/command-result?id='+sent.id,undefined,owner.token)).json()).status,'queued');
    const report=await(await agentAPI('edr/report',snapshot(s.clock()),agent)).json();
    assert.equal(report.command.action,'tool-services');
    assert.equal((await agentAPI('edr/result',{...report.command,ok:true,message:'Services lus.',rows:[{name:'SECRET-SERVICE',state:'Running'}]},agent)).status,200);
    const read=await(await s.api('edr/command-result?id='+sent.id,undefined,owner.token)).json();
    assert.equal(read.status,'completed');assert.equal(read.result.rows[0].name,'SECRET-SERVICE');
    const listed=(await(await s.api('edr/events?agentId='+agent.id,undefined,owner.token)).json()).commands.find(row=>row.id===sent.id);
    assert.equal(listed.result.rows,undefined,'the history carries only the row count');assert.equal(listed.result.rowCount,1);
    assert.ok(!JSON.stringify(s.env.DB.db.prepare('SELECT * FROM endpoint_commands').all()).includes('SECRET-SERVICE'),'encrypted at rest');
    assert.equal((await s.api('edr/command-result?id='+sent.id)).status,401);
  }finally{s.env.DB.db.close();}
});
