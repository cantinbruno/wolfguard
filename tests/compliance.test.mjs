import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const context = vm.createContext({Date, Number, Math, Math});
vm.runInContext(readFileSync(new URL('../app/js/data/compliance.js', import.meta.url), 'utf8') + '\nthis.evaluate=evaluateCompliance;this.GROUPS=COMPLIANCE_GROUPS;', context);
const evaluate = (...args) => JSON.parse(JSON.stringify(context.evaluate(...args)));
const now = Date.UTC(2026, 10, 29);
const healthy = {antivirus: 'enabled', realtime: 'enabled', signatures: 'enabled', firewall: 'enabled', platform: 'win32', activeThreats: 0,
  wolfguardAntivirus: {installed: true, enabled: true, state: 'ready', quarantine: []},
  inventory: {bootTime: new Date(now - 3 * 86400000).toISOString(), drives: [{name: 'C:', size: 1000, free: 400}]},
  posture: {diskEncryption: 'yes', secureBoot: 'yes', tpm: 'yes', pendingReboot: 'no', rdpEnabled: 'no', uacEnabled: 'yes', autoLogon: 'no', guestEnabled: 'no', smb1Enabled: 'no', sshRootLogin: 'unknown', autoUpdates: 'yes', lastUpdateAt: now - 5 * 86400000, localAdmins: 2, listeningPorts: 20, screenLockSeconds: 600}};

test('a healthy machine scores 100 and unknown checks stay out of the score', () => {
  const result = evaluate(healthy, now);
  assert.equal(result.score, 100);
  assert.equal(result.grade, 'good');
  assert.equal(result.checks.find(c => c.id === 'sshRoot').status, 'unknown');
  assert.equal(result.counts.unknown, 1);
  assert.equal(result.checked, result.total - 1);
});

test('failures and warnings lower the score with their weight and give advice', () => {
  const weak = {...healthy, firewall: 'disabled', posture: {...healthy.posture, diskEncryption: 'no', rdpEnabled: 'yes', lastUpdateAt: now - 120 * 86400000}};
  const result = evaluate(weak, now);
  const by = id => result.checks.find(c => c.id === id);
  assert.equal(by('firewall').status, 'fail');
  assert.equal(by('diskEncryption').status, 'fail');
  assert.equal(by('rdp').status, 'warn');
  assert.equal(by('updates').status, 'fail');
  assert.ok(by('diskEncryption').advice.length > 0);
  assert.ok(result.score < 85 && result.score > 50, String(result.score));
  assert.equal(result.grade, 'fair');
});

test('no report at all gives no score, and active threats are a failure', () => {
  const none = evaluate(null, now);
  assert.equal(none.score, null);
  assert.equal(none.grade, 'unknown');
  assert.ok(none.checks.every(c => c.status === 'unknown'));
  const infected = evaluate({...healthy, activeThreats: 2}, now);
  assert.equal(infected.checks.find(c => c.id === 'threats').status, 'fail');
  assert.ok(infected.score < 100);
});

test('old agents without posture only get protection checks', () => {
  const old = evaluate({antivirus: 'enabled', realtime: 'enabled', signatures: 'enabled', firewall: 'enabled', platform: 'linux', activeThreats: 0}, now);
  assert.equal(old.score, 100);
  assert.ok(old.checks.find(c => c.id === 'diskEncryption').status === 'unknown');
  assert.equal(JSON.stringify(context.GROUPS.map(row => row[0])), JSON.stringify(['protection', 'system', 'access', 'network']));
});
