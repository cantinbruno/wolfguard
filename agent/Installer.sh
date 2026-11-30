#!/bin/sh
# WolfGuard agent: one-command installer for Linux and macOS.
#   curl -fsSL https://wolfguard.wavetools.fr/downloads/WolfGuard-Installer.sh.txt | sh
# No code to type: the poste asks to join and you approve it in WolfGuard > Sécurité > Agents.
set -eu
umask 077
SITE="${WOLFGUARD_SITE:-https://wolfguard.wavetools.fr}"
case "$(uname -s)" in
  Linux) FILE=WolfGuard-Agent-Linux.zip ;;
  Darwin) FILE=WolfGuard-Agent-macOS.zip ;;
  *) echo "Système non pris en charge : utilise l'installateur Windows." >&2; exit 1 ;;
esac
for tool in curl unzip; do
  command -v "$tool" >/dev/null 2>&1 || { echo "Installe d'abord « $tool » (par exemple : sudo apt install $tool)." >&2; exit 1; }
done
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT HUP INT TERM
echo "Téléchargement de l'agent WolfGuard…"
curl --fail --silent --show-error --location --proto '=https' "$SITE/downloads/$FILE" -o "$stage/agent.zip"
expected=$(curl --fail --silent --show-error --location --proto '=https' "$SITE/downloads/agent-integrity.json" | tr -d '\n' | sed -n 's/.*"'"$FILE"'": *"\([a-f0-9]\{64\}\)".*/\1/p')
[ -n "$expected" ] || { echo "Empreinte de référence introuvable : installation annulée." >&2; exit 1; }
if command -v sha256sum >/dev/null 2>&1; then
  actual=$(sha256sum "$stage/agent.zip" | cut -d ' ' -f1)
else
  actual=$(shasum -a 256 "$stage/agent.zip" | cut -d ' ' -f1)
fi
[ "$actual" = "$expected" ] || { echo "Empreinte incorrecte : installation annulée." >&2; exit 1; }
unzip -q "$stage/agent.zip" -d "$stage/app"
# The launcher sends the join request, waits for your approval, then installs the background service.
sh "$stage/app/Start-Agent.sh" "$@"
# A server with no screen cannot show the consent prompt of a remote session. Its administrator (you, running this
# installer) allows Terminal and Files sessions in advance; the desktop is never covered, and a poste that can show a
# prompt keeps asking. Remove the file to forbid it again.
case "$(uname -s)" in
  Linux) remote_dir="${XDG_CONFIG_HOME:-$HOME/.config}/WolfGuardAgent" ;;
  Darwin) remote_dir="$HOME/Library/Application Support/WolfGuardAgent" ;;
esac
if [ "${WOLFGUARD_NO_UNATTENDED:-0}" != "1" ] && [ "$(uname -s)" = "Linux" ] && [ -d "$remote_dir" ] \
   && ! command -v zenity >/dev/null 2>&1 && ! command -v kdialog >/dev/null 2>&1 && ! command -v xmessage >/dev/null 2>&1; then
  printf '{"version":1,"modes":["terminal","files"]}\n' > "$remote_dir/unattended-remote.json"
  chmod 600 "$remote_dir/unattended-remote.json"
  echo "Serveur sans écran : la prise en main Terminal et Fichiers est autorisée sans fenêtre de confirmation. Pour l'interdire : rm '$remote_dir/unattended-remote.json'"
fi
# Antivirus for Debian and Ubuntu servers: ClamAV with its update service, and on-access protection of /home.
# Everything is idempotent; the previous clamd.conf is saved next to the original.
install_antivirus() {
  if ! command -v apt-get >/dev/null 2>&1; then
    echo "Antivirus : installe ClamAV avec le gestionnaire de paquets de ce système (l'installation automatique couvre Debian et Ubuntu)."
    return 0
  fi
  echo "Antivirus : installation de ClamAV et de sa protection à l'accès (quelques minutes)…"
  sudo sh -s <<'ANTIVIRUS'
set -eu
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq clamav clamav-daemon clamav-freshclam
systemctl stop clamav-freshclam.service 2>/dev/null || true
freshclam --quiet || echo "Première mise à jour des signatures impossible pour le moment : elle sera refaite automatiquement."
systemctl enable --now clamav-freshclam.service
systemctl enable --now clamav-daemon.service
# Wait until the daemon answers, so the first report already sees the fresh signatures.
i=0
while [ "$i" -lt 30 ]; do systemctl is-active --quiet clamav-daemon.service && break; i=$((i+1)); sleep 2; done
conf=/etc/clamav/clamd.conf
if [ -x /usr/sbin/clamonacc ] && [ -f "$conf" ] && ! grep -q 'WolfGuard on-access' "$conf"; then
  cp -p "$conf" "$conf.wolfguard.bak"
  {
    echo ''
    echo '# WolfGuard on-access protection'
    echo 'OnAccessPrevention yes'
    echo 'OnAccessIncludePath /home'
    echo 'OnAccessExcludeUname clamav'
  } >> "$conf"
  cat > /etc/systemd/system/clamav-clamonacc.service <<'UNIT'
[Unit]
Description=ClamAV On-Access Scanner (WolfGuard)
Requires=clamav-daemon.service
After=clamav-daemon.service network.target

[Service]
Type=simple
ExecStart=/usr/sbin/clamonacc -F --fdpass --log=/var/log/clamav/clamonacc.log
Restart=on-failure

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl restart clamav-daemon.service
  systemctl enable --now clamav-clamonacc.service || echo "La protection à l'accès n'a pas pu démarrer (noyau sans fanotify ?). L'antivirus reste actif pour les analyses."
fi
ANTIVIRUS
}
# Administrator rights: the protection component runs with them (protections, fixes), limited to fixed, allow-listed actions.
# Remote sessions (desktop, terminal, files) stay in the user session and ask for consent on the poste.
case "$(uname -s)" in
  Linux) agent_dir="${XDG_CONFIG_HOME:-$HOME/.config}/WolfGuardAgent" ;;
  Darwin) agent_dir="$HOME/Library/Application Support/WolfGuardAgent" ;;
esac
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
  echo "Droits administrateur : installation du composant de protection (sudo peut demander ton mot de passe)…"
  if sudo -v; then
    if sudo sh "$stage/app/Start-Agent.sh" --install-protection "$agent_dir" "$(id -u)"; then
      echo "Composant de protection installé : l'agent peut vérifier et corriger les protections du système."
    else
      echo "Composant de protection non installé. Pour le faire plus tard : sudo sh Start-Agent.sh --install-protection '$agent_dir' $(id -u)"
    fi
    [ "$(uname -s)" = "Linux" ] && install_antivirus || true
  else
    echo "sudo indisponible : composant de protection et antivirus non installés."
  fi
fi
# Keep the agent running after a reboot even without an open session (Linux, user service).
if [ "$(uname -s)" = "Linux" ] && command -v loginctl >/dev/null 2>&1; then
  if loginctl enable-linger "$(id -un)" 2>/dev/null || sudo -n loginctl enable-linger "$(id -un)" 2>/dev/null; then
    echo "Démarrage automatique au redémarrage activé."
  else
    echo "Pour démarrer l'agent après un redémarrage sans session ouverte, exécute : sudo loginctl enable-linger $(id -un)"
  fi
fi
echo "Terminé. Le poste est visible dans WolfGuard > Sécurité > Agents."
