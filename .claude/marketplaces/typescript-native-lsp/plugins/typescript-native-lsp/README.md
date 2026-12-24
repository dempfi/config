# typescript-native-lsp

TypeScript 7 native language server for Claude Code, providing code intelligence features for TypeScript and JavaScript files.

## One server per folder

Every session started in the same folder talks to one language server through `shared.mjs`, so a checkout is loaded
once however many sessions work in it. The server answers from the files on disk: before each request it re-reads
any open file that changed, whichever session changed it. It stops after five idle minutes and starts again on the
next request, and a session that leaves takes nothing down for the others.

## Requirements

```bash
npm install -g typescript@7
```
