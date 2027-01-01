import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';

// Automatic watch of what an attacker changes on a Windows poste: response.ps1 reads the current state, this module
// compares it with the previous one and reports only what is new. Nothing is changed on the poste.
const KINDS={
  tasks:{title:'Tâche planifiée suspecte',severity:'high',first:true,detail:row=>row.why+'. Commande : '+row.detail},
  scripts:{title:'Commande PowerShell suspecte',severity:'high',first:true,detail:row=>row.why+'. Le contenu du script reste sur le poste (journal PowerShell, événement 4104).'},
  exclusions:{title:'Exclusion ajoutée à Microsoft Defender',severity:'high',detail:()=>'Ce qui est exclu n’est plus analysé par Defender. Retire cette exclusion si tu ne l’as pas ajoutée.'},
  roots:{title:'Nouveau certificat racine',severity:'high',detail:row=>'Ce certificat peut permettre de lire le trafic chiffré du poste. Empreinte : '+row.id},
  network:{title:'DNS ou proxy modifié',severity:'medium',detail:()=>'Ce réglage décide où part la navigation du poste. Vérifie qu’il vient de toi.'}
};
const text=(value,max)=>String(value??'').slice(0,max);
// previous: {kind:[ids]} or null on the first run. Returns the new state and the events to report.
export function compareWatch(previous,current,now=Date.now()){
  const state={...(previous||{})},events=[];
  for(const [kind,rule] of Object.entries(KINDS)){
    // A list the poste could not read is absent: the last known one is kept.
    if(!Array.isArray(current?.[kind]))continue;
    const rows=current[kind].filter(row=>row&&typeof row.id==='string'&&row.id),known=previous?.[kind]?new Set(previous[kind]):null;
    for(const row of rows){
      // What was already there on the first run is the reference, except what is suspicious by itself.
      if(known?known.has(row.id):!rule.first)continue;
      const at=Date.parse(row.at);
      events.push({id:createHash('sha256').update('watch:'+kind+':'+row.id+':'+(kind==='scripts'?'':now)).digest('hex'),occurredAt:Number.isFinite(at)&&at<=now?at:now,provider:'WolfGuard · surveillance système',title:rule.title,detail:text(rule.detail(row),1500),resource:text(row.name,500),status:'alert',severity:rule.severity});
    }
    // Script records are numbered: the ones seen must stay known after they leave the observed window.
    state[kind]=kind==='scripts'?[...new Set([...(previous?.scripts||[]),...rows.map(row=>row.id)])].slice(-500):rows.map(row=>row.id).slice(0,1000);
  }
  return {state,events:events.slice(0,20)};
}
export class SystemWatch{
  constructor({file,collect,every=600000}){this.file=file;this.collect=collect;this.every=every;this.at=0;}
  async events({signal}={}){
    if(Date.now()-this.at<this.every)return [];
    this.at=Date.now();
    let previous=null;try{previous=JSON.parse(await readFile(this.file,'utf8'));}catch{}
    const {state,events}=compareWatch(previous,await this.collect({signal}));
    await writeFile(this.file,JSON.stringify(state),{mode:0o600});
    return events;
  }
}
