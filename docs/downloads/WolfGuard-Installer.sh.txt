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
# Administrator rights: the protection component runs with them (protections, fixes), limited to fixed, allow-listed actions.
# Remote sessions (desktop, terminal, files) stay in the user session and ask for consent on the poste.
case "$(uname -s)" in
  Linux) agent_dir="${XDG_CONFIG_HOME:-$HOME/.config}/WolfGuardAgent" ;;
  Darwin) agent_dir="$HOME/Library/Application Support/WolfGuardAgent" ;;
esac
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
  echo "Droits administrateur : installation du composant de protection (sudo peut demander ton mot de passe)…"
  if sudo sh "$stage/app/Start-Agent.sh" --install-protection "$agent_dir" "$(id -u)"; then
    echo "Composant de protection installé : l'agent peut vérifier et corriger les protections du système."
  else
    echo "Composant de protection non installé. Pour le faire plus tard : sudo sh Start-Agent.sh --install-protection '$agent_dir' $(id -u)"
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
