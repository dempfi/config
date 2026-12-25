#!/bin/sh
set -eu

host=${1:-homebox}
there=$(ssh "$host" 'printf %s "$HOME"')

ssh "$host" 'mkdir -p ~/.claude ~/.config/rex'

rsync -aL --delete --exclude node_modules --exclude .DS_Store \
  "$HOME/.claude/CLAUDE.md" "$HOME/.claude/RTK.md" "$HOME/.claude/statusline-command.sh" "$HOME/.claude/settings.json" \
  "$HOME/.claude/rules" "$HOME/.claude/hooks" "$HOME/.claude/mods" "$HOME/.claude/themes" \
  "$HOME/.claude/skills" "$HOME/.claude/output-styles" \
  "$host:.claude/"
rsync -aL --delete --exclude .DS_Store "$HOME/.config/agents" "$host:.config/"
rsync -a "$HOME/.config/rex/init.lua" "$host:.config/rex/"

ssh "$host" "sed -i 's|$HOME|$there|g' ~/.claude/CLAUDE.md ~/.claude/settings.json ~/.claude/statusline-command.sh"

echo "Agent layer of $(hostname -s) is on $host."
