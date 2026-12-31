import test from 'node:test';
import assert from 'node:assert/strict';
import {setup} from './endpoint-fixture.mjs';
import {importWorkspaceMaterial,openWithKey} from '../../browser/crypto.js';

test('a daily copy is kept and an administrator opens it with the same key as the live workspace',async()=>{
  const s=await setup();assert.equal((await s.initialize()).status,200);
  const owner=await s.login('owner@example.test','09876543');
  assert.equal((await s.api('vault',undefined,owner.token)).status,200);
  const days=await (await s.api('restore',undefined,owner.token)).json();
  assert.equal(days.days.length,1);assert.equal(days.days[0],new Date(s.clock()).toISOString().slice(0,10));
  const {key,salt}=await importWorkspaceMaterial((await (await s.api('me?workspace=1',undefined,owner.token)).json()).workspace);
  const copy=await (await s.api('restore?day='+days.days[0],undefined,owner.token)).json();
  const opened=await openWithKey(copy,key,salt);
  assert.ok(opened.payload.items.some(item=>item.id==='private-note'&&item.title==='Shared'));
  assert.equal((await s.api('restore?day=../x',undefined,owner.token)).status,400);
  assert.equal((await s.api('restore?day=2000-01-01',undefined,owner.token)).status,404);
  // Only seven days are kept.
  let token=owner.token;
  for(let day=1;day<=8;day++){s.advance(86400000);token=(await s.login('owner@example.test','09876543')).token;await s.api('vault',undefined,token);}
  assert.equal((await (await s.api('restore',undefined,token)).json()).days.length,7);
  const member=await s.createMember('member@example.test','12345678',token);assert.ok(member);
  const login=await s.login('member@example.test','12345678');
  assert.equal((await s.api('restore',undefined,login.token)).status,403);
});

test('a script error from a browser is written to the journal, trimmed',async()=>{
  const s=await setup();assert.equal((await s.initialize()).status,200);
  const owner=await s.login('owner@example.test','09876543');
  assert.equal((await s.api('client-error',{message:'x'.repeat(1000),where:'app.js:12',page:'vault'},owner.token)).status,200);
  const events=(await (await s.api('logs',undefined,owner.token)).json()).events;
  const entry=events.find(event=>event.kind==='client-error');
  assert.equal(entry.details.message.length,300);assert.equal(entry.details.where,'app.js:12');assert.equal(entry.level,'error');
});
