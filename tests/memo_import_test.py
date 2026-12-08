"""Headless: a folder of Markdown and HTML pages is imported with its sub-folders, then several memos move together."""
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright,expect
from original_app_test import Quiet,enter_code

ROOT=Path(__file__).resolve().parents[1]

def run():
    server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(ROOT/'docs')));Thread(target=server.serve_forever,daemon=True).start()
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True);page=browser.new_page(viewport={'width':1440,'height':1000},reduced_motion='reduce')
            errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
            page.goto(f'http://127.0.0.1:{server.server_port}/');enter_code(page,'01234567',creating=True);expect(page.locator('#app')).to_be_visible(timeout=20000);page.wait_for_function('()=>!document.querySelector("#app").inert')
            page.evaluate("openSection('library')");page.wait_for_function('()=>!sectionTransition.active')
            # Files as a browser gives them for a picked folder: their path is in webkitRelativePath.
            page.evaluate("""async()=>{const file=(path,text)=>{const f=new File([text],path.split('/').pop());Object.defineProperty(f,'webkitRelativePath',{value:path});return f};
              await importMemoFiles([file('Notes/Reseau/vpn.md','# VPN\\nEtapes'),file('Notes/Reseau/dns.md','# DNS\\nRegles'),file('Notes/OneNote/page.html','<html><head><title>Page OneNote</title></head><body><p>Texte</p><img src=x onerror="window.bad=1"></body></html>'),file('Notes/photo.png','x')],true)}""")
            folders=page.evaluate("async()=>(await all('folders')).filter(f=>f.section==='library'&&!f.deletedAt).map(f=>({id:f.id,name:f.name,parentId:f.parentId||null}))")
            notes=next(f for f in folders if f['name']=='Notes');reseau=next(f for f in folders if f['name']=='Reseau')
            assert notes['parentId'] is None and reseau['parentId']==notes['id'],folders
            items=page.evaluate("async()=>(await all('items')).filter(i=>(i.tags||[]).includes('Importé')).map(i=>({id:i.id,title:i.title,folderId:i.folderId,content:i.content}))")
            assert sorted(i['title'] for i in items)==['DNS','Page OneNote','VPN'],items
            assert all(i['folderId']==reseau['id'] for i in items if i['title'] in ('VPN','DNS'))
            assert 'onerror' not in next(i for i in items if i['title']=='Page OneNote')['content'] and not page.evaluate('window.bad')
            # Ctrl+click picks two memos, the context menu moves them in one step.
            vpn=next(i['id'] for i in items if i['title']=='VPN');dns=next(i['id'] for i in items if i['title']=='DNS')
            # Rows of collapsed folders are in the tree but hidden: the clicks are sent to them directly.
            send=lambda item,kind,ctrl:page.evaluate(f"document.querySelector('[data-tree-item={item}]'.replace('=','=\"').replace(']','\"]')).dispatchEvent(new MouseEvent('{kind}',{{bubbles:true,cancelable:true,ctrlKey:{ctrl},clientX:200,clientY:200}}))")
            for item in (vpn,dns):send(item,'click','true')
            expect(page.locator('.tree-item-row.multi-selected')).to_have_count(2)
            send(vpn,'contextmenu','false');page.get_by_role('menuitem',name='Déplacer la sélection (2)…').click()
            page.locator('#moveTarget').select_option(notes['id']);page.locator('#moveRun').click()
            page.wait_for_function(f"async()=>(await get('items','{vpn}')).folderId==='{notes['id']}'&&(await get('items','{dns}')).folderId==='{notes['id']}'")
            # A record shown beside the open one, read-only and closed with Escape.
            send(dns,'contextmenu','false');page.get_by_role('menuitem',name='Afficher à côté').click()
            expect(page.locator('#sidePeek h2')).to_have_text('DNS');expect(page.locator('#sidePeek .side-peek-body')).to_contain_text('Regles')
            page.keyboard.press('Escape');expect(page.locator('#sidePeek')).to_have_count(0)
            # An error about the network offers to try again.
            page.evaluate("appNotify('Erreur réseau : serveur injoignable.',{kind:'error'})");expect(page.locator('.app-notice-action').last).to_have_text('Réessayer')
            page.evaluate("document.querySelector('#agentsList')||document.body.insertAdjacentHTML('beforeend',skeletonHTML('Test',2))");expect(page.locator('.wg-skeleton span').first).to_be_attached()
            assert not errors,errors
            browser.close()
    finally:server.shutdown();server.server_close()
    print('PASS: folder import keeps sub-folders, HTML pages cleaned, two memos moved together')

if __name__=='__main__':run()
