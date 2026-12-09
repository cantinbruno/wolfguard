// Section GitHub: the owner's repositories (state, open tickets, last workflow run) and a re-run of failed jobs.
// GITHUB_TOKEN is a Worker secret (fine-grained token created by the owner: Metadata, Issues, Pull requests, Actions); only administrators reach this.
import { logEvent } from './journal.mjs';

const API = 'https://api.github.com';
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
// Free Workers allow 50 outgoing requests per call: one list plus one run read per repository.
// shortcut: the 40 most recently pushed repositories, upgrade to paging if the account grows past that.
const MAX_REPOS = 40;

export const githubConfigured = env => !!env.GITHUB_TOKEN;

export async function githubRequest(env, method, path, fetcher = fetch) {
  const response = await fetcher(API + path, {
    method,
    signal: AbortSignal.timeout(15000),
    headers: { authorization: 'Bearer ' + env.GITHUB_TOKEN, accept: 'application/vnd.github+json', 'user-agent': 'wolfguard', 'x-github-api-version': '2022-11-28' }
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch {}
  if (!response.ok) throw Object.assign(new Error('GitHub : ' + String(data?.message || response.status).slice(0, 200)), { github: response.status });
  return data;
}

async function overview(env, fetcher) {
  const [me, list] = await Promise.all([
    githubRequest(env, 'GET', '/user', fetcher),
    githubRequest(env, 'GET', '/user/repos?affiliation=owner&sort=pushed&per_page=' + MAX_REPOS, fetcher)
  ]);
  const repos = await Promise.all(list.map(async repo => {
    const run = repo.archived ? null : await githubRequest(env, 'GET', '/repos/' + repo.full_name + '/actions/runs?per_page=1', fetcher).then(data => data.workflow_runs?.[0] || null).catch(() => null);
    return {
      name: repo.name, url: repo.html_url, private: !!repo.private, archived: !!repo.archived, pushedAt: repo.pushed_at,
      // GitHub counts pull requests in open_issues_count.
      openTickets: repo.open_issues_count || 0, pages: !!repo.has_pages,
      run: run && { id: run.id, name: String(run.name || '').slice(0, 80), status: run.status, conclusion: run.conclusion, url: run.html_url, at: run.updated_at }
    };
  }));
  return { configured: true, login: me.login, repos };
}

export async function handleGithubAPI(request, env, now, session, { fail, json, body }, fetcher = fetch) {
  if (!githubConfigured(env)) return json({ configured: false });
  const path = new URL(request.url).pathname;
  try {
    if (path === '/api/github/overview' && request.method === 'GET') return json(await overview(env, fetcher));
    if (path !== '/api/github/rerun' || request.method !== 'POST') fail(404, 'Route inconnue.');
    const data = await body(), id = Number(data.id);
    if (!REPO.test(String(data.repo || '')) || !Number.isSafeInteger(id) || id < 1) fail(400, 'Exécution invalide.');
    // The owner comes from the token, never from the page.
    const me = await githubRequest(env, 'GET', '/user', fetcher);
    await githubRequest(env, 'POST', '/repos/' + me.login + '/' + data.repo + '/actions/runs/' + id + '/rerun-failed-jobs', fetcher);
    await logEvent(env, now, { level: 'warning', kind: 'github-change', details: { by: session.user?.username, repo: data.repo, action: 'relance des jobs en échec', run: id } });
    return json({ ok: true });
  } catch (error) {
    if (error.github) fail(error.github === 403 || error.github === 401 ? 403 : 502, error.message);
    throw error;
  }
}
