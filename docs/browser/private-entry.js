'use strict';

// Check the private query key with the existing API before decrypting the
// startup document. Never put the key in public source, storage or logs.
(async () => {
  if (window.top !== window.self) return;
  const missing = () => location.replace('https://site-introuvable.invalid/');
  window.addEventListener('hashchange', () => location.reload());
  // The production address is exact: aliases, other paths and extra parameters
  // must not become alternate working links, even with the correct fragment.
  const local = ['localhost','127.0.0.1'].includes(location.hostname);
  // The key travels after "#" (#access=…), which the browser never sends to the site's host. The former form
  // (?access=…) still opens, then the address is rewritten to the new form.
  const fromHash = /^#access=([a-f0-9]{64})(?:&account=([a-f0-9]{64}))?$/.exec(location.hash),
    fromQuery = !fromHash && /^\?access=([a-f0-9]{64})$/.exec(location.search),
    legacyHash = /^#account=([a-f0-9]{64})$/.exec(location.hash);
  if ((!local && location.origin !== 'https://wolfguard.wavetools.fr') || location.pathname !== '/') return missing();
  if (fromHash ? location.search : !fromQuery || (location.hash && !legacyHash)) return missing();
  const keyHex = (fromHash || fromQuery)[1];
  if (fromQuery) history.replaceState(null, '', '/#access=' + keyHex + (legacyHash ? '&account=' + legacyHash[1] : ''));
  const message = document.getElementById('entry-message');
  message.textContent = 'Ouverture…';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    if (!isSecureContext || !crypto.subtle) throw new Error('HTTPS required');
    const options = {credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal};
    const verification = await fetch('https://wolfguard-api.wgapi-k4x7q2.workers.dev/api/entry', {
      ...options, method: 'POST', headers: {Authorization: 'Bearer '+keyHex}
    });
    if ([401,403,404].includes(verification.status)) return missing();
    if (verification.status !== 204) throw new Error('Service unavailable');
    const response = await fetch('browser/site-entry.json', options);
    if (!response.ok) throw new Error('Entry unavailable');
    const envelope = await response.json();
    const decode = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
    const material = Uint8Array.from(keyHex.match(/../g), byte => parseInt(byte, 16));
    const key = await crypto.subtle.importKey('raw', material, 'AES-GCM', false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({name: 'AES-GCM', iv: decode(envelope.iv), additionalData: new TextEncoder().encode('WolfGuard private entry v1')}, key, decode(envelope.data));
    const html = new TextDecoder('utf-8', {fatal: true}).decode(plain);
    // document.write can paint this new document before its stylesheets load.
    // Keep a dark canvas until every stylesheet, including the access overrides,
    // is ready; the delay depends on actual loading rather than a fixed timer.
    const styledHTML = html.replace('<head>', '<head><style id="entry-styles-pending">html{background:#070b12!important}body{visibility:hidden!important}</style>');
    // Let the HTML parser load the original integrity-checked scripts in order.
    document.open();
    document.write(styledHTML);
    document.close();
    // document.open clears the original window event listeners.
    window.addEventListener('hashchange', () => location.reload());
    await Promise.all([...document.querySelectorAll('link[rel="stylesheet"]')].map(link => {
      if (link.sheet) return;
      return new Promise((resolve, reject) => {
        link.addEventListener('load', resolve, {once: true});
        link.addEventListener('error', reject, {once: true});
      });
    }));
    document.getElementById('entry-styles-pending').remove();
  } catch (error) {
    if(error.name==='OperationError'||error.name==='DataError')return missing();
    const status=document.getElementById('entry-message'),retry=document.getElementById('entry-retry');
    if(!status||!retry)return missing();
    status.textContent='Connexion temporairement indisponible.';retry.hidden=false;retry.onclick=()=>location.reload();
  } finally {
    clearTimeout(timeout);
  }
})();
