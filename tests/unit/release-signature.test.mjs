import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {verifyRelease} from '../../agent/release-key.mjs';

const published=JSON.parse(readFileSync(new URL('../../app/downloads/agent-release.json',import.meta.url),'utf8'));

test('the published agent release carries a valid signature of the owner key',()=>{
  assert.equal(verifyRelease(published),published);
});

test('a release with a replaced file, version or signature is refused',()=>{
  const name=Object.keys(published.files)[0];
  assert.throws(()=>verifyRelease({...published,files:{...published.files,[name]:'0'.repeat(64)}}),/Signature de la mise à jour invalide/);
  assert.throws(()=>verifyRelease({...published,version:'f'.repeat(64)}),/Signature de la mise à jour invalide/);
  assert.throws(()=>verifyRelease({...published,signature:undefined}),/non signée/);
});
