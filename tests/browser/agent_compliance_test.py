"""Headless, real API: an agent reports its posture and software; the poste record shows compliance and inventory."""
import time
import os
os.environ["WG_TEST_CERTFR"]="1"
from playwright.sync_api import expect
from account_ui_fixture import account_ui,ROOT
from site_fixture import open_security


def run():
    with account_ui() as (owner,context,origin,errors):
        ticket=owner.evaluate("WolfGuardCloud.agentRequest('agents/pair',{})")
        enrolled=owner.request.post(context.backend+'/api/agent/enroll',data={'code':ticket['code'],'name':'PC-Conformite','platform':'win32'});assert enrolled.status==200
        agent=enrolled.json();headers={'Authorization':'Agent '+agent['token']}
        owner.request.post(context.backend+'/api/agent/poll',data={'capabilities':['endpoint-protection-v1','endpoint-remediation-v1','endpoint-clean-v1']},headers=headers)
        now=int(time.time()*1000)
        report={'collectedAt':now,'platform':'win32','provider':'WolfGuard Antivirus / ClamAV','supported':True,'canEnforce':True,'antivirus':'enabled','realtime':'enabled','firewall':'disabled','signatures':'enabled','events':[],'warnings':[],
          'inventory':{'gpus':[{'name':'NVIDIA GeForce RTX 4060 Ti','memoryBytes':4293918720,'driver':'32.0.16.2101'}],'boardModel':'ASUS PRIME B760','firmware':'UEFI','biosVersion':'0403','serialNumber':'SN000001','chassis':'Poste fixe','memoryModules':[{'capacity':17179869184,'speed':3200,'manufacturer':'Corsair'},{'capacity':17179869184,'speed':3200,'manufacturer':'Corsair'}],'memorySlots':4,'physicalDisks':[{'name':'NVMe CT1000P3SSD8','kind':'SSD','size':1000204886016,'health':'Healthy'}],'installDate':'2025-01-17','gateway':'192.168.1.1','dnsServers':['1.1.1.1'],'addresses':['192.168.1.20'],'adapters':[{'name':'Ethernet','mac':'AA-BB-CC-DD-EE-FF','speed':'1 Gbps'}],'hostname':'PC-Conformite','os':'Windows 11','cpu':'Test CPU','logicalProcessors':8,'memoryBytes':17179869184,'bootTime':'2026-11-01T08:00:00.000Z','drives':[{'name':'C:','size':1000000000000,'free':40000000000}]},
          'posture':{'diskEncryption':'no','secureBoot':'yes','tpm':'unknown','pendingReboot':'no','rdpEnabled':'yes','uacEnabled':'yes','autoLogon':'no','guestEnabled':'no','smb1Enabled':'no','autoUpdates':'yes','lastUpdateAt':now-5*86400000,'localAdmins':2,'listeningPorts':30,'screenLockSeconds':600,'asrMode':'audit'}}
        assert owner.request.post(context.backend+'/api/agent/edr/report',data=report,headers={**headers,'CF-Connecting-IP':'203.0.113.9'}).status==200
        software={'collectedAt':now,'total':5,'items':[{'name':'OpenSSH','version':'9.2p1','publisher':'OpenBSD'},{'name':'Mozilla Firefox','version':'130.0','publisher':'Mozilla'},{'name':'7-Zip','version':'23.01','publisher':'Igor Pavlov'},{'name':'Visual Studio Code','version':'1.95','publisher':'Microsoft'},{'name':'Zoom','version':'6.0','publisher':'Zoom'}]}
        assert owner.request.post(context.backend+'/api/agent/edr/software',data=software,headers=headers).status==200
        owner.set_viewport_size({'width':1440,'height':1000})
        open_security(owner)
        # Right-click on a poste or on its section switches its protection off and back on.
        row=owner.locator('[data-agent-row]').first;expect(row).to_be_visible(timeout=20000)
        owner.locator('#agentsFiltersMenu summary').click();expect(owner.locator('#agentsPlatform')).to_be_visible()
        owner.screenshot(path=str(ROOT/'.cache/agents-toolbar.png'),animations='disabled')
        owner.keyboard.press('Escape');expect(owner.locator('#agentsPlatform')).to_be_hidden()
        row.locator('[data-fleet-agent]').first.click(button='right');owner.locator('[data-fleet-action="protection:off"]').click();owner.locator('.app-dialog-submit').click()
        expect(row).to_contain_text('Désactivée',timeout=20000)
        owner.locator('[data-group-toggle]').first.click(button='right');owner.locator('[data-section-action=protection-on]').click();owner.locator('.app-dialog-submit').click()
        expect(row).not_to_contain_text('Désactivée',timeout=20000)
        owner.locator('[data-fleet-agent]').first.click();expect(owner.locator('#agentDetailsPanel')).to_be_visible()
        owner.wait_for_timeout(1500);owner.screenshot(path=str(ROOT/'.cache/agent-record-overview.png'),animations='disabled')
        owner.locator('[data-record-tab=overview]').click();owner.wait_for_timeout(500);owner.screenshot(path=str(ROOT/'.cache/agent-details.png'),animations='disabled')
        # Priorities offer one-click fixes: the request is confirmed, queued for the agent, and its outcome appears in the activity.
        owner.locator('[data-record-tab=protection]').click()
        expect(owner.locator('[data-check-id=firewall]')).to_contain_text('Pare-feu')
        expect(owner.locator('[data-check-id=firewall] [data-agent-fix=enable-protection]')).to_be_enabled()
        fix=owner.locator('[data-check-id=rdp] [data-agent-fix=fix-rdp]');expect(fix).to_be_enabled()
        fix.click();expect(owner.locator('.app-dialog')).to_contain_text('RDP');owner.locator('.app-dialog-submit').click()
        expect(owner.locator('[data-check-id=rdp] [data-agent-fix=fix-rdp]')).to_have_text('Demandée…',timeout=15000)
        reply=owner.request.post(context.backend+'/api/agent/edr/report',data={**report,'collectedAt':now+1000},headers={**headers,'CF-Connecting-IP':'203.0.113.9'}).json()
        assert reply['command']['action']=='fix-rdp',reply
        assert owner.request.post(context.backend+'/api/agent/edr/result',data={'id':reply['command']['id'],'lease':reply['command']['lease'],'ok':True,'message':'Bureau à distance désactivé.'},headers=headers).status==200
        owner.locator('#agentDetailsRefresh').click()
        owner.locator('[data-record-tab=journal]').click();expect(owner.locator('.agent-timeline-list')).to_contain_text('Désactivation du bureau à distance',timeout=20000);owner.locator('[data-record-tab=overview]').click();expect(owner.locator('.agent-activity')).to_have_count(0)
        # The hero shows the compliance score; the tab lists every check with its advice.
        expect(owner.locator('.agent-compliance-summary')).to_have_attribute('data-grade',__import__('re').compile('good|fair|poor'),timeout=15000)
        owner.locator('[data-record-tab=protection]').click()
        expect(owner.locator('.agent-compliance-summary')).to_be_visible()
        expect(owner.locator('[data-check-id=firewall]')).to_have_attribute('data-status','fail')
        expect(owner.locator('[data-check-id=diskEncryption]')).to_have_attribute('data-status','fail');expect(owner.locator('[data-check-id=diskEncryption]')).to_contain_text('BitLocker')
        expect(owner.locator('[data-check-id=rdp]')).to_have_attribute('data-status','warn')
        expect(owner.locator('[data-check-id=tpm]')).to_have_attribute('data-status','unknown')
        expect(owner.locator('[data-check-id=secureBoot]')).to_have_attribute('data-status','pass')
        expect(owner.locator('#agentRecord-overview .agent-resource-bar[data-level=bad]')).to_have_count(1)
        owner.locator('[data-record-tab=overview]').click()
        for label in ['Adresse IP publique','Adresses IP privées','Passerelle','Serveurs DNS']:expect(owner.locator('#agentRecord-overview')).to_contain_text(label)
        expect(owner.locator('#agentRecord-overview')).to_contain_text('203.0.113.9')
        expect(owner.locator('#agentRecord-overview')).to_contain_text('AA-BB-CC-DD-EE-FF')
        for text in ['NVIDIA GeForce RTX 4060 Ti','2 × 16 Go · 3200 MHz · 2 / 4 emplacements','NVMe CT1000P3SSD8','en bonne santé','ASUS PRIME B760','SN000001','Poste fixe']:expect(owner.locator('#agentRecord-overview')).to_contain_text(text)
        expect(owner.locator('#agentRecord-overview .agent-priorities, #agentRecord-overview .agent-record-counters, #agentRecord-overview .agent-record-checks')).to_have_count(0)
        owner.locator('[data-record-tab=protection]').click()
        owner.screenshot(path=str(ROOT/'.cache/agent-compliance.png'),animations='disabled')
        # The BitLocker recovery key sent by the agent is shown only on demand, on the poste record.
        recovery='-'.join(['123456']*8)
        assert owner.request.post(context.backend+'/api/agent/edr/recovery',data={'keys':[{'drive':'C:','id':'{0000000A-1111-2222-3333-444444444444}','key':recovery}]},headers=headers).status==200
        expect(owner.locator('.agent-recovery-panel')).not_to_contain_text(recovery)
        owner.locator('[data-check-id=diskEncryption] [data-recovery-toggle]').click();expect(owner.locator('[data-check-id=diskEncryption]')).to_contain_text(recovery,timeout=15000)
        owner.locator('.agent-recovery-panel').scroll_into_view_if_needed();owner.screenshot(path=str(ROOT/'.cache/agent-recovery.png'),animations='disabled')
        owner.locator('[data-recovery-toggle]').click();expect(owner.locator('.agent-recovery-panel')).not_to_contain_text(recovery)
        # The CERT-FR analysis starts by itself: the software tab has not been opened yet.
        expect(owner.locator('[data-check-id=vulns]')).to_have_attribute('data-status',__import__('re').compile('pass|warn|fail'),timeout=30000)
        # Software inventory: loaded on demand, searchable.
        owner.locator('[data-record-tab=software]').click()
        expect(owner.locator('.agent-software-table')).to_contain_text('Mozilla Firefox',timeout=15000)
        expect(owner.locator('.agent-software-bar')).to_contain_text('5 sur 5')
        owner.locator('[data-software-search]').fill('microsoft');expect(owner.locator('.agent-software-table [role=row]:not(.agent-software-head)')).to_have_count(1)
        expect(owner.locator('.agent-software-bar')).to_contain_text('1 sur 5')
        owner.screenshot(path=str(ROOT/'.cache/agent-software.png'),animations='disabled')
        # Anti-ransomware rules are offered as a fix; unreachable agents are flagged from their last contact.
        expect(owner.locator('[data-check-id=asr]')).to_have_attribute('data-status','warn')
        owner.locator('[data-record-tab=protection]').click();expect(owner.locator('[data-check-id=asr] [data-asr-toggle=off]')).to_be_enabled()
        expect(owner.locator('[data-check-id=contact]')).to_have_attribute('data-status','pass')
        # Vulnerabilities: installed software matched against the (stubbed) CERT-FR bulletins.
        owner.locator('[data-record-tab=software]').click();owner.locator('[data-software-search]').fill('')
        expect(owner.locator('.agent-sw-risk')).to_contain_text('OpenSSH');expect(owner.locator('.agent-sw-risk')).to_contain_text('9.2p1');owner.locator('.agent-sw-risk summary').first.click()
        expect(owner.locator('#agentRecord-software .agent-vuln-body')).to_contain_text('CVE-2024-6387');expect(owner.locator('#agentRecord-software .agent-vuln-body a')).to_have_attribute('href',__import__('re').compile('cert.cyber.gouv.fr'))
        owner.locator('[data-record-tab=updates]').click();expect(owner.locator('.agent-updates')).to_contain_text('En attente');expect(owner.locator('.agent-certfr')).to_contain_text('Aucun avis sur le système',timeout=30000)
        owner.screenshot(path=str(ROOT/'.cache/agent-updates.png'),animations='disabled')
        owner.locator('[data-record-tab=protection]').click();expect(owner.locator('[data-check-id=vulns]')).to_have_attribute('data-status','warn',timeout=15000)
        # Timeline: events, actions and filters in one list.
        owner.locator('[data-record-tab=journal]').click()
        expect(owner.locator('.agent-timeline-list')).to_contain_text('Désactivation du bureau à distance',timeout=15000)
        owner.locator('[data-timeline-filter=fix]').click();expect(owner.locator('.agent-timeline-list li')).to_have_count(1)
        owner.locator('[data-timeline-filter=all]').click()
        alert={'id':'evt-login','occurredAt':now+500,'provider':'WolfGuard · journal Security','title':'Journal de sécurité effacé','detail':'Tentative refusée','resource':'','status':'alert','severity':'medium'}
        assert owner.request.post(context.backend+'/api/agent/edr/report',data={**report,'collectedAt':now+2000,'events':[alert]},headers={**headers,'CF-Connecting-IP':'203.0.113.9'}).status==200
        owner.locator('#agentDetailsRefresh').click()
        # The alerts counter leads to the timeline on its alerts; they can be acknowledged in bulk.
        owner.locator('[data-record-tab=protection]').click()
        expect(owner.locator('[data-metric=alerts] strong')).to_have_text('1')
        assert owner.locator('#agentRecord-overview [data-open-record-pane],#agentRecord-overview [data-hero-action],#agentRecord-overview [data-record-journal]').count()==0,'the overview holds no link to another section'
        owner.locator('[data-record-tab=journal]').click();owner.locator('[data-timeline-filter=alert]').click()
        owner.locator('[data-timeline-ack]').click();owner.locator('.app-dialog-submit').click()
        expect(owner.locator('[data-timeline-ack]')).to_have_count(0,timeout=15000)
        expect(owner.locator('.agent-timeline-list')).to_contain_text('Acquittée')
        owner.locator('[data-timeline-filter=all]').click()
        # A legitimate kind of event can be ignored; the rule is listed and can be removed.
        owner.locator('[data-timeline-filter=all]').click()
        row=owner.locator('.agent-timeline-list li',has_text='Journal de sécurité effacé')
        row.locator('.agent-row-menu summary').click();row.locator('[data-timeline-ignore][data-ignore-scope=agent]').click()
        owner.locator('.app-dialog-submit').click()
        expect(owner.locator('.agent-timeline-list li',has_text='Journal de sécurité effacé')).to_have_count(0,timeout=15000)
        expect(owner.locator('.agent-ignore-rules summary')).to_contain_text('(1)')
        owner.locator('.agent-ignore-rules summary').click();owner.locator('[data-ignore-remove]').click()
        expect(owner.locator('.agent-ignore-rules')).to_have_count(0,timeout=15000)
        with owner.expect_download() as download:owner.locator('[data-timeline-export]').click()
        assert download.value.suggested_filename.endswith('.csv')
        owner.screenshot(path=str(ROOT/'.cache/agent-timeline.png'),animations='disabled')
        # The tools tab cleans the poste: confirmed, queued for the agent, like a fix.
        owner.locator('[data-record-tab=tools]').click();clean=owner.locator('[data-agent-fix=clean]');expect(clean).to_be_enabled(timeout=15000)
        owner.screenshot(path=str(ROOT/'.cache/agent-tools.png'),animations='disabled')
        clean.click();expect(owner.locator('.app-dialog')).to_contain_text('corbeille');owner.locator('.app-dialog-submit').click()
        expect(clean).to_contain_text('Demandé',timeout=15000)
        for width in [900,390,320]:
            owner.set_viewport_size({'width':width,'height':900});assert owner.locator('#agentDetailsPanel').evaluate('el=>el.scrollWidth<=el.clientWidth+1'),width
            owner.locator('[data-record-tab=protection]').click()
            assert owner.locator('#agentDetailsPanel').evaluate('el=>el.scrollWidth<=el.clientWidth+1'),width
            owner.locator('[data-record-tab=software]').click()
        assert not errors,errors
    print('PASS: posture and software reported by an agent, compliance score and checks, searchable inventory and narrow layouts')


if __name__=='__main__':run()
