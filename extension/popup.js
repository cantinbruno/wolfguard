const WOLFGUARD = 'https://wolfguard.wavetools.fr/*';
const status = document.getElementById('status'), list = document.getElementById('list');
const say = text => { status.textContent = text; };

async function ask(request) {
  const [tab] = await chrome.tabs.query({ url: WOLFGUARD });
  if (!tab) throw new Error('Ouvre WolfGuard dans un onglet et déverrouille-le.');
  const answer = await chrome.tabs.sendMessage(tab.id, { type: 'wolfguard-autofill', request }).catch(() => null);
  if (!answer || answer.error) throw new Error(answer?.error || 'WolfGuard ne répond pas. Recharge son onglet.');
  return answer;
}

// Injected into the site's page: fills the visible password field and the identifier field before it.
function fill(username, password, host) {
  if (location.hostname !== host) return false;
  const visible = input => input.getClientRects().length > 0 && !input.disabled && !input.readOnly;
  const set = (input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const pass = [...document.querySelectorAll('input[type=password]')].find(visible);
  const fields = [...(pass?.form || document).querySelectorAll('input:not([type]),input[type=text],input[type=email],input[type=tel]')].filter(visible);
  const user = pass ? fields.filter(input => input.compareDocumentPosition(pass) & Node.DOCUMENT_POSITION_FOLLOWING).pop() : fields.find(input => /user|login|mail|ident/i.test(input.name + input.id + input.autocomplete)) || fields[0];
  if (user && username) set(user, username);
  if (pass && password) set(pass, password);
  return !!(user || pass);
}

// Injected into the site's page: reads what the person typed in the login form, when they ask to save it.
function typed(host) {
  if (location.hostname !== host) return null;
  const visible = input => input.getClientRects().length > 0;
  const pass = [...document.querySelectorAll('input[type=password]')].find(input => visible(input) && input.value);
  if (!pass) return null;
  const user = [...(pass.form || document).querySelectorAll('input:not([type]),input[type=text],input[type=email],input[type=tel]')].filter(input => visible(input) && input.value && input.compareDocumentPosition(pass) & Node.DOCUMENT_POSITION_FOLLOWING).pop();
  return { username: user?.value || '', password: pass.value, title: document.title };
}

(async () => {
  const [site] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = new URL(site?.url || 'about:blank');
  if (!['https:', 'http:'].includes(url.protocol) || url.origin + '/*' === WOLFGUARD) return say('Ouvre la page de connexion du site à remplir.');
  const target = { host: url.hostname, protocol: url.protocol };
  const save = document.getElementById('save');
  save.hidden = false;
  save.onclick = async () => {
    save.disabled = true;
    try {
      const [result] = await chrome.scripting.executeScript({ target: { tabId: site.id }, func: typed, args: [url.hostname] });
      if (!result?.result) return say('Remplis d’abord le mot de passe sur la page, puis enregistre.');
      say((await ask({ ...target, save: result.result })).saved);
      save.hidden = true;
    } catch (error) { say(error.message); } finally { save.disabled = false; }
  };
  const { entries } = await ask(target);
  if (!entries.length) return say('Aucun accès du coffre pour ' + url.hostname + '.');
  say(url.hostname);
  for (const entry of entries) {
    const button = document.createElement('button');
    button.type = 'button';
    button.append(Object.assign(document.createElement('strong'), { textContent: entry.title }), Object.assign(document.createElement('span'), { textContent: entry.username || 'Sans identifiant' }));
    button.onclick = async () => {
      try {
        const secret = await ask({ ...target, id: entry.id });
        const [result] = await chrome.scripting.executeScript({ target: { tabId: site.id }, func: fill, args: [secret.username, secret.password, url.hostname] });
        if (!result?.result) return say('Aucun champ de connexion trouvé sur cette page.');
        window.close();
      } catch (error) { say(error.message); }
    };
    list.append(button);
  }
})().catch(error => say(error.message));
