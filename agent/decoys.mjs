// Decoy files for ransomware: a program encrypting the user's documents rewrites or renames these too.
// They hold random bytes nobody has a reason to open; any change is reported, then the decoy is planted again.
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import path from 'node:path';
import {randomBytes,createHash} from 'node:crypto';

export const DECOY_NAMES=['0-Comptabilite.xlsx','0-Contrats.docx','0-Photos-famille.jpg'];
const digest=data=>createHash('sha256').update(data).digest('hex');

async function save(listFile,list){
  const temporary=listFile+'.'+randomBytes(4).toString('hex');
  await writeFile(temporary,JSON.stringify(list),{mode:0o600});
  // Windows lets an indexer or an antivirus hold a file for a moment: EPERM/EBUSY on the rename is retried, not fatal.
  for(let attempt=0;;attempt++){
    try{await rename(temporary,listFile);return;}
    catch(error){if(attempt>=6||!['EPERM','EBUSY','EACCES'].includes(error.code))throw error;await new Promise(resolve=>setTimeout(resolve,40*(attempt+1)));}
  }
}

// Returns the decoys found changed or missing since the last check, and keeps every decoy in place.
// The new fingerprints are saved as "pending" before the files are rewritten: if the agent stops in between
// (an update restarts it), the next check recognises its own unfinished planting instead of raising an alert.
// A change is reported only when it is still there at a later check (confirmMs apart): an agent stopped halfway through
// an update leaves files and list out of step for a moment, and that must never read as ransomware.
export async function checkDecoys({folder,listFile,now=Date.now(),confirmMs=10000}){
  let known={};
  try{known=JSON.parse(await readFile(listFile,'utf8'));}catch{}
  const pending=known.pending||{},suspect=known.suspect||{};
  await mkdir(folder,{recursive:true});
  const changed=[],next={},plan={},doubt={};
  for(const name of DECOY_NAMES){
    const file=path.join(folder,name);
    let current=null;
    try{current=digest(await readFile(file));}catch{}
    if(known[name]&&(current===known[name]||current===pending[name])){next[name]=current;continue;}
    if(known[name]){
      next[name]=known[name];
      if(!suspect[name]||now-suspect[name]<confirmMs){doubt[name]=suspect[name]||now;continue;}
      changed.push(file);
    }
    plan[name]=randomBytes(4096);
  }
  const names=Object.keys(plan);
  if(names.length){
    await save(listFile,{...next,suspect:doubt,pending:Object.fromEntries(names.map(name=>[name,digest(plan[name])]))});
    for(const name of names){await writeFile(path.join(folder,name),plan[name]);next[name]=digest(plan[name]);}
  }
  await save(listFile,Object.keys(doubt).length?{...next,suspect:doubt}:next);
  return changed;
}
