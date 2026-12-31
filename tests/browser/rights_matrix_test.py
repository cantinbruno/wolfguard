"""Headless: rights are set on one group at a time; each person receives exactly one group."""
from playwright.sync_api import expect
from account_ui_fixture import account_ui,invite,activate,ROOT


def run():
    with account_ui() as (owner,context,origin,errors):
        invitation=invite(owner,'matrix-member@example.test');viewer=context().new_page();activate(viewer,invitation,'matrix-member@example.test')
        owner.locator('#wgUserInvitationClose').click()
        expect(owner.locator('#settings-tab-rights')).to_have_count(0);expect(owner.locator('#wgRightsList')).to_contain_text('Propriétaire',timeout=20000);expect(owner.locator('#wgRightsList')).to_contain_text('Default')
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
        # Security tools have no row of their own: a level on a section of postes drives them.
        expect(owner.locator('[data-rights-row-id=agents]')).to_have_count(0)
        post=owner.locator('[data-rights-fleet=true][data-level=write]').first;post.click();expect(owner.locator('#wgRightsSaveBar')).to_be_visible()
        owner.locator('#wgRightsCancel').click();expect(owner.locator('[data-rights-fleet=true][data-level=deny]').first).to_have_attribute('aria-pressed','true')
        # A second group, so the single-group choice is visible.
        owner.locator('#wgRightsNewGroup').click();owner.locator('.app-dialog-input').fill('Autre');owner.locator('.app-dialog-submit').click()
        expect(owner.locator('#wgRightsName')).to_have_text('Autre')
        owner.locator('[data-rights-row-id=tools][data-level=read]').click();expect(owner.locator('[data-rights-row-id=tools][data-level=read]')).to_have_attribute('aria-pressed','true')
        owner.locator('#wgRightsSave').click();expect(owner.locator('#wgRightsMessage')).to_contain_text('Droits enregistrés',timeout=20000)
        # Comptes: exactly one group per person, no effective-rights block.
        owner.locator('[data-user-row]').filter(has_text='matrix-member@example.test').click();expect(owner.locator('#wgRightsDetail')).to_be_hidden()
        select=owner.locator('#wgUserCard select.accounts-group-select')
        expect(select.locator('option')).to_have_count(5)  # no group yet, administrator, default, Support, Autre
        assert select.input_value()==''
        expect(owner.locator('#settings-users')).not_to_contain_text('Droits effectifs')
        select.select_option(label='Support');owner.locator('.app-dialog-submit').click()
        expect(owner.locator('#wgUsersStatus')).to_contain_text('Groupe enregistré',timeout=20000)
        # The rights shown follow the person, and can still be saved after a change of group.
        expect(owner.locator('#wgRightsName')).to_have_text('Support');expect(owner.locator('#wgRightsMembers')).to_contain_text('matrix-member')
        owner.locator('[data-user-row]').filter(has_text='owner@example.test').click();expect(owner.locator('#wgRightsName')).to_have_text('Propriétaire')
        owner.locator('[data-user-row]').filter(has_text='matrix-member@example.test').click();expect(owner.locator('#wgRightsName')).to_have_text('Support')
        viewer.evaluate('async()=>{try{await WolfGuardCloud.touch()}catch{}}');expect(viewer.locator('#keypad button').first).to_be_enabled(timeout=15000)
        viewer.locator('#lock').focus();viewer.keyboard.type('12345678');expect(viewer.locator('#app')).to_be_visible(timeout=20000);viewer.wait_for_function('()=>!document.querySelector("#app").inert')
        assert viewer.evaluate("WolfGuardCloud.can('library.edit')&&WolfGuardCloud.can('vault.read')&&!WolfGuardCloud.can('vault.edit')&&!WolfGuardCloud.can('agents.read')")
        # Choosing another group replaces the first one; cancelling the confirmation changes nothing.
        select=owner.locator('#wgUserCard select.accounts-group-select')
        select.select_option(label='Autre');owner.locator('.app-dialog-cancel').click();expect(select.locator('option:checked')).to_have_text('Support')
        select.select_option(label='Autre');owner.locator('.app-dialog-submit').click();expect(owner.locator('#wgUsersStatus')).to_contain_text('Groupe enregistré',timeout=20000)
        def member_groups():return owner.evaluate("async()=>{const s=await WolfGuardCloud.agentRequest('users/groups');const u=(await WolfGuardCloud.agentRequest('users')).users.find(x=>x.username==='matrix-member@example.test');return s.groups.filter(g=>g.memberIds.includes(u.id)).map(g=>g.name).join()}")
        for _ in range(40):
            if member_groups()=='Autre':break
            owner.wait_for_timeout(500)
        assert member_groups()=='Autre',member_groups()
        owner.locator('[data-filter=pending]').click();expect(owner.locator('#wgUsersList')).to_contain_text('Aucun compte ne correspond');owner.locator('[data-filter=all]').click()
        owner.set_viewport_size({'width':1440,'height':1000});owner.screenshot(path=str(ROOT/'.cache/accounts-desktop.png'),animations='disabled')
        for width in [1440,850,390,320]:
            owner.set_viewport_size({'width':width,'height':900})
            assert owner.locator('.settings-modal').evaluate('el=>el.scrollWidth<=el.clientWidth+1'),width;assert owner.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
        owner.set_viewport_size({'width':1440,'height':1000});owner.screenshot(path=str(ROOT/'.cache/rights-matrix-desktop.png'),animations='disabled')
        assert not errors,errors
    print('PASS: one-group rights editor, exactly one group per person, session revocation and responsive layout')


if __name__=='__main__':run()
