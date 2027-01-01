import { accessibleAgent, administrator } from './agent-access.mjs';
import { can, requirePermission } from './permissions.mjs';
import { userPolicy } from './permission-store.mjs';
import { REACHABLE_MS, REPORT_FRESH_MS, WAKE_MS } from './presence.mjs';
import {
  endpointSnapshot,
  endpointInventory,
  softwareInventory,
  recoveryKeys,
  endpointPolicy,
  endpointHealth,
  independentWindowsProtection,
  DEFAULT_ENDPOINT_POLICY,
  ENDPOINT_COMMANDS,
  ENDPOINT_FIXES,
  AGENT_LOG_MAX_CHARS, webFilterPolicy, endpointTool, toolRows, RESPONSE_TOOLS, NETWORK_TOOLS
} from './endpoint-spec.mjs';

// Command results listed in the console never carry a journal, only its presence.
const withoutLogs = result => {
  if (!result || (typeof result.logs !== 'string' && !Array.isArray(result.rows))) return result;
  const { logs, rows, ...rest } = result;
  return { ...rest, ...(typeof logs === 'string' ? { hasLogs: logs.length > 0 } : { rowCount: rows.length }) };
};
import { antivirusCommand } from './antivirus-spec.mjs';
import { retainRecentLogs, LOG_RETENTION_MS } from './retention.mjs';
import { consultCERTFR, findingOrder } from './certfr.mjs';
import { requestIP } from './access.mjs';
import { logEvent } from './journal.mjs';
import { phoneAlert } from './outside.mjs';

const idOK = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
export const canReadEndpoints = (user, now) =>
  can(user, 'edr.read', now) || (can(user, 'agents.read', now) && can(user, 'scan.vulnerability.read', now));
export async function handleEndpointAPI(request, env, now, h) {
  const { fail, json, body, seal, open, agentAuth, authorize, random, digest } = h,
    url = new URL(request.url),
    path = url.pathname;
  // "Ignore this kind of event": a rule is the hash of provider + title, per poste or for every poste ('*').
  const eventFingerprint = event => digest('event-rule:' + event.provider + '|' + event.title);
  const ignoredFingerprints = async agentId =>
    new Set(
      (
        await env.DB.prepare("SELECT fingerprint FROM endpoint_ignore_rules WHERE agent_id IN (?, '*')").bind(agentId).all()
      ).results.map(row => row.fingerprint)
    );
  // One security policy for every poste: the row id is always 1. Older per-poste rows are ignored.
  const policyFor = async () => {
    const row = await env.DB.prepare('SELECT * FROM endpoint_global_policy WHERE id=1').first();
    return row
      ? { policy: await open(row.policy_cipher, 'global:endpoint-policy'), revision: row.revision }
      : { policy: { ...DEFAULT_ENDPOINT_POLICY }, revision: 0 };
  };
  // The web filter is on with its public lists; it can be switched off poste by poste, or for all ('*').
  const filterOff = async () => {
    const off = new Set((await env.DB.prepare('SELECT agent_id FROM endpoint_filter_off').all()).results.map(row => row.agent_id));
    return { all: off.has('*'), has: id => off.has('*') || off.has(id) };
  };
  const protectionOff = async () =>
    new Set((await env.DB.prepare('SELECT agent_id FROM endpoint_protection_off').all()).results.map(row => row.agent_id));
  // The anti-ransomware rules are on (blocking) unless switched off for the poste.
  const asrOff = async () =>
    new Set((await env.DB.prepare('SELECT agent_id FROM endpoint_asr_off').all()).results.map(row => row.agent_id));
  // Single functions switched off for a poste, as "agentId:name".
  const functionsOff = async () =>
    new Set((await env.DB.prepare('SELECT agent_id,name FROM endpoint_function_off').all()).results.map(row => row.agent_id + ':' + row.name));
  // A poste whose protection is switched off is only observed: no antivirus watch, web filter or automatic settings.
  const postePolicy = (policy, filterIsOff, suspended, rulesOff, off, id) => ({
    ...policy,
    asr: !rulesOff,
    firewall: policy.firewall !== false && !off.has(id + ':firewall'),
    engine: !off.has(id + ':engine'),
    ...(suspended ? { mode: 'observe', realtime: false } : {}),
    webFilter: { ...(policy.webFilter || DEFAULT_ENDPOINT_POLICY.webFilter), enabled: !filterIsOff && !suspended && policy.mode !== 'observe', dns: true, threats: true, phishing: true }
  });
  async function issuerAllowed(command) {
    const row = await env.DB.prepare(
      'SELECT * FROM users WHERE id=? AND disabled_at IS NULL AND credential_pending=0 AND code_version=?'
    )
      .bind(command.requested_by, command.user_version)
      .first();
    if (!row) return false;
    const user = { id: row.id, role: row.role, permissions: await userPolicy(row, env) };
    return can(user, 'edr.manage', now) && (await accessibleAgent(env, user, command.agent_id, now, 'edr.manage'));
  }
  async function claim(agent, canEnforce, antivirusCapable = false, pendingCommandId = '') {
    if (pendingCommandId) {
      const pending = await env.DB.prepare(
        'SELECT status,expires_at FROM endpoint_commands WHERE id=? AND agent_id=? AND generation=?'
      )
        .bind(pendingCommandId, agent.id, agent.generation)
        .first();
      if (!pending || ['cancelled', 'expired', 'completed', 'failed'].includes(pending.status))
        return { cancelled: pendingCommandId };
    }
    const running = await env.DB.prepare(
      "SELECT * FROM endpoint_commands WHERE agent_id=? AND status='running' ORDER BY created_at LIMIT 1"
    )
      .bind(agent.id)
      .first();
    if (running && (running.expires_at <= now || !(await issuerAllowed(running)))) {
      await env.DB.prepare("UPDATE endpoint_commands SET status=? WHERE id=? AND status='running'")
        .bind(running.expires_at <= now ? 'expired' : 'cancelled', running.id)
        .run();
      return { cancelled: running.id };
    }
    await env.DB.prepare(
      "UPDATE endpoint_commands SET status='expired' WHERE agent_id=? AND status IN ('queued','running') AND expires_at<=?"
    )
      .bind(agent.id, now)
      .run();
    const current = await env.DB.prepare(
      "SELECT id FROM endpoint_commands WHERE agent_id=? AND status='running' AND expires_at>?"
    )
      .bind(agent.id, now)
      .first();
    if (current) return null;
    const queued = await env.DB.prepare(
      "SELECT * FROM endpoint_commands WHERE agent_id=? AND generation=? AND status='queued' AND expires_at>? AND ((?=1 AND action NOT LIKE 'av-%') OR action='refresh' OR (?=1 AND action LIKE 'av-%')) ORDER BY created_at,id LIMIT 1"
    )
      .bind(agent.id, agent.generation, now, canEnforce ? 1 : 0, antivirusCapable ? 1 : 0)
      .first();
    if (!queued) return null;
    if (!(await issuerAllowed(queued))) {
      await env.DB.prepare("UPDATE endpoint_commands SET status='cancelled' WHERE id=?").bind(queued.id).run();
      return null;
    }
    const lease = random(32),
      claimed = await env.DB.prepare(
        "UPDATE endpoint_commands SET status='running',lease_hash=?,updated_at=? WHERE id=? AND status='queued' AND NOT EXISTS(SELECT 1 FROM endpoint_commands WHERE agent_id=? AND status='running') RETURNING id"
      )
        .bind(await digest(lease), now, queued.id, agent.id)
        .first();
    return claimed ? { id: queued.id, action: queued.action, lease } : null;
  }
  if (path.startsWith('/api/agent/edr/')) {
    const agent = await agentAuth();
    if (request.method !== 'POST') fail(405, 'Méthode inconnue.');
    if (path === '/api/agent/edr/result') {
      // A journal (collect-logs) can be larger than an ordinary result.
      const data = await body(AGENT_LOG_MAX_CHARS * 4 + 16000);
      if (!idOK(data.id) || !/^[a-f0-9]{64}$/.test(data.lease || '') || typeof data.ok !== 'boolean')
        fail(400, 'Résultat de protection invalide.');
      const command = await env.DB.prepare(
        "SELECT * FROM endpoint_commands WHERE id=? AND agent_id=? AND generation=? AND status='running' AND lease_hash=? AND expires_at>?"
      )
        .bind(data.id, agent.id, agent.generation, await digest(data.lease), now)
        .first();
      if (!command) fail(409, 'Cette action n’est plus attribuée au poste.');
      if (!(await issuerAllowed(command))) {
        await env.DB.prepare("UPDATE endpoint_commands SET status='cancelled' WHERE id=?").bind(command.id).run();
        fail(409, 'Les droits de cette action ont changé.');
      }
      const result = {
        ok: data.ok,
        message: typeof data.message === 'string' ? data.message.slice(0, 700) : '',
        code: typeof data.code === 'string' ? data.code.slice(0, 80) : '',
        ...(command.action === 'collect-logs' && typeof data.logs === 'string'
          ? { logs: data.logs.slice(-AGENT_LOG_MAX_CHARS) }
          : {}),
        ...(endpointTool(command.action) ? { rows: toolRows(data.rows) } : {})
      };
      await env.DB.prepare(
        "UPDATE endpoint_commands SET status=?,updated_at=?,result_cipher=? WHERE id=? AND status='running'"
      )
        .bind(data.ok ? 'completed' : 'failed', now, await seal(result, command.id + ':endpoint-result'), command.id)
        .run();
      return json({ ok: true });
    }
    if (path === '/api/agent/edr/software') {
      // The installed-software list is large and changes rarely: it is stored apart from the report and rewritten
      // only when its content changed (or once a day).
      let inventory;
      try {
        inventory = softwareInventory(await body(256000), now);
      } catch (error) {
        fail(400, error.message);
      }
      const written = await env.DB.prepare(
        `INSERT INTO endpoint_software(agent_id,generation,collected_at,received_at,fingerprint,software_cipher)
      SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM scan_agents WHERE id=? AND generation=? AND revoked_at IS NULL)
      ON CONFLICT(agent_id) DO UPDATE SET generation=excluded.generation,collected_at=excluded.collected_at,received_at=excluded.received_at,fingerprint=excluded.fingerprint,software_cipher=excluded.software_cipher
      WHERE excluded.generation=endpoint_software.generation AND excluded.collected_at>endpoint_software.collected_at AND (excluded.fingerprint<>endpoint_software.fingerprint OR excluded.collected_at>endpoint_software.collected_at+79200000)`
      )
        .bind(
          agent.id,
          agent.generation,
          inventory.collectedAt,
          now,
          await digest(JSON.stringify(inventory.items)),
          await seal(inventory, agent.id + ':endpoint-software'),
          agent.id,
          agent.generation
        )
        .run();
      return json({ accepted: !!written.meta?.changes });
    }
    if (path === '/api/agent/edr/recovery') {
      const sent = recoveryKeys(await body(8000));
      if (!sent.length) fail(400, 'Clé de récupération invalide.');
      const row = await env.DB.prepare('SELECT keys_cipher FROM endpoint_recovery_keys WHERE agent_id=?').bind(agent.id).first();
      const stored = row ? await open(row.keys_cipher, agent.id + ':endpoint-recovery') : [];
      // Older keys are kept: a disk image or another volume may still need them.
      const kept = [...sent, ...stored.filter(old => !sent.some(item => item.id === old.id))].slice(0, 20);
      if (JSON.stringify(kept) === JSON.stringify(stored)) return json({ accepted: false });
      await env.DB.prepare(
        `INSERT INTO endpoint_recovery_keys(agent_id,received_at,keys_cipher) VALUES(?,?,?)
        ON CONFLICT(agent_id) DO UPDATE SET received_at=excluded.received_at,keys_cipher=excluded.keys_cipher`
      )
        .bind(agent.id, now, await seal(kept, agent.id + ':endpoint-recovery'))
        .run();
      return json({ accepted: true });
    }
    // Inventory sent by the user's agent while the administrator component reports the protection: it is merged into
    // the stored snapshot without touching what the other component reported.
    if (path === '/api/agent/edr/inventory') {
      const data = await body(64000);
      const inventory = endpointInventory(data?.inventory);
      if (!inventory) fail(400, 'Inventaire invalide.');
      const stored = await env.DB.prepare('SELECT snapshot_cipher FROM endpoint_states WHERE agent_id=? AND generation=?')
        .bind(agent.id, agent.generation)
        .first();
      if (!stored?.snapshot_cipher) return json({ accepted: false });
      const previous = await open(stored.snapshot_cipher, agent.id + ':endpoint-state');
      const cipher = await seal({ ...previous, inventory }, agent.id + ':endpoint-state');
      const written = await env.DB.prepare('UPDATE endpoint_states SET snapshot_cipher=? WHERE agent_id=? AND generation=?')
        .bind(cipher, agent.id, agent.generation)
        .run();
      return json({ accepted: !!written.meta?.changes });
    }
    if (path !== '/api/agent/edr/report') fail(404, 'Adresse de protection inconnue.');
    let snapshot;
    try {
      snapshot = endpointSnapshot(await body(256000), now);
    } catch (error) {
      fail(400, error.message);
    }
    const publicIp = requestIP(request) || '';
    const ignored = await ignoredFingerprints(agent.id);
    if (ignored.size && snapshot.events.length) {
      const kept = [];
      let droppedAlerts = 0;
      for (const event of snapshot.events) {
        if (ignored.has(await eventFingerprint(event))) {
          if (['alert', 'failed'].includes(event.status)) droppedAlerts++;
        } else kept.push(event);
      }
      snapshot = { ...snapshot, events: kept, activeThreats: Math.max(0, snapshot.activeThreats - droppedAlerts) };
    }
    // A report without inventory (older component) never erases the inventory already known for this poste.
    if (!snapshot.inventory) {
      const stored = await env.DB.prepare('SELECT snapshot_cipher FROM endpoint_states WHERE agent_id=? AND generation=?')
        .bind(agent.id, agent.generation)
        .first();
      if (stored?.snapshot_cipher) {
        const previous = await open(stored.snapshot_cipher, agent.id + ':endpoint-state');
        if (previous.inventory) snapshot = { ...snapshot, inventory: previous.inventory };
      }
    }
    const cipher = await seal({ ...snapshot, events: [], publicIp }, agent.id + ':endpoint-state');
    const statements = [
      env.DB.prepare(
        `INSERT INTO endpoint_states(agent_id,generation,collected_at,received_at,snapshot_cipher)
      SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM scan_agents WHERE id=? AND generation=? AND revoked_at IS NULL)
      ON CONFLICT(agent_id) DO UPDATE SET generation=excluded.generation,collected_at=excluded.collected_at,received_at=excluded.received_at,snapshot_cipher=excluded.snapshot_cipher
      WHERE excluded.generation=endpoint_states.generation AND excluded.collected_at>endpoint_states.collected_at`
      ).bind(agent.id, agent.generation, snapshot.collectedAt, now, cipher, agent.id, agent.generation)
    ];
    await retainRecentLogs(env, now);
    // The journal keeps security events only. A purely informational line is stored only to close an alert already stored
    // (same key), and informational rows older than three days are removed.
    const informational = [];
    for (const event of snapshot.events) if (event.status === 'info') informational.push(await digest(agent.id + ':' + event.id));
    const closing = new Set();
    if (informational.length) {
      const known = await env.DB.prepare(
        'SELECT event_key FROM endpoint_events WHERE agent_id=? AND event_key IN (' + informational.map(() => '?').join(',') + ')'
      ).bind(agent.id, ...informational).all();
      for (const row of known.results) closing.add(row.event_key);
    }
    statements.push(
      env.DB.prepare("DELETE FROM endpoint_events WHERE agent_id=? AND status='info' AND received_at<?").bind(agent.id, now - 3 * 24 * 3600 * 1000)
    );
    for (const event of snapshot.events) {
      if (event.occurredAt < now - LOG_RETENTION_MS) continue;
      const key = await digest(agent.id + ':' + event.id);
      if (event.status === 'info' && !closing.has(key)) continue;
      const encrypted = await seal(event, agent.id + ':endpoint-event:' + key);
      statements.push(
        env.DB.prepare(
          `INSERT INTO endpoint_events(agent_id,event_key,occurred_at,received_at,status,severity,event_cipher)
        SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM scan_agents WHERE id=? AND generation=? AND revoked_at IS NULL)
        ON CONFLICT(agent_id,event_key) DO UPDATE SET occurred_at=excluded.occurred_at,received_at=excluded.received_at,status=excluded.status,severity=excluded.severity,event_cipher=excluded.event_cipher,
        acknowledged_at=CASE WHEN endpoint_events.status<>excluded.status THEN NULL ELSE endpoint_events.acknowledged_at END,acknowledged_by=CASE WHEN endpoint_events.status<>excluded.status THEN NULL ELSE endpoint_events.acknowledged_by END
        WHERE excluded.occurred_at>=endpoint_events.occurred_at AND (excluded.status<>endpoint_events.status OR excluded.severity<>endpoint_events.severity OR excluded.occurred_at>endpoint_events.occurred_at)`
        ).bind(
          agent.id,
          key,
          event.occurredAt,
          now,
          event.status,
          event.severity,
          encrypted,
          agent.id,
          agent.generation
        )
      );
    }
    const result = await env.DB.batch(statements),
      policy = await policyFor();
    await phoneAlert(env, snapshot.events.map(event => ({ ...event, id: agent.id + ':' + event.id })), now).catch(() => {});
    policy.policy = postePolicy(policy.policy, (await filterOff()).has(agent.id), (await protectionOff()).has(agent.id), (await asrOff()).has(agent.id), await functionsOff(), agent.id);
    const claimed = await claim(
      agent,
      snapshot.canEnforce,
      snapshot.wolfguardAntivirus?.capable === true,
      snapshot.wolfguardAntivirus?.commandId || ''
    );
    return json({
      accepted: !!result[0]?.meta?.changes,
      ...policy,
      command: claimed?.cancelled ? null : claimed,
      ...(claimed?.cancelled ? { cancelCommand: claimed.cancelled } : {})
    });
  }
  const session = await authorize(request, env, now),
    user = session.user;
  await retainRecentLogs(env, now);
  if (!canReadEndpoints(user, now))
    fail(403, 'Ton compte ne peut pas consulter la protection des postes.', { code: 'PERMISSION_DENIED' });
  // Settings shared by every poste (protection policy, rules for all postes) need the right on every poste.
  const manageEveryPoste = async () => {
    if (administrator(user, now)) return;
    const rows = await env.DB.prepare('SELECT id FROM scan_agents WHERE generation=? AND revoked_at IS NULL')
      .bind(session.generation)
      .all();
    for (const row of rows.results)
      if (!(await accessibleAgent(env, user, row.id, now, 'edr.manage')))
        fail(403, 'Ce réglage s’applique à tous les postes : il faut le droit d’administrer la protection de chacun.', {
          code: 'PERMISSION_DENIED'
        });
  };
  const permit = async (id, action = 'agents.read') => {
    if (!idOK(id)) fail(400, 'Poste invalide.');
    if (!(await accessibleAgent(env, user, id, now, action)))
      fail(403, 'Ce poste ne fait pas partie de tes accès.', { code: 'PERMISSION_DENIED' });
    const agent = await env.DB.prepare('SELECT * FROM scan_agents WHERE id=? AND generation=? AND revoked_at IS NULL')
      .bind(id, session.generation)
      .first();
    if (!agent) fail(404, 'Poste introuvable.');
    return agent;
  };
  if (path === '/api/edr' && request.method === 'GET') {
    const rows = await env.DB.prepare(
      `SELECT a.*,s.snapshot_cipher,s.received_at,s.collected_at,
      (SELECT COUNT(*) FROM endpoint_events e WHERE e.agent_id=a.id AND e.status IN ('alert','failed') AND e.acknowledged_at IS NULL) AS alerts,
      (SELECT COUNT(*) FROM endpoint_events e WHERE e.agent_id=a.id AND e.status IN ('blocked','quarantined','removed','cleaned') AND e.occurred_at>=?) AS blocks
      FROM scan_agents a LEFT JOIN endpoint_states s ON s.agent_id=a.id AND s.generation=a.generation WHERE a.generation=? AND a.revoked_at IS NULL ORDER BY a.created_at DESC LIMIT 200`
    )
      .bind(now - 86400000, session.generation)
      .all();
    const endpoints = [],
      shared = await policyFor(),
      withoutFilter = await filterOff(),
      suspended = await protectionOff(),
      withoutRules = await asrOff(),
      off = await functionsOff();
    // Decode only authorized endpoints. No scan-history or report fan-out.
    for (const row of rows.results) {
      if (!(await accessibleAgent(env, user, row.id, now))) continue;
      const metadata = await open(row.name_cipher, row.id + ':name'),
        snapshot = row.snapshot_cipher
          ? independentWindowsProtection(await open(row.snapshot_cipher, row.id + ':endpoint-state'), now)
          : null,
        online = row.last_seen > now - REACHABLE_MS,
        fresh =
          online &&
          !!row.received_at &&
          now - row.received_at < REPORT_FRESH_MS &&
          now - row.collected_at < REPORT_FRESH_MS;
      endpoints.push({
        id: row.id,
        ...metadata,
        online,
        lastSeen: row.last_seen,
        receivedAt: row.received_at || null,
        collectedAt: row.collected_at || null,
        health: endpointHealth(snapshot, fresh, now),
        snapshot: snapshot ? { ...snapshot, events: undefined } : null,
        alerts: row.alerts,
        blocks: row.blocks,
        policy: postePolicy(shared.policy, withoutFilter.has(row.id), suspended.has(row.id), withoutRules.has(row.id), off, row.id),
        protectionOff: suspended.has(row.id),
        filterAllOff: withoutFilter.all,
        revision: shared.revision
      });
    }
    return json({ endpoints, serverTime: now });
  }
  if (path === '/api/edr/ignore' && request.method === 'GET') {
    const agent = await permit(url.searchParams.get('agentId'));
    const rows = await env.DB.prepare("SELECT * FROM endpoint_ignore_rules WHERE agent_id IN (?, '*') ORDER BY created_at DESC LIMIT 200")
      .bind(agent.id)
      .all();
    return json({
      rules: await Promise.all(
        rows.results.map(async row => ({
          id: row.id,
          scope: row.agent_id === '*' ? 'all' : 'agent',
          createdAt: row.created_at,
          ...(await open(row.label_cipher, row.id + ':endpoint-ignore'))
        }))
      )
    });
  }
  if (path === '/api/edr/software' && request.method === 'GET') {
    const agent = await permit(url.searchParams.get('id'));
    const row = await env.DB.prepare('SELECT * FROM endpoint_software WHERE agent_id=? AND generation=?')
      .bind(agent.id, agent.generation)
      .first();
    if (!row) return json({ available: false });
    return json({
      available: true,
      receivedAt: row.received_at,
      ...(await open(row.software_cipher, agent.id + ':endpoint-software'))
    });
  }
  if (path === '/api/edr/recovery' && request.method === 'GET') {
    const agent = await permit(url.searchParams.get('id'), 'edr.manage');
    requirePermission(user, 'edr.manage', fail, now);
    const row = await env.DB.prepare('SELECT * FROM endpoint_recovery_keys WHERE agent_id=?').bind(agent.id).first();
    if (!row) return json({ keys: [] });
    const { name } = await open(agent.name_cipher, agent.id + ':name');
    await logEvent(env, now, { level: 'warning', kind: 'recovery-key', details: { poste: name, user: user.username } });
    return json({ receivedAt: row.received_at, keys: await open(row.keys_cipher, agent.id + ':endpoint-recovery') });
  }
  if (path === '/api/edr/vulnerabilities' && request.method === 'GET') {
    // Installed software matched against the CERT-FR bulletins already used for network scans. The result is cached
    // per software list (six hours), because consulting the bulletins is slow and the list rarely changes.
    const agent = await permit(url.searchParams.get('id'));
    const software = await env.DB.prepare('SELECT * FROM endpoint_software WHERE agent_id=? AND generation=?')
      .bind(agent.id, agent.generation)
      .first();
    if (!software) return json({ available: false, reason: 'no-software' });
    // The installed system is examined too, from the latest report of the poste.
    const stored = await env.DB.prepare('SELECT snapshot_cipher FROM endpoint_states WHERE agent_id=? AND generation=?').bind(agent.id, agent.generation).first(),
      system = stored?.snapshot_cipher ? (await open(stored.snapshot_cipher, agent.id + ':endpoint-state')).inventory : null,
      fingerprint = software.fingerprint + (system?.os ? '|' + system.os + ' ' + (system.osVersion || '') : '');
    const saved = await env.DB.prepare('SELECT * FROM endpoint_vulnerabilities WHERE agent_id=?').bind(agent.id).first();
    const refresh = url.searchParams.get('refresh') === '1',
      kept = saved && saved.fingerprint === fingerprint ? await open(saved.result_cipher, agent.id + ':endpoint-vulnerabilities') : null;
    // A consultation examines 20 products at a time. While batches remain, each request examines the next one and adds
    // its findings to the stored result; a complete result (or a failed one) is then kept for six hours.
    const continuing = !refresh && kept && kept.status !== 'unavailable' && Number.isSafeInteger(kept.nextOffset) && now - saved.checked_at < 6 * 3600000;
    if (!refresh && kept && kept.status !== 'unavailable' && !continuing && now - saved.checked_at < 6 * 3600000)
      return json({ available: true, cached: true, ...kept });
    if (url.searchParams.get('cached') === '1')
      return kept && kept.status !== 'unavailable' ? json({ available: true, cached: true, ...kept }) : json({ available: false, reason: 'not-computed' });
    const inventory = await open(software.software_cipher, agent.id + ':endpoint-software');
    let result = await consultCERTFR(
      { software: [...(system?.os ? [{ name: system.os, version: system.osVersion, source: 'Système du poste' }] : []), ...inventory.items.map(row => ({ name: row.name, version: row.version, source: 'Inventaire du poste' }))].slice(0, 250) },
      env,
      now,
      { offset: continuing ? kept.nextOffset : 0 }
    );
    if (result.status === 'unavailable') return json({ available: true, cached: false, ...(continuing ? kept : result) });
    if (continuing) {
      const seen = new Set(kept.findings.map(item => item.reference + '|' + item.product + '|' + item.version)),
        findings = [...kept.findings, ...result.findings.filter(item => !seen.has(item.reference + '|' + item.product + '|' + item.version))]
          .sort(findingOrder)
          .slice(0, 150);
      result = {
        ...result,
        products: [...kept.products, ...result.products],
        findings,
        findingsTotal: (kept.findingsTotal || kept.findings.length) + result.findings.length,
        bulletinsExamined: kept.bulletinsExamined + result.bulletinsExamined,
        candidates: kept.candidates + result.candidates,
        omitted: kept.omitted + result.omitted,
        failures: kept.failures + result.failures,
        status: result.nextOffset !== null ? 'partial' : kept.failures + result.failures || kept.omitted + result.omitted ? 'partial' : 'ready'
      };
    }
    if (result.findings.length && result.findings.length === result.findingsTotal) result.findingsOmitted = 0;
    await env.DB.prepare(
      `INSERT INTO endpoint_vulnerabilities(agent_id,fingerprint,checked_at,result_cipher) VALUES(?,?,?,?)
      ON CONFLICT(agent_id) DO UPDATE SET fingerprint=excluded.fingerprint,checked_at=excluded.checked_at,result_cipher=excluded.result_cipher`
    )
      .bind(agent.id, fingerprint, continuing ? saved.checked_at : now, await seal(result, agent.id + ':endpoint-vulnerabilities'))
      .run();
    return json({ available: true, cached: false, ...result });
  }
  if (path === '/api/edr/command-logs' && request.method === 'GET') {
    const commandId = url.searchParams.get('id');
    if (!idOK(commandId)) fail(400, 'Action invalide.');
    const row = await env.DB.prepare(
      "SELECT * FROM endpoint_commands WHERE id=? AND action='collect-logs' AND status='completed'"
    )
      .bind(commandId)
      .first();
    if (!row) fail(404, 'Journal introuvable ou pas encore reçu.');
    await permit(row.agent_id, 'edr.manage');
    requirePermission(user, 'edr.manage', fail, now);
    const result = row.result_cipher ? await open(row.result_cipher, row.id + ':endpoint-result') : null;
    return json({
      id: row.id,
      agentId: row.agent_id,
      receivedAt: row.updated_at,
      logs: typeof result?.logs === 'string' ? result.logs : ''
    });
  }
  // A maintenance tool's status and, once done, its table: polled by the Maintenance tab of the poste record.
  if (path === '/api/edr/command-result' && request.method === 'GET') {
    const commandId = url.searchParams.get('id');
    if (!idOK(commandId)) fail(400, 'Action invalide.');
    const row = await env.DB.prepare('SELECT * FROM endpoint_commands WHERE id=?').bind(commandId).first();
    if (!row || !endpointTool(row.action)) fail(404, 'Action introuvable.');
    await permit(row.agent_id, 'edr.manage');
    requirePermission(user, 'edr.manage', fail, now);
    const result = row.result_cipher ? await open(row.result_cipher, row.id + ':endpoint-result') : null;
    return json({
      id: row.id,
      action: row.action,
      status: row.expires_at <= now && ['queued', 'running'].includes(row.status) ? 'expired' : row.status,
      updatedAt: row.updated_at,
      result
    });
  }
  if (path === '/api/edr/device-advisories' && request.method === 'GET') {
    // Boxes, NAS and printers of the last network survey, matched against the CERT-FR bulletins like installed software.
    const commandId = url.searchParams.get('id');
    if (!idOK(commandId)) fail(400, 'Action invalide.');
    const row = await env.DB.prepare("SELECT * FROM endpoint_commands WHERE id=? AND action='lan-devices' AND status='completed'").bind(commandId).first();
    if (!row) fail(404, 'Relevé du réseau introuvable.');
    await permit(row.agent_id, 'edr.manage');
    requirePermission(user, 'edr.manage', fail, now);
    const rows = (await open(row.result_cipher, row.id + ':endpoint-result')).rows || [];
    return json(
      await consultCERTFR(
        { software: rows.filter(item => item.product).map(item => ({ name: item.product, version: /\b\d+(?:\.\d+){1,3}\b/.exec(item.product)?.[0] || '', source: item.address })) },
        env,
        now
      )
    );
  }
  if (path === '/api/edr/events' && request.method === 'GET') {
    const id = url.searchParams.get('agentId');
    await permit(id);
    const before = url.searchParams.get('beforeAt'),
      key = url.searchParams.get('beforeKey');
    if (before !== null && (!/^[0-9]{1,16}$/.test(before) || !/^[a-f0-9]{64}$/.test(key || '')))
      fail(400, 'Position d’historique invalide.');
    const rows = await env.DB.prepare(
      'SELECT * FROM endpoint_events WHERE agent_id=?' +
        (before !== null ? ' AND (occurred_at<? OR (occurred_at=? AND event_key<?))' : '') +
        ' ORDER BY occurred_at DESC,event_key DESC LIMIT 51'
    )
      .bind(...(before !== null ? [id, Number(before), Number(before), key] : [id]))
      .all();
    const selected = rows.results.slice(0, 50),
      hidden = await ignoredFingerprints(id),
      events = await Promise.all(
        selected.map(async row => ({
          ...(await open(row.event_cipher, id + ':endpoint-event:' + row.event_key)),
          key: row.event_key,
          acknowledgedAt: row.acknowledged_at
        }))
      ).then(async list => {
        const visible = [];
        for (const event of list) if (!hidden.has(await eventFingerprint(event))) visible.push(event);
        return visible;
      });
    const commands = await env.DB.prepare(
      'SELECT * FROM endpoint_commands WHERE agent_id=? ORDER BY created_at DESC LIMIT 10'
    )
      .bind(id)
      .all();
    return json({
      events,
      next:
        rows.results.length > 50
          ? { beforeAt: selected.at(-1).occurred_at, beforeKey: selected.at(-1).event_key }
          : null,
      commands: await Promise.all(
        commands.results.map(async row => ({
          id: row.id,
          action: row.action,
          status: row.expires_at <= now && ['queued', 'running'].includes(row.status) ? 'expired' : row.status,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          // The journal itself is read on demand through /api/edr/command-logs.
          result: row.result_cipher ? withoutLogs(await open(row.result_cipher, row.id + ':endpoint-result')) : null
        }))
      )
    });
  }
  if (request.method !== 'POST') fail(404, 'Adresse de protection inconnue.');
  const data = await body(),
    agent = await permit(data.agentId, path === '/api/edr/acknowledge' ? 'edr.acknowledge' : 'edr.manage');
  // Whoever weakens the protection of a poste, or removes its alerts, leaves a line in the journal.
  const logProtection = async (summary, everyPoste = false) =>
    logEvent(env, now, {
      level: 'warning',
      kind: 'protection',
      details: { poste: everyPoste ? '(tous)' : (await open(agent.name_cipher, agent.id + ':name')).name, by: user.username, summary }
    });
  if (path === '/api/edr/acknowledge') {
    requirePermission(user, 'edr.acknowledge', fail, now);
    if (!/^[a-f0-9]{64}$/.test(data.key || '')) fail(400, 'Alerte invalide.');
    await env.DB.prepare(
      'UPDATE endpoint_events SET acknowledged_at=?,acknowledged_by=? WHERE agent_id=? AND event_key=? AND acknowledged_at IS NULL'
    )
      .bind(now, user.id, agent.id, data.key)
      .run();
    return json({ ok: true });
  }
  if (path === '/api/edr/events/delete') {
    requirePermission(user, 'edr.manage', fail, now);
    const keys = Array.isArray(data.keys) ? [...new Set(data.keys)] : [];
    if (!keys.length || keys.length > 100 || keys.some(key => !/^[a-f0-9]{64}$/.test(key || '')))
      fail(400, 'Sélection d’événements invalide.');
    await env.DB.prepare(
      'DELETE FROM endpoint_events WHERE agent_id=? AND event_key IN (' + keys.map(() => '?').join(',') + ')'
    )
      .bind(agent.id, ...keys)
      .run();
    await logProtection(keys.length + ' événement(s) supprimé(s)');
    return json({ ok: true, deleted: keys.length });
  }
  if (path === '/api/edr/ignore/remove') {
    requirePermission(user, 'edr.manage', fail, now);
    if (!idOK(data.id)) fail(400, 'Règle invalide.');
    const rule = await env.DB.prepare("SELECT agent_id FROM endpoint_ignore_rules WHERE id=? AND agent_id IN (?, '*')").bind(data.id, agent.id).first();
    if (rule?.agent_id === '*') await manageEveryPoste();
    await env.DB.prepare("DELETE FROM endpoint_ignore_rules WHERE id=? AND agent_id IN (?, '*')").bind(data.id, agent.id).run();
    if (rule) await logProtection('exclusion d’alerte retirée', rule.agent_id === '*');
    return json({ ok: true });
  }
  if (path === '/api/edr/ignore') {
    requirePermission(user, 'edr.manage', fail, now);
    if (!/^[a-f0-9]{64}$/.test(data.key || '')) fail(400, 'Événement invalide.');
    const scope = data.scope === 'all' ? 'all' : 'agent';
    if (scope === 'all') await manageEveryPoste();
    const source = await env.DB.prepare('SELECT * FROM endpoint_events WHERE agent_id=? AND event_key=?').bind(agent.id, data.key).first();
    if (!source) fail(404, 'Événement introuvable.');
    const event = await open(source.event_cipher, agent.id + ':endpoint-event:' + source.event_key),
      fingerprint = await eventFingerprint(event),
      owner = scope === 'all' ? '*' : agent.id;
    const count = await env.DB.prepare('SELECT COUNT(*) AS count FROM endpoint_ignore_rules WHERE agent_id=?').bind(owner).first();
    if (count.count >= 200) fail(409, 'Trop de règles d’exclusion : retire-en avant d’en ajouter.');
    const id = random(16);
    await env.DB.prepare(
      'INSERT OR IGNORE INTO endpoint_ignore_rules(id,agent_id,fingerprint,label_cipher,created_by,created_at) VALUES(?,?,?,?,?,?)'
    )
      .bind(id, owner, fingerprint, await seal({ provider: event.provider, title: event.title }, id + ':endpoint-ignore'), user.id, now)
      .run();
    // Events already stored that match the rule are acknowledged, so they stop counting as open alerts.
    const open_ = await env.DB.prepare(
      `SELECT agent_id,event_key,event_cipher FROM endpoint_events WHERE acknowledged_at IS NULL AND status IN ('alert','failed')${scope === 'agent' ? ' AND agent_id=?' : ''} ORDER BY occurred_at DESC LIMIT 1000`
    )
      .bind(...(scope === 'agent' ? [agent.id] : []))
      .all();
    let acknowledged = 0;
    for (const row of open_.results) {
      const stored = await open(row.event_cipher, row.agent_id + ':endpoint-event:' + row.event_key);
      if ((await eventFingerprint(stored)) !== fingerprint) continue;
      await env.DB.prepare('UPDATE endpoint_events SET acknowledged_at=?,acknowledged_by=? WHERE agent_id=? AND event_key=? AND acknowledged_at IS NULL')
        .bind(now, user.id, row.agent_id, row.event_key)
        .run();
      acknowledged++;
    }
    await logProtection('alerte exclue : ' + String(event.title || '').slice(0, 120), scope === 'all');
    return json({ ok: true, acknowledged });
  }
  requirePermission(user, 'edr.manage', fail, now);
  const metadata = await open(agent.name_cipher, agent.id + ':name');
  if (!metadata.capabilities?.includes('endpoint-protection-v1'))
    fail(409, 'Mets à jour cet agent pour gérer sa protection.');
  if (path === '/api/edr/protection') {
    if (typeof data.enabled !== 'boolean') fail(400, 'Réglage de protection invalide.');
    if (data.enabled) await env.DB.prepare('DELETE FROM endpoint_protection_off WHERE agent_id=?').bind(agent.id).run();
    else
      await env.DB.batch([
        env.DB.prepare('INSERT OR REPLACE INTO endpoint_protection_off(agent_id,updated_by,updated_at) VALUES(?,?,?)').bind(agent.id, user.id || '', now),
        env.DB.prepare("UPDATE endpoint_commands SET status='cancelled' WHERE agent_id=? AND action IN ('enable-protection','harden') AND status IN ('queued','running')").bind(agent.id)
      ]);
    await logProtection('protection du poste : ' + (data.enabled ? 'activé' : 'désactivé'));
    return json({ ok: true, enabled: data.enabled });
  }
  if (path === '/api/edr/asr') {
    if (typeof data.enabled !== 'boolean') fail(400, 'Réglage des règles anti-ransomware invalide.');
    if (data.enabled) await env.DB.prepare('DELETE FROM endpoint_asr_off WHERE agent_id=?').bind(agent.id).run();
    else
      await env.DB.prepare('INSERT OR REPLACE INTO endpoint_asr_off(agent_id,updated_by,updated_at) VALUES(?,?,?)')
        .bind(agent.id, user.id || '', now)
        .run();
    await logProtection('règles anti-ransomware : ' + (data.enabled ? 'activé' : 'désactivé'));
    return json({ ok: true, enabled: data.enabled });
  }
  if (path === '/api/edr/function') {
    if (typeof data.enabled !== 'boolean' || !['firewall', 'engine'].includes(data.name)) fail(400, 'Réglage de protection invalide.');
    if (data.enabled) await env.DB.prepare('DELETE FROM endpoint_function_off WHERE agent_id=? AND name=?').bind(agent.id, data.name).run();
    else
      await env.DB.prepare('INSERT OR REPLACE INTO endpoint_function_off(agent_id,name,updated_by,updated_at) VALUES(?,?,?,?)')
        .bind(agent.id, data.name, user.id || '', now)
        .run();
    await logProtection((data.name === 'firewall' ? 'pare-feu : ' : 'antivirus : ') + (data.enabled ? 'activé' : 'désactivé'));
    return json({ ok: true, enabled: data.enabled });
  }
  if (path === '/api/edr/webfilter') {
    const everyPoste = data.all === true;
    if (everyPoste) await manageEveryPoste();
    // The lists common to all postes: only they change, never the rest of the shared policy.
    if (everyPoste && (data.lists || Array.isArray(data.categories))) {
      const shared = await policyFor();
      let webFilter;
      try {
        const { domains, addresses, allow } = data.lists || shared.policy.webFilter;
        webFilter = webFilterPolicy({ ...shared.policy.webFilter, domains, addresses, allow, ...(Array.isArray(data.categories) ? { categories: data.categories } : {}) });
      } catch (error) {
        fail(400, error.message);
      }
      await env.DB.prepare(
        `INSERT INTO endpoint_global_policy(id,revision,policy_cipher,updated_by,updated_at) VALUES(1,1,?,?,?)
        ON CONFLICT(id) DO UPDATE SET revision=revision+1,policy_cipher=excluded.policy_cipher,updated_by=excluded.updated_by,updated_at=excluded.updated_at`
      )
        .bind(await seal({ ...shared.policy, webFilter }, 'global:endpoint-policy'), user.id || '', now)
        .run();
      await logProtection('listes du filtrage web modifiées', true);
      return json({ ok: true, webFilter });
    }
    if (typeof data.enabled !== 'boolean') fail(400, 'Réglage de filtrage invalide.');
    const target = everyPoste ? '*' : agent.id;
    if (data.enabled) await env.DB.prepare('DELETE FROM endpoint_filter_off WHERE agent_id=?').bind(target).run();
    else
      await env.DB.prepare('INSERT OR REPLACE INTO endpoint_filter_off(agent_id,updated_by,updated_at) VALUES(?,?,?)')
        .bind(target, user.id || '', now)
        .run();
    await logProtection('filtrage web : ' + (data.enabled ? 'activé' : 'désactivé'), everyPoste);
    return json({ ok: true, enabled: data.enabled });
  }
  if (path === '/api/edr/policy') {
    let policy;
    try {
      policy = endpointPolicy(data.policy);
    } catch (error) {
      fail(400, error.message);
    }
    if (!Number.isSafeInteger(data.revision) || data.revision < 0) fail(400, 'Révision de politique invalide.');
    const cipher = await seal(policy, 'global:endpoint-policy'),
      current = await authorize(request, env, now);
    requirePermission(current.user, 'edr.manage', fail, now);
    if (!(await accessibleAgent(env, current.user, agent.id, now, 'edr.manage')))
      fail(403, 'Le périmètre de postes a changé.');
    await manageEveryPoste();
    const result = await env.DB.prepare(
      `INSERT INTO endpoint_global_policy(id,revision,policy_cipher,updated_by,updated_at)
      SELECT 1,1,?,?,? WHERE ?=0 AND NOT EXISTS(SELECT 1 FROM endpoint_global_policy WHERE id=1)`
    )
      .bind(cipher, user.id, now, data.revision)
      .run();
    if (!result.meta.changes) {
      const update = await env.DB.prepare(
        'UPDATE endpoint_global_policy SET revision=revision+1,policy_cipher=?,updated_by=?,updated_at=? WHERE id=1 AND revision=?'
      )
        .bind(cipher, user.id, now, data.revision)
        .run();
      if (!update.meta.changes) fail(409, 'Cette politique a changé. Actualise avant de réessayer.');
    }
    await env.DB.prepare(
      "UPDATE endpoint_commands SET status='cancelled' WHERE action='enable-protection' AND status IN ('queued','running')"
    ).run();
    await logProtection('politique de protection modifiée', true);
    return json({ ok: true, revision: data.revision + 1, policy });
  }
  if (path === '/api/edr/command') {
    const ownAntivirus = antivirusCommand(data.action);
    if (data.action === 'lost-mode') {
      // The poste will ask for its BitLocker key at the next start: refused unless WolfGuard holds one for the system disk.
      const row = await env.DB.prepare('SELECT keys_cipher FROM endpoint_recovery_keys WHERE agent_id=?').bind(agent.id).first();
      const key = row && (await open(row.keys_cipher, agent.id + ':endpoint-recovery')).find(item => /^C:/i.test(item.drive));
      if (!key) fail(409, 'Aucune clé BitLocker de ce poste n’est enregistrée dans WolfGuard : le mode perdu le rendrait inutilisable.');
      data.action = 'lost-mode:' + key.id.replace(/[{}]/g, '');
    }
    const tool = endpointTool(data.action);
    if (!ENDPOINT_COMMANDS.includes(data.action) && !ownAntivirus && !tool) fail(400, 'Action de protection inconnue.');
    if (tool && !metadata.capabilities?.includes('endpoint-tools-v1'))
      fail(409, 'Mets à jour cet agent pour utiliser la maintenance à distance.');
    if (tool && RESPONSE_TOOLS.includes(tool.name) && !metadata.capabilities?.includes('endpoint-response-v1'))
      fail(409, 'Mets à jour cet agent pour utiliser cette action (Windows uniquement).');
    if (tool && NETWORK_TOOLS.includes(tool.name) && !metadata.capabilities?.includes('endpoint-network-v1'))
      fail(409, 'Mets à jour cet agent pour utiliser cette action.');
    if (ownAntivirus) {
      const row = await env.DB.prepare('SELECT snapshot_cipher FROM endpoint_states WHERE agent_id=? AND generation=?')
        .bind(agent.id, agent.generation)
        .first();
      const snapshot = row?.snapshot_cipher ? await open(row.snapshot_cipher, agent.id + ':endpoint-state') : null;
      if (!snapshot?.wolfguardAntivirus?.capable)
        fail(409, 'Mets à jour cet agent pour installer WolfGuard Antivirus.');
    }
    if (ENDPOINT_FIXES.includes(data.action) && !metadata.capabilities?.includes('endpoint-remediation-v1'))
      fail(409, 'Mets à jour cet agent pour appliquer des corrections.');
    if (data.action === 'clean' && !metadata.capabilities?.includes('endpoint-clean-v1'))
      fail(409, 'Mets à jour cet agent pour nettoyer le poste.');
    if (data.action === 'harden' && !metadata.capabilities?.includes('endpoint-harden-v1'))
      fail(409, 'Mets à jour cet agent pour configurer la protection complète.');
    if (!user.id) fail(403, 'Active les comptes personnels avant de gérer les protections.');
    const current = await authorize(request, env, now);
    requirePermission(current.user, 'edr.manage', fail, now);
    if (!(await accessibleAgent(env, current.user, agent.id, now, 'edr.manage')))
      fail(403, 'Le périmètre de postes a changé.');
    if (data.action === 'av-pause')
      await env.DB.prepare(
        "UPDATE endpoint_commands SET status='cancelled' WHERE agent_id=? AND action LIKE 'av-%' AND status IN ('queued','running')"
      )
        .bind(agent.id)
        .run();
    const queued = await env.DB.prepare(
      "SELECT COUNT(*) n FROM endpoint_commands WHERE agent_id=? AND status IN ('queued','running') AND expires_at>?"
    )
      .bind(agent.id, now)
      .first();
    if (queued.n >= 3) fail(429, 'Trois actions sont déjà en attente pour ce poste.');
    const id = random(16),
      insert = await env.DB.prepare(
        `INSERT INTO endpoint_commands(id,agent_id,generation,requested_by,user_version,action,status,created_at,updated_at,expires_at)
      SELECT ?,?,?,?,?,?,'queued',?,?,? WHERE
      (SELECT COUNT(*) FROM endpoint_commands WHERE agent_id=? AND status IN ('queued','running') AND expires_at>?)<3
      AND EXISTS(SELECT 1 FROM users WHERE id=? AND code_version=? AND disabled_at IS NULL)
      AND EXISTS(SELECT 1 FROM scan_agents WHERE id=? AND generation=? AND revoked_at IS NULL)`
      )
        .bind(
          id,
          agent.id,
          session.generation,
          user.id,
          session.user_version,
          data.action,
          now,
          now,
          now + WAKE_MS,
          agent.id,
          now,
          user.id,
          session.user_version,
          agent.id,
          session.generation
        )
        .run();
    if (!insert.meta.changes)
      fail(409, 'Le poste, les droits ou les actions en attente ont changé. Actualise avant de réessayer.');
    // Reading actions change nothing on the poste.
    if (!/^(tool-|refresh$|collect-logs$|quick-scan$)/.test(data.action)) 
      await logProtection('action demandée : ' + (tool?.name === 'file-quarantine' ? 'quarantaine de ' + new TextDecoder().decode(Uint8Array.from(atob(tool.arg.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))) : tool?.name === 'lost-mode' ? tool.name : data.action));
    return json({ id, status: 'queued' }, 201);
  }
  fail(404, 'Adresse de protection inconnue.');
}
