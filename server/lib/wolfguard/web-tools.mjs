// Checks made from the API because the page may only reach its own server: a suspicious link, the reputation of an
// address, and the ports of the address this request comes from (never another one).
import { registration } from './domain-check.mjs';
import { normalizeIP } from './access.mjs';
import { threatList, threatMatch } from './threat-list.mjs';

const PRIVATE = /^(?:0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|2(?:2[4-9]|[3-5]\d)\.|::1?$|f[cd]|fe[89ab]|ff)/i;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
export const PUBLIC_PORTS = [[21, 'FTP'], [22, 'SSH'], [23, 'Telnet'], [53, 'DNS'], [80, 'Site web'], [110, 'Messagerie POP3'], [139, 'NetBIOS'], [143, 'Messagerie IMAP'], [443, 'Site web HTTPS'], [445, 'Partage de fichiers Windows'], [554, 'Caméra (RTSP)'], [1723, 'VPN PPTP'], [3306, 'Base MySQL'], [3389, 'Bureau à distance'], [5000, 'NAS Synology'], [5001, 'NAS Synology HTTPS'], [5432, 'Base PostgreSQL'], [5900, 'VNC'], [8080, 'Administration web'], [8443, 'Administration web HTTPS'], [32400, 'Plex']];

// Signs visible in the address itself, before opening anything.
export function linkFlags(url) {
  const host = url.hostname,
    flags = [];
  if (/(^|\.)xn--/.test(host)) flags.push('Lettres étrangères dans le nom : il peut imiter un site connu (vrai nom : ' + host + ')');
  if (url.username || url.password) flags.push('Texte avant « @ » : le vrai site est ' + host);
  if (IPV4.test(host) || host.startsWith('[')) flags.push('Adresse en chiffres au lieu d’un nom');
  if (url.protocol === 'http:') flags.push('Connexion non chiffrée (http)');
  if (url.port) flags.push('Port inhabituel : ' + url.port);
  if (host.split('.').length > 4) flags.push('Beaucoup de sous-domaines : seul le nom de droite compte');
  const brand = /(paypal|ameli|impots|laposte|chronopost|colissimo|netflix|microsoft|apple|google|amazon|orange|facebook|instagram|whatsapp|antai|leboncoin)/.exec(host)?.[1];
  if (brand && !new RegExp('(?:^|\\.)' + brand + '\\.(?:com|fr|net|gouv\\.fr)$').test(host)) flags.push('Le nom contient « ' + brand + ' » sans être son site officiel habituel');
  return flags;
}
function publicURL(value) {
  const url = new URL(value),
    host = url.hostname.replace(/^\[|\]$/g, '');
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Seuls les liens http et https sont analysés.');
  if (PRIVATE.test(host) && (IPV4.test(host) || host.includes(':')) || !host.includes('.') && !host.includes(':') || /(?:^|\.)(?:localhost|local|internal|workers\.dev)$/.test(host)) throw new Error('Cette adresse n’est pas un site public.');
  return url;
}
export async function checkLink(value, env, now = Date.now(), fetcher = fetch) {
  let url = publicURL(value);
  const hops = [],
    flags = new Set(linkFlags(url));
  let page = null;
  for (let step = 0; step < 8; step++) {
    const hop = { url: url.href.slice(0, 600), status: 0 };
    hops.push(hop);
    let response;
    try {
      response = await fetcher(url.href, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0', accept: 'text/html,*/*' }, signal: AbortSignal.timeout(7000) });
    } catch {
      hop.error = 'Ne répond pas';
      break;
    }
    hop.status = response.status;
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      try {
        url = publicURL(new URL(location, url).href);
      } catch {
        flags.add('Renvoie vers une adresse non publique');
        break;
      }
      for (const flag of linkFlags(url)) flags.add(flag);
      continue;
    }
    const type = (response.headers.get('content-type') || '').split(';')[0],
      decoder = new TextDecoder();
    let text = '';
    if (/html/.test(type) && response.body) for await (const part of response.body) { text += decoder.decode(part, { stream: true }); if (text.length > 200000) break; }
    else await response.body?.cancel();
    page = { type, title: (/<title[^>]*>([^<]*)/i.exec(text)?.[1] || '').trim().slice(0, 200), password: /type\s*=\s*["']?password/i.test(text) };
    if (/attachment/i.test(response.headers.get('content-disposition') || '') || /octet-stream|x-msdownload|zip|x-rar/.test(type)) flags.add('Le lien télécharge un fichier');
    if (page.password) flags.add('La page demande un mot de passe');
    if (/http-equiv\s*=\s*["']?refresh|location\.(?:href|replace|assign)/i.test(text)) flags.add('La page peut renvoyer ailleurs une fois ouverte');
    break;
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let created = null;
  if (normalizeIPSafe(host)) {
    if (threatMatch(await threatList(env, now), host)) flags.add('Adresse présente dans une liste de menaces');
  } else
    try {
      created = (await registration(host, fetcher))?.created || null;
      if (created && now - Date.parse(created) < 90 * 86400000) flags.add('Domaine créé il y a moins de 3 mois');
    } catch {}
  return { hops, host, created, page, flags: [...flags] };
}
function normalizeIPSafe(value) {
  try {
    return normalizeIP(value) || null;
  } catch {
    return null;
  }
}
export async function checkAddress(value, env, now = Date.now(), fetcher = fetch) {
  const ip = normalizeIPSafe(String(value || '').trim());
  if (!ip || PRIVATE.test(ip)) throw new Error('Saisis une adresse IP publique.');
  const ask = async url => {
    const response = await fetcher(url, { headers: { accept: 'application/json', 'user-agent': 'WolfGuard' }, signal: AbortSignal.timeout(8000) });
    if (response.status === 404) return {};
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
  };
  const [storm, noise, owner, list] = await Promise.allSettled([ask('https://isc.sans.edu/api/ip/' + ip + '?json'), ask('https://api.greynoise.io/v3/community/' + ip), ask('https://rdap.org/ip/' + ip), threatList(env, now)]);
  const sources = [],
    add = (name, bad, detail) => sources.push({ name, bad, detail });
  if (list.status === 'fulfilled') {
    const hit = threatMatch(list.value, ip);
    add('Listes de menaces de WolfGuard', hit, hit ? 'Présente' : 'Absente');
  }
  if (storm.status === 'fulfilled') {
    const row = storm.value.ip || {},
      feeds = Object.entries(row.threatfeeds || {}).filter(([, feed]) => now - Date.parse(feed?.lastseen) < 90 * 86400000).map(([name]) => name);
    add('SANS Internet Storm Center', Number(row.attacks) > 0 || feeds.length > 0, [Number(row.attacks) > 0 ? row.attacks + ' cible(s) attaquée(s)' : '', feeds.length ? 'listes : ' + feeds.slice(0, 6).join(', ') : ''].filter(Boolean).join(' ; ') || 'Aucun signalement');
  } else add('SANS Internet Storm Center', null, 'N’a pas répondu');
  if (noise.status === 'fulfilled') add('GreyNoise', noise.value.classification === 'malicious', noise.value.classification === 'malicious' ? 'Classée malveillante' : noise.value.riot ? 'Service connu : ' + String(noise.value.name || '').slice(0, 80) : noise.value.noise ? 'Scanne Internet' : 'Jamais vue en train de scanner');
  else add('GreyNoise', null, 'N’a pas répondu');
  return { ip, owner: owner.status === 'fulfilled' ? String(owner.value.name || '').slice(0, 120) : '', country: owner.status === 'fulfilled' ? String(owner.value.country || '').slice(0, 2) : '', bad: sources.some(row => row.bad), sources };
}
// Six connections at a time: the limit of a Worker.
export async function scanPublicPorts(ip, connect) {
  const address = normalizeIPSafe(ip);
  if (!address || PRIVATE.test(address)) throw new Error('Adresse publique introuvable pour cette connexion.');
  const ports = PUBLIC_PORTS.map(([port, name]) => ({ port, name, open: false }));
  let next = 0;
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      while (next < ports.length) {
        const row = ports[next++];
        let socket, timer;
        try {
          socket = connect({ hostname: address.includes(':') ? '[' + address + ']' : address, port: row.port });
          socket.closed?.catch(() => {});
          await Promise.race([socket.opened, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('délai')), 1800); })]);
          row.open = true;
        } catch {
        } finally {
          clearTimeout(timer);
          Promise.resolve(socket?.close()).catch(() => {});
        }
      }
    })
  );
  return { address, ports };
}
