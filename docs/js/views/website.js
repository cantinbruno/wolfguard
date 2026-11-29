'use strict';

// "Site web": manage the website hosted in a GitHub repository (GitHub Pages).
// The GitHub token is encrypted with the vault key and never leaves this browser except toward api.github.com.
const websiteWorkspace = (() => {
  const API = 'https://api.github.com';
  const KEY = 'website.config';
  const DEFAULT_REPO = 'cantinbruno/wavetools';
  const TEXT_LIMIT = 1024 * 1024;
  let controller = null, session = 0;
  let pollTimer = null, builds = [], filesFilter = '';
  let config = null, token = '', info = null, pages = null, commits = [], path = '', listing = [], file = null, status = '', failure = '', busy = false;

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
  const ICONS = {html: '🌐', htm: '🌐', css: '🎨', js: '⚙️', mjs: '⚙️', json: '🧾', md: '📝', txt: '📝', png: '🖼️', jpg: '🖼️', jpeg: '🖼️', gif: '🖼️', svg: '🖼️', webp: '🖼️', ico: '🖼️'};
  const fileIcon = item => item.type === 'dir' ? '📁' : ICONS[item.name.split('.').pop().toLowerCase()] || '📄';
  const bytesToBase64 = text => {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    return btoa(binary);
  };
  const base64ToText = value => new TextDecoder('utf-8', {fatal: true}).decode(Uint8Array.from(atob(value.replace(/\s/g, '')), char => char.charCodeAt(0)));
  const parseRepo = value => {
    const match = /^(?:https?:\/\/github\.com\/)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(String(value || '').trim());
    return match ? match[1] + '/' + match[2] : null;
  };
  const explain = (code, message) => code === 401 ? 'Jeton refusé ou expiré. Crée-en un nouveau.'
    : code === 403 ? 'Accès refusé : vérifie les droits du jeton (contenu et Pages en écriture) ou attends un peu (limite GitHub).'
    : code === 404 ? 'Introuvable : vérifie le nom du dépôt, la branche et que le jeton a accès à ce dépôt.'
    : code === 409 || code === 422 ? 'GitHub refuse ce changement : ' + (message || 'conflit.') + ' Actualise puis réessaie.'
    : 'GitHub : ' + (message || 'erreur ' + code);

  async function api(route, {method = 'GET', body} = {}) {
    let response;
    try {
      response = await fetch(API + route, {
        method,
        signal: controller?.signal,
        headers: {Accept: 'application/vnd.github+json', ...(token ? {Authorization: 'Bearer ' + token} : {}), 'X-GitHub-Api-Version': '2022-11-28', ...(body ? {'Content-Type': 'application/json'} : {})},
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

  async function loadConfig() {
    const record = await get('settings', KEY);
    const value = record?.value;
    // Without a saved token the section is already connected to the public repository, in read-only mode.
    if (!value?.repo || !value.tokenEnc) { token = ''; return {repo: DEFAULT_REPO, branch: '', readOnly: true}; }
    token = await decSecret(value.tokenEnc);
    return {repo: value.repo, branch: value.branch || ''};
  }

  const readOnly = () => !!config?.readOnly;
  const branch = () => config.branch || info?.default_branch || 'main';
  const repoRoute = () => '/repos/' + config.repo;
  const live = () => !!$('#websiteRoot');
  function paint() { if (live()) $('#websiteRoot').innerHTML = html(); }
  function setStatus(message, error = false) { status = error ? '' : message; failure = error ? message : ''; paint(); }

  // GitHub pre-fills the token form from the address: owner, rights and one-year lifetime are already set.
  const tokenLink = () => 'https://github.com/settings/personal-access-tokens/new?name=' + encodeURIComponent('WolfGuard Site web') + '&description=' + encodeURIComponent('Gestion du site depuis WolfGuard') + '&target_name=' + encodeURIComponent((config?.repo || DEFAULT_REPO).split('/')[0]) + '&expires_in=365&contents=write&pages=write&metadata=read';

  function setupHTML() {
    return '<section class="website-card website-setup"><h3>Connecter ton site</h3>'
      + '<p>Indique le dépôt GitHub qui contient ton site et un jeton d’accès. Le jeton est chiffré avec ton coffre et envoyé uniquement à GitHub.</p>'
      + '<p><a class="website-linkbtn website-primary" href="' + esc(tokenLink()) + '" target="_blank" rel="noopener noreferrer">1. Créer le jeton sur GitHub (déjà préparé)</a></p><p class="website-muted">Sur la page GitHub, choisis « Only select repositories » et coche seulement ton dépôt, puis « Generate token » et copie-le ci-dessous.</p>'
      + '<form id="websiteForm" autocomplete="off"><label>Dépôt<input id="websiteRepo" required placeholder="proprietaire/depot ou https://github.com/proprietaire/depot" value="' + esc(config?.repo || DEFAULT_REPO) + '"></label>'
      + '<label>Branche publiée <small>(laisser vide pour la branche par défaut)</small><input id="websiteBranch" placeholder="main" value="' + esc(config?.branch || '') + '"></label>'
      + '<label>Jeton GitHub<input id="websiteToken" type="password" required spellcheck="false" placeholder="github_pat_…"></label>'
      + '<details class="website-help"><summary>Comment créer le jeton (gratuit)</summary><ol><li>GitHub → Settings → Developer settings → Fine-grained tokens → Generate new token.</li><li>Repository access : seulement le dépôt de ton site.</li><li>Permissions : Contents = Read and write, Pages = Read and write, Metadata = Read.</li><li>Copie le jeton ici. Tu pourras le révoquer sur GitHub à tout moment.</li></ol></details>'
      + '<p class="website-error" role="alert">' + esc(failure) + '</p><div class="website-actions"><button type="submit" class="website-primary" ' + (busy ? 'disabled' : '') + '>Enregistrer et tester</button>' + (config ? '<button type="button" id="websiteCancelSetup">Annuler</button>' : '') + '</div></form></section>';
  }

  const STATES = {built: 'Réussie', errored: 'Échec', building: 'En cours'};
  function heroHTML() {
    const state = pages?.status, tone = state === 'built' ? 'good' : state === 'errored' ? 'bad' : 'warn';
    const title = !pages ? 'GitHub Pages non lisible' : state === 'built' ? 'Site en ligne' : state === 'building' ? 'Publication en cours…' : state === 'errored' ? 'Erreur de publication' : 'État inconnu';
    const url = pages?.html_url || info?.homepage || '';
    const last = commits[0], lastBuild = builds[0];
    const tiles = [
      ['Dernier commit', last ? ago(last.commit.author?.date) : '—', last ? last.commit.message.split('\n')[0] : ''],
      ['Dernière publication', lastBuild ? STATES[lastBuild.status] || lastBuild.status : pages?.updated_at ? ago(pages.updated_at) : '—', lastBuild ? ago(lastBuild.updated_at || lastBuild.created_at) + (lastBuild.duration ? ' · ' + Math.round(lastBuild.duration / 1000) + ' s' : '') : ''],
      ['Domaine', pages?.cname || (pages ? 'Adresse GitHub Pages' : '—'), pages ? (pages.https_enforced ? 'HTTPS obligatoire' : 'HTTPS non imposé') : ''],
      ['Dépôt', info ? (info.private ? 'Privé' : 'Public') : '—', info ? Math.ceil(info.size / 1024) + ' Mo · branche ' + branch() : '']
    ];
    return '<section class="website-hero" data-tone="' + tone + '"><span class="website-hero-icon" aria-hidden="true">' + workspaceSectionIcon('website') + '</span><div class="website-hero-copy"><span class="website-eyebrow">' + esc(config.repo) + ' · ' + esc(branch()) + '</span><h3>' + esc(title) + '</h3>' + (url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(url) + '</a>' : '<p>Active GitHub Pages dans le dépôt, ou ajoute un jeton pour lire son état.</p>') + '</div><div class="website-hero-actions">' + (url ? '<a class="website-linkbtn website-primary" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">Ouvrir le site</a>' : '') + (info?.html_url ? '<a class="website-linkbtn" href="' + esc(info.html_url) + '" target="_blank" rel="noopener noreferrer">Ouvrir le dépôt</a>' : '') + '</div></section>'
      + '<div class="website-tiles">' + tiles.map(([name, value, detail]) => '<div class="website-tile"><small>' + esc(name) + '</small><strong>' + esc(value) + '</strong>' + (detail ? '<span title="' + esc(detail) + '">' + esc(detail) + '</span>' : '') + '</div>').join('') + '</div>';
  }

  function buildsHTML() {
    return '<section class="website-card"><header><h3>Publications</h3></header>' + (builds.length ? '<ol class="website-commits">' + builds.map(item => '<li><div><strong>' + esc(STATES[item.status] || item.status) + '</strong><small>' + esc(date(item.created_at)) + (item.duration ? ' · ' + Math.round(item.duration / 1000) + ' s' : '') + (item.error?.message ? ' · ' + esc(item.error.message) : '') + '</small></div><code>' + esc((item.commit || '').slice(0, 7)) + '</code></li>').join('') + '</ol>' : '<p class="website-muted">Aucune publication lisible' + (readOnly() ? ' sans jeton' : '') + '.</p>') + '</section>';
  }

  function siteHTML() {
    const url = pages?.html_url || info?.homepage || '';
    const build = pages?.status ? ({built: 'Publié', building: 'Publication en cours', errored: 'Erreur de publication'})[pages.status] || pages.status : pages ? 'État inconnu' : 'GitHub Pages non activé';
    const tone = pages?.status === 'built' ? 'good' : pages?.status === 'errored' ? 'bad' : 'warn';
    const certificate = pages?.https_certificate;
    return '<section class="website-card"><header><h3>État du site</h3><span class="website-badge" data-tone="' + tone + '">' + esc(build) + '</span></header>'
      + '<dl><div><dt>Adresse</dt><dd>' + (url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(url) + '</a>' : '—') + '</dd></div>'
      + '<div><dt>Nom de domaine</dt><dd>' + esc(pages?.cname || 'Aucun domaine personnalisé') + '</dd></div>'
      + '<div><dt>HTTPS</dt><dd>' + esc(pages ? (pages.https_enforced ? 'Obligatoire' : 'Non imposé') + (certificate ? ' · certificat ' + (({approved: 'valide', issued: 'émis', pending: 'en attente'})[certificate.state] || certificate.state) + (certificate.expires_at ? ' jusqu’au ' + new Date(certificate.expires_at).toLocaleDateString('fr-FR') : '') : '') : '—') + '</dd></div>'
      + '<div><dt>Dépôt</dt><dd><a href="' + esc(info?.html_url || '#') + '" target="_blank" rel="noopener noreferrer">' + esc(config.repo) + '</a> · branche ' + esc(branch()) + '</dd></div>'
      + '<div><dt>Dernière publication</dt><dd>' + esc(pages?.updated_at ? date(pages.updated_at) : '—') + '</dd></div></dl>'
      + '<div class="website-actions"><button type="button" class="website-primary" id="websitePublish" ' + (busy || !pages || readOnly() ? 'disabled' : '') + '>Publier maintenant</button><button type="button" id="websiteRefresh" ' + (busy ? 'disabled' : '') + '>Actualiser</button></div></section>';
  }

  function commitsHTML() {
    return '<section class="website-card"><header><h3>Derniers commits</h3>' + (commits.length && !readOnly() ? '<button type="button" class="website-danger" id="websiteRevert" ' + (busy ? 'disabled' : '') + ' title="Crée un nouveau commit qui rétablit l’état précédent">Annuler le dernier commit</button>' : '') + '</header>'
      + (commits.length ? '<ol class="website-commits">' + commits.map(commit => '<li><div><strong>' + esc(commit.commit.message.split('\n')[0]) + '</strong><small>' + esc(commit.commit.author?.name || '') + ' · <time title="' + esc(date(commit.commit.author?.date)) + '">' + esc(ago(commit.commit.author?.date)) + '</time></small></div><a href="' + esc(commit.html_url) + '" target="_blank" rel="noopener noreferrer"><code>' + esc(commit.sha.slice(0, 7)) + '</code></a></li>').join('') + '</ol>' : '<p class="website-muted">Aucun commit.</p>') + '</section>';
  }

  const editorInfo = (text, dirty) => text.split('\n').length + ' lignes · ' + text.length + ' caractères' + (dirty ? ' · modifications non enregistrées' : '');
  const isDirty = () => !!file && typeof file === 'object' && !!$('#websiteEditor') && $('#websiteEditor').value !== file.content;

  function filesHTML() {
    const crumbs = ['Racine', ...path.split('/').filter(Boolean)];
    const bar = '<nav class="website-crumbs" aria-label="Chemin">' + crumbs.map((name, index) => '<button type="button" data-website-dir="' + esc(index === 0 ? '' : crumbs.slice(1, index + 1).join('/')) + '">' + esc(name) + '</button>').join('<span aria-hidden="true">/</span>') + '</nav>';
    if (file) {
      return '<section class="website-card website-wide"><header><h3>' + esc(file.path || 'Nouveau fichier') + '</h3><span id="websiteEditorInfo" class="website-muted">' + esc(editorInfo(file.content, false)) + '</span><button type="button" id="websiteCloseFile">Fermer</button></header>'
        + (file.path ? '' : '<label>Chemin du nouveau fichier<input id="websiteFilePath" placeholder="dossier/page.html" value="' + esc(path ? path + '/' : '') + '"></label>')
        + '<textarea id="websiteEditor" spellcheck="false" ' + (readOnly() ? 'readonly ' : '') + 'aria-label="Contenu du fichier">' + esc(file.content) + '</textarea>'
        + '<label>Message du commit<input id="websiteMessage" maxlength="200" placeholder="Décris la modification" value="' + esc(file.path ? 'Modifie ' + file.path : '') + '"></label>'
        + (readOnly() ? '<p class="website-muted">Lecture seule : ajoute un jeton pour modifier ce fichier.</p>' : '<div class="website-actions"><button type="button" class="website-primary" id="websiteSaveFile" ' + (busy ? 'disabled' : '') + '>Enregistrer (commit sur ' + esc(branch()) + ')</button></div>') + '</section>';
    }
    return '<section class="website-card website-wide"><header><h3>Fichiers du site</h3>' + (readOnly() ? '' : '<button type="button" id="websiteNewFile">Nouveau fichier</button>') + '</header>' + bar + '<input id="websiteFilter" class="website-filter" type="search" placeholder="Filtrer les fichiers…" aria-label="Filtrer les fichiers" value="' + esc(filesFilter) + '">'
      + (listing.length ? '<ul class="website-files">' + listing.map(item => '<li data-website-name="' + esc(item.name.toLowerCase()) + '"><button type="button" data-website-open="' + esc(item.path) + '" data-website-type="' + item.type + '"><span aria-hidden="true">' + fileIcon(item) + '</span><strong>' + esc(item.name) + '</strong>' + (item.type === 'file' ? '<small>' + Math.ceil(item.size / 1024) + ' Ko</small>' : '') + '</button></li>').join('') + '</ul>' : '<p class="website-muted">Dossier vide.</p>') + '</section>';
  }

  function html() {
    if (!config || file === 'setup') return setupHTML();
    return '<header class="website-head"><div><span class="website-eyebrow">SITE WEB</span><h2>' + esc(config.repo) + '</h2></div><div class="website-actions">' + (readOnly() ? '<button type="button" class="website-primary" id="websiteEditConnection">Ajouter le jeton</button>' : '<button type="button" id="websiteEditConnection">Connexion</button><button type="button" class="website-danger" id="websiteDisconnect">Déconnecter</button>') + '</div></header>'
      + (readOnly() ? '<p class="website-muted">Connecté en lecture seule (dépôt public). Ajoute un jeton GitHub pour publier, annuler un commit et modifier les fichiers. <a href="' + esc(tokenLink()) + '" target="_blank" rel="noopener noreferrer">Créer le jeton (préparé)</a></p>' : '')
      + '<p class="website-status" role="status">' + esc(status) + '</p><p class="website-error" role="alert">' + esc(failure) + '</p>'
      + heroHTML()
      + '<div class="website-grid">' + siteHTML() + commitsHTML() + buildsHTML() + filesHTML() + '</div>';
  }

  async function refreshAll(quiet = false) {
    clearTimeout(pollTimer);
    if (!quiet) { busy = true; failure = ''; paint(); }
    try {
      info = await api(repoRoute());
      const [pageResult, commitResult, listResult, buildResult] = await Promise.allSettled([
        api(repoRoute() + '/pages'),
        api(repoRoute() + '/commits?per_page=12&sha=' + encodeURIComponent(branch())),
        api(repoRoute() + '/contents/' + path.split('/').filter(Boolean).map(encodeURIComponent).join('/') + '?ref=' + encodeURIComponent(branch())),
        api(repoRoute() + '/pages/builds?per_page=6')
      ]);
      builds = buildResult.status === 'fulfilled' && Array.isArray(buildResult.value) ? buildResult.value : [];
      pages = pageResult.status === 'fulfilled' ? pageResult.value : null;
      commits = commitResult.status === 'fulfilled' ? commitResult.value : [];
      listing = listResult.status === 'fulfilled' && Array.isArray(listResult.value) ? listResult.value.sort((a, b) => (a.type === 'dir' ? 0 : 1) - (b.type === 'dir' ? 0 : 1) || a.name.localeCompare(b.name)) : [];
      const rejected = [commitResult, listResult].find(result => result.status === 'rejected');
      if (rejected && rejected.reason.name !== 'AbortError') failure = rejected.reason.message;
    } catch (error) {
      if (error.name !== 'AbortError') failure = error.message;
    } finally {
      busy = false;
      if (!(quiet && isDirty())) paint();
      // While GitHub is publishing, check again every 15 seconds.
      if (live() && pages?.status === 'building') pollTimer = setTimeout(() => { if (live() && !busy) refreshAll(true); }, 15000);
    }
  }

  async function openPath(target, type) {
    if (busy) return;
    if (type === 'dir') { path = target; file = null; await refreshAll(); return; }
    busy = true; failure = ''; paint();
    try {
      const data = await api(repoRoute() + '/contents/' + target.split('/').map(encodeURIComponent).join('/') + '?ref=' + encodeURIComponent(branch()));
      if (data.size > TEXT_LIMIT || data.encoding !== 'base64') throw new Error('Ce fichier est trop volumineux ou n’est pas un texte : modifie-le directement dans Git.');
      let content;
      try { content = base64ToText(data.content); } catch { throw new Error('Ce fichier n’est pas un texte modifiable ici.'); }
      file = {path: data.path, sha: data.sha, content};
    } catch (error) { if (error.name !== 'AbortError') failure = error.message; }
    finally { busy = false; paint(); }
  }

  async function saveFile() {
    if (readOnly()) return;
    const content = $('#websiteEditor').value, message = $('#websiteMessage').value.trim();
    const target = file.path || $('#websiteFilePath').value.trim().replace(/^\/+/, '');
    if (!target || /\.\.|\/\//.test(target)) { setStatus('Indique un chemin valide.', true); return; }
    if (!message) { setStatus('Écris un message de commit.', true); return; }
    if (!await appConfirm('Enregistrer « ' + target + ' » sur la branche ' + branch() + ' ? Le site sera republié par GitHub.', {title: 'Créer un commit', confirmLabel: 'Enregistrer'})) return;
    busy = true; failure = ''; paint();
    try {
      await api(repoRoute() + '/contents/' + target.split('/').map(encodeURIComponent).join('/'), {method: 'PUT', body: {message, content: bytesToBase64(content), branch: branch(), ...(file.sha ? {sha: file.sha} : {})}});
      file = null; status = 'Commit créé. GitHub republie le site.';
    } catch (error) { if (error.name !== 'AbortError') failure = error.message; busy = false; paint(); return; }
    await refreshAll();
  }

  async function publish() {
    if (readOnly()) return;
    if (!await appConfirm('Lancer une nouvelle publication du site maintenant ?', {title: 'Publier le site', confirmLabel: 'Publier'})) return;
    busy = true; failure = ''; paint();
    try { await api(repoRoute() + '/pages/builds', {method: 'POST'}); status = 'Publication demandée. Actualise dans une minute.'; }
    catch (error) { if (error.name !== 'AbortError') failure = error.message; }
    busy = false; await refreshAll();
  }

  async function revertLast() {
    if (readOnly()) return;
    const head = commits[0];
    if (!head) return;
    if (!await appConfirm('Annuler le commit « ' + head.commit.message.split('\n')[0] + ' » ? Un nouveau commit rétablira l’état précédent ; l’historique est conservé.', {title: 'Annuler le dernier commit', confirmLabel: 'Annuler le commit', danger: true})) return;
    busy = true; failure = ''; paint();
    try {
      const latest = await api(repoRoute() + '/commits/' + encodeURIComponent(branch()));
      if (latest.sha !== head.sha) throw new Error('Le dépôt a changé entre-temps. Actualise.');
      if (latest.parents.length !== 1) throw new Error('Ce commit est une fusion : annule-le directement dans Git.');
      const parent = await api(repoRoute() + '/git/commits/' + latest.parents[0].sha);
      const created = await api(repoRoute() + '/git/commits', {method: 'POST', body: {message: 'Annule : ' + latest.commit.message.split('\n')[0], tree: parent.tree.sha, parents: [latest.sha]}});
      await api(repoRoute() + '/git/refs/heads/' + branch().split('/').map(encodeURIComponent).join('/'), {method: 'PATCH', body: {sha: created.sha}});
      status = 'Dernier commit annulé. GitHub republie le site.';
    } catch (error) { if (error.name !== 'AbortError') failure = error.message; }
    busy = false; await refreshAll();
  }

  async function saveConnection(event) {
    event.preventDefault();
    const repo = parseRepo($('#websiteRepo').value), candidate = $('#websiteToken').value.trim();
    if (!repo) { failure = 'Dépôt invalide : écris proprietaire/depot.'; paint(); return; }
    busy = true; failure = ''; paint();
    const previous = {config, token};
    config = {repo, branch: $('#websiteBranch')?.value.trim() || ''}; token = candidate;
    try {
      await api('/repos/' + repo);
      await put('settings', {key: KEY, value: {repo, branch: config.branch, tokenEnc: await encSecret(candidate)}});
      file = null; path = ''; status = 'Connexion enregistrée.';
      await refreshAll();
    } catch (error) {
      config = previous.config; token = previous.token; failure = error.message; busy = false; paint();
    }
  }

  function bind(root) {
    root.addEventListener('input', event => {
      if (event.target.id === 'websiteFilter') {
        filesFilter = event.target.value.trim().toLowerCase();
        for (const row of root.querySelectorAll('[data-website-name]')) row.hidden = !!filesFilter && !row.dataset.websiteName.includes(filesFilter);
      } else if (event.target.id === 'websiteEditor' && file && typeof file === 'object') {
        const info = $('#websiteEditorInfo');
        if (info) info.textContent = editorInfo(event.target.value, event.target.value !== file.content);
      }
    });
    root.addEventListener('keydown', event => {
      if (event.target.id === 'websiteEditor' && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); if (!readOnly() && !busy) saveFile(); }
    });
    root.addEventListener('submit', event => { if (event.target.id === 'websiteForm') saveConnection(event); });
    root.addEventListener('click', async event => {
      const target = event.target.closest('button');
      if (!target) return;
      if (target.dataset.websiteDir !== undefined) { path = target.dataset.websiteDir; file = null; refreshAll(); return; }
      if (target.dataset.websiteOpen) { openPath(target.dataset.websiteOpen, target.dataset.websiteType); return; }
      const id = target.id;
      if (id === 'websiteRefresh') refreshAll();
      else if (id === 'websitePublish') publish();
      else if (id === 'websiteRevert') revertLast();
      else if (id === 'websiteSaveFile') saveFile();
      else if (id === 'websiteCloseFile') {
        if (isDirty() && !await appConfirm('Fermer ce fichier sans enregistrer tes modifications ?', {title: 'Modifications en cours', confirmLabel: 'Fermer sans enregistrer', danger: true})) return;
        file = null; paint();
      }
      else if (id === 'websiteNewFile') { file = {path: '', sha: '', content: ''}; paint(); }
      else if (id === 'websiteEditConnection') { file = 'setup'; failure = ''; paint(); }
      else if (id === 'websiteCancelSetup') { file = null; failure = ''; paint(); }
      else if (id === 'websiteDisconnect') {
        if (!await appConfirm('Déconnecter ce site de WolfGuard ? Le jeton enregistré est supprimé ; ton dépôt n’est pas modifié.', {title: 'Déconnecter le site', confirmLabel: 'Déconnecter', danger: true})) return;
        await put('settings', {key: KEY, value: null});
        token = ''; config = {repo: DEFAULT_REPO, branch: '', readOnly: true}; info = null; pages = null; commits = []; listing = []; file = null; path = ''; status = ''; failure = ''; await refreshAll();
      }
    });
  }

  async function render() {
    controller?.abort(); clearTimeout(pollTimer); controller = new AbortController(); const mine = ++session;
    filesFilter = ''; builds = [];
    $('#content').innerHTML = '<div class="website-workspace"><div id="websiteRoot" class="website-root" aria-busy="true"></div></div>';
    bind($('#websiteRoot'));
    file = null; status = ''; failure = ''; path = '';
    try { config = await loadConfig(); } catch { config = null; }
    if (mine !== session || !live()) return;
    $('#websiteRoot').removeAttribute('aria-busy');
    if (!config) { paint(); return; }
    await refreshAll();
  }
  function reset() { controller?.abort(); controller = null; token = ''; clearTimeout(pollTimer); }
  return {render, reset};
})();
