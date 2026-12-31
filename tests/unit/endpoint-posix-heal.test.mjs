import {test} from 'node:test';
import assert from 'node:assert/strict';
import {refreshClamSignatures,sshPorts} from '../../agent/endpoint-posix.mjs';

const recorder=(answers={})=>{const calls=[];return {calls,run:async(file,args)=>{calls.push(file+' '+args.join(' '));const key=file+' '+args.join(' ');if(key in answers){const value=answers[key];if(value instanceof Error)throw value;return value;}return '';}};};

test('stale ClamAV signatures are refreshed once, then left alone for two hours',async()=>{
  let clock=Date.parse('2026-11-30T12:00:00Z');
  const {calls,run}=recorder({'/usr/bin/clamdscan --version':'ClamAV 1.0.7/27000/Mon Jan 01 00:00:00 2024'});
  assert.equal(await refreshClamSignatures({run,now:()=>clock}),true);
  assert.deepEqual(calls.slice(1),['/usr/bin/systemctl stop clamav-freshclam.service','/usr/bin/freshclam --quiet','/usr/bin/systemctl start clamav-freshclam.service','/usr/bin/systemctl reload-or-restart clamav-daemon.service']);
  const before=calls.length;
  clock+=3600000;
  assert.equal(await refreshClamSignatures({run,now:()=>clock}),false,'not again within two hours');
  assert.equal(calls.length,before);
});

test('recent signatures and a missing ClamAV trigger nothing',async()=>{
  const now=Date.parse('2026-11-30T12:00:00Z');
  const fresh=recorder({'/usr/bin/clamdscan --version':'ClamAV 1.0.7/27999/'+new Date(now-3600000).toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) ([\d:]+) GMT$/,'$1 $3 $2 $5 $4')});
  // Daily rhythm: the signatures were built an hour ago, nothing to do.
  assert.equal(await refreshClamSignatures({run:fresh.run,now:()=>now+3*3600000}),false);
  assert.equal(fresh.calls.some(call=>call.includes('freshclam')),false);
  const missing=recorder({'/usr/bin/clamdscan --version':new Error('absent')});
  assert.equal(await refreshClamSignatures({run:missing.run,now:()=>now+10*3600000}),false);
  assert.equal(missing.calls.length,1);
});

test('the ports sshd listens on are read so a firewall never cuts the administrator off',async()=>{
  const {run}=recorder({'/usr/sbin/sshd -T':'port 22\nport 2222\naddressfamily any\nlistenaddress 0.0.0.0:22\n'});
  assert.deepEqual(await sshPorts({run}),[22,2222]);
  assert.deepEqual(await sshPorts({run:recorder({'/usr/sbin/sshd -T':new Error('no')}).run}),[]);
});
