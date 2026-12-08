// Type check (TypeScript in JavaScript mode) of the pure modules: specifications shared by the server, the agent
// and the browser, rights and scoring. Nothing is installed: npx fetches the free compiler on first use.
// Usage: node scripts/check-types.mjs   (npm run check:types)
import {spawnSync} from 'node:child_process';
import {readdirSync} from 'node:fs';

const files=[
  ...readdirSync('server/lib/wolfguard').filter(name=>name.endsWith('-spec.mjs')).map(name=>'server/lib/wolfguard/'+name),
  'server/lib/wolfguard/permissions.mjs',
  'app/js/data/compliance.js',
  'app/js/data/text-inspect.js',
  'app/js/data/shell-highlight.js'
];
const result=spawnSync('npx',['-y','-p','typescript@5','tsc','--allowJs','--checkJs','--noEmit','--skipLibCheck','--target','es2023','--module','esnext','--moduleResolution','bundler','--lib','es2023,dom',...files],{stdio:'inherit',shell:process.platform==='win32'});
process.exit(result.status??1);
