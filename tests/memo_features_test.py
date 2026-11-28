"""Headless: memo export (Markdown), import of a Markdown file, own templates, grouped search with commands, relative dates."""
import tempfile
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright,expect
from original_app_test import Quiet,enter_code

ROOT=Path(__file__).resolve().parents[1]
CODE='01234567'
HTML='<h2>Sauvegardes</h2><p>Lancer <b>chaque</b> nuit.</p><ul><li>un</li><li>deux</li></ul><pre>rsync -a src dst</pre>'

def run():
    server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(ROOT/'docs')));Thread(target=server.serve_forever,daemon=True).start();origin=f'http://127.0.0.1:{server.server_port}'
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True);context=browser.new_context(viewport={'width':1440,'height':1000},reduced_motion='reduce',accept_downloads=True);page=context.new_page()
            errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
            page.goto(origin+'/');enter_code(page,CODE,creating=True);expect(page.locator('#app')).to_be_visible(timeout=20000);page.wait_for_function('()=>!document.querySelector("#app").inert')
            page.wait_for_function("async()=>(await all('items')).some(item=>item.memoTemplateId==='procedure')",timeout=20000)
            page.evaluate("""async html=>{const stamp=new Date().toISOString();
                await put('items',{id:'m-export',type:'memo',originalType:'memo',unifiedDocument:true,unifiedDocumentVersion:2,title:'Sauvegardes nocturnes',description:'',content:html,commandBlocks:[],tags:[],facets:libraryFacets(),attachments:[],folderId:null,createdAt:stamp,updatedAt:stamp})}""",HTML)
            # dates relatives sur les cartes
            page.evaluate("state.folder=null;state.item=null;renderWorkspace()")
            expect(page.locator('.catalog-date').first).to_contain_text("Aujourd")
            # un seul bouton pour créer, une légende des couleurs
            assert page.get_by_role('button',name='Nouvelle fiche',exact=True).count()==1
            expect(page.locator('.library-legend')).to_contain_text('Sécurité')
            # export Markdown
            page.evaluate("openItem('m-export')");expect(page.get_by_role('button',name='Exporter la fiche (Markdown ou PDF)')).to_be_visible(timeout=10000)
            page.get_by_role('button',name='Exporter la fiche (Markdown ou PDF)').click()
            with page.expect_download() as info:page.locator('#exportMemoMarkdown').click()
            path=info.value.path();text=Path(path).read_text(encoding='utf-8')
            assert text.startswith('# Sauvegardes nocturnes\n\n### Sauvegardes\n\nLancer **chaque** nuit.\n\n- un\n- deux\n\n```\nrsync -a src dst\n```'),text
            # import d'un fichier Markdown
            with tempfile.TemporaryDirectory() as folder:
                file=Path(folder)/'Plan-PRA.md';file.write_text('# Plan PRA nocturne\n\nÉtape **une** : restaurer.\n\n- base\n- API\n',encoding='utf-8')
                page.evaluate("state.item=null;state.folder=null;renderWorkspace()")
                with page.expect_file_chooser() as chooser:page.get_by_role('button',name='Importer un fichier Markdown ou texte').click()
                chooser.value.set_files(str(file))
            page.wait_for_function("async()=>(await all('items')).some(item=>item.title==='Plan PRA nocturne')",timeout=10000)
            imported=page.evaluate("async()=>(await all('items')).find(item=>item.title==='Plan PRA nocturne')")
            assert '<h1>Plan PRA nocturne</h1>' in imported['content'] and '<strong>une</strong>' in imported['content'] and '<li>API</li>' in imported['content'],imported['content']
            # enregistrer comme modèle
            page.evaluate("openItem('m-export')");page.get_by_role('button',name='Enregistrer comme modèle').click()
            page.locator('.app-dialog-input').fill('Modèle sauvegardes');page.locator('.app-dialog-submit').click()
            page.wait_for_function("async()=>(await all('items')).some(item=>item.userTemplate&&item.title==='Modèle sauvegardes'&&item.memoTemplateId&&item.folderId==='memo-templates')",timeout=10000)
            # étiquettes : saisie dans l'éditeur, pastilles, filtres, gestion
            page.evaluate("openItem('m-export')");page.get_by_role('button',name='Modifier',exact=True).click()
            page.locator('#fTags').fill('réseau, Urgent');page.get_by_role('button',name='Enregistrer',exact=True).click()
            page.wait_for_function("async()=>JSON.stringify((await get('items','m-export')).tags)===JSON.stringify(['réseau','Urgent'])",timeout=10000)
            page.evaluate("state.item=null;state.folder=null;renderWorkspace()")
            page.locator('#workspaceLocalSearch').fill('Sauvegardes nocturnes')
            expect(page.locator('.library-card[data-workspace-item="m-export"] .memo-tag').first).to_be_visible(timeout=10000)
            page.locator('#workspaceLocalSearch').fill('')
            page.locator('#workspaceTagFilter').select_option('Urgent')
            expect(page.locator('.library-card')).to_have_count(1,timeout=10000)
            page.locator('#workspaceTagFilter').select_option('')
            page.locator('#workspaceTypeFilter').select_option('memo')
            assert page.locator('.library-card').count()>1
            page.locator('#workspaceTypeFilter').select_option('')
            page.get_by_role('button',name='Étiquettes…').click()
            expect(page.locator('.memo-tag-manager')).to_contain_text('Urgent')
            page.locator('[data-tag-color="0"]').select_option('violet')
            page.wait_for_function("()=>Object.values(settingsCache.get('memoTagColors')||{}).includes('violet')",timeout=10000)
            page.locator('[data-tag-remove]').first.click();page.locator('.app-dialog-submit').click()
            page.wait_for_function("async()=>(await all('items')).filter(item=>(item.tags||[]).includes('réseau')||(item.tags||[]).includes('Urgent')).length<2",timeout=10000)
            page.locator('.modal [data-wg-click="closeModal()"]').first.click()
            # précédent / suivant du navigateur suivent les écrans ouverts
            page.evaluate("state.item=null;state.folder=null;renderWorkspace()");page.wait_for_timeout(300)
            page.evaluate("openItem('m-export')");page.wait_for_function("()=>state.item==='m-export'",timeout=10000)
            first=page.evaluate("async()=>(await all('items')).find(item=>item.title==='Plan PRA nocturne').id")
            page.evaluate(f"openItem('{first}')");page.wait_for_function(f"()=>state.item==='{first}'",timeout=10000)
            page.go_back();page.wait_for_function("()=>state.item==='m-export'",timeout=10000)
            page.go_forward();page.wait_for_function(f"()=>state.item==='{first}'",timeout=10000)
            # recherche groupée + commandes
            page.evaluate("document.querySelector('#globalSearch').focus()")
            page.locator('#globalSearch').fill('nouvelle fiche')
            expect(page.locator('.search-group').first).to_be_visible(timeout=10000)
            expect(page.locator('#globalSearchList')).to_contain_text('Commandes')
            expect(page.locator('#globalSearchList')).to_contain_text('Nouvelle fiche')
            assert not errors,errors
            browser.close()
    finally:server.shutdown();server.server_close()
    print('PASS: export Markdown, import Markdown, modèles personnels, recherche groupée avec commandes, dates relatives')

if __name__=='__main__':run()
