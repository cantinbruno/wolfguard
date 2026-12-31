import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({});
vm.runInContext(readFileSync(new URL('../../app/js/data/shell-highlight.js', import.meta.url), 'utf8') + ';globalThis.shellHighlight=shellHighlight', context);
const {highlight} = context.shellHighlight;
const strip = html => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

test('each shell is recognised and its parts coloured, text unchanged', () => {
  const ps = 'Get-Service -Name "Spooler" | Where-Object {$_.Status} # état';
  const out = highlight(ps);
  assert.equal(out.lang, 'powershell');
  assert.match(out.html, /<span class="sh-command">Get-Service<\/span>/);
  assert.match(out.html, /<span class="sh-option">-Name<\/span>/);
  assert.match(out.html, /<span class="sh-string">&quot;Spooler&quot;<\/span>/);
  assert.match(out.html, /<span class="sh-comment"># état<\/span>/);
  assert.equal(strip(out.html), ps);
  assert.equal(highlight('sudo systemctl restart nginx # relance').lang, 'bash');
  const cmd = highlight('ipconfig /all\r\nrem fin\r\necho %USERNAME% #pas un commentaire');
  assert.equal(cmd.lang, 'cmd');
  assert.match(cmd.html, /sh-option">\/all/);
  assert.match(cmd.html, /sh-variable">%USERNAME%/);
  assert.doesNotMatch(cmd.html, /sh-comment">#pas/);
});

test('unknown text and markup are only escaped', () => {
  const out = highlight('<script>alert(1)</script>');
  assert.equal(out.lang, '');
  assert.equal(out.html, '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.doesNotMatch(highlight('ls "<img onerror=x>"').html, /<img/);
});
