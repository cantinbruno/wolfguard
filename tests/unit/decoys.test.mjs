import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,readdir,readFile} from 'node:fs/promises';
import {randomBytes,createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {checkDecoys,DECOY_NAMES} from '../../agent/decoys.mjs';

test('decoys are planted quietly, then any rewrite, rename or deletion is reported and the decoy comes back',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'wg-decoys-')),folder=path.join(dir,'Documents','WolfGuard - ne pas modifier'),listFile=path.join(dir,'decoys.json');
  try{
    assert.deepEqual(await checkDecoys({folder,listFile}),[]);
    assert.deepEqual((await readdir(folder)).sort(),[...DECOY_NAMES].sort());
    assert.deepEqual(await checkDecoys({folder,listFile}),[],'unchanged decoys raise nothing');
    await writeFile(path.join(folder,DECOY_NAMES[0]),'chiffré');await rm(path.join(folder,DECOY_NAMES[1]));
    assert.deepEqual(await checkDecoys({folder,listFile,now:1000}),[],'first sighting: nothing yet');
    assert.deepEqual(await checkDecoys({folder,listFile,now:1500}),[],'too soon to confirm');
    assert.deepEqual(await checkDecoys({folder,listFile,now:20000}),[path.join(folder,DECOY_NAMES[0]),path.join(folder,DECOY_NAMES[1])],'still changed later: reported');
    assert.deepEqual(await checkDecoys({folder,listFile,now:40000}),[],'planted again after the alert');
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('the antivirus raises a critical event only when several decoys change, and wakes the report',async()=>{
  const {AntivirusManager}=await import('../../agent/antivirus.mjs');const {mkdir}=await import('node:fs/promises');
  const home=await mkdtemp(path.join(tmpdir(),'wg-home-'));
  try{
    await mkdir(path.join(home,'Documents'));
    const manager=new AntivirusManager({decoys:true,platform:'win32',home,directory:path.join(home,'av'),scope:[home],engine:{},store:{},run:async()=>''});
    await mkdir(path.join(home,'av'));manager.enabled=true;let woken=0;manager.wake=()=>woken++;
    manager.decoyConfirmMs=0;await manager.checkDecoys();await writeFile(path.join(manager.decoyFolder(),DECOY_NAMES[2]),'x');await manager.checkDecoys();assert.equal(manager.events.size,0,'first sighting is silent');await manager.checkDecoys();
    const lone=[...manager.events.values()];
    assert.equal(lone.length,1);assert.equal(lone[0].status,'info','one lone decoy is only noted');assert.match(lone[0].resource,/0-Photos-famille\.jpg$/);
    manager.events.clear();
    await writeFile(path.join(manager.decoyFolder(),DECOY_NAMES[0]),'x');await writeFile(path.join(manager.decoyFolder(),DECOY_NAMES[1]),'x');await manager.checkDecoys();await manager.checkDecoys();
    const events=[...manager.events.values()];
    assert.equal(events.length,2);assert.ok(events.every(event=>event.severity==='critical'&&event.status==='alert'),'two decoys at once is an attack');assert.ok(woken>=1);
    assert.equal(new AntivirusManager({platform:'win32',home,directory:path.join(home,'av2')}).decoys,false,'only the real agent plants decoys');
  }finally{await rm(home,{recursive:true,force:true});}
});

test('an agent stopped between replanting the decoys and saving their list raises no false alert',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'wg-decoys-')),folder=path.join(dir,'Documents','WolfGuard - ne pas modifier'),listFile=path.join(dir,'decoys.json');
  try{
    await checkDecoys({folder,listFile});
    const saved=JSON.parse(await readFile(listFile,'utf8')),file=path.join(folder,DECOY_NAMES[0]),fresh=randomBytes(4096);
    // interrupted planting: the intention is saved, the file is new, the list was never finalised
    await writeFile(listFile,JSON.stringify({...saved,pending:{[DECOY_NAMES[0]]:createHash('sha256').update(fresh).digest('hex')}}));await writeFile(file,fresh);
    assert.deepEqual(await checkDecoys({folder,listFile}),[],'its own unfinished planting is not an attack');
    await writeFile(file,'chiffré');
    await checkDecoys({folder,listFile,now:1000});
    assert.deepEqual(await checkDecoys({folder,listFile,now:20000}),[file],'a real rewrite is still reported');
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('a change that fixes itself between two checks is never reported',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'wg-decoys-')),folder=path.join(dir,'Documents','WolfGuard - ne pas modifier'),listFile=path.join(dir,'decoys.json');
  try{
    await checkDecoys({folder,listFile});
    const saved=JSON.parse(await readFile(listFile,'utf8')),file=path.join(folder,DECOY_NAMES[1]),original=await readFile(file);
    await writeFile(file,randomBytes(4096)); // files and list out of step, e.g. an agent stopped halfway through an update
    assert.deepEqual(await checkDecoys({folder,listFile,now:1000}),[]);
    await writeFile(file,original); // back in step before the next check
    assert.deepEqual(await checkDecoys({folder,listFile,now:60000}),[]);
    assert.deepEqual(await checkDecoys({folder,listFile,now:120000}),[],'the doubt was cleared, a later identical state raises nothing');
    assert.equal(JSON.parse(await readFile(listFile,'utf8')).suspect,undefined);
    assert.equal(saved[DECOY_NAMES[1]],JSON.parse(await readFile(listFile,'utf8'))[DECOY_NAMES[1]]);
  }finally{await rm(dir,{recursive:true,force:true});}
});
