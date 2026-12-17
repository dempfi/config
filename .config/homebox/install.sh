#!/bin/bash
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
sudo apt-get update -q
sudo apt-get -yq full-upgrade
sudo apt-get -yq install tmux git git-lfs curl jq unzip build-essential time htop docker.io docker-compose-v2
sudo usermod -aG docker "$USER"
sudo systemctl enable --now docker

command -v tailscale >/dev/null || curl -fsSL https://tailscale.com/install.sh | sh
tailscale status >/dev/null 2>&1 || sudo tailscale up --hostname="$(hostname)" --timeout=5m

export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
command -v uv >/dev/null || curl -LsSf https://astral.sh/uv/install.sh | sh
command -v rustup >/dev/null || curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
rustup target add wasm32-unknown-unknown
command -v claude >/dev/null || curl -fsSL https://claude.ai/install.sh | bash

echo "Done. Turn off key expiry for $(hostname) in the Tailscale admin console."
