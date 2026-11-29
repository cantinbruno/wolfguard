'use strict';

// "Site web": a full console for the website hosted in a GitHub repository (GitHub Pages).
// The GitHub token is encrypted with the vault key and only ever sent to api.github.com.
const websiteWorkspace = (() => {
  const API = 'https://api.github.com';
  const KEY = 'website.config';
  const DEFAULT_REPO = 'cantinbruno/wavetools';
  const TEXT_LIMIT = 1024 * 1024;
  const HIGHLIGHT_LIMIT = 150000;
  const IMAGES = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'avif']);
  const MIME = {png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', ico: 'image/x-icon', avif: 'image/avif'};
  const LANGS = {html: 'html', htm: 'html', svg: 'html', xml: 'html', css: 'css', js: 'js', mjs: 'js', json: 'json', md: 'md'};
  const STATES = {built: 'Réussie', errored: 'Échec', building: 'En cours'};

  let controller = null, session = 0, pollTimer = null, frame = 0;
  let st = null;
  const fresh = () => ({
    config: null, token: '', setup: false, info: null, pages: null, builds: [], commits: [], branches: [],
    tab: 'overview', branch: '', busy: false, status: '', failure: '', watchUntil: 0,
    tree: new Map(), expanded: new Set(), cwd: '', open: [], active: '', diff: false, creating: false,
    details: new Map(), commitQuery: '', filter: ''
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
  const parentOf = path => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  const enc = path => path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  const bytesToBase64 = bytes => {
    let binary = '';
    for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    return btoa(binary);
  };
  const textToBase64 = text => bytesToBase64(new TextEncoder().encode(text));
  const base64ToBytes = value => Uint8Array.from(atob(value.replace(/\s/g, '')), char => char.charCodeAt(0));
  const base64ToText = value => new TextDecoder('utf-8', {fatal: true}).decode(base64ToBytes(value));
  const parseRepo = value => {
    const match = /^(?:https?:\/\/github\.com\/)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(String(value || '').trim());
    return match ? match[1] + '/' + match[2] : null;
  };
  const explain = (code, message) => code === 401 ? 'Jeton refusé ou expiré. Crée-en un nouveau.'
    : code === 403 ? 'Accès refusé : vérifie les droits du jeton (contenu et Pages en écriture) ou attends un peu (limite GitHub).'
    : code === 404 ? 'Introuvable : vérifie le nom du dépôt, la branche et que le jeton a accès à ce dépôt.'
    : code === 409 || code === 422 ? 'GitHub refuse ce changement : ' + (message || 'conflit.') + ' Actualise puis réessaie.'
    : 'GitHub : ' + (message || 'erreur ' + code);

  const ICONS = {
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/>',
    code: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M14 5l-4 14"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m21 16-5-5-8 8"/>',
    chevron: '<path d="m9 6 6 6-6 6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    save: '<path d="M5 3h11l4 4v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/>',
    diff: '<path d="M8 3v12M8 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM16 21V9M16 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16M3 21v-5h5"/>',
    rocket: '<path d="M5 15c-1.5 1-2 4-2 6 2 0 5-.5 6-2M12 15l-3-3a15 15 0 0 1 11-9 15 15 0 0 1-9 11Z"/><circle cx="15" cy="9" r="1.2"/>',
    commit: '<circle cx="12" cy="12" r="3.5"/><path d="M3 12h5.5M15.5 12H21"/>',
    external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
    plug: '<path d="M12 22v-5M9 8V2M15 8V2M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
    gauge: '<path d="M4 18a9 9 0 1 1 16 0M12 13l4-4"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    branch: '<circle cx="6" cy="6" r="2.2"/><circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="9" r="2.2"/><path d="M6 8.2v7.6M18 11.2c0 4-6 2.6-12 5"/>'
  };
  const ic = name => '<svg class="wb-i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';
  const fileIcon = item => item.type === 'dir' ? 'folder' : IMAGES.has(ext(item.name)) ? 'image' : LANGS[ext(item.name)] ? 'code' : 'file';

  // ---------- syntax highlighting ----------
  const KEYWORDS = /\b(?:const|let|var|function|return|if|else|for|while|class|new|import|export|from|default|async|await|try|catch|throw|switch|case|break|continue|typeof|this|null|true|false|undefined|of|in)\b/y;
  const RULES = {
    js: [['c', /\/\/[^\n]*|\/\*[\s\S]*?\*\//y], ['s', /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/y], ['k', KEYWORDS], ['n', /\b\d+(?:\.\d+)?\b/y]],
    css: [['c', /\/\*[\s\S]*?\*\//y], ['s', /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/y], ['k', /@[\w-]+/y], ['p', /[\w-]+(?=\s*:)/y], ['n', /#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|s|ms)?\b/y]],
    json: [['p', /"(?:\\.|[^"\\])*"(?=\s*:)/y], ['s', /"(?:\\.|[^"\\])*"/y], ['k', /\b(?:true|false|null)\b/y], ['n', /-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/y]],
    html: [['c', /<!--[\s\S]*?-->/y], ['t', /<\/?[A-Za-z][\w:-]*/y], ['s', /"[^"]*"|'[^']*'/y], ['p', /[\w:-]+(?==)/y], ['t', /\/?>/y]],
    md: [['k', /^#{1,6}[^\n]*/ym], ['s', /`[^`\n]*`/y], ['p', /\*\*[^*\n]+\*\*/y]]
  };
  function highlight(text, lang) {
    const rules = RULES[lang];
    if (!rules || text.length > HIGHLIGHT_LIMIT) return esc(text) + '\n';
    let out = '', plain = '', index = 0;
    while (index < text.length) {
      let matched = false;
      for (const [cls, pattern] of rules) {
        pattern.lastIndex = index;
        const hit = pattern.exec(text);
        if (hit && hit[0].length) { out += esc(plain) + '<span class="wh-' + cls + '">' + esc(hit[0]) + '</span>'; plain = ''; index += hit[0].length; matched = true; break; }
      }
      if (!matched) { plain += text[index]; index++; }
    }
    return out + esc(plain) + '\n';
  }

  // ---------- line diff ----------
  function diffLines(before, after) {
    const A = before.split('\n'), B = after.split('\n'), n = A.length, m = B.length;
    if (n * m > 4000000) return null;
    const table = Array.from({length: n + 1}, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) table[i][j] = A[i] === B[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    const ops = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (A[i] === B[j]) { ops.push([' ', A[i]]); i++; j++; }
      else if (table[i + 1][j] >= table[i][j + 1]) { ops.push(['-', A[i]]); i++; }
      else { ops.push(['+', B[j]]); j++; }
    }
    while (i < n) ops.push(['-', A[i++]]);
    while (j < m) ops.push(['+', B[j++]]);
    return ops;
  }
  function diffHTML(before, after) {
    const ops = diffLines(before, after);
    if (!ops) return '<p class="wb-muted">Fichier trop volumineux pour afficher les changements ligne à ligne.</p>';
    const changed = ops.map(([kind]) => kind !== ' ');
    if (!changed.some(Boolean)) return '<p class="wb-muted">Aucune modification.</p>';
    const keep = ops.map((_, index) => changed.slice(Math.max(0, index - 2), index + 3).some(Boolean));
    let html = '', skipped = false, added = 0, removed = 0;
    ops.forEach(([kind, line], index) => {
      if (kind === '+') added++;
      if (kind === '-') removed++;
      if (!keep[index]) { skipped = true; return; }
      if (skipped) { html += '<div class="wb-diff-gap">⋯</div>'; skipped = false; }
      html += '<div class="wb-diff-line" data-kind="' + (kind === '+' ? 'add' : kind === '-' ? 'del' : 'ctx') + '"><span>' + kind + '</span><code>' + esc(line) + '</code></div>';
    });
    return '<div class="wb-diff-stats"><b class="add">+' + added + '</b><b class="del">−' + removed + '</b></div>' + html;
  }

  // ---------- GitHub ----------
  async function api(route, {method = 'GET', body} = {}) {
    let response;
    try {
      response = await fetch(API + route, {
        method,
        signal: controller?.signal,
        headers: {Accept: 'application/vnd.github+json', ...(st.token ? {Authorization: 'Bearer ' + st.token} : {}), 'X-GitHub-Api-Version': '2022-11-28', ...(body ? {'Content-Type': 'application/json'} : {})},
        body: body ? JSON.stringify(body) : undefined
      });
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      throw new Error('GitHub est injoignable : vérifie ta connexion.');
    }
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      const error = new Error(explain(response.status, detail.message));
      error.status = response.status;
      throw error;
    }
    return response.status === 204 ? null : response.json();
  }
  const readOnly = () => !!st.config?.readOnly;
  const branch = () => st.branch || st.config.branch || st.info?.default_branch || 'main';
  const repoRoute = () => '/repos/' + st.config.repo;
  const live = () => !!$('#websiteRoot');
  const activeFile = () => st.open.find(file => file.path === st.active) || null;
  const dirty = file => !!file && !file.readonly && file.kind === 'text' && file.draft !== file.original;
  const anyDirty = () => st.open.some(dirty);
  const tokenLink = () => 'https://github.com/settings/personal-access-tokens/new?name=' + encodeURIComponent('WolfGuard Site web') + '&description=' + encodeURIComponent('Gestion du site depuis WolfGuard') + '&target_name=' + encodeURIComponent((st.config?.repo || DEFAULT_REPO).split('/')[0]) + '&expires_in=365&contents=write&pages=write&metadata=read';

  async function loadConfig() {
    const record = await get('settings', KEY);
    const value = record?.value;
    if (!value?.repo || !value.tokenEnc) { st.token = ''; return {repo: DEFAULT_REPO, branch: '', readOnly: true}; }
    st.token = await decSecret(value.tokenEnc);
    return {repo: value.repo, branch: value.branch || ''};
  }

  async function loadDir(path) {
    const data = await api(repoRoute() + '/contents/' + enc(path) + '?ref=' + encodeURIComponent(branch()));
    st.tree.set(path, (Array.isArray(data) ? data : []).sort((a, b) => (a.type === 'dir' ? 0 : 1) - (b.type === 'dir' ? 0 : 1) || a.name.localeCompare(b.name)));
  }

  async function loadCore(quiet = false) {
    clearTimeout(pollTimer);
    if (!quiet) { st.busy = true; st.failure = ''; paint(); }
    try {
      st.info = await api(repoRoute());
      if (!st.branch) st.branch = st.config.branch || st.info.default_branch;
      const [pages, commits, builds, branches, root] = await Promise.allSettled([
        api(repoRoute() + '/pages'),
        api(repoRoute() + '/commits?per_page=100&sha=' + encodeURIComponent(branch())),
        api(repoRoute() + '/pages/builds?per_page=10'),
        quiet && st.branches.length ? Promise.resolve(st.branches) : api(repoRoute() + '/branches?per_page=50'),
        quiet && st.tree.has('') ? Promise.resolve(null) : loadDir('')
      ]);
      st.pages = pages.status === 'fulfilled' ? pages.value : null;
      st.commits = commits.status === 'fulfilled' ? commits.value : [];
      st.builds = builds.status === 'fulfilled' && Array.isArray(builds.value) ? builds.value : [];
      st.branches = branches.status === 'fulfilled' && Array.isArray(branches.value) ? branches.value : st.branches;
      const bad = [commits, root].find(result => result.status === 'rejected');
      if (bad && bad.reason.name !== 'AbortError') st.failure = bad.reason.message;
    } catch (error) {
      if (error.name !== 'AbortError') st.failure = error.message;
    } finally {
      st.busy = false;
      if (live()) { if (!(quiet && anyDirty())) paint(); else paintChrome(); }
      // While GitHub publishes (or right after a change), look again every 8 seconds.
      if (live() && (st.pages?.status === 'building' || st.builds[0]?.status === 'building' || st.watchUntil > Date.now())) pollTimer = setTimeout(() => { if (live() && !st.busy) loadCore(true); }, 8000);
    }
  }

  async function toggleDir(path) {
    st.cwd = path;
    if (st.expanded.has(path)) { st.expanded.delete(path); paint(); return; }
    st.expanded.add(path); paint();
    if (!st.tree.has(path)) {
      try { await loadDir(path); } catch (error) { if (error.name !== 'AbortError') st.failure = error.message; }
      paint();
    }
  }

  async function openFile(path) {
    const existing = st.open.find(file => file.path === path);
    if (existing) { st.active = path; st.diff = false; st.tab = 'files'; paint(); return; }
    st.busy = true; st.failure = ''; paint();
    try {
      const data = await api(repoRoute() + '/contents/' + enc(path) + '?ref=' + encodeURIComponent(branch()));
      const kind = IMAGES.has(ext(path)) ? 'image' : 'text';
      const file = {path: data.path, sha: data.sha, size: data.size, kind, original: '', draft: '', dataUrl: '', message: '', readonly: readOnly()};
      if (kind === 'image') {
        if (!data.content) throw new Error('Cette image est trop volumineuse pour l’aperçu : ouvre-la sur GitHub.');
        file.dataUrl = 'data:' + (MIME[ext(path)] || 'application/octet-stream') + ';base64,' + data.content.replace(/\s/g, '');
      } else {
        if (data.size > TEXT_LIMIT || data.encoding !== 'base64') throw new Error('Ce fichier est trop volumineux ou n’est pas un texte : modifie-le directement dans Git.');
        try { file.original = file.draft = base64ToText(data.content); } catch { throw new Error('Ce fichier n’est pas un texte modifiable ici.'); }
      }
      st.open.push(file); st.active = path; st.diff = false; st.tab = 'files';
    } catch (error) { if (error.name !== 'AbortError') st.failure = error.message; }
    st.busy = false; paint();
  }

  async function closeFile(path) {
    const file = st.open.find(item => item.path === path);
    if (dirty(file) && !await appConfirm('Fermer « ' + path + ' » sans enregistrer tes modifications ?', {title: 'Modifications en cours', confirmLabel: 'Fermer sans enregistrer', danger: true})) return;
    st.open = st.open.filter(item => item.path !== path);
    if (st.active === path) st.active = st.open.at(-1)?.path || '';
    st.diff = false; paint();
  }

  async function afterWrite(message, dirs = ['']) {
    st.status = message; st.watchUntil = Date.now() + 120000;
    for (const dir of new Set(dirs)) { try { await loadDir(dir); } catch { /* the next refresh shows it */ } }
    await loadCore(true);
    paint();
  }

  async function saveFile() {
    const file = activeFile();
    if (!file || readOnly() || !dirty(file)) return;
    const message = (file.message || '').trim() || (file.sha ? 'Modifie ' : 'Ajoute ') + file.path;
    if (!await appConfirm('Enregistrer « ' + file.path + ' » sur la branche ' + branch() + ' ? Le site sera republié par GitHub.', {title: 'Créer un commit', confirmLabel: 'Enregistrer'})) return;
    st.busy = true; st.failure = ''; paint();
    try {
      const result = await api(repoRoute() + '/contents/' + enc(file.path), {method: 'PUT', body: {message, content: textToBase64(file.draft), branch: branch(), ...(file.sha ? {sha: file.sha} : {})}});
      file.sha = result.content.sha; file.original = file.draft; file.message = ''; st.diff = false;
      st.busy = false;
      await afterWrite('Commit créé : « ' + message + ' ». GitHub republie le site.', [parentOf(file.path)]);
    } catch (error) { if (error.name !== 'AbortError') st.failure = error.message; st.busy = false; paint(); }
  }

  async function deleteFile() {
    const file = activeFile();
    if (!file || readOnly() || !file.sha) return;
    if (!await appConfirm('Supprimer « ' + file.path + ' » du dépôt ? Un commit est créé : tu pourras le retrouver dans l’historique.', {title: 'Supprimer le fichier', confirmLabel: 'Supprimer', danger: true})) return;
    st.busy = true; st.failure = ''; paint();
    try {
      await api(repoRoute() + '/contents/' + enc(file.path), {method: 'DELETE', body: {message: 'Supprime ' + file.path, sha: file.sha, branch: branch()}});
      st.open = st.open.filter(item => item.path !== file.path); st.active = st.open.at(-1)?.path || '';
      st.busy = false;
      await afterWrite('Fichier supprimé. GitHub republie le site.', [parentOf(file.path)]);
    } catch (error) { if (error.name !== 'AbortError') st.failure = error.message; st.busy = false; paint(); }
  }

  async function uploadFiles(files) {
    if (readOnly() || !files.length) return;
    st.busy = true; st.failure = ''; paint();
    const dirs = [];
    try {
      for (const file of files) {
        if (file.size > 8 * 1024 * 1024) throw new Error(file.name + ' dépasse 8 Mo.');
        const path = (st.cwd ? st.cwd + '/' : '') + file.name;
        let sha;
        try { sha = (await api(repoRoute() + '/contents/' + enc(path) + '?ref=' + encodeURIComponent(branch()))).sha; } catch (error) { if (error.status !== 404) throw error; }
        await api(repoRoute() + '/contents/' + enc(path), {method: 'PUT', body: {message: (sha ? 'Remplace ' : 'Ajoute ') + file.name, content: bytesToBase64(new Uint8Array(await file.arrayBuffer())), branch: branch(), ...(sha ? {sha} : {})}});
        st.open = st.open.filter(item => item.path !== path);
        dirs.push(st.cwd);
      }
      st.busy = false;
      await afterWrite(files.length + ' fichier' + (files.length > 1 ? 's' : '') + ' envoyé' + (files.length > 1 ? 's' : '') + '. GitHub republie le site.', dirs);
    } catch (error) { if (error.name !== 'AbortError') st.failure = error.message; st.busy = false; paint(); }
  }

  async function publish() {
    if (readOnly()) return;
    if (!await appConfirm('Lancer une nouvelle publication du site maintenant ?', {title: 'Publier le site', confirmLabel: 'Publier'})) return;
    st.busy = true; st.failure = ''; paint();
    try { await api(repoRoute() + '/pages/builds', {method: 'POST'}); st.status = 'Publication demandée.'; st.watchUntil = Date.now() + 120000; }
    catch (error) { if (error.name !== 'AbortError') st.failure = error.message; }
    st.busy = false; await loadCore(true); paint();
  }

  async function revertLast() {
    const head = st.commits[0];
    if (!head || readOnly()) return;
    if (!await appConfirm('Annuler le commit « ' + head.commit.message.split('\n')[0] + ' » ? Un nouveau commit rétablira l’état précédent ; l’historique est conservé.', {title: 'Annuler le dernier commit', confirmLabel: 'Annuler le commit', danger: true})) return;
    st.busy = true; st.failure = ''; paint();
    try {
      const latest = await api(repoRoute() + '/commits/' + encodeURIComponent(branch()));
      if (latest.sha !== head.sha) throw new Error('Le dépôt a changé entre-temps. Actualise.');
      if (latest.parents.length !== 1) throw new Error('Ce commit est une fusion : annule-le directement dans Git.');
      const parent = await api(repoRoute() + '/git/commits/' + latest.parents[0].sha);
      const created = await api(repoRoute() + '/git/commits', {method: 'POST', body: {message: 'Annule : ' + latest.commit.message.split('\n')[0], tree: parent.tree.sha, parents: [latest.sha]}});
      await api(repoRoute() + '/git/refs/heads/' + branch().split('/').map(encodeURIComponent).join('/'), {method: 'PATCH', body: {sha: created.sha}});
      st.tree.clear(); st.open = []; st.active = '';
      st.busy = false;
      await loadDir('').catch(() => {});
      await afterWrite('Dernier commit annulé. GitHub republie le site.');
    } catch (error) { if (error.name !== 'AbortError') st.failure = error.message; st.busy = false; paint(); }
  }

  async function showCommit(sha) {
    if (st.details.has(sha)) { st.details.delete(sha); paint(); return; }
    st.details.set(sha, {loading: true}); paint();
    try { st.details.set(sha, await api(repoRoute() + '/commits/' + sha)); }
    catch (error) { st.details.set(sha, {error: error.message}); }
    paint();
  }

  async function switchBranch(name) {
    if (anyDirty() && !await appConfirm('Changer de branche ferme les fichiers ouverts et perd les modifications non enregistrées. Continuer ?', {title: 'Modifications en cours', confirmLabel: 'Changer', danger: true})) { paint(); return; }
    st.branch = name; st.tree.clear(); st.expanded.clear(); st.open = []; st.active = ''; st.details.clear(); st.cwd = '';
    await loadCore();
  }

  async function saveConnection(event) {
    event.preventDefault();
    const repo = parseRepo($('#websiteRepo').value), candidate = $('#websiteToken').value.trim();
    if (!repo) { st.failure = 'Dépôt invalide : écris proprietaire/depot.'; paint(); return; }
    st.busy = true; st.failure = ''; paint();
    const previous = {config: st.config, token: st.token};
    st.config = {repo, branch: $('#websiteBranch')?.value.trim() || ''}; st.token = candidate;
    try {
      await api('/repos/' + repo);
      await put('settings', {key: KEY, value: {repo, branch: st.config.branch, tokenEnc: await encSecret(candidate)}});
      st.setup = false; st.branch = ''; st.tree.clear(); st.open = []; st.active = ''; st.status = 'Connexion enregistrée.';
      await loadCore();
    } catch (error) {
      st.config = previous.config; st.token = previous.token; st.failure = error.message; st.busy = false; paint();
    }
  }

  // ---------- views ----------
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

  function stepperHTML() {
    const building = st.pages?.status === 'building' || st.builds[0]?.status === 'building';
    const errored = st.builds[0]?.status === 'errored' && !building;
    const steps = [['Commit', 'done'], ['Construction', building ? 'active' : errored ? 'bad' : 'done'], ['En ligne', building ? 'todo' : errored ? 'todo' : 'done']];
    return `<ol class="wb-steps">${steps.map(([name, state]) => `<li data-state="${state}"><i></i><span>${name}</span></li>`).join('')}</ol>`;
  }

  function chartHTML() {
    const days = 30, today = new Date();
    today.setHours(0, 0, 0, 0);
    const counts = Array(days).fill(0);
    for (const commit of st.commits) {
      const when = new Date(commit.commit.author?.date || commit.commit.committer?.date);
      when.setHours(0, 0, 0, 0);
      const index = days - 1 - Math.round((today - when) / 86400000);
      if (index >= 0 && index < days) counts[index]++;
    }
    const peak = Math.max(1, ...counts), total = counts.reduce((a, b) => a + b, 0);
    const bars = counts.map((count, index) => {
      const label = new Date(today.getTime() - (days - 1 - index) * 86400000).toLocaleDateString('fr-FR', {day: 'numeric', month: 'short'});
      const height = count ? Math.max(8, Math.round(count / peak * 100)) : 3;
      return `<div class="wb-bar" data-empty="${!count}" title="${esc(label)} : ${count} commit${count > 1 ? 's' : ''}"><span style="height:${height}%"></span></div>`;
    }).join('');
    return `<section class="wb-card"><header><h3>Activité · 30 jours</h3><span class="wb-pill">${total} commit${total > 1 ? 's' : ''}</span></header><div class="wb-chart">${bars}</div></section>`;
  }

  function heroHTML() {
    const state = st.pages?.status, building = state === 'building' || st.builds[0]?.status === 'building';
    const tone = building ? 'warn' : state === 'built' ? 'good' : state === 'errored' ? 'bad' : 'warn';
    const title = building ? 'Publication en cours…' : !st.pages ? 'GitHub Pages non lisible' : state === 'built' ? 'Site en ligne' : state === 'errored' ? 'Erreur de publication' : 'État inconnu';
    const url = st.pages?.html_url || st.info?.homepage || '';
    const cert = st.pages?.https_certificate;
    const days = cert?.expires_at ? Math.round((new Date(cert.expires_at) - Date.now()) / 86400000) : null;
    return `<section class="wb-hero" data-tone="${tone}" data-building="${building}"><div class="wb-hero-pulse" aria-hidden="true">${ic('rocket')}</div>
      <div class="wb-hero-copy"><span class="wb-eyebrow">${esc(st.config.repo)} · ${esc(branch())}</span><h2>${esc(title)}</h2>
      ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url)}</a>` : '<p class="wb-muted">Active GitHub Pages dans le dépôt, ou ajoute un jeton pour lire son état.</p>'}
      ${days !== null ? `<p class="wb-muted">Certificat HTTPS : ${days > 0 ? 'valide encore ' + days + ' jour' + (days > 1 ? 's' : '') : 'expiré'}.</p>` : ''}${stepperHTML()}</div>
      <div class="wb-hero-actions">${url ? `<a class="wb-btn wb-primary" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${ic('external')}Ouvrir le site</a>` : ''}
      ${readOnly() ? '' : `<button type="button" class="wb-btn" data-act="publish" ${st.busy || !st.pages ? 'disabled' : ''}>${ic('rocket')}Publier maintenant</button>`}
      ${st.info?.html_url ? `<a class="wb-btn" href="${esc(st.info.html_url)}" target="_blank" rel="noopener noreferrer">${ic('external')}Dépôt GitHub</a>` : ''}</div></section>`;
  }

  function tilesHTML() {
    const last = st.commits[0], build = st.builds[0];
    const tiles = [
      ['commit', 'Dernier commit', last ? ago(last.commit.author?.date) : '—', last ? last.commit.message.split('\n')[0] : ''],
      ['rocket', 'Dernière publication', build ? STATES[build.status] || build.status : st.pages?.updated_at ? ago(st.pages.updated_at) : '—', build ? ago(build.updated_at || build.created_at) + (build.duration ? ' · ' + Math.round(build.duration / 1000) + ' s' : '') : ''],
      ['gauge', 'Domaine', st.pages?.cname || (st.pages ? 'Adresse GitHub Pages' : '—'), st.pages ? (st.pages.https_enforced ? 'HTTPS obligatoire' : 'HTTPS non imposé') : ''],
      ['folder', 'Dépôt', st.info ? (st.info.private ? 'Privé' : 'Public') : '—', st.info ? Math.ceil(st.info.size / 1024) + ' Mo · ' + (st.info.language || 'sans langage') : '']
    ];
    return `<div class="wb-tiles">${tiles.map(([icon, name, value, detail]) => `<div class="wb-tile">${ic(icon)}<div><small>${esc(name)}</small><strong>${esc(value)}</strong>${detail ? `<span title="${esc(detail)}">${esc(detail)}</span>` : ''}</div></div>`).join('')}</div>`;
  }

  function commitRows(list) {
    return list.map(commit => {
      const sha = commit.sha, detail = st.details.get(sha);
      const files = detail?.files ? detail.files.map(file => `<li><span class="wb-fstate" data-s="${esc(file.status)}">${({added: 'A', modified: 'M', removed: 'S', renamed: 'R'})[file.status] || '·'}</span><b>${esc(file.filename)}</b><em><i class="add">+${file.additions}</i><i class="del">−${file.deletions}</i></em></li>`).join('') : '';
      const author = commit.commit.author?.name || '?';
      return `<li class="wb-commit" data-open="${detail ? 'true' : 'false'}"><button type="button" class="wb-commit-row" data-commit="${esc(sha)}"><span class="wb-avatar" aria-hidden="true">${esc(author.slice(0, 1).toUpperCase())}</span><span class="wb-commit-copy"><strong>${esc(commit.commit.message.split('\n')[0])}</strong><small>${esc(author)} · <time title="${esc(date(commit.commit.author?.date))}">${esc(ago(commit.commit.author?.date))}</time></small></span><code>${esc(sha.slice(0, 7))}</code></button>
        ${detail ? `<div class="wb-commit-detail">${detail.loading ? '<p class="wb-muted">Chargement…</p>' : detail.error ? `<p class="wb-error">${esc(detail.error)}</p>` : `<ul class="wb-fchanges">${files}</ul><a class="wb-link" href="${esc(commit.html_url)}" target="_blank" rel="noopener noreferrer">Voir sur GitHub ${ic('external')}</a>`}</div>` : ''}</li>`;
    }).join('');
  }

  function overviewHTML() {
    return `${heroHTML()}${tilesHTML()}<div class="wb-grid">${chartHTML()}<section class="wb-card"><header><h3>Derniers commits</h3><button type="button" class="wb-btn wb-small" data-tab="history">Tout voir</button></header>${st.commits.length ? `<ol class="wb-commits">${commitRows(st.commits.slice(0, 5))}</ol>` : '<p class="wb-muted">Aucun commit.</p>'}</section></div>`;
  }

  function treeHTML(dir = '', depth = 0) {
    const items = st.tree.get(dir);
    if (!items) return '<p class="wb-muted wb-pad">Chargement…</p>';
    if (!items.length) return depth ? '' : '<p class="wb-muted wb-pad">Dépôt vide.</p>';
    return '<ul class="wb-tree">' + items.map(item => {
      const open = item.type === 'dir' && st.expanded.has(item.path);
      return `<li data-name="${esc(item.name.toLowerCase())}"><button type="button" class="wb-node" data-node="${esc(item.path)}" data-type="${item.type}" data-active="${item.path === st.active}" style="--depth:${depth}">${item.type === 'dir' ? `<span class="wb-caret" data-open="${open}">${ic('chevron')}</span>` : '<span class="wb-caret"></span>'}<span class="wb-nodeicon" data-kind="${fileIcon(item)}">${ic(fileIcon(item))}</span><span class="wb-nodename">${esc(item.name)}</span></button>${open ? treeHTML(item.path, depth + 1) : ''}</li>`;
    }).join('') + '</ul>';
  }

  function editorHTML() {
    const file = activeFile();
    const tabs = st.open.map(item => `<div class="wb-ftab" data-active="${item.path === st.active}"><button type="button" data-ftab="${esc(item.path)}" title="${esc(item.path)}"><span data-dot="${esc(item.path)}" class="wb-dot" ${dirty(item) ? '' : 'hidden'}></span>${esc(baseName(item.path))}</button><button type="button" class="wb-x" data-close="${esc(item.path)}" aria-label="Fermer ${esc(item.path)}">${ic('x')}</button></div>`).join('');
    if (!file) return `<div class="wb-editor-empty"><div>${ic('code')}<h3>Choisis un fichier</h3><p>Ouvre un fichier dans l’arborescence pour le lire${readOnly() ? '' : ', le modifier, voir les changements puis l’enregistrer dans Git'}.</p>${readOnly() ? '' : '<p class="wb-muted">Tu peux aussi déposer des images ou des fichiers ici pour les envoyer.</p>'}</div></div>`;
    let body;
    if (file.kind === 'image') body = `<div class="wb-image"><img src="${file.dataUrl}" alt="${esc(file.path)}"><small>${Math.ceil(file.size / 1024)} Ko</small></div>`;
    else if (st.diff) body = `<div class="wb-diff">${diffHTML(file.original, file.draft)}</div>`;
    else body = `<div class="wb-code"><div class="wb-gutter" id="websiteGutter" aria-hidden="true">${gutter(file.draft)}</div><div class="wb-codearea"><pre class="wb-hl" id="websiteHl" aria-hidden="true">${highlight(file.draft, LANGS[ext(file.path)])}</pre><textarea id="websiteEditor" wrap="off" spellcheck="false" ${file.readonly ? 'readonly' : ''} aria-label="Contenu de ${esc(file.path)}">${esc(file.draft)}</textarea></div></div>`;
    const tools = file.kind === 'text' ? `<span id="websiteLines" class="wb-muted">${counter(file)}</span><button type="button" class="wb-btn wb-small" data-act="diff" ${dirty(file) ? '' : 'hidden'}>${ic('diff')}${st.diff ? 'Retour au code' : 'Voir les changements'}</button>` : '';
    return `<div class="wb-ftabs">${tabs}</div><div class="wb-etools"><span class="wb-path">${esc(file.path)}</span>${tools}${readOnly() || !file.sha ? '' : `<button type="button" class="wb-btn wb-small wb-danger" data-act="delete">${ic('trash')}Supprimer</button>`}</div>${body}
      ${file.kind === 'text' && !readOnly() ? `<div class="wb-commitbar" id="websiteCommitBar" ${dirty(file) ? '' : 'hidden'}><input id="websiteMessage" maxlength="200" placeholder="${esc((file.sha ? 'Modifie ' : 'Ajoute ') + file.path)}" value="${esc(file.message || '')}" aria-label="Message du commit"><button type="button" class="wb-btn wb-primary" data-act="save" ${st.busy ? 'disabled' : ''}>${ic('save')}Enregistrer<kbd>Ctrl S</kbd></button></div>` : readOnly() && file.kind === 'text' ? '<p class="wb-muted wb-pad">Lecture seule : ajoute un jeton pour modifier ce fichier.</p>' : ''}`;
  }
  const gutter = text => Array.from({length: text.split('\n').length}, (_, index) => index + 1).join('\n');
  const counter = file => file.draft.split('\n').length + ' lignes · ' + file.draft.length + ' caractères' + (dirty(file) ? ' · non enregistré' : '');

  function filesHTML() {
    const tools = readOnly() ? '' : `<button type="button" class="wb-btn wb-small" data-act="new">${ic('plus')}Fichier</button><button type="button" class="wb-btn wb-small" data-act="upload">${ic('upload')}Envoyer</button><input id="websiteUpload" type="file" multiple hidden>`;
    return `<div class="wb-files" id="websiteDrop"><aside class="wb-side"><div class="wb-sidebar-tools"><div class="wb-search">${ic('search')}<input id="websiteFilter" type="search" placeholder="Filtrer…" aria-label="Filtrer les fichiers" value="${esc(st.filter)}"></div>${tools}</div>
      ${st.creating ? `<form id="websiteNewForm" class="wb-newform"><input id="websiteNewPath" required placeholder="${esc((st.cwd ? st.cwd + '/' : '') + 'nouvelle-page.html')}" value="${esc(st.cwd ? st.cwd + '/' : '')}" aria-label="Chemin du nouveau fichier"><button class="wb-btn wb-small wb-primary" type="submit">Créer</button><button class="wb-btn wb-small" type="button" data-act="cancel-new">${ic('x')}</button></form>` : ''}
      <div class="wb-treewrap" role="tree">${treeHTML()}</div></aside><section class="wb-editor">${editorHTML()}</section></div>`;
  }

  function historyHTML() {
    const query = st.commitQuery.toLowerCase(), list = st.commits.filter(commit => !query || commit.commit.message.toLowerCase().includes(query) || (commit.commit.author?.name || '').toLowerCase().includes(query));
    return `<section class="wb-card"><header><h3>Historique · ${esc(branch())}</h3><div class="wb-row"><div class="wb-search">${ic('search')}<input id="websiteCommitSearch" type="search" placeholder="Rechercher un commit…" value="${esc(st.commitQuery)}" aria-label="Rechercher un commit"></div>${readOnly() || !st.commits.length ? '' : `<button type="button" class="wb-btn wb-danger" data-act="revert">${ic('undo')}Annuler le dernier commit</button>`}</div></header>
      ${list.length ? `<ol class="wb-commits">${commitRows(list)}</ol>` : '<p class="wb-muted">Aucun commit.</p>'}</section>`;
  }

  function publicationsHTML() {
    return `<section class="wb-card"><header><h3>Publications GitHub Pages</h3>${readOnly() ? '' : `<button type="button" class="wb-btn wb-primary" data-act="publish" ${st.busy || !st.pages ? 'disabled' : ''}>${ic('rocket')}Publier maintenant</button>`}</header>
      ${st.builds.length ? `<ol class="wb-builds">${st.builds.map(item => `<li data-state="${esc(item.status)}"><i></i><div><strong>${esc(STATES[item.status] || item.status)}</strong><small>${esc(date(item.created_at))}${item.duration ? ' · ' + Math.round(item.duration / 1000) + ' s' : ''}${item.error?.message ? ' · ' + esc(item.error.message) : ''}</small></div><code>${esc((item.commit || '').slice(0, 7))}</code></li>`).join('')}</ol>` : `<p class="wb-muted">Aucune publication lisible${readOnly() ? ' sans jeton' : ''}.</p>`}</section>`;
  }

  const TABS = [['overview', 'Vue d’ensemble', 'gauge'], ['files', 'Fichiers', 'folder'], ['history', 'Historique', 'commit'], ['builds', 'Publications', 'rocket']];
  function html() {
    if (!st.config || st.setup) return setupHTML();
    const main = st.tab === 'files' ? filesHTML() : st.tab === 'history' ? historyHTML() : st.tab === 'builds' ? publicationsHTML() : overviewHTML();
    const state = st.pages?.status === 'built' ? 'good' : st.pages?.status === 'errored' ? 'bad' : 'warn';
    return `<div class="wb"><header class="wb-top"><div class="wb-brand"><span class="wb-logo">${workspaceSectionIcon('website')}</span><div><span class="wb-eyebrow">SITE WEB</span><h1>${esc(st.config.repo)}</h1></div></div>
      <div class="wb-top-actions">${st.branches.length > 1 ? `<label class="wb-branch">${ic('branch')}<select id="websiteBranchSelect" aria-label="Branche">${st.branches.map(item => `<option ${item.name === branch() ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label>` : `<span class="wb-pill">${ic('branch')}${esc(branch())}</span>`}
      <span class="wb-pill" data-tone="${state}">${esc(st.pages ? ({built: 'En ligne', building: 'Publication…', errored: 'Erreur'})[st.pages.status] || '—' : 'Pages ?')}</span>
      <button type="button" class="wb-btn wb-icon" data-act="refresh" title="Actualiser" aria-label="Actualiser" ${st.busy ? 'disabled' : ''}>${ic('refresh')}</button>
      ${readOnly() ? `<button type="button" class="wb-btn wb-primary" data-act="connect">${ic('plug')}Ajouter le jeton</button>` : `<button type="button" class="wb-btn" data-act="connect">${ic('plug')}Connexion</button><button type="button" class="wb-btn wb-danger" data-act="disconnect">Déconnecter</button>`}</div></header>
      <div class="wb-body"><nav class="wb-rail" aria-label="Sections du site">${TABS.map(([id, label, icon]) => `<button type="button" data-tab="${id}" aria-current="${st.tab === id}">${ic(icon)}<span>${label}</span></button>`).join('')}</nav>
      <main class="wb-main" id="websiteMain" data-tab="${st.tab}">${readOnly() ? `<p class="wb-banner">${ic('plug')}Lecture seule (dépôt public). <a href="${esc(tokenLink())}" target="_blank" rel="noopener noreferrer">Crée un jeton</a> puis ajoute-le pour publier, éditer et envoyer des fichiers.</p>` : ''}
      ${st.status ? `<p class="wb-ok" role="status">${esc(st.status)}</p>` : ''}${st.failure ? `<p class="wb-error" role="alert">${esc(st.failure)}</p>` : ''}${st.busy ? '<div class="wb-progress" aria-hidden="true"></div>' : ''}${main}</main></div></div>`;
  }

  // ---------- painting ----------
  function paint() {
    const root = $('#websiteRoot');
    if (!root) return;
    const main = $('#websiteMain'), top = main?.scrollTop || 0;
    const editor = $('#websiteEditor'), focus = document.activeElement === editor ? {start: editor.selectionStart, end: editor.selectionEnd, top: editor.scrollTop, left: editor.scrollLeft} : null;
    const tree = $('.wb-treewrap'), treeTop = tree?.scrollTop || 0;
    root.innerHTML = html();
    const nextMain = $('#websiteMain');
    if (nextMain && nextMain.dataset.tab === st.tab) nextMain.scrollTop = top;
    const nextTree = $('.wb-treewrap');
    if (nextTree) nextTree.scrollTop = treeTop;
    const next = $('#websiteEditor');
    if (next && focus) { next.focus({preventScroll: true}); next.setSelectionRange(focus.start, focus.end); next.scrollTop = focus.top; next.scrollLeft = focus.left; syncScroll(next); }
    if (st.filter) applyFilter();
  }
  function paintChrome() {
    const file = activeFile();
    for (const dot of document.querySelectorAll('[data-dot]')) dot.hidden = !dirty(st.open.find(item => item.path === dot.dataset.dot));
    const bar = $('#websiteCommitBar'), lines = $('#websiteLines'), diffButton = document.querySelector('[data-act=diff]');
    if (diffButton && file) diffButton.hidden = !dirty(file);
    if (bar && file) bar.hidden = !dirty(file);
    if (lines && file) lines.textContent = counter(file);
  }
  function syncScroll(textarea) {
    const hl = $('#websiteHl'), gutterNode = $('#websiteGutter');
    if (hl) { hl.scrollTop = textarea.scrollTop; hl.scrollLeft = textarea.scrollLeft; }
    if (gutterNode) gutterNode.scrollTop = textarea.scrollTop;
  }
  function applyFilter() {
    const rows = [...document.querySelectorAll('.wb-tree li[data-name]')];
    if (!st.filter) { for (const row of rows) row.hidden = false; return; }
    for (const row of rows) row.hidden = !row.dataset.name.includes(st.filter);
    for (const row of rows.filter(item => !item.hidden)) {
      let parent = row.parentElement.closest('li[data-name]');
      while (parent) { parent.hidden = false; parent = parent.parentElement.closest('li[data-name]'); }
    }
  }

  // ---------- events ----------
  function bind(root) {
    root.addEventListener('click', async event => {
      const target = event.target.closest('button');
      if (!target) return;
      if (target.dataset.tab) { st.tab = target.dataset.tab; st.status = ''; st.failure = ''; paint(); return; }
      if (target.dataset.node) { target.dataset.type === 'dir' ? toggleDir(target.dataset.node) : openFile(target.dataset.node); return; }
      if (target.dataset.ftab) { st.active = target.dataset.ftab; st.diff = false; paint(); return; }
      if (target.dataset.close) { closeFile(target.dataset.close); return; }
      if (target.dataset.commit) { showCommit(target.dataset.commit); return; }
      const act = target.dataset.act;
      if (act === 'refresh') loadCore();
      else if (act === 'publish') publish();
      else if (act === 'revert') revertLast();
      else if (act === 'save') saveFile();
      else if (act === 'delete') deleteFile();
      else if (act === 'diff') { st.diff = !st.diff; paint(); }
      else if (act === 'new') { st.creating = true; paint(); $('#websiteNewPath')?.focus(); }
      else if (act === 'cancel-new') { st.creating = false; paint(); }
      else if (act === 'upload') $('#websiteUpload')?.click();
      else if (act === 'connect') { st.setup = true; st.failure = ''; paint(); }
      else if (act === 'cancel-setup') { st.setup = false; st.failure = ''; paint(); }
      else if (act === 'disconnect') {
        if (!await appConfirm('Déconnecter ce site de WolfGuard ? Le jeton enregistré est supprimé ; ton dépôt n’est pas modifié.', {title: 'Déconnecter le site', confirmLabel: 'Déconnecter', danger: true})) return;
        await put('settings', {key: KEY, value: null});
        st.token = ''; st.config = {repo: DEFAULT_REPO, branch: '', readOnly: true}; st.branch = ''; st.tree.clear(); st.open = []; st.active = ''; st.status = ''; st.failure = '';
        await loadCore();
      }
    });
    root.addEventListener('input', event => {
      const id = event.target.id;
      if (id === 'websiteEditor') {
        const file = activeFile();
        if (!file) return;
        file.draft = event.target.value;
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          const hl = $('#websiteHl'), gutterNode = $('#websiteGutter');
          if (hl) hl.innerHTML = highlight(file.draft, LANGS[ext(file.path)]);
          if (gutterNode) gutterNode.textContent = gutter(file.draft);
          syncScroll(event.target);
        });
        paintChrome();
      } else if (id === 'websiteMessage') { const file = activeFile(); if (file) file.message = event.target.value; }
      else if (id === 'websiteFilter') { st.filter = event.target.value.trim().toLowerCase(); applyFilter(); }
      else if (id === 'websiteCommitSearch') { st.commitQuery = event.target.value; const caret = event.target.selectionStart; paint(); const box = $('#websiteCommitSearch'); box?.focus(); box?.setSelectionRange(caret, caret); }
    });
    root.addEventListener('change', event => {
      if (event.target.id === 'websiteBranchSelect') switchBranch(event.target.value);
      else if (event.target.id === 'websiteUpload') { uploadFiles([...event.target.files]); event.target.value = ''; }
    });
    root.addEventListener('scroll', event => { if (event.target.id === 'websiteEditor') syncScroll(event.target); }, true);
    root.addEventListener('keydown', event => {
      if (event.target.id === 'websiteEditor' && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); if (!st.busy) saveFile(); }
      if (event.key === 'Escape' && st.creating) { st.creating = false; paint(); }
    });
    root.addEventListener('submit', event => {
      event.preventDefault();
      if (event.target.id === 'websiteForm') saveConnection(event);
      else if (event.target.id === 'websiteNewForm') {
        const path = $('#websiteNewPath').value.trim().replace(/^\/+/, '');
        if (!path || /\.\.|\/\/|\/$/.test(path)) { st.failure = 'Indique un chemin valide, par exemple dossier/page.html.'; paint(); return; }
        if (!st.open.some(file => file.path === path)) st.open.push({path, sha: '', size: 0, kind: 'text', original: '', draft: '', message: '', readonly: false});
        st.active = path; st.creating = false; st.diff = false; st.failure = ''; paint(); $('#websiteEditor')?.focus();
      }
    });
    root.addEventListener('dragover', event => { if (!readOnly() && event.target.closest('#websiteDrop') && event.dataTransfer?.types.includes('Files')) { event.preventDefault(); $('#websiteDrop').dataset.drag = 'true'; } });
    root.addEventListener('dragleave', event => { if (event.target.closest('#websiteDrop') && !event.relatedTarget?.closest?.('#websiteDrop')) delete $('#websiteDrop').dataset.drag; });
    root.addEventListener('drop', event => {
      const zone = event.target.closest('#websiteDrop');
      if (!zone || readOnly()) return;
      event.preventDefault(); delete zone.dataset.drag;
      uploadFiles([...event.dataTransfer.files]);
    });
  }

  async function render() {
    controller?.abort(); clearTimeout(pollTimer); controller = new AbortController(); const mine = ++session;
    st = fresh();
    $('#content').innerHTML = '<div class="website-workspace"><div id="websiteRoot" class="website-root" aria-busy="true"></div></div>';
    bind($('#websiteRoot'));
    try { st.config = await loadConfig(); } catch { st.config = null; }
    if (mine !== session || !live()) return;
    $('#websiteRoot').removeAttribute('aria-busy');
    if (!st.config) { paint(); return; }
    await loadCore();
  }
  function reset() { controller?.abort(); controller = null; clearTimeout(pollTimer); if (st) st.token = ''; }
  window.addEventListener('beforeunload', event => { if (st && anyDirty()) { event.preventDefault(); event.returnValue = ''; } });
  return {render, reset};
})();
