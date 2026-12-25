#!/bin/bash
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
sudo apt-get update -q
sudo apt-get -yq full-upgrade
sudo apt-get -yq install tmux git git-lfs curl jq unzip xz-utils build-essential time htop docker.io docker-compose-v2 \
  fish gh ripgrep direnv systemd-zram-generator
sudo usermod -aG docker "$USER"
sudo systemctl enable --now docker

BASE="$(apt-cache depends ubuntu-server ubuntu-server-minimal ubuntu-minimal ubuntu-standard 2>/dev/null |
  awk '/Depends:|Recommends:/ { print $2 }' | sort -u |
  xargs dpkg-query -W -f='${binary:Package} ${db:Status-Status}\n' 2>/dev/null | awk '$2 == "installed" { print $1 }')"
echo "$BASE" wpasupplicant netplan.io | xargs sudo apt-mark manual >/dev/null
sudo apt-get -yq purge snapd modemmanager multipath-tools open-iscsi open-vm-tools lxd-agent-loader lxd-installer \
  apport landscape-common thermald kdump-tools kexec-tools
sudo update-grub

sudo tee /etc/systemd/zram-generator.conf >/dev/null <<'EOF'
[zram0]
zram-size = ram * 1.5
zram-resident-limit = ram * 0.35
compression-algorithm = zstd
swap-priority = 100
EOF
sudo tee /etc/sysctl.d/90-zram.conf >/dev/null <<'EOF'
vm.swappiness = 180
vm.page-cluster = 0
vm.watermark_boost_factor = 0
vm.watermark_scale_factor = 125
EOF
sudo sysctl -q --system
sudo systemctl mask tmp.mount
echo 'w /sys/devices/system/cpu/cpufreq/policy*/energy_performance_preference - - - - performance' |
  sudo tee /etc/tmpfiles.d/cpu-performance.conf >/dev/null
sudo systemd-tmpfiles --create /etc/tmpfiles.d/cpu-performance.conf

command -v tailscale >/dev/null || curl -fsSL https://tailscale.com/install.sh | sh
tailscale status >/dev/null 2>&1 || sudo tailscale up --hostname="$(hostname)" --timeout=5m

BIN="$HOME/.local/bin"
mkdir -p "$BIN"
export PATH="$BIN:$HOME/.cargo/bin:$PATH"
command -v uv >/dev/null || curl -LsSf https://astral.sh/uv/install.sh | sh
command -v rustup >/dev/null || curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
rustup target add wasm32-unknown-unknown
command -v claude >/dev/null || curl -fsSL https://claude.ai/install.sh | bash

if [ ! -x "$BIN/npm" ]; then
  NODE="$(curl -fsSL https://nodejs.org/dist/index.json | jq -r '[.[] | select(.lts != false)][0].version')"
  rm -rf "$HOME/.local/share/node" && mkdir -p "$HOME/.local/share/node"
  curl -fsSL "https://nodejs.org/dist/$NODE/node-$NODE-linux-x64.tar.xz" | tar xJ --strip-components=1 -C "$HOME/.local/share/node"
  ln -sfn "$HOME/.local/share/node/bin/"{node,npm,npx} "$BIN/"
fi

DOWNLOADS="$(mktemp -d)"
trap 'rm -rf "$DOWNLOADS"' EXIT
latest() { curl -fsSL "https://api.github.com/repos/$1/releases/latest" | jq -r .tag_name; }
if [ ! -x "$BIN/rtk" ]; then
  curl -fsSL "https://github.com/rtk-ai/rtk/releases/download/$(latest rtk-ai/rtk)/rtk-x86_64-unknown-linux-musl.tar.gz" | tar xz -C "$DOWNLOADS"
  install -m755 "$(find "$DOWNLOADS" -type f -name rtk)" "$BIN/rtk"
  rtk config --create >/dev/null
  sed -i 's/^emoji = true/emoji = false/' "$HOME/.config/rtk/config.toml"
  rtk telemetry disable
fi
if [ ! -x "$BIN/ast-grep" ]; then
  curl -fsSL -o "$DOWNLOADS/ast-grep.zip" "https://github.com/ast-grep/ast-grep/releases/download/$(latest ast-grep/ast-grep)/app-x86_64-unknown-linux-gnu.zip"
  unzip -q "$DOWNLOADS/ast-grep.zip" -d "$DOWNLOADS/ast-grep"
  install -m755 "$DOWNLOADS/ast-grep/ast-grep" "$BIN/ast-grep"
fi

echo "Done. Reboot once to apply the swap and kernel settings."
echo "Turn off key expiry for $(hostname) in the Tailscale admin console, and sign in to GitHub with: gh auth login"
