#!/bin/sh
set -eu

name=typescript-native-lsp
source=$(cd "$(dirname "$0")/.." && pwd)
target="$HOME/.claude/marketplaces/$name"

for tool in node npm; do
  command -v "$tool" >/dev/null || { echo "$name needs $tool on the PATH" >&2; exit 69; }
done

if [ "$source" != "$target" ]; then
  mkdir -p "$target/server"
  rm -rf "$target/.claude-plugin" "$target/plugins"
  find "$target/server" -mindepth 1 -maxdepth 1 ! -name node_modules -exec rm -rf {} +
  (cd "$source" && tar -cf - --exclude node_modules --exclude .DS_Store .) | (cd "$target" && tar -xf -)
fi

cd "$target/server"
npm ci --omit=dev --no-audit --no-fund --loglevel=error
node --test
echo "$name: TypeScript $(node -p "require('./node_modules/typescript/package.json').version") installed in $target"
