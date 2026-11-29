"""Headless: rights are set on one group at a time; each person receives exactly one group."""
from playwright.sync_api import expect
from account_ui_fixture import account_ui,invite,activate,ROOT


def run():
    with account_ui() as (owner,context,origin,errors):
        invitation=invite(owner,'matrix-member@example.test');viewer=context().new_page();activate(viewer,invitation,'matrix-member@example.test')
        owner.locator('#wgUserInvitationClose').click()
        owner.locator('#settings-tab-rights').click();expect(owner.locator('#wgRightsList')).to_contain_text('Aucun groupe')
        assert owner.locator('#settings-tab-groups').count()==0
        # One group: name it, set two sections, nothing is saved until the button; leaving asks first.
        owner.locator('#wgRightsNewGroup').click();owner.locator('.app-dialog-input').fill('Support');owner.locator('.app-dialog-submit').click()
        expect(owner.locator('#wgRightsName')).to_have_text('Support')
        owner.locator('[data-rights-row-id=library][data-level=write]').click();owner.locator('[data-rights-row-id=vault][data-level=read]').click()
        expect(owner.locator('#wgRightsSaveBar')).to_be_visible()
        owner.locator('#wgRightsNewGroup').click();owner.locator('.app-dialog-input').fill('Autre');owner.locator('.app-dialog-submit').click()
        expect(owner.locator('.app-dialog-cancel')).to_be_visible();owner.locator('.app-dialog-cancel').click()
        expect(owner.locator('#wgRightsName')).to_have_text('Support')
        owner.locator('#wgRightsSave').click();expect(owner.locator('#wgRightsMessage')).to_contain_text('Droits enregistrés',timeout=20000);expect(owner.locator('#wgRightsSaveBar')).to_be_hidden()
        expect(owner.locator('[data-rights-row-id=library][data-level=write]')).to_have_attribute('aria-pressed','true')
        # Cancel restores the saved levels; the bulk selector sets every section.
        owner.locator('[data-rights-row-id=agents][data-level=write]').click();expect(owner.locator('#wgRightsSaveBar')).to_be_visible()
        owner.locator('#wgRightsCancel').click();expect(owner.locator('[data-rights-row-id=agents][data-level=deny]')).to_have_attribute('aria-pressed','true')
        # A second group, so the single-group choice is visible.
        owner.locator('#wgRightsNewGroup').click();owner.locator('.app-dialog-input').fill('Autre');owner.locator('.app-dialog-submit').click()
        expect(owner.locator('#wgRightsName')).to_have_text('Autre')
        owner.locator('#wgRightsAll').select_option('read');expect(owner.locator('[data-rights-row-id=tools][data-level=read]')).to_have_attribute('aria-pressed','true')
        owner.locator('#wgRightsSave').click();expect(owner.locator('#wgRightsMessage')).to_contain_text('Droits enregistrés',timeout=20000)
        # Comptes: exactly one group per person, no effective-rights block.
        owner.locator('#settings-tab-users').click();owner.locator('[data-select-user]').filter(has_text='matrix-member@example.test').click()
        expect(owner.locator('input[name=wgUserGroup]')).to_have_count(3)
        assert owner.locator('input[name=wgUserGroup]:checked').count()==0
        expect(owner.locator('#settings-users')).not_to_contain_text('Droits effectifs')
        owner.locator('label',has_text='Support').locator('input').check();owner.locator('#wgUserApplyGroup').click()
        expect(owner.locator('#wgUsersStatus')).to_contain_text('Groupe enregistré',timeout=20000)
        viewer.evaluate('async()=>{try{await WolfGuardCloud.touch()}catch{}}');expect(viewer.locator('#keypad button').first).to_be_enabled(timeout=15000)
        viewer.locator('#lock').focus();viewer.keyboard.type('12345678');expect(viewer.locator('#app')).to_be_visible(timeout=20000);viewer.wait_for_function('()=>!document.querySelector("#app").inert')
        assert viewer.evaluate("WolfGuardCloud.can('library.edit')&&WolfGuardCloud.can('vault.read')&&!WolfGuardCloud.can('vault.edit')&&!WolfGuardCloud.can('agents.read')")
        # Choosing another group replaces the first one.
        owner.locator('label',has_text='Autre').locator('input').check();owner.locator('#wgUserApplyGroup').click();expect(owner.locator('#wgUsersStatus')).to_contain_text('Groupe enregistré',timeout=20000)
        assert owner.evaluate("async()=>{const s=await WolfGuardCloud.agentRequest('users/groups');const u=(await WolfGuardCloud.agentRequest('users')).users.find(x=>x.username==='matrix-member@example.test');return s.groups.filter(g=>g.memberIds.includes(u.id)).map(g=>g.name).join()}")=='Autre'
        for width in [1440,850,390,320]:
            owner.set_viewport_size({'width':width,'height':900});owner.locator('#settings-tab-rights').click();expect(owner.locator('#wgRightsDetail')).to_be_visible()
            assert owner.locator('.settings-modal').evaluate('el=>el.scrollWidth<=el.clientWidth+1'),width;assert owner.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
        owner.set_viewport_size({'width':1440,'height':1000});owner.screenshot(path=str(ROOT/'.cache/rights-matrix-desktop.png'),animations='disabled')
        assert not errors,errors
    print('PASS: one-group rights editor, exactly one group per person, session revocation and responsive layout')


if __name__=='__main__':run()
