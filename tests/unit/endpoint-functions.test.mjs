import test from 'node:test';
import assert from 'node:assert/strict';
import {endpointPolicy,ENDPOINT_FIXES} from '../../server/lib/wolfguard/endpoint-spec.mjs';

test('per-poste functions: on by default, off only when asked',()=>{
  const base={mode:'protect',realtime:true,firewall:true};
  assert.equal(endpointPolicy(base).engine,true);
  assert.equal(endpointPolicy({...base,engine:false,firewall:false}).engine,false);
  assert.ok(ENDPOINT_FIXES.includes('fix-firewall-off')&&ENDPOINT_FIXES.includes('fix-firewall-on'));
});
