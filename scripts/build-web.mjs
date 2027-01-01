import {execFileSync} from 'node:child_process';
import {cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash, createCipheriv, randomBytes} from 'node:crypto';
import {siteAccessFile} from './private-paths.mjs';
import vm from 'node:vm';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'app');
const output = path.join(root, 'docs');
const updateModule=readFileSync(path.join(root,'agent/update-command.mjs'),'utf8');
writeFileSync(path.join(source,'js/agent-update-command.js'),'// Generated from agent/update-command.mjs.\nconst WolfGuardUpdateCommand = (() => {\n'+updateModule.replace(/^export /gm,'')+'\nreturn Object.freeze({UPDATE_ORIGIN,UPDATE_FILES,validateRelease,updateCommand});\n})();\n');
// One permission model is used by server checks and the browser controls.
writeFileSync(path.join(root,'browser/permissions.js'),readFileSync(path.join(root,'server/lib/wolfguard/permissions.mjs'),'utf8'));
const allowed = new Set(['.exe','.zip','.cmd','.html','.css','.js','.json','.svg','.txt','.md','.wasm','.woff2']);
// A build must preserve the private URL. Never generate a replacement silently.
const entryFile=siteAccessFile;
if(!existsSync(entryFile))throw new Error('Clé du lien privé absente. Restaurer site-access.json dans la configuration privée de WolfGuard avant de publier.');
const entryKey=JSON.parse(readFileSync(entryFile,'utf8')).key;
if(!/^[a-f0-9]{64}$/.test(entryKey||''))throw new Error('Clé du lien privé invalide.');
const digest=createHash('sha256');
function verify(directory) {
  for (const entry of readdirSync(directory, {withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
    const filename = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Lien symbolique interdit dans les sources du site.');
    if (entry.isDirectory()) verify(filename);
    else {
      if (!allowed.has(path.extname(entry.name).toLowerCase())) throw new Error('Fichier non publiable : ' + path.relative(source, filename));
      if(path.extname(entry.name).toLowerCase()==='.cmd'&&filename!==path.join(source,'downloads','WolfGuard-Agent-Uninstall.cmd'))throw new Error('Désinstalleur non autorisé.');
      if(path.extname(entry.name).toLowerCase()==='.zip'&&!['Windows','Linux','macOS'].some(platform=>filename===path.join(source,'downloads','WolfGuard-Agent-'+platform+'.zip')))throw new Error('Archive non autorisée dans le site.');
      if(path.extname(entry.name).toLowerCase()==='.exe'&&filename!==path.join(source,'downloads','WolfGuard-Agent-Windows.exe'))throw new Error('Exécutable non autorisé dans le site.');
      digest.update(path.relative(root,filename)); digest.update(readFileSync(filename));
    }
  }
}
execFileSync('python',[path.join(root,'scripts/package-agent.py')],{cwd:root,stdio:'inherit'});
const uninstall=readFileSync(path.join(root,'agent/Uninstaller.ps1'),'utf8').replace(/\r\n/g,'\n');
writeFileSync(path.join(source,'downloads','WolfGuard-Agent-Uninstall.cmd'),'@echo off\r\npowershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -EncodedCommand '+Buffer.from(uninstall,'utf16le').toString('base64')+'\r\nif errorlevel 1 pause\r\n');
const uninstallFiles={
  'WolfGuard-Uninstaller.ps1.txt':Buffer.from('\ufeff'+uninstall.replace(/\r\n/g,'\n'),'utf8'),
  'WolfGuard-Uninstaller.sh.txt':Buffer.from(readFileSync(path.join(root,'agent/Uninstaller.sh'),'utf8').replace(/\r\n/g,'\n'),'utf8')
};
// One-command installer for Linux and macOS (published as text, like the uninstallers).
writeFileSync(path.join(source,'downloads','WolfGuard-Installer.sh.txt'),Buffer.from(readFileSync(path.join(root,'agent/Installer.sh'),'utf8').replace(/\r\n/g,'\n'),'utf8'));
const uninstallHashes={};
for(const [name,bytes] of Object.entries(uninstallFiles)){
  writeFileSync(path.join(source,'downloads',name),bytes);
  uninstallHashes[name]=createHash('sha256').update(bytes).digest('hex');
}
const uninstallModule=readFileSync(path.join(root,'agent/uninstall-command.mjs'),'utf8');
writeFileSync(path.join(source,'js/agent-uninstall-command.js'),'// Generated from agent/uninstall-command.mjs and the published uninstallers.\nconst WolfGuardUninstallCommand = (() => {\n'+uninstallModule.replace(/^export /gm,'')+'\nconst hashes='+JSON.stringify(uninstallHashes)+';\nreturn Object.freeze({command:(platform,baseURL)=>uninstallCommand(platform,hashes,baseURL)});\n})();\n');
verify(source);
verify(path.join(root,'browser'));
digest.update(readFileSync(fileURLToPath(import.meta.url)));
const revision=digest.digest('hex').slice(0,16);
if (output !== path.resolve(root, 'docs') || path.dirname(output) !== root || (existsSync(output) && lstatSync(output).isSymbolicLink())) throw new Error('Répertoire de publication invalide.');
if (existsSync(output)) rmSync(output, {recursive:true});
mkdirSync(output);
cpSync(source, output, {recursive:true});
cpSync(path.join(root, 'browser'), path.join(output, 'browser'), {recursive:true});
// Load the storage/crypto modules as integrity-checked classic bundles in the app.
// Their original ES modules stay available for maintenance tools and tests.
for(const [name,globalName] of [['crypto','WolfGuardCrypto'],['storage','WolfGuardStorage'],['cloud','WolfGuardCloud'],['permissions','WolfGuardPermissions'],['tab-session','WolfGuardTabSession'],['shared-workspace','WolfGuardSharedWorkspace']]) {
  const module=readFileSync(path.join(root,'browser',name+'.js'),'utf8');
  const exports=[...module.matchAll(/^export (?:async )?(?:function|const) (\w+)/gm)].map(match=>match[1]);
  if(!exports.length || /^import /m.test(module))throw new Error('Module navigateur non autonome : '+name);
  writeFileSync(path.join(output,'browser',name+'.bundle.js'),'const '+globalName+' = (() => {\n'+module.replace(/^export /gm,'')+'\nreturn Object.freeze({'+exports.join(',')+'});\n})();\n');
}
// All sections ship with the web application. Omit Windows module installation
// before the settings dialog binds its tabs and keyboard navigation.
const settingsFile=path.join(output,'js/views/settings/settings.js');
let settings=readFileSync(settingsFile,'utf8');
settings=settings.replace(/<button\b[^>]*data-settings-tab="modules"[^>]*>[\s\S]*?<\/button>/g,'');
settings=settings.replace(/[ \t]*<section\b[^>]*id="settings-modules"[^>]*>[\s\S]*?<\/section>/g,'');
settings=settings.replace("['security', 'data', 'interface', 'modules', 'users', 'access', 'history']","['security', 'data', 'interface', 'users', 'access', 'history']");
if (/data-settings-tab="modules"|id="settings-modules"|\$\{moduleManagerHTML\(\)\}/.test(settings)) throw new Error('L’import des sections Windows doit être absent des paramètres web.');
writeFileSync(settingsFile,settings);
let html = readFileSync(path.join(output, 'index.html'), 'utf8');
html = html.replace("script-src 'self' 'unsafe-inline' 'unsafe-eval'", "script-src 'self' 'wasm-unsafe-eval'; script-src-attr 'none'");
html = html.replace('</head>', '<link rel="stylesheet" href="browser/access.css">\n</head>');
html = html.replace('</head>', '<link rel="manifest" href="phone-manifest.json"><meta name="theme-color" content="#111c2c">\n</head>');
html = html.replace('</head>', '<meta name="robots" content="noindex, nofollow, noarchive, nosnippet">\n</head>');
html = html.replace('<script src="js/ui/workspace-users.js"></script>','<script src="js/ui/workspace-users.js"></script><script src="browser/permissions.bundle.js"></script><script src="browser/access-control.js"></script><script src="browser/permission-editor.js"></script>');
// The API, and the Have I Been Pwned range endpoint (k-anonymity: five hash characters only).
html = html.replace("connect-src 'self'", "connect-src 'self' https://wolfguard-api.wgapi-k4x7q2.workers.dev https://api.pwnedpasswords.com https://api.github.com");
if(!html.includes("worker-src 'self'")||!html.includes("manifest-src 'self'"))throw new Error('Les notifications doivent être autorisées dans la politique de sécurité source.');
html = html.replace('class="connection-gate access-screen"', 'class="connection-gate access-screen hidden"');
html = html.replace(/<script src="js\/app\.js[^\"]*"><\/script>/, '<script src="browser/crypto.bundle.js"></script>\n<script src="browser/storage.bundle.js"></script>\n<script src="browser/cloud.bundle.js"></script>\n<script src="browser/tab-session.bundle.js"></script>\n<script src="browser/shared-workspace.bundle.js"></script>\n<script src="browser/actions.js"></script>\n<script src="browser/adapter.js"></script>');
// Fewer requests at startup: each run of consecutive application scripts or
// stylesheets is concatenated in its original order into one file. Vendor
// libraries and browser bundles stay separate; the original files are kept
// for the other pages. A name declared at top level in two files of the same
// run would change meaning once merged, so the build refuses it.
// Files loaded on demand get the same integrity check as the others: their SHA-384 (of the bytes Pages will serve,
// with LF line ends) is written into the loader before it is bundled.
{
  const loader=path.join(output,'js','ui','lazy-views.js');
  const onDemand=['js/views/site/website.js','js/data/aoe4-civilizations.js',...readdirSync(path.join(output,'vendor')).filter(name=>/^(?:hash-wasm-.*\.min|jsqr-.*)\.js$/.test(name)).map(name=>'vendor/'+name)];
  const integrity=Object.fromEntries(onDemand.map(file=>[file,'sha384-'+createHash('sha384').update(readFileSync(path.join(output,file),'utf8').split(String.fromCharCode(13,10)).join(String.fromCharCode(10))).digest('base64')]));
  const text=readFileSync(loader,'utf8');
  if(!text.includes('const appScriptIntegrity = {};'))throw new Error('Chargeur à la demande introuvable.');
  writeFileSync(loader,text.replace('const appScriptIntegrity = {};','const appScriptIntegrity = '+JSON.stringify(integrity)+';'));
}
let bundleIndex=0;
function bundleRuns(source,{pattern,folder,extension,tag,join}){
  return source.replace(pattern,run=>{
    const files=[...run.matchAll(/(?:src|href)="([^"?]+)(?:\?[^"]*)?"/g)].map(match=>match[1]);
    if(files.length<2)return run;
    if(extension==='.js'){
      const owners=new Map();
      for(const file of files){
        const text=readFileSync(path.join(output,file),'utf8');
        // Generated modules wrap all their code in one function: nothing leaks.
        if(text.startsWith('// Generated from'))continue;
        for(const match of text.matchAll(/^(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)|^(?:const|let|class)\s+([A-Za-z_$][\w$]*)/gm)){
          const name=match[1]||match[2];
          if(owners.has(name)&&owners.get(name)!==file)throw new Error('Regroupement impossible : « '+name+' » est déclaré dans '+owners.get(name)+' et '+file+'.');
          owners.set(name,file);
        }
      }
    }
    const name=folder+'/app-'+(++bundleIndex)+'.bundle'+extension;
    const content=files.map(file=>'/* '+file+' */\n'+readFileSync(path.join(output,file),'utf8').replace(/^﻿/,'')).join(join);
    if(extension==='.js')new vm.Script(content,{filename:name});
    writeFileSync(path.join(output,name),content);
    return tag(name)+'\n';
  });
}
html=bundleRuns(html,{pattern:/(?:<script src="js\/[^"]+"><\/script>[ \t]*\r?\n)+/g,folder:'js',extension:'.js',tag:name=>'<script src="'+name+'"></script>',join:'\n;\n'});
html=bundleRuns(html,{pattern:/(?:<link rel="stylesheet" href="css\/[^"]+">[ \t]*\r?\n)+/g,folder:'css',extension:'.css',tag:name=>'<link rel="stylesheet" href="'+name+'">',join:'\n'});
html = html.replace(/((?:src|href)=")([^\"]+\.(?:js|css)(?:\?[^\"]*)?)(")/g,(_match,before,url,after)=>before+url+(url.includes('?')?'&':'?')+'wg='+revision+after);
if (!html.includes('browser/adapter.js')) throw new Error('Point de démarrage de l’application introuvable.');
const adapter=path.join(output,'browser/adapter.js');
const entry=readFileSync(adapter,'utf8').replace("await Promise.all([import('./crypto.js'),import('./storage.js'),import('./cloud.js'),import('./tab-session.js'),import('./shared-workspace.js')])",'[WolfGuardCrypto,WolfGuardStorage,WolfGuardCloud,WolfGuardTabSession,WolfGuardSharedWorkspace]');
if(!entry.includes('[WolfGuardCrypto,WolfGuardStorage,WolfGuardCloud,WolfGuardTabSession,WolfGuardSharedWorkspace]'))throw new Error('Chargement des modules chiffrés introuvable.');
writeFileSync(adapter,entry);
// Git normalizes Windows CRLF to LF before Pages serves the files. Hash the
// exact LF bytes that will be published, including the generated bundles.
function normalizePublishedText(folder) {
  for(const entry of readdirSync(folder,{withFileTypes:true})) {
    const filename=path.join(folder,entry.name);
    if(entry.isDirectory())normalizePublishedText(filename);
    else if(allowed.has(path.extname(filename).toLowerCase())&&!['.zip','.exe','.wasm','.woff2'].includes(path.extname(filename).toLowerCase())) {
      const contents=readFileSync(filename,'utf8');
      if(contents.includes('\r\n'))writeFileSync(filename,contents.replace(/\r\n/g,'\n'));
    }
  }
}
normalizePublishedText(output);
// Shareable agent invitations are public; keep their assets versioned and
// integrity-checked without exposing the private application entry key.
for(const publicPage of ['agent-download.html','share.html','empreintes.html']){
const agentDownloadPage=path.join(output,publicPage);
writeFileSync(agentDownloadPage,readFileSync(agentDownloadPage,'utf8').replace(/<(script|link)\b[^>]*(?:src|href)="([^"?]+)"[^>]*>/g,(tag,_name,filename)=>{
  if(!/\.(?:js|css)$/.test(filename))return tag;
  const integrity=createHash('sha384').update(readFileSync(path.join(output,filename))).digest('base64');
  return tag.replace('"'+filename+'"','"'+filename+'?wg='+revision+'"').slice(0,-1)+' integrity="sha384-'+integrity+'" crossorigin="anonymous">';
}));
}

html = html.replace(/<(script|link)\b[^>]*(?:src|href)="([^"?]+)(?:\?[^\"]*)?"[^>]*>/g,(tag,_name,filename)=>{
  if (!/\.(?:js|css)$/.test(filename)) return tag;
  const integrity=createHash('sha384').update(readFileSync(path.join(output,filename))).digest('base64');
  return tag.slice(0,-1)+' integrity="sha384-'+integrity+'" crossorigin="anonymous">';
});
if (!html.includes("script-src-attr 'none'") || /\son[a-z]+\s*=/i.test(html)) throw new Error('La page ne doit pas contenir de gestionnaire HTML exécutable.');
for (const directory of [path.join(output,'js'),path.join(output,'browser')]) {
  const check=folder=>{for(const entry of readdirSync(folder,{withFileTypes:true})) {const filename=path.join(folder,entry.name);if(entry.isDirectory())check(filename);else if(entry.name.endsWith('.js') && /(?<![\w.-])on[a-z]+="/.test(readFileSync(filename,'utf8')))throw new Error('Gestionnaire HTML exécutable : '+entry.name);}};
  check(directory);
}
// Publish only what a page can load: the application and the public pages, every script or style they name, and the
// paths the scripts load on demand (written as literals such as 'js/views/site/website.js'). The original files merged
// into the bundles stay in app/ for the desktop edition but are not published again in docs/.
{
  const needed=new Set(),pending=[];
  const keep=file=>{const clean=file.replace(/^\.?\//,'').split(/[?#]/)[0];if(/^(?:js|css)\//.test(clean)&&!needed.has(clean)&&existsSync(path.join(output,clean))){needed.add(clean);pending.push(clean);}};
  const pages=[html,...['agent-download.html','share.html','empreintes.html','browser/site-preview.html','browser/not-found.html'].filter(name=>existsSync(path.join(output,name))).map(name=>readFileSync(path.join(output,name),'utf8'))];
  for(const page of pages)for(const match of page.matchAll(/(?:src|href)="([^"]+)"/g))keep(match[1]);
  for(const name of readdirSync(path.join(output,'browser')).filter(name=>name.endsWith('.js')))for(const match of readFileSync(path.join(output,'browser',name),'utf8').matchAll(/['"`]((?:js|css)\/[\w./-]+\.(?:js|css))['"`]/g))keep(match[1]);
  while(pending.length){const file=pending.pop();for(const match of readFileSync(path.join(output,file),'utf8').matchAll(/['"`]((?:js|css)\/[\w./-]+\.(?:js|css))['"`]/g))keep(match[1]);}
  let removed=0;
  const prune=folder=>{for(const entry of readdirSync(path.join(output,folder),{withFileTypes:true})){const relative=folder+'/'+entry.name;if(entry.isDirectory()){prune(relative);if(!readdirSync(path.join(output,relative)).length)rmSync(path.join(output,relative),{recursive:true});}else if(/\.(?:js|css)$/.test(entry.name)&&!needed.has(relative)){rmSync(path.join(output,relative));removed++;}}};
  for(const folder of ['js','css'])prune(folder);
  if(!needed.has('js/views/site/website.js')||!needed.has('js/data/aoe4-civilizations.js'))throw new Error('Fichier chargé à la demande absent de la publication.');
  console.log(removed+' fichiers déjà regroupés retirés de la publication.');
}
// Only the private link can decrypt the live document. The key is never
// published, and unknown paths must not redirect visitors to a working entry.
mkdirSync(path.join(root,'.cache'),{recursive:true});
writeFileSync(path.join(root,'.cache','site-document.html'),html);
const iv=randomBytes(12);
const cipher=createCipheriv('aes-256-gcm',Buffer.from(entryKey,'hex'),iv);
cipher.setAAD(Buffer.from('WolfGuard private entry v1'));
const encrypted=Buffer.concat([cipher.update(html,'utf8'),cipher.final(),cipher.getAuthTag()]);
writeFileSync(path.join(output,'browser','site-entry.json'),JSON.stringify({iv:iv.toString('base64'),data:encrypted.toString('base64')}));
let gateHTML=readFileSync(path.join(root,'browser','private-entry.html'),'utf8').replace(/\r\n/g,'\n');
const loaderHash=createHash('sha384').update(readFileSync(path.join(output,'browser','private-entry.js'))).digest('base64');
gateHTML=gateHTML.replace('src="browser/private-entry.js"','src="browser/private-entry.js?wg='+revision+'" integrity="sha384-'+loaderHash+'" crossorigin="anonymous"');
writeFileSync(path.join(output,'index.html'),gateHTML);
rmSync(path.join(output,'browser','private-entry.html'));
// Unknown paths receive HTTP 404 then navigate to the reserved .invalid host,
// letting the browser display its real network error without forwarding a key.
writeFileSync(path.join(output,'404.html'),readFileSync(path.join(output,'browser','not-found.html')));
rmSync(path.join(output,'browser','not-found.html'));
writeFileSync(path.join(output,'robots.txt'),'User-agent: *\nDisallow: /\n');
// RFC 9116: where to report a flaw. No address is published: GitHub private reports reach the owner. Expires one year after each build.
mkdirSync(path.join(output,'.well-known'));
writeFileSync(path.join(output,'.well-known','security.txt'),'Contact: https://github.com/cantinbruno/wolfguard/security/advisories/new\nPolicy: https://github.com/cantinbruno/wolfguard/blob/main/SECURITY.md\nPreferred-Languages: fr, en\nExpires: '+new Date(Date.now()+365*86400000).toISOString().slice(0,10)+'T00:00:00.000Z\n');
writeFileSync(path.join(output, '.nojekyll'), '');
writeFileSync(path.join(output, 'CNAME'), 'wolfguard.wavetools.fr\n');
const tracked=execFileSync('git',['ls-files','-z'],{cwd:root}).toString().split('\0').filter(Boolean);
const repositoryBytes=tracked.reduce((sum,file)=>{const target=path.join(root,file);return sum+(existsSync(target)&&lstatSync(target).isFile()?lstatSync(target).size:0);},0);
writeFileSync(path.join(output,'build-info.json'),JSON.stringify({repositoryBytes,files:tracked.length})+'\n');
console.log('Application originale et adaptation navigateur publiables dans docs/.');
