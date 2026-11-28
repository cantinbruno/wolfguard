'use strict';

// Browser Back / Forward follow the screens the user opened (section, folder, fiche) instead of leaving the app.
// Each new screen adds one history entry; going back reopens the previous screen through the normal navigation.
(() => {
  let last = '', applying = false;
  const screenKey = entry => JSON.stringify([entry.section || null, entry.item || null, entry.folder || null]);
  const locked = () => $('#app').classList.contains('hidden') || !state.vaultKey;

  window.recordNavigation = () => {
    if (applying || locked() || !state.section) return;
    const entry = {wg: 1, section: state.section, item: state.item || null, folder: state.folder || null};
    const key = screenKey(entry);
    if (key === last) return;
    try {
      if (!last) history.replaceState(entry, '');
      else history.pushState(entry, '');
      last = key;
    } catch {}
  };

  // After a lock, the next unlocked screen starts a fresh history.
  window.resetNavigationHistory = () => { last = ''; };

  window.addEventListener('popstate', async event => {
    const entry = event.state;
    if (!entry?.wg || locked() || screenKey(entry) === last) return;
    applying = true;
    try {
      last = screenKey(entry);
      await openSection(entry.section, entry.item, {resume: {section: entry.section, folder: entry.folder, item: entry.item}});
    } catch {} finally {
      applying = false;
    }
  });
})();
