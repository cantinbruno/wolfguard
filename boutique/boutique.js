'use strict';
// The catalogue is products.json, written at build time after validation. Nothing here talks to a server except that file.
(async () => {
  const moving = matchMedia('(prefers-reduced-motion: no-preference)').matches;
  const grid = document.getElementById('shopGrid');
  const euro = value => value.toLocaleString('fr-FR', {style: 'currency', currency: 'EUR'});

  // Drawings of our own, shown while a product has no photo.
  // Each drawing tells what its product does: the moving parts carry the classes animated in boutique.css.
  const rings = '<circle class="ring" cx="100" cy="80" r="34"/><circle class="ring r2" cx="100" cy="80" r="34"/><circle class="ring r3" cx="100" cy="80" r="34"/>';
  const ART = {
    'bloqueur-donnees-usb': '<path class="flow" d="M14 80h44"/><rect class="draw" x="58" y="56" width="62" height="48" rx="12"/><rect class="draw" x="120" y="66" width="30" height="28" rx="3"/><path class="flow f2" d="M150 80h36"/><path class="beat" d="M89 14l24 9v16c0 15-10 23-24 28-14-5-24-13-24-28V23z"/><path class="tick" d="M79 38l8 8 14-16"/>',
    'bloqueurs-ports-usb': '<rect class="draw" x="30" y="104" width="140" height="34" rx="8"/><path d="M48 118h22M90 118h22M132 118h22"/><g class="key"><rect class="pouch" x="50" y="22" width="18" height="34" rx="4"/><rect class="pouch" x="92" y="22" width="18" height="34" rx="4"/><rect class="pouch" x="134" y="22" width="18" height="34" rx="4"/></g><path class="done" d="M88 76l10 10 20-22"/>',
    'caches-webcam': '<rect class="draw" x="30" y="40" width="140" height="80" rx="40"/><circle class="lens" cx="100" cy="80" r="26"/><circle class="lens" cx="100" cy="80" r="10"/><circle class="rec" cx="146" cy="58" r="6"/><rect class="cover" x="68" y="50" width="64" height="60" rx="30"/>',
    'kit-anti-intrus': rings + '<g class="orb"><path d="M93 14a7 7 0 1 0 .1 0M100 17h16m-5 0v7"/><circle cx="162" cy="112" r="9"/><circle cx="162" cy="112" r="3"/><rect x="24" y="103" width="28" height="19" rx="4"/></g><path class="beat" d="M100 40l36 13v26c0 23-15 36-36 43-21-7-36-20-36-43V53z"/><path class="tick" d="M84 79l12 12 22-25"/>',
    'pochettes-cle': '<g class="sig"><path d="M68 34a26 26 0 0 0 0 34M54 24a44 44 0 0 0 0 54M132 34a26 26 0 0 1 0 34M146 24a44 44 0 0 1 0 54"/></g><g class="key"><circle cx="100" cy="46" r="13"/><path d="M100 59v30m0-12h10m-10 12h8"/></g><rect class="pouch" x="64" y="70" width="72" height="80" rx="14"/><path class="flap" d="M64 92h72"/><path class="done" d="M86 120l10 10 20-22"/>',
    'kit-vie-privee': '<rect class="draw" x="30" y="26" width="140" height="108" rx="14"/><circle class="lens" cx="100" cy="80" r="28"/><circle class="lens" cx="100" cy="80" r="11"/><circle class="rec" cx="150" cy="44" r="6"/><rect class="cover" x="66" y="46" width="68" height="68" rx="12"/>',
    'organiseur-cables': '<path class="flow" d="M16 46c60 0 40 68 100 68s40-52 70-52"/><path class="flow f2" d="M16 80c70 0 40-44 92-44s36 60 76 60"/><path class="flow f3" d="M16 116c50 0 46-30 92-30s44 40 76 40"/><rect class="clip" x="42" y="42" width="24" height="84" rx="10"/><rect class="clip c2" x="134" y="42" width="24" height="84" rx="10"/>'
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

  // The first three products, one full screen each: scrolling turns and grows the object, and the colour changes.
  const WORDS = {'bloqueur-donnees-usb': 'DONNÉES', 'bloqueurs-ports-usb': 'PORTS', 'caches-webcam': 'CAMÉRA'};
  const scenes = shop.products.slice(0, 3).map((product, index) => {
    const make = (tag, name, text) => Object.assign(document.createElement(tag), {className: name, textContent: text || ''});
    const scene = make('section', 'scene tone' + index), stage = make('div', 'stage'), object = make('div', 'object'), pitch = make('div', 'pitch');
    object.innerHTML = art(product.id);
    const link = make('a', 'shop-buy big', 'Voir le produit');
    link.href = product.draft ? '#produits' : 'produit-' + product.id + '.html';
    pitch.append(make('h2', '', product.name), make('p', '', product.description), make('strong', 'shop-price', euro(product.price) + ' TTC'), link);
    stage.append(make('span', 'word', WORDS[product.id] || 'PROTÈGE'));
    for (let i = 0; i < 9; i++) {
      const bubble = make('i', 'bubble');
      bubble.style.setProperty('--left', (i * 37 + index * 11) % 96 + '%');
      bubble.style.setProperty('--size', 12 + (i * 23) % 44 + 'px');
      bubble.style.setProperty('--time', 6 + (i * 7) % 8 + 's');
      stage.append(bubble);
    }
    stage.append(object, pitch); scene.append(stage); document.getElementById('story').append(scene);
    return scene;
  });
  if (moving) {
    let waiting = false;
    const follow = () => {
      waiting = false;
      for (const scene of scenes) {
        const box = scene.getBoundingClientRect(), p = Math.min(1, Math.max(0, -box.top / Math.max(1, box.height - innerHeight)));
        scene.style.setProperty('--p', p.toFixed(3));
        scene.style.setProperty('--s', Math.sin(Math.PI * p).toFixed(3));
      }
    };
    addEventListener('scroll', () => { if (!waiting) { waiting = true; requestAnimationFrame(follow); } }, {passive: true});
    addEventListener('resize', follow);
    follow();
  }
})();
