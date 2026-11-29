"""Headless: rights are set per group in one matrix, users only receive groups, one save applies both."""
from playwright.sync_api import expect
from account_ui_fixture import account_ui,invite,activate,ROOT


def run():
    with account_ui() as (owner,context,origin,errors):
        invitation=invite(owner,'matrix-member@example.test');viewer=context().new_page();activate(viewer,invitation,'matrix-member@example.test')
        owner.locator('#wgUserInvitationClose').click()
        owner.locator('#settings-tab-rights').click();expect(owner.locator('#wgRightsMatrix')).to_contain_text('Aucun groupe')
        # Ready-made groups appear as columns with a level per section.
        owner.locator('#wgRightsTemplates').click();expect(owner.locator('#wgRightsMatrix')).to_contain_text('Lecteurs',timeout=20000);expect(owner.locator('#wgRightsMatrix')).to_contain_text('Éditeurs')
        assert owner.locator('[data-rights-group-id] >> nth=0').count()==1
        assert owner.locator('select[data-rights-row-id=library][aria-label$="Lecteurs"]').input_value()=='read'
        assert owner.locator('select[data-rights-row-id=library][aria-label$="Éditeurs"]').input_value()=='write'
        assert owner.locator('select[data-rights-row-id=users][aria-label$="Éditeurs"]').input_value()=='read'
        # A business group of our own: edit two cells, put the user in it, nothing is saved until the button.
        owner.locator('#wgRightsNewGroup').click();owner.locator('.app-dialog-input').fill('Support');owner.locator('.app-dialog-submit').click()
        expect(owner.locator('[data-rights-group] strong',has_text='Support')).to_be_visible()
        owner.locator('select[data-rights-row-id=library][aria-label$="Support"]').select_option('write')
        owner.locator('select[data-rights-row-id=vault][aria-label$="Support"]').select_option('read')
        owner.locator('[data-rights-pane=users]').click();owner.locator('[data-rights-member][data-rights-user-id]').first.wait_for()
        owner.locator('input[aria-label="matrix-member@example.test dans Support"]').check()
        expect(owner.locator('#wgRightsSaveBar')).to_be_visible();expect(owner.locator('#wgRightsDraft')).to_contain_text('1 groupe(s) modifié(s) · 1 utilisateur(s) modifié(s)')
        owner.locator('[data-rights-pane=matrix]').click()
        owner.locator('#wgRightsNewGroup').click();owner.locator('.app-dialog-input').fill('Autre');owner.locator('.app-dialog-submit').click()
        expect(owner.locator('#wgRightsMessage')).to_contain_text('Enregistre ou annule')
        owner.locator('#wgRightsSave').click();expect(owner.locator('#wgRightsMessage')).to_contain_text('Droits enregistrés',timeout=20000);expect(owner.locator('#wgRightsSaveBar')).to_be_hidden()
        assert owner.locator('select[data-rights-row-id=library][aria-label$="Support"]').input_value()=='write'
        viewer.evaluate('async()=>{try{await WolfGuardCloud.touch()}catch{}}');expect(viewer.locator('#keypad button').first).to_be_enabled(timeout=15000)
        viewer.locator('#lock').focus();viewer.keyboard.type('12345678');expect(viewer.locator('#app')).to_be_visible(timeout=20000);viewer.wait_for_function('()=>!document.querySelector("#app").inert')
        assert viewer.evaluate("WolfGuardCloud.can('library.edit')&&WolfGuardCloud.can('vault.read')&&!WolfGuardCloud.can('vault.edit')&&!WolfGuardCloud.can('agents.read')")
        # Cancelling restores the saved state; effective rights are readable per person.
        owner.locator('select[data-rights-row-id=library][aria-label$="Support"]').select_option('deny');expect(owner.locator('#wgRightsSaveBar')).to_be_visible()
        owner.locator('#wgRightsCancel').click();expect(owner.locator('#wgRightsSaveBar')).to_be_hidden()
        assert owner.locator('select[data-rights-row-id=library][aria-label$="Support"]').input_value()=='write'
        owner.locator('#wgRightsCancel').click() if owner.locator('#wgRightsSaveBar').is_visible() else None
        owner.locator('[data-rights-pane=users]').click();owner.locator('[data-rights-effective]').first.click();expect(owner.locator('.rights-effective')).to_contain_text('Support');owner.locator('#wgRightsEffectiveClose').click();expect(owner.locator('#wgRightsEffective')).to_be_hidden()
        for width in [1440,850,390,320]:
            owner.set_viewport_size({'width':width,'height':900});assert owner.locator('.settings-modal').evaluate('el=>el.scrollWidth<=el.clientWidth+1'),width;assert owner.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
        owner.set_viewport_size({'width':1440,'height':1000});owner.screenshot(path=str(ROOT/'.cache/rights-matrix-desktop.png'),animations='disabled')
        assert not errors,errors
    print('PASS: group rights matrix, user-to-group grid, single save, cancel, effective rights and responsive layout')


if __name__=='__main__':run()
