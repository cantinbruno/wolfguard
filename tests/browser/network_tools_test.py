"""Headless, real API: network survey from the poste record (known devices, connected objects, advice), vulnerable program fixed,
suspicious link tool with a QR image, one-time secret, two-factor audit and foldable memo block."""
import time,base64
from playwright.sync_api import expect
from account_ui_fixture import account_ui,ROOT
from site_fixture import open_security


def run():
    with account_ui() as (owner,context,origin,errors):
        ticket=owner.evaluate("WolfGuardCloud.agentRequest('agents/pair',{})")
        agent=owner.request.post(context.backend+'/api/agent/enroll',data={'code':ticket['code'],'name':'PC-Reseau','platform':'win32'}).json();headers={'Authorization':'Agent '+agent['token']}
        owner.request.post(context.backend+'/api/agent/poll',data={'capabilities':['endpoint-protection-v1','endpoint-tools-v1','endpoint-network-v1']},headers=headers)
        report=lambda:{'collectedAt':int(time.time()*1000),'platform':'win32','provider':'WolfGuard','supported':True,'canEnforce':True,'antivirus':'enabled','realtime':'enabled','firewall':'enabled','signatures':'enabled','events':[],'warnings':[]}
        def reply(expected,**result):
            command=None
            for _ in range(40):
                command=owner.request.post(context.backend+'/api/agent/edr/report',data=report(),headers=headers).json().get('command')
                if command:break
                owner.wait_for_timeout(250)
            assert command and command['action']==expected,(expected,command)
            assert owner.request.post(context.backend+'/api/agent/edr/result',data={'id':command['id'],'lease':command['lease'],'ok':True,**result},headers=headers).status==200
        owner.request.post(context.backend+'/api/agent/edr/report',data=report(),headers=headers)
        owner.set_viewport_size({'width':1440,'height':1000});open_security(owner)
        owner.locator('[data-fleet-agent]').first.click();expect(owner.locator('#agentDetailsPanel')).to_be_visible(timeout=20000)
        owner.locator('[data-record-tab=tools]').click();panel=owner.locator('[data-agent-maint]')
        panel.locator('[data-maint=lan-devices]').click()
        reply('lan-devices',message='3 lignes',rows=[
            {'address':'192.168.1.1','mac':'AA:BB:CC:00:00:01','name':'Box','kind':'Box ou routeur','product':'Box','ports':'80, 443','alerts':'Chiffrement dépassé TLS 1.0 (port 443)','ok':False},
            {'address':'192.168.1.9','mac':'AC:BB:CC:00:00:02','name':'<b>cam</b>','kind':'Caméra','product':'IP Camera','ports':'554','alerts':'','ok':True},
            {'address':'192.168.1.5','mac':'AC:BB:CC:00:00:03','name':'PC','kind':'PC Windows','product':'','ports':'445','alerts':'','ok':True}])
        expect(panel.locator('.network-advice')).to_contain_text('à part',timeout=15000);expect(panel.locator('.network-objects')).to_contain_text('<b>cam</b>')
        known=panel.locator('[data-maint-known="AC:BB:CC:00:00:02"]');expect(known).to_have_text('Inconnu');known.click();expect(known).to_have_text('Connu')
        owner.screenshot(path=str(ROOT/'.cache/network-devices.png'),animations='disabled')
        owner.set_viewport_size({'width':390,'height':844});owner.wait_for_timeout(300)
        assert owner.evaluate('document.documentElement.scrollWidth<=innerWidth')
        owner.set_viewport_size({'width':1440,'height':1000})
        # Factory passwords: never without the question about who owns the device.
        panel.locator('[data-maint="lan-defaults:192.168.1.1"]').click();expect(owner.locator('.app-dialog')).to_contain_text('t’appartient');owner.keyboard.press('Escape')
        owner.evaluate("document.querySelector('#agentDetailsClose,[data-agent-details-close]')?.click()")

        owner.locator('.workspace-section-button[data-section=tools]').click();owner.wait_for_function('()=>!sectionTransition.active')
        owner.locator('[data-toolbox-nav=suspect]').click();owner.wait_for_function('()=>!sectionTransition.active')
        png=owner.evaluate("""async()=>{const qr=qrcodegen.QrCode.encodeText('https://exemple.fr/<i>x',qrcodegen.QrCode.Ecc.MEDIUM),c=document.createElement('canvas'),s=8;c.width=c.height=(qr.size+8)*s;const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.fillStyle='#000';for(let y=0;y<qr.size;y++)for(let x=0;x<qr.size;x++)if(qr.getModule(x,y))g.fillRect((x+4)*s,(y+4)*s,s,s);return c.toDataURL('image/png').split(',')[1]}""")
        owner.locator('#suspectImage').set_input_files({'name':'qr.png','mimeType':'image/png','buffer':base64.b64decode(png)})
        expect(owner.locator('.suspect-code')).to_have_text('https://exemple.fr/<i>x',timeout=15000);expect(owner.locator('#suspectForm input[type=text]')).to_have_value('https://exemple.fr/<i>x')
        owner.locator('#suspectForm input[type=text]').fill('192.168.1.1');owner.locator('#suspectForm button[type=submit]').click()
        expect(owner.locator('#suspectError')).to_contain_text('IP publique',timeout=15000)
        owner.screenshot(path=str(ROOT/'.cache/suspect-tool.png'),animations='disabled')

        owner.evaluate("(async()=>{await put('items',{id:uid(),type:'vault',title:'Forge',vaultBlobEnc:await encSecret(JSON.stringify({username:'moi',password:'x',url:'https://github.com/login',notes:'',totp:'',custom:[]})),encryptionVersion:2,tags:[],folderId:workspaceRootFolder('vault'),favorite:false,createdAt:now(),updatedAt:now()})})()")
        owner.locator('.workspace-section-button[data-section=vault]').click();owner.wait_for_function('()=>!sectionTransition.active')
        owner.get_by_role('button',name='Double authentification disponible').click();expect(owner.locator('#twoFactorAudit')).to_contain_text('Forge',timeout=15000);owner.evaluate('closeModal()')
        owner.get_by_role('button',name='Secret à lecture unique').click();owner.locator('#secretShareText').fill('code 4821');owner.locator('#shareCreate').click()
        expect(owner.locator('#shareLink')).to_be_visible(timeout=15000);link=owner.locator('#shareLink').input_value();assert '4821' not in link and '#' in link
        owner.evaluate('closeModal()')

        owner.evaluate("(async()=>{await put('items',{id:'fold',type:'memo',title:'Longue fiche',content:'<p>Début</p><details open><summary>Suite</summary><p>Caché</p></details>',tags:[],folderId:null,createdAt:now(),updatedAt:now()})})()")
        assert owner.evaluate("prepareReaderContent.length")>=1
        assert owner.evaluate("memoBlocksToMarkdown(htmlToMemoBlocks('<details><summary>Suite</summary><p>Caché</p></details>'))")=='### Suite\n\nCaché\n'
        owner.locator('.workspace-section-button[data-section=library]').click();owner.wait_for_function('()=>!sectionTransition.active');owner.evaluate('newLibraryItem()')
        owner.locator('#richEditor').click();owner.get_by_role('button',name='Bloc repliable').click();expect(owner.locator('#richEditor details[open] summary')).to_have_text('Titre du bloc')
        owner.screenshot(path=str(ROOT/'.cache/fold-block.png'),animations='disabled')
        assert not errors,errors
    print('PASS: network survey with known devices and advice, QR code read without opening, private address refused, one-time secret, two-factor audit, foldable block')


if __name__=='__main__':run()
