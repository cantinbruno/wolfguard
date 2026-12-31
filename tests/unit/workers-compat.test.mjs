import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import path from 'node:path';

// Cloudflare Workers refuse fetch(..., {redirect:'error'}) at runtime ("won't be implemented"): the CERT-FR analysis,
// the reputation lists and the AI chat all failed silently because of it. Redirects are refused by checking the status instead.
test('server code never asks fetch for redirect:"error", which Workers do not implement',()=>{
  const folder=path.resolve('server/lib/wolfguard');
  const offenders=readdirSync(folder).filter(name=>name.endsWith('.mjs')&&/redirect\s*:\s*['"]error['"]/.test(readFileSync(path.join(folder,name),'utf8')));
  assert.deepEqual(offenders,[]);
});
