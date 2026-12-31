import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setup} from './endpoint-fixture.mjs';
import {endpointPosture,softwareInventory,endpointSnapshot} from '../../server/lib/wolfguard/endpoint-spec.mjs';
import {collectPosixPosture,collectPosixSoftware} from '../../agent/endpoint-posix.mjs';
import {collectSoftware, executeEndpointAction, protectionAlertQueue, interruptionEvent} from '../../agent/endpoint.mjs';

test('posture keeps tri-state checks and counts and never invents a value', () => {
  const posture = endpointPosture({diskEncryption: 'yes', secureBoot: 'maybe', rdpEnabled: 'no', localAdmins: 3, listeningPorts: -5, lastUpdateAt: 1700000000000});
  assert.equal(posture.diskEncryption, 'yes');
  assert.equal(posture.secureBoot, 'unknown', 'an unknown spelling is not a result');
  assert.equal(posture.tpm, 'unknown', 'a missing check stays unknown');
  assert.equal(posture.localAdmins, 3);
  assert.equal(posture.listeningPorts, -1);
  assert.equal(posture.lastUpdateAt, 1700000000000);
  assert.equal(endpointPosture(null), null);
  const snapshot = endpointSnapshot({collectedAt: Date.now(), platform: 'win32', events: [], posture: {pendingReboot: 'yes'}});
  assert.equal(snapshot.posture.pendingReboot, 'yes');
});

test('the software list is cleaned, de-duplicated, sorted and bounded', () => {
  const now = Date.now();
  const inventory = softwareInventory({collectedAt: now, total: 5, items: [
    {name: 'Zed', version: '1'}, {name: ' 7-Zip ', version: '23.01', publisher: 'Igor Pavlov'}, {name: '7-zip', version: '23.01'}, {name: '', version: '9'}, {name: 'Alpha\u0000', version: ''}
  ]}, now);
  assert.deepEqual(inventory.items.map(row => row.name), ['7-Zip', 'Alpha', 'Zed']);
  assert.equal(inventory.total, 5);
  assert.equal(inventory.truncated, true, 'the agent total is kept when entries were dropped');
  assert.throws(() => softwareInventory({collectedAt: 'x', items: []}), /invalide/);
  const many = softwareInventory({collectedAt: now, total: 1200, items: Array.from({length: 1200}, (_, i) => ({name: 'App ' + i, version: String(i)}))}, now);
  assert.equal(many.items.length, 800);
  assert.equal(many.total, 1200);
});

test('Linux posture and software come from read-only commands', async () => {
  const run = async (file, args) => {
    if (file.endsWith('lsblk')) return 'disk\ncrypt\n';
    if (file.endsWith('ss')) return 'LISTEN 0 128 0.0.0.0:22\nLISTEN 0 128 0.0.0.0:80\n';
    if (file.endsWith('dpkg-query')) return 'curl\t8.0\nbash\t5.2\n';
    throw new Error('not available');
  };
  const read = async file => {
    if (file === '/etc/ssh/sshd_config') return 'PermitRootLogin no\n';
    if (file === '/etc/group') return 'sudo:x:27:alice,bob\nwheel:x:10:\n';
    if (file === '/etc/apt/apt.conf.d/20auto-upgrades') return 'APT::Periodic::Unattended-Upgrade "1";\n';
    throw new Error('ENOENT');
  };
  const metadata = async file => { if (file === '/var/run/reboot-required') return {mtimeMs: 1}; if (file === '/var/log/dpkg.log') return {mtimeMs: 1700000000000}; throw new Error('ENOENT'); };
  const posture = await collectPosixPosture({platform: 'linux', run, read, metadata});
  assert.equal(posture.diskEncryption, 'yes');
  assert.equal(posture.pendingReboot, 'yes');
  assert.equal(posture.sshRootLogin, 'no');
  assert.equal(posture.autoUpdates, 'yes');
  assert.equal(posture.localAdmins, 2);
  assert.equal(posture.listeningPorts, 2);
  assert.equal(posture.lastUpdateAt, 1700000000000);
  assert.equal(posture.rdpEnabled, 'unknown', 'Windows-only checks are not claimed');
  const software = await collectPosixSoftware({platform: 'linux', run});
  assert.equal(software.total, 2);
  const cleaned = await collectSoftware({platform: 'linux', run});
  assert.deepEqual(cleaned.items.map(row => row.name), ['bash', 'curl']);
  assert.match(cleaned.digest, /^[a-f0-9]{64}$/);
});

test('an agent sends its software list; managers read it on demand, once changed it is rewritten', async () => {
  const s = await setup();
  try {
    await s.initialize();
    const owner = await s.login('owner@example.test', '09876543');
    const agentAPI = (route, data, agent) => s.api('agent/' + route, data, null, {Authorization: 'Agent ' + agent.token});
    const ticket = await (await s.api('agents/pair', {}, owner.token)).json();
    const agent = await (await s.api('agent/enroll', {code: ticket.code, name: 'Poste logiciels', platform: 'win32'})).json();
    assert.equal((await s.api('edr/software?id=' + agent.id, undefined, owner.token)).status, 200);
    assert.equal((await (await s.api('edr/software?id=' + agent.id, undefined, owner.token)).json()).available, false);
    const at = s.clock();
    const first = await agentAPI('edr/software', {collectedAt: at, total: 2, items: [{name: 'Firefox', version: '130'}, {name: '7-Zip', version: '23'}]}, agent);
    assert.equal(first.status, 200);
    assert.equal((await first.json()).accepted, true);
    const read = await (await s.api('edr/software?id=' + agent.id, undefined, owner.token)).json();
    assert.equal(read.available, true);
    assert.deepEqual(read.items.map(row => row.name), ['7-Zip', 'Firefox']);
    // Same content a little later: not rewritten (free-plan write budget).
    const same = await (await agentAPI('edr/software', {collectedAt: at + 1000, total: 2, items: [{name: 'Firefox', version: '130'}, {name: '7-Zip', version: '23'}]}, agent)).json();
    assert.equal(same.accepted, false);
    const changed = await (await agentAPI('edr/software', {collectedAt: at + 2000, total: 3, items: [{name: 'Firefox', version: '131'}, {name: '7-Zip', version: '23'}, {name: 'Git', version: '2'}]}, agent)).json();
    assert.equal(changed.accepted, true);
    assert.equal((await agentAPI('edr/software', {collectedAt: 'bad', items: []}, agent)).status, 400);
    assert.equal((await s.api('edr/software?id=' + agent.id, undefined, null)).status, 401);
  } finally { await s.close?.(); }
});

test('BitLocker recovery keys are kept encrypted, older ones too, and read only by a signed-in manager', async () => {
  const s = await setup();
  try {
    await s.initialize();
    const owner = await s.login('owner@example.test', '09876543');
    const ticket = await (await s.api('agents/pair', {}, owner.token)).json();
    const agent = await (await s.api('agent/enroll', {code: ticket.code, name: 'Poste chiffré', platform: 'win32'})).json();
    const send = keys => s.api('agent/edr/recovery', {keys}, null, {Authorization: 'Agent ' + agent.token});
    const key = n => ({drive: 'C:', id: '{0000000' + n + '-1111-2222-3333-444444444444}', key: Array(8).fill(String(n).repeat(6)).join('-')});
    assert.equal((await send([{drive: 'C:', id: 'x', key: 'pas une clé'}])).status, 400);
    assert.equal((await (await send([key(1)])).json()).accepted, true);
    assert.equal((await (await send([key(1)])).json()).accepted, false, 'unchanged keys are not rewritten');
    await send([key(2)]);
    const read = await (await s.api('edr/recovery?id=' + agent.id, undefined, owner.token)).json();
    assert.deepEqual(read.keys.map(row => row.key), [key(2).key, key(1).key]);
    const shown = (await (await s.api('logs?kind=recovery-key', undefined, owner.token)).json()).events[0].details;
    assert.deepEqual([shown.poste, shown.user], ['Poste chiffré', 'owner@example.test'], 'the journal names who saw the key');
    assert.equal((await s.api('edr/recovery?id=' + agent.id, undefined, null)).status, 401);
  } finally { await s.close?.(); }
});

test('a fix is only queued for an agent that announced remediation, and only from the fixed list', async () => {
  const s = await setup();
  try {
    await s.initialize();
    const owner = await s.login('owner@example.test', '09876543');
    const agentAPI = (route, data, agent) => s.api('agent/' + route, data, null, {Authorization: 'Agent ' + agent.token});
    const ticket = await (await s.api('agents/pair', {}, owner.token)).json();
    const agent = await (await s.api('agent/enroll', {code: ticket.code, name: 'Poste correction', platform: 'win32'})).json();
    await agentAPI('poll', {capabilities: ['endpoint-protection-v1']}, agent);
    assert.equal((await s.api('edr/command', {agentId: agent.id, action: 'fix-rdp'}, owner.token)).status, 409, 'an older agent cannot be asked');
    await agentAPI('poll', {capabilities: ['endpoint-protection-v1', 'endpoint-remediation-v1']}, agent);
    assert.equal((await s.api('edr/command', {agentId: agent.id, action: 'fix-rdp'}, owner.token)).status, 201);
    assert.equal((await s.api('edr/command', {agentId: agent.id, action: 'fix-everything'}, owner.token)).status, 400, 'unknown names are refused');
    assert.equal((await s.api('edr/command', {agentId: agent.id, action: 'rm -rf'}, owner.token)).status, 400);
  } finally { await s.close?.(); }
});

test('the agent maps a fix name to a fixed script branch and refuses anything else', async () => {
  const calls = [];
  const run = async (file, args) => { calls.push([file, args]); return JSON.stringify({ok: true, message: 'fait'}); };
  const result = await executeEndpointAction('fix-smb1', undefined, {platform: 'win32', run});
  assert.equal(result.ok, true);
  const args = calls[0][1];
  assert.deepEqual(args.slice(-4), ['-Operation', 'fix', '-Fix', 'smb1']);
  assert.equal(args.filter(value => value.includes(';') || value.includes('&')).length, 0);
  assert.equal((await executeEndpointAction('fix-smb1', undefined, {platform: 'linux', run})).code, 'UNSUPPORTED');
  await assert.rejects(() => executeEndpointAction('fix-smb1; calc', undefined, {platform: 'win32', run}), /inconnue/);
  assert.equal(calls.length, 1, 'nothing was executed for the unknown name');
});

test('posture changes become timeline events only after a baseline, and only when the value really changes', () => {
  const queue = protectionAlertQueue();
  const snap = (at, posture) => ({supported: true, collectedAt: at, antivirus: 'enabled', realtime: 'enabled', firewall: 'enabled', signatures: 'enabled', posture});
  assert.equal(queue.observe(snap(1000, {rdpEnabled: 'no', smb1Enabled: 'no', asrMode: 'off'})).length, 0, 'the first observation only sets the baseline');
  assert.equal(queue.observe(snap(2000, {rdpEnabled: 'no', smb1Enabled: 'no', asrMode: 'off'})).length, 0, 'no change, no event');
  const events = queue.observe(snap(3000, {rdpEnabled: 'yes', smb1Enabled: 'no', asrMode: 'block'}));
  assert.equal(events.length, 1, 'only a degraded setting is reported; a better setting is not');
  assert.ok(events.every(event => event.status === 'alert'), 'a degraded security setting is a low-severity alert to review');
  assert.ok(events.some(event => /Bureau à distance : réglage dégradé/.test(event.title) && event.severity === 'low'));
  assert.equal(queue.observe(snap(4000, {rdpEnabled: 'unknown'})).length, 1, 'an unreadable value changes nothing');
});

test('the agent reports its own interruptions from its run marker', async () => {
  const now = 10 * 3600000;
  const read = value => async () => JSON.stringify(value);
  assert.equal(await interruptionEvent('x', now, async () => { throw new Error('missing'); }), null, 'first run: nothing to report');
  assert.equal(await interruptionEvent('x', now, read({lastAt: now - 60000, clean: false})), null, 'a short gap is normal');
  const crash = await interruptionEvent('x', now, read({lastAt: now - 600000, clean: false}));
  assert.match(crash.title, /arrêt inattendu/);
  assert.equal(crash.severity, 'medium');
  const stop = await interruptionEvent('x', now, read({lastAt: now - 3 * 3600000, clean: true}));
  assert.match(stop.title, /relancé après un arrêt/);
  assert.equal(await interruptionEvent('x', now, read({lastAt: now - 10 * 60000, clean: true})), null, 'a clean stop of a few minutes is not reported');
  assert.equal(await interruptionEvent('x', now, read({lastAt: now + 5000, clean: false})), null, 'a clock in the future is ignored');
});

test('installed software is matched against CERT-FR bulletins, cached per software list', async () => {
  const s = await setup();
  try {
    await s.initialize();
    const owner = await s.login('owner@example.test', '09876543');
    const agentAPI = (route, data, agent) => s.api('agent/' + route, data, null, {Authorization: 'Agent ' + agent.token});
    const ticket = await (await s.api('agents/pair', {}, owner.token)).json();
    const agent = await (await s.api('agent/enroll', {code: ticket.code, name: 'Poste vulnerable', platform: 'win32'})).json();
    assert.equal((await (await s.api('edr/vulnerabilities?id=' + agent.id, undefined, owner.token)).json()).available, false, 'no inventory yet');
    await agentAPI('edr/software', {collectedAt: s.clock(), total: 2, items: [{name: 'OpenSSH', version: '9.2p1'}, {name: 'Notepad++', version: '8.6'}]}, agent);
    let calls = 0;
    s.env.LOCAL_TEST_ORIGIN = 'http://localhost';
    s.env.CERTFR_FETCH = async url => {
      calls++;
      if (url.endsWith('/avis/json/')) return Response.json([{reference: 'CERTFR-2026-AVI-0001', title: 'OpenSSH', last_revision_date: '2026-11-06'}]);
      if (url.endsWith('/alerte/json/')) return Response.json([]);
      return Response.json({reference: 'CERTFR-2026-AVI-0001', title: 'OpenSSH security', affected_systems: [{product: {name: 'OpenSSH'}, description: 'versions antérieures à 9.8p1'}], cves: [{name: 'CVE-2024-6387'}], summary: 'Evidence', content: 'Update OpenSSH'});
    };
    const cachedOnly = await (await s.api('edr/vulnerabilities?id=' + agent.id + '&cached=1', undefined, owner.token)).json();
    assert.equal(cachedOnly.available, false);
    assert.equal(calls, 0, 'asking for the cache never consults the CERT-FR');
    const first = await (await s.api('edr/vulnerabilities?id=' + agent.id, undefined, owner.token)).json();
    assert.equal(first.available, true);
    assert.equal(first.findings[0].reference, 'CERTFR-2026-AVI-0001');
    assert.equal(first.findings[0].product, 'OpenSSH');
    assert.equal(first.findings[0].applicability, 'version-in-range');
    const used = calls;
    const second = await (await s.api('edr/vulnerabilities?id=' + agent.id, undefined, owner.token)).json();
    assert.equal(second.cached, true);
    assert.equal(calls, used, 'the second read comes from the cache');
    assert.equal((await (await s.api('edr/vulnerabilities?id=' + agent.id + '&cached=1', undefined, owner.token)).json()).available, true);
    // Once the poste has reported its system, it is examined too and the kept result is recomputed.
    await agentAPI('edr/report', {collectedAt: s.clock(), platform: 'win32', events: [], inventory: {os: 'Microsoft Windows 11 Pro', osVersion: '10.0.26200'}}, agent);
    const withSystem = await (await s.api('edr/vulnerabilities?id=' + agent.id, undefined, owner.token)).json();
    assert.equal(withSystem.cached, false);
    assert.ok(withSystem.products.some(row => row.source === 'Système du poste' && row.family === 'windows'));
    assert.equal((await s.api('edr/vulnerabilities?id=' + agent.id, undefined, null)).status, 401);
  } finally { await s.close?.(); }
});

test('a single failed logon reported by an older agent is information, not an alert', () => {
  const now = Date.now();
  const event = (id, title, status) => ({id, occurredAt: now - 1000, provider: 'WolfGuard · journal Security', title, detail: '', resource: '', status, severity: 'medium'});
  const snapshot = endpointSnapshot({collectedAt: now, platform: 'win32', events: [
    event('a', 'Échec de connexion au système', 'alert'),
    event('b', 'Tentatives de connexion répétées depuis une même adresse', 'alert'),
    event('c', 'Journal de sécurité effacé', 'alert')
  ]}, now);
  const by = id => snapshot.events.find(row => row.id === id);
  assert.equal(by('a').status, 'info');
  assert.equal(by('a').severity, 'low');
  assert.equal(by('b').status, 'alert', 'a burst from one address stays an alert');
  assert.equal(by('c').status, 'alert', 'a cleared log stays an alert');
  assert.equal(snapshot.activeThreats, 2, 'only the relevant alerts count as active threats');
});

test('a legitimate kind of event can be ignored for one poste or for all, and the rule can be removed', async () => {
  const s = await setup();
  try {
    await s.initialize();
    const owner = await s.login('owner@example.test', '09876543');
    const agentAPI = (route, data, agent) => s.api('agent/' + route, data, null, {Authorization: 'Agent ' + agent.token});
    const enroll = async name => {
      const ticket = await (await s.api('agents/pair', {}, owner.token)).json();
      const agent = await (await s.api('agent/enroll', {code: ticket.code, name, platform: 'win32'})).json();
      await agentAPI('poll', {capabilities: ['endpoint-protection-v1']}, agent);
      return agent;
    };
    const a = await enroll('Poste A'), b = await enroll('Poste B');
    const report = (at, events) => ({collectedAt: at, platform: 'win32', provider: 'x', supported: true, canEnforce: false, antivirus: 'enabled', realtime: 'enabled', firewall: 'enabled', signatures: 'enabled', events, warnings: []});
    const noisy = (id, at) => ({id, occurredAt: at, provider: 'WolfGuard · surveillance système', title: 'Interpréteur lancé par une application Office', detail: 'x', resource: '', status: 'alert', severity: 'medium'});
    const other = (id, at) => ({id, occurredAt: at, provider: 'WolfGuard · journal Security', title: 'Journal de sécurité effacé', detail: 'x', resource: '', status: 'alert', severity: 'medium'});
    const at = s.clock();
    await agentAPI('edr/report', report(at, [noisy('n1', at - 3000), other('o1', at - 2000)]), a);
    let list = await (await s.api('edr/events?agentId=' + a.id, undefined, owner.token)).json();
    assert.equal(list.events.length, 2);
    const key = list.events.find(row => row.title.startsWith('Interpréteur')).key;
    assert.equal((await s.api('edr/ignore', {agentId: a.id, key, scope: 'agent'}, null)).status, 401);
    const created = await s.api('edr/ignore', {agentId: a.id, key, scope: 'agent'}, owner.token);
    assert.equal(created.status, 200);
    assert.equal((await created.json()).acknowledged, 1, 'the matching open alert is acknowledged');
    list = await (await s.api('edr/events?agentId=' + a.id, undefined, owner.token)).json();
    assert.deepEqual(list.events.map(row => row.title), ['Journal de sécurité effacé'], 'the ignored kind disappears from the timeline');
    await agentAPI('edr/report', report(at + 1000, [noisy('n2', at + 500), other('o2', at + 600)]), a);
    list = await (await s.api('edr/events?agentId=' + a.id, undefined, owner.token)).json();
    assert.equal(list.events.filter(row => row.title.startsWith('Interpréteur')).length, 0, 'new events of that kind are dropped on arrival');
    assert.equal(list.events.filter(row => row.title.startsWith('Journal')).length, 2, 'other alerts are untouched');
    // The other poste still reports it.
    await agentAPI('edr/report', report(at + 1000, [noisy('n3', at + 500)]), b);
    assert.equal((await (await s.api('edr/events?agentId=' + b.id, undefined, owner.token)).json()).events.length, 1);
    const bKey = (await (await s.api('edr/events?agentId=' + b.id, undefined, owner.token)).json()).events[0].key;
    assert.equal((await s.api('edr/ignore', {agentId: b.id, key: bKey, scope: 'all'}, owner.token)).status, 200);
    const rules = await (await s.api('edr/ignore?agentId=' + a.id, undefined, owner.token)).json();
    assert.deepEqual(rules.rules.map(row => row.scope).sort(), ['agent', 'all']);
    assert.equal(rules.rules[0].title, 'Interpréteur lancé par une application Office');
    await s.api('edr/ignore/remove', {agentId: a.id, id: rules.rules.find(row => row.scope === 'agent').id}, owner.token);
    assert.equal((await (await s.api('edr/ignore?agentId=' + a.id, undefined, owner.token)).json()).rules.length, 1);
    assert.equal((await s.api('edr/ignore', {agentId: a.id, key: 'f'.repeat(64)}, owner.token)).status, 404);
  } finally { await s.close?.(); }
});

test('the security policy is one for every poste, and the server records the public address of each agent', async () => {
  const s = await setup();
  try {
    await s.initialize();
    const owner = await s.login('owner@example.test', '09876543');
    const agentAPI = (route, data, agent, headers = {}) => s.api('agent/' + route, data, null, {Authorization: 'Agent ' + agent.token, ...headers});
    const enroll = async name => {
      const ticket = await (await s.api('agents/pair', {}, owner.token)).json();
      const agent = await (await s.api('agent/enroll', {code: ticket.code, name, platform: 'win32'})).json();
      await agentAPI('poll', {capabilities: ['endpoint-protection-v1']}, agent);
      return agent;
    };
    const a = await enroll('Poste A'), b = await enroll('Poste B');
    const report = at => ({collectedAt: at, platform: 'win32', provider: 'x', supported: true, canEnforce: false, antivirus: 'enabled', realtime: 'enabled', firewall: 'enabled', signatures: 'enabled', events: [], warnings: [], inventory: {hostname: 'x', addresses: ['192.168.1.10'], gateway: '192.168.1.1', dnsServers: ['1.1.1.1'], adapters: [{name: 'Ethernet', mac: 'AA-BB-CC-DD-EE-FF', speed: '1 Gbps'}]}});
    const at = s.clock();
    const first = await (await agentAPI('edr/report', report(at), a, {'CF-Connecting-IP': '203.0.113.7'})).json();
    assert.equal(first.policy.mode, 'protect');
    assert.equal(first.revision, 0);
    const policy = {mode: 'observe', realtime: false, firewall: true};
    assert.equal((await s.api('edr/policy', {agentId: a.id, revision: 0, policy}, owner.token)).status, 200);
    const reply = await (await agentAPI('edr/report', report(at + 1000), b, {'CF-Connecting-IP': '198.51.100.9'})).json();
    assert.equal(reply.policy.mode, 'observe', 'a policy set from one poste is the policy of the other');
    assert.equal(reply.revision, 1);
    assert.equal((await s.api('edr/policy', {agentId: b.id, revision: 0, policy}, owner.token)).status, 409, 'the revision is shared');
    const list = await (await s.api('edr', undefined, owner.token)).json();
    assert.ok(list.endpoints.every(row => row.policy.mode === 'observe' && row.revision === 1));
    const rowA = list.endpoints.find(row => row.id === a.id), rowB = list.endpoints.find(row => row.id === b.id);
    assert.equal(rowA.snapshot.publicIp, '203.0.113.7');
    assert.equal(rowB.snapshot.publicIp, '198.51.100.9');
    assert.equal(rowA.snapshot.inventory.gateway, '192.168.1.1');
    assert.deepEqual(rowA.snapshot.inventory.dnsServers, ['1.1.1.1']);
    assert.equal(rowA.snapshot.inventory.adapters[0].mac, 'AA-BB-CC-DD-EE-FF');
  } finally { await s.close?.(); }
});

test('static hardware details are validated and bounded', () => {
  const now = Date.now();
  const snapshot = endpointSnapshot({collectedAt: now, platform: 'win32', events: [], inventory: {
    hostname: 'PC', biosVersion: '0403', biosDate: '2022-11-03', serialNumber: 'SN1', boardModel: 'ASUS PRIME', chassis: 'Poste fixe', firmware: 'UEFI', installDate: '2025-01-17', timeZone: 'Romance Standard Time',
    memorySlots: 4, gpus: [{name: 'NVIDIA GeForce RTX 4060 Ti', memoryBytes: 8589934592, driver: '32.0.16.2101'}, ...Array.from({length: 9}, () => ({name: 'x'}))],
    memoryModules: [{capacity: 17179869184, speed: 3200, manufacturer: 'Corsair'}, {capacity: -5, speed: 'fast'}],
    physicalDisks: [{name: 'NVMe SSD', kind: 'SSD', size: 1000204886016, health: 'Healthy'}], battery: {percent: 250, status: 'Sur secteur'}
  }}, now);
  const inv = snapshot.inventory;
  assert.equal(inv.gpus.length, 4, 'at most four graphics cards');
  assert.equal(inv.gpus[0].name, 'NVIDIA GeForce RTX 4060 Ti');
  assert.equal(inv.memoryModules[1].capacity, 0, 'an invalid size becomes zero');
  assert.equal(inv.memorySlots, 4);
  assert.equal(inv.physicalDisks[0].health, 'Healthy');
  assert.equal(inv.battery.percent, 100, 'a percentage never exceeds 100');
  assert.equal(inv.biosVersion, '0403');
  assert.equal(endpointSnapshot({collectedAt: now, platform: 'win32', events: [], inventory: {hostname: 'x'}}, now).inventory.battery, null);
});

test('the full protection baseline: fixed Windows branch, summarised steps, and SSH is never cut off', async () => {
  const calls = [];
  const steps = [{name: 'Pare-feu', ok: true, detail: '3 profils actifs'}, {name: 'SMBv1', ok: false, detail: 'accès refusé'}];
  const run = async (file, args) => { calls.push([file, args]); return JSON.stringify({ok: true, steps}); };
  const antivirus = {load: async () => {}, state: {installed: true}, enabled: true, execute: async () => ({ok: true})};
  const result = await executeEndpointAction('harden', undefined, {platform: 'win32', run, antivirus});
  assert.deepEqual(calls[0][1].slice(-2), ['-Operation', 'harden']);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'PARTIAL');
  assert.match(result.message, /1 étape\(s\) à vérifier/);
  assert.match(result.message, /✔ Pare-feu/);
  assert.match(result.message, /✖ SMBv1/);
  assert.match(result.message, /WolfGuard Antivirus \(actif\)/);
  assert.ok(result.message.length <= 700);
  // Linux: with sshd running but its port unknown, the firewall step is refused and everything else still runs.
  const posix = [];
  const fake = async (file, args) => { posix.push([file, ...args].join(' ')); return ''; };
  const {hardenPosix} = await import('../../agent/endpoint-posix.mjs');
  const linux = await hardenPosix('linux', {run: fake});
  assert.ok(linux.steps.some(step => step.name === 'Pare-feu' && !step.ok && /SSH/.test(step.detail)));
  assert.ok(!posix.some(line => /ufw --force enable/.test(line)), 'the firewall is not enabled when it could lock the administrator out');
  assert.ok(linux.steps.length >= 5);
});

test('the full protection command is only queued for an agent that announced it', async () => {
  const s = await setup();
  try {
    await s.initialize();
    const owner = await s.login('owner@example.test', '09876543');
    const agentAPI = (route, data, agent) => s.api('agent/' + route, data, null, {Authorization: 'Agent ' + agent.token});
    const ticket = await (await s.api('agents/pair', {}, owner.token)).json();
    const agent = await (await s.api('agent/enroll', {code: ticket.code, name: 'Poste socle', platform: 'win32'})).json();
    await agentAPI('poll', {capabilities: ['endpoint-protection-v1', 'endpoint-remediation-v1']}, agent);
    assert.equal((await s.api('edr/command', {agentId: agent.id, action: 'harden'}, owner.token)).status, 409);
    await agentAPI('poll', {capabilities: ['endpoint-protection-v1', 'endpoint-remediation-v1', 'endpoint-harden-v1']}, agent);
    assert.equal((await s.api('edr/command', {agentId: agent.id, action: 'harden'}, owner.token)).status, 201);
  } finally { s.env.DB.db.close(); }
});
