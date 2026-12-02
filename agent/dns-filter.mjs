import dgram from 'node:dgram';
import net from 'node:net';
import { createHash } from 'node:crypto';

// Local DNS filter of the WolfGuard agent. The poste asks this resolver first; a blocked domain (and every subdomain)
// gets 0.0.0.0 / ::, anything else is forwarded unchanged to the poste's own DNS servers. Each block is counted per domain
// and per hour so that the journal shows what was refused without flooding it.
const HOUR = 3600000;
const MAX_INFLIGHT = 256;
const MAX_ENTRIES = 400;

export function parseQuery(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 17 || buffer.length > 4096) return null;
  const flags = buffer.readUInt16BE(2);
  if (flags & 0x8000 || flags & 0x7800 || buffer.readUInt16BE(4) !== 1) return null;
  const labels = [];
  let offset = 12,
    total = 0;
  for (;;) {
    if (offset >= buffer.length) return null;
    const length = buffer[offset++];
    if (length === 0) break;
    if (length & 0xc0 || offset + length > buffer.length) return null;
    total += length + 1;
    if (total > 254) return null;
    labels.push(buffer.toString('latin1', offset, offset + length).toLowerCase());
    offset += length;
  }
  if (offset + 4 > buffer.length) return null;
  return { id: buffer.readUInt16BE(0), flags, name: labels.join('.'), type: buffer.readUInt16BE(offset), class: buffer.readUInt16BE(offset + 2), questionEnd: offset + 4 };
}
function reply(query, parsed, { rcode = 0, answer = null } = {}) {
  const question = query.subarray(12, parsed.questionEnd);
  const header = Buffer.alloc(12);
  header.writeUInt16BE(parsed.id, 0);
  header.writeUInt16BE(0x8080 | (parsed.flags & 0x0100) | rcode, 2);
  header.writeUInt16BE(1, 4);
  header.writeUInt16BE(answer ? 1 : 0, 6);
  return Buffer.concat([header, question, answer || Buffer.alloc(0)]);
}
// A and AAAA queries get an unroutable address; every other type (HTTPS, MX…) gets an empty answer so clients fall back to A.
export function blockedReply(query, parsed) {
  if (parsed.type !== 1 && parsed.type !== 28) return reply(query, parsed);
  const size = parsed.type === 1 ? 4 : 16;
  const answer = Buffer.alloc(12 + size);
  answer.writeUInt16BE(0xc00c, 0);
  answer.writeUInt16BE(parsed.type, 2);
  answer.writeUInt16BE(1, 4);
  answer.writeUInt32BE(60, 6);
  answer.writeUInt16BE(size, 10);
  return reply(query, parsed, { answer });
}
export const failureReply = (query, parsed) => reply(query, parsed, { rcode: 2 });
function skipName(buffer, offset) {
  for (let guard = 0; guard < 130; guard++) {
    if (offset >= buffer.length) return -1;
    const length = buffer[offset];
    if (length === 0) return offset + 1;
    if ((length & 0xc0) === 0xc0) return offset + 2 <= buffer.length ? offset + 2 : -1;
    offset += length + 1;
  }
  return -1;
}
// Addresses of the A and AAAA records of a response (bounded, never throws).
export function answerAddresses(buffer) {
  const found = [];
  try {
    if (buffer.length < 12 || !(buffer.readUInt16BE(2) & 0x8000)) return found;
    let offset = 12;
    for (let i = buffer.readUInt16BE(4); i > 0; i--) {
      offset = skipName(buffer, offset);
      if (offset < 0) return found;
      offset += 4;
    }
    const count = Math.min(buffer.readUInt16BE(6), 64);
    for (let i = 0; i < count; i++) {
      offset = skipName(buffer, offset);
      if (offset < 0 || offset + 10 > buffer.length) return found;
      const type = buffer.readUInt16BE(offset),
        length = buffer.readUInt16BE(offset + 8);
      offset += 10;
      if (offset + length > buffer.length) return found;
      if (type === 1 && length === 4) found.push({ v: 4, value: BigInt(buffer.readUInt32BE(offset)), text: [...buffer.subarray(offset, offset + 4)].join('.') });
      if (type === 28 && length === 16) {
        let value = 0n;
        const groups = [];
        for (let g = 0; g < 8; g++) {
          const group = buffer.readUInt16BE(offset + g * 2);
          value = (value << 16n) | BigInt(group);
          groups.push(group.toString(16));
        }
        found.push({ v: 6, value, text: groups.join(':') });
      }
      offset += length;
    }
  } catch {}
  return found;
}
// Normalised entries of the policy ("a.b.c.d[/n]" or eight IPv6 groups[/n]) turned into masks.
export function compileAddresses(list) {
  const rules = [];
  for (const entry of list) {
    const [address, bits] = String(entry).split('/');
    if (address.includes(':')) {
      const groups = address.split(':');
      if (groups.length !== 8) continue;
      let value = 0n;
      for (const group of groups) value = (value << 16n) | BigInt(parseInt(group, 16) || 0);
      const length = bits === undefined ? 128 : Number(bits);
      const mask = ((1n << 128n) - 1n) ^ ((1n << BigInt(128 - length)) - 1n);
      rules.push({ v: 6, value: value & mask, mask });
    } else {
      const parts = address.split('.').map(Number);
      if (parts.length !== 4) continue;
      const length = bits === undefined ? 32 : Number(bits);
      const mask = (0xffffffffn << BigInt(32 - length)) & 0xffffffffn;
      rules.push({ v: 4, value: (BigInt(((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0)) & mask, mask });
    }
  }
  return rules;
}
const matches = (rules, address) => rules.find(rule => rule.v === address.v && (address.value & rule.mask) === rule.value);

function forwardUdp(message, server, timeout, signal, port = 53) {
  return new Promise(resolve => {
    const socket = dgram.createSocket(server.includes(':') ? 'udp6' : 'udp4');
    const finish = value => {
      clearTimeout(timer);
      try {
        socket.close();
      } catch {}
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeout);
    socket.on('error', () => finish(null));
    socket.on('message', (data, remote) => {
      if (remote.address === server && data.length >= 12 && data.readUInt16BE(0) === message.readUInt16BE(0)) finish(data);
    });
    signal?.addEventListener('abort', () => finish(null), { once: true });
    socket.send(message, port, server, error => error && finish(null));
  });
}
function forwardTcp(message, server, timeout, signal, port = 53) {
  return new Promise(resolve => {
    const socket = net.connect({ host: server, port });
    const chunks = [];
    let size = 0;
    const finish = value => {
      clearTimeout(timer);
      socket.destroy();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeout);
    socket.on('error', () => finish(null));
    socket.on('connect', () => {
      const frame = Buffer.alloc(2);
      frame.writeUInt16BE(message.length, 0);
      socket.write(Buffer.concat([frame, message]));
    });
    socket.on('data', data => {
      chunks.push(data);
      size += data.length;
      const all = Buffer.concat(chunks);
      if (all.length >= 2 && all.length >= 2 + all.readUInt16BE(0)) finish(all.subarray(2, 2 + all.readUInt16BE(0)));
    });
    socket.on('close', () => finish(null));
  });
}

export class DnsFilter {
  constructor({ timeout = 2500, now = () => Date.now(), upstreamPort = 53 } = {}) {
    this.timeout = timeout;
    this.upstreamPort = upstreamPort;
    this.now = now;
    this.domains = new Set();
    this.rules = [];
    this.upstreams = [];
    this.entries = new Map();
    this.inflight = 0;
    this.sockets = [];
    this.servers = [];
    this.pendingAck = new Map();
    this.listening = false;
  }
  configure({ domains = [], addresses = [] } = {}) {
    this.domains = new Set(domains.map(domain => String(domain).toLowerCase()));
    this.rules = compileAddresses(addresses);
  }
  setUpstreams(list) {
    this.upstreams = [...new Set(list.filter(server => server && !/^(127[.]|::1$|0[.]0[.]0[.]0$)/.test(server)))].slice(0, 6);
  }
  isBlocked(name) {
    for (let rest = name; rest; ) {
      if (this.domains.has(rest)) return true;
      const dot = rest.indexOf('.');
      if (dot < 0) break;
      rest = rest.slice(dot + 1);
    }
    return false;
  }
  record(kind, domain, address = '') {
    const at = this.now(),
      bucket = Math.floor(at / HOUR),
      key = kind + ':' + domain + ':' + bucket;
    const entry = this.entries.get(key) || { kind, domain, address, first: at, last: at, count: 0, sent: 0, bucket };
    entry.count++;
    entry.last = at;
    this.entries.set(key, entry);
    while (this.entries.size > MAX_ENTRIES) this.entries.delete(this.entries.keys().next().value);
  }
  // Events not yet confirmed by the server (most recent first, 30 at most per report).
  pending() {
    const rows = [...this.entries.entries()].filter(([, entry]) => entry.count !== entry.sent).sort((a, b) => b[1].last - a[1].last).slice(0, 30);
    this.pendingAck = new Map();
    return rows.map(([key, entry]) => {
      const id = createHash('sha256').update('dnsfilter:' + key).digest('hex');
      this.pendingAck.set(id, [key, entry.count]);
      const time = new Date(entry.first).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
      const plural = entry.count > 1 ? 's' : '';
      return entry.kind === 'domain'
        ? { id, occurredAt: entry.last, provider: 'WolfGuard · filtrage web', title: 'Site bloqué par le filtrage web', detail: entry.count + ' requête' + plural + ' bloquée' + plural + ' pour ' + entry.domain + ' depuis ' + time + '.', resource: entry.domain, status: 'blocked', severity: 'low' }
        : { id, occurredAt: entry.last, provider: 'WolfGuard · filtrage web', title: 'Adresse IP bloquée contactée', detail: entry.domain + ' pointe vers ' + entry.address + ', adresse bloquée : la connexion est refusée par le pare-feu (' + entry.count + ' fois depuis ' + time + ').', resource: entry.domain, status: 'blocked', severity: 'low' };
    });
  }
  acknowledge(events) {
    for (const event of events) {
      const known = this.pendingAck.get(event.id);
      const entry = known && this.entries.get(known[0]);
      if (entry) entry.sent = known[1];
    }
  }
  async forward(message, transport) {
    const forwarder = transport === 'tcp' ? forwardTcp : forwardUdp;
    for (const server of this.upstreams) {
      const answer = await forwarder(message, server, this.timeout, this.signal, this.upstreamPort);
      if (answer) return answer;
    }
    return null;
  }
  async handle(message, transport = 'udp') {
    const parsed = parseQuery(message);
    if (!parsed) return null;
    if (parsed.class === 1 && this.isBlocked(parsed.name)) {
      this.record('domain', parsed.name);
      return blockedReply(message, parsed);
    }
    if (!this.upstreams.length) return failureReply(message, parsed);
    const answer = await this.forward(message, transport);
    if (!answer) return failureReply(message, parsed);
    if (this.rules.length && (parsed.type === 1 || parsed.type === 28 || parsed.type === 5)) {
      for (const address of answerAddresses(answer))
        if (matches(this.rules, address)) {
          this.record('address', parsed.name, address.text);
          break;
        }
    }
    return answer;
  }
  // Listens on loopback only (IPv4, and IPv6 when available). Returns the port actually used.
  async listen({ port = 53, signal } = {}) {
    this.signal = signal;
    const sockets = [];
    const bindUdp = (type, host, wanted) =>
      new Promise((resolve, reject) => {
        const socket = dgram.createSocket(type === 'udp6' ? { type, ipv6Only: true } : { type });
        socket.once('error', reject);
        socket.on('message', (message, remote) => {
          if (this.inflight >= MAX_INFLIGHT) return;
          this.inflight++;
          this.handle(message)
            .then(answer => answer && answer.length <= 4096 && socket.send(answer, remote.port, remote.address))
            .catch(() => {})
            .finally(() => this.inflight--);
        });
        socket.bind(wanted, host, () => {
          socket.off('error', reject);
          socket.on('error', () => {});
          resolve(socket);
        });
      });
    const bindTcp = (host, wanted) =>
      new Promise((resolve, reject) => {
        const server = net.createServer(connection => {
          const chunks = [];
          connection.setTimeout(8000, () => connection.destroy());
          connection.on('error', () => {});
          connection.on('data', async data => {
            chunks.push(data);
            const all = Buffer.concat(chunks);
            if (all.length < 2 || all.length < 2 + all.readUInt16BE(0)) return;
            chunks.length = 0;
            const answer = await this.handle(all.subarray(2, 2 + all.readUInt16BE(0)), 'tcp').catch(() => null);
            if (!answer || connection.destroyed) return connection.destroy();
            const frame = Buffer.alloc(2);
            frame.writeUInt16BE(answer.length, 0);
            connection.end(Buffer.concat([frame, answer]));
          });
        });
        server.once('error', reject);
        server.listen(wanted, host, () => {
          server.off('error', reject);
          server.on('error', () => {});
          resolve(server);
        });
      });
    try {
      const udp = await bindUdp('udp4', '127.0.0.1', port);
      sockets.push(udp);
      const used = udp.address().port;
      this.servers.push(await bindTcp('127.0.0.1', used).catch(() => null));
      try {
        sockets.push(await bindUdp('udp6', '::1', used));
        this.servers.push(await bindTcp('::1', used).catch(() => null));
      } catch {}
      this.sockets = sockets;
      this.servers = this.servers.filter(Boolean);
      this.listening = true;
      this.port = used;
      return used;
    } catch (error) {
      for (const socket of sockets) socket.close();
      throw error;
    }
  }
  async close() {
    this.listening = false;
    for (const socket of this.sockets) {
      try {
        socket.close();
      } catch {}
    }
    for (const server of this.servers) server.close();
    this.sockets = [];
    this.servers = [];
  }
}
