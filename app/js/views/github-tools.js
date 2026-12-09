'use strict';

// Section GitHub: the owner's repositories, their open tickets and last workflow run (administrators, online).
const githubTool = {data: null, error: '', busy: false};
const GITHUB_TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';

function githubRunState(run) {
  if (!run) return ['', 'Aucune exécution'];
  if (run.status !== 'completed') return ['is-run', 'En cours'];
  return run.conclusion === 'success' ? ['is-ok', 'Réussi'] : run.conclusion === 'failure' ? ['is-bad', 'Échec'] : ['is-run', run.conclusion || 'Terminé'];
}

function githubRepoRow(repo) {
  const [css, label] = githubRunState(repo.run);
  return '<li class="github-repo-row"><div class="github-repo-main"><a href="' + esc(repo.url) + '" target="_blank" rel="noopener noreferrer"><strong>' + esc(repo.name) + '</strong></a>' +
    '<span class="github-badge">' + (repo.private ? 'Privé' : 'Public') + '</span>' + (repo.archived ? '<span class="github-badge">Archivé</span>' : '') + (repo.pages ? '<span class="github-badge">Pages</span>' : '') + '</div>' +
    '<span class="github-meta">Dernier envoi ' + (repo.pushedAt ? new Date(repo.pushedAt).toLocaleDateString('fr-FR') : '—') + '</span>' +
    '<span class="github-meta">' + repo.openTickets + ' ticket(s) ou PR ouverts</span>' +
    '<span class="github-run ' + css + '">' + (repo.run ? '<a href="' + esc(repo.run.url) + '" target="_blank" rel="noopener noreferrer">' + esc(label) + '</a>' : esc(label)) + '</span>' +
    (css === 'is-bad' ? '<button type="button" class="settings-btn" data-github-rerun="' + esc(repo.name) + '" data-run="' + repo.run.id + '">Relancer</button>' : '<span></span>') + '</li>';
}

function githubBodyHTML() {
  if (githubTool.error) return '<p class="network-error" role="alert">' + esc(githubTool.error) + '</p>';
  if (!githubTool.data) return skeletonHTML('Lecture de GitHub…', 6);
  const data = githubTool.data;
  if (!data.configured) return '<section class="dns-setup-panel"><h3>Relier WolfGuard à GitHub</h3><ol>' +
    '<li>Ouvre <a href="' + GITHUB_TOKEN_URL + '" target="_blank" rel="noopener noreferrer">la création d’un jeton GitHub</a> (fine-grained), durée au choix, accès « All repositories ».</li>' +
    '<li>Droits : Metadata, Issues, Pull requests et Actions en lecture, Actions en écriture.</li>' +
    '<li>Sur ton PC, lance <code>powershell -ExecutionPolicy Bypass -File C:\\Users\\Cantin\\Desktop\\WolfGuard-github.ps1</code> et colle le jeton.</li>' +
    '<li>Reviens ici : tes dépôts s’affichent.</li></ol></section>';
  const failed = data.repos.filter(repo => repo.run?.conclusion === 'failure').length;
  return '<div class="dns-summary"><section class="dns-summary-card"><span>Compte</span><strong>' + esc(data.login) + '</strong></section>' +
    '<section class="dns-summary-card"><span>Dépôts</span><strong>' + data.repos.length + '</strong></section>' +
    '<section class="dns-summary-card"><span>Dernières exécutions en échec</span><strong class="' + (failed ? 'is-warn' : '') + '">' + failed + '</strong></section></div>' +
    '<section class="dns-records-panel"><h3>Mes dépôts</h3><ul class="dns-records">' + data.repos.map(githubRepoRow).join('') + '</ul></section>';
}

async function githubLoad() {
  githubTool.error = '';
  try { githubTool.data = await WolfGuardCloud.agentRequest('github/overview'); }
  catch (error) { githubTool.error = error.message; }
  paintGithub();
}

function paintGithub() {
  const host = $('#githubBody');
  if (host) host.innerHTML = githubBodyHTML();
}

window.githubWorkspace = {
  async render() {
    const allowed = typeof WolfGuardCloud !== 'undefined' && WolfGuardCloud.hasSession?.() && WolfGuardCloud.isAdmin?.();
    $('#content').innerHTML = '<div class="toolbox-network-workspace"><div id="detailHost"><div class="network-tools-page">' +
      '<header class="network-tool-heading"><span class="toolbox-page-symbol" aria-hidden="true">' + workspaceSectionIcon('github') + '</span><div><h2>Gérer mon GitHub</h2><p>Tes dépôts, leurs tickets ouverts et la dernière exécution automatique. Chaque relance est notée dans le journal.</p></div></header>' +
      '<div id="githubBody">' + (allowed ? '' : '<p class="network-error">Réservé aux administrateurs, avec l’espace en ligne.</p>') + '</div></div></div></div>';
    if (!allowed) return;
    $('#githubBody').onclick = async event => {
      const button = event.target.closest('[data-github-rerun]');
      if (!button || githubTool.busy) return;
      if (!await appConfirm('Relancer les jobs en échec de ' + button.dataset.githubRerun + ' ?', {title: 'Relancer', confirmLabel: 'Relancer'})) return;
      githubTool.busy = true;
      try {
        await WolfGuardCloud.agentRequest('github/rerun', {repo: button.dataset.githubRerun, id: Number(button.dataset.run)});
        appNotify('Relance demandée.');
        await githubLoad();
      } catch (error) { appNotify(error.message, {kind: 'error'}); }
      finally { githubTool.busy = false; }
    };
    paintGithub();
    githubLoad();
  }
};
