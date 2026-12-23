'use strict';
// The catalogue is products.json, written at build time after validation. Nothing here talks to a server except that file.
(async () => {
  const moving = matchMedia('(prefers-reduced-motion: no-preference)').matches;
  const grid = document.getElementById('shopGrid');
  const euro = value => value.toLocaleString('fr-FR', {style: 'currency', currency: 'EUR'});

  // Drawings of our own, shown while a product has no photo.
  const ART = {
    'kit-anti-intrus': '<path d="M100 22l58 20v40c0 36-24 56-58 68-34-12-58-32-58-68V42z"/><path d="M76 82l18 18 32-36"/>',
    'pochettes-cle': '<rect x="56" y="38" width="88" height="100" rx="16"/><path d="M56 62h88"/><circle cx="86" cy="98" r="14"/><path d="M100 98h30m-10 0v12"/>',
    'kit-vie-privee': '<circle cx="100" cy="72" r="38"/><circle cx="100" cy="72" r="14"/><rect x="48" y="120" width="104" height="20" rx="10"/>',
    'organiseur-cables': '<path d="M24 60c50 0 30 60 76 60s30-70 76-70"/><rect x="50" y="56" width="26" height="30" rx="8"/><rect x="124" y="74" width="26" height="30" rx="8"/>'
  };
  const art = id => '<svg class="shop-art" viewBox="0 0 200 160" aria-hidden="true"><defs><linearGradient id="art" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="200" y2="160"><stop offset="0" stop-color="#22d3ee"/><stop offset="1" stop-color="#f472b6"/></linearGradient></defs>' + (ART[id] || ART['kit-anti-intrus']) + '</svg>';

  const watch = 'IntersectionObserver' in window ? new IntersectionObserver(entries => entries.forEach(entry => { if (entry.isIntersecting) { entry.target.classList.add('seen'); watch.unobserve(entry.target); } }), {threshold: .12}) : null;
  const reveal = element => watch ? watch.observe(element) : element.classList.add('seen');
  document.querySelectorAll('.reveal').forEach(reveal);

  const bar = document.getElementById('progress');
  addEventListener('scroll', () => { bar.style.transform = 'scaleX(' + scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight) + ')'; }, {passive: true});

  // Points joined by lines, drawn towards the pointer. Stopped when reduced motion is asked.
  const sky = document.getElementById('sky'), pen = sky.getContext('2d'), pointer = {x: -999, y: -999};
  if (moving && pen) {
    let dots = [];
    const size = () => {
      sky.width = sky.clientWidth; sky.height = sky.clientHeight;
      dots = Array.from({length: Math.min(70, Math.round(sky.width / 16))}, () => ({x: Math.random() * sky.width, y: Math.random() * sky.height, dx: Math.random() - .5, dy: Math.random() - .5}));
    };
    const frame = () => {
      pen.clearRect(0, 0, sky.width, sky.height);
      for (const [i, dot] of dots.entries()) {
        dot.x = (dot.x + dot.dx * .5 + sky.width) % sky.width; dot.y = (dot.y + dot.dy * .5 + sky.height) % sky.height;
        pen.fillStyle = '#7dd3fc'; pen.fillRect(dot.x, dot.y, 2, 2);
        for (const other of [...dots.slice(i + 1), pointer]) {
          const gap = Math.hypot(dot.x - other.x, dot.y - other.y);
          if (gap < 120) { pen.strokeStyle = 'rgba(139,92,246,' + (1 - gap / 120) + ')'; pen.beginPath(); pen.moveTo(dot.x, dot.y); pen.lineTo(other.x, other.y); pen.stroke(); }
        }
      }
      requestAnimationFrame(frame);
    };
    addEventListener('resize', size);
    addEventListener('pointermove', event => { const box = sky.getBoundingClientRect(); pointer.x = event.clientX - box.left; pointer.y = event.clientY - box.top; }, {passive: true});
    size(); frame();
  }

  let shop;
  try { shop = await (await fetch('products.json', {cache: 'no-cache'})).json(); }
  catch { grid.innerHTML = '<li class="shop-empty">La boutique est momentanément indisponible.</li>'; return; }
  document.getElementById('shopName').textContent = shop.name;
  document.title = shop.name;
  document.getElementById('shopIntro').textContent = shop.intro || '';
  if (!shop.products.length) { grid.innerHTML = '<li class="shop-empty">Les premiers produits arrivent bientôt.</li>'; return; }
  for (const product of shop.products) {
    const card = document.createElement('li'), body = document.createElement('div'), title = document.createElement('h3'), text = document.createElement('p'), price = document.createElement('span'), delivery = document.createElement('span');
    card.className = 'shop-card reveal';
    if (product.image) { const picture = document.createElement('img'); picture.src = product.image; picture.alt = product.name; picture.loading = 'lazy'; card.append(picture); }
    else card.innerHTML = art(product.id);
    // The first product of the catalogue is the one put forward.
    const star = product === shop.products[0];
    if (star) card.classList.add('star');
    title.textContent = product.name; text.textContent = product.description || '';
    price.className = 'shop-price'; price.textContent = euro(product.price) + ' TTC';
    delivery.className = 'shop-delivery'; delivery.textContent = product.delivery ? 'Livraison : ' + product.delivery : '';
    const more = document.createElement('a'); more.className = 'shop-more'; more.href = 'produit-' + product.id + '.html'; more.textContent = 'Voir le produit';
    if (star) { const badge = document.createElement('span'); badge.className = 'badge'; badge.textContent = 'Produit phare'; body.append(badge); }
    body.append(title, text);
    if (star && product.highlights?.length) { const list = document.createElement('ul'); list.append(...product.highlights.map(line => Object.assign(document.createElement('li'), {textContent: line}))); body.append(list); }
    body.append(price, delivery);
    // A draft only shows in the local preview: it has no page and cannot be bought.
    if (!product.draft) body.append(more);
    if (product.draft || product.stock === false) { const sold = document.createElement('span'); sold.className = 'shop-soldout'; sold.textContent = product.draft ? 'Bientôt disponible' : 'Épuisé'; body.append(sold); }
    else { const buy = document.createElement('a'); buy.className = 'shop-buy'; buy.href = product.link; buy.rel = 'noopener noreferrer'; buy.textContent = 'Acheter'; body.append(buy); }
    card.append(body); grid.append(card);
    // The card leans towards the pointer and lights up where it is.
    if (moving && !star) {
      card.onpointermove = event => {
        const box = card.getBoundingClientRect(), x = (event.clientX - box.left) / box.width, y = (event.clientY - box.top) / box.height;
        card.style.setProperty('--x', x * 100 + '%'); card.style.setProperty('--y', y * 100 + '%');
        card.style.transform = 'perspective(800px) rotateX(' + (.5 - y) * 10 + 'deg) rotateY(' + (x - .5) * 12 + 'deg) translateY(-6px)';
      };
      card.onpointerleave = () => { card.style.transform = ''; };
    }
    reveal(card);
  }
})();
