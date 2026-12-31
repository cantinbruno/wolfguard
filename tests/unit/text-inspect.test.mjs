import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({TextDecoder, atob, BigInt});
vm.runInContext(readFileSync(new URL('../../app/js/data/text-inspect.js', import.meta.url), 'utf8') + ';globalThis.textInspect=textInspect', context);
const {jwt, time, cron, chmod, regex, mail} = context.textInspect;
const NOW = Date.UTC(2026, 11, 8, 10, 0);

test('a JWT is decoded and its expiry judged', () => {
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const out = jwt('Bearer ' + part({alg: 'none'}) + '.' + part({sub: 'bob', exp: NOW / 1000 - 60}) + '.x', NOW);
  assert.match(out, /"sub": "bob"/);
  assert.match(out, /EXPIRÉ/);
  assert.match(out, /pas signé/);
  assert.throws(() => jwt('abc'), /trois parties/);
});

test('timestamps are read in every common form', () => {
  assert.match(time('1796724000', NOW), /2026-12-08T10:00:00.000Z/);
  assert.match(time('1796724000000', NOW), /Unix en millisecondes/);
  assert.match(time('134411976000000000', NOW), /FileTime[\s\S]*2026-12-08T10:00:00.000Z/);
  assert.throws(() => time('demain'), /non reconnue/);
});

test('cron fields are explained and the next runs follow the rule', () => {
  const out = cron('30 2 * * 1-5', NOW);
  assert.match(out, /Jour de semaine : lundi, mardi, mercredi, jeudi, vendredi/);
  assert.equal((out.match(/02:30:00/g) || []).length, 5);
  assert.match(cron('@hourly', NOW), /Minute : 0/);
  assert.throws(() => cron('* * *'), /5 champs/);
  assert.throws(() => cron('61 * * * *'), /hors limites/);
});

test('chmod converts both ways with special bits', () => {
  assert.match(chmod('755'), /rwxr-xr-x/);
  assert.match(chmod('rw-r--r--'), /En chiffres : 644/);
  assert.match(chmod('4755'), /rwsr-xr-x[\s\S]*setuid/);
  assert.match(chmod('777'), /tout le monde peut modifier/);
});

test('regex lists matches with groups, and empty matches do not loop', () => {
  assert.match(regex('/(\\d+)-(\\d+)/\n10-20 et 3-4'), /2 correspondance[\s\S]*1=10 2=20/);
  assert.match(regex('x*\nabc'), /correspondance/);
  assert.throws(() => regex('(\nabc'), /Expression invalide/);
});

test('mail headers reveal a reply-to on another domain and failed checks', () => {
  const out = mail('Received: from evil.example ([203.0.113.9]) by mx.google.com\nFrom: "support@banque.fr" <alerte@evil.example>\nReply-To: <pay@other.example>\nAuthentication-Results: mx.google.com; spf=fail; dkim=none; dmarc=fail\nSubject: Urgent\n\nbody');
  assert.match(out, /SPF : fail/);
  assert.match(out, /autre domaine \(other\.example\)/);
  assert.match(out, /nom affiché contient une autre adresse/);
  assert.match(out, /203\.0\.113\.9/);
});
