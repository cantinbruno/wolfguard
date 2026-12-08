// Decoy files for ransomware: a program encrypting the user's documents rewrites or renames these too.
// They hold random bytes nobody has a reason to open; any change is reported, then the decoy is planted again.
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import path from 'node:path';
import {randomBytes,createHash} from 'node:crypto';

export const DECOY_NAMES=['0-Comptabilite.xlsx','0-Contrats.docx','0-Photos-famille.jpg'];
const digest=data=>createHash('sha256').update(data).digest('hex');

async function plant(file){
  const data=randomBytes(4096);
  await writeFile(file,data);
  return digest(data);
}

// Returns the decoys found changed or missing since the last check, and keeps every decoy in place.
export async function checkDecoys({folder,listFile}){
  let known={};
  try{known=JSON.parse(await readFile(listFile,'utf8'));}catch{}
  await mkdir(folder,{recursive:true});
  const changed=[],next={};
  for(const name of DECOY_NAMES){
    const file=path.join(folder,name);
    let current=null;
    try{current=digest(await readFile(file));}catch{}
    if(known[name]&&current===known[name]){next[name]=current;continue;}
    if(known[name])changed.push(file);
    next[name]=await plant(file);
  }
  const temporary=listFile+'.'+randomBytes(4).toString('hex');
  await writeFile(temporary,JSON.stringify(next),{mode:0o600});await rename(temporary,listFile);
  return changed;
}
