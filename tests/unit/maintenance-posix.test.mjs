import test from 'node:test';
import assert from 'node:assert/strict';
import {runPosixTool} from '../../agent/maintenance-posix.mjs';

const outputs={
  'systemctl list-units':'ssh.service loaded active running OpenBSD Secure Shell\ngetty@tty1.service loaded active running Getty\ncron.service loaded inactive dead Cron\n',
  'systemctl list-unit-files':'ssh.service enabled enabled\ncron.service disabled enabled\n',
  'ps -axo':'    1  1000 00:00:05 /sbin/init\n  420 204800 01:02:03 /usr/bin/firefox\n  421  1024 1-00:00:00 sshd\n',
  'journalctl -p':JSON.stringify({__REALTIME_TIMESTAMP:'1765200000000000',PRIORITY:'3',SYSLOG_IDENTIFIER:'kernel',MESSAGE:'disk error'})+'\n',
  'apt list':'Listing...\nopenssl/stable 3.0.15 amd64 [upgradable from: 3.0.11]\n',
  'getent group sudo':'sudo:x:27:alice,bob\n',
  'launchctl list':'PID\tStatus\tLabel\n123\t0\tcom.apple.sshd\n-\t0\tcom.example.idle\n',
  'dscl .':'GroupMembership: root alice\n'
};
const calls=[];
const run=async(file,args)=>{calls.push([file.split('/').pop(),...args].join(' '));const key=Object.keys(outputs).find(prefix=>calls.at(-1).startsWith(prefix));if(key)return outputs[key];const error=new Error('missing');error.code=calls.at(-1).startsWith('getent')?2:'ENOENT';throw error;};

test('Linux lists read systemd, ps, journald, apt and the sudo group with the Windows column names',async()=>{
  const services=(await runPosixTool({name:'tool-services'},{platform:'linux',run})).rows;
  assert.deepEqual(services[0],{name:'ssh',label:'ssh',state:'Running',start:'Auto'});
  assert.equal(services[1].name,'','a template unit gets no action');assert.equal(services[2].state,'Stopped');
  const processes=(await runPosixTool({name:'tool-processes'},{platform:'linux',run})).rows;
  assert.deepEqual(processes[0],{pid:420,name:'firefox',memory:204800*1024,cpu:3723});assert.equal(processes.find(row=>row.pid===421).cpu,86400);assert.ok(!processes.some(row=>row.pid===1));
  const events=(await runPosixTool({name:'tool-events',arg:'System'},{platform:'linux',run})).rows;
  assert.equal(events[0].level,'Erreur');assert.equal(events[0].source,'kernel');
  assert.deepEqual((await runPosixTool({name:'tool-updates'},{platform:'linux',run})).rows,[{name:'openssl',version:'3.0.11',available:'3.0.15',source:'apt'}]);
  assert.deepEqual((await runPosixTool({name:'tool-admins'},{platform:'linux',run})).rows.map(row=>row.name),['alice','bob']);
});

test('macOS lists read launchctl and the admin group',async()=>{
  const services=(await runPosixTool({name:'tool-services'},{platform:'darwin',run})).rows;
  assert.deepEqual(services.map(row=>row.state),['Running','Stopped']);
  assert.deepEqual((await runPosixTool({name:'tool-admins'},{platform:'darwin',run})).rows.map(row=>row.name),['root','alice']);
});

test('changes need root, never stop the agent or init, and Windows-only actions are refused',async()=>{
  const killed=[];const kill=(pid,signal)=>killed.push([pid,signal]);
  assert.equal((await runPosixTool({name:'svc-restart',arg:'ssh'},{platform:'linux',run,root:false})).code,'ADMIN_REQUIRED');
  calls.length=0;assert.equal((await runPosixTool({name:'svc-restart',arg:'ssh'},{platform:'linux',run,root:true})).ok,false,'systemctl restart has no fake output');
  assert.equal(calls[0],'systemctl restart ssh.service');
  assert.equal((await runPosixTool({name:'proc-kill',arg:'1'},{platform:'linux',run,root:true,kill})).code,'PROTECTED_PROCESS');
  assert.equal((await runPosixTool({name:'proc-kill',arg:'77'},{platform:'linux',run,root:true,kill,self:[77]})).code,'PROTECTED_PROCESS');
  assert.equal((await runPosixTool({name:'proc-kill',arg:'420'},{platform:'linux',run,root:true,kill,self:[77]})).ok,true);
  assert.deepEqual(killed,[[420,'SIGTERM']]);
  assert.equal((await runPosixTool({name:'winget-upgrade',arg:'x'},{platform:'linux',run,root:true})).code,'UNSUPPORTED');
  assert.equal((await runPosixTool({name:'svc-stop',arg:'bad;name'},{platform:'linux',run,root:true})).ok,false);
});
