import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import net from 'node:net';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DnsFilter, answerAddresses, blockedReply, compileAddresses, parseQuery } from '../../agent/dns-filter.mjs';
import { DnsFilterController, createSystemDns } from '../../agent/dns-system.mjs';

function query(name, type = 1, id = 0x1234) {
  const labels = name.split('.').map(label => Buffer.concat([Buffer.from([label.length]), Buffer.from(label)]));
  const header = Buffer.alloc(12);
  header.writeUInt16BE(id, 0);
  header.writeUInt16BE(0x0100, 2);
  header.writeUInt16BE(1, 4);
  const tail = Buffer.alloc(4);
  tail.writeUInt16BE(type, 0);
  tail.writeUInt16BE(1, 2);
  return Buffer.concat([header, ...labels, Buffer.from([0]), tail]);
}
// A real answer for a query: one A record.
function answer(request, address) {
  const parsed = parseQuery(request);
  const header = Buffer.from(request.subarray(0, 12));
  header.writeUInt16BE(0x8180, 2);
  header.writeUInt16BE(1, 6);
  const record = Buffer.alloc(16);
  record.writeUInt16BE(0xc00c, 0);
  record.writeUInt16BE(1, 2);
  record.writeUInt16BE(1, 4);
  record.writeUInt32BE(30, 6);
  record.writeUInt16BE(4, 10);
  Buffer.from(address.split('.').map(Number)).copy(record, 12);
  return Buffer.concat([header, request.subarray(12, parsed.questionEnd), record]);
}
function ask(port, message) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('no answer'));
    }, 4000);
    socket.on('message', data => {
      clearTimeout(timer);
      socket.close();
      resolve(data);
    });
    socket.send(message, port, '127.0.0.1');
  });
}
async function fixture() {
  const upstream = dgram.createSocket('udp4');
  upstream.on('message', (message, remote) => upstream.send(answer(message, '203.0.113.50'), remote.port, remote.address));
  await new Promise(resolve => upstream.bind(0, '127.0.0.1', resolve));
  const tcp = net.createServer(connection =>
    connection.on('data', data => {
      const reply = answer(data.subarray(2, 2 + data.readUInt16BE(0)), '203.0.113.51');
      const frame = Buffer.alloc(2);
      frame.writeUInt16BE(reply.length, 0);
      connection.end(Buffer.concat([frame, reply]));
    })
  );
  await new Promise(resolve => tcp.listen(upstream.address().port, '127.0.0.1', resolve));
  let clock = Date.UTC(2026, 11, 2, 10, 5);
  const filter = new DnsFilter({ upstreamPort: upstream.address().port, now: () => clock, timeout: 800 });
  filter.upstreams = ['127.0.0.1'];
  filter.configure({ domains: ['bad.com'], addresses: ['203.0.113.50', '198.51.100.0/24'] });
  const port = await filter.listen({ port: 0 });
  return { filter, port, tick: ms => (clock += ms), close: async () => { await filter.close(); upstream.close(); tcp.close(); } };
}

test('queries are parsed strictly and malformed packets are ignored', () => {
  const parsed = parseQuery(query('WWW.Exemple.fr', 28));
  assert.deepEqual([parsed.name, parsed.type, parsed.class], ['www.exemple.fr', 28, 1]);
  assert.equal(parseQuery(Buffer.alloc(5)), null);
  const compressed = query('a.com');
  compressed[12] = 0xc0;
  assert.equal(parseQuery(compressed), null);
  const response = query('a.com');
  response.writeUInt16BE(0x8180, 2);
  assert.equal(parseQuery(response), null);
});

test('a blocked A query gets 0.0.0.0, AAAA gets ::, other types an empty answer', () => {
  for (const [type, size] of [[1, 4], [28, 16]]) {
    const request = query('bad.com', type);
    const reply = blockedReply(request, parseQuery(request));
    assert.equal(reply.readUInt16BE(0), 0x1234);
    assert.equal(reply.readUInt16BE(2) & 0x800f, 0x8000);
    assert.equal(reply.readUInt16BE(6), 1);
    assert.ok(reply.subarray(reply.length - size).every(byte => byte === 0));
  }
  const request = query('bad.com', 65);
  assert.equal(blockedReply(request, parseQuery(request)).readUInt16BE(6), 0);
});

test('addresses and ranges are matched in the answers', () => {
  const rules = compileAddresses(['203.0.113.50', '198.51.100.0/24', '2001:db8:0:0:0:0:0:0/32']);
  assert.equal(rules.length, 3);
  const found = answerAddresses(answer(query('x.com'), '198.51.100.77'));
  assert.deepEqual(found.map(item => item.text), ['198.51.100.77']);
  assert.ok(rules.some(rule => rule.v === 4 && (found[0].value & rule.mask) === rule.value));
  assert.deepEqual(answerAddresses(Buffer.from('garbage')), []);
});

test('blocked domains and their subdomains are refused, everything else is forwarded, and blocks are journaled once per domain and hour', async () => {
  const { filter, port, tick, close } = await fixture();
  try {
    const blocked = await ask(port, query('bad.com'));
    assert.ok(blocked.subarray(blocked.length - 4).every(byte => byte === 0));
    await ask(port, query('cdn.bad.com'));
    await ask(port, query('bad.com'));
    const free = await ask(port, query('good.org'));
    assert.deepEqual(answerAddresses(free).map(item => item.text), ['203.0.113.50']);
    const notBad = await ask(port, query('notbad.com'));
    assert.equal(answerAddresses(notBad).length, 1);

    let events = filter.pending();
    const byResource = Object.fromEntries(events.map(event => [event.resource, event]));
    assert.match(byResource['bad.com'].detail, /^2 requêtes bloquées pour bad\.com/);
    assert.equal(byResource['cdn.bad.com'].status, 'blocked');
    assert.equal(byResource['bad.com'].severity, 'low');
    // the lookup of good.org resolved to a blocked address
    const address = events.find(event => event.title === 'Adresse IP bloquée contactée');
    assert.ok(address && address.resource === 'good.org' && address.detail.includes('203.0.113.50'));
    assert.ok(!events.some(event => event.resource === 'notbad.com' && event.title.startsWith('Site')));

    filter.acknowledge(events);
    assert.equal(filter.pending().length, 0);
    await ask(port, query('bad.com'));
    events = filter.pending();
    assert.equal(events.length, 1);
    assert.match(events[0].detail, /^3 requêtes/);
    assert.equal(events[0].id, byResource['bad.com'].id, 'same event id: the journal entry is updated');
    filter.acknowledge(events);
    tick(3600000);
    await ask(port, query('bad.com'));
    assert.notEqual(filter.pending()[0].id, byResource['bad.com'].id, 'a new hour starts a new entry');
  } finally {
    await close();
  }
});

test('TCP queries are filtered and forwarded too, and an unreachable upstream gives SERVFAIL', async () => {
  const { filter, port, close } = await fixture();
  try {
    const exchange = message =>
      new Promise((resolve, reject) => {
        const socket = net.connect(port, '127.0.0.1', () => {
          const frame = Buffer.alloc(2);
          frame.writeUInt16BE(message.length, 0);
          socket.write(Buffer.concat([frame, message]));
        });
        const chunks = [];
        socket.on('data', data => chunks.push(data));
        socket.on('close', () => resolve(Buffer.concat(chunks).subarray(2)));
        socket.on('error', reject);
      });
    assert.ok((await exchange(query('bad.com'))).subarray(-4).every(byte => byte === 0));
    assert.deepEqual(answerAddresses(await exchange(query('ok.org'))).map(item => item.text), ['203.0.113.51']);
    filter.upstreams = [];
    const failure = await ask(port, query('ok.org'));
    assert.equal(failure.readUInt16BE(2) & 0xf, 2);
  } finally {
    await close();
  }
});

test('the system side redirects DNS with a fallback on Windows/macOS, restores the original and never leaves the poste without DNS', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'wg-dns-'));
  const stateFile = path.join(directory, 'dns-filter.json');
  const calls = [];
  const run = async (file, args, options) => {
    calls.push({ file, args, input: options?.input });
    if (file.endsWith('networksetup') && args[0] === '-listallnetworkservices') return 'An asterisk (*) denotes that a network service is disabled.\nWi-Fi\n*Old\nEthernet\n';
    if (file.endsWith('networksetup') && args[0] === '-getdnsservers') return args[1] === 'Wi-Fi' ? '192.168.1.1\n' : "There aren't any DNS Servers set on Ethernet.\n";
    if (file.endsWith('scutil')) return 'resolver #1\n  nameserver[0] : 10.0.0.1\n  nameserver[1] : 127.0.0.1\n';
    return '';
  };
  const system = createSystemDns({ platform: 'darwin', run, stateFile, uid: 0 });
  assert.deepEqual((await system.upstreams()).slice(0, 1), ['10.0.0.1']);
  await system.apply();
  const set = calls.filter(call => call.args[0] === '-setdnsservers').map(call => call.args.slice(1));
  assert.deepEqual(set, [['Wi-Fi', '127.0.0.1', '192.168.1.1'], ['Ethernet', '127.0.0.1', '10.0.0.1']]);
  assert.equal(JSON.parse(await readFile(stateFile, 'utf8')).services.length, 2);
  calls.length = 0;
  assert.equal(await system.restore(), true);
  assert.deepEqual(calls.filter(call => call.args[0] === '-setdnsservers').map(call => call.args.slice(1)), [['Wi-Fi', '192.168.1.1'], ['Ethernet', 'Empty']]);
  assert.equal(await system.restore(), false, 'state removed after restoring');
});

test('on Linux the redirect leaves root traffic alone and runs through nftables with the script as data', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'wg-dns-'));
  const calls = [];
  const run = async (file, args, options) => {
    calls.push({ file, args, input: options?.input });
    return '';
  };
  const system = createSystemDns({ platform: 'linux', run, stateFile: path.join(directory, 'dns-filter.json'), uid: 0, read: async (file, encoding) => (file === '/run/systemd/resolve/resolv.conf' ? 'nameserver 192.168.0.1\nnameserver fe80::1\n' : readFile(file, encoding)) });
  assert.equal(system.port, 5300);
  assert.deepEqual(await system.upstreams(), ['192.168.0.1', '1.1.1.1', '9.9.9.9']);
  await system.apply();
  const scripts = calls.filter(call => call.input).map(call => call.input);
  assert.equal(scripts.length, 2);
  assert.match(scripts[0], /skuid != 0 udp dport 53 redirect to :5300/);
  await system.restore();
  assert.ok(calls.some(call => call.args.join(' ') === 'delete table ip wolfguard_dns'));
});

test('the controller starts the filter, restores everything when turned off and falls back when the system cannot be changed', async () => {
  const log = [];
  const system = {
    port: 0,
    async upstreams() { return ['192.0.2.53']; },
    async apply() { log.push('apply'); },
    async restore() { log.push('restore'); return true; }
  };
  const controller = new DnsFilterController({ system, filter: new DnsFilter({ timeout: 300 }) });
  const policy = { enabled: true, dns: true, domains: ['bad.com', 'workers.dev'], addresses: [] };
  assert.deepEqual(await controller.reconcile(policy, { protectedHosts: ['api.workers.dev'] }), { ok: true, active: true });
  assert.ok(controller.filter.isBlocked('bad.com') && !controller.filter.isBlocked('workers.dev'));
  assert.ok(log.includes('apply'));
  assert.deepEqual(await controller.reconcile({ ...policy, dns: false }), { ok: true, active: false });
  assert.equal(controller.filter.listening, false);
  assert.equal(log.at(-1), 'restore');

  const refused = new DnsFilterController({ system: { ...system, async apply() { const error = new Error('x'); error.code = 'ADMIN_REQUIRED'; throw error; } }, filter: new DnsFilter() });
  const result = await refused.reconcile(policy);
  assert.equal(result.active, false);
  assert.equal(result.code, 'ADMIN_REQUIRED');
  assert.equal(refused.filter.listening, false);
  await controller.shutdown();
});
