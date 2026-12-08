// Outils > Domaine: a full public audit of a domain (DNS, DNSSEC, website, certificate, mail, registration,
// sub-domains), with a score and the exact fix for each problem. Done by the Worker because the page may only
// reach its own API. Free public services, no key.
const DKIM_SELECTORS = ['default', 'google', 'selector1', 'selector2', 'k1', 'k2', 'mail', 'dkim', 's1', 's2', 'ovh', 'mx', 'smtp', 'protonmail', 'zoho'];
const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const TYPES = { A: 1, NS: 2, CNAME: 5, MX: 15, TXT: 16, AAAA: 28, CAA: 257 };

export function domainName(value) {
  const name = String(value || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/\.$/, '');
  return DOMAIN.test(name) ? name : null;
}

async function getJSON(fetcher, url, accept = 'application/json', ms = 10000) {
  const response = await fetcher(url, { headers: { accept, 'user-agent': 'WolfGuard' }, signal: AbortSignal.timeout(ms) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}

async function dnsQuery(fetcher, name, type) {
  const data = await getJSON(fetcher, 'https://cloudflare-dns.com/dns-query?do=1&type=' + type + '&name=' + encodeURIComponent(name), 'application/dns-json');
  return { secure: !!data?.AD, answers: (data?.Answer || []).filter(answer => answer.type === TYPES[type]).map(answer => String(answer.data)) };
}
const records = async (fetcher, name, type) => (await dnsQuery(fetcher, name, type)).answers;
const txt = async (fetcher, name) => (await records(fetcher, name, 'TXT')).map(text => text.replace(/^"|"$/g, '').replace(/"\s*"/g, ''));

export async function dnsRecords(name, fetcher = fetch) {
  const [a, aaaa, ns, caa, cname] = await Promise.all(['A', 'AAAA', 'NS', 'CAA', 'CNAME'].map(type => dnsQuery(fetcher, name, type)));
  return { a: a.answers, aaaa: aaaa.answers, cname: cname.answers, ns: ns.answers.map(host => host.replace(/\.$/, '')), caa: caa.answers, dnssec: a.secure || ns.secure };
}

export async function mailRecords(name, fetcher = fetch) {
  const [spf, dmarc, mx, sts, tlsrpt, bimi] = await Promise.all([
    txt(fetcher, name).then(rows => rows.filter(text => /^v=spf1\b/i.test(text))),
    txt(fetcher, '_dmarc.' + name).then(rows => rows.filter(text => /^v=DMARC1\b/i.test(text))),
    records(fetcher, name, 'MX').then(rows => rows.map(row => row.replace(/\.$/, '')).sort()),
    txt(fetcher, '_mta-sts.' + name).then(rows => rows.some(text => /^v=STSv1\b/i.test(text))),
    txt(fetcher, '_smtp._tls.' + name).then(rows => rows.some(text => /^v=TLSRPTv1\b/i.test(text))),
    txt(fetcher, 'default._bimi.' + name).then(rows => rows.some(text => /^v=BIMI1\b/i.test(text)))
  ]);
  const dkim = [];
  await Promise.all(DKIM_SELECTORS.map(async selector => { if ((await txt(fetcher, selector + '._domainkey.' + name)).some(text => /p=./.test(text))) dkim.push(selector); }));
  const policy = /\bp=(\w+)/i.exec(dmarc[0] || '')?.[1]?.toLowerCase() || null;
  return { mx, spf: spf[0] || null, spfCount: spf.length, dmarc: dmarc[0] || null, dmarcPolicy: policy, dmarcReports: /\brua=/i.test(dmarc[0] || ''), dkim: dkim.sort(), mtaSts: sts, tlsRpt: tlsrpt, bimi };
}

// A sub-domain (www.example.fr) has no registration of its own: walk up to the registered name.
export async function registration(name, fetcher = fetch) {
  let data = null;
  for (let labels = name.split('.'); !data && labels.length >= 2; labels = labels.slice(1))
    data = await getJSON(fetcher, 'https://rdap.org/domain/' + encodeURIComponent(labels.join('.')), 'application/rdap+json');
  if (!data) return null;
  const event = action => (data.events || []).find(entry => entry.eventAction === action)?.eventDate || null;
  const registrar = (data.entities || []).find(entity => (entity.roles || []).includes('registrar'));
  const fn = registrar?.vcardArray?.[1]?.find(field => field[0] === 'fn')?.[3];
  return { registrar: fn || registrar?.handle || null, created: event('registration'), expires: event('expiration'), status: data.status || [], locked: (data.status || []).some(status => /transfer prohibited/i.test(status)) };
}

// CertSpotter answers in about a second; crt.sh, often overloaded, is only the fallback.
export async function certificate(name, fetcher = fetch) {
  const covered = names => names.some(entry => entry === name || entry === '*.' + name.split('.').slice(1).join('.'));
  try {
    const issued = (await getJSON(fetcher, 'https://api.certspotter.com/v1/issuances?domain=' + encodeURIComponent(name) + '&expand=dns_names&expand=issuer')) || [];
    const best = issued
      .filter(row => !row.revoked && covered(row.dns_names || []) && Date.parse(row.not_after) > Date.now())
      .sort((a, b) => String(b.not_after).localeCompare(String(a.not_after)))[0];
    if (best) return { issuer: /O=([^,]+)/.exec(best.issuer?.name || '')?.[1] || best.issuer?.friendly_name || null, notBefore: best.not_before, notAfter: best.not_after };
  } catch {}
  const rows = await getJSON(fetcher, 'https://crt.sh/?exclude=expired&deduplicate=Y&output=json&q=' + encodeURIComponent(name), 'application/json', 25000);
  const covers = row => covered(String(row.name_value || '').split('\n'));
  const latest = (rows || []).filter(covers).sort((a, b) => String(b.not_after).localeCompare(String(a.not_after)))[0];
  return latest ? { issuer: /O=([^,]+)/.exec(latest.issuer_name || '')?.[1] || latest.issuer_name || null, notBefore: latest.not_before + 'Z', notAfter: latest.not_after + 'Z' } : null;
}

// Every host name that appeared in a public certificate of the domain: forgotten test or admin sites show up here.
export async function subdomains(name, fetcher = fetch) {
  const issued = (await getJSON(fetcher, 'https://api.certspotter.com/v1/issuances?include_subdomains=true&expand=dns_names&domain=' + encodeURIComponent(name))) || [];
  const names = new Set();
  for (const row of issued) for (const entry of row.dns_names || []) if (entry.endsWith('.' + name) && !entry.startsWith('*.')) names.add(entry);
  return [...names].sort().slice(0, 100);
}

const HEADERS = ['strict-transport-security', 'content-security-policy', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'permissions-policy', 'server', 'x-powered-by'];
export async function website(name, fetcher = fetch) {
  const options = { headers: { 'user-agent': 'WolfGuard' }, signal: AbortSignal.timeout(10000) };
  const plain = await fetcher('http://' + name + '/', { ...options, redirect: 'manual' }).catch(() => null);
  const started = Date.now();
  const secure = await fetcher('https://' + name + '/', { ...options, redirect: 'follow' });
  await secure.body?.cancel();
  const headers = Object.fromEntries(HEADERS.map(header => [header, secure.headers.get(header)]));
  const cookies = (secure.headers.getSetCookie?.() || []).map(cookie => ({
    name: cookie.split('=')[0].trim().slice(0, 60),
    secure: /;\s*secure/i.test(cookie),
    httpOnly: /;\s*httponly/i.test(cookie),
    sameSite: /;\s*samesite=(\w+)/i.exec(cookie)?.[1] || null
  }));
  const securityTxt = await fetcher('https://' + name + '/.well-known/security.txt', options)
    .then(async response => { const text = response.ok ? await response.text() : ''; return /^contact:/im.test(text); })
    .catch(() => false);
  const location = plain?.headers.get('location') || '';
  return {
    status: secure.status,
    finalUrl: secure.url || 'https://' + name + '/',
    milliseconds: Date.now() - started,
    httpRedirects: !!plain && plain.status >= 300 && plain.status < 400 && location.startsWith('https://'),
    httpReachable: !!plain,
    headers,
    cookies,
    securityTxt
  };
}

const days = date => (date ? Math.floor((Date.parse(date) - Date.now()) / 86400000) : null);
// One line per point checked: ok, warn (worth doing) or fail (a real hole), and the exact fix.
export function domainChecks({ domain, base, dns, mail, whois, tls, web }) {
  const checks = [], add = (area, status, title, fix = '') => checks.push({ area, status, title, fix });
  if (web?.value) {
    const w = web.value, h = w.headers, hsts = /max-age=(\d+)/i.exec(h['strict-transport-security'] || '');
    add('Site', w.status < 400 ? 'ok' : 'fail', 'Le site répond en HTTPS (' + w.status + ', ' + w.milliseconds + ' ms)', w.status < 400 ? '' : 'Vérifier l’hébergement : la page d’accueil renvoie une erreur.');
    if (w.httpReachable) add('Site', w.httpRedirects ? 'ok' : 'fail', 'HTTP redirige vers HTTPS', 'Rediriger toute adresse http:// vers https:// (réglage « Forcer HTTPS » chez l’hébergeur).');
    add('Site', hsts && Number(hsts[1]) >= 15552000 ? 'ok' : 'warn', 'HSTS (le navigateur refuse ensuite le HTTP)', 'En-tête : Strict-Transport-Security: max-age=31536000; includeSubDomains');
    add('Site', h['content-security-policy'] ? 'ok' : 'warn', 'Politique de contenu (CSP)', 'En-tête Content-Security-Policy, au minimum : default-src \'self\'; frame-ancestors \'none\'');
    add('Site', h['x-frame-options'] || /frame-ancestors/i.test(h['content-security-policy'] || '') ? 'ok' : 'warn', 'Protection contre l’intégration dans un autre site', 'En-tête : X-Frame-Options: DENY');
    add('Site', /nosniff/i.test(h['x-content-type-options'] || '') ? 'ok' : 'warn', 'X-Content-Type-Options', 'En-tête : X-Content-Type-Options: nosniff');
    add('Site', h['referrer-policy'] ? 'ok' : 'warn', 'Referrer-Policy', 'En-tête : Referrer-Policy: strict-origin-when-cross-origin');
    const leak = [h['x-powered-by'], /\d/.test(h.server || '') ? h.server : null].filter(Boolean);
    add('Site', leak.length ? 'warn' : 'ok', leak.length ? 'Le serveur annonce sa version : ' + leak.join(', ') : 'Le serveur ne divulgue pas sa version', 'Masquer X-Powered-By et la version dans l’en-tête Server.');
    const weak = w.cookies.filter(cookie => !cookie.secure || !cookie.httpOnly);
    if (w.cookies.length) add('Site', weak.length ? 'warn' : 'ok', weak.length ? 'Cookies sans Secure ou HttpOnly : ' + weak.map(cookie => cookie.name).join(', ') : 'Cookies protégés (Secure, HttpOnly)', 'Ajouter ; Secure; HttpOnly; SameSite=Lax aux cookies.');
    add('Site', w.securityTxt ? 'ok' : 'warn', 'Fichier security.txt (contact pour signaler une faille)', 'Publier /.well-known/security.txt avec une ligne Contact: mailto:… et Expires:');
  }
  if (tls?.value) {
    const left = days(tls.value.notAfter);
    add('Certificat', left < 0 ? 'fail' : left <= 14 ? 'warn' : 'ok', left < 0 ? 'Certificat expiré' : 'Certificat ' + (tls.value.issuer || '') + ', valable encore ' + left + ' j', 'Vérifier le renouvellement automatique du certificat.');
  } else if (tls && !tls.error) add('Certificat', 'fail', 'Aucun certificat public trouvé pour ce nom', 'Activer HTTPS (Let’s Encrypt est gratuit chez la plupart des hébergeurs).');
  if (dns?.value) {
    const d = dns.value;
    add('DNS', d.a.length || d.aaaa.length || d.cname.length ? 'ok' : 'fail', 'Le nom pointe vers un serveur (' + [...d.a, ...d.aaaa, ...d.cname].slice(0, 4).join(', ') + ')', 'Créer un enregistrement A vers l’adresse de l’hébergeur.');
    add('DNS', d.dnssec ? 'ok' : 'warn', 'DNSSEC (réponses DNS signées)', 'Activer DNSSEC dans l’espace du bureau d’enregistrement (gratuit chez OVH : Domaines > DNSSEC).');
    const ca = /encrypt/i.test(tls?.value?.issuer || '') ? 'letsencrypt.org' : 'nom-de-l-autorité';
    add('DNS', d.caa.length ? 'ok' : 'warn', 'CAA (autorités autorisées à émettre un certificat)', 'Enregistrement CAA sur ' + base + ' : 0 issue "' + ca + '"');
  }
  if (mail?.value) {
    const m = mail.value, sends = m.mx.length > 0;
    add('Mail', m.spf ? (m.spfCount > 1 ? 'fail' : /[~?+]all/.test(m.spf) ? 'warn' : 'ok') : 'fail', m.spf ? (m.spfCount > 1 ? 'Plusieurs SPF : SPF invalide' : 'SPF : ' + m.spf) : 'SPF absent : n’importe qui peut envoyer au nom du domaine',
      m.spfCount > 1 ? 'Garder un seul enregistrement TXT v=spf1.' : 'TXT sur ' + base + ' : ' + (sends ? 'v=spf1 mx -all (ajouter include: du service d’envoi)' : 'v=spf1 -all'));
    add('Mail', !m.dmarc ? 'fail' : m.dmarcPolicy === 'none' ? 'warn' : 'ok', m.dmarc ? 'DMARC : ' + m.dmarc : 'DMARC absent : les mails usurpés passent',
      'TXT sur _dmarc.' + base + ' : ' + (sends ? 'v=DMARC1; p=quarantine; adkim=s; aspf=s' : 'v=DMARC1; p=reject; adkim=s; aspf=s'));
    if (sends) {
      add('Mail', m.dkim.length ? 'ok' : 'warn', m.dkim.length ? 'DKIM trouvé : ' + m.dkim.join(', ') : 'DKIM non trouvé avec les noms courants', 'Activer la signature DKIM chez le fournisseur de mail et publier sa clé.');
      add('Mail', m.mtaSts ? 'ok' : 'warn', 'MTA-STS (chiffrement imposé des mails reçus)', 'TXT sur _mta-sts.' + base + ' : v=STSv1; id=1, plus le fichier https://mta-sts.' + base + '/.well-known/mta-sts.txt');
      add('Mail', m.tlsRpt ? 'ok' : 'warn', 'TLS-RPT (rapports d’échec de chiffrement)', 'TXT sur _smtp._tls.' + base + ' : v=TLSRPTv1; rua=mailto:adresse@' + base);
    } else add('Mail', 'ok', 'Aucun serveur de mail (MX) : le domaine ne reçoit pas de mails');
  }
  if (whois?.value) {
    const left = days(whois.value.expires);
    if (left != null) add('Domaine', left <= 30 ? 'fail' : left <= 90 ? 'warn' : 'ok', 'Domaine enregistré chez ' + (whois.value.registrar || '?') + ', expire dans ' + left + ' j', 'Activer le renouvellement automatique chez le bureau d’enregistrement.');
    add('Domaine', whois.value.locked ? 'ok' : 'warn', 'Verrou contre le transfert du domaine', 'Activer « Protection contre le transfert » chez le bureau d’enregistrement.');
  }
  const weights = { ok: 1, warn: 0.5, fail: 0 }, score = checks.length ? Math.round((100 * checks.reduce((sum, check) => sum + weights[check.status], 0)) / checks.length) : 0;
  return { checks, score, grade: score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'E', domain };
}

// Each part is checked on its own: one public service being down does not hide the others.
export async function domainCheck(name, fetcher = fetch) {
  const part = promise => promise.then(value => ({ value }), error => ({ error: String(error?.message || error).slice(0, 120) }));
  // Mail records and registration live on the domain itself, not on its www host.
  const base = name.replace(/^www\./, '');
  const [dns, mail, whois, tls, web, hosts] = await Promise.all([
    part(dnsRecords(name, fetcher)),
    part(mailRecords(base, fetcher)),
    part(registration(name, fetcher)),
    part(certificate(name, fetcher)),
    part(website(name, fetcher)),
    part(subdomains(base, fetcher))
  ]);
  const result = { domain: name, base, dns, mail, whois, tls, web, subdomains: hosts };
  return { ...result, ...domainChecks(result) };
}
