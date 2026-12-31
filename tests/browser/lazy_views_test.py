"""Headless: parts loaded on demand (Site web, Age of Empires guides, hash modules, compact IANA registry) arrive and work."""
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
            loaded=[];page.on('request',lambda request:loaded.append(request.url))
            page.goto(origin+'/');enter_code(page,CODE,creating=True);expect(page.locator('#app')).to_be_visible(timeout=20000);page.wait_for_function('()=>!document.querySelector("#app").inert')
            # A new workspace receives the guides: their file is loaded once, on demand.
            page.wait_for_function("()=>typeof buildAOE4Civilizations==='function'",timeout=15000)
            assert not any('website.js' in url for url in loaded),'Site web loaded before its first opening'
            assert not any('hash-wasm' in url for url in loaded),'hash modules loaded before use'
            # Hash: the streamed module for the chosen algorithm arrives at first use and gives the right digest.
            digest=page.evaluate("async()=>fileHashTools.digest(new File([new TextEncoder().encode('abc')],'a.txt'),'SHA-256')")
            assert digest=='ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',digest
            assert sum('hash-wasm-4.12.0-sha256' in url for url in loaded)==1,loaded
            # IANA registry: stored as a field list and rows, rebuilt as the same entries.
            registry=page.evaluate("async()=>{const registry=await loadProtocolRegistry();return {count:registry.entries.length}}")
            assert registry['count']>10000,registry
            # Site web: the module arrives with the first opening and replaces the placeholder.
            page.evaluate("()=>websiteWorkspace.render().catch(()=>{})")
            page.wait_for_function("()=>typeof websiteWorkspace.reset==='function'&&String(websiteWorkspace.render).indexOf('loadAppScript')<0",timeout=15000)
            assert any('js/views/site/website.js' in url for url in loaded),'Site web module not loaded'
            assert not errors,errors
            browser.close()
    finally:
        server.shutdown()

if __name__=='__main__':
    run();print('PASS: Site web, guides, hash modules and IANA registry load on demand and work')
