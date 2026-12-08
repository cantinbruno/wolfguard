// Remote maintenance on Linux and macOS: the same lists and actions as on Windows, read from the system tools.
// Every command and argument is fixed here; the only variable parts (service name, PID) were validated by
// endpointTool() on the server and again below. Rows use the Windows column names so the page shows them alike.
const SERVICE = /^[A-Za-z0-9_.-]{1,80}$/;
const lines = text => String(text || '').split('\n').map(line => line.trim()).filter(Boolean);
const tryRun = async (run, file, args, options) => { try { return await run(file, args, options); } catch (error) { if (error?.code === 'ENOENT') return null; throw error; } };

async function services(platform, run, signal) {
  if (platform === 'darwin') {
    // launchctl list: PID, last exit status, label.
    return lines(await run('/bin/launchctl', ['list'], { signal, timeout: 30000 })).slice(1).map(line => line.split(/\s+/)).filter(cells => cells.length >= 3).map(([pid, , label]) => ({ name: SERVICE.test(label) ? label : '', label, state: pid !== '-' ? 'Running' : 'Stopped', start: '' }));
  }
  const units = lines(await run('systemctl', ['list-units', '--type=service', '--all', '--no-legend', '--plain', '--no-pager'], { signal, timeout: 30000 }));
  const enabled = new Map(lines(await run('systemctl', ['list-unit-files', '--type=service', '--no-legend', '--plain', '--no-pager'], { signal, timeout: 30000 }).catch(() => '')).map(line => line.split(/\s+/)).map(([unit, state]) => [unit, state]));
  return units.map(line => line.split(/\s+/)).map(([unit, , active, sub]) => {
    const name = unit.replace(/\.service$/, '');
    return { name: SERVICE.test(name) ? name : '', label: name, state: sub === 'running' ? 'Running' : active === 'activating' ? 'Start Pending' : 'Stopped', start: { enabled: 'Auto', disabled: 'Manual', masked: 'Disabled', static: 'Manual' }[enabled.get(unit)] || '' };
  });
}

async function processes(run, signal) {
  // rss in kilobytes, cputime as [[dd-]hh:]mm:ss; the agent's own process is marked so it is never offered to stop.
  return lines(await run('ps', ['-axo', 'pid=,rss=,time=,comm='], { signal, timeout: 30000 })).map(line => /^(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/.exec(line)).filter(Boolean).map(([, pid, rss, time, command]) => {
    const [days, clock] = time.includes('-') ? time.split('-') : [0, time];
    const seconds = Number(days) * 86400 + clock.split(':').map(Number).reduce((total, part) => total * 60 + (part || 0), 0);
    return { pid: Number(pid), name: command.split('/').pop().slice(0, 120), memory: Number(rss) * 1024, cpu: Math.round(seconds) };
  }).filter(row => row.pid > 1).sort((a, b) => b.memory - a.memory).slice(0, 300);
}

async function events(platform, run, signal) {
  if (platform === 'darwin') {
    const output = await run('/usr/bin/log', ['show', '--last', '1h', '--style', 'compact', '--predicate', 'messageType == error OR messageType == fault'], { signal, timeout: 60000, maxBytes: 4 * 1024 * 1024 });
    return lines(output).slice(1).slice(-200).reverse().map(line => /^(\S+ \S+)\s+(\w+)\s+(\S+)\[\d+[^\]]*\]\s*(.*)$/.exec(line) || [, '', 'E', 'système', line]).map(([, at, level, source, message]) => ({ at, level: /Fa|E/.test(level) ? 'Erreur' : 'Avertissement', source, message }));
  }
  const output = await run('journalctl', ['-p', 'warning', '-n', '200', '-o', 'json', '--no-pager', '-r'], { signal, timeout: 60000, maxBytes: 4 * 1024 * 1024 });
  return lines(output).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } }).map(entry => ({
    at: new Date(Number(entry.__REALTIME_TIMESTAMP) / 1000).toISOString().replace('T', ' ').slice(0, 19),
    level: Number(entry.PRIORITY) <= 3 ? 'Erreur' : 'Avertissement',
    source: String(entry.SYSLOG_IDENTIFIER || entry._COMM || ''),
    message: String(Array.isArray(entry.MESSAGE) ? '' : entry.MESSAGE || '')
  }));
}

async function updates(platform, run, signal) {
  if (platform === 'darwin') {
    const output = await run('/usr/sbin/softwareupdate', ['-l'], { signal, timeout: 300000 });
    return lines(output).filter(line => line.startsWith('Title:')).map(line => ({ name: /Title: ([^,]+)/.exec(line)?.[1] || line, version: '', available: /Version: ([^,]+)/.exec(line)?.[1] || '', source: 'macOS' }));
  }
  const apt = await tryRun(run, 'apt', ['list', '--upgradable'], { signal, timeout: 120000 });
  if (apt !== null) return lines(apt).filter(line => line.includes('[upgradable from')).map(line => /^([^/]+)\/\S+\s+(\S+)\s+\S+\s+\[upgradable from: ([^\]]+)\]/.exec(line)).filter(Boolean).map(([, name, available, version]) => ({ name, version, available, source: 'apt' }));
  // dnf check-update exits with 100 when updates exist: its output is still the list.
  const dnf = await run('dnf', ['-q', 'check-update'], { signal, timeout: 120000 }).catch(error => (error?.code === 100 ? error.stdout : null));
  if (dnf === null) return [];
  return lines(dnf).map(line => line.split(/\s+/)).filter(cells => cells.length === 3 && cells[0].includes('.')).map(([name, available, repo]) => ({ name, version: '', available, source: repo }));
}

async function admins(platform, run, signal) {
  if (platform === 'darwin') {
    const output = await run('/usr/bin/dscl', ['.', '-read', '/Groups/admin', 'GroupMembership'], { signal, timeout: 30000 });
    return String(output).replace(/^GroupMembership:/, '').trim().split(/\s+/).filter(Boolean).map(name => ({ name, kind: 'Utilisateur', source: 'admin' }));
  }
  const rows = [];
  for (const group of ['sudo', 'wheel', 'admin']) {
    const line = await run('getent', ['group', group], { signal, timeout: 10000 }).catch(() => '');
    for (const name of String(line).trim().split(':')[3]?.split(',').filter(Boolean) || []) rows.push({ name, kind: 'Utilisateur', source: group });
  }
  return rows;
}

async function service(verb, name, platform, run, signal) {
  if (!SERVICE.test(name)) throw Object.assign(new Error('BAD_NAME'), { detail: 'Nom de service invalide.' });
  if (platform === 'darwin') {
    const target = 'system/' + name;
    if (verb === 'stop') await run('/bin/launchctl', ['kill', 'TERM', target], { signal, timeout: 30000 });
    else await run('/bin/launchctl', ['kickstart', ...(verb === 'restart' ? ['-k'] : []), target], { signal, timeout: 30000 });
  } else await run('systemctl', [verb, name + '.service'], { signal, timeout: 60000 });
}

const DONE = { 'tool-services': 'Services lus.', 'tool-processes': 'Processus lus.', 'tool-events': 'Journal système lu.', 'tool-updates': 'Mises à jour recherchées.', 'tool-admins': 'Administrateurs lus.', 'svc-start': 'Service démarré.', 'svc-stop': 'Service arrêté.', 'svc-restart': 'Service redémarré.', 'proc-kill': 'Processus arrêté.' };
export const POSIX_TOOLS = Object.keys(DONE);

export async function runPosixTool(tool, { platform, run, signal, kill = process.kill.bind(process), self = [process.pid, process.ppid], root = process.getuid?.() === 0 }) {
  if (!POSIX_TOOLS.includes(tool.name)) return { ok: false, code: 'UNSUPPORTED', message: 'Cette action est propre à Windows.' };
  const changes = !tool.name.startsWith('tool-');
  if (changes && !root) return { ok: false, code: 'ADMIN_REQUIRED', message: 'Droits administrateur requis : installe le composant de protection système de l’agent.' };
  try {
    let rows = [];
    if (tool.name === 'tool-services') rows = await services(platform, run, signal);
    else if (tool.name === 'tool-processes') rows = await processes(run, signal);
    else if (tool.name === 'tool-events') rows = await events(platform, run, signal);
    else if (tool.name === 'tool-updates') rows = await updates(platform, run, signal);
    else if (tool.name === 'tool-admins') rows = await admins(platform, run, signal);
    else if (tool.name === 'proc-kill') {
      const pid = Number(tool.arg);
      if (!Number.isSafeInteger(pid) || pid <= 1 || self.includes(pid)) return { ok: false, code: 'PROTECTED_PROCESS', message: 'Ce processus fait tourner le système ou l’agent : il n’est pas arrêté.' };
      kill(pid, 'SIGTERM');
    } else await service(tool.name.slice(4), tool.arg, platform, run, signal);
    return { ok: true, code: 'DONE', message: DONE[tool.name], rows };
  } catch (error) {
    return { ok: false, code: 'ACTION_FAILED', message: error?.detail || 'Échec : ' + String(error?.stderr || error?.message || 'commande refusée').trim().slice(0, 200) };
  }
}
