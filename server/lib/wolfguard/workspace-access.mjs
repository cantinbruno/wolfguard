import { openWorkspaceKey } from './workspace-key.mjs';
import { can, canRecord, recordLevel, recordSection, isVaultHome, folderById } from './permissions.mjs';
const encoder = new TextEncoder(),
  decoder = new TextDecoder('utf-8', { fatal: true });
// Multi-megabyte payloads go through these on every request: the platform's native codec is used when it
// exists, otherwise plain loops (spreading arguments or Uint8Array.from with a callback is several times slower).
const from64 = value => {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(value);
  const text = atob(value),
    bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index++) bytes[index] = text.charCodeAt(index);
  return bytes;
};
const to64 = value => {
  const bytes = new Uint8Array(value);
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  return btoa(text);
};
const keyFor = material =>
  crypto.subtle.importKey('raw', from64(material.key), 'AES-GCM', false, ['encrypt', 'decrypt']);
const aad = env =>
  encoder.encode(
    env.version === 3
      ? JSON.stringify([env.format, env.version, env.cipher, env.kdf, env.iterations, env.revision, env.salt, env.iv])
      : `${env.format}|${env.version}|AES-256-GCM|PBKDF2-SHA256`
  );
export async function canonicalMaterial(row, env) {
  return openWorkspaceKey(row, env);
}
export async function deliveryMaterial(row, user, env) {
  const material = await canonicalMaterial(row, env);
  if (!user) return material;
  const raw = await crypto.subtle.importKey('raw', from64(material.key), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign'
  ]);
  const derive = label =>
    crypto.subtle.sign(
      'HMAC',
      raw,
      encoder.encode('WolfGuard scoped workspace v1:' + user.id + ':' + (user.permission_revision || 1) + ':' + label)
    );
  return { key: to64(await derive('key')), salt: to64(new Uint8Array(await derive('salt')).slice(0, 16)) };
}
export async function openEnvelope(envelope, material) {
  if (
    !envelope ||
    envelope.format !== 'wolfguard-workspace' ||
    ![2, 3].includes(envelope.version) ||
    envelope.cipher !== 'AES-256-GCM' ||
    envelope.kdf !== 'PBKDF2-SHA256' ||
    envelope.salt !== material.salt ||
    !Number.isSafeInteger(envelope.revision) ||
    envelope.revision < 1 ||
    from64(envelope.iv).length !== 12
  )
    throw new Error('Copie chiffrée invalide.');
  const bytes = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: from64(envelope.iv), additionalData: aad(envelope) },
      await keyFor(material),
      from64(envelope.data)
    )
  );
  try {
    return JSON.parse(decoder.decode(bytes));
  } finally {
    bytes.fill(0);
  }
}
export async function sealEnvelope(payload, material, revision) {
  const envelope = {
    format: 'wolfguard-workspace',
    version: 3,
    cipher: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: 600000,
    revision,
    salt: material.salt,
    iv: to64(crypto.getRandomValues(new Uint8Array(12)))
  };
  const bytes = encoder.encode(JSON.stringify(payload));
  try {
    return {
      ...envelope,
      data: to64(
        await crypto.subtle.encrypt(
          { name: 'AES-GCM', iv: from64(envelope.iv), additionalData: aad(envelope) },
          await keyFor(material),
          bytes
        )
      )
    };
  } finally {
    bytes.fill(0);
  }
}
async function rewrap(blob, from, to, stable = false) {
  if (!blob) return blob;
  const plain = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(blob.iv) },
      await keyFor(from),
      new Uint8Array(blob.data)
    )
  );
  try {
    // Stable scoped ciphertext avoids false shared-edit conflicts. The keyed hash
    // includes the entire authenticated source blob; changed content changes IV.
    const hmac = stable
      ? await crypto.subtle.importKey('raw', from64(to.key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
      : null;
    const iv = stable
      ? new Uint8Array(
          await crypto.subtle.sign(
            'HMAC',
            hmac,
            encoder.encode('WolfGuard nested projection v1:' + JSON.stringify(blob))
          )
        ).slice(0, 12)
      : crypto.getRandomValues(new Uint8Array(12));
    return {
      iv: [...iv],
      data: [...new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFor(to), plain))]
    };
  } finally {
    plain.fill(0);
  }
}
// Key rotation: the only fields sealed with the workspace key inside the payload are the vault blobs.
export async function rekeyWorkspace(source, from, to) {
  const items = [];
  for (const row of source.items) {
    if (row.type !== 'vault' || !(row.vaultBlobEnc || row.passwordEnc)) items.push(row);
    else items.push({ ...row, vaultBlobEnc: await rewrap(row.vaultBlobEnc, from, to), passwordEnc: await rewrap(row.passwordEnc, from, to) });
  }
  return { ...source, items };
}
const secretFields = ['vaultBlobEnc', 'passwordEnc', 'username', 'password', 'url', 'host', 'notes', 'custom'];
// Unchanged records of a partial save are the very same objects: no need to serialise them to compare.
export const same = (a, b) => a === b || JSON.stringify(stable(a)) === JSON.stringify(stable(b));
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(key => [key, stable(value[key])])
    );
  return value;
}
export function validateWorkspace(payload) {
  if (
    !payload ||
    payload.version !== 2 ||
    !['items', 'folders', 'settings', 'activity'].every(k => Array.isArray(payload[k]))
  )
    throw new Error('Le propriétaire doit mettre à jour cette copie de WolfGuard.');
  for (const collection of ['items', 'folders', 'activity']) {
    const seen = new Set();
    for (const row of payload[collection]) {
      if (
        !row ||
        typeof row !== 'object' ||
        typeof row.id !== 'string' ||
        !/^[A-Za-z0-9_-]{1,200}$/.test(row.id) ||
        seen.has(row.id)
      )
        throw new Error('Identifiant de donnée invalide.');
      seen.add(row.id);
    }
  }
  return payload;
}
// A save may carry only what changed: records to put and ids to delete per collection, relative to the version
// the user currently sees. The result is the same full workspace a complete save would have sent, and it goes
// through exactly the same permission checks (mergeScopedWorkspace).
const PATCH_COLLECTIONS = [
  ['items', 'id'],
  ['folders', 'id'],
  ['activity', 'id'],
  ['settings', 'key']
];
// The same patch format, computed between two full workspaces (what a save changed, record by record).
export function diffWorkspace(before, after) {
  const patch = { version: 2, patch: 1 };
  for (const [name, field] of PATCH_COLLECTIONS) {
    const old = new Map(before[name].map(row => [row[field], row])),
      seen = new Set(),
      puts = [];
    for (const row of after[name]) {
      seen.add(row[field]);
      const previous = old.get(row[field]);
      if (previous !== row && !same(previous, row)) puts.push(row);
    }
    patch[name] = puts;
    patch[name + 'Delete'] = [...old.keys()].filter(id => !seen.has(id));
  }
  return patch;
}
export function applyWorkspacePatch(visible, patch) {
  if (!patch || patch.patch !== 1 || patch.version !== 2) throw new Error('Correctif invalide.');
  const result = { ...visible };
  for (const [name, field] of PATCH_COLLECTIONS) {
    const puts = patch[name],
      deletions = patch[name + 'Delete'];
    if (!Array.isArray(puts) || !Array.isArray(deletions) || puts.length > 100000 || deletions.length > 100000)
      throw new Error('Correctif invalide.');
    const replaced = new Map();
    for (const row of puts) {
      if (!row || typeof row !== 'object' || typeof row[field] !== 'string' || replaced.has(row[field]))
        throw new Error('Correctif invalide.');
      replaced.set(row[field], row);
    }
    const removed = new Set();
    for (const id of deletions) {
      if (typeof id !== 'string' || replaced.has(id)) throw new Error('Correctif invalide.');
      removed.add(id);
    }
    const kept = [],
      seen = new Set();
    for (const row of visible[name]) {
      seen.add(row[field]);
      if (removed.has(row[field])) continue;
      kept.push(replaced.has(row[field]) ? replaced.get(row[field]) : row);
    }
    for (const [id, row] of replaced) if (!seen.has(id)) kept.push(row);
    result[name] = kept;
  }
  return result;
}
export async function projectWorkspace(source, user, master, delivery, now) {
  validateWorkspace(source);
  const folders = source.folders
      .filter(row => recordLevel(user, row, 'folders', source.folders, now) !== 'deny')
      .map(row => structuredClone(row)),
    folderIds = new Set(folders.map(row => row.id));
  const items = source.items
      .filter(row => recordLevel(user, row, 'items', source.folders, now) !== 'deny')
      .map(row => structuredClone(row)),
    itemIds = new Set(items.map(row => row.id));
  for (const row of folders) {
    row.accessLevel = recordLevel(user, row, 'folders', source.folders, now);
    if (row.parentId && !folderIds.has(row.parentId)) row.parentId = null;
  }
  for (const row of items) {
    row.accessLevel = recordLevel(user, row, 'items', source.folders, now);
    if (row.folderId && !folderIds.has(row.folderId)) row.folderId = null;
    if (row.linkedItemIds) row.linkedItemIds = row.linkedItemIds.filter(id => itemIds.has(id));
    if (row.type === 'vault') {
      if (!canRecord(user, row, 'items', source.folders, 'secrets', now)) {
        for (const field of secretFields) delete row[field];
        row.secretsRestricted = true;
      } else {
        if (row.vaultBlobEnc) row.vaultBlobEnc = await rewrap(row.vaultBlobEnc, master, delivery, true);
        if (row.passwordEnc) row.passwordEnc = await rewrap(row.passwordEnc, master, delivery, true);
      }
    }
  }
  return {
    version: 2,
    items,
    folders,
    settings: source.settings
      .filter(
        row =>
          user.role === 'admin' ||
          (row.key === 'ecommerce' && can(user, 'ecommerce.read', now)) ||
          (row.key === 'projet.ideas' && can(user, 'projet.read', now)) ||
          /^(?:memo-[a-z-]+-version|procedure-[a-z-]+-version|autoLockMinutes|theme|fontSize|density)$/.test(row.key)
      )
      .map(row => structuredClone(row)),
    activity: source.activity.filter(row => row.itemId && itemIds.has(row.itemId)).map(row => structuredClone(row))
  };
}
// Written by any account and shown to all of them: only the expected fields, within the limits of the form.
const validIdeas = ideas =>
  Array.isArray(ideas) &&
  ideas.length <= 500 &&
  new Set(ideas.map(idea => idea?.id)).size === ideas.length &&
  ideas.every(
    idea =>
      Object.keys(idea || {}).every(key => ['id', 'title', 'note'].includes(key)) &&
      typeof idea?.id === 'string' && /^[\w-]{1,64}$/.test(idea.id) &&
      typeof idea.title === 'string' && idea.title.trim() && idea.title.length <= 120 &&
      (idea.note === undefined || (typeof idea.note === 'string' && idea.note.length <= 1000))
  );
function denied(fail) {
  fail(403, 'Cette modification dépasse les droits accordés à ton compte.', { code: 'PERMISSION_DENIED' });
}
export async function mergeScopedWorkspace(source, visible, wanted, user, master, delivery, now, fail) {
  try {
    validateWorkspace(wanted);
  } catch (error) {
    fail(400, error.message);
  }
  const output = { ...source, items: [...source.items], folders: [...source.folders], activity: [...source.activity] };
  const visibleIds = new Set(visible.items.map(row => row.id));
  const allowedTargets = new Set([...visibleIds, ...wanted.items.map(row => row.id)]);
  for (const collection of ['folders', 'items']) {
    const oldMap = new Map(visible[collection].map(row => [row.id, row])),
      newMap = new Map(wanted[collection].map(row => [row.id, row])),
      canonical = new Map(source[collection].map(row => [row.id, row]));
    for (const id of new Set([...oldMap.keys(), ...newMap.keys()])) {
      const before = oldMap.get(id),
        after = newMap.get(id);
      if (same(before, after)) continue;
      if (isVaultHome(id)) denied(fail);
      if (after && ['systemVaultHome', 'ownerUserId'].some(field => !same(before?.[field], after[field]))) denied(fail);
      if (!before && canonical.has(id)) denied(fail);
      const section = recordSection(before || after, collection);
      if (before && after && recordSection(after, collection) !== section) denied(fail);
      const action = !before ? 'create' : !after || !!before.deletedAt !== !!after.deletedAt ? 'delete' : 'edit';
      if (
        (before && !canRecord(user, canonical.get(id), collection, source.folders, action, now)) ||
        (after && !canRecord(user, after, collection, wanted.folders, action, now))
      )
        denied(fail);
      const parentField = collection === 'folders' ? 'parentId' : 'folderId';
      if (after?.[parentField] && after[parentField] !== before?.[parentField]) {
        const destination = wanted.folders.find(row => row.id === after[parentField]);
        if (
          !destination ||
          !can(user, section + '.write', now) ||
          recordLevel(user, destination, 'folders', wanted.folders, now) !== 'write' ||
          recordSection(destination, 'folders') !== section
        )
          denied(fail);
      }
      // A folder operation must never move, delete or expose hidden descendants.
      if (
        collection === 'folders' &&
        before &&
        (!after || before.parentId !== after.parentId || !!before.deletedAt !== !!after.deletedAt)
      ) {
        for (const [kind, rows] of [
          ['folders', source.folders],
          ['items', source.items]
        ])
          for (const row of rows) {
            let parent = kind === 'folders' ? row.parentId : row.folderId;
            const seen = new Set();
            while (parent && !seen.has(parent)) {
              if (parent === id) {
                if (!canRecord(user, row, kind, source.folders, action === 'delete' ? 'delete' : 'edit', now))
                  denied(fail);
                break;
              }
              seen.add(parent);
              parent = folderById(source.folders, parent)?.parentId;
            }
          }
      }
      const index = output[collection].findIndex(row => row.id === id);
      if (!after) {
        output[collection].splice(index, 1);
        continue;
      }
      const next = structuredClone(after),
        original = canonical.get(id);
      delete next.accessLevel;
      delete next.secretsRestricted;
      if (
        before &&
        after[collection === 'items' ? 'folderId' : 'parentId'] ===
          before[collection === 'items' ? 'folderId' : 'parentId']
      ) {
        const field = collection === 'items' ? 'folderId' : 'parentId';
        if (original?.[field] && !before[field]) next[field] = original[field];
      }
      if (collection === 'items') {
        if (after.linkedItemIds)
          next.linkedItemIds = [
            ...new Set([
              ...after.linkedItemIds.filter(target => allowedTargets.has(target)),
              ...(original?.linkedItemIds || []).filter(target => !visibleIds.has(target))
            ])
          ];
        if (section === 'vault')
          for (const field of secretFields) {
            if (same(before?.[field], after[field])) {
              if (original && field in original) next[field] = original[field];
              else delete next[field];
            } else {
              if (!canRecord(user, after, 'items', wanted.folders, 'secrets', now)) denied(fail);
              if (['vaultBlobEnc', 'passwordEnc'].includes(field) && after[field]) {
                try {
                  next[field] = await rewrap(after[field], delivery, master);
                } catch {
                  fail(400, 'Secret chiffré invalide.');
                }
              }
            }
          }
      }
      if (index < 0) output[collection].push(next);
      else output[collection][index] = next;
    }
  }
  // Preferences remain local for members. Shared settings are owner-controlled, except the sales figures, which
  // follow their own right, and the Projet ideas, common to every account. The API keys and the GitHub token never leave the owner's account.
  if (user.role === 'admin') output.settings = structuredClone(wanted.settings);
  else {
    output.settings = source.settings;
    for (const [key, right] of [['ecommerce', 'ecommerce.edit'], ['projet.ideas', 'projet.edit']]) {
      const after = wanted.settings.find(row => row.key === key);
      if (!after || same(visible.settings.find(row => row.key === key), after)) continue;
      if (!can(user, right, now)) denied(fail);
      if (key === 'projet.ideas' && !validIdeas(after.value)) fail(400, 'Liste d’idées invalide.');
      output.settings = [...output.settings.filter(row => row.key !== key), structuredClone(after)];
    }
  }
  const knownActivity = new Set(source.activity.map(row => row.id)),
    // Activity of a record created in this very save is kept too (it is in the output, the user just created it).
    createdIds = new Set(wanted.items.filter(row => !visibleIds.has(row.id) && output.items.some(item => item.id === row.id)).map(row => row.id));
  output.activity.push(
    ...wanted.activity
      .filter(row => !knownActivity.has(row.id) && (visibleIds.has(row.itemId) || createdIds.has(row.itemId)))
      .map(row => structuredClone(row))
  );
  const folderMap = new Map(output.folders.map(row => [row.id, row]));
  for (const folder of output.folders) {
    let id = folder.parentId;
    const seen = new Set([folder.id]);
    while (id) {
      if (
        seen.has(id) ||
        !folderMap.has(id) ||
        recordSection(folderMap.get(id), 'folders') !== recordSection(folder, 'folders')
      )
        fail(400, 'Hiérarchie de dossiers invalide.');
      seen.add(id);
      id = folderMap.get(id).parentId;
    }
  }
  for (const row of output.items)
    if (
      row.folderId &&
      (!folderMap.has(row.folderId) || recordSection(folderMap.get(row.folderId), 'folders') !== recordSection(row))
    )
      fail(400, 'Dossier de destination invalide.');
  return output;
}
