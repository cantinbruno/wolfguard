import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const page=vm.createContext({window:{}});
vm.runInContext(readFileSync(new URL('../app/js/views/dns-tools.js',import.meta.url),'utf8'),page);
const run=(name,...args)=>JSON.parse(JSON.stringify(page[name](...args)));
const row=(id,fieldType,subDomain,target)=>({id,fieldType,subDomain,target});

test('a template removes only what it replaces and adds only what is missing',()=>{
  const records=[row(1,'A','','213.186.33.5'),row(2,'A','','185.199.108.153'),row(3,'TXT','','"v=spf1 -all"'),row(4,'TXT','','google-site-verification=abc'),row(5,'MX','','1 mx1.mail.ovh.net.'),row(6,'TXT','www','1|parking')];
  const pages=run('dnsPresetPlan','pages',records,'moi.github.io.');
  assert.deepEqual(pages.remove.map(item=>item.id),[1,6]);
  assert.deepEqual(pages.add.map(item=>item.target),['185.199.109.153','185.199.110.153','185.199.111.153','moi.github.io.']);
  const spoof=run('dnsPresetPlan','nospoof',records);
  assert.deepEqual(spoof.remove,[]);
  assert.deepEqual(spoof.add.map(item=>item.target),['v=DMARC1; p=reject']);
});

test('propagation ignores quotes, split text, case and the final dot, and names the late resolver',()=>{
  const records=[row(1,'TXT','','"v=spf1 -all"'),row(2,'CNAME','www','exemple.fr.')];
  const results=[{type:'TXT',subDomain:'',answers:{Cloudflare:['"v=spf1 " "-all"'],Google:['v=spf1 -all']}},{type:'CNAME',subDomain:'www',answers:{Cloudflare:['EXEMPLE.fr.'],Google:null}}];
  assert.deepEqual(run('dnsPropagated',records,results,'exemple.fr'),[{name:'TXT @',late:[]},{name:'CNAME www',late:['Google']}]);
});
