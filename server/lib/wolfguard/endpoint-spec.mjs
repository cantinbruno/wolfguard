import { antivirusSnapshot } from './antivirus-spec.mjs';
// Fixed remediations an administrator can ask the agent to apply (Windows, administrator rights required).
// The agent maps each name to a fixed script branch: no parameter from the network ever reaches a command line.
export const ENDPOINT_FIXES = ['fix-smb1', 'fix-rdp', 'fix-guest', 'fix-autologon', 'fix-asr-audit', 'fix-asr-block', 'fix-asr-off', 'fix-firewall-off', 'fix-firewall-on', 'fix-bitlocker', 'fix-cfa-on', 'fix-usb-block', 'fix-usb-allow'];
// 'harden' applies the whole protection baseline of the platform in one go (fixed steps, reported one by one).
export const ENDPOINT_COMMANDS = ['enable-protection', 'harden', 'quick-scan', 'refresh', 'collect-logs', 'clean', ...ENDPOINT_FIXES];
// Maintenance tools (Windows). A tool reads (tool-*) or changes one thing; its single argument rides in the action
// name ('svc-stop:Spooler') and must match the strict pattern below, checked by the server and again by the agent.
const SERVICE = /^[A-Za-z0-9_.-]{1,80}$/,
  PACKAGE = /^[A-Za-z0-9][A-Za-z0-9_.+-]{0,99}$/,
  PRIVATE = /^(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})$/;
export const ENDPOINT_TOOLS = {
  'tool-diagnose': null,
  'tool-services': null,
  'tool-processes': null,
  'tool-events': /^(System|Application)$/,
  'tool-updates': null,
  'tool-admins': null,
  'svc-start': SERVICE,
  'svc-stop': SERVICE,
  'svc-restart': SERVICE,
  'proc-kill': /^[1-9][0-9]{0,9}$/,
  'winget-upgrade': PACKAGE,
  'winget-install': PACKAGE,
  'winget-uninstall': PACKAGE,
  'windows-update': null,
  // Incident response (agent/response.ps1, Windows only, capability endpoint-response-v1).
  'tool-hunt': null,
  'tool-evidence': null,
  'tool-drivers': null,
  'tool-shares': null,
  'tool-wifi': null,
  'tool-dns': null,
  'tool-search': /^(?:[A-Fa-f0-9]{32}|[A-Fa-f0-9]{40}|[A-Fa-f0-9]{64}|[0-9]{1,3}(?:\.[0-9]{1,3}){3}|(?=[0-9A-Fa-f]*:)[0-9A-Fa-f:]{3,39}|(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62})$/,
  'net-isolate': null,
  'net-release': null,
  'harden-on': /^(lsass|llmnr|anssi)$/,
  'harden-off': /^(lsass|llmnr|anssi)$/,
  // The identifier of the BitLocker recovery key WolfGuard holds, added by the server: without one the action is refused.
  'lost-mode': /^[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$/,
  // Path of the file, in base64url.
  'file-quarantine': /^[A-Za-z0-9_-]{6,900}$/,
  // Name of an installed program, in base64url: updated through winget when it knows that name.
  'winget-fix': /^[A-Za-z0-9_-]{4,100}$/,
  // Survey of the local network (agent/lan.mjs). The address must be one of the local network, checked by the agent.
  'lan-devices': null,
  'lan-upnp': null,
  'lan-snmp': PRIVATE,
  'lan-defaults': PRIVATE
};
export const NETWORK_TOOLS = ['winget-fix', 'lan-devices', 'lan-upnp', 'lan-snmp', 'lan-defaults'];
export const RESPONSE_TOOLS = ['tool-hunt', 'tool-evidence', 'tool-drivers', 'tool-shares', 'tool-wifi', 'tool-dns', 'tool-search', 'net-isolate', 'net-release', 'harden-on', 'harden-off', 'lost-mode', 'file-quarantine'];
export function endpointTool(value) {
  if (typeof value !== 'string' || value.length > (value.startsWith('file-quarantine:') ? 920 : value.startsWith('tool-search:') ? 270 : 130)) return null;
  const at = value.indexOf(':'),
    name = at < 0 ? value : value.slice(0, at),
    arg = at < 0 ? '' : value.slice(at + 1);
  if (!Object.hasOwn(ENDPOINT_TOOLS, name)) return null;
  const pattern = ENDPOINT_TOOLS[name];
  return (pattern ? pattern.test(arg) : at < 0) ? { name, arg } : null;
}
// Table returned by a tool: at most 600 rows of 8 short text, number or yes/no cells.
export function toolRows(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 600).flatMap(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return [];
    const clean = {};
    for (const [key, cell] of Object.entries(row).slice(0, 8))
      if (/^[a-zA-Z]{1,20}$/.test(key))
        clean[key] = (typeof cell === 'number' && Number.isFinite(cell)) || typeof cell === 'boolean' ? cell : text(String(cell ?? ''), 300);
    return [clean];
  });
}
// Upper bound of an agent journal sent back by collect-logs.
export const AGENT_LOG_MAX_CHARS = 64000;
export const DEFAULT_ENDPOINT_POLICY = Object.freeze({ mode: 'protect', realtime: true, firewall: true, asr: true, webFilter: Object.freeze({ enabled: true, dns: true, threats: true, phishing: true, domains: [], addresses: [], allow: [], categories: [] }) });
const text = (value, max = 500) =>
  typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, max) : '';
const state = value =>
  ['enabled', 'disabled', 'unknown', 'unsupported', 'passive'].includes(value) ? value : 'unknown';
export function endpointInventory(value) {
  if (!value || typeof value !== 'object') return null;
  const result = {};
  for (const field of [
    'hostname',
    'username',
    'agentUser',
    'domain',
    'os',
    'osVersion',
    'architecture',
    'manufacturer',
    'model',
    'cpu',
    'bootTime'
  ])
    result[field] = text(value[field], 200);
  for (const field of ['memoryBytes', 'logicalProcessors'])
    result[field] = Number.isSafeInteger(value[field]) && value[field] >= 0 ? value[field] : 0;
  result.domainJoined = value.domainJoined === true;
  result.addresses = Array.isArray(value.addresses) ? value.addresses.slice(0, 20).map(v => text(v, 80)) : [];
  // Static hardware details, collected about once an hour by the agent.
  for (const field of ['biosVersion', 'biosDate', 'serialNumber', 'boardModel', 'chassis', 'firmware', 'installDate', 'timeZone'])
    result[field] = text(value[field], 120);
  result.memorySlots = Number.isSafeInteger(value.memorySlots) && value.memorySlots >= 0 ? Math.min(value.memorySlots, 64) : 0;
  const size = v => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
  // A percentage or a temperature in °C; -1 when the poste did not report it.
  const level = v => (Number.isSafeInteger(v) && v >= 0 && v <= 150 ? v : -1);
  result.gpus = Array.isArray(value.gpus)
    ? value.gpus.slice(0, 4).map(row => ({ name: text(row?.name, 120), memoryBytes: size(row?.memoryBytes), driver: text(row?.driver, 60) }))
    : [];
  result.memoryModules = Array.isArray(value.memoryModules)
    ? value.memoryModules.slice(0, 16).map(row => ({ capacity: size(row?.capacity), speed: size(row?.speed), manufacturer: text(row?.manufacturer, 60) }))
    : [];
  result.physicalDisks = Array.isArray(value.physicalDisks)
    ? value.physicalDisks.slice(0, 8).map(row => ({ name: text(row?.name, 120), kind: text(row?.kind, 20), size: size(row?.size), health: text(row?.health, 30), wear: level(row?.wear), temperature: level(row?.temperature) }))
    : [];
  result.battery =
    value.battery && typeof value.battery === 'object'
      ? { percent: Math.min(100, size(value.battery.percent)), status: text(value.battery.status, 40), health: level(value.battery.health) }
      : null;
  result.gateway = text(value.gateway, 80);
  result.dnsServers = Array.isArray(value.dnsServers) ? value.dnsServers.slice(0, 4).map(v => text(v, 80)) : [];
  result.adapters = Array.isArray(value.adapters)
    ? value.adapters.slice(0, 10).map(row => ({ name: text(row?.name, 80), mac: text(row?.mac, 40), speed: text(row?.speed, 30) }))
    : [];
  result.drives = Array.isArray(value.drives)
    ? value.drives
        .slice(0, 26)
        .map(row => ({
          name: text(row?.name, 80),
          size: Number.isSafeInteger(row?.size) && row.size >= 0 ? row.size : 0,
          free: Number.isSafeInteger(row?.free) && row.free >= 0 ? row.free : 0
        }))
    : [];
  return result;
}
// Security posture of the machine: small, sent with every report. Each yes/no check is a tri-state so that
// "not collected" (no admin rights, unsupported system) is never confused with a failed control.
const tri = value => (value === 'yes' || value === 'no' ? value : 'unknown');
const count = (value, max = 100000) => (Number.isSafeInteger(value) && value >= 0 ? Math.min(max, value) : -1);
export const POSTURE_TRI_FIELDS = [
  'diskEncryption',
  'secureBoot',
  'tpm',
  'pendingReboot',
  'rdpEnabled',
  'uacEnabled',
  'autoLogon',
  'guestEnabled',
  'smb1Enabled',
  'cfaEnabled',
  'usbStorageBlocked',
  'sshRootLogin',
  'autoUpdates',
  'networkIsolated',
  'lsassProtected',
  'llmnrDisabled'
];
export function endpointPosture(value) {
  if (!value || typeof value !== 'object') return null;
  const result = {};
  for (const field of POSTURE_TRI_FIELDS) result[field] = tri(value[field]);
  // Windows attack-surface-reduction rules: off, audit (log only) or block; unknown when Defender is not the active antivirus.
  result.asrMode = ['off', 'audit', 'block'].includes(value.asrMode) ? value.asrMode : 'unknown';
  result.lastUpdateAt = Number.isSafeInteger(value.lastUpdateAt) && value.lastUpdateAt > 0 ? value.lastUpdateAt : 0;
  for (const field of ['pendingUpdates', 'listeningPorts', 'localAdmins', 'screenLockSeconds'])
    result[field] = count(value[field], 10000000);
  return result;
}
// Installed software: sent rarely (hourly at most) and stored apart from the report, because the list is large.
// BitLocker recovery keys of a poste: only the exact Windows format is kept.
export function recoveryKeys(value) {
  return (Array.isArray(value?.keys) ? value.keys.slice(0, 10) : [])
    .filter(row => /^(\d{6}-){7}\d{6}$/.test(row?.key) && /^\{[0-9A-Fa-f-]{36}\}$/.test(row.id))
    .map(row => ({ drive: String(row.drive || '').slice(0, 60), id: row.id, key: row.key }));
}
export const SOFTWARE_MAX_ITEMS = 800;
export function softwareInventory(value, now = Date.now()) {
  if (!value || !Number.isSafeInteger(value.collectedAt) || value.collectedAt > now + 300000 || !Array.isArray(value.items))
    throw new Error('Inventaire des logiciels invalide.');
  const seen = new Set();
  const items = [];
  for (const row of value.items) {
    const name = text(row?.name, 160).trim();
    if (!name) continue;
    const version = text(row?.version, 80).trim(),
      key = name.toLocaleLowerCase() + '\u0000' + version;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ name, version, publisher: text(row?.publisher, 120).trim() });
    if (items.length >= SOFTWARE_MAX_ITEMS) break;
  }
  items.sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
  const total = Number.isSafeInteger(value.total) && value.total >= items.length ? Math.min(value.total, 100000) : items.length;
  return { version: 1, collectedAt: value.collectedAt, total, truncated: total > items.length, items };
}
export function systemMonitorSnapshot(value) {
  if (!value || value.scope !== 'system') return null;
  const result = { scope: 'system' };
  for (const field of ['processes', 'services', 'connections', 'startupEntries'])
    result[field] = Number.isSafeInteger(value[field]) && value[field] >= 0 ? value[field] : 0;
  // Load of the processor and memory (%) and the hottest thermal zone (°C) at collection time; -1 when unknown.
  for (const field of ['cpuLoad', 'memoryUsed', 'temperature'])
    result[field] = Number.isSafeInteger(value[field]) && value[field] >= 0 && value[field] <= 150 ? value[field] : -1;
  result.eventLogs = Array.isArray(value.eventLogs) ? value.eventLogs.slice(0, 8).map(v => text(v, 100)) : [];
  result.limitations = Array.isArray(value.limitations) ? value.limitations.slice(0, 8).map(v => text(v, 250)) : [];
  return result;
}
export function ownProtection(antivirus, now = Date.now()) {
  const installed = antivirus.installed,
    active = installed && antivirus.enabled;
  return {
    provider: 'WolfGuard Antivirus / ClamAV',
    supported: true,
    antivirus: installed ? 'enabled' : antivirus.state === 'installing' ? 'unknown' : 'disabled',
    realtime: active ? (antivirus.state === 'error' ? 'disabled' : 'enabled') : 'disabled',
    signatures:
      antivirus.signatureAt > 0 && antivirus.signatureAt <= now + 300000 && now - antivirus.signatureAt <= 2 * 86400000
        ? 'enabled'
        : 'disabled',
    signatureVersion: antivirus.signatureVersion
  };
}
export function independentWindowsProtection(snapshot, now = Date.now()) {
  if (!snapshot || snapshot.platform !== 'win32') return snapshot;
  if (snapshot.wolfguardAntivirus) return { ...snapshot, ...ownProtection(snapshot.wolfguardAntivirus, now) };
  const warning = 'Ancien agent : la protection WolfGuard n’est pas confirmée. Mets à jour l’agent.';
  return {
    ...snapshot,
    provider: 'WolfGuard Antivirus / ClamAV',
    antivirus: 'unknown',
    realtime: 'unknown',
    signatures: 'unknown',
    signatureVersion: '',
    warnings: [
      warning,
      ...(Array.isArray(snapshot.warnings) ? snapshot.warnings : []).filter(value => value !== warning)
    ].slice(0, 8)
  };
}
// Web filter: domains are blocked through the hosts file, addresses and ranges through the system firewall.
export const WEB_FILTER_MAX = 500;
export const DEFAULT_WEB_FILTER = Object.freeze({ enabled: true, dns: true, threats: true, phishing: true, domains: [], addresses: [], allow: [], categories: [] });
// Optional site categories, blocked with public lists the agent downloads itself (off unless chosen).
export const WEB_CATEGORIES = ['adult', 'gambling', 'social', 'fakenews', 'drugs', 'piracy', 'torrent', 'crypto', 'scam', 'tiktok'];
export function webFilterDomain(value) {
  let host = String(value ?? '').trim().toLowerCase();
  host = host.replace(/^[a-z][a-z0-9+.-]*:[/][/]/, '').split(/[/?#]/)[0];
  host = host.slice(host.lastIndexOf('@') + 1).replace(/:[0-9]{1,5}$/, '').replace(/^[*][.]/, '').replace(/[.]$/, '').replace(/^www[.]/, '');
  return host.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z][a-z0-9-]{1,62}$/.test(host) ? host : '';
}
function ipv4Parts(text) {
  const match = /^([0-9]{1,3})[.]([0-9]{1,3})[.]([0-9]{1,3})[.]([0-9]{1,3})$/.exec(text);
  if (!match) return null;
  const parts = match.slice(1).map(Number);
  return parts.every(n => n <= 255) ? parts : null;
}
function ipv6Groups(text) {
  if (!/^[0-9a-f:]+$/.test(text) || text.includes(':::')) return null;
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const side = part => (part === '' ? [] : part.split(':'));
  const head = side(halves[0]),
    tail = halves.length === 2 ? side(halves[1]) : [];
  if ([...head, ...tail].some(group => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  if (halves.length === 1) return head.length === 8 ? head.map(group => parseInt(group, 16)) : null;
  if (head.length + tail.length > 7) return null;
  return [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail].map(group => parseInt(group, 16));
}
// An address or CIDR range, normalised (network address, full IPv6). Loopback, unspecified, multicast and ranges so wide
// that they would cut the poste off the network are refused.
export function webFilterAddress(value) {
  const match = /^([0-9a-f:.]+)(?:[/]([0-9]{1,3}))?$/.exec(String(value ?? '').trim().toLowerCase());
  if (!match) return '';
  const [, address, bits] = match;
  const v4 = ipv4Parts(address);
  if (v4) {
    const length = bits === undefined ? 32 : Number(bits);
    if (length < 8 || length > 32 || v4[0] === 0 || v4[0] === 127 || v4[0] >= 224) return '';
    const mask = length === 0 ? 0 : (0xffffffff << (32 - length)) >>> 0;
    const number = ((v4[0] << 24) | (v4[1] << 16) | (v4[2] << 8) | v4[3]) >>> 0,
      network = (number & mask) >>> 0;
    return [network >>> 24, (network >>> 16) & 255, (network >>> 8) & 255, network & 255].join('.') + (length === 32 ? '' : '/' + length);
  }
  const v6 = ipv6Groups(address);
  if (!v6) return '';
  const length = bits === undefined ? 128 : Number(bits);
  if (length < 16 || length > 128 || v6.every(group => group === 0) || (v6.slice(0, 7).every(group => group === 0) && v6[7] === 1) || (v6[0] & 0xff00) === 0xff00) return '';
  const masked = v6.map((group, index) => {
    const keep = Math.max(0, Math.min(16, length - index * 16));
    return keep === 0 ? 0 : group & ((0xffff << (16 - keep)) & 0xffff);
  });
  return masked.map(group => group.toString(16)).join(':') + (length === 128 ? '' : '/' + length);
}
function webFilterList(value, normalise, label) {
  const list = Array.isArray(value) ? value : [];
  const seen = new Set();
  for (const entry of list) {
    const item = normalise(entry);
    if (!item) throw new Error(label + ' invalide : ' + String(entry).slice(0, 80));
    seen.add(item);
  }
  if (seen.size > WEB_FILTER_MAX) throw new Error('Le filtrage web accepte ' + WEB_FILTER_MAX + ' entrées par liste au plus.');
  return [...seen];
}
export function webFilterPolicy(value) {
  if (!value || typeof value !== 'object') return { ...DEFAULT_WEB_FILTER, domains: [], addresses: [], allow: [], categories: [] };
  return {
    // On unless explicitly turned off.
    enabled: value.enabled !== false,
    // Local DNS filter with a journal of the blocks (on unless explicitly turned off).
    dns: value.dns !== false,
    // Public list of known malware domains, downloaded by the agent itself (DNS filter only).
    threats: value.threats !== false,
    // Public list of known phishing domains, same source and same rules as the malware list.
    phishing: value.phishing !== false,
    domains: webFilterList(value.domains, webFilterDomain, 'Domaine'),
    addresses: webFilterList(value.addresses, webFilterAddress, 'Adresse IP'),
    // Domains never blocked, whatever the lists say (their subdomains included).
    allow: webFilterList(value.allow, webFilterDomain, 'Domaine autorisé'),
    categories: Array.isArray(value.categories) ? WEB_CATEGORIES.filter(name => value.categories.includes(name)) : []
  };
}
export function endpointPolicy(value) {
  if (
    !value ||
    !['protect', 'observe'].includes(value.mode) ||
    typeof value.realtime !== 'boolean' ||
    typeof value.firewall !== 'boolean'
  )
    throw new Error('Politique de protection invalide.');
  return { mode: value.mode, realtime: value.realtime, firewall: value.firewall, asr: value.asr !== false, engine: value.engine !== false, webFilter: webFilterPolicy(value.webFilter) };
}
// What the agent reports about its web filter: whether it really applies, and how many domains each list holds.
export function webFilterState(value) {
  if (!value || typeof value !== 'object') return null;
  const count = item => (Number.isSafeInteger(item) && item >= 0 ? Math.min(item, 1000000) : 0);
  return {
    state: ['active', 'hosts', 'disabled', 'admin-required', 'dns-failed', 'unsupported'].includes(value.state) ? value.state : 'unknown',
    domains: count(value.domains),
    threats: count(value.threats),
    phishing: count(value.phishing),
    addresses: count(value.addresses),
    listAt: Number.isSafeInteger(value.listAt) && value.listAt > 0 ? value.listAt : 0,
    message: text(value.message, 300)
  };
}
export function endpointSnapshot(value, now = Date.now()) {
  if (
    !value ||
    !Number.isSafeInteger(value.collectedAt) ||
    value.collectedAt > now + 300000 ||
    value.collectedAt < now - 172800000 ||
    !Array.isArray(value.events) ||
    value.events.length > 100
  )
    throw new Error('Télémétrie de protection invalide ou périmée.');
  const statuses = new Set(['alert', 'blocked', 'quarantined', 'removed', 'cleaned', 'failed', 'info']);
  const events = value.events.map(row => {
    if (
      !row ||
      typeof row.id !== 'string' ||
      !row.id ||
      row.id.length > 200 ||
      !statuses.has(row.status) ||
      !Number.isSafeInteger(row.occurredAt) ||
      row.occurredAt > now + 300000 ||
      row.occurredAt < 0
    )
      throw new Error('Événement de protection invalide.');
    // Older agents reported every failed Windows logon as an alert. A single failure is routine: it is kept as information.
    const routine = row.status === 'alert' && row.title === 'Échec de connexion au système';
    return {
      id: row.id,
      occurredAt: row.occurredAt,
      provider: text(row.provider, 80),
      title: text(row.title, 180) || 'Événement de protection',
      detail: text(row.detail, 1800),
      resource: text(row.resource, 700),
      status: routine ? 'info' : row.status,
      severity: routine ? 'low' : ['critical', 'high', 'medium', 'low', 'info'].includes(row.severity) ? row.severity : 'medium'
    };
  });
  const ownAntivirus = antivirusSnapshot(value.wolfguardAntivirus);
  if (ownAntivirus) value = { ...value, ...ownProtection(ownAntivirus, now) };
  else value = independentWindowsProtection(value, now);
  const metadata = {
    inventory: endpointInventory(value.inventory),
    posture: endpointPosture(value.posture),
    systemMonitor: systemMonitorSnapshot(value.systemMonitor),
    webFilter: webFilterState(value.webFilter)
  };
  return {
    ...metadata,
    ...(ownAntivirus ? { wolfguardAntivirus: ownAntivirus } : {}),
    version: 1,
    collectedAt: value.collectedAt,
    platform: ['win32', 'linux', 'darwin'].includes(value.platform) ? value.platform : 'unknown',
    provider: text(value.provider, 120),
    realtime: state(value.realtime),
    antivirus: state(value.antivirus),
    firewall: state(value.firewall),
    signatures: state(value.signatures),
    signatureVersion: text(value.signatureVersion, 80),
    canEnforce: value.canEnforce === true,
    supported: value.supported === true,
    warnings: Array.isArray(value.warnings) ? value.warnings.slice(0, 8).map(item => text(item, 250)) : [],
    activeThreats:
      Number.isSafeInteger(value.activeThreats) && value.activeThreats >= 0
        ? Math.min(10000, value.activeThreats)
        : events.filter(row => ['alert', 'failed'].includes(row.status)).length,
    appliedRevision:
      Number.isSafeInteger(value.appliedRevision) && value.appliedRevision >= 0 ? value.appliedRevision : 0,
    events
  };
}
export function endpointHealth(snapshot, fresh = true, now = Date.now()) {
  snapshot = independentWindowsProtection(snapshot, now);
  if (!snapshot || !fresh) return 'unknown';
  if (!snapshot.supported) return 'unsupported';
  if (snapshot.activeThreats > 0) return 'attention';
  const av = snapshot.wolfguardAntivirus;
  if (
    av?.quarantine?.some(row => row.status === 'detected') ||
    (av?.installed &&
      av.enabled &&
      (av.state === 'error' || !av.signatureAt || now - av.signatureAt > 2 * 86400000))
  )
    return 'attention';
  if (
    [snapshot.realtime, snapshot.antivirus, snapshot.firewall].some(value => value === 'disabled') ||
    snapshot.signatures === 'disabled'
  )
    return 'attention';
  if (
    snapshot.realtime === 'enabled' &&
    snapshot.antivirus === 'enabled' &&
    snapshot.firewall === 'enabled' &&
    snapshot.signatures === 'enabled'
  )
    return 'protected';
  return 'unknown';
}
