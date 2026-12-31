import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({String, Array, Number, Math, Set, RegExp});
vm.runInContext(readFileSync(new URL('../../app/js/data/memo-export.js', import.meta.url), 'utf8') + '\nthis.html=markdownToHtml;this.title=memoTitleFromMarkdown;this.md=memoBlocksToMarkdown;this.pdf=memoBlocksToPdf;', context);

test('Markdown becomes the limited HTML a memo holds, with every character escaped', () => {
  const html = context.html('# Titre\n\nUn **gras**, un *italique*, du `code` et un [lien](https://exemple.fr).\n\n- un\n- deux\n\n1. premier\n2. second\n\n> citation\n\n```\nnmap -sT <hote>\n```\n\n---');
  assert.match(html, /<h1>Titre<\/h1>/);
  assert.match(html, /<strong>gras<\/strong>/);
  assert.match(html, /<em>italique<\/em>/);
  assert.match(html, /<code>code<\/code>/);
  assert.match(html, /<a href="https:\/\/exemple\.fr" target="_blank" rel="noopener noreferrer">lien<\/a>/);
  assert.match(html, /<ul><li>un<\/li><li>deux<\/li><\/ul>/);
  assert.match(html, /<ol><li>premier<\/li><li>second<\/li><\/ol>/);
  assert.match(html, /<blockquote>citation<\/blockquote>/);
  assert.match(html, /<pre><code>nmap -sT &lt;hote&gt;<\/code><\/pre>/);
  assert.match(html, /<hr>/);
});

test('imported text cannot carry scripts, handlers or unsafe links', () => {
  const html = context.html('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[piège](javascript:alert(1)) et [ok](https://exemple.fr)');
  assert.ok(!/<script|<img|onerror=/i.test(html.replace(/&lt;[^&]*&gt;/g, '')), html);
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!html.includes('javascript:'), 'unsafe link reduced to its text');
  assert.ok(html.includes('https://exemple.fr'));
});

test('the title of an imported file is its first heading, else its file name', () => {
  assert.equal(context.title('Intro\n\n## Mon titre ##\n', 'x.md'), 'Mon titre');
  assert.equal(context.title('rien\nde spécial', 'procédure_réseau-wifi.txt'), 'procédure réseau wifi');
  assert.equal(context.title('', ''), 'Fiche importée');
});

test('blocks are written back as Markdown: headings, lists, code, quotes and tables', () => {
  const md = context.md([
    {type: 'h', level: 1, text: 'Sauvegardes'}, {type: 'p', text: 'Lancer **chaque** nuit.'},
    {type: 'li', text: 'un', ordered: false, number: 1, depth: 0}, {type: 'li', text: 'sous-élément', ordered: false, number: 1, depth: 1},
    {type: 'p', text: 'Suite'}, {type: 'code', text: 'rsync -a src dst'}, {type: 'quote', text: 'prudence'},
    {type: 'table', rows: [['Port', 'Service'], ['22', 'SSH']]}
  ], 'Fiche');
  assert.ok(md.startsWith('# Fiche\n\n## Sauvegardes\n\nLancer **chaque** nuit.\n\n- un\n  - sous-élément\n\nSuite'), md);
  assert.ok(md.includes('```\nrsync -a src dst\n```'));
  assert.ok(md.includes('> prudence'));
  assert.ok(md.includes('| Port | Service |\n| --- | --- |\n| 22 | SSH |'));
  assert.ok(md.endsWith('\n') && !md.includes('\n\n\n'));
});

test('the PDF definition keeps the title, the order of blocks and the code', () => {
  const definition = context.pdf([{type: 'h', level: 2, text: 'Étapes'}, {type: 'li', text: 'ouvrir *le* terminal', ordered: true, number: 1, depth: 0}, {type: 'code', text: 'ls -la'}], 'Procédure', 'Exporté le test');
  const texts = JSON.parse(JSON.stringify(definition.content)).map(part => part.text);
  assert.deepEqual(texts, ['Procédure', 'Étapes', '1. ouvrir le terminal', 'ls -la']);
  assert.equal(definition.info.title, 'Procédure');
});
