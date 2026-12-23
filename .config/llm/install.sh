#!/bin/bash
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
MODELS="$HOME/Models"

brew install uv
uv tool install --force rapid-mlx==1.1.3

mkdir -p "$MODELS"
for repo in lmstudio-community/Qwen3.6-35B-A3B-MLX-8bit lmstudio-community/Qwen3.8-27B-MLX-8bit; do
  dir="$MODELS/${repo#*/}"
  [ -f "$dir/config.json" ] || uvx --from huggingface_hub hf download "$repo" --local-dir "$dir"
done

for label in local.llm local.llm-plan; do
  agent="$HOME/Library/LaunchAgents/$label.plist"
  service="gui/$(id -u)/$label"
  sed "s|__HOME__|$HOME|g" "$HERE/$label.plist" > "$agent"
  launchctl bootout "$service" 2>/dev/null || true
  while launchctl print "$service" >/dev/null 2>&1; do sleep 0.2; done
  launchctl bootstrap "gui/$(id -u)" "$agent"
done
