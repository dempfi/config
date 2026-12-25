#!/bin/sh
set -eu

repo=$(cd "$(dirname "$0")" && pwd)
aside=$(mktemp -d)

link() {
  tracked=$1
  installed=$2
  [ -e "$installed" ] || return 0
  if [ ! -L "$installed" ]; then
    rsync -a --ignore-existing "$installed/" "$tracked/"
    mv "$installed" "$aside/$(basename "$installed")"
  fi
  ln -sfn "$tracked" "$installed"
  echo "$installed -> $tracked"
}

link "$repo/.config/agents" "$HOME/.config/agents"
for mod in "$repo"/.claude/mods/*/; do
  link "${mod%/}" "$HOME/.claude/mods/$(basename "$mod")"
done

echo "Replaced copies are kept in $aside"
