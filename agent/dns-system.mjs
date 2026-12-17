import { readFile, writeFile, rename, rm, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DnsFilter } from './dns-filter.mjs';
import { isProtectedDomain } from './webfilter.mjs';
import { webFilterAddress, webFilterDomain } from '../server/lib/wolfguard/endpoint-spec.mjs';

// System side of the local DNS filter. Windows and macOS point the poste's DNS to 127.0.0.1 and keep the original servers
// behind it (a stopped agent never cuts name resolution); Linux redirects outbound port-53 traffic of other users to the
// local port with the firewall. The original configuration is kept in a private state file and restored when the filter
// is switched off, when the agent stops and at the next start after a crash.
const FALLBACK_UPSTREAMS = ['1.1.1.1', '9.9.9.9'];
const LINUX_PORT = 5300;
const NFT_DNS_TABLE = 'wolfguard_dns';
const IPT_DNS_CHAIN = 'WOLFGUARD_DNS';
const loopback = value => /^(127[.]|::1$)/.test(value);
const usable = value => typeof value === 'string' && /^[0-9a-f:.]+$/i.test(value) && value.length <= 45 && !loopback(value) && !/^fe80:/i.test(value);

async function tryRun(run, file, args, options) {
  try {
    return { ok: true, output: String(await run(file, args, options)) };
  } catch (error) {
    return { ok: false, error };
  }
}
async function windowsDns(request, { run, signal }) {
  const script = fileURLToPath(new URL('./endpoint.ps1', import.meta.url));
  const output = await run('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Operation', 'dns'], {
    input: JSON.stringify(request),
    signal,
    timeout: 60000,
    maxBytes: 64000
  });
  const result = JSON.parse(output.replace(/^﻿/, ''));
  if (!result.ok) {
    const error = new Error(result.message || 'DNS_FAILED');
    error.code = result.code;
    throw error;
  }
  return result;
}
const asList = value => (Array.isArray(value) ? value : value ? [value] : []);

export function createSystemDns({ platform = process.platform, run, stateFile, signal, read = readFile, uid = process.getuid?.() } = {}) {
  const save = async state => {
    await mkdir(path.dirname(stateFile), { recursive: true });
    const temp = stateFile + '.tmp';
    await writeFile(temp, JSON.stringify(state), { mode: 0o600 });
    await rename(temp, stateFile);
  };
  const load = async () => {
    try {
      const state = JSON.parse(await read(stateFile, 'utf8'));
      return state && state.version === 1 ? state : null;
    } catch {
      return null;
    }
  };
  const clear = () => rm(stateFile, { force: true });

  async function macServices() {
    const list = await run('/usr/sbin/networksetup', ['-listallnetworkservices'], { signal, timeout: 15000, maxBytes: 16000 });
    return String(list)
      .split('\n')
      .slice(1)
      .map(line => line.trim())
      .filter(line => line && !line.startsWith('*') && line.length <= 80 && !line.startsWith('-'));
  }
  async function macResolvers() {
    const output = await tryRun(run, '/usr/sbin/scutil', ['--dns'], { signal, timeout: 15000, maxBytes: 64000 });
    return output.ok ? [...new Set([...output.output.matchAll(/nameserver\[\d+\]\s*:\s*([0-9a-f:.]+)/gi)].map(match => match[1]).filter(usable))] : [];
  }
  async function linuxResolvers() {
    const found = [];
    // The systemd-resolved list holds the real servers; /etc/resolv.conf may only name its local stub.
    for (const file of ['/run/systemd/resolve/resolv.conf', '/etc/resolv.conf']) {
      try {
        for (const match of (await read(file, 'utf8')).matchAll(/^\s*nameserver\s+([0-9a-f:.]+)/gim)) if (usable(match[1])) found.push(match[1]);
      } catch {}
      if (found.length) break;
    }
    return [...new Set(found)];
  }

  return {
    async upstreams() {
      let found = [];
      if (platform === 'win32') {
        const result = await windowsDns({ action: 'capture' }, { run, signal });
        found = asList(result.interfaces).flatMap(row => asList(row.servers));
      } else if (platform === 'darwin') found = await macResolvers();
      else found = await linuxResolvers();
      return [...new Set([...found.filter(usable), ...FALLBACK_UPSTREAMS])];
    },
    port: platform === 'linux' ? LINUX_PORT : 53,
    async apply() {
      if (platform === 'win32') {
        const result = await windowsDns({ action: 'apply' }, { run, signal });
        const state = (await load()) || { version: 1, platform, interfaces: [] };
        for (const row of asList(result.interfaces)) {
          if (!state.interfaces.some(known => known.index === row.index && known.family === row.family))
            state.interfaces.push({ index: row.index, family: row.family, servers: asList(row.servers), static: row.static === true });
        }
        await save(state);
        return;
      }
      if (uid !== 0) {
        const error = new Error('ADMIN_REQUIRED');
        error.code = 'ADMIN_REQUIRED';
        throw error;
      }
      if (platform === 'darwin') {
        const state = (await load()) || { version: 1, platform, services: [] };
        const resolvers = await macResolvers();
        for (const service of await macServices()) {
          const current = await tryRun(run, '/usr/sbin/networksetup', ['-getdnsservers', service], { signal, timeout: 15000, maxBytes: 4000 });
          if (!current.ok) continue;
          const servers = /there aren't any/i.test(current.output) ? [] : current.output.split('\n').map(line => line.trim()).filter(usable);
          if (/^127[.]/.test(current.output.trim().split('\n')[0] || '')) continue;
          if (!state.services.some(known => known.name === service)) state.services.push({ name: service, servers });
          await save(state);
          const next = ['127.0.0.1', ...(servers.length ? servers : resolvers)];
          await run('/usr/sbin/networksetup', ['-setdnsservers', service, ...next.slice(0, 5)], { signal, timeout: 15000, maxBytes: 4000 });
        }
        await tryRun(run, '/usr/bin/dscacheutil', ['-flushcache'], { signal, timeout: 15000, maxBytes: 4000 });
        return;
      }
      // Linux: nftables first, iptables as fallback.
      const state = { version: 1, platform, backend: '' };
      let nft = '';
      for (const candidate of ['/usr/sbin/nft', '/usr/bin/nft']) if ((await tryRun(run, candidate, ['--version'], { signal, timeout: 10000, maxBytes: 2000 })).ok) nft = candidate;
      if (nft) {
        state.backend = 'nft';
        await save(state);
        for (const family of ['ip', 'ip6']) {
          const script = `add table ${family} ${NFT_DNS_TABLE}\ndelete table ${family} ${NFT_DNS_TABLE}\ntable ${family} ${NFT_DNS_TABLE} {\n  chain out { type nat hook output priority -100; policy accept;\n    meta skuid != 0 udp dport 53 redirect to :${LINUX_PORT}\n    meta skuid != 0 tcp dport 53 redirect to :${LINUX_PORT}\n  }\n}\n`;
          const result = await tryRun(run, nft, ['-f', '-'], { input: script, signal, timeout: 20000, maxBytes: 4000 });
          if (!result.ok && family === 'ip') throw result.error;
        }
        return;
      }
      state.backend = 'iptables';
      await save(state);
      for (const [tool, restore] of [['/usr/sbin/iptables', '/usr/sbin/iptables-restore'], ['/usr/sbin/ip6tables', '/usr/sbin/ip6tables-restore']]) {
        const rules = ['*nat', `:${IPT_DNS_CHAIN} - [0:0]`, `-F ${IPT_DNS_CHAIN}`, `-A ${IPT_DNS_CHAIN} -p udp --dport 53 -m owner ! --uid-owner 0 -j REDIRECT --to-ports ${LINUX_PORT}`, `-A ${IPT_DNS_CHAIN} -p tcp --dport 53 -m owner ! --uid-owner 0 -j REDIRECT --to-ports ${LINUX_PORT}`, 'COMMIT'];
        const loaded = await tryRun(run, restore, ['--noflush'], { input: rules.join('\n') + '\n', signal, timeout: 20000, maxBytes: 4000 });
        if (!loaded.ok) {
          if (tool.includes('ip6')) continue;
          throw loaded.error;
        }
        if (!(await tryRun(run, tool, ['-t', 'nat', '-C', 'OUTPUT', '-j', IPT_DNS_CHAIN], { signal, timeout: 10000, maxBytes: 2000 })).ok)
          await run(tool, ['-t', 'nat', '-I', 'OUTPUT', '1', '-j', IPT_DNS_CHAIN], { signal, timeout: 10000, maxBytes: 2000 });
      }
    },
    async restore() {
      const state = await load();
      if (!state) return false;
      if (platform === 'win32') {
        if (asList(state.interfaces).length) await windowsDns({ action: 'restore', interfaces: state.interfaces }, { run, signal });
      } else if (platform === 'darwin') {
        for (const service of asList(state.services))
          await tryRun(run, '/usr/sbin/networksetup', ['-setdnsservers', String(service.name), ...(asList(service.servers).length ? service.servers.filter(usable) : ['Empty'])], { signal, timeout: 15000, maxBytes: 4000 });
        await tryRun(run, '/usr/bin/dscacheutil', ['-flushcache'], { signal, timeout: 15000, maxBytes: 4000 });
      } else if (state.backend === 'nft') {
        for (const candidate of ['/usr/sbin/nft', '/usr/bin/nft']) {
          for (const family of ['ip', 'ip6']) await tryRun(run, candidate, ['delete', 'table', family, NFT_DNS_TABLE], { signal, timeout: 15000, maxBytes: 2000 });
        }
      } else {
        for (const tool of ['/usr/sbin/iptables', '/usr/sbin/ip6tables']) {
          for (let i = 0; i < 4; i++) if (!(await tryRun(run, tool, ['-t', 'nat', '-D', 'OUTPUT', '-j', IPT_DNS_CHAIN], { signal, timeout: 10000, maxBytes: 2000 })).ok) break;
          await tryRun(run, tool, ['-t', 'nat', '-F', IPT_DNS_CHAIN], { signal, timeout: 10000, maxBytes: 2000 });
          await tryRun(run, tool, ['-t', 'nat', '-X', IPT_DNS_CHAIN], { signal, timeout: 10000, maxBytes: 2000 });
        }
      }
      await clear();
      return true;
    }
  };
}

// Known malware domains (URLhaus, filtered by the malware-filter project). Too large for the shared policy, so each
// agent downloads it, keeps a copy beside its DNS state and refreshes it every 12 hours.
export const THREAT_LIST_URL = 'https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-domains.txt';
// Known phishing domains (OpenPhish, IPThreat and PhishTank, filtered by the same project).
export const PHISHING_LIST_URL = 'https://malware-filter.gitlab.io/malware-filter/phishing-filter-domains.txt';
// Dangerous IP ranges (Spamhaus DROP: hijacked networks and criminal hosting, built to be dropped by a firewall).
// Blocked at the firewall, which also stops a malware that reaches an address without any domain name.
export const ADDRESS_LIST_URL = 'https://www.spamhaus.org/drop/drop_v4.json';
// Category lists, hosts or plain domains (StevenBlack alternates and The Block List Project, free). Downloaded only by postes whose policy asks for them.
export const CATEGORY_LIST_URLS = {
  adult: 'https://raw.githubusercontent.com/StevenBlack/hosts/master/alternates/porn-only/hosts',
  gambling: 'https://raw.githubusercontent.com/StevenBlack/hosts/master/alternates/gambling-only/hosts',
  social: 'https://raw.githubusercontent.com/StevenBlack/hosts/master/alternates/social-only/hosts',
  fakenews: 'https://raw.githubusercontent.com/StevenBlack/hosts/master/alternates/fakenews-only/hosts',
  drugs: 'https://blocklistproject.github.io/Lists/alt-version/drugs-nl.txt',
  piracy: 'https://blocklistproject.github.io/Lists/alt-version/piracy-nl.txt',
  torrent: 'https://blocklistproject.github.io/Lists/alt-version/torrent-nl.txt',
  crypto: 'https://blocklistproject.github.io/Lists/alt-version/crypto-nl.txt',
  scam: 'https://blocklistproject.github.io/Lists/alt-version/scam-nl.txt',
  tiktok: 'https://blocklistproject.github.io/Lists/alt-version/tiktok-nl.txt'
};
export function parseThreatList(text) {
  const domains = new Set();
  for (const line of String(text).split('\n')) {
    // A hosts line "0.0.0.0 domain" keeps only its domain.
    const entry = line.replace(/#.*/, '').trim().replace(/^(?:0\.0\.0\.0|127\.0\.0\.1)\s+/, '');
    if (!entry || entry === '0.0.0.0' || entry === 'localhost') continue;
    const domain = webFilterDomain(entry);
    if (domain) domains.add(domain);
    if (domains.size >= 100000) break;
  }
  return [...domains];
}
export function parseAddressList(text) {
  const addresses = new Set();
  for (const line of String(text).split('\n')) {
    let cidr = '';
    try {
      cidr = JSON.parse(line).cidr;
    } catch {}
    const address = webFilterAddress(cidr);
    // A public list must never cut the local network, whatever it contains.
    if (address && !/^(10[.]|192[.]168[.]|172[.](1[6-9]|2\d|3[01])[.]|169[.]254[.]|100[.](6[4-9]|[789]\d|1[01]\d|12[0-7])[.])/.test(address)) addresses.add(address);
    if (addresses.size >= 5000) break;
  }
  return [...addresses];
}
export function createThreatList({ file, url = THREAT_LIST_URL, fetcher = fetch, now = () => Date.now(), maxBytes = 5_000_000, parse = parseThreatList } = {}) {
  let domains = null,
    next = 0;
  const threats = async function threats({ signal } = {}) {
    if (domains === null) domains = file ? parse(await readFile(file, 'utf8').catch(() => '')) : [];
    if (now() < next) return domains;
    try {
      const limit = AbortSignal.timeout(20000);
      const response = await fetcher(url, { signal: signal ? AbortSignal.any([signal, limit]) : limit, redirect: 'error' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const body = await response.text();
      const fresh = body.length <= maxBytes ? parse(body) : [];
      if (!fresh.length) throw new Error('empty or oversized list');
      domains = fresh;
      threats.updatedAt = now();
      next = now() + 12 * 3600000;
      if (file) await writeFile(file, fresh.join('\n'), { mode: 0o600 }).catch(() => {});
    } catch {
      // The previous copy stays in use; try again in an hour.
      next = now() + 3600000;
    }
    return domains;
  };
  threats.updatedAt = 0;
  return threats;
}
// A domain is allowed when it, or one of its parents, is in the exception list.
export const isAllowed = (domain, allow) => allow.some(item => domain === item || domain.endsWith('.' + item));

export class DnsFilterController {
  constructor({ platform = process.platform, run, stateFile, system = createSystemDns({ platform, run, stateFile }), filter = new DnsFilter(), now = () => Date.now(), refreshMs = 5 * 60000, threats = stateFile ? createThreatList({ file: stateFile + '.threats' }) : async () => [], phishing = stateFile ? createThreatList({ file: stateFile + '.phishing', url: PHISHING_LIST_URL }) : async () => [] } = {}) {
    Object.assign(this, { platform, system, filter, now, refreshMs, threats, phishing, stateFile });
    this.addresses = stateFile ? createThreatList({ file: stateFile + '.addresses', url: ADDRESS_LIST_URL, parse: parseAddressList }) : async () => [];
    this.categoryLists = {};
    this.counts = { domains: 0, threats: 0, phishing: 0, addresses: 0, listAt: 0 };
    this.running = false;
    this.lastApply = 0;
    this.recovered = false;
  }
  events() {
    return this.filter.pending();
  }
  acknowledge(events) {
    this.filter.acknowledge(events);
  }
  // Brings the filter in line with the policy. Returns { ok, active, code?, message? }.
  async reconcile(webFilter, { protectedHosts = [], signal } = {}) {
    const wanted = webFilter?.enabled === true && webFilter.dns !== false && (webFilter.domains?.length || webFilter.addresses?.length || webFilter.categories?.length || webFilter.threats !== false || webFilter.phishing !== false);
    if (!wanted) {
      if (this.running) await this.stop();
      else if (!this.recovered) {
        this.recovered = true;
        await this.system.restore().catch(() => {});
      }
      return { ok: true, active: false };
    }
    const allow = webFilter.allow || [],
      own = webFilter.domains || [],
      malware = webFilter.threats !== false ? await this.threats({ signal }) : [],
      phishing = webFilter.phishing !== false ? await this.phishing({ signal }) : [];
    const categories = [];
    for (const name of webFilter.categories || []) {
      if (!CATEGORY_LIST_URLS[name]) continue;
      this.categoryLists[name] ??= this.stateFile ? createThreatList({ file: this.stateFile + '.' + name, url: CATEGORY_LIST_URLS[name] }) : async () => [];
      categories.push(...(await this.categoryLists[name]({ signal })));
    }
    const keep = domain => !isProtectedDomain(domain, protectedHosts) && !isAllowed(domain, allow);
    this.counts = {
      domains: own.filter(keep).length + categories.filter(keep).length,
      threats: malware.filter(keep).length,
      phishing: phishing.filter(keep).length,
      addresses: (webFilter.addresses || []).length,
      listAt: Math.max(this.threats.updatedAt || 0, this.phishing.updatedAt || 0)
    };
    this.filter.configure({
      domains: [...own, ...malware, ...phishing, ...categories].filter(keep),
      addresses: webFilter.addresses || []
    });
    try {
      if (this.running && !this.filter.listening) await this.stop();
      if (!this.running) {
        // A configuration left by a crash is put back first, so the originals are captured again.
        await this.system.restore().catch(() => {});
        this.recovered = true;
        this.filter.setUpstreams(await this.system.upstreams());
        await this.filter.listen({ port: this.system.port, signal });
        try {
          await this.system.apply();
        } catch (error) {
          await this.filter.close();
          throw error;
        }
        this.running = true;
        this.lastApply = this.now();
      } else if (this.now() - this.lastApply > this.refreshMs) {
        this.filter.setUpstreams(await this.system.upstreams().catch(() => this.filter.upstreams));
        await this.system.apply();
        this.lastApply = this.now();
      }
      return { ok: true, active: true };
    } catch (error) {
      if (signal?.aborted) throw error;
      if (error?.code === 'ADMIN_REQUIRED') return { ok: false, active: false, code: 'ADMIN_REQUIRED', message: 'Le filtre DNS nécessite les droits administrateur.' };
      if (error?.code === 'EADDRINUSE' || error?.code === 'EACCES')
        return { ok: false, active: false, code: 'DNS_PORT', message: 'Filtre DNS non démarré : le port DNS local est déjà utilisé par un autre service. Les domaines restent bloqués par le fichier hosts, sans journal.' };
      return { ok: false, active: false, code: 'DNS_FAILED', message: 'Filtre DNS non démarré : la configuration DNS du poste n’a pas pu être modifiée. Les domaines restent bloqués par le fichier hosts, sans journal.' };
    }
  }
  async stop() {
    this.running = false;
    try {
      await this.system.restore();
    } finally {
      await this.filter.close();
    }
  }
  async shutdown() {
    if (this.running) await this.stop().catch(() => {});
  }
}
