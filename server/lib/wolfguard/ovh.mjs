// Outils > Gérer mon domaine: the owner's DNS zone at OVH through its free API. The three keys are Worker
// secrets created by the owner (eu.api.ovh.com/createToken), limited to /domain and /email/domain; only administrators reach this.
import { logEvent } from './journal.mjs';

const API = 'https://eu.api.ovh.com/1.0';
export const RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'CAA', 'SRV', 'NS'];
const ZONE = /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const SUB = /^(?:[a-z0-9_*](?:[a-z0-9_-]{0,61}[a-z0-9_])?)?(?:\.[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?)*$/i;
// Free Workers allow 50 outgoing requests per call: the zone list reads one per record.
// shortcut: zones over 45 records show their first 45, upgrade to the zone export (one request) if that happens.
const MAX_RECORDS = 45;

const hex = buffer => [...new Uint8Array(buffer)].map(n => n.toString(16).padStart(2, '0')).join('');
export const ovhConfigured = env => !!(env.OVH_APPLICATION_KEY && env.OVH_APPLICATION_SECRET && env.OVH_CONSUMER_KEY);

export async function ovhSignature(secret, consumer, method, url, body, timestamp) {
  return '$1$' + hex(await crypto.subtle.digest('SHA-1', new TextEncoder().encode([secret, consumer, method, url, body, timestamp].join('+'))));
}

export async function ovhRequest(env, method, path, value, fetcher = fetch, now = Date.now()) {
  const url = API + path,
    body = value === undefined ? '' : JSON.stringify(value),
    timestamp = String(Math.floor(now / 1000));
  const response = await fetcher(url, {
    method,
    body: body || undefined,
    signal: AbortSignal.timeout(15000),
    headers: {
      'content-type': 'application/json',
      'x-ovh-application': env.OVH_APPLICATION_KEY,
      'x-ovh-consumer': env.OVH_CONSUMER_KEY,
      'x-ovh-timestamp': timestamp,
      'x-ovh-signature': await ovhSignature(env.OVH_APPLICATION_SECRET, env.OVH_CONSUMER_KEY, method, url, body, timestamp)
    }
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch {}
  if (!response.ok) throw Object.assign(new Error('OVH : ' + String(data?.message || response.status).slice(0, 200)), { ovh: response.status });
  return data;
}

// Only what the page sends is accepted: a known type, a host name inside the zone, a bounded value and TTL.
export function recordInput(value) {
  const fieldType = String(value?.fieldType || '').toUpperCase(),
    subDomain = String(value?.subDomain ?? '').trim().toLowerCase().replace(/^@$/, ''),
    target = String(value?.target ?? '').trim(),
    ttl = value?.ttl === undefined || value?.ttl === '' ? 0 : Number(value.ttl);
  if (!RECORD_TYPES.includes(fieldType)) throw new Error('Type d’enregistrement non pris en charge.');
  if (subDomain.length > 200 || !SUB.test(subDomain)) throw new Error('Sous-domaine invalide.');
  if (!target || target.length > 1024 || /[\r\n]/.test(target)) throw new Error('Valeur invalide.');
  if (!Number.isInteger(ttl) || ttl < 0 || ttl > 86400) throw new Error('Durée de cache (TTL) invalide.');
  return { fieldType, subDomain, target, ttl };
}

async function zoneView(env, zone, fetcher) {
  const ids = (await ovhRequest(env, 'GET', '/domain/zone/' + zone + '/record', undefined, fetcher)) || [];
  const [records, dnssec, service] = await Promise.all([
    Promise.all(ids.slice(0, MAX_RECORDS).map(id => ovhRequest(env, 'GET', '/domain/zone/' + zone + '/record/' + id, undefined, fetcher))),
    ovhRequest(env, 'GET', '/domain/zone/' + zone + '/dnssec', undefined, fetcher).catch(() => null),
    ovhRequest(env, 'GET', '/domain/' + zone + '/serviceInfos', undefined, fetcher).catch(() => null)
  ]);
  return {
    zone,
    records: records.map(row => ({ id: row.id, fieldType: row.fieldType, subDomain: row.subDomain || '', target: row.target, ttl: row.ttl || 0 })).sort((a, b) => a.subDomain.localeCompare(b.subDomain) || a.fieldType.localeCompare(b.fieldType)),
    total: ids.length,
    dnssec: dnssec?.status || null,
    expires: service?.expiration || null,
    autoRenew: service?.renew ? !!service.renew.automatic || !!service.renew.forced : null
  };
}

const MAILBOX = /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9_+-])?$/i;
const EMAIL = /^[^\s@]{1,64}@(?:[a-z0-9-]{1,63}\.)+[a-z]{2,63}$/i;
const RESOLVERS = { Cloudflare: 'https://cloudflare-dns.com/dns-query', Google: 'https://dns.google/resolve' };
const DNS_CODES = { A: 1, CNAME: 5, MX: 15, TXT: 16, AAAA: 28 };

// What the side column shows. Read apart from the zone: both together would pass the 50 requests a Worker allows.
async function extrasView(env, zone, fetcher) {
  const get = path => ovhRequest(env, 'GET', path, undefined, fetcher);
  const mail = async () => {
    const base = '/email/domain/' + zone + '/redirection', ids = (await get(base)) || [];
    const rows = await Promise.all(ids.slice(0, 30).map(id => get(base + '/' + encodeURIComponent(id))));
    return { redirections: rows.map(row => ({ id: String(row.id), from: row.from, to: row.to })) };
  };
  const [history, domain, redirections] = await Promise.all([
    get('/domain/zone/' + zone + '/history').catch(() => null),
    get('/domain/' + zone).catch(() => null),
    // 403: a key made before the e-mail rights; 404: no e-mail offer on this domain.
    mail().catch(error => ({ error: error.ovh === 403 ? 'rights' : error.ovh === 404 ? 'none' : error.message }))
  ]);
  return { history: history && [...history].sort((a, b) => Date.parse(b) - Date.parse(a)).slice(0, 5), lock: domain?.transferLockStatus || null, mail: redirections };
}

// What public resolvers answer for the names the page asks about (the page compares with the zone).
async function propagationView(zone, query, fetcher) {
  const wanted = String(query || '').split(',').slice(0, 12).map(item => item.split(':'))
    .filter(([type, sub = '']) => DNS_CODES[type] && sub.length <= 200 && SUB.test(sub));
  return Promise.all(wanted.map(async ([type, sub = '']) => {
    const name = sub ? sub + '.' + zone : zone;
    const answers = await Promise.all(Object.entries(RESOLVERS).map(async ([resolver, url]) => {
      try {
        const response = await fetcher(url + '?type=' + type + '&name=' + encodeURIComponent(name), { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(8000) });
        const data = await response.json();
        return [resolver, (data.Answer || []).filter(row => row.type === DNS_CODES[type]).map(row => String(row.data))];
      } catch { return [resolver, null]; }
    }));
    return { type, subDomain: sub, answers: Object.fromEntries(answers) };
  }));
}

export async function handleDomainZoneAPI(request, env, now, session, { fail, json, body }, fetcher = fetch) {
  if (!ovhConfigured(env)) return json({ configured: false });
  const path = new URL(request.url).pathname,
    zones = (await ovhRequest(env, 'GET', '/domain/zone', undefined, fetcher)) || [];
  const pick = name => {
    const zone = String(name || zones[0] || '').toLowerCase();
    if (!ZONE.test(zone) || !zones.includes(zone)) fail(404, 'Cette zone n’est pas accessible avec la clé OVH.');
    return zone;
  };
  if (path === '/api/domain/zone' && request.method === 'GET') {
    if (!zones.length) return json({ configured: true, zones: [] });
    return json({ configured: true, zones, ...(await zoneView(env, pick(new URL(request.url).searchParams.get('zone')), fetcher)) });
  }
  if (request.method === 'GET') {
    const params = new URL(request.url).searchParams, zone = pick(params.get('zone'));
    if (path === '/api/domain/extras') return json(await extrasView(env, zone, fetcher));
    if (path === '/api/domain/export') return json({ zoneFile: String(await ovhRequest(env, 'GET', '/domain/zone/' + zone + '/export', undefined, fetcher)) });
    if (path === '/api/domain/propagation') return json({ results: await propagationView(zone, params.get('q'), fetcher) });
  }
  if (request.method !== 'POST') fail(405, 'Méthode non autorisée.');
  const data = await body(),
    zone = pick(data.zone),
    change = async (method, suffix, value) => ovhRequest(env, method, '/domain/zone/' + zone + suffix, value, fetcher);
  let details;
  try {
    if (path === '/api/domain/record/create') {
      const record = recordInput(data);
      await change('POST', '/record', record);
      details = { action: 'ajout', ...record };
    } else if (path === '/api/domain/record/update' || path === '/api/domain/record/delete') {
      const id = Number(data.id);
      if (!Number.isSafeInteger(id) || id < 1) fail(400, 'Enregistrement invalide.');
      const before = await change('GET', '/record/' + id);
      if (path.endsWith('/delete')) {
        await change('DELETE', '/record/' + id);
        details = { action: 'suppression', fieldType: before.fieldType, subDomain: before.subDomain, target: before.target };
      } else {
        const record = recordInput({ ...data, fieldType: before.fieldType });
        await change('PUT', '/record/' + id, { subDomain: record.subDomain, target: record.target, ttl: record.ttl });
        details = { action: 'modification', fieldType: before.fieldType, subDomain: record.subDomain, before: before.target, target: record.target };
      }
    } else if (path === '/api/domain/dnssec') {
      if (data.on) await change('POST', '/dnssec');
      else await change('DELETE', '/dnssec');
      details = { action: data.on ? 'DNSSEC activé' : 'DNSSEC désactivé' };
    } else if (path === '/api/domain/restore') {
      const history = (await change('GET', '/history')) || [];
      if (!history.includes(data.date)) fail(400, 'Version de zone invalide.');
      await change('POST', '/history/' + encodeURIComponent(data.date) + '/restore');
      details = { action: 'restauration', version: data.date };
    } else if (path === '/api/domain/import') {
      const zoneFile = String(data.zoneFile || '');
      // A file without name servers would take the whole domain offline.
      if (zoneFile.length > 60000 || !/\sNS\s/i.test(zoneFile)) fail(400, 'Fichier de zone invalide.');
      await change('POST', '/import', { zoneFile });
      details = { action: 'import de zone' };
    } else if (path === '/api/domain/lock') {
      await ovhRequest(env, 'PUT', '/domain/' + zone, { transferLockStatus: data.on ? 'locked' : 'unlocked' }, fetcher);
      details = { action: data.on ? 'verrou de transfert activé' : 'verrou de transfert retiré' };
    } else if (path === '/api/domain/redirect/create') {
      const from = String(data.from || '').trim().toLowerCase(), to = String(data.to || '').trim();
      if (!MAILBOX.test(from) || !EMAIL.test(to)) fail(400, 'Adresse invalide.');
      await ovhRequest(env, 'POST', '/email/domain/' + zone + '/redirection', { from: from + '@' + zone, to, localCopy: false }, fetcher);
      details = { action: 'redirection e-mail ajoutée', from: from + '@' + zone };
    } else if (path === '/api/domain/redirect/delete') {
      const id = String(data.id || '');
      if (!/^\d{1,24}$/.test(id)) fail(400, 'Redirection invalide.');
      await ovhRequest(env, 'DELETE', '/email/domain/' + zone + '/redirection/' + id, undefined, fetcher);
      details = { action: 'redirection e-mail supprimée' };
    } else fail(404, 'Route inconnue.');
    // OVH applies a record change only after a refresh.
    if (path.startsWith('/api/domain/record/')) await change('POST', '/refresh');
  } catch (error) {
    if (error.ovh) fail(error.ovh === 403 ? 403 : 502, error.message);
    if (/invalide|non pris en charge/.test(error.message)) fail(400, error.message);
    throw error;
  }
  await logEvent(env, now, { level: 'warning', kind: 'dns-change', details: { by: session.user?.username, zone, ...details } });
  return json({ ok: true });
}
