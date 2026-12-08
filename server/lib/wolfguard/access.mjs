import { closeRemote } from './remote.mjs';
import { can } from './permissions.mjs';
import { threatList, threatMatch } from './threat-list.mjs';
import { logEvent } from './journal.mjs';
const encoder = new TextEncoder();
const hex = value => [...new Uint8Array(value)].map(n => n.toString(16).padStart(2, '0')).join('');
const bytes = value => Uint8Array.from(value.match(/../g) || [], n => parseInt(n, 16));
const random = () => hex(crypto.getRandomValues(new Uint8Array(16)));

export function normalizeIP(value) {
  if (typeof value !== 'string' || value.length > 64) return null;
  const ip = value.trim();
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) {
    const parts = ip.split('.');
    if (parts.some(part => Number(part) > 255 || String(Number(part)) !== part)) return null;
    return parts.join('.');
  }
  if (!/^[a-f0-9:.]+$/i.test(ip) || !ip.includes(':')) return null;
  try {
    const canonical = new URL('http://[' + ip + ']/').hostname.slice(1, -1);
    // Treat IPv4-mapped IPv6 and IPv4 as the same address.
    const mapped = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/.exec(canonical);
    if (mapped) {
      const a = parseInt(mapped[1], 16),
        b = parseInt(mapped[2], 16);
      return [a >> 8, a & 255, b >> 8, b & 255].join('.');
    }
    return canonical;
  } catch {
    return null;
  }
}
export function requestIP(request) {
  // Only the edge's address is authoritative. Never trust client-supplied XFF.
  const ip = normalizeIP(request.headers.get('CF-Connecting-IP'));
  // Cloudflare uses this shared placeholder for cross-zone Worker subrequests.
  return ip === '2a06:98c0:3600::103' ? null : ip;
}
// Failed codes are counted per IPv4 address, and per /64 block in IPv6: one subscriber usually holds a whole /64,
// so changing the last half of the address must not restart the count.
export function throttleScope(ip) {
  if (!ip || !ip.includes(':')) return ip || null;
  const [left, right = ''] = ip.split('::'),
    head = left ? left.split(':') : [],
    tail = right ? right.split(':') : [];
  const groups = ip.includes('::') ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return groups.slice(0, 4).map(group => parseInt(group || '0', 16).toString(16)).join(':') + '::/64';
}
export async function throttleKey(request, env) {
  const { ip } = await addressContext(request, env),
    scope = throttleScope(ip);
  return scope ? 'ip:' + (await addressHash(scope, env)) : 'ip:unknown';
}
// One request has one edge address: compute its keyed hash once per request.
const contexts = new WeakMap();
export function addressContext(request, env) {
  let context = contexts.get(request);
  if (!context) {
    const ip = requestIP(request);
    context = (ip ? addressHash(ip, env) : Promise.resolve(null)).then(hash => ({ ip, hash }));
    context.catch(() => contexts.delete(request));
    contexts.set(request, context);
  }
  return context;
}
async function addressHash(ip, env) {
  const key = await crypto.subtle.importKey('raw', bytes(env.AUTH_PEPPER), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign'
  ]);
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode('WolfGuard access IP v1:' + ip)));
}
async function recordKey(env) {
  return crypto.subtle.importKey('raw', bytes(env.STORAGE_KEY), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function seal(value, context, env) {
  const iv = crypto.getRandomValues(new Uint8Array(12)),
    cipher = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: encoder.encode(context) },
        await recordKey(env),
        encoder.encode(JSON.stringify(value))
      )
    );
  let encoded = '';
  for (let offset = 0; offset < cipher.length; offset += 16000)
    encoded += String.fromCharCode(...cipher.subarray(offset, offset + 16000));
  return hex(iv) + ':' + btoa(encoded);
}
export async function open(value, context, env) {
  if (!value) return null;
  const [iv, data] = value.split(':');
  return JSON.parse(
    new TextDecoder().decode(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: bytes(iv), additionalData: encoder.encode(context) },
        await recordKey(env),
        Uint8Array.from(atob(data), char => char.charCodeAt(0))
      )
    )
  );
}
function deviceName(request) {
  const ua = request.headers.get('User-Agent') || '';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Navigateur';
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad/.test(ua)
      ? 'iOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Macintosh|Mac OS/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  return browser + (os ? ' · ' + os : '');
}
// A refused address sees an unknown page (nothing to learn for a stranger), but the Journal says why, once an hour
// per address and per reason, so a legitimate person blocked by mistake can be found and unblocked.
const refusedLogged = new Map(),
  refusedWindow = { start: 0, count: 0 };
async function refuse(env, context, reason, fail) {
  const key = (context.hash || 'unknown') + ':' + reason,
    now = Date.now();
  if (now - refusedWindow.start > 3600000) Object.assign(refusedWindow, { start: now, count: 0 });
  // A flood from many addresses writes at most 20 lines an hour.
  if (!(refusedLogged.get(key) > now - 3600000) && refusedWindow.count++ < 20) {
    refusedLogged.set(key, now);
    if (refusedLogged.size > 500) refusedLogged.delete(refusedLogged.keys().next().value);
    await logEvent(env, now, { level: 'warning', kind: 'access-refused', details: { ip: context.ip, reason } });
  }
  fail(404, 'Adresse inconnue.');
}
// The list of blocked addresses is read at most every 30 seconds per isolate (and at once after a change made here).
// Signed-in requests are checked again inside the session query, so a block always applies to them immediately.
const blockLists = new WeakMap();
async function blockedHashes(env) {
  const cached = blockLists.get(env.DB),
    now = Date.now();
  if (cached && now - cached.at >= 0 && now - cached.at < 30000) return cached.hashes;
  const rows = await env.DB.prepare('SELECT ip_hash FROM access_blocks').all();
  const hashes = new Set(rows.results.map(row => row.ip_hash));
  blockLists.set(env.DB, { at: now, hashes });
  return hashes;
}
const forgetBlocks = env => blockLists.delete(env.DB);
export async function assertAddressAllowed(env, context, fail) {
  if (context.hash && (await blockedHashes(env)).has(context.hash))
    await refuse(env, context, 'blocked', fail);
  if (
    context.ip &&
    threatMatch(
      await threatList(env, Date.now(), { refresh: !!env.ENTRY_LINK_HASH && !env.LOCAL_TEST_ORIGIN }),
      context.ip
    )
  )
    await refuse(env, context, 'spamhaus', fail);
}
export async function connectionStatement(env, request, tokenHash, now, context) {
  return env.DB.prepare(
    'INSERT INTO access_connections (token_hash,id,created_at,ip_hash,ip_cipher,device_cipher) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM sessions WHERE token_hash=?) ON CONFLICT(token_hash) DO UPDATE SET ip_hash=excluded.ip_hash,ip_cipher=excluded.ip_cipher'
  ).bind(
    tokenHash,
    random(),
    now,
    context.hash,
    context.ip ? await seal(context.ip, 'WolfGuard access v1:ip:' + context.hash, env) : null,
    await seal(deviceName(request), 'WolfGuard access v1:device:' + tokenHash, env),
    tokenHash
  );
}
export async function rememberConnection(env, request, tokenHash, now, context) {
  await (await connectionStatement(env, request, tokenHash, now, context)).run();
}
export async function stopRemoteOwners(env, owners, now) {
  for (const owner of owners) {
    const rows = await env.DB.prepare(
      "SELECT id FROM remote_sessions WHERE owner_hash=? AND status IN ('requested','preparing','active')"
    )
      .bind(owner.token_hash)
      .all();
    for (const row of rows.results)
      await closeRemote(env, row.id, 'closed', now, 'Session déconnectée depuis la gestion des accès.', {
        seal: (value, aad) => seal(value, 'WolfGuard agent v1:' + aad, env)
      });
  }
}
export async function handleAccessAPI(request, env, now, session, h) {
  const path = new URL(request.url).pathname,
    { fail, json, body } = h;
  const action = path.slice('/api/access/'.length);
  // Every account names its own device (kept in that browser, sent again after each login); no right needed.
  if (path === '/api/access/name' && request.method === 'POST') {
    const name = String((await body()).name ?? '').replace(/<[^>]*>/g, '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 40);
    if (!name) fail(400, 'Donne un nom à cet appareil.');
    await env.DB.prepare(
      'INSERT INTO access_connections (token_hash,id,created_at,device_cipher) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM sessions WHERE token_hash=?) ON CONFLICT(token_hash) DO UPDATE SET device_cipher=excluded.device_cipher'
    )
      .bind(session.hash, random(), now, await seal(name, 'WolfGuard access v1:device:' + session.hash, env), session.hash)
      .run();
    return json({ ok: true });
  }
  const permission =
      request.method === 'GET'
        ? 'access.read'
        : action === 'reputation/refresh'
          ? 'access.block'
          : 'access.' + (['disconnect', 'block', 'unblock'].includes(action) ? action : 'manage');
  if (!can(session.user, permission, now)) fail(403, 'Ton profil ne permet pas cette gestion des connexions.');
  if (path === '/api/access/reputation' && request.method === 'GET') {
    const list = await threatList(env, now),
      params = new URL(request.url).searchParams,
      query = (params.get('q') || '').slice(0, 100).toLowerCase();
    const all = list.sources.flatMap(source =>
        source.networks.map(row => ({
          ...row,
          source: 'Spamhaus DROP',
          timestamp: source.timestamp * 1000,
          copyright: source.copyright
        }))
      ),
      filtered = all.filter(row => row.cidr.toLowerCase().includes(query) || row.sblid.toLowerCase().includes(query));
    const pages = Math.max(1, Math.ceil(filtered.length / 50)),
      page = Math.max(0, Math.min(pages - 1, parseInt(params.get('page')) || 0));
    const blocked = await env.DB.prepare('SELECT * FROM access_blocks ORDER BY created_at DESC').all(),
      blocks = [];
    for (const row of blocked.results)
      blocks.push({
        id: row.id,
        ip: await open(row.ip_cipher, 'WolfGuard access v1:ip:' + row.ip_hash, env),
        createdAt: row.created_at
      });
    return json({
      connections: [],
      blocks,
      currentIP: session.access.ip,
      reputation: {
        updatedAt: list.updatedAt,
        expired: list.expired,
        error: list.error,
        total: all.length,
        filtered: filtered.length,
        pages,
        page,
        entries: filtered.slice(page * 50, (page + 1) * 50),
        sources: list.sources.map(({ url, copyright, timestamp }) => ({ url, copyright, timestamp }))
      }
    });
  }
  if (path === '/api/access/reputation/refresh' && request.method === 'POST') {
    const result = await threatList(env, now, { force: true });
    if (result.error) fail(503, result.error);
    return json({ ok: true, updatedAt: result.updatedAt });
  }
  if (path === '/api/access' && request.method === 'GET') {
    await env.DB.prepare(
      'DELETE FROM access_connections WHERE NOT EXISTS(SELECT 1 FROM sessions WHERE sessions.token_hash=access_connections.token_hash AND active_at IS NOT NULL)'
    ).run();
    const rows = await env.DB.prepare(
      'SELECT s.token_hash,s.active_at,s.expires_at,c.id,c.created_at,c.ip_hash,c.ip_cipher,c.device_cipher,u.id AS user_id,u.name_cipher AS user_name,u.role AS user_role FROM sessions s LEFT JOIN access_connections c ON c.token_hash=s.token_hash LEFT JOIN users u ON u.id=s.user_id WHERE s.generation=? AND s.active_at IS NOT NULL AND (s.user_id IS NULL OR (u.disabled_at IS NULL AND u.code_version=s.user_version)) ORDER BY s.active_at DESC'
    )
      .bind(session.generation)
      .all();
    const blocked = await env.DB.prepare('SELECT * FROM access_blocks ORDER BY created_at DESC').all();
    const connections = [];
    for (const row of rows.results) {
      if (!row.id) {
        const inserted = await env.DB.prepare(
          'INSERT INTO access_connections (token_hash,id,created_at,device_cipher) VALUES (?,?,0,?) ON CONFLICT(token_hash) DO NOTHING RETURNING id'
        )
          .bind(
            row.token_hash,
            random(),
            await seal('Session antérieure', 'WolfGuard access v1:device:' + row.token_hash, env)
          )
          .first();
        row.id =
          inserted?.id ||
          (await env.DB.prepare('SELECT id FROM access_connections WHERE token_hash=?').bind(row.token_hash).first())
            ?.id;
      }
      connections.push({
        id: row.id || null,
        current: row.token_hash === session.hash,
        username: row.user_id
          ? await open(row.user_name, 'WolfGuard users v1:name:' + row.user_id, env)
          : 'Ancienne session',
        role: row.user_role || null,
        ip: await open(row.ip_cipher, 'WolfGuard access v1:ip:' + row.ip_hash, env),
        device:
          (await open(row.device_cipher, 'WolfGuard access v1:device:' + row.token_hash, env)) || 'Session antérieure',
        createdAt: row.created_at || null,
        lastSeen: row.active_at,
        expiresAt: row.expires_at,
        online: row.active_at > now - 90000,
        sameIP: !!session.access.hash && session.access.hash === row.ip_hash
      });
    }
    const blocks = [];
    for (const row of blocked.results)
      blocks.push({
        id: row.id,
        ip: await open(row.ip_cipher, 'WolfGuard access v1:ip:' + row.ip_hash, env),
        createdAt: row.created_at
      });
    return json({ connections, blocks, currentIP: session.access.ip });
  }
  if (request.method !== 'POST') fail(404, 'Adresse d’accès inconnue.');
  const data = await body();
  if (path === '/api/access/disconnect') {
    if (typeof data.id !== 'string' || !/^[a-f0-9]{32}$/.test(data.id)) fail(400, 'Connexion invalide.');
    if (
      session.user.role !== 'admin' &&
      (await env.DB.prepare(
        'SELECT s.token_hash FROM sessions s JOIN access_connections c ON c.token_hash=s.token_hash WHERE c.id=? AND s.user_id=(SELECT owner_user_id FROM vault WHERE id=1)'
      )
        .bind(data.id)
        .first())
    )
      fail(403, 'Les sessions du propriétaire sont protégées.');
    const owners = await env.DB.prepare(
      'DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM access_connections WHERE id=?) AND generation=? RETURNING token_hash'
    )
      .bind(data.id, session.generation)
      .all();
    if (!owners.results.length) fail(404, 'Cette connexion est déjà terminée.');
    await stopRemoteOwners(env, owners.results, now);
    await env.DB.prepare('DELETE FROM access_connections WHERE id=?').bind(data.id).run();
    await logEvent(env, now, { kind: 'session-revoked', details: { by: session.user.username } });
    return json({ ok: true, current: owners.results.some(row => row.token_hash === session.hash) });
  }
  if (path === '/api/access/block') {
    const ip = normalizeIP(data.ip);
    if (!ip || ip === '2a06:98c0:3600::103') fail(400, 'Saisis une adresse IPv4 ou IPv6 valide.');
    const hash = await addressHash(ip, env),
      own = await env.DB.prepare('SELECT ip_hash FROM access_connections WHERE token_hash=?')
        .bind(session.hash)
        .first();
    if (
      session.user.role !== 'admin' &&
      (await env.DB.prepare(
        'SELECT s.token_hash FROM sessions s JOIN access_connections c ON c.token_hash=s.token_hash WHERE c.ip_hash=? AND s.user_id=(SELECT owner_user_id FROM vault WHERE id=1)'
      )
        .bind(hash)
        .first())
    )
      fail(403, 'Cette adresse IP est utilisée par le propriétaire.');
    if (hash === session.access.hash || hash === own?.ip_hash)
      fail(409, 'Tu ne peux pas bloquer ta propre adresse IP. Déconnecte uniquement la session concernée.');
    const owners = await env.DB.prepare(
      'SELECT s.token_hash FROM sessions s JOIN access_connections c ON c.token_hash=s.token_hash WHERE c.ip_hash=?'
    )
      .bind(hash)
      .all();
    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO access_blocks (id,ip_hash,ip_cipher,created_at) VALUES (?,?,?,?) ON CONFLICT(ip_hash) DO NOTHING'
      ).bind(random(), hash, await seal(ip, 'WolfGuard access v1:ip:' + hash, env), now),
      env.DB.prepare(
        'DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM access_connections WHERE ip_hash=?)'
      ).bind(hash)
    ]);
    forgetBlocks(env);
    await stopRemoteOwners(env, owners.results, now);
    await env.DB.prepare('DELETE FROM access_connections WHERE ip_hash=?').bind(hash).run();
    await logEvent(env, now, {
      level: 'warning',
      kind: 'ip-blocked',
      details: { ip, by: session.user.username, disconnected: owners.results.length }
    });
    return json({ ok: true, disconnected: owners.results.length });
  }
  if (path === '/api/access/unblock') {
    if (typeof data.id !== 'string' || !/^[a-f0-9]{32}$/.test(data.id)) fail(400, 'Blocage invalide.');
    const removed = await env.DB.prepare('DELETE FROM access_blocks WHERE id=? RETURNING ip_hash,ip_cipher')
      .bind(data.id)
      .first();
    forgetBlocks(env);
    if (removed)
      await logEvent(env, now, {
        kind: 'ip-unblocked',
        details: {
          ip: await open(removed.ip_cipher, 'WolfGuard access v1:ip:' + removed.ip_hash, env),
          by: session.user.username
        }
      });
    return json({ ok: true });
  }
  fail(404, 'Adresse d’accès inconnue.');
}
