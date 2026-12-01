#!/bin/bash
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
COMFY="$HOME/ComfyUI"
SHARED="$HOME/ComfyUI-Shared"
ETC="$(brew --prefix)/etc"

brew install caddy uv

[ -d "$COMFY" ] || git clone https://github.com/Comfy-Org/ComfyUI.git "$COMFY"
[ -d "$COMFY/.venv" ] || uv venv --seed --python 3.13 "$COMFY/.venv"
uv pip install --python "$COMFY/.venv/bin/python" -r "$COMFY/requirements.txt" -r "$COMFY/manager_requirements.txt"
for requirements in "$COMFY"/custom_nodes/*/requirements.txt; do
  [ -f "$requirements" ] || continue
  while read -r package || [ -n "$package" ]; do
    case "$package" in '' | \#*) continue ;; esac
    uv pip install -q --python "$COMFY/.venv/bin/python" "$package" || echo "skipped $package: no build for this Mac"
  done < "$requirements"
done
mkdir -p "$SHARED/models" "$SHARED/input" "$SHARED/output"

mkdir -p "$ETC/caddy"
cp "$HERE/../caddy/Caddyfile" "$ETC/Caddyfile"
cp "$HERE/../caddy/comfy.local.caddy" "$HERE/../caddy/renders.local.caddy" "$ETC/caddy/"
brew services restart caddy

for label in local.comfyui local.renders; do
  agent="$HOME/Library/LaunchAgents/$label.plist"
  service="gui/$(id -u)/$label"
  sed "s|__HOME__|$HOME|g" "$HERE/$label.plist" > "$agent"
  launchctl bootout "$service" 2>/dev/null || true
  while launchctl print "$service" >/dev/null 2>&1; do sleep 0.2; done
  launchctl bootstrap "gui/$(id -u)" "$agent"
done
