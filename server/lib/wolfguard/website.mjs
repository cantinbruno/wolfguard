import { requirePermission } from './permissions.mjs';
import { logEvent } from './journal.mjs';

// Visit counter for the user's own website: no cookie, no address, no user agent. Only the day, the page, the
// referring site and the country are counted. The beacon is accepted only from the origins the owner registered.
const DAY = 86400000;
const day = now => new Date(now).toISOString().slice(0, 10);
const origins = new Set();
const cleanPath = value => {
  const text = String(value ?? '').split(/[?#]/)[0].slice(0, 160);
  return /^\/[\w\-./%~]*$/.test(text) ? text : '/';
};
const referrerHost = (value, own) => {
  try {
    const host = new URL(String(value)).hostname.replace(/^www\./, '').slice(0, 80);
    return host && host !== own.replace(/^www\./, '') ? host : '';
  } catch {
    return '';
  }
};
export async function handleSiteHit(request, env, now) {
  const origin = request.headers.get('Origin') || '';
  const empty = new Response(null, { status: 204 });
  if (request.method !== 'POST' || !/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(origin)) return empty;
  if (!origins.has(origin)) {
    const known = await env.DB.prepare('SELECT 1 FROM site_origins WHERE origin=?').bind(origin).first();
    if (!known) return empty;
    origins.add(origin);
  }
  let data = {};
  try {
    const text = await request.text();
    if (text.length > 600) return empty;
    data = JSON.parse(text);
  } catch {
    return empty;
  }
  const path = cleanPath(data.p),
    ref = referrerHost(data.r, new URL(origin).hostname),
    country = /^[A-Z]{2}$/.test(request.headers.get('CF-IPCountry') || '') ? request.headers.get('CF-IPCountry') : '',
    today = day(now);
  // At most 3 000 distinct combinations a day: a flood of invented paths cannot grow the table without bound.
  await env.DB.prepare(
    `INSERT INTO site_hits(day,path,ref,country,hits)
     SELECT ?,?,?,?,1 FROM (SELECT 1) WHERE (SELECT COUNT(*) FROM site_hits WHERE day=?)<3000
        OR EXISTS(SELECT 1 FROM site_hits WHERE day=? AND path=? AND ref=? AND country=?)
     ON CONFLICT(day,path,ref,country) DO UPDATE SET hits=hits+1`
  )
    .bind(today, path, ref, country, today, today, path, ref, country)
    .run();
  return empty;
}
export async function handleWebsiteAPI(request, env, now, session, { fail, json, body }) {
  const user = session.user,
    path = new URL(request.url).pathname;
  if (!user?.id) fail(403, 'Connecte-toi à ton compte pour gérer le site.');
  if (path === '/api/website/stats' && request.method === 'GET') {
    requirePermission(user, 'website.read', fail, now);
    const days = Math.min(90, Math.max(1, Number(new URL(request.url).searchParams.get('days')) || 30)),
      since = day(now - (days - 1) * DAY);
    await env.DB.prepare('DELETE FROM site_hits WHERE day<?').bind(day(now - 400 * DAY)).run();
    const perDay = (
      await env.DB.prepare('SELECT day, SUM(hits) n FROM site_hits WHERE day>=? GROUP BY day ORDER BY day').bind(since).all()
    ).results;
    const top = async (column, limit, where = '') =>
      (
        await env.DB.prepare(
          `SELECT ${column} name, SUM(hits) n FROM site_hits WHERE day>=? ${where} GROUP BY ${column} ORDER BY n DESC LIMIT ${limit}`
        )
          .bind(since)
          .all()
      ).results.map(row => ({ name: row.name, hits: row.n }));
    const registered = (await env.DB.prepare('SELECT origin FROM site_origins ORDER BY origin').all()).results.map(row => row.origin);
    return json({
      days,
      since,
      total: perDay.reduce((sum, row) => sum + row.n, 0),
      perDay: perDay.map(row => ({ day: row.day, hits: row.n })),
      pages: await top('path', 12),
      referrers: await top('ref', 8, "AND ref<>''"),
      countries: await top('country', 8, "AND country<>''"),
      origins: registered
    });
  }
  if (path === '/api/website/origins' && request.method === 'POST') {
    requirePermission(user, 'website.publish', fail, now);
    const data = await body();
    let origin;
    try {
      const url = new URL(String(data.origin));
      if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw 0;
      origin = url.origin;
    } catch {
      fail(400, 'Adresse du site invalide (https://… attendu).');
    }
    if (data.remove === true) {
      await env.DB.prepare('DELETE FROM site_origins WHERE origin=?').bind(origin).run();
      origins.delete(origin);
      return json({ ok: true });
    }
    const count = (await env.DB.prepare('SELECT COUNT(*) n FROM site_origins').first()).n;
    if (count >= 5) fail(409, 'Cinq sites au maximum.');
    await env.DB.prepare('INSERT OR IGNORE INTO site_origins(origin,created_at) VALUES(?,?)').bind(origin, now).run();
    return json({ ok: true, origin });
  }
  if (path === '/api/website/log' && request.method === 'POST') {
    const data = await body();
    requirePermission(user, data.site === 'github' ? 'github.manage' : data.site === 'shop' ? 'shop.edit' : 'website.edit', fail, now);
    const action = ['publish', 'restore', 'rename', 'counter-on', 'counter-off'].includes(data.action) ? data.action : '';
    if (!action) fail(400, 'Action inconnue.');
    const summary = String(data.summary ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 200);
    const pages = Number.isSafeInteger(data.pages) && data.pages >= 0 && data.pages < 100000 ? data.pages : 0;
    await logEvent(env, now, { kind: 'website', details: { user: user.username, action, summary, pages } });
    return json({ ok: true });
  }
  fail(404, 'Adresse inconnue.');
}
