import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const context = vm.createContext({Date, Number, Math, Math});
vm.runInContext(readFileSync(new URL('../../app/js/data/compliance.js', import.meta.url), 'utf8') + '\nthis.evaluate=evaluateCompliance;this.GROUPS=COMPLIANCE_GROUPS;', context);
const evaluate = (...args) => JSON.parse(JSON.stringify(context.evaluate(...args)));
const now = Date.UTC(2026, 10, 29);
const healthy = {antivirus: 'enabled', realtime: 'enabled', signatures: 'enabled', firewall: 'enabled', platform: 'win32', activeThreats: 0,
  wolfguardAntivirus: {installed: true, enabled: true, state: 'ready', quarantine: []},
  inventory: {bootTime: new Date(now - 3 * 86400000).toISOString(), drives: [{name: 'C:', size: 1000, free: 400}]},
  posture: {diskEncryption: 'yes', secureBoot: 'yes', tpm: 'yes', pendingReboot: 'no', rdpEnabled: 'no', uacEnabled: 'yes', autoLogon: 'no', guestEnabled: 'no', smb1Enabled: 'no', cfaEnabled: 'yes', usbStorageBlocked: 'no', sshRootLogin: 'unknown', autoUpdates: 'yes', lastUpdateAt: now - 5 * 86400000, localAdmins: 2, listeningPorts: 20, screenLockSeconds: 600, asrMode: 'block'}};

test('a healthy machine scores 100 and unknown checks stay out of the score', () => {
  const result = evaluate(healthy, now);
  assert.equal(result.score, 100);
  assert.equal(result.grade, 'good');
  assert.equal(result.checks.find(c => c.id === 'sshRoot'), undefined, 'Linux-only check');
  assert.equal(evaluate({...healthy, platform: 'linux'}, now).checks.find(c => c.id === 'sshRoot').status, 'unknown');
  assert.equal(evaluate({...healthy, platform: 'darwin'}, now).checks.find(c => c.id === 'uac'), undefined, 'Windows-only check');
  assert.equal(result.checks.find(c => c.id === 'vulns').status, 'unknown', 'no analysis yet');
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
  assert.equal(JSON.stringify(context.GROUPS.map(row => row[0])), JSON.stringify(['protection', 'system', 'access']));
});

test('contact, anti-ransomware rules and vulnerabilities are scored from their own sources', () => {
  const ctx = {lastSeen: now - 5 * 60000, vulnerabilities: {available: true, findings: []}};
  const ok = evaluate({...healthy, posture: {...healthy.posture, asrMode: 'block'}}, now, ctx);
  const by = (result, id) => result.checks.find(c => c.id === id);
  assert.equal(by(ok, 'contact').status, 'pass');
  assert.equal(by(ok, 'asr').status, 'pass');
  assert.equal(by(ok, 'vulns').status, 'pass');
  const audit = evaluate({...healthy, posture: {...healthy.posture, asrMode: 'audit'}}, now, ctx);
  assert.equal(by(audit, 'asr').status, 'warn');
  assert.ok(!by(audit, 'asr').fix, 'switched from the record, not by a one-off fix');
  const off = evaluate({...healthy, posture: {...healthy.posture, asrMode: 'off'}}, now, ctx);
  assert.equal(by(off, 'asr').status, 'warn');
  const silent = evaluate(healthy, now, {lastSeen: now - 3 * 86400000});
  assert.equal(by(silent, 'contact').status, 'fail');
  assert.match(by(silent, 'contact').detail, /3 j/);
  const vulnerable = evaluate(healthy, now, {vulnerabilities: {available: true, findings: [1, 2, 3].map(() => ({applicability: 'version-in-range'})).concat([{applicability: 'needs-verification'}])}});
  assert.equal(by(vulnerable, 'vulns').status, 'fail');
  assert.match(by(vulnerable, 'vulns').detail, /3 avis/);
  assert.equal(by(evaluate(healthy, now), 'vulns').status, 'unknown', 'without analysis the check is left out of the score');
  assert.equal(by(evaluate({...healthy, platform: 'linux'}, now), 'asr'), undefined, 'Windows-only rule');
});

test('the profile follows the machine: a laptop weighs encryption more, a server allows RDP', () => {
  const run = inventory => evaluate({...healthy, inventory: {...healthy.inventory, ...inventory}}, now);
  const laptop = run({chassis: 'Portable'}), server = run({os: 'Microsoft Windows Server 2022'}), desktop = run({chassis: 'Poste fixe'});
  assert.equal(laptop.profile, 'laptop');assert.equal(server.profileLabel, 'Serveur');assert.equal(desktop.profile, 'desktop');
  const weight = (result, id) => result.checks.find(check => check.id === id)?.weight;
  assert.ok(weight(laptop, 'diskEncryption') > weight(desktop, 'diskEncryption'));
  assert.equal(weight(server, 'rdp'), undefined);
});

test('Windows end of support and failing disks are scored from the inventory', () => {
  const at = (os, osVersion, disks) => evaluate({...healthy, inventory: {...healthy.inventory, os, osVersion, physicalDisks: disks}}, now).checks;
  const find = (checks, id) => checks.find(check => check.id === id);
  assert.equal(find(at('Microsoft Windows 10 Professionnel', '10.0.19045'), 'osSupport').status, 'fail');
  assert.equal(find(at('Microsoft Windows 11 Professionnel', '10.0.26100'), 'osSupport').status, 'fail', '24H2 Home/Pro ended on 13 Oct 2026');
  assert.equal(find(at('Microsoft Windows 11 Entreprise', '10.0.26100'), 'osSupport').status, 'pass');
  assert.equal(find(at('Microsoft Windows 11 Professionnel', '10.0.26200'), 'osSupport').status, 'pass');
  assert.equal(evaluate({...healthy, inventory: {...healthy.inventory, os: 'Microsoft Windows 11 Entreprise', osVersion: '10.0.22631'}}, Date.UTC(2026, 9, 1)).checks.find(check => check.id === 'osSupport').status, 'warn', 'ends 10 Nov 2026, within 90 days');
  assert.equal(find(at('Microsoft Windows Server 2022', '10.0.20348'), 'osSupport'), undefined);
  assert.equal(find(at('Microsoft Windows 11 Pro Insider', '10.0.27000'), 'osSupport'), undefined);
  assert.equal(find(at('', '', [{name: 'SSD', health: 'Warning'}]), 'diskHealth').status, 'fail');
  assert.equal(find(at('', '', [{name: 'SSD', health: 'Healthy'}]), 'diskHealth').status, 'pass');
  assert.equal(find(at('', '', [{name: 'SSD', health: 'Healthy', wear: 93}]), 'diskHealth').status, 'fail', 'SMART wear past 90 %');
  const battery = health => evaluate({...healthy, inventory: {...healthy.inventory, battery: {percent: 80, status: '', health}}}, now).checks.find(check => check.id === 'battery');
  assert.equal(battery(45).status, 'warn');assert.equal(battery(88).status, 'pass');assert.equal(battery(-1), undefined);
});

test('protected folders count, USB keys allowed is only a hint that never lowers the score', () => {
  const usb = evaluate(healthy, now).checks.find(c => c.id === 'usb');
  assert.equal(usb.status, 'pass');assert.equal(usb.fix.action, 'fix-usb-block');
  assert.equal(evaluate(healthy, now).score, 100);
  const open = evaluate({...healthy, posture: {...healthy.posture, cfaEnabled: 'no'}}, now);
  assert.ok(open.score < 100);assert.equal(open.checks.find(c => c.id === 'cfa').fix.action, 'fix-cfa-on');
});
