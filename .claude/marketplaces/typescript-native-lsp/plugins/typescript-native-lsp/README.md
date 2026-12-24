# typescript-native-lsp

The TypeScript 7 native language server for Claude Code: definitions, references, hover and symbols for TypeScript
and JavaScript files.

## One server per folder

Every session started in the same folder talks to one language server, so a checkout is loaded once however many
sessions work in it. Each session starts a relay (`server/shared.mjs`) that connects it to the folder's background
server and starts that server when none is running.

- **The server answers from the files on disk.** Before each request it re-reads any open file that changed,
  whichever session or program changed it. What a session sends as the text of an edit is not used.
- **It holds memory only while it is used.** The language server stops after five minutes without a request and
  starts again on the next one, with the same files open. When it is stopped and no session is connected, the
  background server exits.
- **A session that leaves takes nothing from the others.**
- **An upgrade never meets an old server.** The background server is found by the folder, the command and the
  contents of the relay and of `package-lock.json`, so a session started after an update gets a server running the
  new code while older sessions finish on theirs.
- **A failure says where to look.** When the server cannot start or stops, the session's language server exits
  with the path of the background server's log.

## Install and update

`server/install.sh` is the whole installation and is safe to run again, from a checkout of the config repository
or from the installed copy. It copies this marketplace to `~/.claude/marketplaces/typescript-native-lsp`, installs
the TypeScript version pinned in `server/package.json` beside the relay, and runs the tests. It needs `node` and
`npm` on the PATH and nothing installed globally. The tracked Claude settings enable the plugin and name this
folder as its marketplace.

To move to another TypeScript version, change it in `server/package.json`, run `npm install --package-lock-only`
there, and run `server/install.sh`. The last test starts the pinned server and asks it a question through the
relay, so a version that no longer speaks to the relay fails the install.

Enable this plugin in place of `typescript-lsp@claude-plugins-official`, not alongside it; both would start a
server for the same files.
