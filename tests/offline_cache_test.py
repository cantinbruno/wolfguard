"""Headless: versioned files are kept by the service worker, the API is never cached, opening times are measured."""
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright,expect
from original_app_test import Quiet,enter_code

ROOT=Path(__file__).resolve().parents[1]

def run():
    server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(ROOT/'docs')));Thread(target=server.serve_forever,daemon=True).start();origin=f'http://127.0.0.1:{server.server_port}/'
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True);page=browser.new_page(reduced_motion='reduce')
            errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
            page.goto(origin);enter_code(page,'01234567',creating=True);expect(page.locator('#app')).to_be_visible(timeout=20000)
            page.wait_for_function("navigator.serviceWorker.controller||navigator.serviceWorker.ready.then(()=>true)",timeout=15000)
            times=page.evaluate("JSON.parse(localStorage.getItem('wg-open-times'))")
            assert len(times['boot'])==1 and len(times['unlock'])==1 and times['unlock'][0]>0,times
            page.reload();page.wait_for_function("navigator.serviceWorker.controller!==null",timeout=15000)
            page.wait_for_function("caches.open('wolfguard-files').then(c=>c.keys()).then(k=>k.length>3)",timeout=15000)
            kept=page.evaluate("caches.open('wolfguard-files').then(c=>c.keys()).then(k=>k.map(r=>r.url))")
            assert all('wg=' in url and '/api/' not in url for url in kept),kept
            # Read from the device: the same file is answered even when the site no longer serves it.
            url=next(u for u in kept if u.endswith('.js') or '.js?' in u)
            server.shutdown()
            assert page.evaluate("url=>fetch(url).then(r=>r.ok)",url)
            assert not errors,errors
            browser.close()
    finally:
        server.server_close()
    print('PASS: versioned files kept on the device, API untouched, opening times recorded')

if __name__=='__main__':run()
