#!/bin/bash
set -euo pipefail

REPO="${1:?usage: runner.sh <owner/repo> [ssh host]}"
HOST="${2:-homebox}"
VERSION="$(gh api repos/actions/runner/releases/latest --jq .tag_name)"

{
  gh api -X POST "repos/$REPO/actions/runners/registration-token" --jq .token
  cat <<'REMOTE'
set -euo pipefail
DIR="$HOME/runners/${REPO#*/}"
SERVICE="actions.runner.${REPO/\//-}.$(hostname).service"

mkdir -p "$DIR" && cd "$DIR"
[ -x ./config.sh ] || curl -fsSL "https://github.com/actions/runner/releases/download/$VERSION/actions-runner-linux-x64-${VERSION#v}.tar.gz" | tar xz
sudo ./bin/installdependencies.sh >/dev/null 2>&1
[ -f .runner ] || ./config.sh --unattended --replace --url "https://github.com/$REPO" --token "$TOKEN" --name "$(hostname)" --labels "$(hostname)" --work _work
echo "$HOME/.local/bin:$HOME/.cargo/bin:$PATH" > .path

[ -f "/etc/systemd/system/$SERVICE" ] || sudo ./svc.sh install "$USER" >/dev/null
sudo mkdir -p "/etc/systemd/system/$SERVICE.d"
printf '[Service]\nCPUAffinity=0-%d\n' "$(( $(nproc) / 2 - 1 ))" | sudo tee "/etc/systemd/system/$SERVICE.d/cpu.conf" >/dev/null
printf '[Service]\nMemoryMax=70%%\nMemorySwapMax=6G\nOOMPolicy=continue\nRestart=always\nRestartSec=10\n' | sudo tee "/etc/systemd/system/$SERVICE.d/memory.conf" >/dev/null
sudo systemctl daemon-reload
sudo systemctl restart "$SERVICE"
systemctl is-active "$SERVICE"
REMOTE
} | ssh "$HOST" "read -r TOKEN && export TOKEN REPO='$REPO' VERSION='$VERSION' && exec bash -s"
