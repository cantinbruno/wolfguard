"""Headless: elements added to the page animate by themselves, redraws stay still, reduced motion turns it off."""
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright,expect
from original_app_test import Quiet,enter_code

ROOT=Path(__file__).resolve().parents[1]
ADD="()=>{const host=document.createElement('div');host.id='motionProbe';host.innerHTML='<section class=\"probe-card\">Nouvelle fonction</section>';document.querySelector('#content').prepend(host)}"
REDRAW="()=>{const host=document.querySelector('#motionProbe');host.innerHTML=host.innerHTML}"
COUNT="()=>new Promise(done=>setTimeout(()=>done(document.querySelector('.probe-card').getAnimations().length),30))"

def run():
    server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(ROOT/'docs')));Thread(target=server.serve_forever,daemon=True).start();origin=f'http://127.0.0.1:{server.server_port}'
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True)
            for motion in ('no-preference','reduce'):
                page=browser.new_context(reduced_motion=motion).new_page();errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
                page.goto(origin+'/');enter_code(page,'01234567',creating=True);expect(page.locator('#app')).to_be_visible(timeout=20000);page.wait_for_function('()=>!document.querySelector("#app").inert')
                page.wait_for_timeout(1500)
                page.evaluate(ADD);animated=page.evaluate(COUNT)
                assert (animated>0)==(motion=='no-preference'),(motion,animated)
                page.wait_for_timeout(1500);page.evaluate(REDRAW)
                assert page.evaluate(COUNT)==0,'a redraw must not replay the entrance'
                assert not errors,errors
            browser.close()
    finally:
        server.shutdown()

if __name__=='__main__':
    run();print('PASS: new elements animate by themselves, redraws and reduced motion stay still')
