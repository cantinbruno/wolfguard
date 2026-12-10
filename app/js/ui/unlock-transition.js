'use strict';

const unlockTransition = (() => {
  let current = null;
  const reveal = (destination = 'app') => {
    $('#connectionGate').classList.add('hidden');
    $('#lock').classList.toggle('hidden', destination !== 'lock');
    $('#app').classList.toggle('hidden', destination === 'lock');
    if (destination === 'lock') $('#startupSplash')?.remove();
  };
  const clean = run => {
    run.timeline?.kill();
    run.overlay.remove();
    if (current === run) {
      current = null;
      run.target.inert = false;
      run.target.removeAttribute('aria-hidden');
    }
  };
  const NS = 'http://www.w3.org/2000/svg';
  // Outline of the wolf (same shapes as images/logo-loup.svg), drawn stroke by stroke in neon.
  const WOLF = ['M7 4 23 13Q32 9 41 13L57 4 53 27 61 38 52 37 55 45 43 48 38 57 32 62 26 57 21 48 9 45 12 37 3 38 11 27Z', 'm11 10 11 8-8 9Z', 'm53 10-11 8 8 9Z', 'M14 27 23 20 28 31 23 43 17 41 20 36 10 35Z', 'm50 27-9-7-5 11 5 12 6-2-3-5 10-1Z', 'm23 20 9-4 9 4-9 16Z', 'm16 28 11 3-2 4-7-2Z', 'm48 28-11 3 2 4 7-2Z', 'm28 34-4 13 8 11 8-11-4-13-4 5Z', 'm26 45 6-2 6 2-2 5h-8Z', 'M32 50v5m-5-1 5 2 5-2'];
  const make = (tag, className, parent) => {
    const node = document.createElement(tag);
    node.className = className;
    parent.appendChild(node);
    return node;
  };
  const outline = () => {
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 64 64');
    svg.setAttribute('class', 'unlock-outline');
    const paths = WOLF.map(d => {
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('d', d);
      svg.appendChild(path);
      return path;
    });
    return {svg, paths};
  };
  // The whole show is one GSAP timeline (about 5 s): neon drawing, shock waves, sparks, then the doors open on the app.
  const build = (run, {size, height, dx, dy, scale}) => {
    const {overlay, stage, image, doors, beam, grid, rings, sparks, svg, paths} = run.parts;
    const gsap = window.gsap, tl = gsap.timeline({defaults: {ease: 'power2.out'}, onComplete: () => run.done?.()});
    const wide = Math.hypot(innerWidth, innerHeight), glow = (blur, alpha) => `drop-shadow(0 0 ${blur}px rgba(34,211,238,${alpha})) drop-shadow(0 0 ${blur * 2.2}px rgba(122,160,255,${alpha}))`;
    gsap.set(stage, {x: dx, y: dy, scale: 1, transformOrigin: '50% 50%'});
    gsap.set(image, {opacity: 0});
    gsap.set(paths, {drawSVG: '0%'});
    gsap.set(svg, {filter: glow(3, .8)});
    gsap.set(rings, {xPercent: -50, yPercent: -50, scale: .15, opacity: 0});
    gsap.set(beam, {xPercent: -50, scaleX: .02, scaleY: 0, opacity: 0});
    gsap.set(sparks, {xPercent: -50, yPercent: -50, opacity: 0});
    gsap.set(grid, {'--r': '0%', opacity: 0});
    // 0 - 1.5 s: the logo flies to the centre while its outline is drawn in neon.
    tl.to(stage, {x: 0, y: 0, scale, duration: 1.1, ease: 'power3.inOut'}, 0)
      .to(grid, {opacity: .9, duration: .8}, .2)
      .to(paths, {drawSVG: '100%', duration: 1.3, stagger: .07, ease: 'power1.inOut'}, .15)
      .to(svg, {filter: glow(9, 1), duration: 1.2}, .2)
    // 1.5 - 3.2 s: the fur fills in, the wolf pulses and sends shock waves that light the grid.
      .to(image, {opacity: 1, duration: .6, ease: 'sine.inOut'}, 1.5)
      .to(paths, {opacity: 0, duration: .5}, 1.9)
      .fromTo(stage, {rotation: 0}, {scale: scale * 1.14, duration: .28, ease: 'power2.out', yoyo: true, repeat: 1}, 2.05)
      .to(svg, {filter: glow(18, 1), duration: .3, yoyo: true, repeat: 1}, 2.05)
      .to(rings, {scale: wide / 240 * 1.1, duration: 1.5, stagger: .22, ease: 'power2.out', keyframes: {opacity: [0, .9, 0]}}, 2.05)
      .to(grid, {'--r': '140%', duration: 1.7, ease: 'power2.out'}, 2.05)
    // 3.2 - 3.9 s: the logo bursts into sparks.
      .to(stage, {scale: scale * 1.5, opacity: 0, filter: 'blur(6px)', duration: .7, ease: 'power3.in'}, 3.1)
      .set(sparks, {opacity: 1, x: 0, y: 0, scale: 1}, 3.1)
      .to(sparks, {
        x: i => Math.cos(i * 2.399) * wide * (.22 + (i % 7) * .07),
        y: i => Math.sin(i * 2.399) * wide * (.22 + (i % 7) * .07),
        scale: i => .4 + (i % 4) * .5, opacity: 0, duration: 1.2, stagger: .008, ease: 'power3.out'
      }, 3.1)
    // 3.7 - 5 s: a beam of light cuts the screen and the two doors slide away.
      .to(beam, {scaleY: 1, opacity: 1, scaleX: 1, duration: .45, ease: 'power3.out'}, 3.55)
      .to(doors[0], {xPercent: -101, duration: 1.2, ease: 'power3.inOut'}, 3.8)
      .to(doors[1], {xPercent: 101, duration: 1.2, ease: 'power3.inOut'}, 3.8)
      .to(beam, {scaleX: 28, opacity: 0, duration: 1.1, ease: 'power2.in'}, 3.95)
      .to(grid, {opacity: 0, duration: .6}, 4)
      .set(overlay, {pointerEvents: 'none'}, 4.2);
    return tl;
  };
  return {
    get active() {
      return current !== null
    },
    cancel() {
      if (!current) return;
      const run = current;
      run.cancelled = true;
      run.done?.();
      clean(run);
    },
    async play(options = {}) {
      this.cancel();
      const destination = options.destination === 'lock' ? 'lock' : 'app';
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.uiMotion === 'reduced';
      if (calm || !window.gsap || !Element.prototype.animate) {
        reveal(destination);
        return true
      }
      const gsap = window.gsap;
      if (window.DrawSVGPlugin && !gsap.plugins.drawSVG) gsap.registerPlugin(window.DrawSVGPlugin);
      const logo = (destination === 'lock' ? $('#startupSplash .wolf-logo') : null) || $('#lock .wolf-logo');
      const overlay = document.createElement('div');
      overlay.id = 'unlockTransition';
      overlay.className = 'unlock-transition';
      overlay.setAttribute('aria-hidden', 'true');
      // The doors are the bottom layer: they hide the app until the beam splits them, the show plays above them.
      const doors = ['unlock-door-left', 'unlock-door-right'].map(name => make('div', 'unlock-door ' + name, overlay));
      const grid = make('div', 'unlock-grid', overlay);
      const rings = [0, 1, 2, 3].map(() => make('div', 'unlock-ring', overlay));
      const stage = make('div', 'unlock-logo-stage', overlay);
      const image = make('img', 'unlock-logo-image', stage);
      image.src = logo?.currentSrc || logo?.src || 'images/logo-loup.svg';
      image.alt = '';
      const {svg, paths} = outline();
      stage.appendChild(svg);
      const sparks = Array.from({length: 48}, () => make('i', 'unlock-spark', overlay));
      const beam = make('div', 'unlock-beam', overlay);
      const run = {
        overlay,
        target: $(destination === 'lock' ? '#lock' : '#app'),
        timeline: null,
        done: null,
        cancelled: false,
        parts: {overlay, stage, image, doors, beam, grid, rings, sparks, svg, paths}
      };
      current = run;
      try {
        // Decode the overlay's own image before hiding the access screen.
        await image.decode();
        if (run.cancelled) return false;
        const bounds = logo?.getBoundingClientRect();
        const size = bounds?.width || 112,
          height = bounds?.height || size;
        const dx = bounds?.width ? bounds.left + size / 2 - innerWidth / 2 : 0;
        const dy = bounds?.height ? bounds.top + height / 2 - innerHeight / 2 : 0;
        // A viewport-relative anchor keeps the animation alive through native resizes.
        Object.assign(stage.style, {
          left: `calc(50% - ${size/2}px)`,
          top: `calc(50% - ${height/2}px)`,
          width: size + 'px',
          height: height + 'px'
        });
        document.body.appendChild(overlay);
        run.target.inert = true;
        run.target.setAttribute('aria-hidden', 'true');
        reveal(destination);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        if (run.cancelled) return false;
        const scale = Math.min(330, innerWidth * .66, innerHeight * .48) / size;
        const finished = new Promise(resolve => { run.done = resolve; });
        run.timeline = build(run, {size, height, dx, dy, scale});
        await finished;
        return !run.cancelled;
      } catch (error) {
        if (!run.cancelled) {
          console.warn('Unlock animation failed:', error);
          reveal(destination)
        }
        return !run.cancelled;
      } finally {
        clean(run);
      }
    }
  };
})();
