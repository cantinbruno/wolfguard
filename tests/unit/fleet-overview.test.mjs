import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({esc: value => String(value), Date, Number, Math});
vm.runInContext(readFileSync(new URL('../../app/js/data/compliance.js', import.meta.url), 'utf8'), context);
vm.runInContext(readFileSync(new URL('../../app/js/ui/fleet-overview.js', import.meta.url), 'utf8') + '\nthis.summarize=fleetOverview.summarize;this.pdf=fleetOverview.pdfDefinition;this.addScores=fleetOverview.addScores;', context);
const summarize = (...args) => JSON.parse(JSON.stringify(context.summarize(...args)));

test('the fleet summary counts connection, protection, alerts, blocks and outdated agents', () => {
  const agents = [
    {id: 'a', name: 'Bureau', online: true, version: 'v2'},
    {id: 'b', name: 'Atelier', online: false, version: 'v1'},
    {id: 'c', name: 'Accueil', online: true, version: 'v2'},
    {id: 'd', name: 'Nouveau', online: true}
  ];
  const endpoints = [
    {id: 'a', health: 'protected', alerts: 0, blocks: 3},
    {id: 'b', health: 'attention', alerts: 2, blocks: 1},
    {id: 'c', health: 'bogus', alerts: '1'}
  ];
  const summary = summarize(agents, endpoints, {version: 'v2'});
  assert.deepEqual({total: summary.total, online: summary.online, offline: summary.offline, protected: summary.protected, attention: summary.attention, unknown: summary.unknown, alerts: summary.alerts, blocks: summary.blocks, outdated: summary.outdated},
    {total: 4, online: 3, offline: 1, protected: 1, attention: 1, unknown: 2, alerts: 3, blocks: 4, outdated: 1});
  assert.deepEqual(summary.attentionRows.map(row => row.id), ['b', 'c'], 'the riskiest workstations come first; healthy ones are not listed');
  assert.deepEqual(summary.attentionRows[0].reasons, ['Hors ligne', 'Protection à vérifier', '2 alertes non acquittées', 'Agent à mettre à jour']);
  assert.equal(summary.rows.find(row => row.id === 'c').health, 'unknown', 'an unexpected health value is shown as unknown');
  assert.equal(summary.rows.find(row => row.id === 'd').outdated, false, 'an agent without a reported version is not called outdated');
});

test('an empty or unknown fleet gives zero counts and no rows', () => {
  const summary = summarize([], [], null);
  assert.equal(summary.total, 0);
  assert.equal(summary.attentionRows.length, 0);
});

test('the fleet PDF lists each workstation with its compliance score and what to fix, plus a table of contents and a glossary', () => {
  const weak = {antivirus: 'enabled', realtime: 'enabled', signatures: 'enabled', firewall: 'enabled', platform: 'win32', activeThreats: 0, posture: {diskEncryption: 'no', secureBoot: 'yes'}};
  const summary = context.summarize([{id: 'a', name: 'Bureau', online: true}, {id: 'b', name: 'Sans rapport', online: true}], [{id: 'a', health: 'attention', snapshot: weak}, {id: 'b', health: 'unknown'}], null);
  const row = summary.rows.find(item => item.id === 'a');
  assert.ok(row.score > 0 && row.score < 100);
  assert.ok(row.failures.some(item => item.label === 'Chiffrement du disque' && item.critical && /BitLocker/.test(item.advice)));
  assert.equal(summary.rows.find(item => item.id === 'b').score, null, 'no report, no invented score');
  const output = JSON.stringify(context.pdf(summary, true, '', '1 janvier'));
  for (const text of ['SOMMAIRE', 'Conformité par poste', 'Chiffrement du disque', 'Glossaire']) assert.ok(output.includes(text), text);
  assert.ok(!JSON.stringify(context.pdf(summary, false, '', '1 janvier')).includes('Conformité par poste'), 'no protection rights, no compliance section');
});

test('daily scores keep one entry per day, the fleet average, and 180 days at most', () => {
  const summary = {rows: [{id: 'a', score: 80}, {id: 'b', score: 61}, {id: 'c', score: null}]};
  let history = context.addScores(null, summary, '2026-12-01');
  assert.deepEqual(JSON.parse(JSON.stringify(history)), {days: {'2026-12-01': {avg: 71, agents: {a: 80, b: 61}}}});
  history = context.addScores(history, {rows: [{id: 'a', score: 90}]}, '2026-12-01');
  assert.equal(history.days['2026-12-01'].avg, 90);
  for (let i = 0; i < 200; i++) history = context.addScores(history, summary, '2027-' + String(i).padStart(3, '0'));
  assert.equal(Object.keys(history.days).length, 180);
  assert.equal(context.addScores(history, {rows: []}, '2028-01-01').days['2028-01-01'], undefined);
});
