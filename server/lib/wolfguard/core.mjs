// Single-owner WolfGuard storage. Secrets are supplied by the host, never Git.
import { handleAgentAPI } from './agents.mjs';
import { scanSpec } from './scan-spec.mjs';
import {
  addressContext,
  requestIP,
  throttleKey,
  throttleScope,
  assertAddressAllowed,
  connectionStatement,
  rememberConnection,
  handleAccessAPI,
  stopRemoteOwners
} from './access.mjs';
import { objectJSON } from './request.mjs';
import {
  findUser,
  publicUser,
  handleUsersAPI,
  handleAccountAPI,
  ensureOwnerAccount,
  provisionOwnerAccount,
  usersMatchingCode,
  revokeUserSessions
} from './users.mjs';
import { matchesOTP, consumeOTP, requiresMFA, prepareOTPEnrollment, confirmOTPEnrollment } from './otp.mjs';
import { seal as sealRecord, open as openRecord } from './access.mjs';
import { userPolicy } from './permission-store.mjs';
import { toBase64, fromBase64 } from './object-store.mjs';
import {
  deliveryMaterial,
  canonicalMaterial,
  openEnvelope,
  sealEnvelope,
  projectWorkspace,
  mergeScopedWorkspace,
  applyWorkspacePatch,
  rekeyWorkspace,
  diffWorkspace
} from './workspace-access.mjs';
import { workspaceUsage } from './storage-usage.mjs';
import { sealWorkspaceKey } from './workspace-key.mjs';
import { addVaultIdentity, allVaultHomes, withVaultHomes } from './personal-vault.mjs';
import { SESSION_MS, SESSION_MAX_MS } from './session-policy.mjs';
import { retainRecentLogs } from './retention.mjs';
import { logEvent, listEvents, verifyJournal } from './journal.mjs';
import { handleShareAPI } from './share.mjs';
import { handleSiteHit, handleWebsiteAPI } from './website.mjs';
import { handleServiceAPI } from './service.mjs';
import { administrator } from './agent-access.mjs';
import { can } from './permissions.mjs';
import { domainCheck, domainName } from './domain-check.mjs';
import { checkAddress, checkLink, scanPublicPorts } from './web-tools.mjs';
import { handleOutsideAPI } from './outside.mjs';
import { handleDomainZoneAPI } from './ovh.mjs';
import { d1ObjectStore } from './object-store.mjs';
const encoder = new TextEncoder();
const MAX_BYTES = 46 * 1024 * 1024,
  BLOCK = 65536;
// Only reported user activity renews the four-hour idle deadline.
const hex = bytes => [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, '0')).join('');
const bytes = value => Uint8Array.from(value.match(/../g) || [], x => parseInt(x, 16));
const random = length => hex(crypto.getRandomValues(new Uint8Array(length)));
const digest = async value => hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
const equal = (a, b) => {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
};
// Account actions written in the journal; rights and groups have their own history (permission_audit).
const ACCOUNT_ACTIONS = new Set([
  'create',
  'invite',
  'revoke-invitation',
  'update',
  'reset-code',
  'reset-otp',
  'disconnect',
  'delete',
  'change-code',
  'otp/enable',
  'otp/disable',
  'otp/recovery',
  'otp/replace/confirm'
]);
class Failure extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}
const fail = (status, message, extra) => {
  throw new Failure(status, message, extra);
};
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
async function smallJSON(request, limit = 2048) {
  return objectJSON(request, limit, fail);
}
const codeOK = code => typeof code === 'string' && /^[0-9]{8}$/.test(code);
export async function pinHash(code, salt, env) {
  const pepper = await crypto.subtle.importKey(
    'raw',
    bytes(env.AUTH_PEPPER),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const input = await crypto.subtle.sign('HMAC', pepper, encoder.encode('WolfGuard PIN v1:' + code));
  const material = await crypto.subtle.importKey('raw', input, 'PBKDF2', false, ['deriveBits']);
  return hex(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: bytes(salt), iterations: 100000 },
      material,
      256
    )
  );
}
async function state(env) {
  return env.DB.prepare('SELECT * FROM vault WHERE id = 1').first();
}
// Failed attempts are counted per keyed IP hash: one address can no longer
// lock every account out. The delay grows by 5 s per failure, capped at 15 min,
// and one verification at a time runs per address.
const THROTTLE_STEP_MS = 5000,
  THROTTLE_MAX_MS = 15 * 60000;
const throttleDelay = failures => Math.min(failures * THROTTLE_STEP_MS, THROTTLE_MAX_MS);
async function verifyPIN(code, env, now, verifier, pinVerifier, access = { key: 'ip:unknown', ip: null }) {
  const key = access.key;
  if (!codeOK(code)) fail(400, 'Saisis les 8 chiffres du code.');
  const row = await state(env);
  if (!row) fail(428, 'Active d’abord le partage sur ton appareil principal.');
  const lease = random(16);
  await env.DB.prepare(
    'INSERT INTO login_throttle(key,failures,blocked_until,lease_until,updated_at) VALUES(?,0,0,0,?) ON CONFLICT(key) DO NOTHING'
  )
    .bind(key, now)
    .run();
  // Count the attempt before expensive verification, including crashed requests.
  const slot = await env.DB.prepare(
    'UPDATE login_throttle SET failures=failures+1,blocked_until=?+MIN((failures+1)*?,?),lease=?,lease_until=?,updated_at=? WHERE key=? AND blocked_until<=? AND lease_until<=? RETURNING failures'
  )
    .bind(now, THROTTLE_STEP_MS, THROTTLE_MAX_MS, lease, now + 30000, now, key, now, now)
    .first();
  if (!slot) {
    const current = await env.DB.prepare('SELECT blocked_until,lease_until FROM login_throttle WHERE key=?')
      .bind(key)
      .first();
    const until = Math.max(current?.blocked_until || 0, current?.lease_until || 0);
    fail(429, 'Patiente avant de réessayer.', { retryAfter: Math.max(1, Math.ceil((until - now) / 1000)) });
  }
  let valid = false,
    result;
  try {
    if (typeof verifier === 'function') {
      const pinValid = !pinVerifier || equal(await pinHash(code, pinVerifier.pin_salt, env), pinVerifier.pin_hash);
      result = pinValid ? await verifier() : false;
      valid = !!result;
    } else
      valid = equal(
        await pinHash(code, verifier === undefined ? row.pin_salt : verifier?.pin_salt || '0'.repeat(32), env),
        verifier === undefined ? row.pin_hash : verifier?.pin_hash || '0'.repeat(64)
      );
  } finally {
    await env.DB.prepare(
      'UPDATE login_throttle SET failures=?,blocked_until=?,lease=NULL,lease_until=0,updated_at=? WHERE key=? AND lease=?'
    )
      .bind(
        valid ? (result?.partial ? slot.failures - 1 : 0) : slot.failures,
        valid ? 0 : now + throttleDelay(slot.failures),
        now,
        key,
        lease
      )
      .run();
  }
  if (!valid) {
    await logEvent(env, now, {
      level: 'warning',
      kind: 'login-failed',
      details: { failures: slot.failures, ip: access.ip || null }
    });
    fail(401, 'Code personnel ou OTP incorrect.', { retryAfter: throttleDelay(slot.failures) / 1000 });
  }
  return {
    ...row,
    ...(typeof result === 'object'
      ? {
          loginUser: result.user,
          otpRequired: !!result.partial && !result.setupRequired,
          otpSetupRequired: !!result.setupRequired,
          recoveryCodes: result.recoveryCodes
        }
      : {})
  };
}
async function issueSession(env, generation, now, request, user = null) {
  if (requiresMFA(env) && user && !user.otp_secret_cipher)
    fail(403, 'Configure Authenticator pour ouvrir une session.', { code: 'MFA_SETUP_REQUIRED' });
  const token = random(32),
    hash = await digest(token);
  const context = await addressContext(request, env);
  await assertAddressAllowed(env, context, fail);
  // After MFA, reconnect to the same account session. The recoverable token is
  // encrypted at rest with the independent server key, never stored in clear.
  const existing = user
    ? await env.DB.prepare(
        'SELECT token_hash,token_cipher,expires_at FROM sessions WHERE user_id=? AND generation=? AND user_version=? AND expires_at>? AND active_at IS NOT NULL AND expires_at<=active_at+?'
      )
        .bind(user.id, generation, user.code_version || 0, now, SESSION_MS)
        .first()
    : null;
  if (existing?.token_cipher) {
    const previous = await openRecord(existing.token_cipher, 'WolfGuard session v1:' + user.id, env);
    if ((await digest(previous)) !== existing.token_hash) fail(503, 'Session illisible.');
    const valid = await env.DB.prepare(
      'UPDATE sessions SET active_at=MAX(active_at,?),expires_at=MAX(expires_at,?),created_at=? WHERE token_hash=? AND generation=(SELECT generation FROM vault WHERE id=1) AND EXISTS(SELECT 1 FROM users WHERE id=? AND disabled_at IS NULL AND credential_pending=0 AND code_version=? AND otp_secret_cipher IS ?) RETURNING token_hash'
    )
      .bind(now, now + SESSION_MS, now, existing.token_hash, user.id, user.code_version, user.otp_secret_cipher || null)
      .first();
    if (!valid) fail(401, 'Ce compte a changé. Reconnecte-toi.');
    await rememberConnection(env, request, existing.token_hash, now, context);
    return previous;
  }
  const issued = await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE active_at IS NULL OR generation<>? OR user_id=?').bind(
      generation,
      user?.id || null
    ),
    env.DB.prepare(
      'INSERT INTO sessions (token_hash,generation,expires_at,active_at,user_id,user_version,token_cipher,created_at) SELECT ?,?,?,?,?,?,?,? WHERE (SELECT generation FROM vault WHERE id=1)=? AND (? IS NULL OR EXISTS(SELECT 1 FROM users WHERE id=? AND code_version=? AND disabled_at IS NULL AND credential_pending=0 AND otp_secret_cipher IS ?))'
    ).bind(
      hash,
      generation,
      now + SESSION_MS,
      now,
      user?.id || null,
      user?.code_version || 0,
      user ? await sealRecord(token, 'WolfGuard session v1:' + user.id, env) : null,
      now,
      generation,
      user?.id || null,
      user?.id || null,
      user?.code_version || 0,
      user?.otp_secret_cipher || null
    ),
    await connectionStatement(env, request, hash, now, context)
  ]);
  if (Number(issued[1]?.meta?.changes) !== 1) {
    await env.DB.prepare('DELETE FROM access_connections WHERE token_hash=?').bind(hash).run();
    fail(401, 'Ce compte a changé. Reconnecte-toi.');
  }
  try {
    await assertAddressAllowed(env, context, fail);
  } catch (error) {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(hash),
      env.DB.prepare('DELETE FROM access_connections WHERE token_hash=?').bind(hash)
    ]);
    throw error;
  }
  return token;
}
async function authorize(request, env, now) {
  const token = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('Authorization') || '')?.[1];
  if (!token) fail(401, 'Saisis à nouveau ton code.');
  const hash = await digest(token),
    context = await addressContext(request, env);
  const path = new URL(request.url).pathname,
    activity = request.method === 'POST' && path === '/api/touch' ? request.headers.get('X-WG-Activity') : null;
  if (activity !== null && (!/^[0-9]{1,8}$/.test(activity) || Number(activity) >= SESSION_MS))
    fail(400, 'Activité de session invalide.');
  const activeAt = activity === null ? 0 : Math.max(0, now - Number(activity));
  // Compare the stored deadline with its own activity timestamp. A newer pulse
  // can renew it after this request captured `now`; that must not revoke it.
  const session = await env.DB.prepare(
    'UPDATE sessions SET active_at=MAX(active_at,?),expires_at=MAX(expires_at,?) WHERE token_hash=? AND expires_at>? AND expires_at<=active_at+? AND active_at IS NOT NULL AND COALESCE(created_at,active_at)>? AND generation=(SELECT generation FROM vault WHERE id=1) AND NOT EXISTS(SELECT 1 FROM access_blocks WHERE ip_hash=?) AND ((SELECT users_enabled FROM vault WHERE id=1)=0 OR EXISTS(SELECT 1 FROM users WHERE id=sessions.user_id AND disabled_at IS NULL AND credential_pending=0 AND code_version=sessions.user_version)) RETURNING *, (SELECT role FROM users WHERE id=sessions.user_id) AS user_role, (SELECT name_cipher FROM users WHERE id=sessions.user_id) AS user_name, (SELECT otp_secret_cipher IS NOT NULL FROM users WHERE id=sessions.user_id) AS user_otp'
  )
    .bind(
      activeAt,
      activity === null ? 0 : activeAt + SESSION_MS,
      hash,
      now,
      SESSION_MS,
      now - SESSION_MAX_MS,
      context.hash || ''
    )
    .first();
  if (!session) {
    await assertAddressAllowed(env, context, fail);
    fail(401, 'Session expirée ou déconnectée. Saisis à nouveau ton code.');
  }
  if (session.user_id && !session.token_cipher)
    await env.DB.prepare('UPDATE sessions SET token_cipher=? WHERE token_hash=? AND token_cipher IS NULL')
      .bind(await sealRecord(token, 'WolfGuard session v1:' + session.user_id, env), hash)
      .run();
  if (path === '/api/touch' || path.startsWith('/api/access'))
    await rememberConnection(env, request, hash, now, context);
  if (requiresMFA(env) && session.user_id && !session.user_otp)
    fail(401, 'Configure Authenticator pour ouvrir une session.', { code: 'MFA_SETUP_REQUIRED' });
  const user = session.user_id
    ? {
        id: session.user_id,
        username: await openRecord(session.user_name, 'WolfGuard users v1:name:' + session.user_id, env),
        role: session.user_role,
        mfa: { authenticator: !!session.user_otp, complete: !!session.user_otp, required: requiresMFA(env) }
      }
    : { id: null, username: 'Configuration initiale', role: 'admin' };
  if (session.user_id) {
    const rights = await env.DB.prepare('SELECT id,permissions_cipher,permission_revision FROM users WHERE id=?')
      .bind(session.user_id)
      .first();
    user.permissions = await userPolicy(rights, env);
    user.permission_revision = rights.permission_revision;
  }
  await addVaultIdentity(user, env, now, !new URL(request.url).pathname.startsWith('/api/edr'));
  return { ...session, hash, access: context, user };
}
async function storageKey(env) {
  return crypto.subtle.importKey('raw', bytes(env.STORAGE_KEY), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function finishLogin(request, env, now, row, user, extra = {}) {
  if (user.disabled_at !== null)
    fail(403, 'Ce compte est désactivé. Contacte un administrateur.', { code: 'ACCOUNT_DISABLED' });
  if (!row.users_enabled && user.id !== row.owner_user_id) fail(403, 'Ce compte est indisponible.');
  const token = await issueSession(env, row.generation, now, request, user);
  await env.DB.prepare('UPDATE users SET last_login=? WHERE id=?').bind(now, user.id).run();
  await logEvent(env, now, {
    kind: 'login',
    details: { user: (await publicUser(user, env)).username, ip: (await addressContext(request, env)).ip }
  });
  return json({
    token,
    version: row.version,
    exists: !!row.object_key,
    user: await addVaultIdentity(await publicUser(user, env, user), env, now),
    usersEnabled: !!row.users_enabled,
    ...(row.users_enabled ? { workspace: await deliveryMaterial(row, user, env) } : {}),
    ...extra
  });
}
function ivFor(nonce, index) {
  const iv = new Uint8Array(12);
  iv.set(bytes(nonce));
  new DataView(iv.buffer).setUint32(8, index);
  return iv;
}
// Fixed-sized frames keep the Worker below its memory limit even for attachments.
async function* blocks(stream, size) {
  let buffer = new Uint8Array(size),
    used = 0;
  for await (const part of stream) {
    let offset = 0;
    while (offset < part.length) {
      const n = Math.min(size - used, part.length - offset);
      buffer.set(part.subarray(offset, offset + n), used);
      offset += n;
      used += n;
      if (used === size) {
        yield buffer;
        buffer = new Uint8Array(size);
        used = 0;
      }
    }
  }
  if (used) yield buffer.slice(0, used);
}
function streamed(iterator) {
  return new ReadableStream({
    async pull(controller) {
      try {
        const next = await iterator.next();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      await iterator.return?.();
    }
  });
}
async function encryptedStream(body, length, nonce, env) {
  const key = await storageKey(env);
  async function* transform() {
    let index = 0,
      total = 0;
    for await (const block of blocks(body, BLOCK)) {
      total += block.length;
      if (total > length) throw new Error('Invalid size');
      yield new Uint8Array(
        await crypto.subtle.encrypt(
          {
            name: 'AES-GCM',
            iv: ivFor(nonce, index),
            additionalData: encoder.encode('WolfGuard storage v1:' + length + ':' + index++)
          },
          key,
          block
        )
      );
    }
    if (total !== length) throw new Error('Invalid size');
  }
  return streamed(transform());
}
async function decryptedStream(object, env) {
  const { nonce, size, format } = object.customMetadata || {};
  const length = Number(size);
  if (
    format !== '1' ||
    !/^[a-f0-9]{16}$/.test(nonce || '') ||
    !Number.isSafeInteger(length) ||
    length < 1 ||
    length > MAX_BYTES
  )
    fail(503, 'Copie distante illisible.');
  const key = await storageKey(env);
  async function* transform() {
    let index = 0,
      total = 0;
    for await (const block of blocks(object.body, BLOCK + 16)) {
      const plain = new Uint8Array(
        await crypto.subtle.decrypt(
          {
            name: 'AES-GCM',
            iv: ivFor(nonce, index),
            additionalData: encoder.encode('WolfGuard storage v1:' + length + ':' + index++)
          },
          key,
          block
        )
      );
      total += plain.length;
      yield plain;
    }
    if (total !== length) throw new Error('Incomplete data');
  }
  return { body: streamed(transform()), length };
}
const SCOPED_MAX_BYTES = MAX_BYTES;
async function boundedJSON(stream, limit = SCOPED_MAX_BYTES) {
  const reader = stream.getReader(),
    parts = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > limit) {
        await reader.cancel();
        fail(413, 'La copie partagée dépasse la limite autorisée de 46 Mo. Réduis les pièces jointes.');
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    const data = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) {
      data.set(part, offset);
      offset += part.length;
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  } catch {
    fail(400, 'Copie partagée invalide.');
  }
}
// Stored snapshots are immutable (a new object key per full copy). A save normally appends a small encrypted
// entry to a journal instead of rewriting the whole copy; the journal is folded into a new full copy every
// JOURNAL_MAX_ENTRIES saves, and by any complete save. The opened workspace of the latest state is kept in
// memory: a warm isolate then reads nothing but the entries it has not seen. Every use works on a private clone.
const JOURNAL_MAX_ENTRIES = 30,
  JOURNAL_MAX_BYTES = 1.5 * 1024 * 1024;
let snapshotCache = null;
const journalAAD = (baseKey, version) => encoder.encode('WolfGuard journal v1:' + baseKey + ':' + version);
async function sealJournal(patch, baseKey, version, env) {
  const key = await storageKey(env),
    iv = crypto.getRandomValues(new Uint8Array(12)),
    cipher = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: journalAAD(baseKey, version) },
        key,
        encoder.encode(JSON.stringify(patch))
      )
    ),
    joined = new Uint8Array(12 + cipher.length);
  joined.set(iv);
  joined.set(cipher, 12);
  return toBase64(joined);
}
async function openJournal(data, baseKey, version, env) {
  const joined = fromBase64(data),
    plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: joined.subarray(0, 12), additionalData: journalAAD(baseKey, version) },
      await storageKey(env),
      joined.subarray(12)
    );
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain));
}
async function withJournal(entry, row, env) {
  const rows = (
    await env.DB.prepare(
      'SELECT version,data,bytes FROM vault_journal WHERE base_key=? AND version>? AND version<=? ORDER BY version'
    )
      .bind(row.object_key, entry.version, row.version)
      .all()
  ).results;
  let { source, revision, entries, bytes } = entry,
    previous = entry.version || (rows[0]?.version ?? 1) - 1;
  for (const item of rows) {
    if (item.version !== previous + 1) fail(503, 'Journal de l’espace incomplet. Réessaie.');
    previous = item.version;
    try {
      source = applyWorkspacePatch(source, await openJournal(item.data, row.object_key, item.version, env));
    } catch {
      fail(503, 'Journal de l’espace illisible. Réessaie.');
    }
    revision++;
    entries++;
    bytes += item.bytes;
  }
  if (rows.length && previous !== row.version) fail(503, 'Journal de l’espace incomplet. Réessaie.');
  return { key: entry.key, version: row.version, source, revision, entries, bytes };
}
const settle = async action => {
  try {
    await action();
  } catch {}
};
const dropStaleJournal = env =>
  env.DB.prepare(
    "DELETE FROM vault_journal WHERE base_key NOT IN (SELECT key FROM objects WHERE key LIKE 'snapshots/%')"
  ).run();
async function canonicalSnapshot(row, env) {
  const master = await canonicalMaterial(row, env),
    cacheKey = row.object_key + ':' + master.salt;
  let entry = snapshotCache?.key === cacheKey && snapshotCache.version <= row.version ? snapshotCache : null;
  if (!entry) {
    const object = await env.BUCKET.get(row.object_key);
    if (!object?.body) fail(503, 'Copie distante indisponible.');
    const stream = await decryptedStream(object, env);
    if (stream.length > SCOPED_MAX_BYTES) {
      await stream.body.cancel();
      fail(413, 'La copie partagée dépasse la limite autorisée de 46 Mo. Réduis les pièces jointes.');
    }
    const envelope = await boundedJSON(stream.body);
    let opened;
    try {
      opened = await openEnvelope(envelope, master);
    } catch {
      fail(409, 'Le propriétaire doit ouvrir et mettre à jour la copie partagée.');
    }
    entry = { key: cacheKey, version: 0, source: opened, revision: envelope.revision, entries: 0, bytes: 0 };
  }
  if (entry.version !== row.version) entry = await withJournal(entry, row, env);
  snapshotCache = entry;
  return {
    source: withVaultHomes(structuredClone(entry.source), await allVaultHomes(env)),
    master,
    revision: entry.revision,
    entry
  };
}
// One sealed copy of the whole workspace per day, 7 days kept: an administrator can bring back a single record from it.
const historyContext = day => 'WolfGuard history v1:' + day;
const historyDay = (now, back) => new Date(now - back * 86400000).toISOString().slice(0, 10);
const historyKept = new WeakMap();
async function keepDailyCopy(env, source, now) {
  const day = historyDay(now, 0);
  // Checked once per day and per Worker instance: an ordinary load reads nothing more.
  if (historyKept.get(env.DB) === day) return;
  if (!(await env.BUCKET.get('history/' + day))) {
    await env.BUCKET.put('history/' + day, await sealRecord(source, historyContext(day), env));
    for (let back = 7; back < 14; back++) await env.BUCKET.delete('history/' + historyDay(now, back));
  }
  historyKept.set(env.DB, day);
}
async function restoreView(row, env, user, now, day) {
  if (!day) {
    const days = [];
    for (let back = 0; back < 7; back++) if (await env.BUCKET.get('history/' + historyDay(now, back))) days.push(historyDay(now, back));
    return { days };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) fail(400, 'Jour invalide.');
  const object = await env.BUCKET.get('history/' + day);
  if (!object) fail(404, 'Aucune copie pour ce jour.');
  const { master } = await canonicalSnapshot(row, env),
    delivery = await deliveryMaterial(row, user, env),
    source = withVaultHomes(await openRecord(await new Response(object.body).text(), historyContext(day), env), await allVaultHomes(env));
  // The records are re-encrypted for this administrator exactly as a normal load would deliver them.
  return sealEnvelope(await projectWorkspace(source, user, master, delivery, now), delivery, 1);
}
async function scopedSnapshot(row, env, user, now) {
  const { source, master, revision, entry } = await canonicalSnapshot(row, env),
    delivery = await deliveryMaterial(row, user, env);
  let visible;
  try {
    visible = await projectWorkspace(source, user, master, delivery, now);
  } catch {
    fail(409, 'Le propriétaire doit ouvrir et mettre à jour la copie partagée.');
  }
  return { source, visible, master, delivery, revision, entry };
}
async function putSnapshot(request, env, session, now) {
  const expected = Number(request.headers.get('X-WG-Version'));
  let length = Number(request.headers.get('X-WG-Size')),
    incoming = request.body;
  if (
    !Number.isSafeInteger(expected) ||
    expected < 0 ||
    !Number.isSafeInteger(length) ||
    length < 1 ||
    length > MAX_BYTES ||
    !request.body
  )
    fail(400, 'Taille ou version invalide.');
  const row = await state(env);
  if (row.version !== expected)
    fail(409, 'Une autre copie a changé. Verrouille puis rouvre WolfGuard pour la récupérer.');
  let rotation = null,
    primed = null;
  const rotationToken = request.headers.get('X-WG-Rotation');
  let patchMode = false;
  if (row.users_enabled) {
    if (rotationToken) fail(403, 'Modifie ton code personnel dans les paramètres.');
    const scoped = await scopedSnapshot(row, env, session.user, now);
    let wanted;
    try {
      const opened = await openEnvelope(await boundedJSON(request.body), scoped.delivery);
      // A partial save is recognised by what it contains, never by the address it was sent to.
      patchMode = opened?.patch === 1;
      wanted = patchMode ? applyWorkspacePatch(scoped.visible, opened) : opened;
    } catch (error) {
      if (error instanceof Failure) throw error;
      fail(400, 'Copie chiffrée invalide.');
    }
    const merged = await mergeScopedWorkspace(
      scoped.source,
      scoped.visible,
      wanted,
      session.user,
      scoped.master,
      scoped.delivery,
      now,
      fail
    );
    if (patchMode && scoped.entry.entries < JOURNAL_MAX_ENTRIES && scoped.entry.bytes < JOURNAL_MAX_BYTES) {
      // Append what this save changed to the journal; the full copy is not rewritten.
      const patch = diffWorkspace(scoped.source, merged),
        version = row.version + 1,
        data = await sealJournal(patch, row.object_key, version, env);
      const [inserted, bumped] = await env.DB.batch([
        env.DB.prepare(
          'INSERT OR REPLACE INTO vault_journal(version,base_key,data,bytes,created_at) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM vault WHERE id=1 AND version=? AND generation=? AND object_key=?)'
        ).bind(version, row.object_key, data, data.length, now, row.version, session.generation, row.object_key),
        env.DB.prepare(
          'UPDATE vault SET version=version+1 WHERE id=1 AND version=? AND generation=? AND object_key=? AND EXISTS(SELECT 1 FROM sessions s WHERE token_hash=? AND (vault.users_enabled=0 OR EXISTS(SELECT 1 FROM users u WHERE u.id=s.user_id AND u.disabled_at IS NULL AND u.credential_pending=0 AND u.code_version=s.user_version))) AND NOT EXISTS(SELECT 1 FROM access_blocks WHERE ip_hash=?)'
        ).bind(row.version, session.generation, row.object_key, session.hash, session.access.hash || '')
      ]);
      if (!bumped.meta?.changes) {
        // Remove the entry only when this very request inserted it (the vault was still at the expected version).
        if (inserted.meta?.changes)
          await settle(() => env.DB.prepare('DELETE FROM vault_journal WHERE version=? AND base_key=?').bind(version, row.object_key).run());
        await authorize(request, env, now);
        fail(409, 'Une autre copie a changé. Verrouille puis rouvre WolfGuard pour la récupérer.');
      }
      snapshotCache = {
        key: scoped.entry.key,
        version,
        source: applyWorkspacePatch(scoped.entry.source, patch),
        revision: scoped.entry.revision + 1,
        entries: scoped.entry.entries + 1,
        bytes: scoped.entry.bytes + data.length
      };
      return json({ version });
    }
    primed = { merged, salt: scoped.master.salt, revision: scoped.revision + 1, hadJournal: scoped.entry.entries > 0 };
    const text = JSON.stringify(await sealEnvelope(merged, scoped.master, scoped.revision + 1));
    length = encoder.encode(text).length;
    incoming = new Response(text).body;
  }
  if (rotationToken) {
    rotation = await env.DB.prepare(
      'SELECT * FROM rotations WHERE token_hash=? AND generation=? AND version=? AND expires_at>?'
    )
      .bind(await digest(rotationToken), session.generation, expected, now)
      .first();
    if (!rotation) fail(409, 'Changement de code expiré. Réessaie.');
  }
  const objectKey = 'snapshots/' + random(32),
    nonce = random(8);
  const body = await encryptedStream(incoming, length, nonce, env),
    cipherLength = length + Math.ceil(length / BLOCK) * 16;
  try {
    // Workers require known-length streams for R2 uploads.
    let upload = body,
      pump;
    if (typeof FixedLengthStream === 'function') {
      const fixed = new FixedLengthStream(cipherLength);
      pump = body.pipeTo(fixed.writable);
      upload = fixed.readable;
    }
    await Promise.all([
      env.BUCKET.put(objectKey, upload, {
        customMetadata: { format: '1', nonce, size: String(length) },
        httpMetadata: { contentType: 'application/octet-stream' }
      }),
      pump
    ]);
    const generation = rotation ? session.generation + 1 : session.generation;
    const changed = await env.DB.prepare(
      'UPDATE vault SET object_key=?,version=version+1,generation=?,pin_salt=?,pin_hash=? WHERE id=1 AND version=? AND generation=? AND EXISTS(SELECT 1 FROM sessions s WHERE token_hash=? AND (vault.users_enabled=0 OR EXISTS(SELECT 1 FROM users u WHERE u.id=s.user_id AND u.disabled_at IS NULL AND u.credential_pending=0 AND u.code_version=s.user_version))) AND NOT EXISTS(SELECT 1 FROM access_blocks WHERE ip_hash=?) RETURNING version'
    )
      .bind(
        objectKey,
        generation,
        rotation?.pin_salt || row.pin_salt,
        rotation?.pin_hash || row.pin_hash,
        expected,
        session.generation,
        session.hash,
        session.access.hash || ''
      )
      .first();
    if (!changed) {
      await env.BUCKET.delete(objectKey);
      await authorize(request, env, now);
      fail(409, 'Une autre copie a changé. Verrouille puis rouvre WolfGuard pour la récupérer.');
    }
    // The copy just committed is what the next request will read: keep it opened (JSON round trip = what a read yields).
    if (primed && !rotation)
      snapshotCache = {
        key: objectKey + ':' + primed.salt,
        version: changed.version,
        source: JSON.parse(JSON.stringify(primed.merged)),
        revision: primed.revision,
        entries: 0,
        bytes: 0
      };
    // Entries of copies that no longer exist are dropped once a full copy replaces them.
    if (primed?.hadJournal) await settle(() => dropStaleJournal(env));
    // Previous immutable objects remain available as encrypted recovery history.
    if (rotation)
      await env.DB.batch([
        env.DB.prepare('DELETE FROM rotations'),
        env.DB.prepare('DELETE FROM sessions WHERE generation<>?').bind(generation)
      ]);
    return json({
      version: changed.version,
      ...(rotation ? { token: await issueSession(env, generation, now, request) } : {})
    });
  } catch (error) {
    // Delete only if this request did not commit its object as the current vault.
    const current = await state(env);
    if (current?.object_key !== objectKey) await env.BUCKET.delete(objectKey).catch(() => {});
    throw error;
  }
}
// Writes a whole sealed workspace as a new immutable object and returns its key.
async function uploadSnapshot(text, env) {
  const length = encoder.encode(text).length,
    nonce = random(8),
    key = 'snapshots/' + random(32);
  let cipher = await encryptedStream(new Response(text).body, length, nonce, env),
    pump;
  if (typeof FixedLengthStream === 'function') {
    const fixed = new FixedLengthStream(length + Math.ceil(length / BLOCK) * 16);
    pump = cipher.pipeTo(fixed.writable);
    cipher = fixed.readable;
  }
  await Promise.all([
    env.BUCKET.put(key, cipher, {
      customMetadata: { format: '1', nonce, size: String(length) },
      httpMetadata: { contentType: 'application/octet-stream' }
    }),
    pump
  ]);
  return key;
}
// After an incident: a fresh workspace key, the workspace and its daily copies re-encrypted with it, everyone signed out.
// Sessions are deleted rather than the generation bumped: access and fleet groups are tied to the generation.
async function rotateWorkspaceKey(env, now) {
  const row = await state(env);
  if (!row.users_enabled || !row.object_key) fail(409, 'Disponible une fois les comptes activés.');
  const { entry, master } = await canonicalSnapshot(row, env),
    fresh = { key: toBase64(crypto.getRandomValues(new Uint8Array(32))), salt: toBase64(crypto.getRandomValues(new Uint8Array(16))) };
  const key = await uploadSnapshot(JSON.stringify(await sealEnvelope(await rekeyWorkspace(entry.source, master, fresh), fresh, entry.revision + 1)), env);
  const updated = await env.DB.prepare(
    'UPDATE vault SET object_key=?,version=version+1,workspace_key_cipher=? WHERE id=1 AND version=? AND generation=? AND workspace_key_cipher=? RETURNING id'
  )
    .bind(key, await sealWorkspaceKey(fresh, env), row.version, row.generation, row.workspace_key_cipher)
    .first();
  if (!updated) {
    await env.BUCKET.delete(key);
    fail(409, 'Une modification est arrivée pendant le changement de clé. Réessaie.');
  }
  snapshotCache = null;
  await settle(() => dropStaleJournal(env));
  for (let back = 0; back < 7; back++)
    await settle(async () => {
      const day = historyDay(now, back),
        object = await env.BUCKET.get('history/' + day);
      if (!object) return;
      const copy = await openRecord(await new Response(object.body).text(), historyContext(day), env);
      await env.BUCKET.put('history/' + day, await sealRecord(await rekeyWorkspace(copy, master, fresh), historyContext(day), env));
    });
  const sessions = await env.DB.prepare('DELETE FROM sessions RETURNING token_hash').all();
  await stopRemoteOwners(env, sessions.results, now);
  await env.DB.prepare('DELETE FROM access_connections').run();
}
async function purgePersonalVault(id, env) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await state(env);
    if (!row.users_enabled || !row.object_key) return;
    const { entry, master } = await canonicalSnapshot(row, env),
      source = structuredClone(entry.source),
      removed = new Set(['vault-user-' + id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const folder of source.folders)
        if (removed.has(folder.parentId) && !removed.has(folder.id)) {
          removed.add(folder.id);
          changed = true;
        }
    }
    const itemIds = new Set(source.items.filter(item => removed.has(item.folderId)).map(item => item.id));
    const payload = {
      ...source,
      folders: source.folders.filter(folder => !removed.has(folder.id)),
      items: source.items
        .filter(item => !itemIds.has(item.id))
        .map(item =>
          item.linkedItemIds
            ? { ...item, linkedItemIds: item.linkedItemIds.filter(target => !itemIds.has(target)) }
            : item
        ),
      activity: source.activity.filter(event => !itemIds.has(event.itemId))
    };
    if (payload.items.length === source.items.length && payload.folders.length === source.folders.length) return;
    const key = await uploadSnapshot(JSON.stringify(await sealEnvelope(payload, master, entry.revision + 1)), env);
    const updated = await env.DB.prepare(
      'UPDATE vault SET object_key=?,version=version+1 WHERE id=1 AND version=? AND generation=? RETURNING id'
    )
      .bind(key, row.version, row.generation)
      .first();
    if (updated) {
      snapshotCache = null;
      await settle(() => dropStaleJournal(env));
      return;
    }
    await env.BUCKET.delete(key);
  }
  fail(409, 'L’espace est en cours de modification. Réessaie la suppression.');
}
export async function handleAPI(request, env, clock = Date.now) {
  // Permission projections share reads only within this request. A later move
  // or rights change is always read again by the next API/agent poll.
  env = Object.create(env);
  // Without an R2 bucket, objects live in D1 (same interface, see object-store.mjs).
  if (!env.BUCKET && env.DB) env.BUCKET = d1ObjectStore(env.DB, clock);
  const origin = request.headers.get('Origin'),
    own = new URL(request.url).origin;
  const allowed = new Set(['https://wolfguard.wavetools.fr', own]);
  // Loopback is enabled only in a local test environment, never hosted config.
  if (env.LOCAL_TEST_ORIGIN) allowed.add(env.LOCAL_TEST_ORIGIN);
  const cors = origin && allowed.has(origin);
  let response;
  try {
    // Blocked and Spamhaus-listed addresses receive the unknown-path response on
    // every route. Session issuance repeats this check around its own writes.
    if (request.method !== 'OPTIONS' && env.DB && env.AUTH_PEPPER)
      await assertAddressAllowed(env, await addressContext(request, env), fail);
    // The visit beacon comes from the owner's own website (another origin); it is checked against the registered origins.
    const beacon = new URL(request.url).pathname === '/api/website/hit';
    if (origin && !cors && !beacon) fail(403, 'Origine non autorisée.');
    // Routes reachable without a session are limited per address (or IPv6 /64): 30 calls a minute, the visit counter
    // apart. A flood then costs no database work; it still counts in the daily request quota of the Worker.
    const publicPath = new URL(request.url).pathname;
    if (
      env.PUBLIC_LIMIT &&
      request.method !== 'OPTIONS' &&
      (beacon ||
        ['/api/entry', '/api/login', '/api/setup', '/api/status', '/api/share/open'].includes(publicPath) ||
        publicPath.startsWith('/api/account/') ||
        publicPath.startsWith('/api/agent/enroll'))
    ) {
      const scope = throttleScope((await addressContext(request, env)).ip) || 'unknown';
      const { success } = await env.PUBLIC_LIMIT.limit({ key: (beacon ? 'hit:' : 'public:') + scope });
      if (!success) {
        if (beacon) return new Response(null, { status: 204 });
        fail(429, 'Trop de demandes depuis cette adresse. Réessaie dans une minute.', { retryAfter: 60 });
      }
    }
    if (request.method === 'OPTIONS') response = new Response(null, { status: 204 });
    else if (beacon && env.DB) response = await handleSiteHit(request, env, clock());
    else if (new URL(request.url).pathname === '/api/entry') {
      const token = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('Authorization') || '')?.[1];
      if (
        request.method !== 'POST' ||
        !token ||
        !/^[a-f0-9]{64}$/.test(env.ENTRY_LINK_HASH || '') ||
        !equal(await digest(token), env.ENTRY_LINK_HASH)
      )
        fail(404, 'Adresse inconnue.');
      response = new Response(null, { status: 204 });
    } else {
      if (
        !env.DB ||
        !env.BUCKET ||
        !/^[a-f0-9]{64}$/.test(env.AUTH_PEPPER || '') ||
        !/^[a-f0-9]{64}$/.test(env.STORAGE_KEY || '') ||
        !/^[a-f0-9]{64}$/.test(env.BOOTSTRAP_HASH || '')
      )
        fail(503, 'Stockage partagé indisponible.');
      const path = new URL(request.url).pathname,
        now = clock();
      const access = await addressContext(request, env),
        throttle = { key: await throttleKey(request, env), ip: access.ip };
      const verify = (code, env2, now2, verifier, pinVerifier) =>
        verifyPIN(code, env2, now2, verifier, pinVerifier, throttle);
      // Pre-login routes require the private-link key as well, so the API address
      // alone is not enough to try codes. The key travels in the JSON body (field
      // `entry`), never in a header: a browser then needs no CORS preflight for it,
      // and an older API simply ignores the extra field. Without a configured
      // link (local tests), the check is skipped.
      const requireEntry = async key => {
        if (!env.ENTRY_LINK_HASH) return;
        if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key) || !equal(await digest(key), env.ENTRY_LINK_HASH))
          fail(404, 'Adresse inconnue.');
      };
      const entryJSON = async () => {
        const data = await smallJSON(request);
        await requireEntry(data.entry);
        return data;
      };
      if (!path.startsWith('/api/agent/')) await ensureOwnerAccount(env, now);
      if (path === '/api/status' && request.method === 'GET') {
        await provisionOwnerAccount(env, now);
        response = json({ initialized: !!(await state(env)) });
      } else if (path.startsWith('/api/account/')) {
        response = await handleAccountAPI(request, env, now, {
          fail,
          json,
          body: entryJSON,
          digest,
          pinHash,
          random
        });
        if (response.ok && path === '/api/account/complete')
          await logEvent(env, now, { kind: 'account', details: { action: 'activate', ip: access.ip } });
      } else if (path.startsWith('/api/duo/') || path.startsWith('/api/push/') || path.startsWith('/api/mfa/phone/')) {
        // Duo and phone notifications are retired: the Authenticator code is the only second factor.
        fail(410, 'La connexion utilise le code de ton Authenticator.');
      } else if (path === '/api/setup' && request.method === 'POST') {
        const activation = request.headers.get('X-WG-Activation') || '';
        if (!/^[a-f0-9]{64}$/.test(activation) || !equal(await digest(activation), env.BOOTSTRAP_HASH))
          fail(403, 'Lien d’activation invalide.');
        const { code } = await entryJSON();
        if (!codeOK(code)) fail(400, 'Choisis un code de 8 chiffres.');
        const salt = random(16),
          hash = await pinHash(code, salt, env);
        const inserted = await env.DB.prepare(
          'INSERT INTO vault (id,pin_salt,pin_hash,generation,version,failures,blocked_until,lease_until) VALUES (1,?,?,1,0,0,0,0) ON CONFLICT(id) DO NOTHING RETURNING id'
        )
          .bind(salt, hash)
          .first();
        if (!inserted) fail(409, 'Le partage est déjà activé. Saisis ton code habituel.');
        response = json({ token: await issueSession(env, 1, now, request), version: 0, exists: false });
      } else if (path === '/api/login' && request.method === 'POST') {
        const { code, username, otp } = await entryJSON(),
          current = await state(env);
        if (current?.users_enabled || current?.owner_user_id) {
          const row = await verify(code, env, now, async () => {
              // Keep legacy clients compatible; new clients send only the code.
              let user, lookup;
              if (username !== undefined) {
                user = await findUser(username, env);
                if (!user || user.credential_pending || !equal(await pinHash(code, user.pin_salt, env), user.pin_hash))
                  return false;
              } else {
                const found = await usersMatchingCode(code, env, pinHash);
                lookup = found.lookup;
                const active = found.matches.filter(candidate => candidate.disabled_at === null);
                if (active.length > 1) {
                  if (otp === undefined) return { partial: true };
                  const matched = [];
                  for (const candidate of active)
                    if (await matchesOTP(candidate, otp, env, now)) matched.push(candidate);
                  if (matched.length !== 1) return false;
                  user = matched[0];
                } else if (active.length === 1) user = active[0];
                else if (found.matches.length === 1) user = found.matches[0];
                else return false;
              }
              if (requiresMFA(env) && !user.otp_secret_cipher && user.disabled_at === null) {
                if (otp === undefined) return { user, partial: true, setupRequired: true };
                return (await confirmOTPEnrollment(user, otp, env, now)) || false;
              }
              if (user.otp_secret_cipher && otp === undefined) return { user, partial: true };
              // The personal code was right: wrong Authenticator codes are also counted for the account itself, whatever
              // the address, and 10 of them lock the account's second step for 15 minutes.
              const accountKey = 'account:' + user.id,
                lock = await env.DB.prepare('SELECT failures,blocked_until FROM login_throttle WHERE key=?').bind(accountKey).first();
              if (lock && lock.blocked_until > now) return false;
              if (user.disabled_at === null && !(await consumeOTP(user, otp, env, now))) {
                await env.DB.prepare(
                  'INSERT INTO login_throttle(key,failures,blocked_until,lease_until,updated_at) VALUES(?,1,0,0,?) ON CONFLICT(key) DO UPDATE SET failures=failures+1,blocked_until=CASE WHEN failures+1>=10 THEN ? ELSE blocked_until END,updated_at=?'
                )
                  .bind(accountKey, now, now + 15 * 60000, now)
                  .run();
                return false;
              }
              if (lock) await env.DB.prepare('DELETE FROM login_throttle WHERE key=?').bind(accountKey).run();
              if (lookup && !user.pin_lookup)
                await env.DB.prepare('UPDATE users SET pin_lookup=? WHERE id=? AND pin_lookup IS NULL')
                  .bind(lookup, user.id)
                  .run();
              return { user };
            }),
            user = row.loginUser;
          if (row.otpSetupRequired) {
            response = json({
              otpSetupRequired: true,
              ...(await prepareOTPEnrollment(user, env, now)),
              username: (await publicUser(user, env)).username
            });
          } else if (row.otpRequired) {
            response = json({ otpRequired: true });
          } else {
            if (row.recoveryCodes) await revokeUserSessions(env, user.id, now);
            // Sixteen characters: a recovery code replaced the Authenticator.
            if (typeof otp === 'string' && otp.length === 16)
              await logEvent(env, now, {
                level: 'warning',
                kind: 'account',
                details: { user: (await publicUser(user, env)).username, action: 'recovery-used', ip: access.ip }
              });
            response = await finishLogin(
              request,
              env,
              now,
              row,
              user,
              row.recoveryCodes ? { recoveryCodes: row.recoveryCodes } : {}
            );
          }
        } else {
          const row = await verify(code, env, now);
          response = json({
            token: await issueSession(env, row.generation, now, request),
            version: row.version,
            exists: !!row.object_key,
            usersEnabled: false
          });
        }
      } else if (path === '/api/share/open') {
        // Public on purpose: the recipient has no account. The link id is 128 random bits and works once.
        response = await handleShareAPI(request, env, now, null, {
          fail,
          json,
          body: () => smallJSON(request, 256),
          digest,
          random
        });
      } else if (
        path === '/api/edr' ||
        path.startsWith('/api/edr/') ||
        path.startsWith('/api/agents') ||
        path.startsWith('/api/agent/') ||
        path.startsWith('/api/remote/') ||
        path === '/api/scans' ||
        path.startsWith('/api/scans/')
      ) {
        response = await handleAgentAPI(request, env, now, {
          fail,
          json,
          random,
          digest,
          authorize,
          storageKey,
          scanSpec
        });
      } else {
        const session = await authorize(request, env, now);
        if (path === '/api/me' || path === '/api/users' || path.startsWith('/api/users/')) {
          response = await handleUsersAPI(request, env, now, session, {
            fail,
            json,
            body: () =>
              smallJSON(
                request,
                path === '/api/users/permissions' || path.startsWith('/api/users/groups') ? 256 * 1024 : 2048
              ),
            random,
            pinHash,
            verifyPIN: verify,
            issueSession,
            digest,
            purgeVault: id => purgePersonalVault(id, env)
          });
          const action = path.slice('/api/users/'.length);
          if (response.ok && request.method === 'POST' && ACCOUNT_ACTIONS.has(action))
            await logEvent(env, now, {
              level: 'warning',
              kind: 'account',
              details: { user: session.auditTarget, by: session.user.username, action: session.auditAction || action, ip: session.access.ip }
            });
        } else if (path === '/api/website/stats' || path === '/api/website/origins' || path === '/api/website/log')
          response = await handleWebsiteAPI(request, env, now, session, { fail, json, body: () => smallJSON(request, 2048) });
        else if (path === '/api/service/usage') response = await handleServiceAPI(request, env, now, session, { fail, json });
        else if (path === '/api/access' || path.startsWith('/api/access/'))
          response = await handleAccessAPI(request, env, now, session, { fail, json, body: () => smallJSON(request) });
        else if (path === '/api/logout' && request.method === 'POST') {
          await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(session.hash).run();
          await logEvent(env, now, { kind: 'logout', details: { user: session.user.username, ip: session.access.ip } });
          await stopRemoteOwners(env, [{ token_hash: session.hash }], now);
          response = json({ ok: true });
        } else if (path === '/api/share/create' || path === '/api/share/revoke')
          response = await handleShareAPI(request, env, now, session, {
            fail,
            json,
            body: () => smallJSON(request, path === '/api/share/create' ? 32 * 1024 : 256),
            digest,
            random
          });
        else if (path === '/api/logs' && request.method === 'GET') {
          if (!administrator(session.user, now)) fail(403, 'Le journal est réservé aux administrateurs.');
          await retainRecentLogs(env, now);
          const params = new URL(request.url).searchParams,
            before = params.has('before') ? Number(params.get('before')) : null;
          response = json({
            events: await listEvents(env, {
              before: Number.isSafeInteger(before) ? before : null,
              kind: params.get('kind') || null,
              limit: 100
            }),
            integrity: params.has('before') ? undefined : await verifyJournal(env)
          });
        } else if (path === '/api/client-error' && request.method === 'POST') {
          // A script error seen in someone's browser, so it shows in the journal instead of going unnoticed.
          const value = await smallJSON(request, 4096),
            text = (field, size) => String(value?.[field] || '').replace(/[\u0000-\u001f]/g, ' ').slice(0, size);
          await logEvent(env, now, {
            level: 'error',
            kind: 'client-error',
            details: { by: session.user?.username, message: text('message', 300), where: text('where', 200), page: text('page', 60) }
          });
          response = json({ ok: true });
        } else if (path.startsWith('/api/domain/')) {
          if (!can(session.user, request.method === 'GET' ? 'domain.read' : 'domain.edit', now)) fail(403, 'La gestion du domaine est réservée aux comptes autorisés.');
          try {
            response = await handleDomainZoneAPI(request, env, now, session, { fail, json, body: () => smallJSON(request, path === '/api/domain/import' ? 65536 : 4096) });
          } catch (error) {
            if (error.ovh) fail(error.ovh === 403 ? 403 : 502, error.message);
            throw error;
          }
        } else if (path === '/api/domain-check' && request.method === 'GET') {
          const name = domainName(new URL(request.url).searchParams.get('name'));
          if (!name) fail(400, 'Nom de domaine invalide.');
          response = json(await domainCheck(name));
        } else if (['/api/link-check', '/api/ip-check', '/api/public-scan'].includes(path) && request.method === 'POST') {
          const data = await smallJSON(request, 4096);
          if (path === '/api/public-scan' && !can(session.user, 'edr.manage', now)) fail(403, 'Le scan de l’adresse publique est réservé aux comptes qui gèrent la protection.');
          try {
            if (path === '/api/link-check') response = json(await checkLink(String(data.value || '').slice(0, 2000), env, now));
            else if (path === '/api/ip-check') response = json(await checkAddress(data.value, env, now));
            else response = json(await scanPublicPorts(requestIP(request), env.TCP_CONNECT || (await import('cloudflare:sockets')).connect));
          } catch (error) {
            fail(400, error instanceof TypeError ? 'Lien ou adresse invalide.' : error.message);
          }
        } else if (path.startsWith('/api/outside/') && request.method === 'POST') {
          const data = await smallJSON(request, 4096);
          let result;
          try {
            result = await handleOutsideAPI(path, data, env, session.user, administrator(session.user, now), now, fail);
          } catch (error) {
            if (error.status) throw error;
            fail(502, error.name === 'TimeoutError' ? 'Le service extérieur ne répond pas.' : error.message);
          }
          if (!result) fail(404, 'Route inconnue.');
          response = json(result);
        } else if (path === '/api/touch' && request.method === 'POST')
          response = json({ ok: true, user: session.user });
        else if (path === '/api/storage/usage' && request.method === 'GET') {
          const row = await state(env);
          if (!row.users_enabled) fail(409, 'Active les comptes pour consulter la répartition des espaces.');
          if (!row.object_key)
            response = json(
              workspaceUsage(
                { version: 2, items: [], folders: await allVaultHomes(env), settings: [], activity: [] },
                session.user,
                now
              )
            );
          else {
            const snapshot = await canonicalSnapshot(row, env);
            response = json({ ...workspaceUsage(snapshot.source, session.user, now), version: row.version });
          }
        } else if (path === '/api/vault' && request.method === 'GET') {
          const row = await state(env);
          if (!row.object_key)
            fail(404, 'Ouvre d’abord WolfGuard sur ton appareil principal pour transférer tes données.');
          // Version check: a client that already holds this version learns it without the server
          // decrypting, filtering and re-encrypting the whole workspace (the browser asks every 10 seconds).
          const have = new URL(request.url).searchParams.get('have');
          if (/^\d{1,15}$/.test(have || '') && Number(have) === row.version)
            response = new Response(null, { status: 204, headers: { 'X-WG-Version': String(row.version) } });
          else if (row.users_enabled) {
            const scoped = await scopedSnapshot(row, env, session.user, now);
            await settle(() => keepDailyCopy(env, scoped.source, now));
            response = json(await sealEnvelope(scoped.visible, scoped.delivery, scoped.revision));
            response.headers.set('X-WG-Version', String(row.version));
          } else {
            const object = await env.BUCKET.get(row.object_key);
            if (!object?.body) fail(503, 'Copie distante indisponible.');
            const { body, length } = await decryptedStream(object, env);
            response = new Response(body, {
              headers: {
                'Content-Type': 'application/json',
                'Content-Length': String(length),
                'X-WG-Version': String(row.version)
              }
            });
          }
        } else if (path === '/api/restore' && request.method === 'GET') {
          if (!administrator(session.user, now)) fail(403, 'La restauration est réservée aux administrateurs.');
          const row = await state(env);
          if (!row.users_enabled || !row.object_key) fail(409, 'Restauration disponible avec les comptes activés.');
          response = json(await restoreView(row, env, session.user, now, new URL(request.url).searchParams.get('day')));
        } else if (path === '/api/workspace/rotate-key' && request.method === 'POST') {
          if (!administrator(session.user, now)) fail(403, 'Réservé aux administrateurs.');
          const { code } = await smallJSON(request),
            user = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(session.user.id).first();
          await verify(code, env, now, user);
          await rotateWorkspaceKey(env, now);
          await logEvent(env, now, { level: 'warning', kind: 'key-rotated', details: { by: session.user.username } });
          response = json({ ok: true });
        } else if (path === '/api/vault' && request.method === 'PUT')
          response = await putSnapshot(request, env, session, now);
        else if (path === '/api/rotation' && request.method === 'POST') {
          if ((await state(env)).owner_user_id)
            fail(409, 'Modifie ton code personnel depuis les paramètres de sécurité.');
          const { oldCode, newCode, version } = await smallJSON(request);
          if (!codeOK(newCode)) fail(400, 'Choisis un code de 8 chiffres.');
          const row = await verify(oldCode, env, now);
          if (row.version !== version || row.generation !== session.generation)
            fail(409, 'La copie distante a changé. Rouvre WolfGuard.');
          const token = random(32),
            salt = random(16),
            hash = await pinHash(newCode, salt, env);
          await env.DB.batch([
            env.DB.prepare('DELETE FROM rotations WHERE expires_at<=?').bind(now),
            env.DB.prepare(
              'INSERT INTO rotations (token_hash,pin_salt,pin_hash,generation,version,expires_at) VALUES (?,?,?,?,?,?)'
            ).bind(await digest(token), salt, hash, row.generation, row.version, now + 60000)
          ]);
          response = json({ rotation: token });
        } else fail(404, 'Adresse inconnue.');
      }
    }
  } catch (error) {
    if (env.DEBUG_TEST_ERRORS) console.error(error);
    if (error instanceof Failure) response = json({ error: error.message, ...error.extra }, error.status);
    else {
      // Unexpected failure: keep a reference for support, never internal details.
      const reference = random(4),
        path = new URL(request.url).pathname;
      console.error(
        JSON.stringify({ reference, path, name: error?.name, message: String(error?.message || '').slice(0, 300) })
      );
      await logEvent(env, clock(), {
        level: 'error',
        kind: 'error',
        details: { reference, path, name: error?.name || 'Error', message: String(error?.message || '').slice(0, 300) }
      });
      response = json(
        { error: 'Stockage partagé temporairement indisponible. Référence : ' + reference + '.', reference },
        503
      );
    }
  }
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'no-store, max-age=0');
  headers.set('Pragma', 'no-cache');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('Vary', 'Origin');
  headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet');
  headers.set(
    'Content-Security-Policy',
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
  );
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (new URL(request.url).protocol === 'https:')
    headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  if (cors) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
    headers.set(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, X-WG-Version, X-WG-Size, X-WG-Rotation, X-WG-Activation, X-WG-Activity'
    );
    headers.set('Access-Control-Expose-Headers', 'X-WG-Version, Retry-After');
  }
  if (response.status === 429 || response.status === 401) {
    const data = await response
      .clone()
      .json()
      .catch(() => null);
    if (Number.isSafeInteger(data?.retryAfter) && data.retryAfter > 0)
      headers.set('Retry-After', String(data.retryAfter));
  }
  return new Response(response.body, { status: response.status, headers });
}
