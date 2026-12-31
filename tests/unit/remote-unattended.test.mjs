import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync,chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {requestRemoteConsent,unattendedAllows,unattendedFile} from '../../agent/remote-native.mjs';

const folder=mkdtempSync(path.join(tmpdir(),'wg-unattended-'));
const policy=content=>{const file=path.join(folder,'unattended-remote.json');writeFileSync(file,content);chmodSync(file,0o600);return file;};
const headless=async()=>null;

test('a server without any screen follows the policy its administrator wrote, for terminal and files only',async()=>{
  try{
    const file=policy('{"version":1,"modes":["terminal","files"]}\n');
    const allow=mode=>unattendedAllows(mode,{file,uid:undefined});
    assert.equal(await allow('terminal'),true);
    assert.equal(await allow('files'),true);
    assert.equal(await allow('desktop'),false,'the desktop is never allowed in advance');
    assert.equal(await requestRemoteConsent({mode:'terminal',platform:'linux',find:headless,run:async()=>{throw new Error('no prompt can be shown');},unattended:allow}),true);
    await assert.rejects(requestRemoteConsent({mode:'desktop',platform:'linux',find:headless,run:async()=>{throw new Error('x');},unattended:allow}));
  }finally{}
});

test('a poste that can show the prompt always shows it, and no policy means a refusal',async()=>{
  const file=policy('{"version":1,"modes":["terminal"]}\n');
  const asked=[];
  const run=async(program,args)=>{asked.push(program);return '';};
  assert.equal(await requestRemoteConsent({mode:'terminal',platform:'linux',find:async name=>name==='zenity'?'/usr/bin/zenity':null,run,unattended:mode=>unattendedAllows(mode,{file,uid:undefined})}),true);
  assert.deepEqual(asked,['/usr/bin/zenity'],'with a screen, the user is asked');
  await assert.rejects(requestRemoteConsent({mode:'terminal',platform:'linux',find:headless,run,unattended:mode=>unattendedAllows(mode,{file:path.join(folder,'absent.json'),uid:undefined})}));
});

test('a policy that is malformed, too permissive or foreign is ignored',async()=>{
  assert.equal(await unattendedAllows('terminal',{file:policy('not json'),uid:undefined}),false);
  assert.equal(await unattendedAllows('terminal',{file:policy('{"version":2,"modes":["terminal"]}'),uid:undefined}),false);
  assert.equal(await unattendedAllows('terminal',{file:policy('{"version":1,"modes":["files"]}'),uid:undefined}),false,'only the listed modes');
  if(process.platform!=='win32'){
    const file=policy('{"version":1,"modes":["terminal"]}');chmodSync(file,0o666);
    assert.equal(await unattendedAllows('terminal',{file,uid:process.getuid()}),false,'a file others can write is refused');
    chmodSync(file,0o600);
    assert.equal(await unattendedAllows('terminal',{file,uid:process.getuid()+1}),false,'a file owned by someone else is refused');
  }
  assert.match(unattendedFile({platform:'linux',env:{},home:'/home/api'}).replaceAll(String.fromCharCode(92),'/'),/\/home\/api\/\.config\/WolfGuardAgent\/unattended-remote\.json$/);
  rmSync(folder,{recursive:true,force:true});
});
