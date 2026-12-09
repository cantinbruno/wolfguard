'use strict';

const topNavigation = (() => {
  let permissionSignature = null, resizeObserver = null, navigation, paired = false, pairLast = 'library';
  const labels = {library:'M\u00e9mo', vault:'Coffre-fort', tools:'Outils', security:'S\u00e9curit\u00e9', website:'Site web', projet:'Projet', marche:'Marché', ecommerce:'E-commerce'};
  const signature = () => availablePrimarySections().join(',');
  function positionIndicator() {
    const button = navigation.querySelector('.workspace-section-button.active');
    if (!button || !button.offsetWidth) {
      navigation.style.setProperty('--tab-indicator-opacity', '0');
      return;
    }
    navigation.style.setProperty('--tab-indicator-x', (button.offsetLeft + 12) + 'px');
    navigation.style.setProperty('--tab-indicator-width', Math.max(0, button.offsetWidth - 24) + 'px');
    navigation.style.setProperty('--tab-indicator-opacity', '1');
    requestAnimationFrame(() => { navigation.dataset.indicatorReady = 'true'; });
  }
  function setActive(section) {
    if (!navigation) return;
    const active = primarySectionFor(section);
    if (active === 'library' || active === 'vault') pairLast = active;
    // Mémo and Coffre-fort share one tab: the page keeps the accent of the half that is open.
    const tab = paired && active === 'vault' ? 'library' : active;
    navigation.dataset.activeSection = active;
    $('#app').dataset.primarySection = active;
    for (const half of navigation.querySelectorAll('[data-pick]')) half.classList.toggle('active', half.dataset.pick === active);
    for (const button of navigation.querySelectorAll('[data-section]')) {
      const selected = button.dataset.section === tab;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
    positionIndicator();
    navigation.querySelector('.workspace-section-button.active')?.scrollIntoView({block:'nearest', inline:'nearest', behavior:'instant'});
    syncMemoDraftIndicator();
  }
  function init() {
    if (navigation) return;
    navigation = $('.global-tabs');
    if (!navigation) return;
    permissionSignature = signature();
    $('#agentsBtn')?.remove();
    $('#securityNavigation')?.remove();
    const all = availablePrimarySections();
    paired = all.includes('library') && all.includes('vault');
    const sections = paired ? all.filter(section => section !== 'vault') : all;
    navigation.classList.add('section-navigation');
    navigation.setAttribute('aria-label', 'Espaces de travail');
    const buttons = sections.map(section => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'workspace-section-button';
      button.dataset.section = section;
      if (section === 'security') {
        button.id = 'securityBtn';
        button.classList.add('workspace-security-button');
      }
      const icon = document.createElement('span');
      icon.className = 'workspace-section-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.innerHTML = workspaceSectionIcon(section === 'security' ? 'edr' : section);
      const label = document.createElement('span');
      label.className = 'workspace-section-label';
      if (paired && section === 'library') {
        label.classList.add('workspace-section-pair');
        label.innerHTML = '<span data-pick="library">Mémo</span><span class="pair-sep" aria-hidden="true">|</span><span data-pick="vault">Coffre-fort</span>';
      } else label.textContent = labels[section];
      button.append(icon, label);
      button.onclick = event => switchPrimaryWorkspace(paired && section === 'library' ? event.target.closest('[data-pick]')?.dataset.pick || pairLast : section).catch(console.error);
      if (paired && section === 'library') button.onkeydown = event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        switchPrimaryWorkspace(event.key === 'ArrowLeft' ? 'library' : 'vault').catch(console.error);
      };
      return button;
    });
    navigation.replaceChildren(...buttons);
    navigation.hidden = buttons.length < 2;
    $('#app').classList.toggle('single-module', navigation.hidden);
    resizeObserver?.disconnect();
    resizeObserver = new ResizeObserver(positionIndicator);
    resizeObserver.observe(navigation);
    setActive(state.section);
  }
  return {
    init,
    refresh() { if (!navigation || signature() === permissionSignature) return; navigation = null; init(); },
    setActive
  };
})();

// Phone width: a short placeholder keeps the search field readable.
(() => {
  const media = matchMedia('(max-width:640px)');
  const apply = () => {
    const field = document.getElementById('globalSearch');
    if (!field) return;
    if (!field.dataset.longPlaceholder) field.dataset.longPlaceholder = field.getAttribute('placeholder') || '';
    field.setAttribute('placeholder', media.matches ? (field.dataset.shortPlaceholder || 'Rechercher…') : field.dataset.longPlaceholder);
  };
  apply();
  media.addEventListener?.('change', apply);
})();
