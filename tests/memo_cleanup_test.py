"""Headless: "Nettoyer" previews filler sentences, spares root memos and applies only after confirmation."""
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright,expect
from original_app_test import Quiet,enter_code

ROOT=Path(__file__).resolve().parents[1]
CODE='01234567'
FILLER='<p>Bonjour,</p><p>Texte utile conservé.</p><p>Cordialement,</p>'

def run():
    server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(ROOT/'docs')));Thread(target=server.serve_forever,daemon=True).start();origin=f'http://127.0.0.1:{server.server_port}'
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True);page=browser.new_page(viewport={'width':1440,'height':1000},reduced_motion='reduce')
            errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
            page.goto(origin+'/');enter_code(page,CODE,creating=True);expect(page.locator('#app')).to_be_visible(timeout=20000);page.wait_for_function('()=>!document.querySelector("#app").inert')
            page.wait_for_function("async()=>(await all('items')).some(item=>item.memoTemplateId==='procedure')",timeout=20000)
            page.evaluate("""async filler=>{
                const stamp=new Date().toISOString();
                await put('folders',{id:'f-trier',name:'À trier',section:'library',parentId:null,createdAt:stamp,updatedAt:stamp});
                for(const [id,folderId] of [['m-in','f-trier'],['m-root',null]])
                    await put('items',{id,type:'memo',title:id,description:'',content:filler,folderId,commandBlocks:[],createdAt:stamp,updatedAt:stamp});
            }""",FILLER)
            page.evaluate("state.folder=null;renderWorkspace()")
            page.get_by_role('button',name='Nettoyer les fiches',exact=True).click()
            expect(page.locator('#cleanupFolder')).to_have_value('f-trier')
            expect(page.locator('.memo-cleanup-item')).to_have_count(1);expect(page.locator('.memo-cleanup-item')).to_contain_text('m-in')
            assert page.evaluate("async()=>(await get('items','m-in')).content.includes('Bonjour')"),'nothing changes before confirmation'
            page.locator('#cleanupApply').click()
            page.wait_for_function("async()=>!(await get('items','m-in')).content.includes('Bonjour')",timeout=10000)
            inside=page.evaluate("async()=>await get('items','m-in')");root=page.evaluate("async()=>await get('items','m-root')")
            assert 'Texte utile conservé' in inside['content'] and 'Cordialement' not in inside['content'],inside['content']
            assert inside['history'] and 'Bonjour' in inside['history'][0]['content'],'previous text kept in history'
            assert root['content']==FILLER,'memo at the root untouched'
            assert not errors,errors
            browser.close()
    finally:server.shutdown();server.server_close()
    print('PASS: Nettoyer previews filler, spares root memos and keeps the previous text in history')

if __name__=='__main__':run()
