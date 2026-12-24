// Builds boutique/dist from the public sources and the owner's private identity file (never in the repository).
//   node boutique/build.mjs        then, to publish:  cd boutique && npx wrangler@latest deploy
import {readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync, existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import os from 'node:os';

const here = path.dirname(fileURLToPath(import.meta.url));
export const IDENTITY = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share'), 'WolfGuardWeb', 'private', 'boutique-identite.json');
const escape = value => String(value).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

export function checkCatalogue(catalogue) {
  if (!catalogue || typeof catalogue.name !== 'string' || !catalogue.name.trim() || !Array.isArray(catalogue.products)) throw new Error('products.json : « name » et « products » sont obligatoires.');
  const ids = new Set();
  for (const p of catalogue.products) {
    const where = 'produit « ' + (p?.name || p?.id || '?') + ' » : ';
    if (typeof p.id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(p.id) || ids.has(p.id)) throw new Error(where + 'identifiant manquant, en double ou invalide (lettres minuscules, chiffres, tirets).');
    ids.add(p.id);
    if (typeof p.name !== 'string' || !p.name.trim()) throw new Error(where + 'nom manquant.');
    if (!(Number(p.price) > 0)) throw new Error(where + 'prix TTC manquant.');
    // Only a Stripe payment link may sit behind the buy button: nothing else gets a customer's money.
    if (p.stock !== false && !/^https:\/\/buy\.stripe\.com\/[A-Za-z0-9_\-/?=&%.]+$/.test(String(p.link || ''))) throw new Error(where + 'lien de paiement Stripe (https://buy.stripe.com/…) manquant.');
    if ([p.image, ...(p.images || [])].some(url => url && !/^https:\/\//.test(url))) throw new Error(where + 'l’image doit être une adresse https.');
    if ((p.faq || []).some(entry => !entry?.q || !entry?.a)) throw new Error(where + 'chaque question fréquente demande « q » et « a ».');
  }
  return catalogue;
}

export function checkIdentity(identity) {
  const missing = ['nom', 'adresse', 'email', 'siret', 'mediateur'].filter(key => typeof identity?.[key] !== 'string' || !identity[key].trim());
  if (missing.length) throw new Error('Identité du vendeur incomplète (' + missing.join(', ') + '). Ces mentions sont obligatoires sur une boutique en ligne en France.');
  return identity;
}

// The same header and footer on every page.
const HEAD = '<header class="shop-head"><a href="./" class="shop-name">← Retour à la boutique</a><nav><a href="./#produits">Produits</a><a href="contact.html">Contact</a></nav></header>';
const FOOT = '<footer class="shop-foot"><a href="contact.html">Contact</a><a href="livraison.html">Livraison</a><a href="mentions.html">Mentions légales</a><a href="cgv.html">Conditions de vente</a><a href="retours.html">Retours et remboursements</a></footer>';

const page = (title, body) => '<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'self\'"><title>' + escape(title) + '</title><link rel="stylesheet" href="boutique.css"></head><body>' + HEAD + '<main class="legal"><h1>' + escape(title) + '</h1>' + body + '</main>' + FOOT + '</body></html>';

const shell = (title, body, csp) => '<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="' + csp + '"><title>' + escape(title) + '</title><link rel="stylesheet" href="boutique.css"></head><body>' + HEAD + body + FOOT + '</body></html>';

// One page per product, written at build time: photos, strong points, delivery, questions.
export function productPage(p) {
  const e = escape, images = [...new Set([p.image, ...(p.images || [])].filter(Boolean))];
  const price = Number(p.price).toLocaleString('fr-FR', {style: 'currency', currency: 'EUR'});
  const about = '<meta name="description" content="' + e(String(p.description || p.name).slice(0, 160)) + '">';
  // Without a photo, the animated object of the home page stands in its place.
  const visual = images.length ? '<div class="product-photos">' + images.map(url => '<img src="' + e(url) + '" alt="' + e(p.name) + '" loading="lazy">').join('') + '</div>'
    : '<div class="showroom stage" data-product="' + e(p.id) + '"></div>';
  return shell(p.name, '<main class="product">' + visual + '<div class="product-info"><h1>' + e(p.name) + '</h1><p class="shop-price">' + e(price) + ' TTC</p><p>' + e(p.description || '') + '</p>'
    + (p.highlights?.length ? '<ul>' + p.highlights.map(line => '<li>' + e(line) + '</li>').join('') + '</ul>' : '')
    + (p.soon ? '<span class="shop-soldout">Bientôt disponible</span>' : p.stock === false ? '<span class="shop-soldout">Épuisé</span>' : '<a class="shop-buy" href="' + e(p.link) + '" rel="noopener noreferrer">Acheter</a>')
    + (p.delivery ? '<p class="shop-delivery">Livraison : ' + e(p.delivery) + '</p>' : '')
    + '<p class="shop-delivery">14 jours pour changer d’avis · garantie légale 2 ans · paiement par Stripe</p>'
    + (p.faq?.length ? '<h2>Questions fréquentes</h2>' + p.faq.map(entry => '<details><summary>' + e(entry.q) + '</summary><p>' + e(entry.a) + '</p></details>').join('') : '')
    + '</div></main>' + (images.length ? '' : '<script src="boutique.js"></script>'), "default-src 'none'; script-src 'self'; style-src 'self'; img-src https:; base-uri 'none'; form-action 'none'").replace('<title>', () => about + '<title>');
}

// Help pages: what a buyer looks for before paying, and where Stripe sends them afterwards.
export function helpPages(id) {
  const e = escape, mail = '<a href="mailto:' + e(id.email) + '">' + e(id.email) + '</a>';
  return {
    'contact.html': page('Contact', '<p><a class="shop-buy big" href="https://www.wavetools.fr/contact/" rel="noopener">Ouvrir le formulaire de contact WaveTools</a></p><p>Vous pouvez aussi écrire à ' + mail + (id.telephone ? ' ou appelez le ' + e(id.telephone) : '') + ', en indiquant votre numéro de commande si vous en avez un.</p>'),
    'livraison.html': page('Livraison', '<h2>Délais</h2><p>Le délai indicatif figure sur chaque fiche produit. Les produits sont expédiés par notre fournisseur.</p><h2>Suivi</h2><p>Pour savoir où en est votre colis, écrivez à ' + mail + '.</p><h2>Retard</h2><p>Sans livraison 30 jours après la commande, vous pouvez l’annuler et être remboursé.</p>'),
    'merci.html': page('Merci pour votre commande', '<p>Votre paiement est enregistré. Stripe vous envoie le reçu par courriel.</p><p>Pour toute question : ' + mail + '.</p>')
  };
}

// Draft legal pages: the structure French law asks of a distance seller. They must be read and adapted by the owner.
export function legalPages(shop, id) {
  const e = escape, tva = id.tva === false ? '' : '<p>TVA non applicable, article 293 B du CGI.</p>';
  const seller = '<p><strong>' + e(id.nom) + '</strong>, entrepreneur individuel<br>' + e(id.adresse) + '<br>SIRET : ' + e(id.siret) + '<br>Courriel : ' + e(id.email) + (id.telephone ? '<br>Téléphone : ' + e(id.telephone) : '') + '</p>' + tva;
  return {
    'mentions.html': page('Mentions légales', '<h2>Éditeur</h2>' + seller + '<h2>Hébergement</h2><p>Cloudflare, Inc., 101 Townsend Street, San Francisco, CA 94107, États-Unis.</p><h2>Paiement</h2><p>Les paiements sont traités par Stripe. Nous ne voyons ni ne conservons vos données bancaires.</p><h2>Données personnelles</h2><p>Les informations saisies à la commande (nom, adresse, courriel) servent uniquement à traiter et livrer la commande. Vous pouvez demander leur accès ou leur suppression à ' + e(id.email) + '.</p>'),
    'cgv.html': page('Conditions générales de vente', '<h2>Vendeur</h2>' + seller + '<h2>Prix et paiement</h2><p>Les prix sont indiqués en euros, toutes taxes comprises. Le paiement est exigible à la commande, par carte, via Stripe.</p><h2>Livraison</h2><p>Les produits sont expédiés par notre fournisseur ; le délai indicatif figure sur chaque fiche produit. Un retard de plus de 30 jours ouvre droit à l’annulation de la commande et au remboursement.</p><h2>Droit de rétractation</h2><p>Vous disposez de 14 jours à compter de la réception pour vous rétracter sans donner de motif. Voir la page « Retours et remboursements ».</p><h2>Garanties</h2><p>Les produits bénéficient de la garantie légale de conformité (2 ans) et de la garantie des vices cachés, conformément au Code de la consommation.</p><h2>Médiation</h2><p>En cas de litige, vous pouvez recourir gratuitement au médiateur de la consommation : ' + e(id.mediateur) + '.</p>'),
    'retours.html': page('Retours et remboursements', '<h2>Se rétracter</h2><p>Vous avez 14 jours après réception pour nous écrire à ' + e(id.email) + ' en indiquant votre numéro de commande. Nous vous indiquons ensuite l’adresse de retour.</p><h2>Remboursement</h2><p>Nous remboursons la totalité du prix, frais de livraison standard compris, au plus tard 14 jours après avoir reçu votre demande, sur le moyen de paiement utilisé. Les frais de retour sont à votre charge.</p><h2>Produit abîmé ou non conforme</h2><p>Écrivez-nous avec une photo : nous remplaçons le produit ou nous le remboursons, retour à nos frais.</p>')
  };
}

// A product marked "draft": true stays in products.json but is not put online.
export const published = catalogue => ({...catalogue, products: (catalogue?.products || []).filter(p => !p.draft)});

export function build({catalogue = JSON.parse(readFileSync(path.join(here, 'products.json'), 'utf8')), identity = JSON.parse(readFileSync(IDENTITY, 'utf8')), out = path.join(here, 'dist')} = {}) {
  catalogue = checkCatalogue(published(catalogue)); checkIdentity(identity);
  rmSync(out, {recursive: true, force: true}); mkdirSync(out, {recursive: true});
  for (const file of ['index.html', 'boutique.css', 'boutique.js']) copyFileSync(path.join(here, file), path.join(out, file));
  writeFileSync(path.join(out, 'products.json'), JSON.stringify(catalogue));
  for (const product of catalogue.products) writeFileSync(path.join(out, 'produit-' + product.id + '.html'), productPage(product));
  for (const [name, html] of Object.entries({...legalPages(catalogue, identity), ...helpPages(identity)})) writeFileSync(path.join(out, name), html);
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    if (!existsSync(IDENTITY)) throw new Error('Fichier d’identité absent : crée ' + IDENTITY + ' avec nom, adresse, email, siret, mediateur (et telephone). Il reste sur ce PC, jamais dans le dépôt.');
    console.log('Boutique prête dans ' + build());
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
