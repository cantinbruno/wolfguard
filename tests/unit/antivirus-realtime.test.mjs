import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,stat} from 'node:fs/promises';
import path from 'node:path';
import {AntivirusManager} from '../../agent/antivirus.mjs';
import {AntivirusStore} from '../../agent/antivirus-store.mjs';

const EICAR='X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
async function fixture(){
  const parent=path.resolve('.cache');await mkdir(parent,{recursive:true});const root=await mkdtemp(path.join(parent,'av-realtime-'));
  const home=path.join(root,'home');await mkdir(path.join(home,'Downloads'),{recursive:true});await mkdir(path.join(home,'Documents'),{recursive:true});
  const store=new AntivirusStore(path.join(root,'quarantine'),{platform:'linux',run:async()=>''});await store.prepare();
  const scanned=[];
  const engine={paths:async()=>({version:'fixture'}),signatures:async()=>({version:'fresh',at:Date.now()}),
    async scan(batch){return batch.map(snapshot=>{scanned.push(path.basename(snapshot.path));return snapshot.bytes.toString().includes('EICAR-STANDARD')?{snapshot,status:'infected',threat:'Win.Test.EICAR_HDB-1'}:{snapshot,status:'clean'};});}};
  const manager=new AntivirusManager({directory:path.join(root,'antivirus'),platform:'linux',home,temporary:path.join(home,'tmp'),engine,store,run:async()=>'',scope:[home]});
  await manager.load();manager.enabled=true;
  return {root,home,manager,store,scanned,async close(){manager.stopRealtime();await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}};
}
test('files that appear in the risky folders are scanned at once and a threat is isolated',async()=>{
  const f=await fixture();try{
    const downloads=path.join(f.home,'Downloads'),bad=path.join(downloads,'invoice.txt'),good=path.join(downloads,'notes.txt');
    await writeFile(bad,EICAR);await writeFile(good,'harmless text');
    f.manager.queueHot(bad);f.manager.queueHot(good);f.manager.queueHot(path.join(downloads,'movie.crdownload'));
    await f.manager.flushHot();
    assert.deepEqual(f.scanned.sort(),['invoice.txt','notes.txt'],'a partial download is not scanned');
    await assert.rejects(stat(bad),{code:'ENOENT'});assert.equal(await readFile(good,'utf8'),'harmless text');
    const rows=await f.store.list();assert.equal(rows.length,1);assert.equal(rows[0].status,'quarantined');assert.match(rows[0].threat,/EICAR/);
    assert.ok([...f.manager.events.values()].some(event=>/quarantaine/i.test(event.title)));
    f.manager.queueHot(good);await f.manager.flushHot();assert.equal(f.scanned.length,2,'an unchanged clean file is not scanned again');
  }finally{await f.close();}
});
test('nothing is scanned while the surveillance is suspended, and only watched folders count',async()=>{
  const f=await fixture();try{
    const file=path.join(f.home,'Downloads','a.txt');await writeFile(file,'x');
    f.manager.enabled=false;f.manager.queueHot(file);await f.manager.flushHot();assert.equal(f.scanned.length,0);
    assert.ok(f.manager.hotZones().every(zone=>zone.startsWith(f.home)));
    assert.ok(f.manager.hotZones().some(zone=>zone.endsWith('Downloads')));
  }finally{await f.close();}
});
test('the EICAR self-test proves detection and leaves no file behind',async()=>{
  const f=await fixture();try{
    const result=await f.manager.selfTest();
    assert.equal(result.ok,true);assert.match(result.message,/Test réussi/);
    const left=await Promise.all(['Downloads','Documents'].map(async dir=>(await import('node:fs/promises')).readdir(path.join(f.home,dir))));
    assert.deepEqual(left.flat(),[],'the test file was isolated, nothing else was written');
    f.manager.enabled=false;assert.equal((await f.manager.selfTest()).ok,false);
  }finally{await f.close();}
});
test('the quick scan covers the risky folders only, newest first',async()=>{
  const f=await fixture();try{
    await writeFile(path.join(f.home,'Downloads','one.txt'),'1');await writeFile(path.join(f.home,'Documents','two.txt'),EICAR);await mkdir(path.join(f.home,'elsewhere'));await writeFile(path.join(f.home,'elsewhere','three.txt'),'3');
    const result=await f.manager.quickScan();
    assert.equal(result.ok,true);assert.match(result.message,/2 fichier\(s\) analysé\(s\), 1 menace/);
    assert.ok(!f.scanned.includes('three.txt'));
  }finally{await f.close();}
});
test('noise is ignored, programs come first and a file that keeps changing is not rescanned in a loop',async()=>{
  const f=await fixture();try{
    const dir=path.join(f.home,'Documents');
    for(const name of ['app.log','trace.etl','notes.txt','setup.exe']){await writeFile(path.join(dir,name),'x '+name);f.manager.queueHot(path.join(dir,name));}
    f.manager.queueHot(path.join(dir,'cache','x.bin'));f.manager.queueHot(path.join(dir,'node_modules','y.js'));
    await f.manager.flushHot();
    assert.deepEqual(f.scanned,['setup.exe','notes.txt'],'logs, traces and cache folders are skipped; the program is scanned before the text');
    const busy=path.join(dir,'busy.txt');await writeFile(busy,'busy');
    for(let i=0;i<20;i++)f.manager.queueHot(busy);
    assert.equal(f.manager.hot.has(busy),true);f.manager.hot.delete(busy);
    f.manager.queueHot(busy);assert.equal(f.manager.hot.has(busy),false,'after a burst of changes the file waits until it is quiet');
  }finally{await f.close();}
});
test('a file restored from quarantine is allowed on this poste and never isolated again',async()=>{
  const f=await fixture();try{
    const file=path.join(f.home,'Downloads','legit-tool.txt');await writeFile(file,EICAR);
    f.manager.queueHot(file);await f.manager.flushHot();await assert.rejects(stat(file),{code:'ENOENT'});
    const [record]=await f.store.list();assert.equal(record.status,'quarantined');
    await mkdir(f.manager.directory,{recursive:true});
    const restored=await f.manager.execute('av-restore:'+record.id);assert.equal(restored.ok,true);
    assert.equal((await readFile(file,'utf8')).startsWith('X5O!'),true,'the file is back');
    const before=f.scanned.length;
    f.manager.queueHot(file);await f.manager.flushHot();
    assert.equal((await readFile(file,'utf8')).startsWith('X5O!'),true,'still there after the next scan');
    assert.equal((await f.store.list()).filter(row=>row.status==='quarantined').length,0,'not isolated again');
    // the allowance survives a restart
    f.manager.allowed.clear();await f.manager.loadAllowed();assert.equal(f.manager.allowed.size,1);
  }finally{await f.close();}
});
test('unmoved potentially-unwanted detections are forgotten without touching the file; others are kept',async()=>{
  const f=await fixture();try{
    const file=path.join(f.home,'Documents','tool.exe');await writeFile(file,'ordinary program');
    const rows=[{id:'a'.repeat(32),status:'detected',threat:'PUA.Win.Packer.MingwGcc-3'},{id:'b'.repeat(32),status:'quarantined',threat:'PUA.Win.Trojan.Xored-1'},{id:'c'.repeat(32),status:'detected',threat:'Win.Test.EICAR_HDB-1'}],removed=[];
    f.manager.store={list:async()=>rows,remove:async id=>removed.push(id)};
    await f.manager.forgetUnwantedDetections();
    assert.deepEqual(removed,['a'.repeat(32)]);assert.equal(await readFile(file,'utf8'),'ordinary program');
  }finally{await f.close();}
});
