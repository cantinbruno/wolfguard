"""Headless, real API: the Projet list is common to every account, even one without any right, and concurrent changes are kept."""
from playwright.sync_api import expect
from account_ui_fixture import account_ui,invite,activate


def open_projet(page):
    page.evaluate("document.querySelector('.settings-modal')&&closeModal()")
    page.locator('.workspace-section-button[data-section=projet]').click();page.wait_for_function('()=>!sectionTransition.active');expect(page.locator('#projetAdd')).to_be_visible(timeout=15000)


def add(page,title):
    page.locator('#projetAdd [name=title]').fill(title);page.locator('#projetAdd button').click();expect(page.locator('#projetList')).to_contain_text(title)


def saved(page):
    page.evaluate('async()=>{await db.get("settings","projet.ideas")}')


def run():
    with account_ui() as (owner,context,origin,errors):
        link=invite(owner,'guest@example.test')
        open_projet(owner);add(owner,'Idée du propriétaire');saved(owner)
        guest=context().new_page();activate(guest,link,'guest@example.test')
        # Without any other right, the guest lands on Projet directly: a menu of one tab is hidden.
        expect(guest.locator('#projetAdd')).to_be_visible(timeout=15000);expect(guest.locator('#projetList')).to_contain_text('Idée du propriétaire')
        # Both write from the same version: nobody erases the other.
        add(guest,'Idée de l’invité');saved(guest);add(owner,'Deuxième idée');saved(owner)
        expect(owner.locator('#projetList')).to_contain_text('Deuxième idée')
        titles=owner.evaluate("async()=>(await setting('projet.ideas',[])).map(idea=>idea.title)")
        assert sorted(titles)==sorted(['Idée du propriétaire','Idée de l’invité','Deuxième idée']),titles
        assert guest.evaluate("WolfGuardAccess.allows('library')")==False
        assert not errors,errors
    print('PASS: Projet list shared with every account, concurrent changes kept')


if __name__=='__main__':run()
