'use strict';

// Compliance of a machine, computed from what its agent reports. Nothing is guessed: a check the agent could not
// read is "unknown" and is left out of the score; only confirmed results count.
const COMPLIANCE_GROUPS = [
  ['protection', 'Protection'],
  ['system', 'Système et mises à jour'],
  ['access', 'Accès et comptes']
];

// Systems where the agent can read each setting; elsewhere the check does not apply and is not shown.
const POSTURE_PLATFORMS = {secureBoot: ['win32', 'linux'], tpm: ['win32', 'linux'], pendingReboot: ['win32', 'linux'], autoLogon: ['win32', 'darwin'], guestEnabled: ['win32', 'darwin'], uacEnabled: ['win32'], rdpEnabled: ['win32'], smb1Enabled: ['win32'], cfaEnabled: ['win32'], usbStorageBlocked: ['win32'], sshRootLogin: ['linux']};

// End of security updates by Windows build, for Home/Pro and for Enterprise/Education (Microsoft lifecycle pages,
// read in December 2026). shortcut: fixed table, add each new release when Microsoft publishes its date.
/** @type {Array<[number, string, string, string]>} */
const WINDOWS_RELEASES = [
  [26200, 'Windows 11 25H2', '2027-10-12', '2028-10-10'],
  [26100, 'Windows 11 24H2', '2026-10-13', '2027-10-12'],
  [22631, 'Windows 11 23H2', '2025-11-11', '2026-11-10'],
  [22621, 'Windows 11 22H2', '2024-10-08', '2025-10-14'],
  [22000, 'Windows 11 21H2', '2023-10-10', '2024-10-08'],
  [19045, 'Windows 10 22H2', '2025-10-14', '2025-10-14'],
  [0, 'Windows 10 (ancienne version)', '2023-06-13', '2024-06-11']
];
function windowsSupport(caption, version) {
  const build = Number(String(version || '').split('.')[2]);
  if (!/windows/i.test(caption || '') || /server|ltsc|ltsb/i.test(caption) || !Number.isFinite(build)) return null;
  const release = WINDOWS_RELEASES.find(row => build >= row[0]);
  // A build newer than the table is a recent release or a preview: nothing to report.
  if (build > WINDOWS_RELEASES[0][0] + 99) return null;
  return {name: release[1], endsAt: Date.parse(/enterprise|entreprise|education|éducation/i.test(caption) ? release[3] : release[2])};
}

// Requirements differ by kind of machine: a lost laptop exposes its disk, a server is reached through RDP and nobody
// sits at its screen. The profile comes from the inventory (Windows Server, chassis, battery).
const COMPLIANCE_PROFILES = {
  server: {label: 'Serveur', weights: {diskEncryption: 2}, skip: ['screenLock', 'battery', 'rdp']},
  laptop: {label: 'Portable', weights: {diskEncryption: 5, screenLock: 2}, skip: []},
  desktop: {label: 'Poste fixe', weights: {}, skip: []}
};
function complianceProfile(inventory) {
  if (/server/i.test(inventory?.os || '')) return 'server';
  return inventory?.chassis === 'Portable' || inventory?.battery ? 'laptop' : 'desktop';
}

// context: {lastSeen} (ms) for the agent contact check, {vulnerabilities} (CERT-FR analysis of the installed software).
function evaluateCompliance(snapshot, now = Date.now(), context = {}) {
  const known = !!snapshot;
  const posture = snapshot?.posture || null;
  const inventory = snapshot?.inventory || null;
  const own = snapshot?.wolfguardAntivirus || null;
  const checks = [];
  const add = (id, group, label, weight, status, detail, advice = '', fix = null) => checks.push({id, group, label, weight, status, detail, advice, fix: fix && status !== 'pass' && status !== 'unknown' ? fix : null});
  const layer = (id, label, value, passText, failText, advice, weight = 3, fix = null) => {
    if (!known) return add(id, 'protection', label, weight, 'unknown', 'Aucun relevé récent.', 'Attends le prochain relevé du poste.');
    if (value === 'enabled') add(id, 'protection', label, weight, 'pass', passText);
    else if (value === 'disabled') add(id, 'protection', label, weight, 'fail', failText, advice, fix);
    else if (value === 'passive') add(id, 'protection', label, weight, 'warn', 'Géré par un antivirus tiers.', 'Vérifie que cet antivirus est à jour.');
    else add(id, 'protection', label, weight, 'unknown', 'Non confirmé par le poste.', 'Mets à jour l’agent ou attends le prochain relevé.');
  };
  layer('antivirus', 'Antivirus', snapshot?.antivirus, 'Un antivirus est actif.', 'Aucun antivirus actif.', 'Installe ou active l’antivirus.');
  layer('realtime', 'Protection en temps réel', snapshot?.realtime, 'La surveillance permanente est active.', 'La surveillance permanente est suspendue.', 'Réactive la surveillance.', 3, {action: 'av-resume', label: 'Réactiver', needs: 'av'});
  layer('signatures', 'Signatures à jour', snapshot?.signatures, 'Les signatures de menaces sont récentes.', 'Les signatures sont trop anciennes.', 'Lance une actualisation des signatures.', 2, {action: 'av-update', label: 'Actualiser', needs: 'av'});
  layer('firewall', 'Pare-feu', snapshot?.firewall, 'Le pare-feu est actif sur tous les profils.', 'Le pare-feu est désactivé.', 'Active le pare-feu ou applique la politique de protection.', 3, {action: 'enable-protection', label: 'Activer le pare-feu', needs: 'enforce'});
  if (snapshot?.platform === 'win32') {
    if (!own) add('engine', 'protection', 'Moteur WolfGuard', 2, 'unknown', known ? 'Agent trop ancien pour remonter le moteur.' : 'Aucun relevé récent.', 'Mets à jour l’agent.');
    else if (!own.installed) add('engine', 'protection', 'Moteur WolfGuard', 2, 'warn', 'Le moteur n’est pas installé.', 'Installe le moteur.', {action: 'av-install', label: 'Installer le moteur', needs: 'av'});
    else if (own.state === 'error') add('engine', 'protection', 'Moteur WolfGuard', 2, 'fail', 'Le moteur signale une erreur.', 'Consulte le journal de l’agent.');
    else if (!own.enabled) add('engine', 'protection', 'Moteur WolfGuard', 2, 'warn', 'La surveillance est suspendue.', 'Reprends la surveillance.', {action: 'av-resume', label: 'Reprendre', needs: 'av'});
    else add('engine', 'protection', 'Moteur WolfGuard', 2, 'pass', 'Le moteur est installé et surveille le poste.');
  }
  if (Number.isFinite(context.lastSeen) && context.lastSeen > 0) {
    const minutes = Math.max(0, Math.round((now - context.lastSeen) / 60000)), label = minutes < 60 ? minutes + ' min' : minutes < 2880 ? Math.round(minutes / 60) + ' h' : Math.round(minutes / 1440) + ' j';
    add('contact', 'protection', 'Agent joignable', 2, minutes <= 20 ? 'pass' : minutes <= 1440 ? 'warn' : 'fail', minutes <= 20 ? 'Dernier contact il y a ' + label + '.' : 'Aucun contact depuis ' + label + '.', minutes <= 20 ? '' : 'Vérifie que le poste est allumé et que l’agent tourne : un agent arrêté ne protège plus.');
  }
  if (snapshot?.platform === 'win32') {
    const mode = posture?.asrMode;
    if (!posture || mode === 'unknown' || !mode) add('asr', 'protection', 'Règles anti-ransomware Windows', 2, 'unknown', 'Windows Defender n’est pas l’antivirus actif, ou l’état n’est pas lisible.', 'Ces règles ne concernent que Defender.');
    else if (mode === 'block') add('asr', 'protection', 'Règles anti-ransomware Windows', 2, 'pass', 'Les règles de réduction de surface d’attaque bloquent.');
    else if (mode === 'audit') add('asr', 'protection', 'Règles anti-ransomware Windows', 2, 'warn', 'Les règles enregistrent sans bloquer (mode audit).');
    else add('asr', 'protection', 'Règles anti-ransomware Windows', 2, 'warn', 'Les règles anti-ransomware ne sont pas activées.');
  }
  if (known) {
    const threats = Number.isSafeInteger(snapshot.activeThreats) ? snapshot.activeThreats : 0;
    const detected = (own?.quarantine || []).filter(row => row.status === 'detected').length;
    if (threats > 0 || detected > 0) add('threats', 'protection', 'Menaces actives', 4, 'fail', (threats || detected) + ' menace(s) non traitée(s).', 'Ouvre le journal puis la quarantaine.');
    else add('threats', 'protection', 'Menaces actives', 4, 'pass', 'Aucune menace active signalée.');
  }

  const yes = (id, group, label, weight, field, {good, passText, failText, advice, bad = 'fail', fix = null}) => {
    if (snapshot?.platform && POSTURE_PLATFORMS[field] && !POSTURE_PLATFORMS[field].includes(snapshot.platform)) return;
    const value = posture?.[field];
    if (value === 'unknown' || !posture) return add(id, group, label, weight, 'unknown', 'Non remonté par ce poste.', 'L’agent doit avoir des droits suffisants ou être mis à jour.');
    add(id, group, label, weight, value === good ? 'pass' : bad, value === good ? passText : failText, value === good ? '' : advice, fix);
    if (bad === 'pass' && value !== good && fix) checks.at(-1).fix = fix; // compliant either way, the block stays one click away
  };
  yes('diskEncryption', 'system', 'Chiffrement du disque', 3, 'diskEncryption', {good: 'yes', passText: 'Le disque système est chiffré.', failText: 'Le disque système n’est pas chiffré.', advice: 'Active BitLocker, FileVault ou LUKS.', fix: {action: 'fix-bitlocker', label: 'Activer BitLocker', needs: 'remediation', warning: 'Le chiffrement démarre. La clé de récupération est enregistrée dans la fiche du poste.'}});
  yes('secureBoot', 'system', 'Démarrage sécurisé', 2, 'secureBoot', {good: 'yes', passText: 'Secure Boot est actif.', failText: 'Secure Boot est désactivé.', advice: 'Active Secure Boot dans le firmware.', bad: 'warn'});
  yes('tpm', 'system', 'Puce TPM', 1, 'tpm', {good: 'yes', passText: 'Une puce TPM est active.', failText: 'Aucune puce TPM active.', advice: 'Active le TPM dans le firmware.', bad: 'warn'});
  yes('autoUpdates', 'system', 'Mises à jour automatiques', 2, 'autoUpdates', {good: 'yes', passText: 'Les mises à jour automatiques sont actives.', failText: 'Les mises à jour automatiques sont désactivées.', advice: 'Réactive les mises à jour automatiques.', bad: 'warn'});
  yes('pendingReboot', 'system', 'Redémarrage en attente', 1, 'pendingReboot', {good: 'no', passText: 'Aucun redémarrage en attente.', failText: 'Un redémarrage est en attente.', advice: 'Redémarre le poste pour finir les mises à jour.', bad: 'warn'});
  if (!posture || !posture.lastUpdateAt) add('updates', 'system', 'Dernière mise à jour installée', 3, 'unknown', 'Date non remontée.', 'L’agent n’a pas pu lire l’historique des mises à jour.');
  else {
    const days = Math.floor((now - posture.lastUpdateAt) / 86400000);
    add('updates', 'system', 'Dernière mise à jour installée', 3, days <= 45 ? 'pass' : days <= 90 ? 'warn' : 'fail', 'Il y a ' + Math.max(0, days) + ' jour' + (days > 1 ? 's' : '') + '.', days <= 45 ? '' : 'Installe les mises à jour du système.');
  }
  if (inventory?.bootTime && Number.isFinite(Date.parse(inventory.bootTime))) {
    const days = Math.floor((now - Date.parse(inventory.bootTime)) / 86400000);
    add('uptime', 'system', 'Dernier redémarrage', 1, days <= 30 ? 'pass' : 'warn', days < 1 ? 'Redémarré aujourd’hui.' : 'Il y a ' + days + ' jour' + (days > 1 ? 's' : '') + '.', days <= 30 ? '' : 'Redémarre le poste régulièrement.');
  }
  const vulnerabilities = context.vulnerabilities;
  if (vulnerabilities && vulnerabilities.available && Array.isArray(vulnerabilities.findings)) {
    const matching = vulnerabilities.findings.filter(item => item.applicability === 'version-in-range').length;
    add('vulns', 'system', 'Logiciels vulnérables (CERT-FR)', 3, matching === 0 ? 'pass' : matching <= 2 ? 'warn' : 'fail', matching === 0 ? 'Aucun avis ne correspond aux versions installées.' : matching + ' avis correspondent aux versions installées.', matching === 0 ? '' : 'Mets à jour les logiciels concernés.');
  } else {
    const [detail, advice] = ({
      'no-software': ['La liste des logiciels n’est pas encore arrivée.', 'L’agent l’envoie de lui-même ; l’analyse suit.'],
      failed: ['L’analyse n’a pas abouti.', 'Nouvel essai automatique dans quelques minutes.']
    })[vulnerabilities?.reason] || ['Analyse en cours…', 'Le résultat s’affiche ici dès qu’elle est terminée.'];
    add('vulns', 'system', 'Logiciels vulnérables (CERT-FR)', 3, 'unknown', detail, advice);
  }
  const support = windowsSupport(inventory?.os, inventory?.osVersion);
  if (support) {
    const days = Math.floor((support.endsAt - now) / 86400000), end = new Date(support.endsAt).toLocaleDateString('fr-FR');
    add('osSupport', 'system', 'Support de Windows', 3, days < 0 ? 'fail' : days < 90 ? 'warn' : 'pass', support.name + (days < 0 ? ' : plus de correctifs de sécurité depuis le ' + end + '.' : ' : correctifs jusqu’au ' + end + '.'), days < 90 ? 'Installe la version suivante de Windows (Paramètres > Windows Update).' : '');
  }
  // A disk Windows calls unhealthy, or one that used 90 % of its rated endurance (SMART wear).
  const failing = (inventory?.physicalDisks || []).filter(disk => (disk.health && !/^(healthy|ok)$/i.test(disk.health)) || disk.wear >= 90);
  if ((inventory?.physicalDisks || []).some(disk => disk.health)) add('diskHealth', 'system', 'Santé des disques', 3, failing.length ? 'fail' : 'pass', failing.length ? failing.map(disk => disk.name + ' : ' + (disk.wear >= 90 ? 'usure ' + disk.wear + ' %' : disk.health)).join(', ') : 'Windows ne signale aucun disque défaillant.', failing.length ? 'Sauvegarde ce poste puis remplace le disque.' : '');
  const battery = inventory?.battery?.health;
  if (battery >= 0) add('battery', 'system', 'Usure de la batterie', 1, battery >= 60 ? 'pass' : 'warn', 'Capacité : ' + battery + ' % de l’origine.', battery >= 60 ? '' : 'Prévois le remplacement de la batterie : l’autonomie a fortement baissé.');
  const drives = (inventory?.drives || []).filter(row => row.size > 0);
  if (drives.length) {
    const worst = drives.reduce((a, b) => (b.free / b.size < a.free / a.size ? b : a));
    const ratio = worst.free / worst.size;
    add('diskSpace', 'system', 'Espace disque libre', 1, ratio >= 0.1 ? 'pass' : ratio >= 0.05 ? 'warn' : 'fail', Math.round(ratio * 100) + ' % libre sur ' + worst.name + '.', ratio >= 0.1 ? '' : 'Libère de l’espace sur ce disque.');
  }

  yes('uac', 'access', 'Contrôle de compte utilisateur (UAC)', 2, 'uacEnabled', {good: 'yes', passText: 'L’UAC est actif.', failText: 'L’UAC est désactivé.', advice: 'Réactive l’UAC.'});
  yes('rdp', 'access', 'Bureau à distance Windows (RDP)', 2, 'rdpEnabled', {good: 'no', passText: 'Le RDP est désactivé.', failText: 'Le RDP est activé.', advice: 'Désactive le RDP s’il n’est pas indispensable.', bad: 'warn', fix: {action: 'fix-rdp', label: 'Désactiver le RDP', needs: 'remediation', warning: 'Les connexions RDP vers ce poste seront refusées.'}});
  yes('autoLogon', 'access', 'Ouverture de session automatique', 2, 'autoLogon', {good: 'no', passText: 'Aucune ouverture de session automatique.', failText: 'Une session s’ouvre sans mot de passe.', advice: 'Désactive l’ouverture automatique de session.', fix: {action: 'fix-autologon', label: 'Désactiver', needs: 'remediation', warning: 'Le poste demandera un mot de passe au démarrage.'}});
  yes('guest', 'access', 'Compte invité', 1, 'guestEnabled', {good: 'no', passText: 'Le compte invité est désactivé.', failText: 'Le compte invité est activé.', advice: 'Désactive le compte invité.', bad: 'warn', fix: {action: 'fix-guest', label: 'Désactiver', needs: 'remediation'}});
  yes('cfa', 'protection', 'Dossiers protégés (Defender)', 1, 'cfaEnabled', {good: 'yes', passText: 'Seuls les logiciels reconnus peuvent modifier les documents.', failText: 'Un rançongiciel peut chiffrer Documents, Images et Bureau.', advice: 'Active l’accès contrôlé aux dossiers de Windows Defender.', bad: 'warn', fix: {action: 'fix-cfa-on', label: 'Activer', needs: 'remediation', warning: 'Un logiciel ancien peut être bloqué en enregistrant dans Documents : il s’autorise depuis Sécurité Windows.'}});
  // Reported by recent agents only: nothing is shown for the others.
  if (['yes', 'no'].includes(posture?.lsassProtected)) yes('lsass', 'access', 'Protection de LSASS', 1, 'lsassProtected', {good: 'yes', passText: 'Les mots de passe en mémoire sont protégés.', failText: 'Un programme administrateur peut lire les mots de passe en mémoire.', advice: 'Active la protection LSASS (Windows 11 22H2 ou plus récent).', bad: 'warn', fix: {action: 'harden-on:lsass', label: 'Protéger', needs: 'enforce', warning: 'Un vieux lecteur de carte ou logiciel de connexion peut cesser de marcher. Effet au redémarrage.'}});
  if (['yes', 'no'].includes(posture?.llmnrDisabled)) yes('llmnr', 'access', 'LLMNR et NetBIOS', 1, 'llmnrDisabled', {good: 'yes', passText: 'LLMNR est coupé.', failText: 'LLMNR peut servir à voler des identifiants sur le réseau local.', advice: 'Coupe LLMNR et NetBIOS.', bad: 'warn', fix: {action: 'harden-on:llmnr', label: 'Couper', needs: 'enforce', warning: 'Un vieil appareil trouvé par son nom peut devenir introuvable. Effet au redémarrage.'}});
  if (posture?.networkIsolated === 'yes') add('isolated', 'protection', 'Poste isolé du réseau', 0, 'fail', 'Seul WolfGuard reste joignable depuis ce poste.', 'Remets-le sur le réseau une fois l’incident réglé.', {action: 'net-release', label: 'Remettre en réseau', needs: 'enforce', warning: 'Le pare-feu d’avant sera remis.'});
  // A choice, not a fault: weight 0, so it never lowers the score.
  yes('usb', 'access', 'Clés et disques USB', 0, 'usbStorageBlocked', {good: 'yes', passText: 'Les clés et disques USB sont refusés.', failText: 'Les clés et disques USB sont autorisés.', advice: 'Bloque-les si ce poste ne doit pas en recevoir.', bad: 'pass', fix: {action: 'fix-usb-block', label: 'Bloquer les clés USB', needs: 'remediation', warning: 'Les clés et disques USB seront refusés dès leur prochain branchement. Clavier et souris restent utilisables.'}});
  yes('smb1', 'access', 'Protocole SMBv1', 2, 'smb1Enabled', {good: 'no', passText: 'SMBv1 est désactivé.', failText: 'SMBv1, protocole obsolète, est activé.', advice: 'Désactive SMBv1.', fix: {action: 'fix-smb1', label: 'Désactiver SMBv1', needs: 'remediation', warning: 'Les très anciens appareils qui utilisent SMBv1 ne pourront plus se connecter.'}});
  yes('sshRoot', 'access', 'Connexion SSH en root', 2, 'sshRootLogin', {good: 'no', passText: 'Le root ne peut pas se connecter en SSH.', failText: 'Le root peut se connecter en SSH.', advice: 'Mets PermitRootLogin à no.'});
  if (!posture || posture.localAdmins < 0) add('admins', 'access', 'Administrateurs locaux', 1, 'unknown', 'Non remonté par ce poste.');
  else add('admins', 'access', 'Administrateurs locaux', 1, posture.localAdmins <= 3 ? 'pass' : 'warn', posture.localAdmins + ' compte(s) administrateur.', posture.localAdmins <= 3 ? '' : 'Réduis le nombre d’administrateurs locaux.');
  if (posture && posture.screenLockSeconds > 0) add('screenLock', 'access', 'Verrouillage automatique', 1, posture.screenLockSeconds <= 900 ? 'pass' : 'warn', 'Après ' + Math.round(posture.screenLockSeconds / 60) + ' min.', posture.screenLockSeconds <= 900 ? '' : 'Réduis le délai à 15 minutes.');

  const profile = complianceProfile(inventory), rules = COMPLIANCE_PROFILES[profile];
  for (let i = checks.length - 1; i >= 0; i--) {
    if (rules.skip.includes(checks[i].id)) checks.splice(i, 1);
    else if (rules.weights[checks[i].id]) checks[i].weight = rules.weights[checks[i].id];
  }
  const counted = checks.filter(check => check.status !== 'unknown');
  const total = counted.reduce((sum, check) => sum + check.weight, 0);
  const earned = counted.reduce((sum, check) => sum + check.weight * (check.status === 'pass' ? 1 : check.status === 'warn' ? 0.5 : 0), 0);
  const score = total ? Math.round((earned / total) * 100) : null;
  return {
    profile,
    profileLabel: rules.label,
    score,
    grade: score === null ? 'unknown' : score >= 85 ? 'good' : score >= 60 ? 'fair' : 'poor',
    checked: counted.length,
    total: checks.length,
    counts: {pass: checks.filter(c => c.status === 'pass').length, warn: checks.filter(c => c.status === 'warn').length, fail: checks.filter(c => c.status === 'fail').length, unknown: checks.length - counted.length},
    checks
  };
}
