// Application journal: security and error events shown in Settings → Journal.
// Details are encrypted at rest; retention.mjs removes rows after one year.
import { seal, open } from './access.mjs';

const LEVELS = new Set(['info', 'warning', 'error']);
const KINDS = new Set([
  'login',
  'login-failed',
  'logout',
  'ip-blocked',
  'ip-unblocked',
  'session-revoked',
  'share-created',
  'share-opened',
  'website',
  'access-refused',
  'recovery-key',
  'emergency-stop',
  'key-rotated',
  'account',
  'poste',
  'protection',
  'terminal-command',
  'dns-change',
  'remote-session',
  'client-error',
  'error'
]);
const hex = bytes => [...bytes].map(n => n.toString(16).padStart(2, '0')).join('');
const random = () => hex(crypto.getRandomValues(new Uint8Array(16)));

// Never throws: a journal failure must not break the request it describes.
export async function logEvent(env, now, { level = 'info', kind, details = {} }) {
  if (!env?.DB || !env.STORAGE_KEY || !LEVELS.has(level) || !KINDS.has(kind)) return null;
  const id = random();
  try {
    const cipher = await seal(details, 'WolfGuard journal v1:' + id, env);
    // Two writers may pick the same number: the unique index refuses one, which retries with the next.
    for (let attempt = 0; attempt < 3; attempt++) {
      const seq = ((await env.DB.prepare('SELECT MAX(seq) AS seq FROM app_logs').first())?.seq || 0) + 1;
      try {
        await env.DB.prepare('INSERT INTO app_logs(id,created_at,level,kind,details_cipher,seq,mac) VALUES(?,?,?,?,?,?,?)')
          .bind(id, now, level, kind, cipher, seq, await sealRow(env, { id, created_at: now, level, kind, details_cipher: cipher, seq }))
          .run();
        return id;
      } catch (error) {
        if (!/UNIQUE/i.test(String(error?.message))) throw error;
      }
    }
    return null;
  } catch {
    return null;
  }
}

// Each entry carries a number that follows the previous one and a seal (HMAC) over the whole row. Without the
// server key, nobody can edit an entry or delete one in the middle without it showing. Only the oldest entries
// leave, by the one-year retention.
async function sealRow(env, row) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('WolfGuard journal seal v1:' + env.STORAGE_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const text = [row.seq, row.id, row.created_at, row.level, row.kind, row.details_cipher].join('\n');
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text))));
}
export async function verifyJournal(env, limit = 500) {
  const rows = (await env.DB.prepare('SELECT * FROM app_logs WHERE seq IS NOT NULL ORDER BY seq DESC LIMIT ?').bind(limit).all()).results;
  let altered = 0, missing = 0;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].mac !== (await sealRow(env, rows[i]))) altered++;
    if (i && rows[i - 1].seq - rows[i].seq !== 1) missing += rows[i - 1].seq - rows[i].seq - 1;
  }
  return { checked: rows.length, altered, missing, ok: !altered && !missing };
}

export async function listEvents(env, { before = null, limit = 100, kind = null } = {}) {
  const conditions = [],
    values = [];
  if (Number.isSafeInteger(before)) {
    conditions.push('created_at<?');
    values.push(before);
  }
  if (kind && KINDS.has(kind)) {
    conditions.push('kind=?');
    values.push(kind);
  }
  const rows = await env.DB.prepare(
    'SELECT * FROM app_logs' +
      (conditions.length ? ' WHERE ' + conditions.join(' AND ') : '') +
      ' ORDER BY created_at DESC,id DESC LIMIT ?'
  )
    .bind(...values, Math.min(200, Math.max(1, limit)))
    .all();
  const events = [];
  for (const row of rows.results) {
    let details = {};
    try {
      details = (await open(row.details_cipher, 'WolfGuard journal v1:' + row.id, env)) || {};
    } catch {}
    events.push({ id: row.id, createdAt: row.created_at, level: row.level, kind: row.kind, details });
  }
  return events;
}
