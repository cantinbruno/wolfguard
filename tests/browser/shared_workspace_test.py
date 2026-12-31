"""Recover real encrypted WolfGuard data using two independent browser profiles."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.request import urlopen
from urllib.parse import urlsplit
import argparse, json, os, subprocess
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[2]
API='https://wolfguard-api.wgapi-k4x7q2.workers.dev'
CODE='07942685'
from site_fixture import WolfGuardTestHandler
from node_runtime import node_executable

class Quiet(WolfGuardTestHandler):
    def log_message(self,*args):pass

def ready(page):expect(page.locator('#keypad button').first).to_be_enabled(timeout=20000)
def unlock(page,code=CODE):
    ready(page)
    if page.locator('#webUsername').is_visible():page.locator('#webUsername').fill('owner@example.test')
    page.locator('#lock').focus();page.keyboard.type(code)
    expect(page.locator('#app')).to_be_visible(timeout=30000)
    page.wait_for_function('()=>!document.querySelector("#app").inert')

def run(backend=None):
    process=None
    if not backend:
        node=node_executable()
        process=subprocess.Popen([str(node),str(ROOT/'tests/fixtures/server-fixture.mjs')],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True)
        backend='http://127.0.0.1:'+str(json.loads(process.stdout.readline())['port'])
    server=ThreadingHTTPServer(('127.0.0.1',4178),partial(Quiet,directory=str(ROOT/'docs')))
    Thread(target=server.serve_forever,daemon=True).start();url='http://127.0.0.1:4178/'
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch();a=browser.new_context(reduced_motion='reduce');b=browser.new_context(reduced_motion='reduce')
            errors=[];calls=[];vault_calls=[];held=[];hold_next=[False];hold_put=[False];offline=[None]
            for context in [a,b]:
                def proxy(route):
                    calls.append(urlsplit(route.request.url).path)
                    if offline[0] is route.request.frame.page.context and urlsplit(route.request.url).path=='/api/vault':return route.abort()
                    response=route.fetch(url=backend+urlsplit(route.request.url).path+('?' + urlsplit(route.request.url).query if urlsplit(route.request.url).query else ''))
                    if urlsplit(route.request.url).path=='/api/vault':vault_calls.append((route.request.method,response.status))
                    if hold_next[0] and urlsplit(route.request.url).path=='/api/vault' and route.request.method=='GET':
                        hold_next[0]=False;held.append((route,response));return
                    if hold_put[0] and urlsplit(route.request.url).path=='/api/vault' and route.request.method=='PUT':
                        hold_put[0]=False;held.append((route,response));return
                    route.fulfill(response=response)
                context.route(API+'/**',proxy)
            first=a.new_page();first.on('pageerror',lambda e:errors.append(str(e)))
            first.goto(url);ready(first)
            # Preserve an existing encrypted local workspace, including a vault secret.
            first.evaluate("""async()=>{
              const c=await import('./browser/crypto.js'),s=await import('./browser/storage.js');
              const payload={version:2,items:[{id:'memo-test',type:'memo',title:'Ma fiche existante',content:'<p>Document complet</p>',tags:[],folderId:'memo-dns'}],folders:[{id:'memo-root',name:'Réseau',section:'library',parentId:null},{id:'memo-dns',name:'DNS et DDI',section:'library',parentId:'memo-root'}],settings:[],activity:[]};
              const result=await c.create(payload,'07942685');
              payload.folders.push({id:'legacy-mail',name:'09 · Collaboration',section:'library',parentId:null},{id:'legacy-support',name:'10 · Support et exploitation',section:'library',parentId:null},{id:'messagerie',name:'Messagerie',section:'library',parentId:'legacy-mail'});
              payload.items.push({id:'mail-form',type:'memo',title:'Message de relance',folderId:'legacy-support',content:'<p>Objet : [REFERENCE]</p><p>Bonjour [NOM],</p><p>Cordialement, [SIGNATURE]</p>'},{id:'technical-mail',type:'procedure',title:'Diagnostic SMTP',folderId:'messagerie',content:'<pre>Test-NetConnection -Port 25</pre>'});
              payload.items.push({id:'blank-stp',type:'memo',originalType:'report',title:'STP worksheet',folderId:'legacy-support',content:'<p>Completer les champs avec les observations.</p><p>{EQUIPEMENT} / {PORT} / {VLAN}</p>'});
              payload.items.push({id:'vault-test',type:'vault',title:'Mon coffre existant',tags:[],vaultBlobEnc:await encryptBlobWithKey(JSON.stringify({username:'bruno-test',password:'SECRET-TEST-42',notes:'',custom:[]}),result.key)});
              await s.write(await c.seal(payload,result.key,result.salt,1),0);
            }""")
            original_backup=first.evaluate("async()=>await (await import('./browser/storage.js')).read()")
            first.evaluate("async()=>{const s=await import('./browser/storage.js');await s.preserveOrganization(await s.read(),2)}")
            first.goto(url+'?sync-test');ready(first)
            # Opening the link in an existing tab can change only the fragment.
            first.goto(url+'?sync-test#activate='+('b'*64));ready(first)
            first.wait_for_function('()=>!location.hash')
            assert 'activate' not in first.url
            first.evaluate("""()=>{
              const original=IDBObjectStore.prototype.put;let fail=true;
              IDBObjectStore.prototype.put=function(value,key){const request=Reflect.apply(original,this,arguments);if(key==='memo-form-cleanup-before-v3'&&fail){fail=false;this.transaction.abort();}return request;};
            }""")
            first.keyboard.type(CODE)
            expect(first.locator('#lockError')).to_contain_text('Conservation',timeout=20000)
            assert first.evaluate("async()=>{const snapshot=await (await import('./browser/storage.js')).read();const c=await import('./browser/crypto.js'),info=await WolfGuardCloud.login('07942685'),material=await c.importWorkspaceMaterial(info.workspace);try{return (await c.openWithKey(snapshot,material.key,material.salt)).payload.folders.find(f=>f.id==='memo-root').name;}finally{WolfGuardCloud.detach();}}")=='Réseau'
            print('PASS: sauvegarde avant rangement indisponible, migration annulee sans modification partielle')
            unlock(first)
            expect(first.locator('#webSaveState')).to_contain_text('Synchronisé')
            assert first.evaluate("async()=>(await all('items')).filter(item=>!item.referenceCatalogId&&!item.aoe4CivilizationId&&!item.memoTemplateId).length")==3
            assert first.evaluate("async()=>(await all('items')).filter(item=>item.referenceCatalogId===MEMO_PORT_REFERENCE).length")==1
            assert first.evaluate("async()=>(await get('folders','memo-root')).name")=='01 · Réseaux'
            assert first.evaluate("async()=>{const s=await import('./browser/storage.js'),c=await import('./browser/crypto.js');const copy=(await s.recoveries()).find(row=>row.key==='memo-form-cleanup-before-v3');return (await c.open(copy.envelope,'07942685').catch(()=>c.openWithKey(copy.envelope,state.vaultKey,Uint8Array.from(atob(copy.envelope.salt),c=>c.charCodeAt(0))))).payload.folders.find(row=>row.id==='memo-root').name}")=='Réseau'
            assert first.evaluate("async()=>!(await get('items','mail-form'))")
            assert first.evaluate("async()=>{const rows=await all('folders');return !rows.some(f=>!f.deletedAt&&/^(09|10)\\s*·/.test(f.name))}")
            assert first.evaluate("async()=>{const s=await import('./browser/storage.js'),c=await import('./browser/crypto.js');const copy=(await s.recoveries()).find(row=>row.key==='memo-form-cleanup-before-v3');return (await c.open(copy.envelope,'07942685').catch(()=>c.openWithKey(copy.envelope,state.vaultKey,Uint8Array.from(atob(copy.envelope.salt),c=>c.charCodeAt(0))))).payload.items.some(row=>row.id==='mail-form')}")
            assert first.evaluate("async()=>!(await get('items','blank-stp'))")
            assert first.evaluate("async data=>{const s=await import('./browser/storage.js');return (await s.recoveries()).find(row=>row.key==='memo-cleanup-before-v2').envelope.data===data}",original_backup['data'])
            assert first.evaluate("async()=>{const s=await import('./browser/storage.js'),c=await import('./browser/crypto.js');const copy=(await s.recoveries()).find(row=>row.key==='memo-form-cleanup-before-v3');return (await c.open(copy.envelope,'07942685').catch(()=>c.openWithKey(copy.envelope,state.vaultKey,Uint8Array.from(atob(copy.envelope.salt),c=>c.charCodeAt(0))))).payload.items.some(row=>row.id==='blank-stp')}")
            print('PASS: nettoyage des mails et dossiers 09/10 avec copie chiffree complete avant suppression')
            print('PASS: activation avec le code existant et transfert automatique du memo et du coffre')

            second=b.new_page();second.on('pageerror',lambda e:errors.append(str(e)))
            second.goto(url+'?sync-test');ready(second)
            expect(second.locator('#lock .access-heading h2')).to_be_empty()
            expect(second.locator('#githubAccess,#githubConnectForm')).to_have_count(0)
            unlock(second)
            assert second.evaluate("async()=>JSON.parse(await decryptBlobWithKey((await get('items','vault-test')).vaultBlobEnc,state.vaultKey)).password")=='SECRET-TEST-42'
            assert second.evaluate("async()=>(await get('items','memo-test')).title")=='Ma fiche existante'
            assert second.evaluate("async()=>(await get('folders','memo-root')).name")=='01 · Réseaux'
            assert second.evaluate("async()=>!(await get('items','mail-form'))&&(await get('items','technical-mail')).content.includes('Test-NetConnection')")
            assert second.evaluate("async()=>{const folder=await get('folders','messagerie');return (await get('folders',folder.parentId)).name}")=='02 · Systèmes'
            assert second.evaluate("async()=>!(await get('items','blank-stp'))")
            print('PASS: rangement du memo applique une fois et synchronise, sauvegarde chiffree anterieure lisible')
            print('PASS: navigateur vierge, un seul code, recuperation du memo et du secret du coffre')

            # Keep an older refresh response in flight while navigating and saving.
            first.reload();expect(first.locator('#app')).to_be_visible(timeout=20000);first.wait_for_function('()=>!document.querySelector("#app").inert')
            second.evaluate("async()=>put('settings',{key:'parallel-remote-test',value:'remote'})")
            hold_next[0]=True
            first.locator('#webSharedRefresh').click()
            for _ in range(100):
                if held:break
                first.wait_for_timeout(20)
            assert held, 'The refresh response must be held before testing navigation'
            first.evaluate("()=>{window.quickNavigationDone=false;const start=performance.now();window.quickNavigation=switchPrimaryWorkspace('vault').then(()=>{window.quickNavigationDone=true;window.quickNavigationMs=performance.now()-start})}")
            first.wait_for_function('()=>window.quickNavigationDone',timeout=1200)
            expect(first.locator('.catalog-vault')).to_be_visible()
            first.evaluate("()=>{window.parallelSaveDone=false;window.parallelSave=put('settings',{key:'parallel-local-test',value:'local'}).then(()=>window.parallelSaveDone=true)}")
            first.wait_for_function('()=>window.parallelSaveDone',timeout=2000)
            for route,response in held:route.fulfill(response=response)
            held.clear()
            first.evaluate('async()=>{await quickNavigation;await parallelSave;await webWorkspace.refreshShared();await db.flush()}')
            assert first.evaluate("async()=>(await get('settings','parallel-local-test')).value")=='local'
            assert first.evaluate("async()=>(await get('settings','parallel-remote-test')).value")=='remote'
            print('PASS: navigation en',round(first.evaluate('quickNavigationMs')),'ms et enregistrement sans attendre une ancienne réponse de synchronisation')

            first.evaluate("""async()=>{
              await db.batch(['a','b'].map(id=>({action:'put',store:'items',record:{id:'read-'+id,type:'memo',unifiedDocument:true,title:'Lecture '+id,content:'<p>Texte '+id+'</p>',tags:[],commandBlocks:[]}})));
              await openSection('library');
              await renderWorkspace();
            }""")
            hold_put[0]=True
            first.evaluate("()=>{window.memoTree=document.querySelector('#unifiedTree');window.firstRead=openItem('read-a')}")
            for _ in range(100):
                if held:break
                first.wait_for_timeout(20)
            assert held, 'The first memo statistics save must still be pending'
            first.evaluate("""()=>{
              window.serialReadDone=false;window.serialRead=get('items','read-a').then(()=>window.serialReadDone=true);
              window.memoReadStart=performance.now();window.secondRead=openItem('read-b');
            }""")
            expect(first.locator('#detailHost .reader-document-heading h1')).to_have_text('Lecture b',timeout=1200)
            assert first.evaluate("memoTree===document.querySelector('#unifiedTree')"), 'Opening another memo must retain its navigation tree'
            expect(first.locator('[data-tree-item="read-b"]')).to_have_class('tree-row tree-item-row active')
            assert not first.evaluate('serialReadDone'), 'Normal reads must retain their write ordering'
            print('PASS: seconde fiche affichée en',round(first.evaluate('performance.now()-memoReadStart')),'ms pendant l’enregistrement des statistiques précédentes')
            for route,response in held:route.fulfill(response=response)
            held.clear()
            first.evaluate('async()=>{await firstRead;await secondRead;await serialRead;await db.flush()}')
            assert first.evaluate("async()=>(await get('items','read-a')).viewCount")==1
            assert first.evaluate("async()=>(await get('items','read-b')).viewCount")==1
            assert first.evaluate("()=>{const copy=readForDisplay('items','read-a');copy.title='Changed copy';return readForDisplay('items','read-a').title}")=='Lecture a'
            renders=first.evaluate("""async()=>{
              const original=renderUnifiedExplorer;let calls=0;
              renderUnifiedExplorer=async(...args)=>{calls++;return original(...args)};
              try{await openById('read-a');return calls}finally{renderUnifiedExplorer=original}
            }""")
            assert renders==1, 'A direct memo link must render once without first drawing the full catalog'

            first.reload();expect(first.locator('#app')).to_be_visible(timeout=20000);first.wait_for_function('()=>!document.querySelector("#app").inert')
            first.evaluate('async()=>{await db.flush();state.mode="edit"}')
            vault_calls.clear()
            first.evaluate("async()=>put('settings',{key:'save-latency-test',value:true})")
            assert vault_calls==[('PUT',200)],vault_calls
            print('PASS: enregistrement courant en une requete PUT, sans rechargement prealable')

            second.evaluate('async()=>{await db.flush();state.mode="edit";window.mergeBase=await get("items","memo-test")}')
            first.evaluate("async()=>{const item=await get('items','memo-test');item.title='Titre simultane conserve';await put('items',item)}")
            vault_calls.clear()
            second.evaluate("async()=>{const item=structuredClone(window.mergeBase);item.content='<p>Contenu simultane conserve</p>';await db.saveEditedItem(item,window.mergeBase)}")
            assert vault_calls==[('PUT',409),('GET',200),('PUT',200)],vault_calls
            assert second.evaluate("async()=>(await get('items','memo-test')).title")=='Titre simultane conserve'
            assert second.evaluate("async()=>(await get('items','memo-test')).content")=='<p>Contenu simultane conserve</p>'
            vault_calls.clear()
            result=second.evaluate("async()=>{const item=structuredClone(window.mergeBase);item.title='Brouillon local ancien';try{await db.saveEditedItem(item,window.mergeBase);return 'incorrect'}catch(e){return e.code}}")
            assert result=='SHARED_CONFLICT',result
            assert vault_calls==[],vault_calls
            first.evaluate('state.mode="view"');second.evaluate('state.mode="view"')
            print('PASS: fusion apres conflit de version, brouillon deja obsolete refuse sans envoi')

            # Offline queue: the first device keeps writing without network, the second saves meanwhile, both survive.
            offline[0]=a
            first.evaluate("async()=>{const item=await get('items','memo-test');item.title='Ecrit hors connexion';await put('items',item)}")
            assert first.evaluate("async()=>(await get('items','memo-test')).title")=='Ecrit hors connexion'
            expect(first.locator('#webSaveLabel')).to_contain_text('Hors connexion')
            second.evaluate("async()=>{const item=await get('items','memo-test');item.content='<p>Pendant la coupure</p>';await put('items',item)}")
            offline[0]=None;first.evaluate('window.dispatchEvent(new Event("online"))')
            expect(first.locator('#webSaveLabel')).to_contain_text('Enregistré',timeout=15000)
            second.reload();expect(second.locator('#app')).to_be_visible(timeout=20000);second.wait_for_function('()=>!document.querySelector("#app").inert')
            assert second.evaluate("async()=>(await get('items','memo-test')).title")=='Ecrit hors connexion'
            assert second.evaluate("async()=>(await get('items','memo-test')).content")=='<p>Pendant la coupure</p>'
            print('PASS: ecriture hors connexion gardee puis envoyee au retour du reseau, fusionnee avec l autre appareil')

            # Existing encrypted archives are retained when the scan UI only offers export.
            archive={'version':1,'reports':[{'name':'Releve partage de test','rows':[{'address':'192.0.2.77','transport':'ARP','status':'observed'}]}]}
            first.evaluate("async value=>put('settings',{key:'scan-web-passive-reports-v1',value})",archive)
            second.reload();expect(second.locator('#app')).to_be_visible(timeout=20000);second.wait_for_function('()=>!document.querySelector("#app").inert')
            assert second.evaluate("async()=>(await get('settings','scan-web-passive-reports-v1')).value")==archive
            second.evaluate("openSection('scan-passive')");second.wait_for_function('()=>!sectionTransition.active')
            expect(second.locator('#wgScanSave,#wgScanSaved')).to_have_count(0)
            print('PASS: anciennes archives de scans conservees dans les donnees chiffrees et synchronisees')

            second.evaluate("async()=>{window.staleEdit=await get('items','memo-test')}")
            first.evaluate("async()=>{const item=await get('items','memo-test');item.title='Modification du premier appareil';await put('items',item)}")
            # A stale editor must not overwrite the newly committed remote data.
            result=second.evaluate("""async()=>{const item=structuredClone(window.staleEdit);item.title='Conflit du second appareil';try{await db.saveEditedItem(item,window.staleEdit);return 'incorrect'}catch(e){return e.message}}""")
            assert 'autre personne' in result.lower(),result
            assert second.evaluate("async()=>!!(await (await import('./browser/storage.js')).recoveries()).find(r=>r.key==='cloud-pending')")
            second.reload();expect(second.locator('#app')).to_be_visible(timeout=20000);second.wait_for_function('()=>!document.querySelector("#app").inert')
            assert second.evaluate("async()=>(await get('items','memo-test')).title")=='Modification du premier appareil'
            print('PASS: conflit entre appareils refuse, copie non synchronisee conservee, reouverture a jour')

            first.evaluate("""()=>{
              const original=IDBObjectStore.prototype.put;window.failCache=false;
              IDBObjectStore.prototype.put=function(value,key){const request=Reflect.apply(original,this,arguments);if(key==='workspace'&&window.failCache){window.failCache=false;this.transaction.abort();}return request;};
            }""")
            first.evaluate("""async()=>{window.failCache=true;const item=await get('items','memo-test');item.title='Sauve sur le serveur malgre panne locale';try{await put('items',item)}catch{}}""")
            expect(first.locator('#lock')).to_be_visible(timeout=15000);unlock(first)
            assert first.evaluate("async()=>(await get('items','memo-test')).title")=='Sauve sur le serveur malgre panne locale'
            print('PASS: panne locale apres confirmation distante, verrouillage puis recuperation de la modification')

            first.locator('#settingsBtn').click();first.locator('#changeCodeBtn').click()
            first.locator('#oldAccessCode').fill(CODE);first.locator('#newAccessCode').fill('09876543');first.locator('#confirmAccessCode').fill('09876543')
            first.locator('#webChangePassword').click()
            expect(first.locator('#modalRoot')).to_be_empty(timeout=20000)
            first.reload();expect(first.locator('#app')).to_be_visible(timeout=20000)
            second.reload();ready(second);unlock(second,'09876543')
            assert second.evaluate("async()=>JSON.parse(await decryptBlobWithKey((await get('items','vault-test')).vaultBlobEnc,state.vaultKey)).password")=='SECRET-TEST-42'
            print('PASS: nouveau code personnel sur les deux appareils, cle partagee conservee')

            second.evaluate('lockApplication()');ready(second);second.keyboard.type('00000000')
            expect(second.locator('#lockError')).to_contain_text('Réessaie dans',timeout=15000)
            first.evaluate('lockApplication()');ready(first);first.keyboard.type('09876543')
            expect(first.locator('#lockError')).to_contain_text('Réessaie dans',timeout=15000)
            print('PASS: echec sur un appareil, delai serveur impose aussi au second appareil')
            assert not errors,errors
            assert '/api/vault' in calls and '/api/setup' in calls
            a.close();b.close();browser.close()
    finally:
        server.shutdown();server.server_close()
        if process:process.terminate();process.wait(timeout=10)

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--backend');args=parser.parse_args();run(args.backend)
