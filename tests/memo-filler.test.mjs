import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({structuredClone, JSON, Array, String, Object, Set, Map});
vm.runInContext(readFileSync(new URL('../app/js/data/memo-filler.js', import.meta.url), 'utf8') + '\nthis.clean=removeFiller;this.build=buildFillerCleanup;this.suggest=suggestedFillerFolder;', context);
const plain = value => JSON.parse(JSON.stringify(value));

test('greetings, closing formulas and signatures are removed, useful sentences stay', () => {
  const result = plain(context.clean('<p>Bonjour,</p><p>Redémarrer le service avec <b>systemctl restart nginx</b>.</p><p>Merci d’avance</p><p>Cordialement,</p><p>Envoyé de mon iPhone</p>'));
  assert.equal(result.content, '<p>Redémarrer le service avec <b>systemctl restart nginx</b>.</p>');
  assert.deepEqual(result.removed, ['Bonjour,', 'Merci d’avance', 'Cordialement,', 'Envoyé de mon iPhone']);
});

test('assistant-style introductions and decorative separators go, long sentences never do', () => {
  const long = 'Merci de vérifier que le pare-feu autorise le port 443 avant de relancer la sauvegarde nocturne sur le serveur principal du site.';
  const result = plain(context.clean(`<p>Bien sûr !</p><p>Voici un exemple de configuration :</p><p>---</p><p>${long}</p>`));
  assert.equal(result.content, `<p>${long}</p>`);
  assert.equal(result.removed.length, 3);
});

test('code and command areas are never modified', () => {
  const code = '<pre>Bonjour\nCordialement\n---</pre>';
  const result = plain(context.clean(`<p>Cordialement</p>${code}`));
  assert.equal(result.content, code);
  assert.deepEqual(result.removed, ['Cordialement']);
});

test('plain text memos are cleaned line by line', () => {
  const result = plain(context.clean('Bonjour\n\nInstaller le paquet\n\n\nBonne journée'));
  assert.equal(result.content, 'Installer le paquet');
});

test('a list left empty disappears with its items', () => {
  const result = plain(context.clean('<p>Étapes</p><ul><li>Merci</li></ul>'));
  assert.equal(result.content, '<p>Étapes</p>');
});

test('memos at the root are never proposed, nested folders are included', () => {
  const folders = [{id: 'a', name: 'À trier'}, {id: 'b', name: 'Sous-dossier', parentId: 'a'}, {id: 'c', name: 'Autre'}];
  const filler = '<p>Cordialement</p><p>Texte utile</p>';
  const items = [
    {id: 'root', title: 'Racine', folderId: null, content: filler},
    {id: 'in', title: 'Dans le dossier', folderId: 'a', content: filler},
    {id: 'deep', title: 'Sous-dossier', folderId: 'b', content: filler},
    {id: 'other', title: 'Autre dossier', folderId: 'c', content: filler},
    {id: 'vault', title: 'Coffre', type: 'vault', folderId: 'a', content: filler},
    {id: 'clean', title: 'Propre', folderId: 'a', content: '<p>Texte utile</p>'}
  ];
  assert.deepEqual(plain(context.build(items, folders, 'a')).map(row => row.id), ['in', 'deep']);
  assert.deepEqual(plain(context.build(items, folders, null)).map(row => row.id), ['in', 'deep', 'other']);
  assert.equal(context.suggest(folders), 'a');
});

test('lines separated by line breaks and blocks nested in containers are examined one by one', () => {
  const lines = plain(context.clean('<div>Bonjour<br>Installer le paquet<br>Cordialement</div>'));
  assert.equal(lines.content, '<div>Installer le paquet</div>');
  const nested = plain(context.clean('<div><div>Bonjour,</div><div>Contenu utile</div><div>Merci</div></div>'));
  assert.equal(nested.content, '<div><div>Contenu utile</div></div>');
});
