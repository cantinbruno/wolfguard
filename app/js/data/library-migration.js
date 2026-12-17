'use strict';

// Shared by the application and the SQLite maintenance command. Planning never writes.
function buildUnifiedLibraryMigration(snapshot, stamp = now()) {
  const {
    items = [], folders = [], settings = []
  } = snapshot;
  const candidates = folders.filter(folder => !isDeleted(folder) && LIBRARY_SECTIONS.includes(folder.section));
  const byId = new Map(candidates.map(folder => [folder.id, folder]));
  const paths = new Map();
  const aliases = new Map();
  const canonical = new Map();
  const operations = [];
  const summary = {
    normalizedItems: 0,
    updatedFolders: 0,
    mergedFolders: 0,
    movedItems: 0
  };

  function folderPath(folder, seen = new Set()) {
    if (paths.has(folder.id)) return paths.get(folder.id);
    if (seen.has(folder.id)) throw new Error('Cycle dans les dossiers : migration annulée.');
    seen.add(folder.id);
    const parent = byId.get(folder.parentId);
    const name = String(folder.name).normalize('NFKC').trim().toLocaleLowerCase('fr');
    const path = (parent ? folderPath(parent, seen) : '') + '/' + JSON.stringify(name);
    paths.set(folder.id, path);
    return path;
  }

  // Preserve existing library IDs when several legacy sections contain the same path.
  candidates.sort((a, b) => Number(b.section === 'library') - Number(a.section === 'library') || a.id.localeCompare(b.id));
  for (const folder of candidates) {
    const path = folderPath(folder);
    if (!canonical.has(path)) canonical.set(path, folder.id);
    aliases.set(folder.id, canonical.get(path));
  }

  for (const folder of candidates) {
    const target = aliases.get(folder.id);
    const parent = aliases.get(folder.parentId) || folder.parentId || null;
    const normalized = {
      ...folder,
      section: 'library',
      parentId: parent === target ? null : parent,
      ...(target !== folder.id ? {
        deletedAt: stamp,
        mergedInto: target
      } : {})
    };
    if (JSON.stringify(folder) === JSON.stringify(normalized)) continue;
    operations.push({
      action: 'put',
      store: 'folders',
      record: normalized
    });
    summary.updatedFolders++;
    if (target !== folder.id) summary.mergedFolders++;
  }

  if (summary.updatedFolders && !settings.some(record => record.key === 'unified-library-original-folders-v1')) {
    operations.unshift({
      action: 'put',
      store: 'settings',
      record: {
        key: 'unified-library-original-folders-v1',
        value: {
          at: stamp,
          folders: candidates,
          itemFolders: items.map(item => ({
            id: item.id,
            folderId: item.folderId || null
          }))
        }
      }
    });
  }

  for (const item of items) {
    let normalized = normalizeLibraryItem(item);
    if (normalized !== item) summary.normalizedItems++;
    const target = aliases.get(item.folderId);
    if (target && target !== item.folderId) {
      normalized = {
        ...normalized,
        folderId: target
      };
      summary.movedItems++;
    }
    if (normalized !== item) operations.push({
      action: 'put',
      store: 'items',
      record: normalized
    });
  }

  return {
    operations,
    summary
  };
}

let libraryMigration = null;
async function ensureUnifiedLibrary() {
  if (libraryMigration) return libraryMigration;

  libraryMigration = (async () => {
    const migrationDatabase=db,migrationKey=state.vaultKey;
    const [items, folders, settings, activity] = await Promise.all([all('items'), all('folders'), all('settings'), all('activity')]);
    const source = {
      items,
      folders,
      settings,
      activity
    };
    const unified=buildUnifiedLibraryMigration(source);
    const normalized={};
    for(const store of ['items','folders','settings','activity']){
      const field=store==='settings'?'key':'id',records=new Map(source[store].map(record=>[record[field],record]));
      for(const operation of unified.operations)if(operation.store===store)records.set(operation.record[field],operation.record);
      normalized[store]=[...records.values()];
    }
    const cleanupOperations=[];
    for(const buildCleanup of [buildMemoMailCleanup,buildMemoFormCleanup]){
      const cleanup=buildCleanup(normalized);cleanupOperations.push(...cleanup.operations);
      for(const operation of cleanup.operations){
        const field=operation.store==='settings'?'key':'id',rows=normalized[operation.store],index=rows.findIndex(row=>row[field]===(operation.record?.[field]||operation.id));
        if(operation.action==='delete'){if(index>=0)rows.splice(index,1);}
        else if(index>=0)rows[index]=operation.record;
        else rows.push(operation.record);
      }
    }
    const organization=buildMemoFolderOrganization(normalized);
    for(const operation of organization.operations) {
      const field=operation.store==='settings'?'key':'id',rows=normalized[operation.store],index=rows.findIndex(row=>row[field]===operation.record[field]);
      if(index>=0)rows[index]=operation.record;else rows.push(operation.record);
    }
    const technology=buildProcedureTechnologyOrganization(normalized);
    for(const operation of technology.operations) {
      const field=operation.store==='settings'?'key':'id',rows=normalized[operation.store],index=rows.findIndex(row=>row[field]===operation.record[field]);
      if(index>=0)rows[index]=operation.record;else rows.push(operation.record);
    }
    const consolidation=buildLibraryConsolidation(normalized);
    for(const operation of consolidation.operations) {
      const field=operation.store==='settings'?'key':'id',rows=normalized[operation.store],index=rows.findIndex(row=>row[field]===operation.record[field]);
      if(index>=0)rows[index]=operation.record;else rows.push(operation.record);
    }
    const referenceVersion=Number(normalized.settings.find(row=>row.key===MEMO_REFERENCES_SETTING)?.value)||0;
    const references=referenceVersion>=MEMO_REFERENCES_VERSION?{operations:[]}:buildMemoReferences(normalized,referenceVersion<1?await loadProtocolReference():null);
    for(const operation of references.operations) {
      const field=operation.store==='settings'?'key':'id',rows=normalized[operation.store],index=rows.findIndex(row=>row[field]===operation.record[field]);
      if(index>=0)rows[index]=operation.record;else rows.push(operation.record);
    }
    const citations=buildMemoCitationCleanup(normalized);
    for(const operation of citations.operations) {
      const field=operation.store==='settings'?'key':'id',rows=normalized[operation.store],index=rows.findIndex(row=>row[field]===operation.record[field]);
      if(index>=0)rows[index]=operation.record;else rows.push(operation.record);
    }
    // The Age of Empires guides (60 KB) are loaded only for a workspace that has not received them yet.
    const aoe4Done=Number(normalized.settings?.find(row=>row.key==='aoe4-civilizations-guide-version')?.value)>=1;
    const troopsDone=Number(normalized.settings?.find(row=>row.key==='aoe4-malians-troops')?.value)>=7;
    if((!aoe4Done||!troopsDone)&&typeof buildAOE4Civilizations!=='function')await loadAppScript('js/data/aoe4-civilizations.js');
    const aoe4=aoe4Done?{operations:[]}:buildAOE4Civilizations(normalized),templates=buildMemoTemplates(normalized);
    // The troop sheet sees the guides added just above, so a new workspace receives both at once.
    const added=aoe4.operations.filter(row=>row.store==='items').map(row=>row.record);
    const troops=troopsDone?{operations:[]}:buildAOE4MalianTroops({...normalized,items:[...added,...normalized.items.filter(item=>!added.some(row=>row.id===item.id))]});
    if(db!==migrationDatabase||state.vaultKey!==migrationKey)throw new Error('Session modifiée pendant la préparation des référentiels.');
    const operations=[...unified.operations,...cleanupOperations,...organization.operations,...technology.operations,...consolidation.operations,...references.operations,...citations.operations,...aoe4.operations,...troops.operations,...templates.operations];
    if (!operations.length) return;
    if (db?.native) {
      await db.batch(operations);
      return;
    }

    await new Promise((resolve, reject) => {
      const transaction = db.transaction(['items', 'folders', 'settings', 'activity'], 'readwrite');
      for (const operation of operations) {
        if(operation.action==='delete')transaction.objectStore(operation.store).delete(operation.id);
        else transaction.objectStore(operation.store).put(operation.record);
      }
      transaction.oncomplete = () => {
        resetSettingsCache();
        window.workspaceSearch?.invalidate();
        schedulePortableSave();
        resolve();
      };
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => reject(transaction.error);
    });
  })();

  try {
    await libraryMigration;
  } finally {
    libraryMigration = null;
  }
}
