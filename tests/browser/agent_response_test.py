"""Headless, real API: evidence and incident report from the poste record, isolation with its confirmation, threat search on the fleet."""
import time
from playwright.sync_api import expect
from account_ui_fixture import account_ui,ROOT
from site_fixture import open_security


def run():
    with account_ui() as (owner,context,origin,errors):
        ticket=owner.evaluate("WolfGuardCloud.agentRequest('agents/pair',{})")
        agent=owner.request.post(context.backend+'/api/agent/enroll',data={'code':ticket['code'],'name':'PC-Incident','platform':'win32'}).json();headers={'Authorization':'Agent '+agent['token']}
        owner.request.post(context.backend+'/api/agent/poll',data={'capabilities':['endpoint-protection-v1','endpoint-remediation-v1','endpoint-tools-v1','endpoint-response-v1']},headers=headers)
        report=lambda:{'collectedAt':int(time.time()*1000),'platform':'win32','provider':'WolfGuard','supported':True,'canEnforce':True,'antivirus':'enabled','realtime':'enabled','firewall':'enabled','signatures':'enabled','events':[],'warnings':[],'posture':{'lsassProtected':'no','llmnrDisabled':'yes','networkIsolated':'yes'}}
        # The agent side: take the next action and answer it.
        def reply(expected,**result):
            for _ in range(40):
                command=owner.request.post(context.backend+'/api/agent/edr/report',data=report(),headers=headers).json().get('command')
                if command:break
                owner.wait_for_timeout(250)
            assert command and command['action']==expected,(expected,command)
            assert owner.request.post(context.backend+'/api/agent/edr/result',data={'id':command['id'],'lease':command['lease'],'ok':True,**result},headers=headers).status==200
        owner.request.post(context.backend+'/api/agent/edr/report',data=report(),headers=headers)
        owner.set_viewport_size({'width':1440,'height':1000});open_security(owner)
        owner.locator('[data-fleet-agent]').first.click();expect(owner.locator('#agentDetailsPanel')).to_be_visible(timeout=20000)
        owner.locator('[data-record-tab=protection]').click()
        expect(owner.locator('[data-check-id=lsass] [data-agent-fix="harden-on:lsass"]')).to_be_visible()
        expect(owner.locator('[data-check-id=llmnr]')).to_have_attribute('data-status','pass')
        expect(owner.locator('[data-check-id=isolated] [data-agent-fix=net-release]')).to_be_visible()
        owner.locator('[data-record-tab=tools]').click();panel=owner.locator('[data-agent-maint]')
        panel.locator('[data-maint=tool-evidence]').click()
        reply('tool-evidence',message='Preuves rassemblées.',rows=[{'section':'Comptes','name':'<img src=x onerror=alert(1)>','detail':'actif','at':''},{'section':'Processus','name':'node.exe (12)','detail':'lancé par services.exe','at':'2027-01-01T10:00:00.000Z'}])
        expect(panel.locator('tbody')).to_contain_text('<img src=x',timeout=15000);expect(panel.locator('tbody img')).to_have_count(0)
        owner.screenshot(path=str(ROOT/'.cache/agent-response.png'),animations='disabled')
        panel.locator('[data-maint-report]').click();owner.locator('.app-dialog input,.app-dialog textarea').first.fill('Pièce jointe ouverte')
        with owner.expect_download(timeout=30000) as download:owner.locator('.app-dialog-submit').click()
        assert download.value.suggested_filename.startswith('WolfGuard-incident-')
        with open(download.value.path(),'rb') as pdf:assert pdf.read(5)==b'%PDF-'
        # Cutting a poste off the network asks first and says what stops working.
        panel.locator('[data-maint=net-isolate]').click();expect(owner.locator('.app-dialog')).to_contain_text('Internet, partages et imprimantes');owner.locator('.app-dialog-submit').click()
        reply('net-isolate',message='Poste isolé : seul WolfGuard reste joignable.')
        expect(panel.locator('.agent-maint-status')).to_contain_text('Poste isolé',timeout=15000)
        owner.set_viewport_size({'width':390,'height':844});owner.wait_for_timeout(400)
        assert owner.evaluate('document.documentElement.scrollWidth<=innerWidth')
        owner.screenshot(path=str(ROOT/'.cache/agent-response-phone.png'),animations='disabled')
        owner.set_viewport_size({'width':1440,'height':1000})
        owner.evaluate("document.querySelector('#agentDetailsClose,[data-agent-details-close]')?.click()")
        owner.locator('#agentsThreatSearch').click();owner.locator('#threatValue').fill('pas une menace');owner.locator('#threatRun').click()
        expect(owner.locator('#threatStatus')).to_contain_text('Saisis une empreinte')
        owner.locator('#threatValue').fill('hxxp://evil[.]example.com/x');owner.locator('#threatRun').click()
        reply('tool-search:evil.example.com',message='1 trace',rows=[{'kind':'Nom déjà résolu','name':'evil.example.com','detail':'192.0.2.1'}])
        expect(owner.locator('.threat-item[data-state=found]')).to_contain_text('evil.example.com',timeout=15000)
        expect(owner.locator('#threatStatus')).to_contain_text('Trouvé sur 1 poste')
        owner.screenshot(path=str(ROOT/'.cache/threat-search.png'),animations='disabled')
        assert not errors,errors
    print('PASS: evidence table escaped, incident PDF, confirmed isolation, threat search on the fleet and phone width')


if __name__=='__main__':run()
