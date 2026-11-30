import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import path from 'node:path';

// The Linux and macOS installer copies a fixed list of files next to the agent. A module imported by the agent but
// missing from that list makes the service crash at start (ERR_MODULE_NOT_FOUND) and the poste never reports.
const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const installer=read('agent/install-service.mjs');
const list=name=>new Set([...new RegExp('const '+name+'=\\[([^\\]]*)\\]').exec(installer)[1].matchAll(/'([^']+)'/g)].map(match=>match[1]));

test('the installed Linux and macOS agent carries every module and asset the agent loads',()=>{
  const FILES=list('FILES'),SPECS=list('SPECS'),missing=new Set(),seen=new Set();
  const visit=file=>{
    if(seen.has(file)||!file.endsWith('.mjs')||!existsSync(new URL('../'+file,import.meta.url)))return;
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
  const {copyReplacing}=await import('../agent/install-service.mjs');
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
