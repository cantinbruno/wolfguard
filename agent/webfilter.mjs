import { readFile, writeFile, rename, chmod } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { webFilterPolicy, webFilterDomain, webFilterAddress } from '../server/lib/wolfguard/endpoint-spec.mjs';

// Web filter applied on the poste. Domains go to a managed block of the hosts file (every browser, no interception);
// addresses and ranges go to the system firewall (Windows Firewall, nftables/iptables, pf). Values come from the signed
// policy, are validated again here and are only ever passed to the tools as data (standard input), never as a shell string.
const BEGIN = '# BEGIN WolfGuard web filter (managed by WolfGuard, do not edit)';
const END = '# END WolfGuard web filter';
const NFT_TABLE = 'wolfguard_webfilter';
const IPT_CHAIN = 'WOLFGUARD_WEBFILTER';
const PF_ANCHOR = 'com.apple/wolfguard-webfilter';

export function hostsPath(platform = process.platform, env = process.env) {
  return platform === 'win32' ? path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts') : '/etc/hosts';
}
export function webFilterDigest(filter) {
  const value = webFilterPolicy(filter);
  return createHash('sha256').update(JSON.stringify([value.enabled, value.dns, value.domains, value.addresses, value.allow || []])).digest('hex');
}
// Never cut the agent off from its own server: its host and every parent domain are left alone.
export function isProtectedDomain(domain, protectedHosts = []) {
  return protectedHosts.some(host => host && (host === domain || host.endsWith('.' + domain) || domain.endsWith('.' + host)));
}
export function hostsWithFilter(text, domains) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const start = text.indexOf(BEGIN);
  let base = text;
  if (start >= 0) {
    const stop = text.indexOf(END, start);
    base = text.slice(0, start) + (stop >= 0 ? text.slice(text.indexOf('\n', stop) >= 0 ? text.indexOf('\n', stop) + 1 : text.length) : '');
  }
  base = base.replace(/(\r?\n)+$/, '');
  if (!domains.length) return base + (base ? eol : '');
  const lines = [BEGIN];
  for (const domain of domains) {
    lines.push('0.0.0.0 ' + domain, ':: ' + domain);
    lines.push('0.0.0.0 www.' + domain, ':: www.' + domain);
  }
  lines.push(END);
  return (base ? base + eol + eol : '') + lines.join(eol) + eol;
}
async function writeHosts(file, domains) {
  const current = await readFile(file, 'utf8');
  const next = hostsWithFilter(current, domains);
  if (next === current) return false;
  const temp = file + '.wolfguard-tmp';
  await writeFile(temp, next, { mode: 0o644 });
  try {
    await chmod(temp, 0o644);
  } catch {}
  await rename(temp, file);
  return true;
}
const adminError = error => ['EACCES', 'EPERM', 'EROFS'].includes(error?.code);
const split = addresses => ({ v4: addresses.filter(item => !item.includes(':')), v6: addresses.filter(item => item.includes(':')) });
async function exists(run, file, args, signal) {
  try {
    await run(file, args, { signal, timeout: 10000, maxBytes: 4000 });
    return true;
  } catch {
    return false;
  }
}
async function linuxFirewall(addresses, { run, signal }) {
  const { v4, v6 } = split(addresses);
  const nft = ['/usr/sbin/nft', '/usr/bin/nft'];
  let binary = '';
  for (const candidate of nft) if (await exists(run, candidate, ['--version'], signal)) binary = candidate;
  if (binary) {
    const script = [`add table inet ${NFT_TABLE}`, `delete table inet ${NFT_TABLE}`];
    if (addresses.length) {
      script.push(`table inet ${NFT_TABLE} {`, '  chain out { type filter hook output priority 0; policy accept;');
      if (v4.length) script.push(`    ip daddr { ${v4.join(', ')} } drop`);
      if (v6.length) script.push(`    ip6 daddr { ${v6.join(', ')} } drop`);
      script.push('  }', '}');
    }
    await run(binary, ['-f', '-'], { input: script.join('\n') + '\n', signal, timeout: 20000, maxBytes: 8000 });
    return;
  }
  for (const [tool, restore, list] of [
    ['/usr/sbin/iptables', '/usr/sbin/iptables-restore', v4],
    ['/usr/sbin/ip6tables', '/usr/sbin/ip6tables-restore', v6]
  ]) {
    if (!(await exists(run, tool, ['--version'], signal))) {
      if (list.length) throw new Error('NO_FIREWALL');
      continue;
    }
    const rules = ['*filter', `:${IPT_CHAIN} - [0:0]`, `-F ${IPT_CHAIN}`, ...list.map(item => `-A ${IPT_CHAIN} -d ${item} -j DROP`), 'COMMIT'];
    await run(restore, ['--noflush'], { input: rules.join('\n') + '\n', signal, timeout: 20000, maxBytes: 8000 });
    const linked = await exists(run, tool, ['-C', 'OUTPUT', '-j', IPT_CHAIN], signal);
    if (list.length && !linked) await run(tool, ['-I', 'OUTPUT', '1', '-j', IPT_CHAIN], { signal, timeout: 10000, maxBytes: 4000 });
    if (!list.length && linked) await run(tool, ['-D', 'OUTPUT', '-j', IPT_CHAIN], { signal, timeout: 10000, maxBytes: 4000 });
  }
}
async function macFirewall(addresses, { run, signal }) {
  if (!addresses.length) {
    await run('/sbin/pfctl', ['-a', PF_ANCHOR, '-F', 'rules'], { signal, timeout: 15000, maxBytes: 4000 }).catch(() => {});
    return;
  }
  await run('/sbin/pfctl', ['-e'], { signal, timeout: 15000, maxBytes: 4000 }).catch(() => {});
  await run('/sbin/pfctl', ['-a', PF_ANCHOR, '-f', '-'], { input: `block drop out quick to { ${addresses.join(', ')} }\n`, signal, timeout: 15000, maxBytes: 4000 });
}
async function windowsFirewall(addresses, { run, signal }) {
  const script = fileURLToPath(new URL('./endpoint.ps1', import.meta.url));
  const output = await run('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Operation', 'webfilter'], {
    input: JSON.stringify({ addresses }),
    signal,
    timeout: 60000,
    maxBytes: 8000
  });
  const result = JSON.parse(output.replace(/^\uFEFF/, ''));
  if (!result.ok) {
    const error = new Error(result.message || 'WEBFILTER_FAILED');
    error.code = result.code;
    throw error;
  }
}
export async function applyWebFilter(filter, { platform = process.platform, run, signal, protectedHosts = [], extraAddresses = [], hostsFile = hostsPath(platform), uid = process.getuid?.() } = {}) {
  const policy = webFilterPolicy(filter);
  const active = policy.enabled === true;
  const allow = policy.allow || [],
    domains = active
      ? policy.domains.map(webFilterDomain).filter(domain => domain && !isProtectedDomain(domain, protectedHosts) && !allow.some(item => domain === item || domain.endsWith('.' + item)))
      : [];
  // extraAddresses: ranges from a public list downloaded by the agent, on top of the signed policy (which has its own size limit).
  const addresses = active ? [...new Set([...policy.addresses, ...extraAddresses.slice(0, 5000)].map(webFilterAddress).filter(Boolean))] : [];
  if (platform !== 'win32' && uid !== 0 && !process.env.WOLFGUARD_WEBFILTER_TEST)
    return { ok: false, code: 'ADMIN_REQUIRED', message: 'Le filtrage web nécessite le composant de protection avec les droits administrateur.' };
  const problems = [];
  try {
    const changed = await writeHosts(hostsFile, domains);
    if (changed && platform === 'win32')
      await run('ipconfig.exe', ['/flushdns'], { signal, timeout: 15000, maxBytes: 4000 }).catch(() => {});
    if (changed && platform === 'darwin')
      await run('/usr/bin/dscacheutil', ['-flushcache'], { signal, timeout: 15000, maxBytes: 4000 }).catch(() => {});
  } catch (error) {
    if (adminError(error)) return { ok: false, code: 'ADMIN_REQUIRED', message: 'Le filtrage web nécessite les droits administrateur pour modifier le fichier hosts.' };
    problems.push('fichier hosts');
  }
  try {
    if (platform === 'win32') await windowsFirewall(addresses, { run, signal });
    else if (platform === 'darwin') await macFirewall(addresses, { run, signal });
    else await linuxFirewall(addresses, { run, signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error?.code === 'ADMIN_REQUIRED') return { ok: false, code: 'ADMIN_REQUIRED', message: 'Le filtrage web nécessite les droits administrateur.' };
    problems.push('pare-feu (adresses IP' + (error?.message ? ' : ' + String(error.message).replace(/\s+/g, ' ').slice(0, 160) : '') + ')');
  }
  if (problems.length) return { ok: false, code: 'WEBFILTER_FAILED', message: 'Filtrage web partiellement appliqué : ' + problems.join(', ') + ' non confirmé.' };
  return {
    ok: true,
    message: active ? domains.length + ' domaine(s) et ' + addresses.length + ' adresse(s) IP bloqués sur ce poste.' : 'Filtrage web désactivé sur ce poste.'
  };
}
