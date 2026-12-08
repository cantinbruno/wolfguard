// Lists the server's SQL queries that read a whole table, on an in-memory copy of the D1 schema (node:sqlite).
// Usage: node scripts/query-plans.mjs   — a table scan is fine on small tables (users, postes), costly on the big ones.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));
const migrations=root+'server/drizzle/';
export function tableScans(){
  const db=new DatabaseSync(':memory:'),seen=new Set(),found=[];
  for(const file of readdirSync(migrations).filter(name=>/^\d{4}_.*\.sql$/.test(name)).sort())db.exec(readFileSync(migrations+file,'utf8').replace(/--> statement-breakpoint/g,''));
  const dir=root+'server/lib/wolfguard/';
  for(const file of readdirSync(dir).filter(name=>name.endsWith('.mjs'))){
    for(const match of readFileSync(dir+file,'utf8').matchAll(/prepare\(\s*(['`"])([\s\S]*?)\1/g)){
      const sql=match[2].replace(/\$\{[^}]*\}/g,'1').replace(/\s+/g,' ').trim();
      if(!/^(SELECT|UPDATE|DELETE)/i.test(sql)||seen.has(sql))continue;seen.add(sql);
      let plan;try{plan=db.prepare('EXPLAIN QUERY PLAN '+sql).all().map(row=>row.detail);}catch{continue;}
      const scans=plan.filter(step=>/^SCAN /.test(step)&&!/USING (COVERING )?INDEX|CONSTANT|SUBQUERY|CTE|json_each/.test(step));
      if(scans.length)found.push({file,scans,sql});
    }
  }
  return found;
}
if(process.argv[1]===fileURLToPath(import.meta.url))for(const row of tableScans())console.log(row.file+' · '+row.scans.join(' ; ')+'\n  '+row.sql.slice(0,200));
