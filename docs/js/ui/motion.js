// Animations of the whole interface. Nothing to call: every element added to the page is animated by itself,
// so a new feature gets them without any extra code. data-no-motion on an element keeps it (and its content) still.
// The "reduced animations" setting and the system preference turn everything off.
(() => {
  const root = document.documentElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const enabled = () => !reduced.matches && root.dataset.uiMotion !== 'reduced' && !document.hidden && typeof Element.prototype.animate === 'function';
  const STILL = '[data-no-motion],[data-wg-motion],[contenteditable=true],iframe,canvas,video,svg,textarea,.xterm,.remote-desktop';
  const BLOCKS = 'tr,li,article,section,header,fieldset,details,form>label,[class*=card],[class*=-row],[class*=-item],[class*=tile],[class*=panel],[class*=toolbar]';
  const SPRING = 'cubic-bezier(.2,1.35,.35,1)';
  const LIMIT = 36;
  const FRAMES = {
    row: [{opacity: 0, translate: '-28px 0'}, {opacity: 1, translate: '0 0'}],
    block: [{opacity: 0, translate: '0 26px', scale: '.94'}, {opacity: 1, translate: '0 0', scale: '1'}],
    pop: [{opacity: 0, translate: '0 40px', scale: '.82'}, {opacity: 1, translate: '0 0', scale: '1'}]
  };
  // Two elements with the same key are the same thing redrawn (live refresh): digits are ignored.
  const key = element => element.tagName + '|' + element.getAttribute('class') + '|' + element.textContent.replace(/\d+/g, '').slice(0, 80);
  const targets = element => {
    const found = element.matches(BLOCKS) ? [element] : [];
    found.push(...element.querySelectorAll(BLOCKS));
    return found.length ? found : [element];
  };
  const enter = (element, index) => {
    const kind = element.matches('[role=dialog],.modal') ? 'pop' : element.matches('tr,li') ? 'row' : 'block';
    element.animate(FRAMES[kind], {duration: kind === 'pop' ? 520 : 460, delay: Math.min(index * 20, 300), easing: SPRING, fill: 'backwards'});
  };
  // A new section glides in from the side of its tab.
  window.glideSection = direction => {
    if (enabled()) document.querySelector('#content')?.animate([{opacity: 0, translate: `${direction * 72}px 0`}, {opacity: 1, translate: '0 0'}], {duration: 420, easing: 'cubic-bezier(.16,1,.3,1)'});
  };

  new MutationObserver(records => {
    if (!enabled()) return;
    const gone = new Set(), added = [];
    for (const record of records) {
      for (const node of record.removedNodes) if (node.nodeType === 1 && gone.size < 600) for (const element of targets(node).slice(0, 600)) gone.add(key(element));
      for (const node of record.addedNodes) if (node.nodeType === 1 && node.isConnected && !node.closest(STILL)) added.push(node);
    }
    const done = new Set();
    // Read every position first, animate after: alternating both recomputes the layout for each element.
    let hidden = null;
    collect: for (const node of added) {
      for (const element of targets(node)) {
        if (done.size >= LIMIT) break collect;
        if (hidden?.contains(element) || done.has(element) || gone.has(key(element)) || element.closest(STILL) || element.matches('script,style,link,option,br')) continue;
        const box = element.getBoundingClientRect();
        if (!box.width || !box.height || box.top > innerHeight || box.bottom < 0) { if (box.top > innerHeight) hidden = element; continue; }
        done.add(element);
      }
    }
    [...done].forEach(enter);
  }).observe(document.body, {childList: true, subtree: true});

  // A ripple and a burst of sparks where a button is pressed, drawn above the page without touching the button.
  const spark = (x, y, size, color, frames, duration) => {
    const dot = document.createElement('i');
    dot.dataset.wgMotion = '';
    dot.className = 'wg-spark';
    dot.style.cssText = `left:${x - size / 2}px;top:${y - size / 2}px;width:${size}px;height:${size}px;background:${color}`;
    document.body.append(dot);
    dot.animate(frames, {duration, easing: 'cubic-bezier(.15,.7,.3,1)', fill: 'forwards'}).finished.finally(() => dot.remove());
  };
  document.addEventListener('pointerdown', event => {
    const button = event.target.closest?.('button,[role=button],[role=tab],summary,a[class*=btn]');
    if (!button || button.disabled || !enabled() || button.closest('[data-no-motion],#keypad')) return;
    const color = getComputedStyle(button).color, {clientX: x, clientY: y} = event;
    spark(x, y, 18, color, [{opacity: .45, scale: '0'}, {opacity: 0, scale: '7'}], 620);
    for (let i = 0; i < 10; i++) {
      const angle = Math.PI * 2 * i / 10 + Math.random() * .5, distance = 28 + Math.random() * 34;
      spark(x, y, 4 + Math.random() * 4, color, [{opacity: 1, translate: '0 0', scale: '1'}, {opacity: 0, translate: `${Math.cos(angle) * distance}px ${Math.sin(angle) * distance}px`, scale: '0'}], 520 + Math.random() * 260);
    }
  }, true);
})();

// Action buttons get a colour from their label, so a new one is coloured without any extra code.
(() => {
  const TONES = [['save', /^(Enregistrer|Valider|Confirmer|Sauvegarder|Importer|Appliquer)(?!\p{L})/u], ['cancel', /^(Annuler|Fermer)(?!\p{L})/u], ['delete', /^(Supprimer|Retirer|Révoquer|Effacer)(?!\p{L})/u], ['add', /^(Ajouter|Créer|Nouveau|Nouvelle)(?!\p{L})/u], ['edit', /^(Modifier|Renommer)(?!\p{L})/u]];
  const BOXED = '.primary,.secondary,.danger,.settings-btn,.agent-fix,.wb-btn,.modal button,[role=dialog] button';
  const paint = button => {
    // Only real boxed buttons: text links in toolbars and menus keep their own style.
    if (!button.matches(BOXED) || button.closest('[role=menu],.context-menu,.folder-menu,[class*=-menu]')) return;
    const tone = TONES.find(([, words]) => words.test(button.textContent.trim()))?.[0];
    if (tone) button.dataset.tone = tone; else delete button.dataset.tone;
  };
  const scan = element => {
    const own = element.closest('button');
    if (own) paint(own); else element.querySelectorAll('button').forEach(paint);
  };
  scan(document.body);
  new MutationObserver(records => {
    for (const record of records) {
      if (record.target.closest('button')) scan(record.target);
      else for (const node of record.addedNodes) if (node.nodeType === 1) scan(node);
    }
  }).observe(document.body, {childList: true, subtree: true});
})();
