import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, existsSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {checkCatalogue, checkIdentity, legalPages, build} from '../boutique/build.mjs';

const product = (extra = {}) => ({id: 'lampe-lune', name: 'Lampe Lune', price: 29.9, link: 'https://buy.stripe.com/test_abc123', ...extra});
const identity = {nom: 'Jean Test', adresse: '1 rue Exemple, 75000 Paris', email: 'vendeur@example.invalid', siret: '000 000 000 00000', mediateur: 'Médiateur Exemple'};

test('only a Stripe payment link, a price and a clean id are accepted', () => {
  assert.doesNotThrow(() => checkCatalogue({name: 'B', products: [product()]}));
  assert.throws(() => checkCatalogue({name: 'B', products: [product({link: 'https://evil.example/pay'})]}), /Stripe/);
  assert.throws(() => checkCatalogue({name: 'B', products: [product({link: 'javascript:alert(1)'})]}), /Stripe/);
  assert.throws(() => checkCatalogue({name: 'B', products: [product({price: 0})]}), /prix/);
  assert.throws(() => checkCatalogue({name: 'B', products: [product(), product()]}), /double/);
  assert.throws(() => checkCatalogue({name: 'B', products: [product({image: 'http://x.example/a.png'})]}), /https/);
  assert.doesNotThrow(() => checkCatalogue({name: 'B', products: [product({stock: false, link: undefined})]}), 'a sold-out product needs no link');
});

test('the seller identity is mandatory, and legal pages escape what it contains', () => {
  assert.throws(() => checkIdentity({...identity, mediateur: ''}), /mediateur/);
  const pages = legalPages({name: 'B'}, {...identity, nom: '<script>x</script>'});
  assert.deepEqual(Object.keys(pages).sort(), ['cgv.html', 'mentions.html', 'retours.html']);
  for (const html of Object.values(pages)) assert.ok(!html.includes('<script>'));
  for (const name of ['mentions.html', 'cgv.html']) assert.ok(pages[name].includes('&lt;script&gt;'), name);
  assert.match(pages['cgv.html'], /14 jours/);
});

test('the build writes the shop and the legal pages, and refuses an invalid catalogue', () => {
  const out = mkdtempSync(path.join(tmpdir(), 'wg-shop-'));
  try {
    build({catalogue: {name: 'B', products: [product()]}, identity, out});
    for (const file of ['index.html', 'boutique.js', 'boutique.css', 'products.json', 'mentions.html', 'cgv.html', 'retours.html']) assert.ok(existsSync(path.join(out, file)), file);
    assert.equal(JSON.parse(readFileSync(path.join(out, 'products.json'), 'utf8')).products[0].id, 'lampe-lune');
    assert.throws(() => build({catalogue: {name: 'B', products: [product({link: 'x'})]}, identity, out}), /Stripe/);
  } finally { rmSync(out, {recursive: true, force: true}); }
});

test('each product gets its own page, with escaped text and only https photos', async () => {
  const {productPage} = await import('../boutique/build.mjs');
  const html = productPage(product({description: '<script>x</script>', images: ['https://x.example/a.png'], highlights: ['Solide'], faq: [{q: 'Taille ?', a: '10 cm'}]}));
  assert.ok(!html.includes('<script>'));
  for (const text of ['https://x.example/a.png', 'Solide', 'Taille ?', 'buy.stripe.com']) assert.ok(html.includes(text), text);
  assert.throws(() => checkCatalogue({name: 'B', products: [product({images: ['http://x.example/a.png']})]}), /https/);
  assert.throws(() => checkCatalogue({name: 'B', products: [product({faq: [{q: 'x'}]})]}), /question/);
});

test('drafts stay offline, and the help pages are written', async () => {
  const {published} = await import('../boutique/build.mjs');
  const out = mkdtempSync(path.join(tmpdir(), 'wg-shop-'));
  try {
    const catalogue = JSON.parse(readFileSync(new URL('../boutique/products.json', import.meta.url), 'utf8'));
    assert.doesNotThrow(() => checkCatalogue(published(catalogue)));
    build({catalogue: {name: 'B', products: [product(), product({id: 'brouillon', draft: true, link: ''})]}, identity, out});
    for (const file of ['contact.html', 'livraison.html', 'merci.html', 'produit-lampe-lune.html']) assert.ok(existsSync(path.join(out, file)), file);
    assert.ok(!existsSync(path.join(out, 'produit-brouillon.html')));
    assert.ok(!readFileSync(path.join(out, 'products.json'), 'utf8').includes('brouillon'));
  } finally { rmSync(out, {recursive: true, force: true}); }
});

test('a product without a photo shows the animated object, and one not yet on sale has no buy link', async () => {
  const {productPage} = await import('../boutique/build.mjs');
  const bare = productPage(product({soon: true, stock: false}));
  assert.ok(bare.includes('data-product="lampe-lune"') && bare.includes('boutique.js') && bare.includes('Bientôt disponible'));
  assert.ok(!bare.includes('buy.stripe.com'));
  assert.ok(!productPage(product({images: ['https://x.example/a.png']})).includes('data-product'));
});

test('the contact page points to the WaveTools form and keeps an e-mail address', async () => {
  const {helpPages} = await import('../boutique/build.mjs');
  const html = helpPages(identity)['contact.html'];
  assert.ok(html.includes('https://www.wavetools.fr/contact/') && html.includes(identity.email));
});
