'use strict';

// Compliance of a machine, computed from what its agent reports. Nothing is guessed: a check the agent could not
// read is "unknown" and is left out of the score; only confirmed results count.
const COMPLIANCE_GROUPS = [
  ['protection', 'Protection'],
  ['system', 'Système et mises à jour'],
  ['access', 'Accès et comptes'],
  ['network', 'Réseau']
];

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
  layer('antivirus', 'Antivirus', snapshot?.antivirus, 'Un antivirus est actif.', 'Aucun antivirus actif.', 'Installe ou active l’antivirus depuis l’onglet Protection.');
  layer('realtime', 'Protection en temps réel', snapshot?.realtime, 'La surveillance permanente est active.', 'La surveillance permanente est suspendue.', 'Réactive la surveillance depuis l’onglet Protection.', 3, {action: 'av-resume', label: 'Réactiver', needs: 'av'});
  layer('signatures', 'Signatures à jour', snapshot?.signatures, 'Les signatures de menaces sont récentes.', 'Les signatures sont trop anciennes.', 'Lance une actualisation des signatures.', 2, {action: 'av-update', label: 'Actualiser', needs: 'av'});
  layer('firewall', 'Pare-feu', snapshot?.firewall, 'Le pare-feu est actif sur tous les profils.', 'Le pare-feu est désactivé.', 'Active le pare-feu ou applique la politique de protection.', 3, {action: 'enable-protection', label: 'Activer le pare-feu', needs: 'enforce'});
  if (snapshot?.platform === 'win32') {
    if (!own) add('engine', 'protection', 'Moteur WolfGuard', 2, 'unknown', known ? 'Agent trop ancien pour remonter le moteur.' : 'Aucun relevé récent.', 'Mets à jour l’agent.');
    else if (!own.installed) add('engine', 'protection', 'Moteur WolfGuard', 2, 'warn', 'Le moteur n’est pas installé.', 'Installe le moteur depuis l’onglet Protection.', {action: 'av-install', label: 'Installer le moteur', needs: 'av'});
    else if (own.state === 'error') add('engine', 'protection', 'Moteur WolfGuard', 2, 'fail', 'Le moteur signale une erreur.', 'Consulte le journal de l’agent.');
    else if (!own.enabled) add('engine', 'protection', 'Moteur WolfGuard', 2, 'warn', 'La surveillance est suspendue.', 'Reprends la surveillance depuis l’onglet Protection.', {action: 'av-resume', label: 'Reprendre', needs: 'av'});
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
    else if (mode === 'audit') add('asr', 'protection', 'Règles anti-ransomware Windows', 2, 'warn', 'Les règles enregistrent sans bloquer (mode audit).', 'Passe en blocage après quelques jours sans faux positif.', {action: 'fix-asr-block', label: 'Passer en blocage', needs: 'remediation', warning: 'Des macros ou scripts légitimes peuvent être bloqués.'});
    else add('asr', 'protection', 'Règles anti-ransomware Windows', 2, 'warn', 'Les règles anti-ransomware ne sont pas activées.', 'Commence par le mode audit.', {action: 'fix-asr-audit', label: 'Activer en audit', needs: 'remediation'});
  }
  if (known) {
    const threats = Number.isSafeInteger(snapshot.activeThreats) ? snapshot.activeThreats : 0;
    const detected = (own?.quarantine || []).filter(row => row.status === 'detected').length;
    if (threats > 0 || detected > 0) add('threats', 'protection', 'Menaces actives', 4, 'fail', (threats || detected) + ' menace(s) non traitée(s).', 'Ouvre le journal puis la quarantaine.');
    else add('threats', 'protection', 'Menaces actives', 4, 'pass', 'Aucune menace active signalée.');
  }

  const yes = (id, group, label, weight, field, {good, passText, failText, advice, bad = 'fail', fix = null}) => {
    const value = posture?.[field];
    if (value === 'unknown' || !posture) return add(id, group, label, weight, 'unknown', 'Non remonté par ce poste.', 'L’agent doit avoir des droits suffisants ou être mis à jour.');
    add(id, group, label, weight, value === good ? 'pass' : bad, value === good ? passText : failText, value === good ? '' : advice, fix);
  };
  yes('diskEncryption', 'system', 'Chiffrement du disque', 3, 'diskEncryption', {good: 'yes', passText: 'Le disque système est chiffré.', failText: 'Le disque système n’est pas chiffré.', advice: 'Active BitLocker, FileVault ou LUKS.'});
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
    add('vulns', 'system', 'Logiciels vulnérables (CERT-FR)', 3, matching === 0 ? 'pass' : matching <= 2 ? 'warn' : 'fail', matching === 0 ? 'Aucun avis ne correspond aux versions installées.' : matching + ' avis correspondent aux versions installées.', matching === 0 ? '' : 'Mets à jour les logiciels listés dans l’onglet Vulnérabilités.');
  } else add('vulns', 'system', 'Logiciels vulnérables (CERT-FR)', 3, 'unknown', 'Analyse non disponible : inventaire absent ou pas encore consulté.', 'Ouvre l’onglet Vulnérabilités pour lancer l’analyse.');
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
  yes('smb1', 'access', 'Protocole SMBv1', 2, 'smb1Enabled', {good: 'no', passText: 'SMBv1 est désactivé.', failText: 'SMBv1, protocole obsolète, est activé.', advice: 'Désactive SMBv1.', fix: {action: 'fix-smb1', label: 'Désactiver SMBv1', needs: 'remediation', warning: 'Les très anciens appareils qui utilisent SMBv1 ne pourront plus se connecter.'}});
  yes('sshRoot', 'access', 'Connexion SSH en root', 2, 'sshRootLogin', {good: 'no', passText: 'Le root ne peut pas se connecter en SSH.', failText: 'Le root peut se connecter en SSH.', advice: 'Mets PermitRootLogin à no.'});
  if (!posture || posture.localAdmins < 0) add('admins', 'access', 'Administrateurs locaux', 1, 'unknown', 'Non remonté par ce poste.');
  else add('admins', 'access', 'Administrateurs locaux', 1, posture.localAdmins <= 3 ? 'pass' : 'warn', posture.localAdmins + ' compte(s) administrateur.', posture.localAdmins <= 3 ? '' : 'Réduis le nombre d’administrateurs locaux.');
  if (posture && posture.screenLockSeconds > 0) add('screenLock', 'access', 'Verrouillage automatique', 1, posture.screenLockSeconds <= 900 ? 'pass' : 'warn', 'Après ' + Math.round(posture.screenLockSeconds / 60) + ' min.', posture.screenLockSeconds <= 900 ? '' : 'Réduis le délai à 15 minutes.');

  if (!posture || posture.listeningPorts < 0) add('ports', 'network', 'Ports en écoute', 1, 'unknown', 'Non remonté par ce poste.');
  else add('ports', 'network', 'Ports en écoute', 1, posture.listeningPorts <= 60 ? 'pass' : 'warn', posture.listeningPorts + ' port(s) TCP en écoute.', posture.listeningPorts <= 60 ? '' : 'Vérifie les services exposés.');

  const counted = checks.filter(check => check.status !== 'unknown');
  const total = counted.reduce((sum, check) => sum + check.weight, 0);
  const earned = counted.reduce((sum, check) => sum + check.weight * (check.status === 'pass' ? 1 : check.status === 'warn' ? 0.5 : 0), 0);
  const score = total ? Math.round((earned / total) * 100) : null;
  return {
    score,
    grade: score === null ? 'unknown' : score >= 85 ? 'good' : score >= 60 ? 'fair' : 'poor',
    checked: counted.length,
    total: checks.length,
    counts: {pass: checks.filter(c => c.status === 'pass').length, warn: checks.filter(c => c.status === 'warn').length, fail: checks.filter(c => c.status === 'fail').length, unknown: checks.length - counted.length},
    checks
  };
}
