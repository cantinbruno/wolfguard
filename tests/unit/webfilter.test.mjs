import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { endpointPolicy, webFilterAddress, webFilterDomain, DEFAULT_ENDPOINT_POLICY } from '../../server/lib/wolfguard/endpoint-spec.mjs';
import { applyWebFilter, hostsWithFilter, isProtectedDomain, webFilterDigest } from '../../agent/webfilter.mjs';

test('domains are reduced to a bare host name and anything else is refused', () => {
  assert.equal(webFilterDomain('https://WWW.Exemple.fr:8080/page?x=1'), 'exemple.fr');
  assert.equal(webFilterDomain('*.bad.co.uk'), 'bad.co.uk');
  assert.equal(webFilterDomain('user@site.example.org/'), 'site.example.org');
  for (const bad of ['', 'localhost', '1.2.3.4', 'a b.com', 'exemple', '-x.com', 'x.c', 'x.com; rm -rf /', '$(id).com']) assert.equal(webFilterDomain(bad), '', bad);
});

test('addresses and ranges are normalised and dangerous ranges are refused', () => {
  assert.equal(webFilterAddress('203.0.113.7'), '203.0.113.7');
  assert.equal(webFilterAddress('192.168.1.77/24'), '192.168.1.0/24');
  assert.equal(webFilterAddress('2001:db8::1'), '2001:db8:0:0:0:0:0:1');
  assert.equal(webFilterAddress('2001:db8:abcd::/48'), '2001:db8:abcd:0:0:0:0:0/48');
  for (const bad of ['0.0.0.0/0', '10.0.0.0/4', '127.0.0.1', '0.0.0.0', '224.0.0.1', '256.1.1.1', '1.2.3.4/33', '::1', '::', 'ff02::1', '1.2.3.4 -j ACCEPT', 'abc'])
    assert.equal(webFilterAddress(bad), '', bad);
});

test('the policy carries a validated web filter, defaults to on and rejects bad entries', () => {
  assert.deepEqual(endpointPolicy({ mode: 'protect', realtime: true, firewall: true }).webFilter, { enabled: true, dns: true, threats: true, phishing: true, domains: [], addresses: [], allow: [], categories: [] });
  assert.deepEqual(DEFAULT_ENDPOINT_POLICY.webFilter, { enabled: true, dns: true, threats: true, phishing: true, domains: [], addresses: [], allow: [], categories: [] });
  const policy = endpointPolicy({ mode: 'protect', realtime: true, firewall: true, webFilter: { enabled: true, domains: ['Bad.com', 'https://bad.com/x', 'www.worse.net'], addresses: ['203.0.113.9', '203.0.113.9/32'] } });
  assert.deepEqual(policy.webFilter, { enabled: true, dns: true, threats: true, phishing: true, domains: ['bad.com', 'worse.net'], addresses: ['203.0.113.9'], allow: [], categories: [] });
  assert.throws(() => endpointPolicy({ mode: 'protect', realtime: true, firewall: true, webFilter: { enabled: true, domains: ['ok.com', 'no spaces.com'], addresses: [] } }), /Domaine invalide/);
  assert.throws(() => endpointPolicy({ mode: 'protect', realtime: true, firewall: true, webFilter: { enabled: true, domains: [], addresses: ['0.0.0.0/0'] } }), /Adresse IP invalide/);
  assert.throws(() => endpointPolicy({ mode: 'protect', realtime: true, firewall: true, webFilter: { enabled: true, domains: Array.from({ length: 501 }, (_, i) => 'site' + i + '.com'), addresses: [] } }), /500 entrées/);
});

test('the hosts file keeps its own lines and only one managed block is ever present', () => {
  const original = '127.0.0.1 localhost\r\n10.0.0.5 nas\r\n';
  const once = hostsWithFilter(original, ['bad.com']);
  assert.match(once, /^127\.0\.0\.1 localhost\r\n10\.0\.0\.5 nas\r\n\r\n# BEGIN WolfGuard web filter/);
  for (const line of ['0.0.0.0 bad.com', ':: bad.com', '0.0.0.0 www.bad.com', ':: www.bad.com']) assert.ok(once.includes(line + '\r\n'), line);
  const twice = hostsWithFilter(once, ['bad.com', 'worse.net']);
  assert.equal(twice.split('# BEGIN WolfGuard').length, 2);
  assert.ok(twice.includes('0.0.0.0 worse.net'));
  assert.equal(hostsWithFilter(twice, []), original);
});

test('the agent server and its parent domains can never be blocked', () => {
  const protectedHosts = ['wolfguard-api.wgapi-k4x7q2.workers.dev'];
  assert.ok(isProtectedDomain('workers.dev', protectedHosts));
  assert.ok(isProtectedDomain('wolfguard-api.wgapi-k4x7q2.workers.dev', protectedHosts));
  assert.ok(!isProtectedDomain('bad.com', protectedHosts));
});

test('applying the filter writes the hosts block and sends addresses as data to the firewall tool', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'wg-hosts-'));
  const hostsFile = path.join(directory, 'hosts');
  await writeFile(hostsFile, '127.0.0.1 localhost\n');
  const calls = [];
  const run = async (file, args, options) => {
    calls.push({ file, args, input: options?.input });
    return '';
  };
  const filter = { enabled: true, domains: ['bad.com', 'workers.dev', 'worse.net'], addresses: ['203.0.113.0/24', '2001:db8::1'] };
  process.env.WOLFGUARD_WEBFILTER_TEST = '1';
  try {
    const result = await applyWebFilter(filter, { platform: 'linux', run, hostsFile, protectedHosts: ['api.workers.dev'], uid: 1000 });
    assert.equal(result.ok, true, result.message);
    const text = await readFile(hostsFile, 'utf8');
    assert.ok(text.includes('0.0.0.0 bad.com') && text.includes('0.0.0.0 worse.net'));
    assert.ok(!text.includes('workers.dev'));
    const nft = calls.find(call => /nft$/.test(call.file) && call.args[0] === '-f');
    assert.ok(nft, 'nft script sent');
    assert.match(nft.input, /ip daddr \{ 203\.0\.113\.0\/24 \} drop/);
    assert.match(nft.input, /ip6 daddr \{ 2001:db8:0:0:0:0:0:1 \} drop/);
    assert.ok(calls.every(call => !call.args.some(arg => arg.includes('203.0.113'))), 'no address on a command line');
    const off = await applyWebFilter({ enabled: false, domains: ['bad.com'], addresses: ['203.0.113.7'] }, { platform: 'linux', run, hostsFile, uid: 1000 });
    assert.equal(off.ok, true);
    assert.equal(await readFile(hostsFile, 'utf8'), '127.0.0.1 localhost\n');
  } finally {
    delete process.env.WOLFGUARD_WEBFILTER_TEST;
  }
});

test('without administrator rights nothing is touched and the reason is explicit', async () => {
  const result = await applyWebFilter({ enabled: true, domains: ['bad.com'], addresses: [] }, { platform: 'linux', run: async () => '', hostsFile: '/nonexistent/hosts', uid: 1000 });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'ADMIN_REQUIRED');
});

test('the digest changes with the content only', () => {
  const a = webFilterDigest({ enabled: true, domains: ['a.com'], addresses: [] });
  assert.equal(a, webFilterDigest({ enabled: true, domains: ['A.com'], addresses: [] }));
  assert.notEqual(a, webFilterDigest({ enabled: false, domains: ['a.com'], addresses: [] }));
});

test('threat list: public domains are parsed, cached between refreshes and kept when a download fails', async () => {
  const { createThreatList, parseThreatList } = await import('../../agent/dns-system.mjs');
  assert.deepEqual(parseThreatList('# Title\r\nevil.example\r\n1.2.3.4\r\nnot a domain\r\n'), ['evil.example']);
  let clock = 0, calls = 0, body = 'evil.example\n';
  const threats = createThreatList({ now: () => clock, fetcher: async () => { calls++; if (!body) throw new Error('offline'); return new Response(body); } });
  assert.deepEqual(await threats(), ['evil.example']);
  assert.deepEqual(await threats(), ['evil.example']);
  assert.equal(calls, 1);
  clock = 13 * 3600000;
  body = '';
  assert.deepEqual(await threats(), ['evil.example']);
  assert.equal(calls, 2);
});

test('exceptions: an allowed domain and its subdomains are never blocked, by the lists or by the hosts file', async () => {
  const { isAllowed } = await import('../../agent/dns-system.mjs');
  assert.equal(isAllowed('mail.example.org', ['example.org']), true);
  assert.equal(isAllowed('example.org', ['example.org']), true);
  assert.equal(isAllowed('badexample.org', ['example.org']), false);
  const policy = endpointPolicy({ mode: 'protect', realtime: true, firewall: true, webFilter: { enabled: true, domains: ['bad.com'], addresses: [], allow: ['https://www.Good.org/x'] } });
  assert.deepEqual(policy.webFilter.allow, ['good.org']);
  assert.throws(() => endpointPolicy({ mode: 'protect', realtime: true, firewall: true, webFilter: { enabled: true, domains: [], addresses: [], allow: ['not a domain'] } }), /Domaine autorisé invalide/);
});

test('site categories are opt-in, unknown names are dropped and hosts-format lists are read', async () => {
  const policy = endpointPolicy({ mode: 'protect', realtime: true, firewall: true, webFilter: { categories: ['gambling', 'weapons', 'adult', 'adult'] } });
  assert.deepEqual(policy.webFilter.categories, ['adult', 'gambling']);
  const { parseThreatList, CATEGORY_LIST_URLS } = await import('../../agent/dns-system.mjs');
  assert.deepEqual(parseThreatList('# StevenBlack\n0.0.0.0 0.0.0.0\n127.0.0.1 localhost\n0.0.0.0 casino.example # note\n'), ['casino.example']);
  assert.deepEqual(Object.keys(CATEGORY_LIST_URLS), ['adult', 'gambling', 'social', 'fakenews', 'drugs', 'piracy', 'torrent', 'crypto', 'scam', 'tiktok']);
});

test('a downloaded IP list goes to the firewall on top of the policy, beyond the policy size limit, without private ranges', async () => {
  const { parseAddressList } = await import('../../agent/dns-system.mjs');
  const list = parseAddressList(['{"cidr":"1.10.16.0/20","sblid":"SBL1"}', '{"cidr":"10.0.0.0/8"}', '{"cidr":"192.168.0.0/16"}', 'pas du json', '{"type":"metadata","records":2}'].join('\n'));
  assert.deepEqual(list, ['1.10.16.0/20'], 'private ranges, metadata and garbage lines are ignored');
  const many = Array.from({ length: 700 }, (_, i) => `198.${18 + (i >> 8)}.${i & 255}.0/24`);
  const directory = await mkdtemp(path.join(tmpdir(), 'wg-ip-'));
  const hostsFile = path.join(directory, 'hosts');
  await writeFile(hostsFile, '127.0.0.1 localhost\n');
  const calls = [];
  process.env.WOLFGUARD_WEBFILTER_TEST = '1';
  try {
    const result = await applyWebFilter({ enabled: true, domains: [], addresses: ['203.0.113.0/24'] }, { platform: 'linux', run: async (file, args, options) => (calls.push({ file, args, input: options?.input }), ''), hostsFile, uid: 1000, extraAddresses: many });
    assert.equal(result.ok, true, result.message);
    assert.match(result.message, /701 adresse/);
    const off = await applyWebFilter({ enabled: false, domains: [], addresses: [] }, { platform: 'linux', run: async () => '', hostsFile, uid: 1000, extraAddresses: many });
    assert.match(off.message, /désactivé/);
  } finally {
    delete process.env.WOLFGUARD_WEBFILTER_TEST;
  }
});
