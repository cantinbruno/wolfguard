// Outils > Domaine: mail records (SPF, DMARC, DKIM), registration (RDAP) and certificate (public CT logs) of a domain.
// Done by the Worker because the page may only reach its own API. Free public services, no key.
const DKIM_SELECTORS = ['default', 'google', 'selector1', 'selector2', 'k1', 'mail', 'dkim', 's1', 's2'];
const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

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

const txt = async (fetcher, name) =>
  ((await getJSON(fetcher, 'https://cloudflare-dns.com/dns-query?type=TXT&name=' + encodeURIComponent(name), 'application/dns-json'))?.Answer || [])
    .filter(answer => answer.type === 16)
    .map(answer => String(answer.data).replace(/^"|"$/g, '').replace(/"\s*"/g, ''));

export async function mailRecords(name, fetcher = fetch) {
  const spf = (await txt(fetcher, name)).filter(text => /^v=spf1\b/i.test(text));
  const dmarc = (await txt(fetcher, '_dmarc.' + name)).filter(text => /^v=DMARC1\b/i.test(text));
  const dkim = [];
  await Promise.all(DKIM_SELECTORS.map(async selector => { if ((await txt(fetcher, selector + '._domainkey.' + name)).some(text => /p=/.test(text))) dkim.push(selector); }));
  const policy = /\bp=(\w+)/i.exec(dmarc[0] || '')?.[1]?.toLowerCase() || null;
  return { spf: spf[0] || null, spfCount: spf.length, dmarc: dmarc[0] || null, dmarcPolicy: policy, dkim: dkim.sort() };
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
  return { registrar: fn || registrar?.handle || null, created: event('registration'), expires: event('expiration'), status: data.status || [] };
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

// Each part is checked on its own: one public service being down does not hide the others.
export async function domainCheck(name, fetcher = fetch) {
  const part = promise => promise.then(value => ({ value }), error => ({ error: String(error?.message || error).slice(0, 120) }));
  // Mail records live on the domain itself, not on its www host.
  const [mail, whois, tls] = await Promise.all([part(mailRecords(name.replace(/^www\./, ''), fetcher)), part(registration(name, fetcher)), part(certificate(name, fetcher))]);
  return { domain: name, mail, whois, tls };
}
