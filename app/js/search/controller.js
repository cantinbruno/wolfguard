'use strict';

/* SEARCH */
window.workspaceSearch = new WorkspaceSearch({
  readItems: async () => (await readForDisplay('items')).filter(item=>!isDeleted(item)&&!item.consolidatedInto&&workspaceModules.allowsItem(item)),
  readFolders: async () => (await readForDisplay('folders')).filter(folder=>!isDeleted(folder)&&!folder.consolidatedFolder),
  readActivity: () => readForDisplay('activity'),
  sectionForItem,
  typeLabel,
  escape: esc,
  protocolMetadata: item => item.documentType === 'procedure' ? null : protocolData(item),
  isUnlocked: () => !$('#app').classList.contains('hidden'),
  // Cached five minutes: the index is rebuilt after each edit and must not cost a request each time.
  readEndpoints: async () => {
    if (!workspaceAgents.available() || !workspaceModules.allows('security')) return [];
    const cache = window.searchEndpointCache;
    if (cache && Date.now() - cache.at < 300000) return cache.agents;
    const {agents} = await workspaceAgents.snapshot();
    window.searchEndpointCache = {at: Date.now(), agents};
    return agents;
  },
  openItem: id => String(id).startsWith('poste:') ? openSection('security').then(open => open && agentsWorkspace.openRecord(String(id).slice(6))) : String(id).startsWith('command:') ? runAppCommand(String(id).slice(8)) : String(id).startsWith('settings:') ? openSettings(String(id).slice(9)) : openById(id),
  icon: name => name === 'open' ? PROTOCOL_ICONS.open : name === 'settings' ? settingsIcon('sliders-horizontal') : workspaceSectionIcon(name),
  // Commands of the application, searched like any other result (Ctrl+K, then type a few letters).
  commandEntries: () => {
    const allow = key => !window.WolfGuardAccess || WolfGuardAccess.can(key);
    return [
      allow('library.create') && {name: 'new-memo', title: 'Nouvelle fiche', keywords: 'créer ajouter nouvelle fiche mémo procédure'},
      allow('vault.create') && {name: 'new-vault', title: 'Nouvel accès au coffre-fort', keywords: 'créer ajouter nouvel accès mot de passe identifiant coffre'},
      {name: 'open-library', title: 'Aller à Mémo', keywords: 'ouvrir aller mémo fiches bibliothèque'},
      {name: 'open-vault', title: 'Aller au Coffre-fort', keywords: 'ouvrir aller coffre mots de passe'},
      {name: 'open-tools', title: 'Aller à Outils', keywords: 'ouvrir aller outils réseau texte'},
      {name: 'open-security', title: 'Aller à Sécurité (parc de postes)', keywords: 'ouvrir aller sécurité parc postes agents'},
      {name: 'lock', title: 'Verrouiller WolfGuard', keywords: 'verrouiller fermer session quitter'}
    ].filter(Boolean);
  },
  // Only the tabs this account can open are offered.
  settingsEntries: () => {
    const cloud = typeof WolfGuardCloud === 'undefined' ? null : WolfGuardCloud, admin = !cloud || cloud.isAdmin();
    const can = key => admin || !!cloud?.can?.(key);
    return [
      {tab: 'account', title: 'Mon compte', keywords: 'compte identité code personnel authenticator mfa double authentification téléphone session verrouillage'},
      {tab: 'data', title: 'Données', keywords: 'données import export transfert stockage espace'},
      {tab: 'interface', title: 'Interface', keywords: 'interface ambiance thème couleurs densité taille du texte animations'},
      {tab: 'modules', title: 'Sections', keywords: 'sections modules'},
      can('users.read') && {tab: 'users', title: 'Utilisateurs', keywords: 'utilisateurs comptes invitations droits effectifs'},
      can('users.permissions') && {tab: 'rights', title: 'Droits et groupes', keywords: 'groupes droits autorisations permissions accès'},
      can('access.read') && {tab: 'access', title: 'Connexions', keywords: 'connexions sessions appareils adresses ip'},
      can('access.read') && {tab: 'blocking', title: 'Blocage', keywords: 'blocage adresses ip spamhaus réputation'},
      admin && {tab: 'journal', title: 'Journal', keywords: 'journal logs événements erreurs connexions échecs'},
      can('github.read') && {tab: 'github', title: 'GitHub', keywords: 'github dépôts jeton tests mises à jour'},
      (!cloud || cloud.isAdmin()) && {tab: 'keys', title: 'Clés API', keywords: 'clés api jetons tokens secrets stripe cloudflare cjdropshipping ovh expiration'},
      can('schema.read') && {tab: 'schema', title: 'Schéma', keywords: 'schéma carte architecture projet'},
      {tab: 'service', title: 'État du service', keywords: 'état service serveur sauvegarde quotas santé'},
      {tab: 'about', title: 'À propos', keywords: 'à propos wolfguard'}
    ].filter(Boolean);
  }
});

function searchGlobal(query) {
  return window.workspaceSearch.search(query)
}
window.hideSearch = () => window.workspaceSearch.hide();

async function runAppCommand(name) {
  try {
    if (name === 'new-memo') { await openSection('library'); return await newLibraryItem(); }
    if (name === 'new-vault') { await openSection('vault'); return await newVault(); }
    if (name === 'lock') return await (window.lockApplication || (() => {}))();
    const section = {'open-library': 'library', 'open-vault': 'vault', 'open-tools': 'tools', 'open-security': 'security'}[name];
    if (section) return await openSection(section);
  } catch (error) {
    appNotify(error.message || 'Commande indisponible.', {kind: 'warning'});
  }
}
