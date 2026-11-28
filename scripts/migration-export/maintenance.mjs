// Keep this guard active from the final export until cutover or an explicit
// cancellation. It has no automatic expiry that could silently reopen writes.
export async function migrationMaintenance(request, env) {
  const url = new URL(request.url);
  const headers = {'Cache-Control': 'no-store', 'Retry-After': '900', 'X-Content-Type-Options': 'nosniff'};
  // This Site only serves the API. Never fall through to its old router:
  // encoded paths or unexpected methods must not reach any database handler.
  if (!url.pathname.startsWith('/api/')) return new Response('Not found', {status: 404, headers});
  const origin = request.headers.get('Origin');
  if (['https://wolfguard.wavetools.fr', 'https://cantinbruno.github.io', url.origin].includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers.Vary = 'Origin';
  }
  if (request.method === 'POST' && url.pathname === '/api/agent/poll') {
    // Old installed agents only check GitHub updates after a successful idle
    // poll. Authenticate without updating last_seen or claiming any work so
    // they can still install the cutover release after it is approved.
    const token = /^Agent ([a-f0-9]{64})$/.exec(request.headers.get('Authorization') || '')?.[1];
    if (!token) return Response.json({error: 'Agent non associé.'}, {status: 401, headers});
    try {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
      const hash = [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, '0')).join('');
      const db = env.DB.withSession ? env.DB.withSession('first-primary') : env.DB;
      const agent = await db.prepare('SELECT id FROM scan_agents WHERE token_hash=? AND revoked_at IS NULL AND generation=(SELECT generation FROM vault WHERE id=1)').bind(hash).first();
      if (!agent) return Response.json({error: 'Association expirée ou agent révoqué.'}, {status: 401, headers});
      return Response.json({job: null, remote: null, ai: null, maintenance: true}, {headers});
    } catch { /* Keep writes closed and allow retries if the read failed. */ }
  }
  if (request.method === 'GET' && url.pathname === '/api/status') {
    try {
      const db = env.DB.withSession ? env.DB.withSession('first-primary') : env.DB;
      const vault = await db.prepare('SELECT id FROM vault WHERE id=1').first();
      return Response.json({initialized: !!vault, maintenance: true}, {headers});
    } catch { /* The fallback below remains closed even if D1 is unavailable. */ }
  }
  return Response.json({error: 'Migration en cours. Les écritures et les échanges des agents sont temporairement suspendus.', code: 'MIGRATION_MAINTENANCE'}, {status: 503, headers});
}
