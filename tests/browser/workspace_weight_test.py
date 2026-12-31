"""Headless: Paramètres > Données shows what weighs the workspace and can empty a fiche's history."""
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright,expect
from original_app_test import Quiet,enter_code

ROOT=Path(__file__).resolve().parents[2]
CODE='01234567'

def run():
    server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(ROOT/'docs')));Thread(target=server.serve_forever,daemon=True).start();origin=f'http://127.0.0.1:{server.server_port}'
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True);page=browser.new_page(viewport={'width':1440,'height':1000},reduced_motion='reduce')
            errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
            page.goto(origin+'/');enter_code(page,CODE,creating=True);expect(page.locator('#app')).to_be_visible(timeout=20000);page.wait_for_function('()=>!document.querySelector("#app").inert')
            page.wait_for_function("async()=>(await all('items')).some(item=>item.memoTemplateId==='procedure')",timeout=20000)
            page.evaluate("""async()=>{
                const stamp=new Date().toISOString();
                const history=Array.from({length:4},(_,i)=>({at:stamp,title:'Lourde',description:'',content:'<p>v'+i+'</p>'+'z'.repeat(6000),commandBlocks:[]}));
                await put('items',{id:'m-heavy',type:'memo',title:'Fiche lourde',description:'',content:'<p>actuelle</p>',commandBlocks:[],history,createdAt:stamp,updatedAt:stamp});
                await put('items',{id:'m-light',type:'memo',title:'Fiche légère',description:'',content:'<p>court</p>',commandBlocks:[],createdAt:stamp,updatedAt:stamp});
            }""")
            page.locator('#settingsBtn').click();page.locator('[data-settings-tab=data]').click()
            page.screenshot(path=str(ROOT/'.cache/settings-data.png'),animations='disabled')
            weight=page.locator('#settingsWeight')
            expect(weight).to_contain_text('Ce qui pèse dans l’espace',timeout=10000)
            expect(weight.locator('.data-stack')).to_be_visible()
            expect(weight).to_contain_text('Historique des versions')
            page.locator('.settings-data-more summary').click();details=page.locator('#settingsWeightTop');expect(details.locator('.settings-weight-table')).to_contain_text('Fiche lourde')
            assert page.evaluate("async()=>(await get('items','m-heavy')).history.length")==4
            assert page.evaluate("()=>{const t=document.querySelector('.settings-weight-table');return [...t.querySelectorAll('button')].every(b=>b.getBoundingClientRect().right<=t.getBoundingClientRect().right+1)}"),'the buttons stay inside their column'
            details.scroll_into_view_if_needed();page.screenshot(path=str(ROOT/'.cache/settings-data.png'),animations='disabled')
            details.locator('[data-weight-clear="m-heavy"]').click()
            page.locator('.app-dialog-confirm,.app-dialog-submit').first.click()
            page.wait_for_function("async()=>(await get('items','m-heavy')).history.length===0",timeout=10000)
            item=page.evaluate("async()=>await get('items','m-heavy')")
            assert item['content']=='<p>actuelle</p>','current text untouched'
            assert page.evaluate("async()=>(await get('items','m-light')).content")=='<p>court</p>'
            expect(details.locator('[data-weight-clear="m-heavy"]')).to_have_count(0,timeout=10000)
            assert not errors,errors
            browser.close()
    finally:server.shutdown();server.server_close()
    print('PASS: Paramètres > Données montre ce qui pèse et vide l’historique d’une fiche sans toucher au texte')

if __name__=='__main__':run()
