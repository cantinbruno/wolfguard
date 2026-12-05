"""Headless: Site web outline, texts, menu and summary on a small mocked GitHub repository."""
import base64,json,os
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright,expect
from original_app_test import Quiet,enter_code

ROOT=Path(__file__).resolve().parents[1]
FILES={
 'index.html':'<html><head><title>Accueil</title></head><body><div id="header"></div><main><section><article><h1>Bienvenue chez nous, un titre volontairement tres long pour verifier qu il ne deborde jamais</h1><p>Un texte simple.</p><a href="/">Demander un audit</a></article><article><h2>Deuxieme <span>bloc</span></h2><p> </p></article></section></main><div id="footer"></div></body></html>',
 'includes/header.html':'<nav><ul class="menu"><li><a href="/">Accueil</a></li><li><a href="/outils.html">Outils</a></li><li><details><summary>A propos</summary><ul><li><a href="/">Contact</a></li></ul></details></li></ul></nav>',
 'includes/footer.html':'<footer><div class="footer-links"><a href="/">Mentions</a></div><p class="footer-copy">Copie</p></footer>'}

def github(route):
    path=route.request.url.split('api.github.com',1)[1].split('?')[0]
    if '/git/blobs/' in path: body={'content':base64.b64encode(list(FILES.values())[int(path.rsplit('/',1)[1])].encode()).decode()}
    elif '/git/trees/' in path: body={'tree':[{'type':'blob','path':name,'sha':str(i),'size':len(text)} for i,(name,text) in enumerate(FILES.items())]}
    elif path.endswith('/commits/main'): body={'sha':'a','commit':{'tree':{'sha':'t'},'author':{}}}
    elif path.endswith('/commits') or path.endswith('/builds'): body=[]
    elif path.endswith('/pages'): body={'status':'built'}
    else: body={'default_branch':'main'}
    route.fulfill(status=200,content_type='application/json',headers={'access-control-allow-origin':'*'},body=json.dumps(body))

def run():
    server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(ROOT/'docs')));Thread(target=server.serve_forever,daemon=True).start()
    shots=os.environ.get('WEBSITE_SHOTS')
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True);context=browser.new_context(viewport={'width':1440,'height':900},reduced_motion='reduce')
            context.route('https://api.github.com/**',github);page=context.new_page()
            errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
            page.goto(f'http://127.0.0.1:{server.server_port}/');enter_code(page,'01234567',creating=True);expect(page.locator('#app')).to_be_visible(timeout=20000);page.wait_for_function('()=>!document.querySelector("#app").inert')
            page.evaluate("()=>websiteWorkspace.render()")
            def shot(name):
                if shots: page.screenshot(path=f'{shots}/{name}.png')
            def open_panel(name): page.locator(f'.wb-menu [data-panel={name}]').click()
            expect(page.locator('.wb-menu [data-panel=plan]')).to_be_visible(timeout=15000)
            open_panel('plan');expect(page.locator('.wb-outhead').first).to_contain_text('Bienvenue',timeout=15000);expect(page.locator('.wb-outline li')).to_have_count(5);shot('plan')
            # Long titles stay inside the panel.
            assert page.evaluate("()=>{const box=document.querySelector('.wb-outline');return box.scrollWidth<=box.clientWidth}"),'outline overflows'
            open_panel('texts');field=page.locator('.wb-textfield textarea').first;expect(field).to_have_value(__import__('re').compile('^Bienvenue chez nous'));shot('textes')
            # One tab per block; blank texts and formatting inside a listed title are not repeated.
            page.locator('[data-text-tab="1"]').click();expect(page.locator('.wb-textfield')).to_have_count(1);expect(page.locator('.wb-textfield')).to_contain_text('Deuxieme bloc')
            open_panel('menu');label=page.locator('.wb-menuview [data-menu-label]');expect(label).to_have_value('Accueil',timeout=15000)
            label.fill('Début');expect(page.locator('[data-pick="top:0"] span')).to_have_text('Début')
            page.locator('.wb-menuview [data-menu-down]').click();expect(page.locator('[data-pick="top:1"]')).to_have_attribute('aria-expanded','true');expect(label).to_have_value('Début')
            page.locator('[data-pick="sub:2:0"]').click();expect(label).to_have_value('Contact')
            # A new sub-menu comes with one link, and deleting it asks first.
            page.locator('[data-menu-add=group]').click();expect(page.locator('[data-menu-group]')).to_have_value('Nouveau sous-menu');expect(page.locator('.wb-submenu')).to_have_count(2);shot('menu')
            page.locator('.wb-menuview [data-menu-del]').click();page.locator('.app-dialog-submit').click();expect(page.locator('.wb-submenu')).to_have_count(1)
            page.locator('[data-menu-add=top]').click();expect(label).to_have_value('Nouveau lien');page.locator('.wb-menuview [data-menu-del]').click();expect(page.locator('[data-pick^="top:"]')).to_have_count(3)
            page.locator('[data-menu-tab=foot]').click();page.locator('[data-menu-add=foot]').click();expect(label).to_have_value('Nouveau lien')
            page.locator('.wb-menuview [data-menu-del]').click();expect(page.locator('[data-pick^="foot:"]')).to_have_count(1)
            open_panel('code');expect(page.locator('.wb-main[data-view=code] #websiteSource')).to_have_value(__import__('re').compile('Bienvenue chez nous'),timeout=15000);shot('code')
            open_panel('settings');expect(page.locator('#websiteTitle')).to_be_visible();expect(page.locator('#websiteSource')).to_have_count(0)
            page.locator('.wb-menu [data-view=pages]').click();page.locator('[data-act=open-find]').click();page.locator('#websiteFind').fill('simple');expect(page.locator('.wb-hit')).to_have_count(1,timeout=15000)
            page.locator('.wb-menu [data-view=home]').click();expect(page.locator('.wb-ring b')).to_have_text(__import__('re').compile(r'^\d+$'),timeout=15000);expect(page.locator('.wb-checks li')).to_have_count(5);shot('bilan')
            assert not errors,errors
            browser.close()
    finally:
        server.shutdown()

if __name__=='__main__':
    run();print('PASS: Site web outline, texts, menu editing and health summary')
