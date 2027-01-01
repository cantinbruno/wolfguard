"""Headless: Site web outline, texts, menu and summary on a small mocked GitHub repository."""
import base64,json,os
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright,expect
from original_app_test import Quiet,enter_code

ROOT=Path(__file__).resolve().parents[2]
FILES={
 'index.html':'<html><head><title>Accueil</title></head><body><div id="header"></div><main><section><article><h1>Bienvenue chez nous, un titre volontairement tres long pour verifier qu il ne deborde jamais</h1><p>Un texte simple.</p><a href="/">Demander un audit</a></article><article><h2>Deuxieme <span>bloc</span></h2><p> </p></article></section></main><div id="footer"></div></body></html>',
 'includes/header.html':'<nav><ul class="menu"><li><a href="/">Accueil</a></li><li><a href="/outils.html">Outils</a></li><li><details><summary>A propos</summary><ul><li><a href="/">Contact</a></li></ul></details></li></ul></nav>',
 'includes/footer.html':'<footer><div class="footer-links"><a href="/">Mentions</a></div><p class="footer-copy">Copie</p></footer>'}

SHOP={'worker.mjs':'','products.json':json.dumps({'name':'Essai','products':[{'id':'a','name':'Lampe </script> lune','price':10,'link':'https://buy.stripe.com/test_a'}]}),
 'index.html':'<html><head><meta http-equiv="Content-Security-Policy" content="default-src \'self\'"><link rel="stylesheet" href="boutique.css"></head><body><h1><span>Bon</span> <span class="glow">jour</span></h1><p id="nom"></p><h2>Nos produits</h2><i>Nos produits</i><b>1</b><script src="boutique.js"></script></body></html>',
 'boutique.css':':root{--bg:#070b16;--a:#22d3ee}p{color:red}','boutique.js':"(async()=>{document.getElementById('nom').textContent=(await (await fetch('products.json')).json()).products[0].name})()"}
SENT=[]
REPO={'full_name':'cantinbruno/essai','name':'essai','html_url':'https://github.com/cantinbruno/essai','private':True,'archived':False,'default_branch':'main','has_pages':True,'pushed_at':'2026-12-01T00:00:00Z'}

def github(route):
    path=route.request.url.split('api.github.com',1)[1].split('?')[0]
    if '/git/blobs/' in path and '/boutique/' not in path: body={'content':base64.b64encode(list(FILES.values())[int(path.rsplit('/',1)[1])].encode()).decode()}
    elif '/git/trees/' in path: body={'tree':[{'type':'blob','path':name,'sha':str(i),'size':len(text)} for i,(name,text) in enumerate(FILES.items())]}
    elif path.endswith('/commits/main'): body={'sha':'a','commit':{'tree':{'sha':'t'},'author':{}}}
    elif path.endswith('/commits') or path.endswith('/builds'): body=[]
    elif path.endswith('/pages'): body={'status':'built'}
    else: body={'default_branch':'main'}
    if route.request.method in ('POST','PUT','PATCH'): SENT.append((route.request.method,path,route.request.post_data_json if route.request.post_data else None))
    shop='/boutique/' in path
    if shop and '/git/trees/' in path: body={'tree':[{'type':'blob','path':name if name=='worker.mjs' else 'site/'+name,'sha':'shop-'+name,'size':len(text)} for name,text in SHOP.items()]}
    elif shop and '/git/blobs/' in path: body={'content':base64.b64encode(SHOP[path.rsplit('/shop-',1)[1]].encode()).decode()}
    elif shop and '/git/ref/' in path: body={'object':{'sha':'a'}}
    elif route.request.method=='POST': body={'sha':'n'}
    elif path=='/user/repos': body=[REPO]
    elif path.endswith('/runs'): body={'workflow_runs':[{'id':7,'name':'CI','head_branch':'main','head_sha':'c1','event':'push','status':'completed','conclusion':'failure','created_at':'2026-12-01T00:00:00Z','html_url':'https://github.com/x'}]}
    elif path.endswith('/pulls'): body=[{'number':3,'title':'Mise a jour <b>','html_url':'https://github.com/x','user':{'login':'bot'},'updated_at':'2026-12-01T00:00:00Z'}]
    elif path.endswith('/pulls/3'): body={'title':'Mise a jour','mergeable_state':'unstable','head':{'sha':'abc'},'base':{'ref':'main'}}
    elif path.endswith('/actions/secrets'): body={'secrets':[{'name':'STRIPE_SECRET_KEY','updated_at':'2026-12-31T09:00:00Z'},{'name':'AUTRE_CLE','updated_at':'2026-12-31T09:00:00Z'}]}
    elif path.endswith('/essai/commits'): body=[{'sha':'c1','html_url':'https://github.com/x','commit':{'message':'Un changement <i>\n\nsuite','author':{'date':'2026-12-01T00:00:00Z'}}}]
    if path.endswith('/pages'): body={'status':'built','html_url':'https://www.example.test/'}
    route.fulfill(status=200,content_type='application/json',headers={'access-control-allow-origin':'*'},body=json.dumps(body))

def run():
    server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(ROOT/'docs')));Thread(target=server.serve_forever,daemon=True).start()
    shots=os.environ.get('WEBSITE_SHOTS')
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True);context=browser.new_context(viewport={'width':1440,'height':900},reduced_motion='reduce')
            context.route('https://api.github.com/**',github)
            module=(ROOT/'docs/js/views/site/website.js').read_text(encoding='utf-8')
            for old,new in [("const cloudOn = () => ","const cloudOn = () => !!window.__stats || "),("WolfGuardCloud.agentRequest('website/stats","window.__stats('website/stats")]:
                assert old in module,old
                module=module.replace(old,new)
            page=context.new_page()
            errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
            page.goto(f'http://127.0.0.1:{server.server_port}/');enter_code(page,'01234567',creating=True);expect(page.locator('#app')).to_be_visible(timeout=20000);page.wait_for_function('()=>!document.querySelector("#app").inert')
            page.evaluate(module);page.evaluate("()=>websiteWorkspace.render()")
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
            page.locator('.wb-menu [data-view=home]').click();expect(page.locator('.wb-kpi strong').last).to_contain_text(__import__('re').compile(r'^\d+/100$'),timeout=15000);expect(page.locator('.wb-checks li')).to_have_count(2);expect(page.locator('.wb-home .wb-recent,.wb-home .wb-actions')).to_have_count(0);shot('bilan')
            # Dashboard with a connected account: figures of the period, compared with the previous one.
            page.evaluate("""()=>{const day=n=>new Date(Date.now()-n*864e5).toISOString().slice(0,10);window.__stats=async path=>{const days=Number(path.split('days=')[1]),rows=[...Array(days)].map((_,i)=>({day:day(days-1-i),hits:i%9+8}));
              return {days,since:day(days-1),total:rows.reduce((a,r)=>a+r.hits,0),perDay:rows,pages:[{name:'/',hits:90},{name:'/outils/dns',hits:40}],referrers:[{name:'google.com',hits:80}],countries:[{name:'FR',hits:100}],origins:['https://www.example.test']}}}""")
            page.locator('.wb-menu [data-view=pages]').click();page.locator('.wb-menu [data-view=home]').click()
            expect(page.locator('.wb-kpi')).to_have_count(4,timeout=15000);expect(page.locator('.wb-curve')).to_be_visible();expect(page.locator('.wb-donut')).to_be_visible();shot('dashboard')
            page.locator('.wb-menu [data-view=images]').click();expect(page.locator('[data-identity=logo]')).to_have_count(1);page.locator('.wb-menu [data-view=home]').click()
            page.locator('[data-period="7"]').click();expect(page.locator('.wb-kpi small').first).to_have_text('Visites · 7 j')
            # A 404 page is created from the home page, in its look, and stays out of the plan du site.
            page.evaluate("async()=>{await put('settings',{key:'website.config',value:{repo:'cantinbruno/wavetools',tokenEnc:await encSecret('jeton-de-test')}});await websiteWorkspace.render()}")
            expect(page.locator('.wb-menu [data-view=pages]')).to_be_visible(timeout=15000)
            page.locator('.wb-menu [data-view=pages]').click();page.locator('[data-act=page-404]').click();expect(page.locator('#websiteTitle')).to_have_value('Page introuvable',timeout=15000)
            page.locator('.wb-menu [data-view=pages]').click();expect(page.locator('[data-act=page-404]')).to_have_count(0)
            # The shop is a second site of the same editor: preview with its products, texts, products and colours, one publication.
            page.evaluate("()=>websiteWorkspace.render()");page.locator('[data-site=shop]').click();inside=page.frame_locator('iframe#websiteSiteFrame').frame_locator('iframe')
            expect(page.locator('[data-site=shop]')).to_have_attribute('aria-pressed','true');expect(inside.locator('#nom')).to_have_text('Lampe </script> lune',timeout=15000);expect(page.locator('.wb-menu [data-panel=menu]')).to_have_count(0);shot('boutique')
            page.locator('.wb-menu [data-panel=texts]').click();field=page.locator('.wb-textfield textarea').first;expect(field).to_be_visible(timeout=15000);field.fill('Un nouveau titre');expect(page.locator('[data-pub-count]')).to_have_text('1',timeout=15000)
            page.locator('.wb-menu [data-view=shop]').click();price=page.locator('[data-shop=price]');expect(price).to_have_value('10',timeout=15000);price.fill('12');expect(page.locator('[data-pub-count]')).to_have_text('2');price.fill('10');expect(page.locator('[data-pub-count]')).to_have_text('1');price.fill('12')
            page.locator('[data-shop=color][data-index=bg]').fill('#112233');expect(page.locator('[data-pub-count]')).to_have_text('3');shot('produits')
            page.locator('[data-shop=link]').fill('https://evil.example');page.locator('[data-pub-btn]').click();page.locator('[data-act=publish]').click();expect(page.locator('.wb-error')).to_contain_text('lien Stripe');assert not SENT,SENT
            page.locator('.wb-menu [data-view=shop]').click();page.locator('[data-shop=link]').fill('https://buy.stripe.com/test_a');page.locator('[data-pub-btn]').click();page.locator('[data-act=publish]').click()
            expect(page.locator('.app-dialog')).to_contain_text('avec 1 produit');page.locator('.app-dialog-submit').click()
            page.wait_for_timeout(400)
            if page.locator('.app-dialog-submit').count(): page.locator('.app-dialog-submit').click()
            expect(page.locator('.wb-ok')).to_contain_text('La boutique se met à jour',timeout=15000)
            blobs=[base64.b64decode(body['content']).decode() for _,path,body in SENT if path.endswith('/git/blobs')];assert len(blobs)==3 and any('Un nouveau titre' in b for b in blobs) and any('"price": 12' in b for b in blobs) and any('--bg:#112233;--a:#22d3ee' in b for b in blobs),blobs
            assert all('/boutique/' in path for _,path,_ in SENT) and SENT[-1][1].endswith('/publier.yml/dispatches'),SENT
            trees=[body['tree'] for _,path,body in SENT if path.endswith('/git/trees')];assert all(entry['path'].startswith('site/') for tree in trees for entry in tree),trees
            # The sales are a tab of the shop; they are kept, and nothing of the former E-commerce section is left.
            page.locator('.wb-menu [data-view=sales]').click();sales=page.locator('#websiteSales');expect(sales.locator('h1')).to_have_text('Ventes')
            form=sales.locator('[data-ecom-form]');form.locator('[name=name]').fill('Webcam');form.locator('[name=cost]').fill('16,80');form.locator('[name=price]').fill('39,90');form.locator('button').click()
            expect(sales.locator('.ecom-table').last).to_contain_text('Webcam');sales.locator('[data-act="orders+"]').click();expect(sales.locator('.ecom-card').first).not_to_contain_text('0,00');shot('ventes')
            # Paperwork: Stripe file into the receipts book, invoice, return, credit note, parcel.
            csv='id,Description,Created date (UTC),Amount,Amount Refunded,Currency,Status\npy_1,Webcam,'+page.evaluate("new Date().toISOString().slice(0,10)")+' 10:00,39.90,0.00,eur,Paid'
            sales.locator('[data-ecom-stripe-file]').set_input_files({'name':'s.csv','mimeType':'text/csv','buffer':csv.encode()});expect(sales.locator('[data-led=invoice]')).to_have_text('Faire la facture')
            sales.locator('[data-led=invoice]').click();expect(page.get_by_text('Remplis d’abord ton identité')).to_be_visible()
            seller=sales.locator('[data-led-form=seller]')
            for name,value in (('name','Jean Test'),('address','1 rue Exemple'),('siret','732 829 320 00074')):seller.locator('[name='+name+']').fill(value)
            seller.locator('button').click();expect(sales.locator('[data-led-form=seller] [name=siret]')).to_have_value('73282932000074')
            sales.locator('[data-led=invoice]').click();page.locator('.app-dialog input').fill('<b>Client</b>');page.keyboard.press('Enter')
            expect(page.locator('.app-dialog')).to_contain_text('Adresse du client');page.locator('.app-dialog input').fill('2 rue Exemple')
            with page.expect_download(timeout=30000) as got:page.keyboard.press('Enter')
            assert got.value.suggested_filename.startswith('Facture-') and got.value.suggested_filename.endswith('-0001.pdf')
            expect(sales.locator('[data-led=invoice-open]')).to_contain_text('-0001')
            back=sales.locator('[data-led-form=return]');back.locator('[name=reason]').fill('Ne convient pas');back.locator('button').click()
            sales.locator('[data-led=return-next]').click();expect(sales.locator('[data-led=return-next]')).to_have_text('Remboursé au client');sales.locator('[data-led=return-next]').click()
            with page.expect_download(timeout=30000) as got:sales.locator('[data-led=invoice]').click()
            assert got.value.suggested_filename.startswith('Avoir-') and got.value.suggested_filename.endswith('-0002.pdf')
            sales.locator('[data-act=tracking]').click();page.locator('.app-dialog input').fill('LP00123456789FR');page.keyboard.press('Enter');expect(sales.locator('a[href*="17track"]')).to_contain_text('LP00123456789FR')
            sales.locator('[data-led=sku]').first.click();page.locator('.app-dialog input').fill('CJBX114967801AZ');page.keyboard.press('Enter');expect(sales.get_by_text('pas encore relevé')).to_be_visible()
            sales.locator('[data-led=cj]').click();expect(page.get_by_text('Ajoute ta clé CJ').first).to_be_visible();shot('ventes-papiers')
            assert page.locator('[data-section=ecommerce]').count()==0
            page.locator('.wb-menu [data-view=shop]').click();expect(page.locator('[data-shop=price]')).to_be_visible(timeout=15000);page.locator('.wb-menu [data-view=sales]').click();expect(sales.locator('.ecom-table').last).to_contain_text('Webcam')
            page.locator('[data-site=main]').click();expect(page.locator('.wb-menu [data-view=home]')).to_be_visible(timeout=15000);expect(page.locator('.wb-menu [data-view=sales]')).to_have_count(0)
            # GitHub lives in the settings: titles are escaped, and merging warns about failing tests and pins the reviewed commit.
            page.locator('#settingsBtn').click();page.locator('#settings-tab-github').click();hub=page.locator('#settingsGithub');expect(hub).to_contain_text('Mise a jour <b>',timeout=15000);expect(hub.locator('.hub-detail')).to_contain_text('Un changement <i>');expect(hub.locator('.hub-repo')).to_contain_text('Tests en échec');page.wait_for_timeout(700);shot('github')
            page.locator('[data-gh=merge]').click();expect(page.locator('.app-dialog')).to_contain_text('des tests échouent');page.locator('.app-dialog-submit').click()
            expect(hub.locator('[role=status]')).to_contain_text('acceptée');assert SENT[-1]==('PUT','/repos/cantinbruno/essai/pulls/3/merge',{'sha':'abc'}),SENT
            page.locator('[data-gh=rerun]').click();expect(hub.locator('[role=status]')).to_contain_text('relancés')
            hub.locator('.hub-token summary').click();hub.locator('input[name=token]').fill('nouveau');hub.locator('button[type=submit]').click();expect(hub.locator('[role=status]')).to_contain_text('Jeton enregistré')
            # API keys: encrypted at rest, replaced and deleted from the same screen. The schema is drawn in the settings.
            page.locator('#settings-tab-keys').click();keys=page.locator('#settingsKeys');expect(keys.locator('.api-key-row',has_text='Paiements de la boutique')).to_contain_text('En place',timeout=15000);expect(keys.locator('.api-key-row',has_text='CLOUDFLARE_API_TOKEN').first).to_contain_text('Manquante');expect(keys).to_contain_text('AUTRE_CLE');page.wait_for_timeout(400);shot('cles');keys.locator('[data-key-act=add]').click();form=keys.locator('form');form.locator('[name=service]').select_option('stripe');expect(keys).to_contain_text('Checkout Sessions')
            form.locator('[name=name]').fill('Boutique <b>');form.locator('[name=key]').fill('valeur-secrete');form.locator('[name=until]').fill('2020-01-02');form.locator('button').click()
            expect(keys.locator('.api-key-saved')).to_contain_text('Boutique <b>');expect(keys.locator('.api-key-saved .api-key-state')).to_contain_text('expirée')
            saved=page.evaluate("async()=>JSON.stringify(await get('settings','api.keys'))");assert 'valeur-secrete' not in saved and 'stripe' in saved,saved;page.wait_for_timeout(100)
            keys.locator('[data-key-act=replace]').click();page.locator('.app-dialog-input').fill('autre-secret');page.locator('.app-dialog-submit').click();page.wait_for_timeout(400);page.locator('.app-dialog-submit').click();expect(keys.locator('[role=status]')).to_contain_text('remplacée')
            assert page.evaluate("async()=>decSecret((await get('settings','api.keys')).value.keys[0].enc)")=='autre-secret'
            keys.locator('[data-key-act=delete]').click();page.locator('.app-dialog-submit').click();expect(keys.locator('.api-key-saved')).to_have_count(0)
            page.locator('#settings-tab-schema').click();expect(page.locator('#settingsSchema svg')).to_be_visible();page.wait_for_timeout(500);shot('schema')
            assert page.evaluate("()=>{const m=document.querySelector('.settings-main'),s=document.querySelector('#settingsSchema svg').getBoundingClientRect();return m.scrollHeight<=m.clientHeight&&s.width>innerWidth*.75&&s.bottom<=innerHeight}"),'the diagram fills the window without scrolling'
            assert not errors,errors
            browser.close()
    finally:
        server.shutdown()

if __name__=='__main__':
    run();print('PASS: Site web outline, texts, menu editing and health summary')
