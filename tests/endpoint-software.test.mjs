import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setup} from './endpoint-fixture.mjs';
import {endpointPosture,softwareInventory,endpointSnapshot} from '../server/lib/wolfguard/endpoint-spec.mjs';
import {collectPosixPosture,collectPosixSoftware} from '../agent/endpoint-posix.mjs';
import {collectSoftware, executeEndpointAction} from '../agent/endpoint.mjs';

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
    const owner = await s.login('proprietaire@example.invalid', '09876543');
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

test('a fix is only queued for an agent that announced remediation, and only from the fixed list', async () => {
  const s = await setup();
  try {
    await s.initialize();
    const owner = await s.login('proprietaire@example.invalid', '09876543');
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
