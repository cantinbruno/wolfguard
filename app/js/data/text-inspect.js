'use strict';

// Read-only analyses for the "Décodeur et formateur" tool: each takes the pasted text and returns a readable report.
// Everything runs in the browser; nothing is sent anywhere.
const textInspect = (() => {
  const pad = n => String(n).padStart(2, '0');
  const local = date => date.toLocaleString('fr-FR', {dateStyle: 'full', timeStyle: 'medium'});
  const ago = ms => {
    const s = Math.round(Math.abs(ms) / 1000), unit = s < 120 ? s + ' s' : s < 7200 ? Math.round(s / 60) + ' min' : s < 172800 ? Math.round(s / 3600) + ' h' : Math.round(s / 86400) + ' j';
    return ms >= 0 ? 'il y a ' + unit : 'dans ' + unit;
  };

  function b64url(part) {
    const value = part.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(value + '='.repeat((4 - value.length % 4) % 4));
    return new TextDecoder().decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
  }
  function jwt(text, now = Date.now()) {
    const parts = text.trim().replace(/^Bearer\s+/i, '').split('.');
    if (parts.length !== 3) throw new Error('Un JWT a trois parties séparées par des points.');
    let header, payload;
    try { header = JSON.parse(b64url(parts[0])); payload = JSON.parse(b64url(parts[1])); }
    catch { throw new Error('JWT illisible : l’en-tête ou le contenu n’est pas du JSON en Base64 URL.'); }
    const lines = ['En-tête', JSON.stringify(header, null, 2), '', 'Contenu', JSON.stringify(payload, null, 2), ''];
    for (const [key, label] of [['iat', 'Émis'], ['nbf', 'Valable à partir du'], ['exp', 'Expire']]) {
      if (Number.isFinite(payload[key])) lines.push(label + ' : ' + local(new Date(payload[key] * 1000)) + ' (' + ago(now - payload[key] * 1000) + ')');
    }
    if (Number.isFinite(payload.exp)) lines.push(payload.exp * 1000 < now ? 'État : EXPIRÉ' : 'État : encore valable');
    if (String(header.alg).toLowerCase() === 'none') lines.push('Attention : alg « none », ce jeton n’est pas signé.');
    lines.push('', 'La signature n’est pas vérifiée : il faudrait la clé du service.');
    return lines.join('\n');
  }

  function time(text, now = Date.now()) {
    const value = text.trim();
    let ms, source;
    if (/^\d{17,19}$/.test(value)) { ms = Number(BigInt(value) / 10000n) - 11644473600000; source = 'FileTime Windows'; }
    else if (/^-?\d{12,14}$/.test(value)) { ms = Number(value); source = 'Unix en millisecondes'; }
    else if (/^-?\d{1,11}(\.\d+)?$/.test(value)) { ms = Number(value) * 1000; source = 'Unix en secondes'; }
    else { ms = Date.parse(value); source = 'date écrite'; }
    if (!Number.isFinite(ms)) throw new Error('Date non reconnue. Exemples : 1765190400, 1765190400000, 134097636000000000, 2026-12-08T10:00:00Z.');
    const date = new Date(ms);
    return ['Lu comme : ' + source, '', 'Heure locale : ' + local(date), 'UTC (ISO 8601) : ' + date.toISOString(), 'Unix (secondes) : ' + Math.floor(ms / 1000), 'Unix (millisecondes) : ' + ms,
      'FileTime Windows : ' + (BigInt(ms + 11644473600000) * 10000n), 'Écart avec maintenant : ' + ago(now - ms)].join('\n');
  }

  const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const NAMES = {jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12, sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6};
  const MACROS = {'@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *', '@monthly': '0 0 1 * *', '@weekly': '0 0 * * 0', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@hourly': '0 * * * *'};
  function field(spec, min, max, label) {
    const set = new Set();
    for (const part of spec.toLowerCase().split(',')) {
      const m = part.match(/^(\*|[a-z0-9]+(?:-[a-z0-9]+)?)(?:\/(\d+))?$/);
      if (!m) throw new Error('Champ « ' + label + ' » invalide : ' + part);
      const num = v => { const n = v in NAMES ? NAMES[v] : Number(v); if (!Number.isInteger(n) || n < min || n > (label === 'jour de semaine' ? 7 : max)) throw new Error('Valeur hors limites pour « ' + label + ' » : ' + v); return label === 'jour de semaine' && n === 7 ? 0 : n; };
      const [from, to] = m[1] === '*' ? [min, max] : m[1].includes('-') ? m[1].split('-').map(num) : [num(m[1]), m[2] ? max : num(m[1])];
      const step = Number(m[2] || 1);
      if (!step) throw new Error('Pas nul dans « ' + label + ' ».');
      for (let v = from; v <= to; v += step) set.add(v);
    }
    return set;
  }
  function cron(text, now = Date.now()) {
    const expression = MACROS[text.trim().toLowerCase()] || text.trim();
    const parts = expression.split(/\s+/);
    if (parts.length !== 5) throw new Error('Une expression cron a 5 champs : minute heure jour mois jour-de-semaine.');
    const [mi, h, dom, mo, dow] = [field(parts[0], 0, 59, 'minute'), field(parts[1], 0, 23, 'heure'), field(parts[2], 1, 31, 'jour du mois'), field(parts[3], 1, 12, 'mois'), field(parts[4], 0, 6, 'jour de semaine')];
    const all = (set, n) => set.size === n, list = (set, names) => [...set].sort((a, b) => a - b).map(v => names ? names[v] : v).join(', ');
    const lines = ['Minute : ' + (all(mi, 60) ? 'chaque minute' : list(mi)), 'Heure : ' + (all(h, 24) ? 'chaque heure' : list(h)),
      'Jour du mois : ' + (all(dom, 31) ? 'tous' : list(dom)), 'Mois : ' + (all(mo, 12) ? 'tous' : list(mo, [, ...MONTHS])), 'Jour de semaine : ' + (all(dow, 7) ? 'tous' : list(dow, DAYS))];
    if (!all(dom, 31) && !all(dow, 7)) lines.push('Jour du mois et jour de semaine sont tous deux fixés : cron s’exécute quand l’un OU l’autre correspond.');
    const runs = [], t = new Date(now);
    t.setSeconds(0, 0);
    // A year of minutes at most: enough for any valid expression (29 February aside).
    for (let i = 0; i < 527040 && runs.length < 5; i++) {
      t.setMinutes(t.getMinutes() + 1);
      const dayOk = all(dom, 31) || all(dow, 7) ? dom.has(t.getDate()) && dow.has(t.getDay()) : dom.has(t.getDate()) || dow.has(t.getDay());
      if (mi.has(t.getMinutes()) && h.has(t.getHours()) && mo.has(t.getMonth() + 1) && dayOk) runs.push(local(t));
    }
    return [...lines, '', 'Prochaines exécutions (heure de ce navigateur) :', ...(runs.length ? runs : ['aucune dans l’année'])].join('\n');
  }

  function chmod(text) {
    const value = text.trim();
    let mode;
    if (/^[0-7]{3,4}$/.test(value)) mode = parseInt(value, 8);
    else if (/^[-dlbcps]?[-r][-w][-xsS][-r][-w][-xsS][-r][-w][-xtT]$/.test(value)) {
      const s = value.slice(-9);
      mode = [...s].reduce((m, c, i) => m | (c !== '-' && !'ST'.includes(c) ? 1 << (8 - i) : 0), 0);
      if ('sS'.includes(s[2])) mode |= 0o4000;
      if ('sS'.includes(s[5])) mode |= 0o2000;
      if ('tT'.includes(s[8])) mode |= 0o1000;
    } else throw new Error('Saisis un mode en chiffres (755, 0644, 4755) ou en lettres (rwxr-xr-x).');
    const bits = (n, special, letter) => (n & 4 ? 'r' : '-') + (n & 2 ? 'w' : '-') + (special ? (n & 1 ? letter : letter.toUpperCase()) : n & 1 ? 'x' : '-');
    const sym = bits(mode >> 6 & 7, mode & 0o4000, 's') + bits(mode >> 3 & 7, mode & 0o2000, 's') + bits(mode & 7, mode & 0o1000, 't');
    const say = n => [n & 4 && 'lire', n & 2 && 'écrire', n & 1 && 'exécuter (ou entrer dans le dossier)'].filter(Boolean).join(', ') || 'rien';
    const octal = (mode & 0o7000 ? (mode >> 9).toString(8) : '') + (mode & 0o777).toString(8).padStart(3, '0');
    const lines = ['En chiffres : ' + octal, 'En lettres : ' + sym, '', 'Propriétaire : ' + say(mode >> 6 & 7), 'Groupe : ' + say(mode >> 3 & 7), 'Tous les autres : ' + say(mode & 7)];
    if (mode & 0o4000) lines.push('setuid : le programme tourne avec les droits de son propriétaire.');
    if (mode & 0o2000) lines.push('setgid : avec les droits du groupe (dans un dossier : les fichiers créés héritent du groupe).');
    if (mode & 0o1000) lines.push('sticky : dans un dossier partagé, chacun ne peut supprimer que ses propres fichiers.');
    if (mode & 2) lines.push('Attention : tout le monde peut modifier.');
    return [...lines, '', 'Commande : chmod ' + octal + ' <fichier>'].join('\n');
  }

  function regex(text) {
    const [first, ...rest] = text.split(/\r?\n/);
    const wrapped = first.match(/^\/(.+)\/([a-z]*)$/);
    let pattern;
    try { pattern = new RegExp(wrapped ? wrapped[1] : first, (wrapped?.[2] || '').replace('g', '') + 'g'); }
    catch (error) { throw new Error('Expression invalide : ' + error.message); }
    const subject = rest.join('\n'), lines = [];
    let count = 0;
    for (const m of subject.matchAll(pattern)) {
      if (++count > 500) { lines.push('… arrêt après 500 résultats.'); break; }
      const line = subject.slice(0, m.index).split('\n').length;
      lines.push('#' + count + ' ligne ' + line + ' : « ' + m[0] + ' »' + (m.length > 1 ? '  groupes : ' + m.slice(1).map((g, i) => (i + 1) + '=' + (g ?? '∅')).join(' ') : '') + (m.groups ? '  noms : ' + JSON.stringify(m.groups) : ''));
      if (!m[0].length) pattern.lastIndex++;
    }
    return (count ? count + ' correspondance(s)' : 'Aucune correspondance') + ' pour ' + pattern + '\n\n' + lines.join('\n');
  }

  const domainOf = value => (String(value || '').match(/@([\w.-]+)/) || [])[1]?.toLowerCase() || '';
  const base = domain => domain.split('.').slice(-2).join('.');
  function mail(text) {
    const head = text.split(/\r?\n\r?\n/)[0].replace(/\r?\n[ \t]+/g, ' ');
    const headers = [];
    for (const line of head.split(/\r?\n/)) { const m = line.match(/^([\w-]+):\s*(.*)$/); if (m) headers.push([m[1].toLowerCase(), m[2]]); }
    if (!headers.length) throw new Error('Colle les en-têtes complets du message (Afficher l’original, ou Propriétés du message).');
    const one = name => headers.find(h => h[0] === name)?.[1] || '', many = name => headers.filter(h => h[0] === name).map(h => h[1]);
    const from = one('from'), fromDomain = domainOf((from.match(/<([^>]+)>/) || [])[1] || from), warnings = [];
    const auth = many('authentication-results').join(' ').toLowerCase();
    const result = key => (auth.match(new RegExp('\\b' + key + '=(\\w+)')) || [])[1] || 'absent';
    const spf = result('spf'), dkim = result('dkim'), dmarc = result('dmarc');
    for (const [name, value] of [['SPF', spf], ['DKIM', dkim], ['DMARC', dmarc]]) if (value !== 'pass') warnings.push(name + ' : ' + value + ' (attendu : pass).');
    const reply = one('reply-to'), returnPath = one('return-path');
    if (reply && fromDomain && base(domainOf(reply)) !== base(fromDomain)) warnings.push('Les réponses partent vers un autre domaine (' + domainOf(reply) + ') que l’expéditeur (' + fromDomain + ').');
    if (returnPath && fromDomain && domainOf(returnPath) && base(domainOf(returnPath)) !== base(fromDomain)) warnings.push('Adresse de retour sur un autre domaine : ' + domainOf(returnPath) + ' (fréquent pour les envois de masse, suspect sinon).');
    const shown = (from.match(/^\s*"?([^"<]*)"?\s*</) || [])[1] || '';
    if (domainOf(shown) && domainOf(shown) !== fromDomain) warnings.push('Le nom affiché contient une autre adresse (' + shown.trim() + ') que la vraie (' + fromDomain + ').');
    const hops = many('received').reverse().map((r, i) => (i + 1) + '. ' + ((r.match(/from\s+(\S+)/i) || [])[1] || '?') + ' → ' + ((r.match(/by\s+(\S+)/i) || [])[1] || '?') + ((r.match(/\[(\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:]+)\]/i) || [])[1] ? '  [' + r.match(/\[(\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:]+)\]/i)[1] + ']' : ''));
    return ['Expéditeur : ' + (from || 'absent'), 'Répondre à : ' + (reply || 'même adresse'), 'Adresse de retour : ' + (returnPath || 'absente'), 'Sujet : ' + one('subject'), 'Date : ' + one('date'), '',
      'SPF : ' + spf + '   DKIM : ' + dkim + '   DMARC : ' + dmarc, '', 'Verdict : ' + (warnings.length ? warnings.length + ' point(s) à vérifier' : 'rien de suspect dans les en-têtes'), ...warnings.map(w => '• ' + w),
      '', 'Trajet (' + hops.length + ' serveur(s), du premier au dernier) :', ...hops].join('\n');
  }

  return Object.freeze({jwt, time, cron, chmod, regex, mail});
})();
