# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository Purpose

This is a macOS dotfiles repository that bootstraps a complete development environment. It configures Fish shell, Git, custom fonts (Iosevka), and terminal/IDE themes (Ayu).

## Setup

Run the bootstrap script (requires Full Disk Access for Terminal):

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/dempfi/config/main/setup.sh)"
```

Or run locally:

```bash
./setup.sh
```

## Architecture

### Configuration Structure

- `.config/` - XDG-style configs symlinked to `~/.config/`
- `.claude/` - Claude Code agent layer: settings, hooks, and rules (see below), plus the Ayu
  Light, Mirage and Dark themes in `.claude/themes/`, matching the Rex palette
- `.codex/` - Codex instruction files, copied to `~/.codex/`
- `font/` - Custom Iosevka TTF fonts (copied to `~/Library/Fonts/`)
- `.config/rex/` - [Rex](https://www.superlogical.com/rex), the terminal of choice. `init.lua` holds
  its key bindings, the only settings Rex reads from a file. `settings.plist` holds everything set
  in its Settings window: Iosevka, the cursor, the layout, and the Ayu themes, Light by day and
  Mirage by night. `setup.sh` imports it into the `com.superlogical.rex` preferences, so a setting
  changed in the app reaches this repo only when it is exported here again. Keep session, server
  and window state out of that file. Work is laid out as one session per project, one tab per task
  and splits for that task's helpers; `.config/agents/engineering.md` tells Claude Code and Codex to keep to it
- `setup.sh` - Main bootstrap script that installs Homebrew packages, copies configs, and sets macOS preferences. It installs the Ayu Xcode themes from [ayu-theme/ayu-xcode](https://github.com/ayu-theme/ayu-xcode)

### AI Agent Layer

Shared engineering instructions live in `.config/agents/engineering.md`; both `.claude/CLAUDE.md`
and `.codex/AGENTS.md` are thin files that include it, so Claude Code and Codex work from one
source of truth.

Third-party skills are **declared, not vendored**. `.config/agents/skills.tsv` maps each skill to
the upstream repo and path it comes from, and `install-skills.sh` shallow-clones each repo once
and copies the listed paths into place. A skill whose upstream path has moved is reported and
skipped rather than silently missing, so a rename upstream surfaces as a line to fix in the
manifest. Two destinations:

- `shared` → `~/.agents/skills/`, the tool-agnostic location. Claude Code does not read it
  directly, so anything living there is symlinked into `~/.claude/skills/`.
- `claude` → `~/.claude/skills/`, Claude Code only.

Skills written here rather than pulled from upstream live in `.config/agents/skills/`, beside the
instructions they encode. They install to the shared location and are symlinked into Claude Code,
so a rule stated once in `engineering.md` and a skill that applies it stay in the same directory
and reach every tool.

Skills installed by an enabled plugin are not listed here — the plugin already carries them, and
listing them again would install a second copy that shadows the plugin's.

`.claude/` splits into three kinds of artifact:

- `.claude/settings.json` - the shareable half of Claude Code settings: hooks, permissions,
  plugins, model and UI preferences. It is **merged** into `~/.claude/settings.json` rather than
  copied, so machine-local keys (API keys under `.env`, per-project auto-mode entries) survive a
  re-bootstrap. Tracked keys win on conflict; arrays are replaced wholesale. `__HOME__` is
  substituted at install time — keep absolute paths out of the tracked file.
- `.claude/rules/` - prose rules Claude Code loads into every session. They state a constraint
  and the reason it must hold; they are advisory, and the hooks below are what enforce them.
- `.claude/hooks/` - Node scripts wired to `PreToolUse`/`PostToolUse`/`SessionStart`/`SessionEnd`. A hook exits
  0 to allow and prints a block message to deny, so it is the only layer that can actually stop a
  tool call. Three families:
  - **LSP-first** (`lsp-*.js`, `bash-grep-block.js`) - refuse symbol lookups done by text search,
    naming the LSP call to use instead. `lib/detect-lsp-provider.js` resolves which provider is
    live (Serena, cclsp, native LSP) so the suggestion is callable rather than generic. Read gates
    escalate with a per-project counter in `~/.claude/state/`, reset each session.
  - **Guardrails** (`no-*.cjs`, `no-comments-guard.js`) - block comment authoring, source edits
    smuggled through Bash, `git add -A`, session links and AI attribution in commits and PRs, and
    every write path into Slack. `no-comments-guard.md` documents the language table and the
    `.claude/allow-comments` escape hatch; `no-comments-guard.test.sh` is its test suite.
  - **Cleanup** (`started.cjs`) - a session that ends takes with it every process it started and
    shuts down each iOS simulator it booted, unless another open session uses that simulator too.
    Every new session does the same for sessions that died without ending. A process meant to
    outlive its session is started with `OUTLIVES_SESSION=1` in its environment, and what is
    opened in a terminal pane of its own is never touched. `started.test.cjs` is its test suite.

A hook that crashes fails open, so each one coerces its inputs and exits 0 on anything it cannot
parse. Changing that means the guard silently stops guarding.

- `.claude/marketplaces/` - local plugin marketplaces, one folder per language server, each named in the
  tracked settings. `typescript-native-lsp` shares one TypeScript server between the sessions of a
  folder and carries everything it needs: the relay, the TypeScript version it pins, its tests and
  `server/install.sh`, which installs all of it and is safe to run again. Its README states what it
  guarantees. Change it in this repository and run the installer; an edit made under `~/.claude` is
  overwritten by the next install and exists on no other machine.
- `.claude/mods/` - Claude Code mods, loaded into every session through `CLAUDE_CODE_PLUGIN_DIRS`
  in the tracked settings. They make the terminal do what the desktop app would otherwise be
  needed for, and they depend on Rex:
  - **inline-files** previews the text files an answer names inline in the transcript, each with
    controls to expand it or open it in VS Code.
  - **rex** gives Claude tools to list Rex panes, each matched to the Claude session running in it,
    read a pane's screen or scrollback, type and press keys in it, open splits, tabs and Rex
    sessions, focus and close panes. It works through the `rex` command, so Rex's Remote Control
    setting is needed only for switching the app to another Rex session. Typing is refused in the
    pane Claude runs in and in the pane in front of the user, so it never writes into a prompt
    someone is typing in. Rex does not say which of its sessions is on screen, so the focused pane
    of every session the app holds counts as in front. Typing into a pane that shows a permission
    dialog is refused unless the user approved that prompt, so no session approves another's
    permissions on its own. Each session is listed with the state it reports to Rex, what it waits
    for and its own words on the work. A read can return only what changed since the last one, and a
    wait blocks on a pane's text or a session going idle, so watching costs no polling turns. A file
    or link opens on the computer the user is sitting at, also when they view the session remotely.
    A session names itself in one or two words before the work starts, and its tab and pane take
    the name at once; the Claude Code session takes it at the next prompt, the only moment a hook
    may set it. Every prompt brings the three names back in step, and every message
    the user types has the session check its name against the work and take a new one when it no
    longer fits. The mod remembers the name each session agreed on, because
    Claude Code can list a name set by a hook as one the user typed. A name the user gave with
    `/rename` stays, and the tab and pane follow it; a tab renamed in Rex passes its name to the
    session. In a split, the leftmost pane's session names the tab, and any other names only its
    pane. Tabs are
    marked with a colored circle, so a project's tabs group by color. A session that
    needs the user raises a macOS notification through `terminal-notifier`, and clicking it focuses
    the pane.
  - **try** starts an app of the repo in its own Rex tab on a free port and answers with its local
    and LAN links, or with the links of the copy already running in any tab; a git worktree counts as
    its own copy. A Bash call that would start a dev server is refused, so every server is a tab
    the user can see, read and stop, and it runs until that tab is closed.
  - **board** is a pane the user and one session share: the session's plan ticked off live, the
    questions it parks for the user instead of stopping, and the settled state of the work. An
    answer given on the board reaches the session as a message, and a parked question notifies
    the user. Its chart tool paints line, scatter, bar and horizontal bar charts with AppKit,
    labels inside, inline in the transcript or pinned to the board.

  `claude plugin test .claude/mods/<mod>` runs a mod's tests.

`setup.sh` installs copies, and a copy edited in place drifts from this repository without a trace.
On a machine that keeps a checkout, `link.sh` replaces the installed `.config/agents` and every
installed mod this repository tracks with a link into the checkout, so an edit made in place is an
edit here. A mod that is not installed stays that way, and files only the installed copy held are
carried into the checkout first.

### Fish Shell Functions

The Fish prompt system in `.config/fish/functions/` uses interconnected git helper functions:

- `fish_prompt.fish` - Main prompt; calls `git_branch_name` and `git_is_dirty`
- `fish_right_prompt.fish` - Right prompt showing command duration and git upstream status via `git_upstream_status`
- `git_branch_name.fish` - Returns current branch name
- `git_is_dirty.fish` - Returns `*` if working tree has changes
- `git_upstream_status.fish` - Shows ahead/behind counts relative to upstream
- `git_is_repo.fish`, `git_is_stashed.fish`, `git_is_staged.fish`, `git_is_touched.fish` - Status helpers

`.config/fish/conf.d/rex-images.fish` makes Claude Code draw image thumbnails in Rex. Claude Code
draws them only in terminals it knows by name, and Rex supports the image protocol without being one
of them. The variable is set in the shell because Claude Code checks the terminal before it applies
the `env` block of its own settings.

### Local services at name.local

Caddy, run by `brew services`, is the one process on port 80 and routes each `name.local` host to the
app behind it. `.config/caddy/Caddyfile` imports every site file in `$(brew --prefix)/etc/caddy/`, so
a fixed-port service ships its own site file and a dev server that picks its port at run time writes
one there and runs `caddy reload`; either way the route survives Caddy restarting. Each app announces
its name over mDNS with `dns-sd` only while it runs, so a name resolves exactly when there is
something to reach.

ComfyUI is the first such service. `.config/comfy/install.sh` checks it out to `~/ComfyUI` with a uv
venv, keeps models, inputs and outputs in `~/ComfyUI-Shared`, and runs it as the `local.comfyui`
LaunchAgent on `127.0.0.1:8188`, reachable at http://comfy.local from this machine only, since
ComfyUI has no authentication. `idle.py` runs beside it and unloads the models after ten minutes
with nothing queued, so a service started at login holds memory only while it is in use. Re-running
the installer updates the dependencies of ComfyUI and every custom node.

ComfyUI is used as a rendering engine, not an editor, so what gets looked at is the output, and
http://renders.local shows it: `renders.py`, run as the `local.renders` LaunchAgent, lists renders
newest first with the final image beside every other image the same job saved (depth maps, masks)
and the prompt under it. Output file names number each prefix separately, so they cannot pair a
render with its passes, and ComfyUI's own history lives only in memory; the viewer groups files by
the job description ComfyUI embeds in every PNG it saves, which holds across restarts and works
while ComfyUI is stopped. ComfyUI keeps how long each job ran only in that in-memory history, so the
viewer copies each output's render time into `~/ComfyUI-Shared/timings.json` as jobs finish and
shows it beside the render.

### Home server

`homebox` is a headless Ubuntu Server box that is always on, for work that must outlive the laptop:
self-hosted GitHub Actions jobs and agent sessions left running in tmux. It is reached only over
Tailscale (setup.sh installs the Mac app), so `ssh homebox` works from anywhere and nothing is
exposed to the internet.

`.config/homebox/install.sh` runs on the server and is safe to re-run: it upgrades the system and
installs Docker, tmux, git-lfs, build tools, Tailscale, uv, Rust with the `wasm32` target, Node with
npm, Claude Code and the command line tools the agent layer calls (fish, gh, ripgrep, ast-grep, direnv,
rtk). It removes what a headless box on Wi-Fi never uses (snapd, the modem, multipath, iSCSI, VM guest
and crash-dump services), which also returns the memory the kernel reserves for crash dumps. Swap is
compressed memory before disk: a zram device one and a half times the size of RAM, capped at a third
of RAM in real use, so a job that outgrows memory slows down instead of being killed. `/tmp` lives on
disk, because build caches written there would otherwise take memory from the jobs that wrote them,
and the CPU is told to prefer performance over idle power. The first run prints a Tailscale login link; key expiry has to be turned off for the
machine in the Tailscale admin console, or it drops off the tailnet after 180 days with no one at
a keyboard to sign it back in. Run it from the Mac with `ssh homebox 'bash -s' < .config/homebox/install.sh`.

The server is also a Rex host: `rex server install ssh://homebox` puts a Rex server on it that starts
at boot, and `rex -S homebox` or a new session on that host in the app runs work there in tabs
instead of tmux. `.config/homebox/agents.sh` runs on the Mac and copies the agent layer in use on it
to the server: the Claude Code rules, hooks, mods, skills, themes and settings, the shared agent
rules and the Rex key bindings, with the Mac's home path rewritten to the server's. It copies what
is installed, not what this repository tracks, so rules kept out of the repository travel too. The
Mac is the source: run it again after a change, and a file edited on the server is overwritten.

`.config/homebox/runner.sh <owner/repo>` runs on the Mac and registers a GitHub Actions runner for
that repo on the server, as a systemd service labelled with the server's hostname. A personal
account cannot share one runner across repos, so each repo gets its own runner under
`~/runners/<repo>`. Only private repos get one: on a public repo a pull request from a fork could
run code inside the home network. Each runner is pinned to half the CPU threads, one per physical
core, because test runners that size their worker pool by CPU count put every worker in one
process and exhaust the server's memory at full thread count. Each runner is also held to 70% of
RAM, with the rest of what a job needs coming from swap, so a job never takes the memory that ssh,
Tailscale and agent sessions run in. A job that exhausts its swap allowance loses the one process
that grew, and the runner stays up to take the next job.

### Key Homebrew Dependencies

Installed by setup.sh: fish, asdf (version manager), gh, direnv, VS Code. Rex has
no Homebrew cask, so setup.sh installs it from its own disk image
