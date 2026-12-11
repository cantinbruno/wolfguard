'use strict';

const primaryWorkspaces = {
  memo: null,
  vault: {
    section: 'vault',
    folder: null,
    item: null,
    mode: 'view'
  },
  tools: {
    section: 'tools',
    tool: 'ip',
    folder: null,
    item: null,
    mode: 'view'
  }
};
const primarySectionFor = section => isSecurityWorkspace(section) ? 'security' : section === 'website' || section === 'projet' || section === 'marche' || section === 'ecommerce' ? section : section === 'modules' ? 'modules' : section === 'vault' ? 'vault' : section === 'home' || LIBRARY_SECTIONS.includes(section) ? 'library' : 'tools';
const availablePrimarySections = () => PRIMARY_WORKSPACE_SECTIONS.filter(section => workspaceModules.allows(section));

function resetPrimaryWorkspaces() {
  primaryWorkspaces.memo = null;
  primaryWorkspaces.vault = {
    section: 'vault',
    folder: null,
    item: null,
    mode: 'view'
  };
  primaryWorkspaces.tools = {
    section: 'tools',
    tool: 'ip',
    folder: null,
    item: null,
    mode: 'view'
  };
  syncMemoDraftIndicator();
}

function hasParkedMemoDraft() {
  return !!primaryWorkspaces.memo?.dirty
}

function syncMemoDraftIndicator() {
  const button = $('.workspace-section-button[data-section="library"]');
  const draft = hasParkedMemoDraft() || (state.section === 'library' && state.mode === 'edit' && $('#detailHost')?.dataset.editorDirty === 'true');
  button?.classList.toggle('has-draft', draft);
  for (const tab of document.querySelectorAll('.workspace-section-button')) {
    const section = tab.dataset.section;
    if (!section) continue;
    const shortcut = String((availablePrimarySections().indexOf(section) + 1)%10);
    const label = tab.textContent + ' (Alt+' + shortcut + ')' + (section === 'library' && draft ? ' · Brouillon de fiche en cours' : '');
    tab.title = label;
    tab.setAttribute('aria-label', label);
    tab.setAttribute('aria-keyshortcuts', 'Alt+' + shortcut);
  }
}

function rememberPrimaryWorkspace(destination) {
  const from = primarySectionFor(state.section),
    to = primarySectionFor(destination);
  if (from === to) return;
  if (from === 'library') {
    const content = $('#content');
    const scrolls = [...content.querySelectorAll('*')].filter(node => node.scrollTop || node.scrollLeft).map(node => ({
      node,
      top: node.scrollTop,
      left: node.scrollLeft
    }));
    // Keep the current view mounted until the next renderer replaces it.
    // Holding its nodes preserves editor state without exposing an empty page
    // while a database read or shared synchronization is still pending.
    const nodes = [...content.childNodes];
    primaryWorkspaces.memo = {
      nodes,
      scrolls,
      key: state.vaultKey,
      dirty: content.querySelector('#detailHost')?.dataset.editorDirty === 'true',
      state: {
        section: state.section,
        folder: state.folder,
        item: state.item,
        mode: state.mode
      }
    };
  } else if (from === 'vault') primaryWorkspaces.vault = {
    section: 'vault',
    folder: state.folder,
    item: state.item,
    mode: 'view'
  };
  else if (from === 'tools' && workspaceModules.has('tools')) primaryWorkspaces.tools = {
    section: state.section,
    tool: networkToolsView.tool,
    folder: state.folder,
    item: state.item,
    mode: 'view'
  };
  syncMemoDraftIndicator();
}

function canRestoreMemoWorkspace(itemId = null) {
  const saved = primaryWorkspaces.memo;
  return !!saved?.nodes?.some(node => node.nodeType === Node.ELEMENT_NODE) && saved.key === state.vaultKey && (!itemId || itemId === saved.state.item);
}
function restoreMemoWorkspace(itemId = null) {
  if(!canRestoreMemoWorkspace(itemId))return false;
  const saved = primaryWorkspaces.memo;
  Object.assign(state, saved.state);
  $('#content').replaceChildren(...saved.nodes);
  primaryWorkspaces.memo = null;
  requestAnimationFrame(() => {
    for (const {
        node,
        top,
        left
      }
      of saved.scrolls) {
      node.scrollTop = top;
      node.scrollLeft = left
    }
  });
  refreshUnifiedTree(); // what changed elsewhere (the vault, a synchronisation) shows in the kept tree
  syncMemoDraftIndicator();
  return true;
}
async function switchPrimaryWorkspace(section) {
  if (!workspaceModules.allows(section)) return false;
  const target = primarySectionFor(section);
  if (target === 'security' || target === 'website' || target === 'projet' || target === 'marche' || target === 'ecommerce') return openSection(section);
  if (target === primarySectionFor(state.section) && $('#content').childElementCount && !$('#content .section-load-error')) {
    // A click back to the current tab cancels a pending switch before its DOM swap.
    if (sectionTransition.active) return sectionTransition.navigate(state.section, async () => {
      topNavigation.setActive(state.section);
      return true
    });
    return true;
  }
  if (target === 'library') return openSection('library');
  if (target === 'modules') return openSection('modules');
  if (target === 'vault') return openSection('vault', null, {
    resume: primaryWorkspaces.vault
  });
  const saved = primaryWorkspaces.tools;
  return openSection(saved.section, null, {
    resume: saved
  });
}
document.addEventListener('input', () => syncMemoDraftIndicator());
// Security tool dialogs stop bubbling keyboard events. Primary section
// shortcuts must still reach navigation before those dialog handlers run.
document.addEventListener('keydown', event => {
  const digit=/^[0-9]$/.test(event.key)?event.key:/^Digit([0-9])$/.exec(event.code||'')?.[1];
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !digit || $('#app').classList.contains('hidden') || $('#modalRoot').children.length) return;
  const destination=availablePrimarySections()[digit==='0'?9:Number(digit)-1];
  if(!destination)return;
  event.preventDefault();
  switchPrimaryWorkspace(destination);
}, {capture: true});
