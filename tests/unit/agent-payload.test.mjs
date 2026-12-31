import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import path from 'node:path';

// The Linux and macOS installer copies a fixed list of files next to the agent. A module imported by the agent but
// missing from that list makes the service crash at start (ERR_MODULE_NOT_FOUND) and the poste never reports.
const read=file=>readFileSync(new URL('../../'+file,import.meta.url),'utf8');
const installer=read('agent/install-service.mjs');
const list=name=>new Set([...new RegExp('const '+name+'=\\[([^\\]]*)\\]').exec(installer)[1].matchAll(/'([^']+)'/g)].map(match=>match[1]));

test('the installed Linux and macOS agent carries every module and asset the agent loads',()=>{
  const FILES=list('FILES'),SPECS=list('SPECS'),missing=new Set(),seen=new Set();
  const visit=file=>{
    if(seen.has(file)||!file.endsWith('.mjs')||!existsSync(new URL('../../'+file,import.meta.url)))return;
    seen.add(file);
    const text=read(file);
    const targets=[...text.matchAll(/(?:from\s*|import\s*\(\s*)'(\.{1,2}\/[^'$`]+)'/g)].map(match=>match[1]);
    // Files read at run time (JSON definitions, helpers) are loaded the same way.
    for(const match of text.matchAll(/new URL\('(\.\/[^'$`]+\.(?:json|sh))'/g))targets.push(match[1]);
    for(const relative of targets.filter(item=>/.(?:mjs|json|sh)$/.test(item))){
      const target=path.posix.normalize(path.posix.join(path.posix.dirname(file),relative));
      if(target.startsWith('agent/')){
        if(!FILES.has(target.slice(6)))missing.add(target);
        visit(target);
      }else if(target.startsWith('server/lib/wolfguard/')){
        if(!SPECS.has(target.slice('server/lib/wolfguard/'.length)))missing.add(target);
        visit(target);
      }
    }
  };
  visit('agent/agent.mjs');
  visit('agent/install-service.mjs');
  assert.deepEqual([...missing],[],'files imported by the agent but not copied by the installer');
});

test('reinstalling replaces files by renaming a complete copy, so a running executable never blocks it',async()=>{
  const {copyReplacing}=await import('../../agent/install-service.mjs');
  const {mkdtempSync,writeFileSync,readFileSync,readdirSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const directory=mkdtempSync(path.join(tmpdir(),'wg-copy-'));
  try{
    const source=path.join(directory,'new'),target=path.join(directory,'node');
    writeFileSync(source,'new binary');writeFileSync(target,'old binary');
    await copyReplacing(source,target,0o755);
    assert.equal(readFileSync(target,'utf8'),'new binary');
    assert.deepEqual(readdirSync(directory).sort(),['new','node'],'no staging file is left behind');
    await copyReplacing(source,path.join(directory,'created'));
    assert.equal(readFileSync(path.join(directory,'created'),'utf8'),'new binary','a missing target is created');
  }finally{rmSync(directory,{recursive:true,force:true});}
});

test('old agent versions are pruned: the current and the most recent other one are kept',async()=>{
  const {pruneOldVersions}=await import('../../agent/install-service.mjs');
  const {mkdtempSync,mkdirSync,writeFileSync,existsSync,utimesSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const directory=mkdtempSync(path.join(tmpdir(),'wg-prune-'));
  try{
    const base=path.join(directory,'background-app');mkdirSync(base);
    const names=['1111111111111111','2222222222222222','3333333333333333','4444444444444444','5555555555555555'];
    names.forEach((name,index)=>{mkdirSync(path.join(base,name));writeFileSync(path.join(base,name,'node'),'x');utimesSync(path.join(base,name),new Date(2026,0,index+1),new Date(2026,0,index+1));});
    mkdirSync(path.join(base,'not-a-version'));
    const removed=await pruneOldVersions(directory,'5555555555555555');
    assert.deepEqual(removed.sort(),['1111111111111111','2222222222222222','3333333333333333']);
    assert.equal(existsSync(path.join(base,'5555555555555555')),true,'the current version stays');
    assert.equal(existsSync(path.join(base,'4444444444444444')),true,'the previous one stays: its process may still be running');
    assert.equal(existsSync(path.join(base,'not-a-version')),true,'anything that is not a version folder is left alone');
    assert.deepEqual(await pruneOldVersions(directory,'5555555555555555'),[],'nothing more to remove');
    assert.deepEqual(await pruneOldVersions(path.join(directory,'absent'),'5555555555555555'),[]);
  }finally{rmSync(directory,{recursive:true,force:true});}
});

test('a reinstall stops leftover agent processes of this user and never the service itself',async()=>{
  const {stopStrayAgents}=await import('../../agent/install-service.mjs');
  const {mkdtempSync,mkdirSync,writeFileSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const root=mkdtempSync(path.join(tmpdir(),'wg-proc-'));
  try{
    const home='/home/api/.config/WolfGuardAgent';
    const process_=(pid,argv)=>{mkdirSync(path.join(root,String(pid)));writeFileSync(path.join(root,String(pid),'cmdline'),argv.join('\0')+'\0');};
    process_(100,[home+'/background-app/aaaaaaaaaaaaaaaa/node',home+'/background-app/aaaaaaaaaaaaaaaa/agent/agent.mjs']);
    process_(101,[home+'/background-app/bbbbbbbbbbbbbbbb/node',home+'/background-app/bbbbbbbbbbbbbbbb/agent/agent.mjs']);
    process_(102,['/usr/bin/node','/srv/app/agent/agent.mjs']);
    process_(103,['/usr/sbin/sshd','-D']);
    mkdirSync(path.join(root,'self'));
    const killed=[];
    const stopped=await stopStrayAgents(home,[101],{proc:root,kill:(pid,signal)=>killed.push([pid,signal]),uid:undefined});
    assert.deepEqual(stopped,[100],'only the leftover agent of this installation');
    assert.deepEqual(killed,[[100,'SIGTERM']]);
    assert.deepEqual(await stopStrayAgents(home,[],{proc:path.join(root,'absent'),kill:()=>{throw new Error('nothing to kill');},uid:undefined}),[]);
  }finally{rmSync(root,{recursive:true,force:true});}
});
