'use strict';
// The catalogue is products.json, written at build time after validation. Nothing here talks to a server except that file.
(async () => {
  const grid = document.getElementById('shopGrid');
  const euro = value => value.toLocaleString('fr-FR', {style: 'currency', currency: 'EUR'});
  let shop;
  try { shop = await (await fetch('products.json', {cache: 'no-cache'})).json(); }
  catch { grid.innerHTML = '<li class="shop-empty">La boutique est momentanément indisponible.</li>'; return; }
  document.getElementById('shopName').textContent = shop.name;
  document.title = shop.name;
  document.getElementById('shopIntro').textContent = shop.intro || '';
  if (!shop.products.length) { grid.innerHTML = '<li class="shop-empty">Les premiers produits arrivent bientôt.</li>'; return; }
  for (const product of shop.products) {
    const card = document.createElement('li'), body = document.createElement('div'), title = document.createElement('h2'), text = document.createElement('p'), price = document.createElement('span'), delivery = document.createElement('span');
    card.className = 'shop-card';
    if (product.image) { const picture = document.createElement('img'); picture.src = product.image; picture.alt = product.name; picture.loading = 'lazy'; card.append(picture); }
    title.textContent = product.name; text.textContent = product.description || '';
    price.className = 'shop-price'; price.textContent = euro(product.price) + ' TTC';
    delivery.className = 'shop-delivery'; delivery.textContent = product.delivery ? 'Livraison : ' + product.delivery : '';
    const more = document.createElement('a'); more.className = 'shop-more'; more.href = 'produit-' + product.id + '.html'; more.textContent = 'Voir le produit';
    body.append(title, text, price, delivery, more);
    if (product.stock === false) { const sold = document.createElement('span'); sold.className = 'shop-soldout'; sold.textContent = 'Épuisé'; body.append(sold); }
    else { const buy = document.createElement('a'); buy.className = 'shop-buy'; buy.href = product.link; buy.rel = 'noopener noreferrer'; buy.textContent = 'Acheter'; body.append(buy); }
    card.append(body); grid.append(card);
  }
})();
