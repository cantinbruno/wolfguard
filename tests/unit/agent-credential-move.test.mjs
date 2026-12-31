import {test} from 'node:test';
import assert from 'node:assert/strict';
import {API,LEGACY_APIS,currentCredential} from '../../agent/agent.mjs';

const token='a'.repeat(64),id='b'.repeat(32);
const memory=initial=>({value:initial,saved:[],async load(){return this.value;},async save(credential){this.saved.push(credential);this.value=credential;}});

test('an agent paired on the former host keeps its pairing: the credential is moved to the new API once', async()=>{
  assert.equal(LEGACY_APIS.length,1);assert.notEqual(LEGACY_APIS[0],API);
  const store=memory({api:LEGACY_APIS[0],id,token,name:'Poste'});
  const moved=await currentCredential(store);
  assert.deepEqual(moved,{api:API,id,token,name:'Poste'},'same identity and token, new origin');
  assert.equal(store.saved.length,1);
  await currentCredential(store);assert.equal(store.saved.length,1,'already moved: nothing is written again');
});

test('a current credential, a missing one, an unknown host or a malformed token are never rewritten', async()=>{
  const current=memory({api:API,id,token});assert.equal((await currentCredential(current)).api,API);assert.equal(current.saved.length,0);
  const none=memory(null);assert.equal(await currentCredential(none),null);assert.equal(none.saved.length,0);
  const foreign=memory({api:'https://elsewhere.example',id,token});assert.equal((await currentCredential(foreign)).api,'https://elsewhere.example');assert.equal(foreign.saved.length,0);
  const broken=memory({api:LEGACY_APIS[0],id,token:'short'});assert.equal((await currentCredential(broken)).api,LEGACY_APIS[0],'left as is, the existing validation rejects it');assert.equal(broken.saved.length,0);
  // A relay or loopback client is never silently moved.
  const loopback=memory({api:LEGACY_APIS[0],id,token});assert.equal((await currentCredential(loopback,'http://127.0.0.1:9')).api,LEGACY_APIS[0]);assert.equal(loopback.saved.length,0);
});
