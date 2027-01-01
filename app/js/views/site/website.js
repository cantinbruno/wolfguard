'use strict';

// "Site web": a practical console to run a static website hosted on GitHub Pages — pages with a live preview,
// menu and footer, images, search-engine settings, one-click publishing and previous versions.
// No Git vocabulary: changes pile up as "modifications en attente" and go online together when you publish.
// The GitHub token is encrypted with the vault key and only ever sent to api.github.com.
window.websiteWorkspace = (() => {
  const API = 'https://api.github.com';
  const KEY = 'website.config';
  const NAMES_KEY = 'website.versionNames';
  const DEFAULT_REPO = 'cantinbruno/wavetools';
  const TEXT_EXT = new Set(['html', 'htm', 'css', 'js', 'mjs', 'json', 'xml', 'txt', 'md', 'svg']);
  const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'avif']);
  const MIME = {png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', ico: 'image/x-icon', avif: 'image/avif'};
  const EDITABLE = 'h1,h2,h3,h4,h5,h6,p,li,a,button,span,label,figcaption,td,th,summary,dt,dd,blockquote,strong,em,small';
  const GROUPS = [['', 'Pages principales'], ['outils', 'Outils'], ['contact', 'Contact et à propos'], ['administratif', 'Mentions et conditions']];

  let lastImageNote = '';
  // Which site the editor shows: 'main' (the one of the settings) or 'shop'.
  let site = 'main';
  let controller = null, session = 0, pollTimer = null, st = null, saveTimer = 0;
  const fresh = () => ({
    config: null, token: '', setup: false, info: null, pages: null, builds: [], head: null, tree: new Map(), versions: [],
    cache: new Map(), docs: new Map(), drafts: new Map(), view: 'studio', analysing: false, versionNames: {}, findCase: false, findWord: false, findScope: 'text', findOpen: false, findSkip: new Set(), stats: null, statsLoading: false, period: 30, clip: '', tokenProblem: false, sel: -1, scrollY: 0, focusText: false, closed: new Set(), pick: 'top:0', menuTab: 'top', textTab: 0, find: '', replace: '', newPage: false, device: 'desktop', page: '', panel: 'element', filter: '',
    busy: '', status: '', failure: '', loading: 0, note: '', watchUntil: 0, previewKey: 0, seoLoaded: false, showSource: false
  });

  // ---------- helpers ----------
  const date = value => value ? new Date(value).toLocaleString('fr-FR') : '—';
  const ago = value => {
    if (!value) return '—';
    const seconds = Math.max(0, (Date.now() - new Date(value).getTime()) / 1000);
    if (seconds < 60) return 'à l’instant';
    if (seconds < 3600) return 'il y a ' + Math.floor(seconds / 60) + ' min';
    if (seconds < 86400) return 'il y a ' + Math.floor(seconds / 3600) + ' h';
    if (seconds < 2592000) return 'il y a ' + Math.floor(seconds / 86400) + ' j';
    return new Date(value).toLocaleDateString('fr-FR');
  };
  const ext = name => (name.includes('.') ? name.split('.').pop() : '').toLowerCase();
  const baseName = path => path.split('/').pop();
  const dirName = path => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  const kb = bytes => bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' Mo' : Math.max(1, Math.round(bytes / 1024)) + ' Ko';
  const bytesToBase64 = bytes => {
    let binary = '';
    for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    return btoa(binary);
  };
  const textToBase64 = text => bytesToBase64(new TextEncoder().encode(text));
  const base64ToBytes = value => Uint8Array.from(atob(value.replace(/\s/g, '')), char => char.charCodeAt(0));
  const base64ToText = value => new TextDecoder('utf-8').decode(base64ToBytes(value));
  const parseRepo = value => {
    const match = /^(?:https?:\/\/github\.com\/)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(String(value || '').trim());
    return match ? match[1] + '/' + match[2] : null;
  };
  const explain = (code, message) => code === 401 ? 'Jeton refusé ou expiré. Crée-en un nouveau.'
    : code === 403 ? 'Accès refusé : vérifie les droits du jeton sur ce dépôt.'
    : code === 404 ? 'Introuvable : vérifie le nom du dépôt et que le jeton a accès à ce dépôt.'
    : code === 409 || code === 422 ? 'GitHub refuse ce changement : ' + (message || 'conflit.') + ' Actualise puis réessaie.'
    : 'GitHub : ' + (message || 'erreur ' + code);
  const allowed = key => !window.WolfGuardAccess || WolfGuardAccess.can(key);
  // Each site has its own rights: website.* for WaveTools, shop.* for the shop, ecommerce.* for its sales.
  const right = action => allowed((site === 'shop' ? 'shop.' : 'website.') + action);
  const sites = () => [['main', 'WaveTools', ['website.read']], ['shop', 'Boutique', ['shop.read', 'ecommerce.read']]].filter(([, , rights]) => rights.some(allowed));
  const readOnly = () => !!st.config?.readOnly || !right('publish');
  const branch = () => st.config.branch || st.info?.default_branch || 'main';
  const repoRoute = () => '/repos/' + st.config.repo;
  const live = () => !!$('#websiteRoot');
  const tokenLink = () => 'https://github.com/settings/personal-access-tokens/new?name=' + encodeURIComponent('WolfGuard Site web') + '&description=' + encodeURIComponent('Gestion des sites et de GitHub depuis WolfGuard') + '&target_name=' + encodeURIComponent((st.config?.repo || DEFAULT_REPO).split('/')[0]) + '&expires_in=365&contents=write&actions=write&issues=write&pull_requests=write&pages=read&secrets=read&metadata=read';

  // Colour, icon and label of a page tile, keyed by folder (tool pages by their subfolder).
  const KINDS = {'': ['#a78bfa', 'home', 'Site'], outils: ['#a78bfa', 'layers', 'Outils'], crypto: ['#f2c14e', 'lock', 'Crypto'], cyber: ['#ff7a8a', 'shield', 'Cyber'], dev: ['#3ecf8e', 'code', 'Dev'], reseau: ['#4cc3ff', 'globe', 'Réseau'], contact: ['#f58fd0', 'mail', 'Contact'], administratif: ['#9fb0c8', 'page', 'Légal']};
  const pageKind = path => { const parts = path.split('/'); return KINDS[parts[0] === 'outils' && parts.length > 2 ? parts[1] : parts.length > 1 ? parts[0] : ''] || ['#a78bfa', 'page', parts.at(-2)]; };

  const ICONS = {
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
    home: '<path d="m3 11 9-8 9 8M5 10v10h5v-6h4v6h5V10"/>', lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>', shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6Z"/><path d="m9 12 2 2 4-4"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z"/>', mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    pencil: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16Z"/><path d="m13.5 6.5 4 4"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
    page: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h10"/>', image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m21 16-5-5-8 8"/>',
    seo: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M8 11h6M11 8v6"/>', rocket: '<path d="M5 15c-1.5 1-2 4-2 6 2 0 5-.5 6-2M12 15l-3-3a15 15 0 0 1 11-9 15 15 0 0 1-9 11Z"/><circle cx="15" cy="9" r="1.2"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', plug: '<path d="M12 22v-5M9 8V2M15 8V2M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
    desktop: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>', tablet: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M11 18h2"/>', mobile: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5Z"/><path d="m3 13 9 5 9-5"/>', sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>', chart: '<path d="M4 20h16M7 20v-7M12 20V5M17 20v-10"/>',
    plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="M18 6 6 18M6 6l12 12"/>', trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
    up: '<path d="m6 15 6-6 6 6"/>', down: '<path d="m6 9 6 6 6-6"/>', external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>', upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>', check: '<path d="m5 12 5 5 9-10"/>',
    back: '<path d="m15 6-6 6 6 6"/>', code: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M14 5l-4 14"/>', type: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>', zap: '<path d="M13 2 4 14h7l-1 8 9-12h-7Z"/>', refresh: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16M3 21v-5h5"/>'
  };
  const ic = name => '<svg class="wb-i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';

  // ---------- GitHub ----------
  async function api(route, {method = 'GET', body} = {}) {
    let response;
    try {
      response = await fetch(API + route, {
        method, signal: controller?.signal,
        headers: {Accept: 'application/vnd.github+json', ...(st.token ? {Authorization: 'Bearer ' + st.token} : {}), 'X-GitHub-Api-Version': '2022-11-28', ...(body ? {'Content-Type': 'application/json'} : {})},
        body: body ? JSON.stringify(body) : undefined
      });
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      throw new Error('GitHub est injoignable : vérifie ta connexion.');
    }
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      const limited = response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0';
      const missingRight = response.status === 403 && !limited && /not accessible|permission|forbidden|resource/i.test(String(detail.message || ''));
      const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000;
      const error = new Error(limited ? 'GitHub limite temporairement les requêtes' + (reset ? ' : réessaie vers ' + new Date(reset).toLocaleTimeString('fr-FR', {hour: '2-digit', minute: '2-digit'}) : '.') + '.'
        : missingRight ? 'Le jeton GitHub n’a pas les droits nécessaires sur le dépôt ' + (/^\/repos\/([^/]+\/[^/]+)/.exec(route)?.[1] || st.config.repo) + '. Crée un jeton avec les bons droits, puis colle-le.'
        : explain(response.status, detail.message));
      error.status = response.status;
      error.tokenProblem = response.status === 401 || missingRight;
      st.tokenProblem = error.tokenProblem;
      throw error;
    }
    return response.status === 204 ? null : response.json();
  }

  async function loadConfig() {
    const record = await get('settings', KEY);
    const value = record?.value;
    if (!value?.repo || !value.tokenEnc) { st.token = ''; return {repo: site === 'shop' ? SHOP_REPO : DEFAULT_REPO, branch: '', readOnly: true}; }
    st.token = await decSecret(value.tokenEnc);
    return site === 'shop' ? {repo: SHOP_REPO, branch: ''} : {repo: value.repo, branch: value.branch || ''};
  }

  // The whole site is described by one listing; file contents are read on demand and kept.
  async function loadSite({quiet = false} = {}) {
    clearTimeout(pollTimer);
    if (!quiet) { st.busy = 'Chargement du site…'; st.failure = ''; paint(); }
    try {
      st.info = await api(repoRoute());
      const [head, pages, builds, versions] = await Promise.allSettled([
        api(repoRoute() + '/commits/' + encodeURIComponent(branch())),
        api(repoRoute() + '/pages'),
        api(repoRoute() + '/pages/builds?per_page=5'),
        api(repoRoute() + '/commits?per_page=30&sha=' + encodeURIComponent(branch()) + (isShop() ? '&path=site' : ''))
      ]);
      if (head.status === 'rejected') throw head.reason;
      st.head = {sha: head.value.sha, tree: head.value.commit.tree.sha, at: head.value.commit.author?.date};
      const listing = await api(repoRoute() + '/git/trees/' + st.head.tree + '?recursive=1');
      st.tree = new Map(listing.tree.filter(item => item.type === 'blob' && item.path.startsWith(base())).map(item => { const path = item.path.slice(base().length); return [path, {path, sha: item.sha, size: item.size || 0}]; }));
      st.pages = pages.status === 'fulfilled' ? pages.value : null;
      st.builds = builds.status === 'fulfilled' && Array.isArray(builds.value) ? builds.value : [];
      st.versions = versions.status === 'fulfilled' && Array.isArray(versions.value) ? versions.value : [];
      if (isShop()) Object.assign(st, await shopStatus().catch(error => { if (error.name === 'AbortError') throw error; return {pages: {cname: 'Boutique'}, builds: []}; }));
    } catch (error) {
      if (error.name !== 'AbortError') st.failure = error.message;
    } finally {
      st.busy = '';
      if (live()) paint();
      if (live() && (st.pages?.status === 'building' || st.builds[0]?.status === 'building' || st.watchUntil > Date.now())) pollTimer = setTimeout(() => { if (live() && !st.busy) loadSite({quiet: true}); }, 8000);
    }
  }

  async function readText(path) {
    if (st.drafts.has(path)) { const draft = st.drafts.get(path); if (draft.text !== undefined) return draft.text; }
    const entry = st.tree.get(path);
    if (!entry) return '';
    const key = entry.sha;
    if (!st.cache.has(key)) st.cache.set(key, api(repoRoute() + '/git/blobs/' + entry.sha).then(blob => base64ToText(blob.content)));
    return st.cache.get(key);
  }
  async function readBase64(path) {
    const draft = st.drafts.get(path);
    if (draft?.base64) return draft.base64;
    const entry = st.tree.get(path);
    if (!entry) return '';
    const key = 'b64:' + entry.sha;
    if (!st.cache.has(key)) st.cache.set(key, api(repoRoute() + '/git/blobs/' + entry.sha).then(blob => blob.content.replace(/\s/g, '')));
    return st.cache.get(key);
  }
  async function readDataUrl(path) {
    const base64 = await readBase64(path);
    return base64 ? 'data:' + (MIME[ext(path)] || 'application/octet-stream') + ';base64,' + base64 : '';
  }
  const exists = path => (st.drafts.has(path) ? st.drafts.get(path).kind !== 'delete' : st.tree.has(path));
  const allPaths = () => [...new Set([...st.tree.keys(), ...[...st.drafts.keys()]])].filter(exists).sort();
  const pagePaths = () => allPaths().filter(path => ext(path) === 'html' && !path.startsWith('includes/'));

  // ---------- drafts: what is waiting to go online ----------
  function setDraft(path, value, label) {
    if (readOnlyEditing()) return;
    st.drafts.set(path, {...value, label: label || st.drafts.get(path)?.label || ''});
    updateBar();
  }
  function discardDraft(path) { st.drafts.delete(path); st.docs.delete(path); updateBar(); }
  const draftCount = () => st.drafts.size;
  function describeDraft(path, draft) {
    const name = baseName(path);
    if (draft.kind === 'delete') return {icon: 'trash', title: name, detail: 'Supprimé'};
    const known = st.tree.has(path);
    if (IMAGE_EXT.has(ext(path))) return {icon: 'image', title: name, detail: known ? 'Image remplacée' : 'Nouvelle image'};
    if (path === 'products.json') return {icon: 'layers', title: 'Produits', detail: 'Modifiés'};
    if (path === 'boutique.css') return {icon: 'sliders', title: 'Couleurs', detail: 'Modifiées'};
    if (path === 'sitemap.xml') return {icon: 'seo', title: 'Plan du site', detail: 'Mis à jour'};
    if (path === 'includes/header.html') return {icon: 'menu', title: 'Menu', detail: 'Modifié'};
    if (path === 'includes/footer.html') return {icon: 'menu', title: 'Pied de page', detail: 'Modifié'};
    return {icon: 'page', title: pageTitle(path) || path, detail: known ? 'Page modifiée' : 'Nouvelle page'};
  }
  const pageTitle = path => {
    const doc = st.docs.get(path);
    return doc?.title || '';
  };
  function updateBar() {
    const count = draftCount();
    for (const button of document.querySelectorAll('[data-discard]')) button.hidden = !count || !!st.busy;
    for (const badge of document.querySelectorAll('[data-pub-count]')) { badge.textContent = String(count); badge.hidden = !count; }
    const bar = $('#websiteBar');
    if (!bar) return;
    bar.dataset.pending = String(count > 0);
    bar.querySelector('[data-bar-count]').textContent = count ? count + ' modification' + (count > 1 ? 's' : '') + ' en attente' : 'Tout est publié';
    bar.querySelector('[data-bar-publish]').disabled = !count || !!st.busy || readOnly();
    const badge = $('#websitePublishBadge');
    if (badge) { badge.textContent = String(count); badge.hidden = !count; }
  }

  // ---------- pages as documents ----------
  async function pageDoc(path) {
    if (st.docs.has(path)) return st.docs.get(path);
    const doc = new DOMParser().parseFromString(await readText(path), 'text/html');
    st.docs.set(path, doc);
    pushHistory(path, serialize(doc));
    return doc;
  }
  const serialize = doc => '<!DOCTYPE html>\n' + doc.documentElement.outerHTML + '\n';
  // A page is unchanged when re-serialising the original gives the same markup: the browser normalises quotes, entities and spacing.
  const sameMarkup = (source, text) => serialize(new DOMParser().parseFromString(source, 'text/html')).replace(/\s+/g, '') === text.replace(/\s+/g, '');
  const meta = (doc, selector) => doc.querySelector(selector)?.getAttribute('content') || '';
  const pageFacts = doc => ({
    title: doc.querySelector('title')?.textContent.trim() || '',
    description: meta(doc, 'meta[name=description]'),
    robots: meta(doc, 'meta[name=robots]'),
    canonical: doc.querySelector('link[rel=canonical]')?.getAttribute('href') || '',
    h1: doc.querySelector('h1')?.textContent.trim().replace(/\s+/g, ' ') || ''
  });
  function setFacts(doc, {title, description, robots}) {
    const set = (selector, attribute, value, create) => {
      let node = doc.querySelector(selector);
      if (!node && create && value !== undefined) { node = doc.createElement('meta'); for (const [name, text] of Object.entries(create)) node.setAttribute(name, text); doc.head.append(node); }
      if (node && value !== undefined) node.setAttribute(attribute, value);
    };
    if (title !== undefined) {
      let node = doc.querySelector('title');
      if (!node) { node = doc.createElement('title'); doc.head.append(node); }
      node.textContent = title;
      set('meta[property="og:title"]', 'content', title);
      set('meta[name="twitter:title"]', 'content', title);
    }
    if (description !== undefined) {
      set('meta[name=description]', 'content', description, {name: 'description'});
      set('meta[property="og:description"]', 'content', description);
      set('meta[name="twitter:description"]', 'content', description);
    }
    if (robots !== undefined) set('meta[name=robots]', 'content', robots, {name: 'robots'});
  }
  function commitDoc(path, label) {
    const doc = st.docs.get(path);
    if (!doc) return;
    const text = serialize(doc);
    pushHistory(path, text); refreshHistoryButtons();
    // Nothing really changed: forget the draft instead of publishing a rewrite.
    const original = st.tree.get(path);
    setDraft(path, {kind: 'text', text}, label);
    if (original && st.cache.has(original.sha)) st.cache.get(original.sha).then(source => {
      if (sameMarkup(source, text) && st.drafts.get(path)?.text === text) discardDraft(path);
    });
  }
  function scheduleCommit(path) { clearTimeout(saveTimer); saveTimer = setTimeout(() => commitDoc(path), 500); }
  async function loadAllPages(progress) {
    const paths = pagePaths(), queue = [...paths];
    let done = 0;
    const worker = async () => { while (queue.length) { const path = queue.shift(); try { await pageDoc(path); } catch { /* shown as unreadable */ } done++; progress?.(done, paths.length); } };
    await Promise.all(Array.from({length: Math.min(5, paths.length)}, worker));
    st.seoLoaded = true;
  }

  // ---------- preview ----------
  // The page is shown with its stylesheet, images and shared menu inlined (scripts removed): the preview needs no network.
  async function buildPreview(path, {scripts = true} = {}) {
    const doc = await pageDoc(path);
    const clone = doc.cloneNode(true);
    // The site's own rules would refuse the inlined files; the isolated frame has stricter ones (no network).
    clone.querySelectorAll('meta[http-equiv="Content-Security-Policy" i]').forEach(node => node.remove());
    [...clone.body.querySelectorAll('*')].forEach((node, index) => node.setAttribute('data-wid', String(index)));
    const sources = [...doc.body.querySelectorAll(EDITABLE)].filter(node => [...node.childNodes].some(child => child.nodeType === 3 && child.textContent.trim()));
    const mirror = [...clone.body.querySelectorAll(EDITABLE)].filter(node => [...node.childNodes].some(child => child.nodeType === 3 && child.textContent.trim()));
    mirror.forEach((node, index) => node.setAttribute('data-wt', String(index)));
    if (!scripts) {
      clone.querySelectorAll('script,canvas,noscript').forEach(node => node.remove());
      for (const node of clone.querySelectorAll('*')) for (const attribute of [...node.attributes]) if (/^on/i.test(attribute.name)) node.removeAttribute(attribute.name);
    } else clone.querySelectorAll('noscript').forEach(node => node.remove());
    const resolve = href => {
      try { const url = new URL(href, 'https://site.invalid/' + dirName(path) + (dirName(path) ? '/' : '')); return url.protocol === 'https:' && url.host === 'site.invalid' ? decodeURIComponent(url.pathname.slice(1)) : ''; } catch { return ''; }
    };
    for (const link of [...clone.querySelectorAll('link[rel=stylesheet]')]) {
      const target = resolve(link.getAttribute('href') || '');
      if (target && exists(target)) { const style = clone.createElement('style'); style.textContent = await readText(target); link.replaceWith(style); } else link.remove();
    }
    const shared = async (id, file) => {
      const host = clone.getElementById(id), source = 'includes/' + file;
      if (host && exists(source)) host.innerHTML = await readText(source);
    };
    await Promise.all([shared('header', 'header.html'), shared('footer', 'footer.html')]);
    const images = [...clone.querySelectorAll('img[src]')];
    await Promise.all(images.map(async image => {
      const target = resolve(image.getAttribute('src') || '');
      if (target && exists(target) && IMAGE_EXT.has(ext(target))) { try { image.setAttribute('src', await readDataUrl(target)); } catch { image.removeAttribute('src'); } } else if (!/^data:/.test(image.getAttribute('src') || '')) image.removeAttribute('src');
      image.removeAttribute('srcset'); image.setAttribute('loading', 'eager');
    }));
    if (!scripts) {
      clone.querySelectorAll('script,canvas,noscript').forEach(node => node.remove());
      for (const node of clone.querySelectorAll('*')) for (const attribute of [...node.attributes]) if (/^on/i.test(attribute.name)) node.removeAttribute(attribute.name);
    } else {
      // The site's own scripts run (wallpaper, animations) inside an isolated, network-less frame; third-party scripts are dropped.
      const deferred = [];
      for (const script of [...clone.querySelectorAll('script')]) {
        const src = script.getAttribute('src');
        if (src === null) continue;
        const target = resolve(src);
        if (!target || !exists(target) || !['js', 'mjs'].includes(ext(target))) { script.remove(); continue; }
        const inline = clone.createElement('script');
        if (script.getAttribute('type')) inline.setAttribute('type', script.getAttribute('type'));
        try { inline.textContent = (await readText(target)).replace(/<\/script/gi, '<\\/script'); } catch { script.remove(); continue; }
        if (script.hasAttribute('defer') || script.getAttribute('type') === 'module') { script.remove(); deferred.push(inline); } else script.replaceWith(inline);
      }
      for (const node of deferred) clone.body.append(node);
      const bridge = clone.createElement('script'); bridge.textContent = BRIDGE; clone.head.prepend(bridge);
      if (isShop()) {
        const shop = JSON.parse(await readText('products.json')), data = clone.createElement('script');
        await Promise.all(shop.products.map(async p => { if (p.image && exists(p.image)) try { p.image = await readDataUrl(p.image); } catch { p.image = ''; } }));
        data.textContent = 'window.fetch=async()=>({json:async()=>(' + JSON.stringify(shop).replace(/</g, '\\u003c') + ')});';
        clone.head.prepend(data);
      }
    }
    const style = clone.createElement('style');
    if (scripts) { style.textContent = FRAME_CSS; clone.head.append(style); return {html: serialize(clone), sources}; }
    style.textContent = '[class*="wt-in"],[class*="reveal"],[data-animate]{opacity:1!important;transform:none!important;animation:none!important}html{scroll-behavior:auto}[data-wt]{cursor:text}[data-wt]:hover{outline:1px dashed #b79cff;outline-offset:2px}[data-wt][contenteditable=true]{outline:2px solid #b79cff!important;outline-offset:3px;background:rgba(183,156,255,.12)}a{pointer-events:auto}';
    clone.head.append(style);
    return {html: serialize(clone), sources};
  }

  let editable = [];
  const readOnlyEditing = () => !right('edit');

  // ---------- texts, settings, images of the open page ----------
  const plain = node => [...node.childNodes].map(child => child.nodeType === 3 ? child.textContent : child.nodeName === 'BR' ? '\n' : child.textContent).join('').replace(/[ \t]+/g, ' ').trim();
  const simple = node => [...node.childNodes].every(child => child.nodeType === 3 || child.nodeName === 'BR');
  const escapeHtml = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  function syncTextField(index) {
    const field = document.querySelector('[data-text-field="' + index + '"]');
    if (field && document.activeElement !== field && editable[index]) field.value = plain(editable[index]);
  }
  function editText(index, value) {
    const source = editable[index];
    if (!source) return;
    source.innerHTML = escapeHtml(value).replace(/\n/g, '<br>');
    postFrame({wgText: index, html: source.innerHTML});
    scheduleCommit(st.page);
  }
  function uniquePath(path) {
    let candidate = path, count = 2;
    while (exists(candidate)) candidate = path.replace(/(\.[^.]+)$/, '-' + count++ + '$1');
    return candidate;
  }
  async function prepareImage(file, {max = 1600, quality = 0.85} = {}) {
    if (file.size > 25 * 1048576) throw new Error('Cette image dépasse 25 Mo.');
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, max / bitmap.width), canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
    if (!blob) throw new Error('Ce navigateur ne sait pas convertir cette image.');
    lastImageNote = kb(file.size) + ' → ' + kb(blob.size);
    return {base64: bytesToBase64(new Uint8Array(await blob.arrayBuffer())), size: blob.size};
  }

  // ---------- menu and footer ----------
  async function sharedDoc(file) {
    const path = 'includes/' + file;
    if (!st.docs.has(path)) st.docs.set(path, new DOMParser().parseFromString('<body>' + await readText(path) + '</body>', 'text/html'));
    return st.docs.get(path);
  }
  const sharedHtml = doc => doc.body.innerHTML.replace(/\n\s*\n\s*\n/g, '\n\n').trim() + '\n';
  let menuRefresh = 0;
  function refreshAfterMenu() { clearTimeout(menuRefresh); menuRefresh = setTimeout(() => { if (st.view === 'studio') { dropPreviews(); mountStudioPreview(); } }, 900); }
  function saveShared(file, label) {
    refreshAfterMenu();
    const path = 'includes/' + file;
    setDraft(path, {kind: 'text', text: sharedHtml(st.docs.get(path))}, label);
  }
  function menuModel(doc) {
    const items = [];
    for (const li of doc.querySelectorAll('ul.menu > li')) {
      const group = li.querySelector(':scope > details');
      if (group) items.push({kind: 'group', el: li, label: group.querySelector('summary')?.textContent.trim() || '', children: [...group.querySelectorAll('ul > li')].map(child => ({el: child, a: child.querySelector('a')}))});
      else items.push({kind: 'link', el: li, a: li.querySelector('a')});
    }
    return items;
  }

  // ---------- publishing ----------
  // What is worth a second look in the pages that are about to go online.
  function draftWarnings() {
    const warnings = [], known = new Set([...allPaths(), ...(isShop() ? SHOP_BUILT : [])]);
    for (const [path, draft] of st.drafts) {
      if (draft.kind !== 'text' || !['html', 'htm'].includes(ext(path))) continue;
      const doc = st.docs.get(path);
      if (!doc) continue;
      const label = path.startsWith('includes/') ? (path.includes('footer') ? 'Pied de page' : 'Menu') : pageLabel(path);
      if (!path.startsWith('includes/')) {
        const facts = pageFacts(doc);
        if (!facts.title) warnings.push(label + ' : la page n’a pas de titre');
        if (!facts.description && !/noindex/i.test(facts.robots)) warnings.push(label + ' : pas de description pour Google');
        const missing = [...doc.querySelectorAll('img')].filter(image => !(image.getAttribute('alt') || '').trim()).length;
        if (missing) warnings.push(label + ' : ' + missing + ' image' + (missing > 1 ? 's' : '') + ' sans description');
      }
      const broken = new Set();
      for (const node of doc.querySelectorAll('a[href],img[src]')) {
        const value = node.getAttribute(node.hasAttribute('href') ? 'href' : 'src'), target = resolveLink(path, value);
        if (target !== null && !linkExists(target, known)) broken.add(value);
      }
      if (broken.size) warnings.push(label + ' : lien' + (broken.size > 1 ? 's' : '') + ' vers une page ou un fichier introuvable (' + [...broken].slice(0, 2).join(', ') + (broken.size > 2 ? '…' : '') + ')');
    }
    return warnings;
  }
  // ---------- Boutique: a second site in the same editor. Its products and colours wait in the drafts like any page ----------
  const SHOP_REPO = 'cantinbruno/boutique', SHOP_URL = 'https://wolfguard-boutique.wgapi-k4x7q2.workers.dev/';
  const SHOP_FLOW = '/repos/' + SHOP_REPO + '/actions/workflows/publier.yml';
  // Written by the shop build: they exist online but not in the repository.
  const SHOP_BUILT = ['contact.html', 'livraison.html', 'mentions.html', 'cgv.html', 'retours.html', 'merci.html'];
  const SHOP_FIELDS = [['name', 'Nom'], ['category', 'Rayon'], ['price', 'Prix TTC (€)'], ['link', 'Prix Stripe (price_…) ou lien de paiement'], ['image', 'Photo (photos/….webp ou adresse https)'], ['delivery', 'Délai de livraison'], ['description', 'Description']];
  const SHOP_COLORS = [['bg', 'Fond'], ['card', 'Cartes'], ['ink', 'Texte'], ['soft', 'Texte discret'], ['a', 'Couleur 1'], ['b', 'Couleur 2'], ['c', 'Couleur 3']];
  const isShop = () => st.config?.repo === SHOP_REPO;
  // The pages of the shop live in this folder of its repository; the editor shows them without it.
  const base = () => isShop() ? 'site/' : '';
  const outside = (url, label) => '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
  const shopColor = (css, key) => new RegExp('--' + key + ':(#[0-9a-fA-F]{6})').exec(css)?.[1];
  // What would stop the shop from being built: the same rules as build.mjs in the shop repository.
  function shopProblems(catalogue) {
    const problems = [], ids = new Set();
    if (!String(catalogue.name || '').trim()) problems.push('Donne un nom à la boutique.');
    for (const p of catalogue.products) {
      const where = '« ' + (p.name || p.id) + ' » : ';
      if (!/^[a-z0-9-]{1,40}$/.test(p.id) || ids.has(p.id)) problems.push(where + 'identifiant invalide ou en double.');
      ids.add(p.id);
      if (!String(p.name || '').trim()) problems.push(where + 'nom manquant.');
      if (!(Number(p.price) > 0)) problems.push(where + 'prix manquant.');
      if (p.image && !/^(https:\/\/|photos\/[a-z0-9-]+\.webp$)/.test(p.image)) problems.push(where + 'la photo doit être photos/….webp ou commencer par https://');
      if (!p.draft && p.stock !== false && !/^(price_[A-Za-z0-9_]+|https:\/\/buy\.stripe\.com\/[A-Za-z0-9_\-/?=&%.]+)$/.test(String(p.link || ''))) problems.push(where + 'prix ou lien Stripe manquant (ou laisse-le en brouillon).');
    }
    return problems;
  }
  async function loadShop() {
    try {
      const [text, css] = await Promise.all([readText('products.json'), readText('boutique.css')]);
      if (st.shop?.text === text && st.shop.css === css) return;
      st.shop = {text, css, data: JSON.parse(text)};
    } catch (error) { if (error.name === 'AbortError') return; if (st.failure === error.message) return; st.failure = error.message; }
    if (live() && st.view === 'shop') paintKeep();
  }
  function shopHTML() {
    const shop = st.shop;
    if (!shop) return '<p class="wb-muted wb-pad">Chargement des produits…</p>';
    const locked = readOnlyEditing() ? ' disabled' : '';
    const input = (value, label, field, index) => '<label>' + label + (field === 'description' ? '<textarea rows="2" data-shop="' + field + '" data-index="' + index + '"' + locked + '>' + esc(value || '') + '</textarea>' : '<input' + (field === 'color' ? ' type="color"' : '') + ' data-shop="' + field + '" data-index="' + index + '" value="' + esc(value ?? '') + '"' + locked + '>') + '</label>';
    const product = (p, index) => '<section class="wb-card wb-product"><header><h3>' + esc(p.name || 'Nouveau produit') + (index === 0 ? ' · vedette' : '') + '</h3><div class="wb-row">'
      + '<label class="wb-check"><input type="checkbox" data-shop="draft" data-index="' + index + '"' + (p.draft ? ' checked' : '') + locked + '> Brouillon (hors ligne)</label>'
      + (index ? '<button type="button" class="wb-btn wb-small" data-act="shop-star" data-index="' + index + '"' + locked + '>Mettre en vedette</button>' : '')
      + '<button type="button" class="wb-btn wb-small" data-act="shop-del" data-index="' + index + '"' + locked + '>Supprimer</button></div></header><div class="wb-product-fields">' + SHOP_FIELDS.map(([field, label]) => input(p[field], label, field, index)).join('') + '</div></section>';
    return '<section class="wb-card"><header><h3>La boutique</h3><button type="button" class="wb-btn wb-small" data-act="shop-add"' + locked + '>' + ic('plus') + 'Ajouter un produit</button></header><div class="wb-product-fields">' + input(shop.data.name, 'Nom de la boutique', 'name', -1) + input(shop.data.intro, 'Phrase d’accroche', 'intro', -1) + '</div>'
      + '<div class="wb-product-fields">' + SHOP_COLORS.filter(([key]) => shopColor(shop.css, key)).map(([key, label]) => input(shopColor(shop.css, key), label, 'color', key)).join('') + '</div>'
      + '<p class="wb-muted">Tes changements partent en ligne avec « Publier ». Avant la première mise en ligne, ajoute ' + outside('https://github.com/' + SHOP_REPO + '/settings/secrets/actions', 'les secrets du dépôt') + ' : CLOUDFLARE_API_TOKEN, BOUTIQUE_IDENTITE, STRIPE_SECRET_KEY et STRIPE_PUBLISHABLE_KEY.</p></section>' + shop.data.products.map(product).join('');
  }
  // What is typed becomes a draft; coming back to the published text removes it.
  async function shopDraft(path, text, plain = value => value) {
    setDraft(path, {kind: 'text', text}, '');
    const entry = st.tree.get(path), source = entry && await st.cache.get(entry.sha);
    if (source && plain(source) === plain(text) && st.drafts.get(path)?.text === text) discardDraft(path);
  }
  function saveProducts() { st.shop.text = JSON.stringify(st.shop.data, null, 2) + '\n'; return shopDraft('products.json', st.shop.text, text => JSON.stringify(JSON.parse(text))); }
  function shopEdit(field) {
    if (!st.shop || readOnlyEditing()) return;
    const {shop: key, index} = field.dataset;
    if (key === 'color') {
      if (!/^#[0-9a-f]{6}$/i.test(field.value)) return;
      st.shop.css = st.shop.css.replace(new RegExp('--' + index + ':#[0-9a-fA-F]{6}'), '--' + index + ':' + field.value);
      shopDraft('boutique.css', st.shop.css); return;
    }
    const target = Number(index) < 0 ? st.shop.data : st.shop.data.products[Number(index)];
    if (key === 'draft') target.draft = field.checked;
    else if (key === 'price') target.price = Number(field.value.replace(',', '.')) || 0;
    else target[key] = field.value;
    saveProducts();
  }
  async function shopAction(action, index) {
    if (!st.shop || readOnlyEditing()) return;
    const products = st.shop.data.products;
    if (action === 'shop-add') products.push({id: 'produit-' + Date.now().toString(36), draft: true, name: '', price: 0, link: '', image: '', delivery: '', description: ''});
    else if (action === 'shop-star') products.unshift(...products.splice(index, 1));
    else if (action === 'shop-del') { if (!await appConfirm('Supprimer « ' + (products[index].name || 'ce produit') + ' » de la boutique ?')) return; products.splice(index, 1); }
    await saveProducts(); paintKeep();
  }
  // The commit is done; the shop itself goes online through its GitHub workflow, only with something to sell.
  async function deployShop() {
    const catalogue = JSON.parse(await readText('products.json'));
    if (!catalogue.products.some(p => !p.draft)) return 'Enregistré. La boutique n’est pas mise en ligne : tous les produits sont en brouillon.';
    try { await api(SHOP_FLOW + '/dispatches', {method: 'POST', body: {ref: 'main'}}); return 'Publié ! La boutique se met à jour dans une minute environ.'; }
    catch (error) { if (error.name === 'AbortError') throw error; return 'Enregistré, mais la mise en ligne n’a pas démarré : ' + error.message; }
  }
  // GitHub Pages does not host the shop: its workflow runs are read as if they were Pages builds.
  async function shopStatus() {
    const {workflow_runs: runs} = await api(SHOP_FLOW + '/runs?per_page=5');
    const builds = runs.map(run => ({status: run.status !== 'completed' ? 'building' : run.conclusion === 'success' ? 'built' : 'errored', updated_at: run.updated_at, error: {message: 'vérifie les deux secrets du dépôt boutique (lien dans Produits).'}}));
    return {builds, pages: {cname: 'Boutique', status: builds[0]?.status, html_url: builds.some(build => build.status === 'built') ? SHOP_URL : ''}};
  }
  async function switchSite(next) {
    if (next === site) return;
    if (draftCount() && !await appConfirm('Les modifications en attente de ce site seront perdues. Changer de site ?', {title: 'Changer de site', confirmLabel: 'Changer', danger: true})) return;
    site = next; history.clear(); await render();
  }

  // ---------- GitHub (Paramètres): the token, the state of each repository, merge and run again ----------
  let hub = {message: '', repos: null, chosen: '', details: {}, tokenOpen: false};
  // The token is only kept in memory during the call when "Site web" is closed.
  async function withToken(work) {
    st ||= fresh(); st.config = await loadConfig();
    try { return await work(); } finally { if (!live()) st.token = ''; }
  }
  const canGithub = () => !st.config.readOnly && allowed('github.manage');
  // The automatic tests of the latest commit of a branch, as one answer: a failure first, then what still runs.
  function testsOf(runs, head) {
    const tests = (runs || []).filter(run => run.event !== 'dynamic' && run.event !== 'schedule' && run.head_branch === head), last = tests.filter(run => run.head_sha === tests[0].head_sha);
    return last.find(run => run.conclusion === 'failure') || last.find(run => run.status !== 'completed') || last[0] || null;
  }
  const pill = ([tone, text]) => '<span class="hub-pill" data-tone="' + tone + '">' + text + '</span>';
  const testState = run => !run ? ['off', 'Aucun test'] : run.status !== 'completed' ? ['info', 'En cours'] : run.conclusion === 'success' ? ['ok', 'Réussis'] : run.conclusion === 'failure' ? ['bad', 'En échec'] : ['warn', 'Arrêtés'];
  // No certificate for a custom domain: GitHub cannot reach it, so the address does not lead to the site.
  const siteState = pages => !pages ? ['off', 'Pas de site'] : pages.unknown ? ['warn', 'État inconnu'] : pages.none ? ['warn', 'Pas publié'] : pages.status === 'errored' ? ['bad', 'Échec'] : pages.status === 'building' ? ['info', 'Mise en ligne'] : pages.cname && !pages.https_certificate && !pages.https_enforced && !pages.shop ? ['bad', 'Domaine à vérifier'] : ['ok', 'En ligne'];
  function githubHTML() {
    const chosen = hub.repos?.find(row => row.repo.full_name === hub.chosen) || hub.repos?.[0], write = canGithub();
    const button = (act, repo, number, label, tone = '') => '<button type="button" class="settings-btn' + tone + '" data-gh="' + act + '" data-repo="' + esc(repo) + '" data-number="' + Number(number || 0) + '"' + (write || act === 'refresh' ? '' : ' disabled') + '>' + label + '</button>';
    const line = (title, detail, actions) => '<li class="hub-row"><div><strong>' + title + '</strong><small>' + detail + '</small></div>' + actions + '</li>';
    const list = !hub.repos ? '<p class="settings-row-desc">' + (hub.message ? '' : 'Chargement des dépôts…') + '</p>'
      : hub.repos.map(row => '<button type="button" class="hub-repo" data-gh-repo="' + esc(row.repo.full_name) + '" aria-pressed="' + (row === chosen) + '"><strong>' + esc(row.repo.name) + '</strong><small>' + (row.repo.private ? 'Privé' : 'Public') + ' · ' + esc(ago(row.repo.pushed_at)) + '</small><span>' + pill(siteState(row.pages)) + (testState(row.run)[0] === 'bad' ? pill(['bad', 'Tests en échec']) : '') + (row.pulls.length ? pill(['info', row.pulls.length + ' à accepter']) : '') + '</span></button>').join('');
    let detail = '';
    if (chosen) {
      const {repo, run, pulls, pages} = chosen, commits = hub.details[repo.full_name], address = pages && !pages.none && /^https:\/\//.test(pages.html_url || '') ? pages.html_url : '';
      detail = '<header><div><h4>' + esc(repo.name) + '</h4><p>' + (repo.private ? 'Privé' : 'Public') + ' · branche ' + esc(repo.default_branch || 'main') + '</p></div><div class="actions">' + (run?.status === 'completed' ? button(run.conclusion === 'failure' ? 'rerun' : 'rerun-all', repo.full_name, run.id, 'Relancer les tests') : '') + (address ? '<a class="settings-btn" href="' + esc(address) + '" target="_blank" rel="noopener noreferrer">Voir le site</a>' : '') + '<a class="settings-btn" href="' + esc(repo.html_url) + '" target="_blank" rel="noopener noreferrer">Ouvrir sur GitHub</a></div></header>'
        + '<div class="hub-tiles">' + [['Tests', testState(run)], ['Site', siteState(pages)], ['Mises à jour proposées', pulls.length ? ['info', pulls.length + ' à accepter'] : ['off', 'Aucune']]].map(([name, state]) => '<div><small>' + name + '</small>' + pill(state) + '</div>').join('') + '</div>'
        + (pulls.length ? '<h5>Mises à jour proposées</h5><ul>' + pulls.map(pull => line(outside(pull.html_url, esc(pull.title)), 'n° ' + Number(pull.number) + ' par ' + esc(pull.user?.login || '?'), button('merge', repo.full_name, pull.number, 'Accepter'))).join('') + '</ul>' : '')
        + '<h5>Derniers changements</h5>' + (!commits ? '<p class="settings-row-desc">Chargement…</p>' : commits.length ? '<ul>' + commits.map(({commit, run: tests}) => line(outside(commit.html_url, esc(String(commit.commit?.message || '').split('\n')[0])), esc(ago(commit.commit?.author?.date)), tests ? pill(testState(tests)) : '')).join('') + '</ul>' : '<p class="settings-row-desc">Aucun changement à afficher.</p>');
    }
    const token = allowed('github.manage') ? '<details class="hub-token"' + (hub.tokenOpen || st.config.readOnly ? ' open' : '') + '><summary>Jeton GitHub · ' + (st.config.readOnly ? 'absent' : 'enregistré') + '</summary><p class="settings-row-desc">' + outside(tokenLink(), 'Créer un jeton') + ' en choisissant « All repositories », puis colle-le ici.</p><form class="settings-github-token" autocomplete="off"><input type="password" name="token" required spellcheck="false" placeholder="github_pat_…" aria-label="Jeton GitHub"><button type="submit" class="settings-btn primary">Enregistrer</button></form></details>' : '';
    return '<div class="hub-bar"><p role="status" class="settings-row-desc">' + esc(hub.message || (hub.repos ? hub.repos.length + ' dépôt' + (hub.repos.length > 1 ? 's' : '') : '')) + '</p>' + button('refresh', '', 0, 'Actualiser') + '</div><div class="hub-layout"><aside>' + list + token + '</aside>' + (detail ? '<section class="hub-detail">' + detail + '</section>' : '') + '</div>';
  }
  const paintGithub = host => { if (host.isConnected) host.innerHTML = githubHTML(); };
  // A right missing on one repository must not hide the others.
  const readOr = (route, other = null) => api(route).catch(error => { if (error.name === 'AbortError') throw error; return error.status === 404 ? null : other; });
  async function loadGithub(host) {
    try {
      hub.repos = await withToken(async () => {
        const list = await api(st.token ? '/user/repos?affiliation=owner&sort=pushed&per_page=100' : '/users/' + DEFAULT_REPO.split('/')[0] + '/repos?sort=pushed&per_page=100');
        return Promise.all(list.filter(repo => !repo.archived).map(async repo => {
          const base = '/repos/' + repo.full_name, shop = repo.full_name === SHOP_REPO;
          const [runs, pulls, pages] = await Promise.all([readOr(base + '/actions/runs?per_page=20'), readOr(base + '/pulls?state=open&per_page=20'),
            shop ? shopStatus().then(({pages: state}) => state.status ? {...state, shop: true} : {none: true}, error => { if (error.name === 'AbortError') throw error; return {unknown: true}; }) : repo.has_pages ? readOr(base + '/pages', {unknown: true}) : null]);
          return {repo, run: testsOf(runs?.workflow_runs, repo.default_branch), pulls: pulls || [], pages};
        }));
      });
    } catch (error) { if (error.name === 'AbortError') return; hub.message = error.message; }
    paintGithub(host); await loadDetail(host);
  }
  async function loadDetail(host) {
    const repo = (hub.repos?.find(row => row.repo.full_name === hub.chosen) || hub.repos?.[0])?.repo, name = repo?.full_name;
    if (!name || hub.details[name]) return;
    try {
      const [commits, runs] = await withToken(() => Promise.all([readOr('/repos/' + name + '/commits?per_page=8'), readOr('/repos/' + name + '/actions/runs?per_page=50')]));
      hub.details[name] = (commits || []).map(commit => ({commit, run: testsOf((runs?.workflow_runs || []).filter(run => run.head_sha === commit.sha), repo.default_branch)}));
    } catch (error) { if (error.name === 'AbortError') return; hub.message = error.message; hub.details[name] = []; }
    paintGithub(host);
  }
  // For Paramètres > Clés API: the names and dates of the secrets of each repository. GitHub never gives their value.
  async function repoSecrets(repos) {
    const before = st?.tokenProblem;
    try {
      return await withToken(async () => {
        if (!st.token) return {token: 'missing', repos: {}};
        let token = 'ok';
        const rows = await Promise.all(repos.map(repo => api('/repos/' + repo + '/actions/secrets?per_page=100').then(data => [repo, data.secrets || []], error => { if (error.name === 'AbortError') throw error; if (error.status === 401) token = 'refused'; return [repo, null]; })));
        return {token, repos: Object.fromEntries(rows)};
      });
    } finally { if (st) st.tokenProblem = before; }
  }
  async function githubAction(host, {gh, repo, number}) {
    const base = '/repos/' + repo;
    try {
      const done = await withToken(async () => {
        if (gh !== 'refresh' && !canGithub()) return '';
        if (gh === 'refresh') return ' ';
        if (gh === 'rerun' || gh === 'rerun-all') { await api(base + '/actions/runs/' + number + (gh === 'rerun' ? '/rerun-failed-jobs' : '/rerun'), {method: 'POST'}); return 'Tests relancés sur ' + repo + '.'; }
        const pull = await api(base + '/pulls/' + number);
        const state = ({clean: 'Tests réussis, aucun conflit.', unstable: 'Attention : des tests échouent ou ne sont pas finis.', dirty: 'Attention : il y a un conflit, GitHub refusera.', blocked: 'Attention : GitHub bloque cette mise à jour.'})[pull.mergeable_state] || 'État des tests inconnu.';
        if (!await appConfirm('« ' + pull.title + ' »\n\n' + state + '\n\nLe code sera ajouté à la branche ' + pull.base.ref + ' de ' + repo + '.', {title: 'Accepter la mise à jour n° ' + number, confirmLabel: 'Accepter'})) return '';
        // The sha makes GitHub refuse if the code changed since this confirmation.
        await api(base + '/pulls/' + number + '/merge', {method: 'PUT', body: {sha: pull.head.sha}});
        logSite('publish', 'GitHub : mise à jour n° ' + number + ' acceptée dans ' + repo, 0, 'github');
        return 'Mise à jour n° ' + number + ' acceptée dans ' + repo + '.';
      });
      if (!done) return;
      hub.message = done.trim(); hub.details = {};
    } catch (error) { if (error.name === 'AbortError') return; hub.message = error.message; }
    await loadGithub(host);
  }
  async function saveGithubToken(host, candidate) {
    try {
      await withToken(async () => {
        const previous = st.token, {repo, branch: published} = (await get('settings', KEY))?.value || {repo: DEFAULT_REPO, branch: ''};
        st.token = candidate;
        try { await api('/repos/' + repo); } catch (error) { st.token = previous; throw error; }
        await put('settings', {key: KEY, value: {repo, branch: published, tokenEnc: await encSecret(candidate)}});
      });
      hub.message = 'Jeton enregistré.'; hub.details = {}; hub.tokenOpen = false;
    } catch (error) { if (error.name === 'AbortError') return; hub.message = error.message; }
    await loadGithub(host);
  }
  async function mountGithub(host) {
    hub = {message: '', repos: null, chosen: '', details: {}, tokenOpen: !!host.dataset.token};
    delete host.dataset.token;
    if (!host.dataset.bound) {
      host.dataset.bound = '1';
      host.addEventListener('click', event => { const button = event.target.closest('[data-gh]'), row = event.target.closest('[data-gh-repo]'); if (button) githubAction(host, button.dataset); else if (row) { hub.chosen = row.dataset.ghRepo; hub.message = ''; paintGithub(host); loadDetail(host); } });
      host.addEventListener('toggle', event => { if (event.target.matches('.hub-token')) hub.tokenOpen = event.target.open; }, true);
      host.addEventListener('submit', event => { event.preventDefault(); saveGithubToken(host, event.target.elements.token.value.trim()); });
    }
    await loadGithub(host);
  }

  async function publish() {
    if (readOnly() || !draftCount()) return;
    if (isShop()) {
      let catalogue; try { catalogue = JSON.parse(await readText('products.json')); } catch (error) { st.failure = error.message; paint(); return; }
      const problems = shopProblems(catalogue), online = catalogue.products.filter(p => !p.draft).length;
      if (problems.length) { st.failure = problems.slice(0, 4).join(' '); paint(); return; }
      if (online && !await appConfirm('Mettre la boutique en ligne avec ' + online + ' produit' + (online > 1 ? 's' : '') + ' ? Tout le monde pourra la voir et acheter.', {title: 'Publier la boutique', confirmLabel: 'Publier'})) return;
    }
    const warnings = draftWarnings();
    if (warnings.length && !await appConfirm('Avant de publier, ' + warnings.length + ' point' + (warnings.length > 1 ? 's' : '') + ' à vérifier :\n\n• ' + warnings.slice(0, 8).join('\n• ') + (warnings.length > 8 ? '\n• … et ' + (warnings.length - 8) + ' autre(s)' : '') + '\n\nPublier quand même ?', {title: 'Vérification avant publication', confirmLabel: 'Publier quand même'})) return;
    // The plan du site (and robots.txt) follow every publication that touches a page.
    if (!isShop() && [...st.drafts.keys()].some(path => /\.html$/.test(path))) await regenerateSitemap({quiet: true});
    const count = draftCount();
    st.busy = 'Publication en cours…'; st.failure = ''; st.status = ''; paintPanelOnly(); updateBar();
    try {
      const head = await api(repoRoute() + '/git/ref/heads/' + branch().split('/').map(encodeURIComponent).join('/'));
      if (head.object.sha !== st.head.sha) throw new Error('Le site a été modifié ailleurs depuis que tu l’as ouvert. Actualise la page, puis republie.');
      const entries = [];
      for (const [path, draft] of st.drafts) {
        if (draft.kind === 'delete') { entries.push({path: base() + path, mode: '100644', type: 'blob', sha: null}); continue; }
        const blob = await api(repoRoute() + '/git/blobs', {method: 'POST', body: {content: draft.base64 || textToBase64(draft.text), encoding: 'base64'}});
        entries.push({path: base() + path, mode: '100644', type: 'blob', sha: blob.sha});
      }
      const tree = await api(repoRoute() + '/git/trees', {method: 'POST', body: {base_tree: st.head.tree, tree: entries}});
      const titles = [...st.drafts].map(([path, draft]) => describeDraft(path, draft).title).slice(0, 4).join(', ');
      const message = (st.note.trim() || 'Mise à jour du site') + ' — ' + count + ' fichier' + (count > 1 ? 's' : '') + ' (' + titles + (draftCount() > 4 ? '…' : '') + ')';
      const commit = await api(repoRoute() + '/git/commits', {method: 'POST', body: {message, tree: tree.sha, parents: [st.head.sha]}});
      await api(repoRoute() + '/git/refs/heads/' + branch().split('/').map(encodeURIComponent).join('/'), {method: 'PATCH', body: {sha: commit.sha}});
      st.drafts.clear(); st.docs.clear(); st.cache.clear(); st.note = '';
      logSite('publish', st.note.trim() || titles, count);
      st.status = 'Publié ! Le site se met à jour dans une minute environ.'; st.watchUntil = Date.now() + 180000; st.view = 'publish';
      st.busy = '';
      await loadSite({quiet: true});
      if (isShop()) { st.status = await deployShop(); paint(); }
    } catch (error) { st.busy = ''; if (error.name !== 'AbortError') st.failure = error.message; paint(); }
  }

  async function restoreVersion(sha, when) {
    if (readOnly()) return;
    if (draftCount() && !await appConfirm('Des modifications en attente seront perdues si tu reviens à une ancienne version. Continuer ?', {title: 'Revenir à une version', confirmLabel: 'Continuer', danger: true})) return;
    if (!await appConfirm('Remettre le site tel qu’il était le ' + when + ' ? La version actuelle reste dans la liste des versions : tu pourras y revenir.', {title: 'Revenir à cette version', confirmLabel: 'Revenir à cette version', danger: true})) return;
    st.busy = 'Retour à la version choisie…'; st.failure = ''; paint();
    try {
      const target = await api(repoRoute() + '/git/commits/' + sha);
      // Only the pages of the shop go back in time, not its payment code.
      if (isShop()) {
        const folder = (await api(repoRoute() + '/git/trees/' + target.tree.sha)).tree.find(item => item.path === 'site' && item.type === 'tree');
        if (!folder) throw new Error('Cette version est trop ancienne pour être reprise.');
        target.tree = await api(repoRoute() + '/git/trees', {method: 'POST', body: {base_tree: st.head.tree, tree: [{path: 'site', mode: '040000', type: 'tree', sha: folder.sha}]}});
      }
      const commit = await api(repoRoute() + '/git/commits', {method: 'POST', body: {message: 'Retour à la version du ' + when, tree: target.tree.sha, parents: [st.head.sha]}});
      await api(repoRoute() + '/git/refs/heads/' + branch().split('/').map(encodeURIComponent).join('/'), {method: 'PATCH', body: {sha: commit.sha}});
      st.drafts.clear(); st.docs.clear(); st.cache.clear();
      logSite('restore', when);
      st.status = 'Le site est revenu à la version du ' + when + '. Il se met à jour dans une minute.'; st.watchUntil = Date.now() + 180000;
      st.busy = '';
      await loadSite({quiet: true});
      if (isShop()) { st.status = 'Version du ' + when + ' reprise. ' + await deployShop(); paint(); }
    } catch (error) { st.busy = ''; if (error.name !== 'AbortError') st.failure = error.message; paint(); }
  }

  // ---------- optimisations ----------
  async function optimizeImage(path) {
    if (!['png', 'jpg', 'jpeg'].includes(ext(path))) return;
    st.busy = 'Optimisation de ' + baseName(path) + '…'; st.failure = ''; paint();
    try {
      const source = await readBase64(path);
      const blob = new Blob([base64ToBytes(source)], {type: MIME[ext(path)]});
      const {base64, size} = await prepareImage(new File([blob], baseName(path), {type: blob.type}), {max: 1600});
      const before = st.tree.get(path)?.size || blob.size;
      if (size >= before * 0.9) { st.busy = ''; st.status = baseName(path) + ' est déjà bien optimisée.'; paint(); return; }
      const target = uniquePath(path.replace(/\.[^.]+$/, '') + '.webp');
      setDraft(target, {kind: 'binary', base64, size}, '');
      // Every file that mentions the old picture now points to the new one.
      let changed = 0;
      for (const candidate of allPaths().filter(file => TEXT_EXT.has(ext(file)) && file !== 'sitemap.xml')) {
        const text = await readText(candidate);
        if (!text.includes(path)) continue;
        const next = text.split(path).join(target);
        setDraft(candidate, {kind: 'text', text: next}, '');
        st.docs.delete(candidate); changed++;
      }
      setDraft(path, {kind: 'delete'}, '');
      st.busy = ''; st.status = baseName(path) + ' : ' + kb(before) + ' → ' + kb(size) + ' (' + changed + ' fichier' + (changed > 1 ? 's' : '') + ' mis à jour). Pense à publier.';
      paint();
    } catch (error) { st.busy = ''; if (error.name !== 'AbortError') st.failure = error.message; paint(); }
  }

  const sitemapOrigin = async () => ((await readText('CNAME')).trim() ? 'https://www.' + (await readText('CNAME')).trim().replace(/^www\./, '') : 'https://' + st.config.repo.split('/')[0] + '.github.io');
  async function regenerateSitemap({quiet = false} = {}) {
    const origin = await sitemapOrigin();
    const today = new Date().toISOString().slice(0, 10);
    const old = await readText('sitemap.xml');
    const existing = new Map([...old.matchAll(/<url>\s*<loc>([^<]+)<\/loc>[\s\S]*?<\/url>/g)].map(match => [match[1], match[0]]));
    const rows = [];
    for (const path of pagePaths()) {
      const doc = await pageDoc(path);
      if (path === '404.html' || /noindex/i.test(meta(doc, 'meta[name=robots]'))) continue;
      const url = path === 'index.html' ? origin + '/' : origin + '/' + path.replace(/index\.html$/, '');
      const previous = existing.get(url) || existing.get(url.replace(/\/$/, ''));
      rows.push(previous ? previous.replace(/<lastmod>[^<]*<\/lastmod>/, st.drafts.has(path) ? '<lastmod>' + today + '</lastmod>' : '$&') : '<url>\n<loc>' + url + '</loc>\n<lastmod>' + today + '</lastmod>\n<changefreq>monthly</changefreq>\n<priority>0.7</priority>\n</url>');
    }
    const text = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + rows.join('\n') + '\n</urlset>\n';
    setDraft('sitemap.xml', {kind: 'text', text}, '');
    // A robots.txt pointing to the plan is added once if the site has none.
    if (!exists('robots.txt')) setDraft('robots.txt', {kind: 'text', text: 'User-agent: *\nAllow: /\n\nSitemap: ' + origin + '/sitemap.xml\n'}, '');
    if (!quiet) { st.status = 'Plan du site préparé : ' + rows.length + ' pages. Pense à publier.'; paint(); }
  }
  // GitHub Pages shows 404.html for any unknown address: built from the home page, with its look, and editable like any page.
  async function create404() {
    if (exists('404.html') || !exists('index.html')) return;
    const doc = new DOMParser().parseFromString(serialize(await pageDoc('index.html')), 'text/html');
    if (!doc.querySelector('base')) { const base = doc.createElement('base'); base.setAttribute('href', '/'); doc.head.prepend(base); }
    doc.querySelector('link[rel=canonical]')?.remove();
    setFacts(doc, {title: 'Page introuvable', description: '', robots: 'noindex, nofollow'});
    const main = doc.querySelector('main') || doc.querySelector('#content, .content, article') || doc.body;
    main.innerHTML = '<section style="padding:80px 20px;text-align:center"><h1>Page introuvable</h1><p>Cette adresse n’existe pas ou a changé.</p><p><a href="/">Retour à l’accueil</a></p></section>';
    st.docs.set('404.html', doc); pushHistory('404.html', serialize(doc));
    setDraft('404.html', {kind: 'text', text: serialize(doc)}, '');
    st.page = '404.html'; st.view = 'studio'; st.panel = 'settings'; st.sel = -1;
    st.status = 'Page 404 créée à partir de l’accueil : modifie son texte puis publie.'; paint();
  }

  function refreshHistoryButtons() {
    const undo = $('[data-act=undo-page]'), redo = $('[data-act=redo-page]');
    if (undo) undo.disabled = !canUndo();
    if (redo) redo.disabled = !canRedo();
  }
  async function duplicatePage(path, name, opts = {}) {
    const clean = name.trim().toLowerCase().replace(/\.html$/, '').replace(/[^\w/-]+/g, '-').replace(/^-+|-+$/g, '');
    if (!clean) { st.failure = 'Indique un nom de page (lettres, chiffres et tirets).'; paint(); return; }
    const target = dirName(path) ? dirName(path) + '/' + clean + '.html' : clean + '.html';
    if (exists(target)) { st.failure = 'Une page porte déjà ce nom.'; paint(); return; }
    const doc = new DOMParser().parseFromString(serialize(await pageDoc(path)), 'text/html');
    const canonical = doc.querySelector('link[rel=canonical]');
    if (canonical) canonical.setAttribute('href', canonical.getAttribute('href').replace(/[^/]*$/, '') + baseName(target));
    for (const selector of ['meta[property="og:url"]']) doc.querySelector(selector)?.setAttribute('content', canonical?.getAttribute('href') || '');
    setFacts(doc, {title: opts.title || 'Nouvelle page', description: ''});
    if (opts.blank) { const main = doc.querySelector('main') || doc.querySelector('#content, .content, article'); if (main) { const make = (PAGE_TEMPLATES.find(row => row[0] === opts.kind) || PAGE_TEMPLATES[0])[2]; main.innerHTML = make(escapeHtml(opts.title || 'Nouvelle page')); fillButtons(doc, main); } }
    st.docs.set(target, doc);
    pushHistory(target, serialize(doc));
    setDraft(target, {kind: 'text', text: serialize(doc)}, '');
    st.page = target; st.view = 'studio'; st.panel = 'settings'; st.sel = -1; st.status = opts.blank ? 'Page créée. Clique sur un texte pour l’écrire, puis publie. Le plan du site suit à la publication.' : 'Page créée à partir de « ' + baseName(path) + ' ». Modifie-la puis publie.';
    paint();
  }

  // ---------- history (undo / redo of page edits) ----------
  const history = new Map();
  function pushHistory(path, text) {
    let entry = history.get(path);
    if (!entry) { history.set(path, {list: [text], i: 0}); return; }
    if (entry.list[entry.i] === text) return;
    entry.list = entry.list.slice(0, entry.i + 1); entry.list.push(text);
    if (entry.list.length > 40) entry.list.shift();
    entry.i = entry.list.length - 1;
  }
  const canUndo = () => { const entry = history.get(st.page); return !!entry && entry.i > 0; };
  const canRedo = () => { const entry = history.get(st.page); return !!entry && entry.i < entry.list.length - 1; };
  function stepHistory(direction) {
    const entry = history.get(st.page);
    if (!entry || readOnlyEditing()) return;
    const next = entry.i + direction;
    if (next < 0 || next >= entry.list.length) return;
    clearTimeout(saveTimer);
    entry.i = next;
    const text = entry.list[next];
    st.docs.set(st.page, new DOMParser().parseFromString(text, 'text/html'));
    setDraft(st.page, {kind: 'text', text}, '');
    const original = st.tree.get(st.page);
    if (original && st.cache.has(original.sha)) st.cache.get(original.sha).then(source => { if (sameMarkup(source, text) && st.drafts.get(st.page)?.text === text) { discardDraft(st.page); updateBar(); } });
    st.sel = -1; st.previewKey++; paint();
  }

  // ---------- site analysis (links, images, search settings) ----------
  const textNodes = doc => {
    const walker = doc.createTreeWalker(doc.body, 4), nodes = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (!node.parentElement?.closest('script,style,noscript') && node.nodeValue.trim()) nodes.push(node);
    return nodes;
  };
  function resolveLink(from, href) {
    const value = (href || '').trim();
    if (!value || /^(#|mailto:|tel:|sms:|javascript:|data:|blob:)/i.test(value) || /^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith('//')) return null;
    try {
      const base = from.startsWith('includes/') ? '' : dirName(from);
      const url = new URL(value, 'https://site.invalid/' + base + (base ? '/' : ''));
      return decodeURIComponent(url.pathname.slice(1));
    } catch { return null; }
  }
  function linkExists(path, known) {
    if (!path) return true;
    const clean = path.replace(/\/+$/, '');
    return [path, clean, clean + '.html', (clean ? clean + '/' : '') + 'index.html'].some(candidate => known.has(candidate));
  }
  function analyse() {
    const known = new Set(allPaths()), broken = [], noAlt = [], seo = [];
    const sources = [...pagePaths(), 'includes/header.html', 'includes/footer.html'];
    for (const path of sources) {
      const doc = st.docs.get(path);
      if (!doc) continue;
      const seen = new Set();
      for (const node of doc.querySelectorAll('a[href],img[src],link[href],script[src],source[src]')) {
        const href = node.getAttribute(node.hasAttribute('href') ? 'href' : 'src'), target = resolveLink(path, href);
        if (target === null || seen.has(href)) continue;
        seen.add(href);
        if (!linkExists(target, known)) broken.push({path, href, kind: node.tagName === 'A' ? 'lien' : 'fichier'});
      }
      if (path.startsWith('includes/')) continue;
      const missing = [...doc.querySelectorAll('img')].filter(image => !(image.getAttribute('alt') || '').trim()).length;
      if (missing) noAlt.push({path, count: missing});
      const facts = pageFacts(doc), problems = [!facts.title && 'sans titre', facts.title.length > 60 && 'titre trop long', !facts.description && 'sans description', facts.description.length > 160 && 'description trop longue', !facts.h1 && 'sans titre principal'].filter(Boolean);
      if (problems.length && !/noindex/i.test(facts.robots)) seo.push({path, problems});
    }
    const heavy = [...st.tree].filter(([path, entry]) => IMAGE_EXT.has(ext(path)) && (entry.size || 0) > 500 * 1024 && exists(path)).map(([path, entry]) => ({path, size: entry.size})).sort((a, b) => b.size - a.size);
    const total = [...st.tree].filter(([path]) => IMAGE_EXT.has(ext(path)) && exists(path)).reduce((sum, [, entry]) => sum + (entry.size || 0), 0);
    return {broken, noAlt, seo, heavy, total, count: sources.length};
  }
  async function loadForAnalysis() {
    if (st.analysing) return;
    st.analysing = true;
    try {
      if (!st.seoLoaded) await loadAllPages((done, total) => { const label = $('#websiteAnalysisProgress'); if (label) label.textContent = 'Analyse des pages… ' + done + ' / ' + total; });
      await Promise.all([sharedDoc('header.html'), sharedDoc('footer.html')]).catch(() => {});
    } finally { st.analysing = false; }
    if (live() && needsAnalysis()) paintKeep();
  }
  const needsAnalysis = () => st.view === 'home' || (st.view === 'pages' && st.findOpen);
  const analysisReady = () => st.seoLoaded && st.docs.has('includes/header.html');

  // ---------- new page ----------
  function newPageHTML() {
    const folders = GROUPS.filter(([folder]) => pagePaths().some(path => (folder ? group(path) === folder : !path.includes('/'))));
    return `<form id="websiteNewPage" class="wb-card wb-newpage"><header><h3>Nouvelle page</h3></header>
      <p class="wb-muted">La page reprend le style, le menu et le pied de page d’une page du même dossier. Tu écris ensuite directement dans l’aperçu.</p>
      <div class="wb-grid2"><label>Titre de la page<input id="websiteNewTitle" required maxlength="120" placeholder="Ex. Nos tarifs"></label>
      <label>Adresse <small>(lettres, chiffres, tirets)</small><input id="websiteNewName" required maxlength="60" placeholder="nos-tarifs"></label></div>
      <div class="wb-grid2"><label>Où la ranger ?<select id="websiteNewFolder">${folders.map(([folder, label]) => `<option value="${esc(folder)}">${esc(label)}</option>`).join('')}</select></label>
      <label>Modèle de page<select id="websiteNewTemplate">${PAGE_TEMPLATES.map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select></label></div>
      <div class="wb-row"><button type="submit" class="wb-btn wb-primary">${ic('plus')}Créer la page</button><button type="button" class="wb-btn" data-act="cancel-new">Annuler</button></div></form>`;
  }
  async function createPage(event) {
    event.preventDefault();
    const title = $('#websiteNewTitle').value.trim(), name = $('#websiteNewName').value, folder = $('#websiteNewFolder').value;
    const inFolder = pagePaths().filter(path => (folder ? group(path) === folder : !path.includes('/')));
    const template = inFolder.find(path => !/(^|\/)index\.html$/.test(path)) || inFolder[0];
    if (!template || !title) return;
    st.newPage = false;
    await duplicatePage(template, name, {title, blank: true, kind: $('#websiteNewTemplate')?.value || 'blank'});
  }

  // ---------- search and replace across the whole site ----------
  const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Search and replace over the whole site: options, several places (texts, titles, descriptions, image captions), per-page choice.
  function searchRegex() {
    if (!st.find) return null;
    let source = escapeRegex(st.find);
    if (st.findWord) source = '(?<![\\p{L}\\p{N}_])' + source + '(?![\\p{L}\\p{N}_])';
    return new RegExp(source, 'gu' + (st.findCase ? '' : 'i'));
  }
  // The pieces of a page the search may touch.
  function searchTargets(doc) {
    const targets = textNodes(doc).map(node => ({kind: 'text', get: () => node.nodeValue, set: value => { node.nodeValue = value; }}));
    if (st.findScope === 'all') {
      const title = doc.querySelector('title'), description = doc.querySelector('meta[name=description]');
      if (title) targets.push({kind: 'title', get: () => title.textContent, set: value => setFacts(doc, {title: value})});
      if (description) targets.push({kind: 'description', get: () => description.getAttribute('content') || '', set: value => setFacts(doc, {description: value})});
      for (const image of doc.querySelectorAll('img[alt]')) targets.push({kind: 'image', get: () => image.getAttribute('alt') || '', set: value => image.setAttribute('alt', value)});
    }
    return targets;
  }
  const KIND_LABEL = {text: 'Texte', title: 'Titre Google', description: 'Description Google', image: 'Image'};
  function snippet(text, expression) {
    const flat = text.replace(/\s+/g, ' ').trim(), match = new RegExp(expression.source, expression.flags.replace('g', '')).exec(flat);
    if (!match) return esc(flat.slice(0, 120));
    const start = Math.max(0, match.index - 40), end = Math.min(flat.length, match.index + match[0].length + 60);
    return (start ? '…' : '') + esc(flat.slice(start, match.index)) + '<mark>' + esc(match[0]) + '</mark>' + esc(flat.slice(match.index + match[0].length, end)) + (end < flat.length ? '…' : '');
  }
  function findMatches() {
    const expression = searchRegex();
    if (!expression) return [];
    const found = [];
    for (const path of pagePaths()) {
      const doc = st.docs.get(path);
      if (!doc) continue;
      let count = 0;
      const samples = [];
      for (const target of searchTargets(doc)) {
        const text = target.get(), matches = text.match(expression);
        if (!matches) continue;
        count += matches.length;
        if (samples.length < 3) samples.push({kind: target.kind, html: snippet(text, expression)});
      }
      if (count) found.push({path, count, samples});
    }
    return found;
  }
  async function replaceEverywhere() {
    const expression = searchRegex(), value = st.replace;
    if (!expression || readOnlyEditing()) return;
    const found = findMatches().filter(row => !st.findSkip.has(row.path)), total = found.reduce((sum, row) => sum + row.count, 0);
    if (!found.length) return;
    if (!await appConfirm('Remplacer « ' + st.find + ' » par « ' + value + ' » : ' + total + ' endroit' + (total > 1 ? 's' : '') + ' dans ' + found.length + ' page' + (found.length > 1 ? 's' : '') + ' ? Rien n’est publié tant que tu ne publies pas, et tu peux tout annuler.', {title: 'Remplacer partout', confirmLabel: 'Remplacer'})) return;
    for (const row of found) {
      const doc = st.docs.get(row.path);
      for (const target of searchTargets(doc)) {
        const text = target.get();
        expression.lastIndex = 0;
        if (expression.test(text)) { expression.lastIndex = 0; target.set(text.replace(expression, () => value)); }
      }
      pushHistory(row.path, serialize(doc));
      commitDoc(row.path, 'Remplacement de « ' + st.find + ' »');
    }
    st.status = total + ' remplacement' + (total > 1 ? 's' : '') + ' préparé' + (total > 1 ? 's' : '') + ' dans ' + found.length + ' page' + (found.length > 1 ? 's' : '') + '. Vérifie dans l’aperçu puis publie.';
    st.find = ''; st.findSkip.clear();
    paint();
  }
  function searchHTML() {
    if (!analysisReady()) return '<p class="wb-muted wb-pad" id="websiteAnalysisProgress">Lecture de toutes les pages…</p>';
    const rows = findMatches(), kept = rows.filter(row => !st.findSkip.has(row.path)), total = kept.reduce((sum, row) => sum + row.count, 0);
    const results = rows.length ? `<div class="wb-hits">${rows.map(row => `<article class="wb-hit" data-skipped="${st.findSkip.has(row.path)}"><header><label class="wb-check"><input type="checkbox" data-find-include="${esc(row.path)}" ${st.findSkip.has(row.path) ? '' : 'checked'}><span><strong>${esc(pageLabel(row.path))}</strong><small>/${esc(row.path.replace(/index\\.html$/, ''))}</small></span></label><span class="wb-tag">${row.count}</span><button type="button" class="wb-btn wb-small" data-page="${esc(row.path)}">Ouvrir</button></header><ul>${row.samples.map(sample => `<li><em>${esc(KIND_LABEL[sample.kind])}</em><span>${sample.html}</span></li>`).join('')}</ul></article>`).join('')}</div>`
      : st.find ? `<div class="wb-emptyfind"><strong>Aucun résultat</strong><p>« ${esc(st.find)} » n’apparaît dans aucune page${st.findScope === 'all' ? '' : ' (textes seulement : essaie « Textes, titres et images »)'}.</p></div>`
      : '';
    return `<div class="wb-find"><section class="wb-card wb-findbar">
      <div class="wb-findrow"><label class="wb-fieldbig">${ic('seo')}<input id="websiteFind" type="search" value="${esc(st.find)}" placeholder="Rechercher dans tout le site…" autocomplete="off" aria-label="Texte à chercher"></label><span class="wb-arrow" aria-hidden="true">→</span><label class="wb-fieldbig">${ic('pencil')}<input id="websiteReplace" type="text" value="${esc(st.replace)}" placeholder="Remplacer par…" autocomplete="off" aria-label="Remplacer par" ${readOnlyEditing() ? 'disabled' : ''}></label></div>
      <div class="wb-findopts"><label class="wb-check"><input type="checkbox" id="websiteCase" ${st.findCase ? 'checked' : ''}><span>Respecter les majuscules</span></label><label class="wb-check"><input type="checkbox" id="websiteWord" ${st.findWord ? 'checked' : ''}><span>Mot entier</span></label>
        <label class="wb-scope">Chercher dans <select id="websiteScope"><option value="text" ${st.findScope === 'text' ? 'selected' : ''}>Les textes des pages</option><option value="all" ${st.findScope === 'all' ? 'selected' : ''}>Textes, titres, descriptions et images</option></select></label></div>
      ${st.find ? `<div class="wb-row"><span class="wb-pill" data-tone="${rows.length ? 'warn' : ''}">${rows.length ? rows.reduce((sum, row) => sum + row.count, 0) + ' résultat' + (rows.reduce((sum, row) => sum + row.count, 0) > 1 ? 's' : '') + ' dans ' + rows.length + ' page' + (rows.length > 1 ? 's' : '') : 'Aucun résultat'}</span>${kept.length && !readOnlyEditing() ? `<button type="button" class="wb-btn wb-primary" data-act="replace-all">${ic('refresh')}Remplacer ${total} occurrence${total > 1 ? 's' : ''} dans ${kept.length} page${kept.length > 1 ? 's' : ''}</button>` : ''}</div>` : ''}</section>${results}</div>`;
  }

  // ---------- views: home, search ----------
  // ---------- visit counter (kept by WolfGuard: no cookie, no address) and activity journal ----------
  const COUNTER_START = '/* wolfguard-counter:start */', COUNTER_END = '/* wolfguard-counter:end */';
  const cloudOn = () => typeof WolfGuardCloud !== 'undefined' && !!WolfGuardCloud.hasSession?.();
  const siteOrigin = () => { try { return new URL(st.pages?.html_url || '').origin; } catch { return ''; } };
  const counterFile = () => ['includes/load.js', 'includes/auto.js'].find(path => st.tree.has(path) || st.drafts.has(path)) || '';
  function logSite(action, summary = '', pages = 0, from = site) {
    if (!cloudOn()) return;
    WolfGuardCloud.agentRequest('website/log', {action, site: from, summary: ((from === 'shop' ? 'Boutique : ' : '') + summary).slice(0, 200), pages}).catch(() => {});
  }
  async function loadStats() {
    if (st.statsLoading || !cloudOn() || !allowed('website.read')) return;
    st.statsLoading = true;
    // Twice the period gives the previous one to compare with.
    const days = st.period, ask = count => WolfGuardCloud.agentRequest('website/stats?days=' + count);
    try { const [now, both] = await Promise.all([ask(days), ask(days * 2)]); st.stats = {...now, previous: both.total - now.total}; } catch (error) { st.stats = {error: error.message || 'Statistiques indisponibles.'}; }
    st.statsLoading = false;
    if (live() && st.view === 'home') paintKeep();
  }
  async function toggleCounter(enable) {
    if (readOnly() || !cloudOn()) return;
    const origin = siteOrigin(), path = counterFile();
    if (!origin) { st.failure = 'Adresse du site inconnue : actualise la page.'; paint(); return; }
    if (!path) { st.failure = 'Aucun fichier de scripts commun (includes/load.js) pour placer le compteur.'; paint(); return; }
    try {
      let text = st.drafts.get(path)?.text ?? await readText(path);
      text = text.replace(new RegExp('\\n?' + COUNTER_START.replace(/[*/]/g, '\\$&') + '[\\s\\S]*?' + COUNTER_END.replace(/[*/]/g, '\\$&') + '\\n?'), '\n');
      if (enable) text = text.replace(/\s*$/, '\n') + COUNTER_START + "\n;(function(){try{var k='wg-hit:'+location.pathname;if(sessionStorage.getItem(k))return;sessionStorage.setItem(k,'1');fetch('" + WolfGuardCloud.API_ORIGIN + "/api/website/hit',{method:'POST',mode:'no-cors',keepalive:true,headers:{'Content-Type':'text/plain'},body:JSON.stringify({p:location.pathname,r:document.referrer})});}catch(e){}})();\n" + COUNTER_END + '\n';
      await WolfGuardCloud.agentRequest('website/origins', enable ? {origin} : {origin, remove: true});
      setDraft(path, {kind: 'text', text}, '');
      st.status = enable ? 'Compteur activé. Publie pour qu’il commence à compter les visites.' : 'Compteur désactivé. Publie pour retirer le script du site.';
      logSite(enable ? 'counter-on' : 'counter-off', origin);
      st.stats = null;
      paint();
    } catch (error) { st.failure = error.message || 'Compteur non modifié.'; paint(); }
  }
  // Visits of the chosen period as a dashboard; without the counter, a single card explains how to get them.
  function visitsHTML(healthCard, facts) {
    const note = (text, action = '') => `${facts}<div class="wb-kpis">${healthCard}</div><section class="wb-card"><header><h3>Visites</h3></header><p class="wb-muted">${text}</p>${action}</section>`;
    if (!cloudOn() || !allowed('website.read')) return note('Les visites s’affichent quand tu es connecté à ton compte avec le droit de consulter le site.');
    const stats = st.stats;
    if (!stats) return note('Chargement…');
    if (stats.error) return note(esc(stats.error));
    if (!stats.origins.includes(siteOrigin())) return note('Compte les visites de ton site sans cookie, sans adresse IP et sans service externe. Les chiffres restent chez toi.', readOnly() ? '' : `<button type="button" class="wb-btn wb-primary" data-act="counter-on">${ic('plus')}Activer le compteur de visites</button>`);
    const byDay = new Map(stats.perDay.map(row => [row.day, row.hits])), days = [];
    for (let time = Date.parse(stats.since + 'T00:00:00Z'); time <= Date.now(); time += 86400000) { const day = new Date(time).toISOString().slice(0, 10); days.push([day, byDay.get(day) || 0]); }
    const max = Math.max(1, ...days.map(row => row[1])), best = days.reduce((top, row) => row[1] > top[1] ? row : top, days[0]);
    const number = value => value.toLocaleString('fr-FR'), shortDay = day => new Date(day).toLocaleDateString('fr-FR', {day: 'numeric', month: 'short'});
    const change = stats.previous ? Math.round(100 * (stats.total - stats.previous) / stats.previous) : null;
    const kpi = (label, value, detail, tone = '') => `<section class="wb-card wb-kpi"><small>${label}</small><strong>${value}</strong><em data-tone="${tone}">${detail}</em></section>`;
    const points = days.map((row, i) => (days.length > 1 ? i * 600 / (days.length - 1) : 0).toFixed(1) + ',' + (150 - row[1] / max * 140).toFixed(1)).join(' ');
    const bars = (rows, empty = 'Aucune donnée.') => { const top = Math.max(1, ...rows.map(row => row.hits)); return rows.length ? `<ul class="wb-toplist">${rows.slice(0, 6).map(row => `<li style="--share:${Math.round(100 * row.hits / top)}%"><span title="${esc(row.name)}">${esc(row.name)}</span><b>${number(row.hits)}</b></li>`).join('')}</ul>` : `<p class="wb-muted">${empty}</p>`; };
    const card = (title, body) => `<section class="wb-card"><header><h3>${title}</h3></header>${body}</section>`;
    // Visits without a referring site are the direct ones.
    const sources = stats.referrers.slice(0, 3), named = sources.reduce((sum, row) => sum + row.hits, 0);
    const slices = [...sources, {name: 'Direct et autres', hits: Math.max(0, stats.total - named)}].filter(row => row.hits);
    const colors = ['#a78bfa', '#4cc3ff', '#3ecf8e', '#f2c14e'];
    let from = 0;
    const gradient = slices.map((row, i) => { const to = from + 100 * row.hits / (stats.total || 1), part = `${colors[i]} ${from}% ${to}%`; from = to; return part; }).join(',');
    const week = [0, 0, 0, 0, 0, 0, 0];
    for (const [day, hits] of days) week[(new Date(day).getUTCDay() + 6) % 7] += hits;
    const names = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['fr'], {type: 'region'}) : null;
    return `<div class="wb-period" role="group" aria-label="Période">${facts}${[7, 30].map(value => `<button type="button" class="wb-btn wb-small" data-period="${value}" aria-pressed="${st.period === value}">${value} jours</button>`).join('')}</div>
      <div class="wb-kpis">${kpi('Visites · ' + st.period + ' j', number(stats.total), change === null ? 'pas encore de période précédente' : (change >= 0 ? '▲ ' : '▼ ') + Math.abs(change) + ' % sur la période précédente', change === null ? '' : change >= 0 ? 'good' : 'bad')}${kpi('Par jour', number(Math.round(stats.total / days.length)), 'en moyenne')}${kpi('Meilleur jour', number(best[1]), best[1] ? shortDay(best[0]) : '—')}${healthCard}</div>
      <div class="wb-dash-wide">${card('Visites par jour', `<svg class="wb-curve" viewBox="0 0 600 150" preserveAspectRatio="none" role="img" aria-label="Visites par jour"><polygon points="0,150 ${points} 600,150"/><polyline points="${points}"/></svg><p class="wb-muted wb-axis"><span>${shortDay(days[0][0])}</span><span>${shortDay(days.at(-1)[0])}</span></p>`)}
        ${card('Provenance', slices.length ? `<div class="wb-donutrow"><div class="wb-donut" style="background:conic-gradient(${gradient})" aria-hidden="true"></div><ul>${slices.map((row, i) => `<li><i style="background:${colors[i]}"></i>${esc(row.name)} <b>${Math.round(100 * row.hits / stats.total)} %</b></li>`).join('')}</ul></div>` : '<p class="wb-muted">Aucune donnée.</p>')}</div>
      <div class="wb-grid3">${card('Pages les plus vues', bars(stats.pages))}${card('Jours les plus actifs', `<div class="wb-week">${['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((letter, i) => `<div title="${number(week[i])} visites"><i style="height:${Math.round(100 * week[i] / Math.max(1, ...week))}%"></i><small>${letter}</small></div>`).join('')}</div>`)}${card('Pays', bars(stats.countries.map(row => ({name: names?.of(row.name) || row.name, hits: row.hits}))))}</div>
      ${stats.total ? '' : '<p class="wb-muted">Aucune visite comptée pour l’instant : le compteur démarre après la prochaine publication.</p>'}
      ${readOnly() ? '' : `<button type="button" class="wb-btn wb-small" data-act="counter-off">Désactiver le compteur</button>`}`;
  }
  // Logo and tab icon: the file the pages already use is replaced, so nothing else has to change.
  function identityPaths() {
    const header = st.docs.get('includes/header.html'), index = st.docs.get('index.html');
    const logoSrc = header?.querySelector('img')?.getAttribute('src') || 'img/logo.png';
    const iconHref = index?.querySelector('link[rel~="icon"]')?.getAttribute('href') || 'img/favicon.ico';
    const clean = value => decodeURIComponent((resolveLink('index.html', value) || '').replace(/^\/+/, ''));
    return {logo: clean(logoSrc), icon: clean(iconHref)};
  }
  async function setIdentity(kind, file) {
    if (!file || readOnlyEditing()) return;
    const paths = identityPaths(), path = kind === 'logo' ? paths.logo : paths.icon;
    if (!path) { st.failure = 'Emplacement du fichier introuvable.'; paint(); return; }
    try {
      const bitmap = await createImageBitmap(file), canvas = document.createElement('canvas');
      const side = kind === 'icon' ? 64 : 0, scale = kind === 'logo' ? Math.min(1, 900 / bitmap.width) : 0;
      if (kind === 'icon') { canvas.width = side; canvas.height = side; const crop = Math.min(bitmap.width, bitmap.height); canvas.getContext('2d').drawImage(bitmap, (bitmap.width - crop) / 2, (bitmap.height - crop) / 2, crop, crop, 0, 0, side, side); }
      else { canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale)); canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height); }
      const type = ext(path) === 'webp' ? 'image/webp' : ['jpg', 'jpeg'].includes(ext(path)) ? 'image/jpeg' : 'image/png';
      const blob = await new Promise(resolve => canvas.toBlob(resolve, type, 0.92));
      let bytes = new Uint8Array(await blob.arrayBuffer());
      if (ext(path) === 'ico') {
        // An ICO container around the PNG: every current browser reads it.
        const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png')), data = new Uint8Array(await png.arrayBuffer()), out = new Uint8Array(22 + data.length), view = new DataView(out.buffer);
        view.setUint16(2, 1, true); view.setUint16(4, 1, true); out[6] = side; out[7] = side; view.setUint16(10, 1, true); view.setUint16(12, 32, true); view.setUint32(14, data.length, true); view.setUint32(18, 22, true); out.set(data, 22);
        bytes = out;
      }
      setDraft(path, {kind: 'binary', base64: bytesToBase64(bytes), size: bytes.length}, '');
      st.cache.delete(path);
      st.status = (kind === 'logo' ? 'Logo remplacé' : 'Icône du site remplacée') + ' (' + path + '). Pense à publier.';
      paint();
    } catch (error) { st.failure = error.message || 'Image non utilisable.'; paint(); }
  }
  // 100 minus a capped penalty per kind of problem.
  const healthScore = report => 100 - Math.min(40, report.broken.length * 10) - Math.min(20, report.noAlt.length * 2) - Math.min(30, report.seo.length * 3) - Math.min(10, report.heavy.length * 3);
  function homeHTML() {
    const report = analysisReady() ? analyse() : null, last = st.versions[0];
    const score = report ? healthScore(report) : null;
    const tone = score === null ? '' : score >= 85 ? 'good' : score >= 60 ? 'warn' : 'bad';
    const line = (count, problem, action) => count ? `<li>${ic('zap')}<span>${count} ${problem}</span>${action}</li>` : '';
    const button = (attribute, label) => `<button type="button" class="wb-btn wb-small" ${attribute}>${label}</button>`;
    const checks = !report ? '' : line(report.broken.length, 'lien(s) cassé(s)', report.broken[0]?.path.startsWith('includes/') ? button('data-open-menu', 'Corriger') : button(`data-page="${esc(report.broken[0]?.path)}"`, 'Corriger'))
      + line(report.noAlt.reduce((sum, row) => sum + row.count, 0), 'image(s) sans description', button(`data-page-images="${esc(report.noAlt[0]?.path)}"`, 'Compléter'))
      + line(report.seo.length, 'page(s) à améliorer pour Google', button(`data-page-seo="${esc(report.seo[0]?.path)}"`, 'Corriger'))
      + line(report.heavy.length, 'image(s) trop lourde(s)', button('data-view="images"', 'Optimiser'));
    const healthCard = `<section class="wb-card wb-kpi"><small>Santé du site</small><strong>${score ?? '…'}<span>/100</span></strong><em data-tone="${tone}">${score === null ? (st.config.readOnly ? 'connecte GitHub pour la calculer' : 'analyse en cours') : score >= 85 ? 'très bonne' : score >= 60 ? 'quelques points à corriger' : 'à surveiller'}</em></section>`;
    const facts = `<p class="wb-muted">${pagePaths().length} pages${report ? ' · ' + kb(report.total) + ' d’images' : ''}${last ? ' · mis en ligne ' + esc(ago(last.commit.author?.date)) : ''}</p>`;
    return `<div class="wb-home">
      ${visitsHTML(healthCard, facts)}
      ${checks ? `<ul class="wb-checks">${checks}</ul>` : ''}</div>`;
  }

  // ---------- studio: the live site and an inspector, on one screen ----------
  // The site runs (its own scripts, in an isolated frame with no network). Clicking something in it selects it; the inspector
  // on the right changes it. Every change is a draft: undo/redo at any time, nothing is online until "Publier".
  const blocksOf = doc => [...doc.body.querySelectorAll(EDITABLE)].filter(node => [...node.childNodes].some(child => child.nodeType === 3 && child.textContent.trim()));
  const shortText = (value, max) => { const text = String(value || '').replace(/\s+/g, ' ').trim(); return text.length > max ? text.slice(0, max - 1) + '…' : text; };
  const KIND = {H1: 'Titre 1', H2: 'Titre 2', H3: 'Titre 3', H4: 'Titre 4', H5: 'Titre 5', H6: 'Titre 6', P: 'Paragraphe', LI: 'Élément de liste', UL: 'Liste', OL: 'Liste numérotée', A: 'Lien', BUTTON: 'Bouton', IMG: 'Image', SECTION: 'Section', ARTICLE: 'Article', DIV: 'Bloc', MAIN: 'Contenu principal', HEADER: 'En-tête', FOOTER: 'Pied de page', NAV: 'Navigation', FORM: 'Formulaire', TABLE: 'Tableau', HR: 'Séparateur', SPAN: 'Texte', FIGURE: 'Figure', FIGCAPTION: 'Légende', LABEL: 'Libellé', INPUT: 'Champ', TEXTAREA: 'Zone de texte', SELECT: 'Liste déroulante', STRONG: 'Texte en gras', EM: 'Texte en italique', SMALL: 'Petit texte', BLOCKQUOTE: 'Citation', ASIDE: 'Encadré'};
  const pageLabel = path => {
    const title = pageTitle(path);
    if (title) return title;
    const name = baseName(path).replace(/\.html$/, ''), folder = dirName(path).split('/').pop();
    const words = (name === 'index' ? (folder || 'accueil') : name).replace(/[-_]+/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
  };
  const toHex = value => { const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(value || ''); return m ? '#' + [1, 2, 3].map(i => Number(m[i]).toString(16).padStart(2, '0')).join('') : /^#[0-9a-f]{6}$/i.test(value || '') ? value : ''; };
  const pageOptions = () => pagePaths().map(path => `<option value="${esc(path)}" ${path === st.page ? 'selected' : ''}>${esc(shortText(pageLabel(path), 46))}  ·  /${esc(path.replace(/index\.html$/, ''))}</option>`).join('');
  const allEls = doc => [...doc.body.querySelectorAll('*')];
  const selEl = () => { const doc = st.docs.get(st.page); return doc && st.sel >= 0 ? allEls(doc)[st.sel] || null : null; };
  const kindOf = el => KIND[el.tagName] || el.tagName.toLowerCase();
  const postFrame = message => $('#websiteSiteFrame')?.contentWindow?.postMessage(message, '*');
  const editIndex = el => blocksOf(st.docs.get(st.page)).indexOf(el);

  // Formatting that survives editing in the preview; everything else is removed.
  const INLINE_OK = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'SMALL', 'CODE', 'MARK', 'SUB', 'SUP', 'SPAN', 'A']);
  function sanitizeInline(html) {
    const doc = new DOMParser().parseFromString('<body>' + html + '</body>', 'text/html');
    const out = node => [...node.childNodes].map(child => {
      if (child.nodeType === 3) return escapeHtml(child.nodeValue);
      if (child.nodeType !== 1) return '';
      if (child.tagName === 'BR') return '<br>';
      if (!INLINE_OK.has(child.tagName)) return out(child);
      const tag = child.tagName.toLowerCase(), cls = child.getAttribute('class'), href = child.getAttribute('href');
      let attributes = cls && /^[\w\s-]{1,80}$/.test(cls) ? ' class="' + cls + '"' : '';
      if (tag === 'a' && href && /^(https?:|mailto:|tel:|\/|#|[\w./?=&%-]+$)/i.test(href) && !/["<>]/.test(href)) attributes += ' href="' + href + '"' + (child.getAttribute('target') === '_blank' ? ' target="_blank" rel="noopener noreferrer"' : '');
      return '<' + tag + attributes + '>' + out(child) + '</' + tag + '>';
    }).join('');
    return out(doc.body);
  }

  // ----- the page of the site, in an isolated frame -----
  const BRIDGE = `(function(){var sel=null,hover=null,timer=0;function send(m){parent.postMessage(m,'*');}function wid(n){return n?Number(n.getAttribute('data-wid')):-1;}
function mark(n){if(sel){sel.removeAttribute('data-wg-sel');sel.removeAttribute('draggable');}sel=n||null;if(sel){sel.setAttribute('data-wg-sel','1');sel.setAttribute('draggable','true');}}
document.addEventListener('mouseover',function(e){var n=e.target.closest&&e.target.closest('[data-wid]');if(hover&&hover!==n)hover.removeAttribute('data-wg-hover');hover=n;if(n&&n!==sel)n.setAttribute('data-wg-hover','1');},true);
document.addEventListener('click',function(e){var t=e.target;if(!t||!t.closest)return;if(t.closest('[contenteditable=true]')||t.closest('[data-wg-bar]'))return;e.preventDefault();var a=t.closest('a[href]');var shared=t.closest('#header')?'header':t.closest('#footer')?'footer':'';if(shared){mark(null);send({wgShared:shared});return;}
if((e.ctrlKey||e.metaKey)&&a){send({wgLink:a.getAttribute('href')});return;}var n=t.closest('[data-wid]');
if(n&&n===sel&&n.hasAttribute('data-wt')){n.removeAttribute('draggable');n.setAttribute('contenteditable','true');n.focus();return;}mark(n);send({wgSelect:wid(n)});},true);
document.addEventListener('input',function(e){var n=e.target.closest&&e.target.closest('[data-wt]');if(n)send({wgInput:Number(n.getAttribute('data-wt')),html:n.innerHTML});},true);
document.addEventListener('focusout',function(e){var n=e.target.closest&&e.target.closest('[contenteditable=true]');if(n&&!(bar&&bar.contains(e.relatedTarget))){n.removeAttribute('contenteditable');if(n===sel)n.setAttribute('draggable','true');}},true);
document.addEventListener('keydown',function(e){var c=e.target.closest&&e.target.closest('[contenteditable=true]');if(!c)return;if(e.key==='Enter'){e.preventDefault();document.execCommand('insertLineBreak');}if(e.key==='Escape')c.blur();},true);
document.addEventListener('paste',function(e){if(!(e.target.closest&&e.target.closest('[contenteditable=true]')))return;e.preventDefault();document.execCommand('insertText',false,(e.clipboardData||window.clipboardData).getData('text/plain'));},true);
addEventListener('scroll',function(){clearTimeout(timer);timer=setTimeout(function(){send({wgScroll:Math.round(window.scrollY)});},120);},{passive:true});
addEventListener('message',function(e){var d=e.data;if(!d||typeof d!=='object')return;
if('wgSelect' in d){var n=d.wgSelect>=0?document.querySelector('[data-wid="'+d.wgSelect+'"]'):null;mark(n);if(n&&n.getBoundingClientRect){var r=n.getBoundingClientRect();if(r.top<0||r.bottom>innerHeight)n.scrollIntoView({block:'center'});}}
else if('wgScrollTo' in d){window.scrollTo(0,Number(d.wgScrollTo)||0);}
else if('wgText' in d){var t=document.querySelector('[data-wt="'+d.wgText+'"]');if(t&&typeof d.html==='string'&&t.getAttribute('contenteditable')!=='true')t.innerHTML=d.html;}});
/* drag and drop of the selected block */
var dragSrc=null,dropTarget=null;
function clearDrop(){if(dropTarget){dropTarget.removeAttribute('data-wg-drop');dropTarget=null;}}
document.addEventListener('dragstart',function(e){var n=e.target.closest&&e.target.closest('[data-wid]');if(!n||n!==sel){e.preventDefault();return;}dragSrc=n;try{e.dataTransfer.setData('text/plain','wg');e.dataTransfer.effectAllowed='move';}catch(x){}},true);
document.addEventListener('dragover',function(e){if(!dragSrc)return;var n=e.target.closest&&e.target.closest('[data-wid]');if(!n||n===dragSrc||dragSrc.contains(n)){clearDrop();return;}e.preventDefault();var r=n.getBoundingClientRect(),pos=(e.clientY-r.top)<r.height/2?'before':'after';if(dropTarget!==n)clearDrop();dropTarget=n;n.setAttribute('data-wg-drop',pos);},true);
document.addEventListener('drop',function(e){if(!dragSrc||!dropTarget)return;e.preventDefault();send({wgMove:{from:wid(dragSrc),to:wid(dropTarget),pos:dropTarget.getAttribute('data-wg-drop')}});clearDrop();dragSrc=null;},true);
document.addEventListener('dragend',function(){clearDrop();dragSrc=null;},true);
/* floating formatting bar above the text being written */
var bar=null;
function hideBar(){if(bar){bar.remove();bar=null;}}
function showBar(n){hideBar();bar=document.createElement('div');bar.setAttribute('data-wg-bar','1');bar.style.cssText='position:absolute;z-index:2147483647;display:flex;gap:2px;padding:4px;border-radius:10px;background:#1c1630;box-shadow:0 8px 24px rgba(0,0,0,.45);font:600 13px system-ui,sans-serif';
 function add(label,title,run,style){var b=document.createElement('button');b.type='button';b.title=title;b.textContent=label;b.style.cssText='min-width:30px;height:28px;border:0;border-radius:7px;background:transparent;color:#efe9ff;cursor:pointer;'+(style||'');b.addEventListener('mousedown',function(ev){ev.preventDefault();});b.addEventListener('click',function(ev){ev.preventDefault();run();});bar.appendChild(b);}
 add('G','Gras',function(){document.execCommand('bold');},'font-weight:800');add('I','Italique',function(){document.execCommand('italic');},'font-style:italic');add('S','Souligné',function(){document.execCommand('underline');},'text-decoration:underline');
 add('Lien','Ajouter un lien',function(){var url=window.__wgLink||'';var sel0=getSelection();if(!sel0||sel0.isCollapsed)return;var saved=sel0.getRangeAt(0).cloneRange();showLink(saved);});
 add('Effacer','Retirer la mise en forme',function(){document.execCommand('removeFormat');document.execCommand('unlink');});
 document.body.appendChild(bar);placeBar(n);}
function placeBar(n){if(!bar)return;var r=n.getBoundingClientRect();bar.style.left=Math.max(4,r.left+window.scrollX)+'px';bar.style.top=Math.max(4,r.top+window.scrollY-42)+'px';}
function showLink(range){if(!bar)return;var box=document.createElement('span');box.style.cssText='display:flex;gap:4px;align-items:center';var input=document.createElement('input');input.type='text';input.placeholder='/page ou https://…';input.style.cssText='width:170px;height:26px;border:0;border-radius:6px;padding:0 8px;font:13px system-ui';var ok=document.createElement('button');ok.type='button';ok.textContent='OK';ok.style.cssText='height:26px;border:0;border-radius:6px;background:#b79cff;color:#17102e;padding:0 10px;cursor:pointer';
 ok.addEventListener('click',function(){var s=getSelection();s.removeAllRanges();s.addRange(range);if(input.value.trim())document.execCommand('createLink',false,input.value.trim());hideBar();});
 input.addEventListener('keydown',function(ev){if(ev.key==='Enter'){ev.preventDefault();ok.click();}ev.stopPropagation();});box.appendChild(input);box.appendChild(ok);bar.textContent='';bar.appendChild(box);input.focus();}
document.addEventListener('focusin',function(e){var n=e.target.closest&&e.target.closest('[contenteditable=true]');if(n)showBar(n);},true);
document.addEventListener('focusout',function(e){setTimeout(function(){var a=document.activeElement;if(!a||(!a.closest('[contenteditable=true]')&&!(bar&&bar.contains(a))))hideBar();},80);},true);
function ready(){send({wgReady:true});}if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ready);else ready();})();`;
  const FRAME_CSS = 'html{scroll-behavior:auto}[data-wg-drop=before]{box-shadow:0 -4px 0 0 #b79cff!important}[data-wg-drop=after]{box-shadow:0 4px 0 0 #b79cff!important}[data-wg-hover]{outline:1px dashed #b79cff!important;outline-offset:2px;cursor:pointer}[data-wg-sel]{outline:2px solid #b79cff!important;outline-offset:2px}[contenteditable=true]{outline:2px solid #b79cff!important;outline-offset:3px;background:rgba(183,156,255,.14)!important;cursor:text}';

  let previewListener = null;
  async function mountStudioPreview() {
    const old = $('#websiteSiteFrame');
    if (!old || !st.page) return;
    const key = ++st.previewKey, path = st.page;
    if (previewListener) { window.removeEventListener('message', previewListener); previewListener = null; }
    const label = $('#websitePreviewState');
    if (label) { label.hidden = false; label.textContent = 'Préparation de l’aperçu…'; }
    let result;
    try { result = await buildPreview(path); } catch (error) { const state = $('#websitePreviewState'); if (state) { state.hidden = false; state.textContent = 'Aperçu impossible : ' + error.message; } return; }
    if (key !== st.previewKey || !live() || st.view !== 'studio') return;
    editable = result.sources;
    const frame = document.createElement('iframe');
    frame.id = 'websiteSiteFrame'; frame.title = 'Aperçu du site'; frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('sandbox', 'allow-scripts');
    previewListener = event => {
      if (event.source !== frame.contentWindow || !event.data || typeof event.data !== 'object') return;
      const data = event.data;
      if (typeof data.wgLink === 'string') {
        const next = pageForLink(st.page, data.wgLink);
        if (next) { st.page = next; st.sel = -1; st.scrollY = 0; mountStudioPreview(); const select = $('#websitePreviewPage'); if (select) select.value = next; refreshHistoryButtons(); refreshPanel(true); }
      } else if ('wgSelect' in data) {
        const index = Number(data.wgSelect);
        st.sel = Number.isInteger(index) ? index : -1;
        if (!['element', 'plan'].includes(st.panel)) st.panel = 'element';
        refreshPanel(true);
      } else if ('wgInput' in data) frameInput(data);
      else if (data.wgMove) moveBlockTo(data.wgMove);
      else if (typeof data.wgShared === 'string') { st.panel = 'menu'; st.sel = -1; refreshPanel(true); $('[data-panel=menu]')?.focus?.(); }
      else if ('wgScroll' in data) st.scrollY = Number(data.wgScroll) || 0;
      else if (data.wgReady) { if (st.sel >= 0) postFrame({wgSelect: st.sel}); if (st.scrollY) postFrame({wgScrollTo: st.scrollY}); }
    };
    window.addEventListener('message', previewListener);
    frame.onload = () => { const state = $('#websitePreviewState'); if (state) state.hidden = true; frame.contentWindow?.postMessage({wgHtml: result.html}, '*'); };
    frame.src = 'browser/site-preview.html';
    old.replaceWith(frame);
    refreshPanel(true);
    // Real page titles in the list (only with a token: GitHub allows very few anonymous requests).
    if (!st.seoLoaded && !st.loading && !readOnly()) {
      st.loading = 1;
      loadAllPages().then(() => { st.loading = 0; const select = $('#websitePreviewPage'); if (select && st.view === 'studio') select.innerHTML = pageOptions(); if (live() && needsAnalysis() && !analysisReady()) loadForAnalysis(); }).catch(() => { st.loading = 0; });
    }
  }
  function frameInput(data) {
    if (readOnlyEditing()) return;
    const index = data.wgInput, source = Number.isInteger(index) ? editable[index] : null;
    if (!source || typeof data.html !== 'string' || data.html.length > 20000) return;
    source.innerHTML = sanitizeInline(data.html);
    syncTextField(index);
    const field = document.querySelector('[data-sel-text]');
    if (field && document.activeElement !== field && selEl() === source) field.value = plain(source);
    scheduleCommit(st.page);
  }
  function pageForLink(from, href) {
    const target = resolveLink(from, href);
    if (target === null) return null;
    const clean = target.replace(/\/+$/, ''), known = new Set(pagePaths());
    return [target, clean + '.html', (clean ? clean + '/' : '') + 'index.html'].find(candidate => known.has(candidate)) || null;
  }
  const dropPreviews = () => { st.previewKey++; $('#websiteSiteFrame')?.removeAttribute('srcdoc'); };

  function studioBarHTML() {
    const pages = pagePaths();
    if (!pages.length) return '';
    if (!pages.includes(st.page)) st.page = pages.includes('index.html') ? 'index.html' : pages[0];
    const devices = [['desktop', 'Ordinateur', 'desktop'], ['tablet', 'Tablette', 'tablet'], ['mobile', 'Mobile', 'mobile']].map(([id, label, icon]) => `<button type="button" data-device="${id}" title="${label}" aria-label="${label}" aria-pressed="${st.device === id}">${ic(icon)}</button>`).join('');
    return `<div class="wb-studiobar"><select id="websitePreviewPage" aria-label="Page affichée">${pageOptions()}</select>
      <span class="wb-devices" role="group" aria-label="Taille de l’aperçu">${devices}</span>
      <span class="wb-tools"><button type="button" class="wb-btn wb-icon" data-act="undo-page" title="Annuler" aria-label="Annuler" ${canUndo() && !readOnlyEditing() ? '' : 'disabled'}>${ic('undo')}</button><button type="button" class="wb-btn wb-icon wb-flip" data-act="redo-page" title="Rétablir" aria-label="Rétablir" ${canRedo() && !readOnlyEditing() ? '' : 'disabled'}>${ic('undo')}</button></span></div>`;
  }
  function studioHTML() {
    if (!pagePaths().length) return '<p class="wb-muted wb-pad">Chargement du site…</p>';
    return `<div class="wb-studio"><aside class="wb-inspector" aria-label="Modifier"><div class="wb-panelbody" id="websitePanel">${inspectorBody()}</div></aside><section class="wb-previewpane wb-bigpreview" data-device="${st.device}"><p id="websitePreviewState" class="wb-previewstate">Préparation de l’aperçu…</p><iframe id="websiteSiteFrame" title="Aperçu du site" referrerpolicy="no-referrer"></iframe></section></div>`;
  }
  function inspectorBody() {
    const doc = st.docs.get(st.page);
    if (!doc) return '<p class="wb-muted wb-pad">Chargement…</p>';
    if (st.panel === 'element') return elementHTML(doc);
    if (st.panel === 'plan') return planHTML(doc);
    if (st.panel === 'menu') {
      if (!st.docs.get('includes/header.html') || !st.docs.get('includes/footer.html')) { Promise.all([sharedDoc('header.html'), sharedDoc('footer.html')]).then(() => { if (st.view === 'studio' && st.panel === 'menu') refreshPanel(true); }).catch(() => {}); return '<p class="wb-muted wb-pad">Chargement du menu…</p>'; }
      return '<p class="wb-muted">Le menu et le pied de page sont les mêmes sur toutes les pages. Clique dessus dans l’aperçu pour les retrouver ici.</p>' + menuHTML();
    }
    if (st.panel === 'texts') return panelHTML(doc);
    st.panel = 'settings';
    return panelHTML(doc);
  }
  function refreshPanel(force = false) {
    const host = $('#websitePanel');
    if (!host || !st.docs.get(st.page)) return;
    const active = document.activeElement;
    if (!force && host.contains(active) && ['TEXTAREA', 'INPUT', 'SELECT'].includes(active.tagName)) return;
    const scroll = host.scrollTop;
    host.innerHTML = inspectorBody();
    host.scrollTop = scroll;
    for (const button of document.querySelectorAll('[data-panel]')) button.setAttribute('aria-pressed', String(button.dataset.panel === st.panel));
    loadPageThumbs();
    if (st.focusText) { st.focusText = false; const field = $('[data-sel-text]'); if (field) { field.focus(); field.select(); } }
  }

  const PALETTE = [['title', 'Titre', 'type'], ['paragraph', 'Paragraphe', 'page'], ['button', 'Bouton', 'plug'], ['list', 'Liste', 'menu'], ['image', 'Image', 'image'], ['separator', 'Séparateur', 'x']];
  function paletteHTML(label) {
    if (readOnlyEditing()) return '';
    return `<div class="wb-insp-section"><h4>${label}</h4><div class="wb-tiles">${PALETTE.map(([id, name, icon]) => id === 'image'
      ? `<label class="wb-tile">${ic(icon)}${name}<input type="file" accept="image/*" data-insert-image hidden></label>`
      : `<button type="button" class="wb-tile" data-insert="${id}">${ic(icon)}${name}</button>`).join('')}</div></div>
      ${st.clip ? `<div class="wb-insp-section"><h4>Bloc copié</h4><button type="button" class="wb-btn wb-small wb-wide" data-act="paste-block">${ic('copy')}Coller le bloc ici</button></div>` : ''}
      <div class="wb-insp-section"><h4>Sections prêtes à l’emploi</h4><div class="wb-tiles">${SECTION_LIBRARY.map(([id, name]) => `<button type="button" class="wb-tile" data-insert="section:${id}">${ic('page')}${name}</button>`).join('')}</div></div>`;
  }
  function elementHTML(doc) {
    const el = selEl();
    if (!el) return `<div class="wb-insp-empty"><p><strong>Clique sur un élément de la page</strong> pour le modifier : un titre, un texte, une image, un bouton…</p><p class="wb-muted">Clique une seconde fois sur un texte pour l’écrire directement dans la page. Ctrl + clic suit un lien. Le menu et le pied de page se modifient avec « Menu », à gauche.</p></div>${paletteHTML('Ajouter à la fin de la page')}`;
    const tag = el.tagName, link = tag === 'A' ? el : el.closest('a'), textIndex = editIndex(el), simpleText = textIndex >= 0 && simple(el);
    const edit = !readOnlyEditing();
    const parts = [`<div class="wb-insp-head"><div><strong>${esc(kindOf(el))}</strong><small>&lt;${esc(tag.toLowerCase())}&gt;${el.id ? ' #' + esc(el.id) : ''}</small></div>${el.parentElement && el.parentElement !== doc.body ? `<button type="button" class="wb-btn wb-small" data-act="sel-parent" title="Sélectionner l’élément qui contient celui-ci">${ic('up')}Parent</button>` : ''}</div>`];
    const trail = [];
    for (let node = el.parentElement; node && node !== doc.body && trail.length < 4; node = node.parentElement) trail.unshift(node);
    if (trail.length) { const all = allEls(doc); parts.push(`<nav class="wb-crumbs" aria-label="Chemin">${trail.map(node => `<button type="button" data-sel="${all.indexOf(node)}">${esc(kindOf(node))}</button>`).join('<i>›</i>')}<i>›</i><b>${esc(kindOf(el))}</b></nav>`); }
    if (simpleText) parts.push(`<label class="wb-textfield"><small>Texte</small><textarea data-sel-text rows="${Math.min(8, Math.max(2, Math.ceil(plain(el).length / 34)))}" ${edit ? '' : 'readonly'}>${esc(plain(el))}</textarea></label>`);
    else if (textIndex >= 0) parts.push('<p class="wb-muted">Ce texte contient de la mise en forme : clique dessus dans la page pour le modifier (Ctrl + B pour le gras).</p>');
    if (edit && /^(H[1-6]|P)$/.test(tag)) parts.push(`<label>Style<select data-sel-tag>${[['h1', 'Titre 1'], ['h2', 'Titre 2'], ['h3', 'Titre 3'], ['h4', 'Titre 4'], ['p', 'Paragraphe']].map(([value, name]) => `<option value="${value}" ${tag.toLowerCase() === value ? 'selected' : ''}>${name}</option>`).join('')}</select></label>`);
    if (edit && /^(H[1-6]|P|LI|A|BUTTON|SPAN|DIV|SECTION|BLOCKQUOTE|LABEL|FIGCAPTION|STRONG|EM|SMALL)$/.test(tag)) {
      const color = toHex(el.style.color), formats = [['bold', 'Gras', el.style.fontWeight === '700' || el.style.fontWeight === 'bold'], ['italic', 'Italique', el.style.fontStyle === 'italic'], ['underline', 'Souligné', /underline/.test(el.style.textDecoration)]];
      const sizes = [['', 'Normale'], ['0.8125rem', 'Petite'], ['1.125rem', 'Grande'], ['1.5rem', 'Très grande'], ['2.25rem', 'Énorme']], spaces = [['', 'Habituel'], ['0', 'Aucun'], ['0.5rem', 'Petit'], ['1.5rem', 'Moyen'], ['3rem', 'Grand']];
      parts.push(`<div class="wb-insp-section"><h4>Apparence</h4><div class="wb-seg">${formats.map(([id, name, on]) => `<button type="button" data-fmt="${id}" aria-pressed="${on}">${name}</button>`).join('')}</div>
        <label>Taille du texte<select data-sel-size>${sizes.map(([value, name]) => `<option value="${value}" ${el.style.fontSize === value ? 'selected' : ''}>${name}</option>`).join('')}</select></label>
        <div class="wb-field"><span>Couleur du texte</span><div class="wb-swatches">${['#ffffff', '#111111', '#b79cff', '#4ee1ff', '#4ade80', '#fbbf24', '#f87171'].map(value => `<button type="button" class="wb-swatch" style="background:${value}" data-color="${value}" aria-label="Couleur ${value}" aria-pressed="${color.toLowerCase() === value}"></button>`).join('')}<label class="wb-swatch wb-swatch-custom" title="Autre couleur"><input type="color" data-sel-color value="${color || '#ffffff'}"></label></div></div>${el.getAttribute('style') ? '<button type="button" class="wb-btn wb-small wb-wide" data-act="style-reset">Réinitialiser le style</button>' : ''}
        <label>Espace au-dessus et en dessous<select data-sel-space>${spaces.map(([value, name]) => `<option value="${value}" ${el.style.marginTop === value ? 'selected' : ''}>${name}</option>`).join('')}</select></label></div>`);
    }
    if (edit && /^(H[1-6]|P|LI|DIV|SECTION|A|BUTTON|FIGURE|IMG|BLOCKQUOTE)$/.test(tag)) parts.push(`<div class="wb-insp-section"><h4>Alignement</h4><div class="wb-seg">${[['left', 'Gauche'], ['center', 'Centre'], ['right', 'Droite']].map(([value, name]) => `<button type="button" data-align="${value}" aria-pressed="${el.style.textAlign === value}">${name}</button>`).join('')}</div></div>`);
    if (link) parts.push(`<div class="wb-insp-section"><h4>Lien</h4><label><small>Adresse</small><input data-sel-href list="websitePages" value="${esc(link.getAttribute('href') || '')}" placeholder="/contact/ ou https://…" ${edit ? '' : 'readonly'}></label><datalist id="websitePages">${pagePaths().map(path => `<option value="/${esc(path.replace(/index\.html$/, ''))}">${esc(pageTitle(path))}</option>`).join('')}</datalist>
      <label class="wb-check"><input type="checkbox" data-sel-blank ${link.getAttribute('target') === '_blank' ? 'checked' : ''} ${edit ? '' : 'disabled'}><span>Ouvrir dans un nouvel onglet</span></label>${pageForLink(st.page, link.getAttribute('href') || '') ? `<button type="button" class="wb-btn wb-small" data-act="go-link">${ic('external')}Voir cette page</button>` : ''}</div>`);
    if (tag === 'IMG') parts.push(`<div class="wb-insp-section"><h4>Image</h4><div class="wb-imgthumb" data-thumb="${esc(el.getAttribute('src') || '')}">${ic('image')}</div>
      <label><small>Texte alternatif (accessibilité et Google)</small><input data-sel-alt value="${esc(el.getAttribute('alt') || '')}" ${edit ? '' : 'readonly'}></label>
      ${edit ? `<label><small>Coins arrondis</small><select data-sel-radius>${[['', 'Comme le site'], ['0', 'Carrés'], ['12px', 'Arrondis'], ['28px', 'Très arrondis'], ['999px', 'Ronds']].map(([value, name]) => `<option value="${value}" ${el.style.borderRadius === value ? 'selected' : ''}>${name}</option>`).join('')}</select></label><label><small>Largeur</small><select data-sel-width>${[['', 'Automatique'], ['100%', 'Pleine largeur'], ['75%', '75 %'], ['50%', '50 %'], ['25%', '25 %']].map(([value, name]) => `<option value="${value}" ${(el.style.width || '') === value ? 'selected' : ''}>${name}</option>`).join('')}</select></label><label class="wb-btn wb-small wb-wide">${ic('upload')}Remplacer l’image<input type="file" accept="image/*" data-sel-replace hidden></label><div class="wb-seg"><button type="button" data-img-op="left">↺ Pivoter</button><button type="button" data-img-op="right">↻ Pivoter</button><button type="button" data-img-op="flip">⇋ Miroir</button></div><label><small>Recadrer au centre</small><select data-img-crop><option value="">Choisir un format…</option><option value="1:1">Carré (1:1)</option><option value="4:3">Paysage (4:3)</option><option value="16:9">Large (16:9)</option><option value="3:4">Portrait (3:4)</option></select></label>` : ''}</div>`);
    if (edit) parts.push(`<div class="wb-insp-section"><h4>Position</h4><div class="wb-tiles"><button type="button" class="wb-tile" data-act="sel-up">${ic('up')}Monter</button><button type="button" class="wb-tile" data-act="sel-down">${ic('down')}Descendre</button><button type="button" class="wb-tile" data-act="sel-dup">${ic('copy')}Dupliquer</button><button type="button" class="wb-tile" data-act="sel-copy">${ic('copy')}Copier</button><button type="button" class="wb-tile wb-tile-danger" data-act="sel-del">${ic('trash')}Supprimer</button></div></div>`);
    parts.push(paletteHTML('Ajouter après'));
    return parts.join('');
  }
  // Text nodes are joined with a space so that a title split over two lines does not glue its words.
  const words = node => { const walker = node.ownerDocument.createTreeWalker(node, 4), parts = []; while (walker.nextNode()) parts.push(walker.currentNode.nodeValue); return parts.join(' ').replace(/\s+/g, ' ').trim(); };
  // One group per innermost section or article, in page order.
  function blocksIn(nodes) {
    const groups = [];
    for (const node of nodes) {
      const box = node.parentElement.closest('section,article,aside,form');
      if (!groups.length || groups.at(-1).box !== box) groups.push({box, nodes: []});
      groups.at(-1).nodes.push(node);
    }
    return groups;
  }
  function blockTitle(group, number, max) {
    const heading = group.nodes.find(node => /^H\d$/.test(node.tagName));
    return shortText(heading ? words(heading) : 'Bloc ' + (number + 1), max);
  }
  function textsHTML(doc) {
    const all = allEls(doc), main = doc.querySelector('main') || doc.body;
    // Menu and footer have their own tab; blank texts and formatting inside an already listed text are left out.
    const nodes = editable.filter(node => main.contains(node) && !node.closest('#header,#footer,nav') && words(node)
      && !(/^(SPAN|STRONG|EM|SMALL)$/.test(node.tagName) && editable.some(other => other !== node && other.contains(node))));
    if (!nodes.length) return '<p class="wb-muted wb-pad">Aucun texte modifiable détecté.</p>';
    const groups = blocksIn(nodes), current = Math.min(st.textTab, groups.length - 1);
    const label = node => /^H\d$/.test(node.tagName) ? 'Titre' : node.tagName === 'A' ? 'Lien' : node.tagName === 'BUTTON' ? 'Bouton' : node.tagName === 'LI' ? 'Liste' : 'Texte';
    const tabs = groups.length < 2 ? '' : `<div class="wb-tabs" role="tablist">${groups.map((group, number) => `<button type="button" role="tab" data-text-tab="${number}" aria-selected="${number === current}">${esc(blockTitle(group, number, 22))}</button>`).join('')}</div>`;
    return tabs + groups[current].nodes.map(node => simple(node)
      ? `<label class="wb-textfield"><small>${label(node)}</small><textarea data-text-field="${editable.indexOf(node)}" rows="${Math.min(8, Math.max(1, Math.ceil(plain(node).length / 36)))}">${esc(plain(node))}</textarea></label>`
      : `<div class="wb-textfield"><small>${label(node)}</small><button type="button" data-sel="${all.indexOf(node)}" title="Texte mis en forme : modifier dans l’aperçu"><span>${esc(words(node))}</span>${ic('pencil')}</button></div>`).join('');
  }
  // The page's source, full width.
  function codeHTML() {
    const doc = st.docs.get(st.page);
    if (!doc) return '<p class="wb-muted wb-pad">Chargement du code…</p>';
    return `<div class="wb-toolbar"><select id="websiteCodePage" aria-label="Page affichée">${pageOptions()}</select>${readOnlyEditing() ? '' : `<button type="button" class="wb-btn wb-primary" data-act="apply-source">${ic('check')}Appliquer le code</button>`}</div>
      <textarea id="websiteSource" class="wb-source" spellcheck="false" wrap="off" aria-label="Code HTML de la page" ${readOnlyEditing() ? 'readonly' : ''}>${esc(st.drafts.get(st.page)?.text ?? serialize(doc))}</textarea>`;
  }
  function planHTML(doc) {
    const all = allEls(doc), root = doc.querySelector('main') || doc.body;
    const LEAF = 'h1,h2,h3,h4,h5,h6,p,a,button,img,ul,ol,table,hr,blockquote';
    const leaves = [...root.querySelectorAll(LEAF)].filter(node => !node.parentElement.closest(LEAF) && !node.closest('#header,#footer')).slice(0, 250);
    const groups = blocksIn(leaves);
    if (!groups.length) return '<p class="wb-muted wb-pad">Aucun bloc détecté sur cette page.</p>';
    const label = tag => /^H\d$/.test(tag) ? 'Titre' : ({P: 'Texte', A: 'Lien', BUTTON: 'Bouton', IMG: 'Image', UL: 'Liste', OL: 'Liste', TABLE: 'Tableau', HR: 'Ligne', BLOCKQUOTE: 'Citation'})[tag];
    const entry = (el, inner) => `data-sel="${all.indexOf(el)}" aria-current="${all.indexOf(el) === st.sel}">${inner}`;
    return `<div class="wb-outline">${groups.map((group, number) => {
      const title = esc(blockTitle(group, number, 48));
      return `<section>${group.box ? `<button type="button" class="wb-outhead" ${entry(group.box, title)}</button>` : `<h4>${title}</h4>`}<ul>${group.nodes.map(node => `<li><button type="button" ${entry(node, `<small>${label(node.tagName)}</small><span>${esc(shortText(node.tagName === 'IMG' ? node.getAttribute('alt') || baseName(node.getAttribute('src') || '') : words(node), 60))}</span>`)}</button></li>`).join('')}</ul></section>`;
    }).join('')}</div>`;
  }

  // ----- changes made from the inspector -----
  function afterStructure(el, {focus = false} = {}) {
    const doc = st.docs.get(st.page);
    clearTimeout(saveTimer);
    commitDoc(st.page, 'Modification');
    st.sel = el && el.isConnected ? allEls(doc).indexOf(el) : -1;
    st.focusText = focus;
    mountStudioPreview(); refreshHistoryButtons();
  }
  function moveSel(direction) {
    const el = selEl();
    if (!el || readOnlyEditing()) return;
    if (direction < 0 && el.previousElementSibling) el.parentNode.insertBefore(el, el.previousElementSibling);
    else if (direction > 0 && el.nextElementSibling) el.parentNode.insertBefore(el.nextElementSibling, el);
    else return;
    afterStructure(el);
  }
  // Drag and drop in the preview: the block lands before or after the one under the cursor.
  function moveBlockTo(move) {
    if (readOnlyEditing() || !move || !Number.isInteger(move.from) || !Number.isInteger(move.to) || !['before', 'after'].includes(move.pos)) return;
    const all = allEls(st.docs.get(st.page)), source = all[move.from], target = all[move.to];
    if (!source || !target || source === target || source.contains(target)) return;
    if (move.pos === 'before') target.before(source); else target.after(source);
    afterStructure(source);
  }
  // Copy / paste of a block between pages: addresses are made absolute so images and links survive the move.
  function copySel() {
    const el = selEl();
    if (!el) return;
    const copy = el.cloneNode(true);
    for (const node of [copy, ...copy.querySelectorAll('*')]) {
      node.removeAttribute('data-wid'); node.removeAttribute('data-wt'); node.removeAttribute('id');
      for (const attribute of ['src', 'href']) {
        const value = node.getAttribute?.(attribute);
        const target = value ? resolveLink(st.page, value) : null;
        if (target !== null && target !== undefined && value && !value.startsWith('/') && !/^[a-z][a-z0-9+.-]*:/i.test(value) && !value.startsWith('#')) node.setAttribute(attribute, '/' + target);
      }
    }
    st.clip = copy.outerHTML;
    st.status = 'Bloc copié : ouvre une autre page (ou celle-ci) puis « Coller le bloc ».';
    refreshPanel(true);
  }
  function pasteBlock() {
    if (!st.clip || readOnlyEditing()) return;
    const doc = st.docs.get(st.page), holder = doc.createElement('div');
    holder.innerHTML = st.clip;
    const node = holder.firstElementChild;
    if (!node) return;
    fillButtons(doc, node);
    const point = insertionPoint(doc);
    if (point.after) point.after.after(node); else point.into.append(node);
    afterStructure(node);
  }
  function duplicateSel() { const el = selEl(); if (!el || readOnlyEditing()) return; const copy = el.cloneNode(true); copy.removeAttribute('id'); el.after(copy); afterStructure(copy); }
  function deleteSel() { const el = selEl(); if (!el || readOnlyEditing()) return; const parent = el.parentElement; el.remove(); afterStructure(parent && parent !== st.docs.get(st.page).body ? parent : null); }
  function setTag(tag) {
    const el = selEl();
    if (!el || readOnlyEditing() || !/^(h[1-4]|p)$/.test(tag)) return;
    const doc = st.docs.get(st.page), next = doc.createElement(tag);
    for (const attribute of [...el.attributes]) next.setAttribute(attribute.name, attribute.value);
    while (el.firstChild) next.append(el.firstChild);
    el.replaceWith(next);
    afterStructure(next);
  }
  function setAlign(value) {
    const el = selEl();
    if (!el || readOnlyEditing()) return;
    if (el.style.textAlign === value) { el.style.removeProperty('text-align'); if (!el.getAttribute('style')) el.removeAttribute('style'); } else el.style.textAlign = value;
    afterStructure(el);
  }
  function setStyle(property, value) {
    const el = selEl();
    if (!el || readOnlyEditing()) return;
    if (value) el.style[property] = value; else el.style.removeProperty(property.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase()));
    if (!el.getAttribute('style')) el.removeAttribute('style');
    afterStructure(el);
  }
  function toggleFormat(kind) {
    const el = selEl();
    if (!el || readOnlyEditing()) return;
    if (kind === 'bold') setStyle('fontWeight', el.style.fontWeight ? '' : '700');
    else if (kind === 'italic') setStyle('fontStyle', el.style.fontStyle ? '' : 'italic');
    else if (kind === 'underline') setStyle('textDecoration', el.style.textDecoration ? '' : 'underline');
  }
  function setSpace(value) {
    const el = selEl();
    if (!el || readOnlyEditing()) return;
    if (value) { el.style.marginTop = value; el.style.marginBottom = value; } else { el.style.removeProperty('margin-top'); el.style.removeProperty('margin-bottom'); if (!el.getAttribute('style')) el.removeAttribute('style'); }
    afterStructure(el);
  }
  function resetStyle() { const el = selEl(); if (!el || readOnlyEditing()) return; el.removeAttribute('style'); afterStructure(el); }
  function setWidth(value) {
    const el = selEl();
    if (!el || readOnlyEditing()) return;
    if (value) el.style.width = value; else { el.style.removeProperty('width'); if (!el.getAttribute('style')) el.removeAttribute('style'); }
    afterStructure(el);
  }
  function setHref(value, blank) {
    const el = selEl(), link = el && (el.tagName === 'A' ? el : el.closest('a'));
    if (!link || readOnlyEditing()) return;
    if (value !== undefined) link.setAttribute('href', value.trim());
    if (blank !== undefined) { if (blank) { link.setAttribute('target', '_blank'); link.setAttribute('rel', 'noopener noreferrer'); } else { link.removeAttribute('target'); link.removeAttribute('rel'); } }
    scheduleCommit(st.page);
  }
  // Ready-made sections. Layout is inline so they look right whatever the site's own stylesheet knows.
  const GRID = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:24px';
  const SECTION_LIBRARY = [
    ['hero', 'Bandeau', '<section style="text-align:center;padding:48px 16px"><h2>Un titre qui donne envie</h2><p>Une phrase qui explique ce que vous proposez et à qui.</p><p><a data-btn href="#">Passer à l’action</a></p></section>'],
    ['columns', '3 colonnes', '<section><div style="' + GRID + '"><div><h3>Premier atout</h3><p>Décris-le en une ou deux phrases.</p></div><div><h3>Deuxième atout</h3><p>Décris-le en une ou deux phrases.</p></div><div><h3>Troisième atout</h3><p>Décris-le en une ou deux phrases.</p></div></div></section>'],
    ['quote', 'Témoignage', '<section style="padding:24px 16px;text-align:center"><blockquote style="margin:0;font-size:1.25rem;font-style:italic">« Un avis client, court et concret. »</blockquote><p><strong>Prénom Nom</strong> · Fonction, entreprise</p></section>'],
    ['faq', 'Questions', '<section><h2>Questions fréquentes</h2><details><summary>Première question ?</summary><p>La réponse, claire et courte.</p></details><details><summary>Deuxième question ?</summary><p>La réponse, claire et courte.</p></details><details><summary>Troisième question ?</summary><p>La réponse, claire et courte.</p></details></section>'],
    ['pricing', 'Tarifs', '<section><div style="' + GRID + '"><div style="border:1px solid currentColor;border-radius:12px;padding:20px;text-align:center"><h3>Essentiel</h3><p style="font-size:2rem;margin:8px 0"><strong>19 €</strong></p><p>Pour démarrer</p><p><a data-btn href="#">Choisir</a></p></div><div style="border:2px solid currentColor;border-radius:12px;padding:20px;text-align:center"><h3>Pro</h3><p style="font-size:2rem;margin:8px 0"><strong>49 €</strong></p><p>Le plus choisi</p><p><a data-btn href="#">Choisir</a></p></div><div style="border:1px solid currentColor;border-radius:12px;padding:20px;text-align:center"><h3>Sur mesure</h3><p style="font-size:2rem;margin:8px 0"><strong>Devis</strong></p><p>Pour les besoins précis</p><p><a data-btn href="#">Nous contacter</a></p></div></div></section>'],
    ['cta', 'Appel', '<section style="text-align:center;padding:32px 16px;border-radius:16px;border:1px solid currentColor"><h2>Prêt à commencer ?</h2><p>Une dernière phrase pour convaincre.</p><p><a data-btn href="#">Nous écrire</a></p></section>']
  ];
  const PAGE_TEMPLATES = [
    ['blank', 'Page vide', title => '<h1>' + title + '</h1>\n<p>Écris ici le contenu de ta page.</p>'],
    ['contact', 'Contact', title => '<h1>' + title + '</h1>\n<p>Une question, un projet ? Écris-nous, nous répondons rapidement.</p>\n<ul><li>E-mail : contact@exemple.fr</li><li>Téléphone : 01 23 45 67 89</li><li>Adresse : 1 rue de l’Exemple, 75000 Paris</li></ul>\n<p>Horaires : du lundi au vendredi, de 9 h à 18 h.</p>'],
    ['pricing', 'Tarifs', title => '<h1>' + title + '</h1>\n<p>Des offres simples, sans surprise.</p>\n' + SECTION_LIBRARY.find(row => row[0] === 'pricing')[2]],
    ['about', 'À propos', title => '<h1>' + title + '</h1>\n<p>Présente-toi en quelques lignes : qui tu es, ce que tu fais, pourquoi.</p>\n' + SECTION_LIBRARY.find(row => row[0] === 'columns')[2].replace('Premier atout', 'Notre mission').replace('Deuxième atout', 'Nos valeurs').replace('Troisième atout', 'Notre équipe')],
    ['article', 'Article', title => '<h1>' + title + '</h1>\n<p><small>Publié le ' + new Date().toLocaleDateString('fr-FR') + '</small></p>\n<p>Une introduction qui donne envie de lire la suite.</p>\n<h2>Premier point</h2>\n<p>Développe ton idée ici.</p>\n<h2>Deuxième point</h2>\n<p>Développe ton idée ici.</p>\n<h2>Pour conclure</h2>\n<p>Résume en une phrase et propose une suite.</p>'],
    ['product', 'Page produit', title => '<h1>' + title + '</h1>\n<p>La promesse du produit en une phrase.</p>\n' + SECTION_LIBRARY.find(row => row[0] === 'columns')[2].replace('Premier atout', 'Simple').replace('Deuxième atout', 'Rapide').replace('Troisième atout', 'Fiable') + '\n' + SECTION_LIBRARY.find(row => row[0] === 'cta')[2]]
  ];
  function buttonModel(doc) { return doc.querySelector('main a.btn, main a.button, main a.cta, main .btn, a.btn, a.button'); }
  function fillButtons(doc, root) {
    const model = buttonModel(doc);
    for (const link of root.querySelectorAll('a[data-btn]')) { link.removeAttribute('data-btn'); if (model && model.className) link.className = model.className; else link.setAttribute('style', 'display:inline-block;padding:10px 20px;border:1px solid currentColor;border-radius:999px;text-decoration:none'); }
  }
  function newSection(doc, key) {
    const row = SECTION_LIBRARY.find(item => item[0] === key);
    if (!row) return null;
    const holder = doc.createElement('div');
    holder.innerHTML = row[2];
    const node = holder.firstElementChild;
    fillButtons(doc, node);
    return node;
  }
  function newBlock(doc, type) {
    if (type.startsWith('section:')) return newSection(doc, type.slice(8));
    const make = (tag, text) => { const node = doc.createElement(tag); node.textContent = text; return node; };
    if (type === 'title') return make('h2', 'Nouveau titre');
    if (type === 'paragraph') return make('p', 'Nouveau paragraphe : clique pour l’écrire.');
    if (type === 'separator') return doc.createElement('hr');
    if (type === 'list') { const list = doc.createElement('ul'); list.append(make('li', 'Premier élément'), make('li', 'Deuxième élément')); return list; }
    if (type === 'button') {
      const model = doc.querySelector('main a.btn, main a.button, main a.cta, main .btn, a.btn, a.button');
      const link = model ? model.cloneNode(true) : doc.createElement('a');
      link.textContent = 'Bouton'; link.setAttribute('href', '#'); link.removeAttribute('id');
      return link;
    }
    return null;
  }
  function insertionPoint(doc) {
    let el = selEl();
    if (el) { const flow = el.closest('p,h1,h2,h3,h4,h5,h6,li'); if (flow) el = flow; if (el.tagName === 'LI') el = el.parentElement; return {after: el}; }
    return {into: doc.querySelector('main') || doc.body};
  }
  function insertBlock(type) {
    if (readOnlyEditing()) return;
    const doc = st.docs.get(st.page), node = newBlock(doc, type);
    if (!node) return;
    const point = insertionPoint(doc);
    if (point.after) point.after.after(node); else point.into.append(node);
    afterStructure(node, {focus: type === 'title' || type === 'paragraph'});
  }
  async function insertImageBlock(file) {
    if (!file || readOnlyEditing()) return;
    try {
      st.busy = 'Préparation de l’image…'; paint();
      const {base64, size} = await prepareImage(file, {max: 1600});
      const path = uniquePath('img/' + baseName(file.name).replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '-').toLowerCase() + '.webp');
      setDraft(path, {kind: 'binary', base64, size}, '');
      const doc = await pageDoc(st.page), image = doc.createElement('img');
      image.setAttribute('src', '/' + path); image.setAttribute('alt', ''); image.setAttribute('loading', 'lazy'); image.style.maxWidth = '100%';
      const point = insertionPoint(doc);
      if (point.after) point.after.after(image); else point.into.append(image);
      st.busy = ''; st.status = 'Image optimisée automatiquement (' + lastImageNote + '). Pense à écrire sa description.';
      st.sel = allEls(doc).indexOf(image); commitDoc(st.page); paint();
    } catch (error) { st.busy = ''; st.failure = error.message; paint(); }
  }
  // Rotation, mirror and centred crop. The edited picture is saved as a new file, the original stays on the site.
  async function transformSelImage(operation) {
    const el = selEl();
    if (!el || el.tagName !== 'IMG' || readOnlyEditing()) return;
    const target = resolveLink(st.page, el.getAttribute('src') || ''), path = target ? decodeURIComponent(target) : '';
    if (!path || !exists(path) || !['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext(path))) { st.failure = 'Cette image ne peut pas être retouchée ici (format ou emplacement non pris en charge).'; paint(); return; }
    try {
      const bytes = Uint8Array.from(atob(await readBase64(path)), char => char.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], {type: MIME[ext(path)]}));
      let source = {x: 0, y: 0, w: bitmap.width, h: bitmap.height}, turn = 0, flip = false;
      if (operation === 'left') turn = -1; else if (operation === 'right') turn = 1; else if (operation === 'flip') flip = true;
      else if (/^\d+:\d+$/.test(operation)) {
        const [a, b] = operation.split(':').map(Number), ratio = a / b;
        if (bitmap.width / bitmap.height > ratio) { source.w = Math.round(bitmap.height * ratio); source.x = Math.round((bitmap.width - source.w) / 2); }
        else { source.h = Math.round(bitmap.width / ratio); source.y = Math.round((bitmap.height - source.h) / 2); }
      } else return;
      const quarter = Math.abs(turn) === 1, canvas = document.createElement('canvas');
      canvas.width = quarter ? source.h : source.w; canvas.height = quarter ? source.w : source.h;
      const context = canvas.getContext('2d');
      context.translate(canvas.width / 2, canvas.height / 2);
      if (turn) context.rotate(turn * Math.PI / 2);
      if (flip) context.scale(-1, 1);
      context.drawImage(bitmap, source.x, source.y, source.w, source.h, -source.w / 2, -source.h / 2, source.w, source.h);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.9));
      if (!blob) throw new Error('Ce navigateur ne sait pas enregistrer cette image.');
      const base64 = bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
      const base = baseName(path).replace(/\.[^.]+$/, '').replace(/-retouchee(-\d+)?$/, '');
      const created = uniquePath(dirName(path) + (dirName(path) ? '/' : '') + base + '-retouchee.webp');
      setDraft(created, {kind: 'binary', base64, size: blob.size}, '');
      el.setAttribute('src', '/' + created); el.removeAttribute('srcset');
      st.status = 'Image retouchée (' + kb(blob.size) + '). L’original reste sur le site.';
      afterStructure(el);
    } catch (error) { st.failure = error.message || 'Retouche impossible.'; paint(); }
  }
  async function replaceSelImage(file) {
    const el = selEl();
    if (!el || el.tagName !== 'IMG' || !file || readOnlyEditing()) return;
    try {
      st.busy = 'Préparation de l’image…'; paint();
      const {base64, size} = await prepareImage(file, {max: 1600});
      const path = uniquePath('img/' + baseName(file.name).replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '-').toLowerCase() + '.webp');
      setDraft(path, {kind: 'binary', base64, size}, '');
      el.setAttribute('src', '/' + path); el.removeAttribute('srcset');
      st.busy = ''; st.status = 'Image remplacée et optimisée (' + lastImageNote + '). Pense à publier.';
      commitDoc(st.page); paint();
    } catch (error) { st.busy = ''; st.failure = error.message; paint(); }
  }

  // ---------- views ----------
  const group = path => path.includes('/') ? path.split('/')[0] : '';
  function setupHTML() {
    return `<section class="wb-setup"><div class="wb-setup-card"><span class="wb-eyebrow">CONNEXION</span><h2>Connecter ton site</h2>
      <p>Indique le dépôt GitHub qui contient ton site et un jeton d’accès. Le jeton est chiffré avec ton coffre et envoyé uniquement à GitHub.</p>
      <a class="wb-btn wb-primary" href="${esc(tokenLink())}" target="_blank" rel="noopener noreferrer">${ic('external')}1. Créer le jeton sur GitHub (déjà préparé)</a>
      <p class="wb-muted">Sur la page GitHub : « Only select repositories », coche ton dépôt, puis « Generate token » et copie-le ci-dessous.</p>
      <form id="websiteForm" autocomplete="off"><label>Dépôt<input id="websiteRepo" required placeholder="proprietaire/depot" value="${esc(st.config?.repo || DEFAULT_REPO)}"></label>
      <label>Branche publiée <small>(vide = branche par défaut)</small><input id="websiteBranch" placeholder="main" value="${esc(st.config?.branch || '')}"></label>
      <label>Jeton GitHub<input id="websiteToken" type="password" required spellcheck="false" placeholder="github_pat_…"></label>
      <p class="wb-error" role="alert">${esc(st.failure)}</p>
      <div class="wb-row"><button type="submit" class="wb-btn wb-primary" ${st.busy ? 'disabled' : ''}>2. Enregistrer et tester</button>${st.config ? '<button type="button" class="wb-btn" data-act="cancel-setup">Annuler</button>' : ''}</div></form></div></section>`;
  }

  function pagesHTML() {
    if (!st.tree.size) return '<p class="wb-muted wb-pad">Chargement des pages…</p>';
    if (st.findOpen) return `<div class="wb-toolbar"><button type="button" class="wb-btn wb-small" data-act="close-find">${ic('back')}Toutes les pages</button></div>${searchHTML()}`;
    const query = st.filter.toLowerCase();
    const leaf = path => {
      const doc = st.docs.get(path), facts = doc ? pageFacts(doc) : null, draft = st.drafts.get(path);
      const [color, icon] = pageKind(path), title = (facts?.title || baseName(path).replace(/\.html$/, '')).replace(/\s+[-–|]\s+WaveTools$/i, '');
      return `<li><button type="button" class="wb-pagerow" style="--c:${color}" data-page="${esc(path)}" data-modified="${!!draft}"><span class="wb-pageicon">${ic(icon)}</span><strong>${esc(title)}</strong><small>${esc(baseName(path))}</small>${draft ? '<span class="wb-tag">modifiée</span>' : `<span class="wb-size">${kb(st.tree.get(path)?.size || 0)}</span>`}</button></li>`;
    };
    const shown = pagePaths().filter(path => !query || path.toLowerCase().includes(query) || pageTitle(path).toLowerCase().includes(query));
    // One level of the tree: the folder's own pages first, then its subfolders.
    const branchHTML = prefix => {
      const inside = shown.filter(path => path.startsWith(prefix));
      const folders = [...new Set(inside.map(path => path.slice(prefix.length).split('/')).filter(parts => parts.length > 1).map(parts => parts[0]))];
      return `<ul>${inside.filter(path => !path.slice(prefix.length).includes('/')).map(leaf).join('')}${folders.map(name => {
        const folder = prefix + name + '/', key = 'dir:' + folder, [color, , kind] = pageKind(folder + 'index.html');
        const label = (!prefix && GROUPS.find(entry => entry[0] === name)?.[1]) || (KINDS[name] ? kind : name);
        return `<li><details style="--c:${color}" ${query ? 'open' : `data-sec="${esc(key)}" ${st.closed.has(key) ? '' : 'open'}`}><summary><span class="wb-pageicon">${ic('folder')}</span><strong>${esc(label)}</strong><small>${esc(name)}/</small><span class="wb-kind">${shown.filter(path => path.startsWith(folder)).length}</span></summary>${branchHTML(folder)}</details></li>`;
      }).join('')}</ul>`;
    };
    const sections = shown.length ? `<div class="wb-tree">${branchHTML('')}</div>` : '';
    return `<div class="wb-toolbar"><div class="wb-search">${ic('seo')}<input id="websiteFilter" type="search" placeholder="Chercher une page…" value="${esc(st.filter)}" aria-label="Chercher une page"></div>
      <span class="wb-muted">${pagePaths().length} pages</span><button type="button" class="wb-btn wb-small" data-act="open-find">${ic('refresh')}Rechercher et remplacer</button>${readOnly() ? '' : `<button type="button" class="wb-btn wb-small" data-act="sitemap">${ic('refresh')}Mettre à jour le plan du site</button>${exists('404.html') ? '' : `<button type="button" class="wb-btn wb-small" data-act="page-404">${ic('plus')}Créer la page 404</button>`}`}${readOnlyEditing() ? '' : `<button type="button" class="wb-btn wb-primary wb-small" data-act="new-page">${ic('plus')}Nouvelle page</button>`}</div>${st.newPage ? newPageHTML() : ''}${sections || '<p class="wb-muted wb-pad">Aucune page ne correspond.</p>'}`;
  }

  function panelHTML(doc) {
    if (!doc) return '<p class="wb-muted wb-pad">Chargement…</p>';
    const facts = pageFacts(doc);
    if (st.panel === 'settings') {
      const titleTone = !facts.title ? 'bad' : facts.title.length > 60 ? 'warn' : 'good', descTone = !facts.description ? 'bad' : facts.description.length > 160 || facts.description.length < 70 ? 'warn' : 'good';
      return `<label>Titre de la page <small>apparaît dans Google et l’onglet du navigateur</small><input id="websiteTitle" value="${esc(facts.title)}" maxlength="120"></label><p class="wb-count" data-tone="${titleTone}" id="websiteTitleCount">${facts.title.length} / 60 caractères</p>
        <label>Description <small>le texte sous le titre dans Google</small><textarea id="websiteDescription" rows="4" maxlength="400">${esc(facts.description)}</textarea></label><p class="wb-count" data-tone="${descTone}" id="websiteDescriptionCount">${facts.description.length} / 160 caractères</p>
        <label class="wb-check"><input type="checkbox" id="websiteIndex" ${/noindex/i.test(facts.robots) ? '' : 'checked'}><span>Afficher cette page dans Google</span></label>
        <div class="wb-sep"></div><form id="websiteDuplicate" class="wb-inline"><input id="websiteDuplicateName" placeholder="nom-de-la-nouvelle-page" aria-label="Nom de la nouvelle page"><button type="submit" class="wb-btn wb-small">${ic('copy')}Dupliquer cette page</button></form>
        <button type="button" class="wb-btn wb-small wb-danger" data-act="delete-page">${ic('trash')}Supprimer cette page</button>`;
    }
    if (st.panel === 'texts') return textsHTML(doc);
    return '';
  }

  function menuHTML() {
    const header = st.docs.get('includes/header.html'), footer = st.docs.get('includes/footer.html');
    if (!header || !footer) return '<p class="wb-muted wb-pad">Chargement du menu…</p>';
    const pageOptions = pagePaths().map(path => '/' + path.replace(/index\.html$/, '')).map(url => `<option value="${esc(url)}"></option>`).join('');
    const items = menuModel(header), links = [...footer.querySelectorAll('.footer-links a')];
    const tool = (attribute, icon, label, disabled, extra = '') => `<button type="button" class="wb-btn wb-small ${extra}" ${attribute} ${disabled ? 'disabled' : ''}>${ic(icon)}${label}</button>`;
    // One line per link; the picked one unfolds its fields in place.
    const row = (key, name, link, index, total, isGroup = false) => {
      const open = st.pick === key;
      return `<div class="wb-menurow" data-key="${key}" data-open="${open}"><button type="button" class="wb-menuhead" data-pick="${key}" aria-expanded="${open}"><span>${esc(name || '(sans nom)')}</span>${isGroup ? '<small>sous-menu</small>' : ''}${ic(open ? 'up' : 'down')}</button>${open ? `<div class="wb-menufields">
        <label><small>${isGroup ? 'Nom du sous-menu' : 'Texte'}</small><input ${isGroup ? 'data-menu-group' : 'data-menu-label'} value="${esc(name || '')}"></label>
        ${isGroup ? '' : `<label><small>Mène vers</small><input data-menu-href list="websitePages" value="${esc(link?.getAttribute('href') || '')}"></label>`}
        <div class="wb-row">${tool('data-menu-up', 'up', 'Monter', index === 0)}${tool('data-menu-down', 'down', 'Descendre', index === total - 1)}${tool('data-menu-del', 'trash', 'Supprimer', false, 'wb-danger')}</div></div>` : ''}</div>`;
    };
    const add = (where, label) => `<button type="button" class="wb-menuadd" data-menu-add="${where}">${ic('plus')}${label}</button>`;
    const foot = st.menuTab === 'foot';
    const tabs = `<div class="wb-tabs" role="tablist">${[['top', 'Menu du haut'], ['foot', 'Bas de page']].map(([id, name]) => `<button type="button" role="tab" data-menu-tab="${id}" aria-selected="${st.menuTab === id}">${name}</button>`).join('')}</div>`;
    const copy = footer.querySelector('.footer-copy')?.textContent.trim() || '';
    const body = foot
      ? links.map((a, index) => row('foot:' + index, a.textContent.trim(), a, index, links.length)).join('') + add('foot', 'Ajouter un lien') + `<label class="wb-fieldblock"><small>Texte de copyright</small><input id="websiteCopy" value="${esc(copy)}"></label>`
      : items.map((item, index) => item.kind === 'link'
        ? row('top:' + index, item.a?.textContent.trim(), item.a, index, items.length)
        : row('top:' + index, item.label, null, index, items.length, true) + `<div class="wb-submenu">${item.children.map((child, i) => row('sub:' + index + ':' + i, child.a?.textContent.trim(), child.a, i, item.children.length)).join('')}${add('sub:' + index, 'Ajouter dans ce sous-menu')}</div>`).join('')
        + `<div class="wb-row">${add('top', 'Ajouter un lien')}${add('group', 'Ajouter un sous-menu')}</div>`;
    return `<datalist id="websitePages">${pageOptions}</datalist><div class="wb-menuview">${tabs}${body}</div>`;
  }

  const identityHTML = () => readOnlyEditing() ? '' : `<div class="wb-row"><label class="wb-btn wb-small">${ic('upload')}Changer le logo<input type="file" accept="image/*" data-identity="logo" hidden></label><label class="wb-btn wb-small">${ic('upload')}Changer l’icône de l’onglet<input type="file" accept="image/*" data-identity="icon" hidden></label></div>`;
  function imagesHTML() {
    const images = [...st.tree.values(), ...[...st.drafts].filter(([path, draft]) => draft.kind === 'binary' && !st.tree.has(path)).map(([path, draft]) => ({path, size: draft.size, sha: ''}))].filter(file => IMAGE_EXT.has(ext(file.path)) && exists(file.path)).sort((a, b) => b.size - a.size);
    if (!images.length) return identityHTML() + '<p class="wb-muted wb-pad">Aucune image dans le site.</p>';
    const total = images.reduce((sum, file) => sum + file.size, 0);
    return `<div class="wb-toolbar"><span class="wb-muted">${images.length} images · ${kb(total)} au total</span>${identityHTML()}${readOnly() ? '' : `<label class="wb-btn wb-small wb-primary">${ic('upload')}Ajouter une image<input id="websiteNewImage" type="file" accept="image/*" hidden></label>`}</div>
      <div class="wb-imagegrid">${images.map(file => {
        const heavy = file.size > 400 * 1024, draft = st.drafts.get(file.path);
        return `<article class="wb-imgcard" data-heavy="${heavy}"><div class="wb-imgpreview" data-load="${esc(file.path)}" ${file.size < 150 * 1024 ? 'data-auto="1"' : ''}>${ic('image')}<button type="button" data-show="${esc(file.path)}">Voir</button></div>
          <div class="wb-imgmeta"><strong title="${esc(file.path)}">${esc(baseName(file.path))}</strong><small class="${heavy ? 'wb-heavy' : ''}">${kb(file.size)}${heavy ? ' · trop lourde' : ''}${draft ? ' · modifiée' : ''}</small></div>
          <div class="wb-imgtools">${heavy && ['png', 'jpg', 'jpeg'].includes(ext(file.path)) && !readOnly() ? `<button type="button" class="wb-btn wb-small wb-primary" data-optimize="${esc(file.path)}">${ic('zap')}Optimiser</button>` : ''}${readOnly() ? '' : `<button type="button" class="wb-btn wb-small wb-danger" data-delete-image="${esc(file.path)}" aria-label="Supprimer ${esc(baseName(file.path))}">${ic('trash')}</button>`}</div></article>`;
      }).join('')}</div>`;
  }


  function publishHTML() {
    const entries = [...st.drafts].map(([path, draft]) => ({path, draft, ...describeDraft(path, draft)}));
    const building = st.pages?.status === 'building' || st.builds[0]?.status === 'building';
    const steps = [['Enregistré', 'done'], ['Mise en ligne', building ? 'active' : st.builds[0]?.status === 'errored' ? 'bad' : 'done'], ['Visible', building ? 'todo' : st.builds[0]?.status === 'errored' ? 'todo' : 'done']];
    const url = st.pages?.html_url || '';
    return `<div class="wb-publish">${entries.length ? `<section class="wb-card"><header><h3>${entries.length} modification${entries.length > 1 ? 's' : ''} en attente</h3></header>
      <ul class="wb-pending">${entries.map(entry => `<li><span class="wb-pageicon">${ic(entry.icon)}</span><div><strong>${esc(entry.title)}</strong><small>${esc(entry.detail)}</small></div>${/.html$/.test(entry.path) && entry.draft.kind !== 'delete' ? `<button type="button" class="wb-btn wb-small" data-page="${esc(entry.path)}">Prévisualiser</button>` : ''}<button type="button" class="wb-btn wb-small" data-undo="${esc(entry.path)}">${ic('undo')}Annuler</button></li>`).join('')}</ul>
      <label class="wb-fieldblock"><small>Petit mot sur cette mise à jour (facultatif)</small><input id="websiteNote" maxlength="120" placeholder="Ex. Nouvelle page contact" value="${esc(st.note)}"></label>
      <div class="wb-row"><button type="button" class="wb-btn wb-primary wb-big" data-act="publish" ${readOnly() || st.busy ? 'disabled' : ''}>${ic('rocket')}Publier maintenant</button>${readOnly() ? '<span class="wb-muted">Ajoute un jeton pour pouvoir publier.</span>' : '<button type="button" class="wb-btn" data-act="discard-all">Tout annuler</button>'}</div></section>`
      : `<section class="wb-card"><header><h3>Rien en attente</h3></header><p class="wb-muted">Toutes tes modifications sont en ligne. Modifie une page, une image ou le menu : elles apparaîtront ici avant publication.</p></section>`}
      <section class="wb-card"><header><h3>Le site</h3>${url ? `<a class="wb-btn wb-small" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${ic('external')}Ouvrir le site</a>` : ''}</header>
      <ol class="wb-steps">${steps.map(([name, state]) => `<li data-state="${state}"><i></i><span>${name}</span></li>`).join('')}</ol>
      <p class="wb-muted">${building ? 'La mise en ligne est en cours…' : st.builds[0]?.status === 'errored' ? 'La dernière mise en ligne a échoué : ' + esc(st.builds[0].error?.message || 'erreur inconnue') : 'Dernière mise en ligne : ' + esc(ago(st.builds[0]?.updated_at || st.builds[0]?.created_at || st.head?.at)) + '.'}</p></section></div>`;
  }

  const versionName = version => st.versionNames[version.sha] || version.commit.message.split('\n')[0];
  // The name is kept with your settings: the original publication message on GitHub is never rewritten.
  async function renameVersion(sha) {
    const version = st.versions.find(item => item.sha === sha);
    if (!version) return;
    const answer = await appPrompt('Nom de cette version', versionName(version), {title: 'Renommer la version', confirmLabel: 'Renommer', placeholder: 'Ex. Refonte de la page d’accueil'});
    if (answer === null || answer === undefined) return;
    const name = String(answer).trim().slice(0, 120), names = {...st.versionNames};
    if (name && name !== version.commit.message.split('\n')[0]) names[sha] = name; else delete names[sha];
    for (const key of Object.keys(names)) if (!st.versions.some(item => item.sha === key) && Object.keys(names).length > 300) delete names[key];
    st.versionNames = names;
    try { await put('settings', {key: NAMES_KEY, value: {names}}); } catch { st.failure = 'Le nom n’a pas pu être enregistré.'; }
    paint();
  }
  function versionsHTML() {
    if (!st.versions.length) return '<p class="wb-muted wb-pad">Aucune version.</p>';
    return `<section class="wb-card"><header><h3>Versions du site</h3></header><p class="wb-muted">Chaque publication crée une version. Tu peux remettre le site dans l’état d’une version précédente.</p>
      <ol class="wb-versions">${st.versions.map((version, index) => `<li><span class="wb-avatar">${index === 0 ? ic('check') : esc((version.commit.author?.name || '?').slice(0, 1).toUpperCase())}</span><div><strong>${esc(versionName(version))}</strong><small>${esc(date(version.commit.author?.date))} · ${esc(ago(version.commit.author?.date))}</small></div><button type="button" class="wb-btn wb-small wb-icon" data-rename="${esc(version.sha)}" title="Renommer cette version" aria-label="Renommer cette version">${ic('pencil')}</button>${index === 0 ? '<span class="wb-tag" data-tone="good">en ligne</span>' : readOnly() ? '' : `<button type="button" class="wb-btn wb-small" data-restore="${esc(version.sha)}" data-when="${esc(date(version.commit.author?.date))}">${ic('undo')}Revenir ici</button>`}</li>`).join('')}</ol></section>`;
  }

  // One menu, on the left edge: the tools of the page being edited, then the rest of the site.
  const PAGE_MENU = [['element', 'Élément', 'zap'], ['plan', 'Plan', 'layers'], ['texts', 'Textes', 'type'], ['menu', 'Menu', 'menu'], ['settings', 'Réglages', 'sliders'], ['code', 'Code', 'code']];
  const SITE_MENU = [['pages', 'Pages', 'page'], ['images', 'Médias', 'image'], ['versions', 'Versions', 'clock'], ['home', 'Bilan', 'chart']]
  // The shop has products instead of a shared menu and a visit counter.
  const pageMenu = () => !isShop() ? PAGE_MENU : allowed('shop.read') ? PAGE_MENU.filter(([id]) => id !== 'menu') : [];
  const siteMenu = () => !isShop() ? SITE_MENU : [...(allowed('shop.read') ? [['shop', 'Produits', 'layers']] : []), ...(allowed('ecommerce.read') ? [['sales', 'Ventes', 'chart']] : []), ...(allowed('shop.read') ? SITE_MENU.filter(([id]) => id !== 'home') : [])];
  function sideMenuHTML() {
    const item = (attribute, [id, label, icon], active) => `<button type="button" ${attribute}="${id}" title="${label}" ${active}><em>${ic(icon)}</em><span>${label}</span></button>`;
    return `<nav class="wb-menu" aria-label="Menu du site">${pageMenu().length ? '<p>Cette page</p>' : ''}${pageMenu().map(entry => item('data-panel', entry, `aria-pressed="${entry[0] === 'code' ? st.view === 'code' : st.view === 'studio' && st.panel === entry[0]}"`)).join('')}<p>Tout le site</p>${siteMenu().map(entry => item('data-view', entry, `aria-current="${st.view === entry[0]}"`)).join('')}</nav>`;
  }
  function html() {
    if (!st.config || st.setup) return setupHTML();
    const status = st.pages?.status, tone = status === 'built' ? 'good' : status === 'errored' ? 'bad' : 'warn';
    const body = st.view === 'studio' ? studioHTML() : st.view === 'code' ? codeHTML() : st.view === 'menu' ? menuHTML() : st.view === 'images' ? imagesHTML() : st.view === 'publish' ? publishHTML() : st.view === 'versions' ? versionsHTML() : st.view === 'shop' ? shopHTML() : st.view === 'sales' ? '<div id="websiteSales"></div>' : st.view === 'home' ? homeHTML() : pagesHTML();
    const banner = st.view === 'sales' ? '' : readOnlyEditing() ? `<p class="wb-banner">${ic('plug')}Lecture seule : ton compte peut consulter le site mais pas le modifier.</p>` : !right('publish') ? `<p class="wb-banner">${ic('plug')}Tu peux préparer des modifications, mais ton compte n’a pas le droit de publier.</p>` : readOnly() ? `<p class="wb-banner">${ic('plug')}Il manque le jeton GitHub pour publier : tu peux déjà tout modifier et voir le résultat. <a href="${esc(tokenLink())}" target="_blank" rel="noopener noreferrer">Créer un jeton</a></p>` : '';
    const state = status ? ({built: 'En ligne', building: 'Mise en ligne…', errored: 'Erreur'})[status] || '—' : 'État inconnu';
    const name = esc(st.pages?.cname || st.config.repo);
    const link = st.pages?.html_url ? `<a class="wb-site" data-tone="${tone}" href="${esc(st.pages.html_url)}" target="_blank" rel="noopener noreferrer" title="${esc(state)} · ouvrir le site"><i></i><b>${name}</b>${ic('external')}</a>` : `<span class="wb-site" data-tone="${tone}" title="${esc(state)}"><i></i><b>${name}</b></span>`;
    return `<div class="wb" data-view="${st.view}"><header class="wb-top"><div class="wb-sites" role="group" aria-label="Site à gérer">${sites().map(([id, label]) => `<button type="button" class="wb-btn wb-small" data-site="${id}" aria-pressed="${site === id}">${label}</button>`).join('')}</div>${link}${st.view === 'studio' ? studioBarHTML() : ''}
      <div class="wb-top-actions"><button type="button" class="wb-btn wb-icon" data-act="refresh" title="Actualiser" aria-label="Actualiser" ${st.busy ? 'disabled' : ''}>${ic('refresh')}</button>
      ${st.config.readOnly ? `<button type="button" class="wb-btn" data-act="connect">${ic('plug')}Connecter GitHub</button>` : ''}
      <button type="button" class="wb-btn" data-act="discard-all" data-discard hidden>${ic('undo')}Annuler les modifications</button>
      ${right('read') ? `<button type="button" class="wb-btn wb-primary" data-view="publish" data-pub-btn>${ic('rocket')}Publier <b class="wb-badge" data-pub-count hidden></b></button>` : ''}</div></header>
      <div class="wb-body">${sideMenuHTML()}<main class="wb-main" id="websiteMain" data-view="${st.view}">${banner}
      ${st.status ? `<p class="wb-ok" role="status">${esc(st.status)}</p>` : ''}${st.failure ? `<p class="wb-error" role="alert">${esc(st.failure)}</p>` : ''}${st.failure && st.tokenProblem ? `<div class="wb-row"><a class="wb-btn wb-primary" href="${esc(tokenLink())}" target="_blank" rel="noopener noreferrer">${ic('external')}1. Créer un jeton avec les bons droits</a><button type="button" class="wb-btn" data-act="connect">${ic('plug')}2. Coller le nouveau jeton</button></div>` : ''}${st.busy ? `<div class="wb-progress" aria-hidden="true"></div><p class="wb-muted" role="status">${esc(st.busy)}</p>` : ''}${body}</main></div></div>`;
  }

  // ---------- painting ----------
  function paint() {
    const root = $('#websiteRoot');
    if (!root) return;
    // A background refresh must not wipe what is being typed in the sales forms.
    if (st.view === 'sales' && $('#websiteSales')?.childElementCount) { updateBar(); return; }
    const main = $('#websiteMain'), top = main?.scrollTop || 0;
    root.innerHTML = html();
    const next = $('#websiteMain');
    if (next && next.dataset.view === st.view) next.scrollTop = top;
    updateBar();
    afterPaint();
  }
  function paintPanelOnly() { const hostBusy = $('#websiteMain'); if (hostBusy) paint(); }
  async function afterPaint() {
    if (!st.config || st.setup) return;
    if (st.view === 'sales') { ecommerceWorkspace.render($('#websiteSales'), {shopProducts: async () => JSON.parse(await readText('products.json')).products}); return; }
    if (st.view === 'menu' && !st.docs.get('includes/header.html')) {
      await Promise.all([sharedDoc('header.html'), sharedDoc('footer.html')]);
      if (st.view === 'menu') paintKeep();
    } else if (st.view === 'pages' && !st.findOpen && st.tree.size && !st.seoLoaded && !st.loading && !readOnly()) {
      st.loading = 1;
      loadAllPages().then(() => { st.loading = 0; if (live() && st.view === 'pages') paintKeep(); });
    } else if (st.view === 'home' && !st.stats && !st.statsLoading && cloudOn() && (loadStats(), false)) {
    } else if (needsAnalysis() && !analysisReady() && !st.analysing && st.tree.size && (st.view !== 'home' || !st.config.readOnly)) {
      loadForAnalysis();
    } else if (st.view === 'studio') {
      if (!st.tree.size) return;
      if (!pagePaths().includes(st.page)) st.page = pagePaths().includes('index.html') ? 'index.html' : pagePaths()[0];
      await pageDoc(st.page).catch(() => null);
      if (st.view === 'studio') await mountStudioPreview();
    } else if (st.view === 'code' && st.tree.size && !st.docs.get(st.page)) {
      if (!pagePaths().includes(st.page)) st.page = pagePaths().includes('index.html') ? 'index.html' : pagePaths()[0];
      await pageDoc(st.page).catch(() => null);
      if (st.view === 'code' && st.docs.get(st.page)) paintKeep();
    } else if (st.view === 'images') loadImageThumbs();
    if (st.view === 'shop' && st.tree.size) loadShop();
  }
  function paintKeep() { const main = $('#websiteMain'), top = main?.scrollTop || 0, focus = document.activeElement?.id; const root = $('#websiteRoot'); root.innerHTML = html(); const next = $('#websiteMain'); if (next) next.scrollTop = top; updateBar(); if (focus) $('#' + focus)?.focus(); afterPaint(); }
  async function loadImageThumbs(force) {
    for (const holder of document.querySelectorAll('[data-load]')) {
      if (!force && !holder.dataset.auto) continue;
      attachThumb(holder, holder.dataset.load);
    }
  }
  async function attachThumb(holder, path) {
    if (holder.dataset.done) return;
    holder.dataset.done = '1';
    try { const url = await readDataUrl(path); if (url && holder.isConnected) holder.innerHTML = '<img alt="" src="' + url + '">'; } catch { /* the placeholder stays */ }
  }
  async function loadPageThumbs() {
    for (const holder of document.querySelectorAll('[data-thumb]')) {
      const src = holder.dataset.thumb, path = src.replace(/^\//, '').split('?')[0];
      if (path && exists(path)) { try { const url = await readDataUrl(path); if (holder.isConnected) holder.innerHTML = '<img alt="" src="' + url + '">'; } catch { /* placeholder */ } }
    }
  }

  // ---------- events ----------
  function bind(root) {
    root.addEventListener('toggle', event => { const card = event.target; if (card.matches?.('details[data-sec]')) { if (card.open) st.closed.delete(card.dataset.sec); else st.closed.add(card.dataset.sec); } }, true);
    root.addEventListener('click', async event => {
      const target = event.target.closest('button');
      if (!target || target.closest('#websiteSales')) return;
      const data = target.dataset;
      if (data.site) { await switchSite(data.site); return; }
      if (data.view) { st.status = ''; st.failure = ''; st.view = data.view; paint(); return; }
      if (data.page) { st.page = data.page; st.view = 'studio'; st.panel = 'element'; st.sel = -1; st.scrollY = 0; st.status = ''; st.failure = ''; paint(); return; }
      if (data.sel !== undefined) { st.sel = Number(data.sel); st.panel = 'element'; postFrame({wgSelect: st.sel}); refreshPanel(true); return; }
      if (data.insert) { insertBlock(data.insert); return; }
      if (data.align) { setAlign(data.align); return; }
      if (data.fmt) { toggleFormat(data.fmt); return; }
      if (data.imgOp) { transformSelImage(data.imgOp); return; }
      if (data.color) { setStyle('color', data.color); return; }
      if (data.panel === 'code') { st.view = 'code'; st.status = ''; st.failure = ''; paint(); return; }
      if (data.panel) { st.panel = data.panel; if (st.view === 'studio') refreshPanel(true); else { st.view = 'studio'; st.status = ''; st.failure = ''; paint(); } return; }
      if (data.device) { st.device = data.device; const pane = $('.wb-previewpane'); if (pane) pane.dataset.device = data.device; for (const button of document.querySelectorAll('[data-device]')) button.setAttribute('aria-pressed', String(button.dataset.device === data.device)); return; }
      if (data.openMenu !== undefined) { st.view = 'studio'; st.panel = 'menu'; st.sel = -1; paint(); return; }
      if (data.pageSeo) { st.page = data.pageSeo; st.view = 'studio'; st.panel = 'settings'; st.sel = -1; paint(); return; }
      if (data.pageImages) { st.page = data.pageImages; st.view = 'studio'; st.panel = 'element'; const doc = st.docs.get(st.page), image = doc?.body.querySelector('img:not([alt]), img[alt=""]'); st.sel = image ? allEls(doc).indexOf(image) : -1; paint(); return; }
      if (data.show) { attachThumb(target.closest('[data-load]'), data.show); return; }
      if (data.optimize) { optimizeImage(data.optimize); return; }
      if (data.deleteImage) {
        if (!await appConfirm('Supprimer « ' + baseName(data.deleteImage) + ' » du site ? Les pages qui l’utilisent encore n’afficheront plus rien. Tu pourras annuler avant de publier.', {title: 'Supprimer l’image', confirmLabel: 'Supprimer', danger: true})) return;
        setDraft(data.deleteImage, {kind: 'delete'}, ''); paint(); return;
      }
      if (data.undo) { discardDraft(data.undo); paint(); return; }
      if (data.rename) { renameVersion(data.rename); return; }
      if (data.restore) { restoreVersion(data.restore, data.when); return; }
      if ('menuUp' in data || 'menuDown' in data || 'menuDel' in data) { await menuAction(target, 'menuUp' in data ? 'up' : 'menuDown' in data ? 'down' : 'del'); return; }
      if (data.period) { st.period = Number(data.period); st.stats = null; paintKeep(); return; }
      if (data.textTab !== undefined) { st.textTab = Number(data.textTab); refreshPanel(true); return; }
      if (data.menuTab) { st.menuTab = data.menuTab; st.pick = ''; repaintMenu(); return; }
      if (data.pick) { st.pick = st.pick === data.pick ? '' : data.pick; repaintMenu(); return; }
      if (data.menuAdd) { await menuAdd(data.menuAdd); return; }
      const act = data.act;
      if (act?.startsWith('shop-')) { await shopAction(act, Number(data.index)); return; }
      if (act === 'open-find' || act === 'close-find') { st.findOpen = act === 'open-find'; st.view = 'pages'; paint(); $('#websiteFind')?.focus(); return; }
      if (act === 'back-pages') { st.view = 'pages'; paint(); }
      else if (act === 'refresh') { if (draftCount() && !await appConfirm('Actualiser recharge le site : tes modifications en attente seront conservées. Continuer ?', {title: 'Actualiser', confirmLabel: 'Actualiser'})) return; st.cache.clear(); const keep = new Map(st.drafts); st.docs.clear(); await loadSite(); st.drafts = keep; paint(); }
      else if (act === 'publish') { if (draftCount() && !st.busy) await publish(); }
      else if (act === 'discard-all') { if (await appConfirm('Annuler toutes les modifications en attente ? Le site publié ne change pas.', {title: 'Tout annuler', confirmLabel: 'Tout annuler', danger: true})) { st.drafts.clear(); st.docs.clear(); history.clear(); st.sel = -1; st.scrollY = 0; st.status = 'Modifications annulées : le site est revenu comme en ligne.'; paint(); } }
      else if (act === 'sitemap') regenerateSitemap();
      else if (act === 'page-404') await create404();
      else if (act === 'new-page') { st.view = 'pages'; st.newPage = true; paint(); $('#websiteNewTitle')?.focus(); }
      else if (act === 'cancel-new') { st.newPage = false; paint(); }
      else if (act === 'toggle-full') { const split = $('.wb-split'); if (split) split.dataset.full = String(split.dataset.full !== 'true'); }
      else if (act === 'style-reset') resetStyle();
      else if (act === 'sel-up') moveSel(-1);
      else if (act === 'sel-down') moveSel(1);
      else if (act === 'sel-dup') duplicateSel();
      else if (act === 'sel-copy') copySel();
      else if (act === 'paste-block') pasteBlock();
      else if (act === 'sel-del') deleteSel();
      else if (act === 'sel-parent') { const el = selEl(); if (el?.parentElement) { st.sel = allEls(st.docs.get(st.page)).indexOf(el.parentElement); postFrame({wgSelect: st.sel}); refreshPanel(true); } }
      else if (act === 'go-link') { const el = selEl(), link = el && (el.tagName === 'A' ? el : el.closest('a')), next = link && pageForLink(st.page, link.getAttribute('href') || ''); if (next) { st.page = next; st.sel = -1; st.scrollY = 0; paint(); } }
      else if (act === 'undo-page') stepHistory(-1);
      else if (act === 'redo-page') stepHistory(1);
      else if (act === 'replace-all') replaceEverywhere();
      else if (act === 'counter-on') toggleCounter(true);
      else if (act === 'counter-off') toggleCounter(false);
      else if (act === 'reanalyse') { st.seoLoaded = false; st.docs.clear(); st.cache.clear(); loadForAnalysis(); paint(); }
      else if (act === 'apply-source') { const text = $('#websiteSource').value; st.docs.set(st.page, new DOMParser().parseFromString(text, 'text/html')); pushHistory(st.page, text); setDraft(st.page, {kind: 'text', text}, ''); st.sel = -1; st.previewKey++; paint(); }
      else if (act === 'delete-page') {
        if (!await appConfirm('Supprimer la page « ' + baseName(st.page) + ' » ? Elle disparaîtra du site à la publication (tu peux annuler avant).', {title: 'Supprimer la page', confirmLabel: 'Supprimer', danger: true})) return;
        setDraft(st.page, {kind: 'delete'}, ''); st.view = 'pages'; paint();
      }
      else if (act === 'connect') { if (site === 'shop') { site = 'main'; history.clear(); await render(); } st.setup = true; st.failure = ''; paint(); }
      else if (act === 'cancel-setup') { st.setup = false; st.failure = ''; paint(); }
    });
    root.addEventListener('input', event => {
      const field = event.target, id = field.id;
      if (field.closest('#websiteSales')) return;
      if (field.dataset.shop !== undefined) { shopEdit(field); return; }
      if (id === 'websiteFilter') { st.filter = field.value.trim(); const caret = field.selectionStart; paintKeep(); const box = $('#websiteFilter'); box?.setSelectionRange(caret, caret); return; }
      if (id === 'websiteNote') { st.note = field.value; return; }
      if (id === 'websiteFind' || id === 'websiteReplace') {
        if (id === 'websiteFind') st.findSkip.clear(); if (id === 'websiteFind') st.find = field.value; else st.replace = field.value; const caret = field.selectionStart; paintKeep(); const box = $('#' + id); box?.focus(); box?.setSelectionRange(caret, caret); return; }
      if (id === 'websiteNewName') { field.value = field.value.toLowerCase().replace(/[^\w-]+/g, '-'); return; }
      if (id === 'websiteNewTitle') { const name = $('#websiteNewName'); if (name && !name.dataset.touched) name.value = field.value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60); return; }
      if (id === 'websiteTitle' || id === 'websiteDescription' || id === 'websiteIndex') { pageSettings(); return; }
      if (field.dataset.selText !== undefined) { const el = selEl(), index = el ? editIndex(el) : -1; if (index >= 0) editText(index, field.value); return; }
      if (field.dataset.selHref !== undefined) { setHref(field.value); return; }
      if (field.dataset.selAlt !== undefined) { const el = selEl(); if (el && !readOnlyEditing()) { el.setAttribute('alt', field.value); scheduleCommit(st.page); } return; }
      if (field.dataset.textField !== undefined) { editText(Number(field.dataset.textField), field.value); return; }
      if (field.closest('.wb-menurow') || id === 'websiteCopy') menuEdit(field);
    });
    root.addEventListener('change', event => {
      const field = event.target;
      if (field.dataset.shop !== undefined) { shopEdit(field); return; }
      if (field.id === 'websiteCodePage') { st.page = field.value; st.sel = -1; st.scrollY = 0; paint(); return; }
      if (field.id === 'websitePreviewPage') { st.page = field.value; st.sel = -1; st.scrollY = 0; mountStudioPreview(); refreshHistoryButtons(); refreshPanel(true); return; }
      if (field.dataset.selTag !== undefined) { setTag(field.value); return; }
      if (field.dataset.selSize !== undefined) { setStyle('fontSize', field.value); return; }
      if (field.dataset.selColor !== undefined) { setStyle('color', field.value); return; }
      if (field.dataset.selSpace !== undefined) { setSpace(field.value); return; }
      if (field.dataset.selRadius !== undefined) { setStyle('borderRadius', field.value); return; }
      if (field.dataset.selWidth !== undefined) { setWidth(field.value); return; }
      if (field.dataset.identity !== undefined) { setIdentity(field.dataset.identity, field.files[0]); field.value = ''; return; }
      if (field.id === 'websiteCase') { st.findCase = field.checked; paintKeep(); return; }
      if (field.id === 'websiteWord') { st.findWord = field.checked; paintKeep(); return; }
      if (field.id === 'websiteScope') { st.findScope = field.value; paintKeep(); return; }
      if (field.dataset.findInclude !== undefined) { if (field.checked) st.findSkip.delete(field.dataset.findInclude); else st.findSkip.add(field.dataset.findInclude); paintKeep(); return; }
      if (field.dataset.imgCrop !== undefined) { if (field.value) transformSelImage(field.value); return; }
      if (field.dataset.selBlank !== undefined) { setHref(undefined, field.checked); return; }
      if (field.dataset.selReplace !== undefined) { replaceSelImage(field.files[0]); return; }
      if (field.dataset.insertImage !== undefined) { insertImageBlock(field.files[0]); return; }
      if (field.id === 'websiteNewImage' && field.files[0]) addImage(field.files[0]);
      else if (field.id === 'websiteIndex') pageSettings();
    });
    root.addEventListener('submit', event => {
      if (event.target.closest('#websiteSales')) return;
      event.preventDefault();
      if (event.target.id === 'websiteForm') saveConnection(event);
      else if (event.target.id === 'websiteNewPage') createPage(event);
      else if (event.target.id === 'websiteDuplicate') duplicatePage(st.page, $('#websiteDuplicateName').value);
    });
  }

  async function pageSettings() {
    const doc = await pageDoc(st.page);
    const title = $('#websiteTitle').value, description = $('#websiteDescription').value;
    setFacts(doc, {title, description, robots: $('#websiteIndex').checked ? 'index, follow' : 'noindex, nofollow'});
    const tone = (length, max, min = 1) => !length ? 'bad' : length > max || length < min ? 'warn' : 'good';
    $('#websiteTitleCount').textContent = title.length + ' / 60 caractères'; $('#websiteTitleCount').dataset.tone = tone(title.length, 60);
    $('#websiteDescriptionCount').textContent = description.length + ' / 160 caractères'; $('#websiteDescriptionCount').dataset.tone = tone(description.length, 160, 70);
    const head = document.querySelector('.wb-edittitle strong'); if (head) head.textContent = title || baseName(st.page);
    scheduleCommit(st.page);
  }
  async function addImage(file) {
    try {
      st.busy = 'Préparation de l’image…'; paint();
      const {base64, size} = await prepareImage(file, {max: 1600});
      const path = uniquePath('img/' + baseName(file.name).replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '-').toLowerCase() + '.webp');
      setDraft(path, {kind: 'binary', base64, size}, '');
      st.busy = ''; st.status = 'Image optimisée automatiquement : /' + path + ' (' + lastImageNote + ').'; paint();
    } catch (error) { st.busy = ''; st.failure = error.message; paint(); }
  }

  async function menuAction(button, action) {
    const row = button.closest('.wb-menurow'), key = row.dataset.key, header = st.docs.get('includes/header.html'), footer = st.docs.get('includes/footer.html');
    const locate = () => {
      const [kind, a, b] = key.split(':');
      if (kind === 'top') return menuModel(header)[Number(a)]?.el;
      if (kind === 'sub') return menuModel(header)[Number(a)]?.children[Number(b)]?.el;
      if (kind === 'foot') return [...footer.querySelectorAll('.footer-links a')][Number(a)];
    };
    const node = locate();
    if (!node) return;
    if (action === 'del' && node.querySelector(':scope > details') && !await appConfirm('Supprimer ce sous-menu et tous ses liens ?', {title: 'Supprimer le sous-menu', confirmLabel: 'Supprimer', danger: true})) return;
    if (action === 'del') { node.remove(); st.pick = ''; }
    else if (action === 'up' && node.previousElementSibling && !(key.startsWith('foot') && node.previousElementSibling.tagName === 'SPAN' && !node.previousElementSibling.previousElementSibling)) {
      const previous = key.startsWith('foot') ? node.previousElementSibling?.previousElementSibling : node.previousElementSibling;
      if (previous) previous.before(node);
    } else if (action === 'down') {
      const next = key.startsWith('foot') ? node.nextElementSibling?.nextElementSibling : node.nextElementSibling;
      if (next) next.after(node);
    }
    if (key.startsWith('foot')) rebuildFooterSeparators(footer);
    saveShared(key.startsWith('foot') ? 'footer.html' : 'header.html');
    // The selection follows the link that moved.
    if (action !== 'del') {
      const [kind, a] = key.split(':'), list = kind === 'foot' ? [...footer.querySelectorAll('.footer-links a')] : (kind === 'sub' ? menuModel(header)[Number(a)].children : menuModel(header)).map(entry => entry.el);
      st.pick = (kind === 'sub' ? 'sub:' + a : kind) + ':' + list.indexOf(node);
    }
    repaintMenu();
  }
  function rebuildFooterSeparators(footer) {
    const box = footer.querySelector('.footer-links');
    if (!box) return;
    const links = [...box.querySelectorAll('a')];
    box.replaceChildren();
    links.forEach((a, index) => { if (index) { const span = footer.createElement('span'); span.textContent = '|'; box.append(span); } box.append(a); });
  }
  async function menuAdd(where) {
    const header = st.docs.get('includes/header.html'), footer = st.docs.get('includes/footer.html');
    const link = doc => { const a = doc.createElement('a'); a.setAttribute('href', '/'); a.textContent = 'Nouveau lien'; return a; };
    if (where === 'foot') { footer.querySelector('.footer-links')?.append(link(footer)); rebuildFooterSeparators(footer); saveShared('footer.html'); st.pick = 'foot:' + (footer.querySelectorAll('.footer-links a').length - 1); }
    else if (where === 'group') {
      // A copy of an existing sub-menu keeps the classes the site styles it with.
      const model = menuModel(header).find(item => item.kind === 'group')?.el, li = model ? model.cloneNode(true) : header.createElement('li');
      if (!model) li.innerHTML = '<details><summary></summary><ul></ul></details>';
      li.querySelector('summary').textContent = 'Nouveau sous-menu';
      const item = header.createElement('li'); item.append(link(header)); li.querySelector('ul').replaceChildren(item);
      header.querySelector('ul.menu')?.append(li); saveShared('header.html'); st.pick = 'top:' + (menuModel(header).length - 1);
    }
    else if (where === 'top') { const li = header.createElement('li'); li.append(link(header)); header.querySelector('ul.menu')?.append(li); saveShared('header.html'); st.pick = 'top:' + (menuModel(header).length - 1); }
    else if (where.startsWith('sub:')) { const group = menuModel(header)[Number(where.split(':')[1])]; const li = header.createElement('li'); li.append(link(header)); group?.el.querySelector('ul')?.append(li); saveShared('header.html'); if (group) st.pick = where + ':' + group.children.length; }
    repaintMenu();
  }
  function repaintMenu() { if (st.view === 'studio') refreshPanel(true); else paintKeep(); }
  function menuEdit(field) {
    if (field.id === 'websiteCopy') { const footer = st.docs.get('includes/footer.html'), copy = footer?.querySelector('.footer-copy'); if (copy) { copy.textContent = field.value; saveShared('footer.html'); } return; }
    const row = field.closest('.wb-menurow'), key = row.dataset.key, chip = document.querySelector('[data-pick="' + key + '"] span'), [kind, a, b] = key.split(':'), header = st.docs.get('includes/header.html'), footer = st.docs.get('includes/footer.html');
    if (chip && field.dataset.menuHref === undefined) chip.textContent = field.value || '(sans nom)';
    if (field.dataset.menuGroup !== undefined) { const group = menuModel(header)[Number(a)]; group?.el.querySelector('summary') && (group.el.querySelector('summary').textContent = field.value); saveShared('header.html'); return; }
    const node = kind === 'top' ? menuModel(header)[Number(a)]?.a : kind === 'sub' ? menuModel(header)[Number(a)]?.children[Number(b)]?.a : [...footer.querySelectorAll('.footer-links a')][Number(a)];
    if (!node) return;
    if (field.dataset.menuLabel !== undefined) node.textContent = field.value; else node.setAttribute('href', field.value);
    saveShared(kind === 'foot' ? 'footer.html' : 'header.html');
  }

  async function saveConnection(event) {
    event.preventDefault();
    const repo = parseRepo($('#websiteRepo').value), candidate = $('#websiteToken').value.trim();
    if (!repo) { st.failure = 'Dépôt invalide : écris proprietaire/depot.'; paint(); return; }
    st.busy = 'Vérification de la connexion…'; st.failure = ''; paint();
    const previous = {config: st.config, token: st.token};
    st.config = {repo, branch: $('#websiteBranch')?.value.trim() || ''}; st.token = candidate;
    try {
      await api('/repos/' + repo);
      await put('settings', {key: KEY, value: {repo, branch: st.config.branch, tokenEnc: await encSecret(candidate)}});
      st.setup = false; st.cache.clear(); st.docs.clear(); st.drafts.clear(); st.status = 'Connexion enregistrée.';
      await loadSite();
    } catch (error) { st.config = previous.config; st.token = previous.token; st.failure = error.message; st.busy = ''; paint(); }
  }

  async function render() {
    controller?.abort(); clearTimeout(pollTimer); controller = new AbortController(); const mine = ++session;
    st = fresh();
    if (!sites().some(([id]) => id === site)) site = sites()[0]?.[0] || 'main';
    $('#content').innerHTML = '<div class="website-workspace"><div id="websiteRoot" class="website-root" aria-busy="true"></div></div>';
    bind($('#websiteRoot'));
    try { st.config = await loadConfig(); } catch { st.config = null; }
    if (mine !== session || !live()) return;
    $('#websiteRoot').removeAttribute('aria-busy');
    if (!st.config) { paint(); return; }
    if (!right('read')) { st.view = 'sales'; paint(); return; } // sales only: the shop's files are not opened
    try { st.versionNames = (await get('settings', NAMES_KEY))?.value?.names || {}; } catch { st.versionNames = {}; }
    await loadSite();
  }
  function reset() { if (previewListener) { window.removeEventListener('message', previewListener); previewListener = null; } controller?.abort(); controller = null; clearTimeout(pollTimer); clearTimeout(saveTimer); if (st) st.token = ''; }
  window.addEventListener('beforeunload', event => { if (st && st.drafts.size) { event.preventDefault(); event.returnValue = ''; } });
  return {render, reset, shopProblems, mountGithub, testsOf, repoSecrets};
})();
