import type { EngineInterface, Register } from 'claude-code'
import {
  type Outcome,
  type Server,
  TAB_SERVERS,
  WAIT_FOR_PORT,
  choosePort,
  devTool,
  entryFile,
  explicitPort,
  isOpenToLan,
  isWorktree,
  joinPath,
  launchArgs,
  parseListen,
  printedUrl,
  runningCopy,
  startsServer,
} from './servers.ts'
import { type View, columnPlace } from './column.ts'

type App = { dir: string; script: string; text: string; label: string; name: string }
type Package = { name?: string; scripts?: Record<string, string>; workspaces?: string[] | { packages?: string[] } }
type Opened = { block_ids: [string] }

const TOOL = 'mcp__try__try'
const LISTEN = ['lsof', '-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'n']
const WAIT_SECONDS = 90
const WAIT_GRACE = 10
const FALLBACK_PORT = 5173
const TAIL = 30

const DESCRIPTION = [
  'Get the local and LAN URLs of the app of this repo: those of the server already running from your checkout, whoever started it.',
  'When none runs, in a git worktree it starts one on a free port in a pane at the right of yours; in the main checkout the server is the user\'s, so it starts nothing until they approve.',
  'Use it whenever the user wants to run, try, test or open the app (on this machine or on a phone), instead of starting a dev server through Bash.',
  'app: an npm script of the root package.json, or a workspace name or folder (optionally followed by its script, "app preview"); empty runs the repo dev script.',
  'Leave app empty to reach the app: a workspace runs alone, outside the stack the repo dev script starts.',
  'The URL it answers first is the one the app printed, such as a local host name the dev script routes.',
  'The server outlives this session: it runs until its tab or pane is closed.',
].join(' ')

const IN_A_TAB = [
  'Dev servers run in a Rex tab or pane of their own, where the user sees the log and can stop them, never inside a Bash call.',
  `Call ${TOOL}: it answers with the URLs of the copy already running and, in a git worktree, starts one when there is none.`,
  'In the main checkout, use the server the user has running and ask them before starting any other.',
  'For a server that needs its own arguments or environment, call mcp__rex__open with where "right" in a git worktree (or "below" the lowest pane already at your right, as next) or, once the user approved it, "tab" in the main checkout, with the folder as cwd and the whole command.',
].join(' ')

let chain: Promise<unknown> = Promise.resolve()

function serial<T>(work: () => Promise<T>): Promise<T> {
  const run = chain.then(work)
  chain = run.catch(() => undefined)
  return run
}

function quote(text: string) {
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`
}

async function rex($: EngineInterface, args: readonly string[], timeoutMs = 15_000) {
  const ran = await $.process.run(['rex', '--autostart=false', ...args], { timeoutMs })
  if (ran.exitCode !== 0) throw new Error(ran.stderr.trim() || `rex ${args[0]} failed`)
  return ran.stdout
}

async function tabServers($: EngineInterface, own: string) {
  const servers = JSON.parse(await rex($, ['do', '-e', TAB_SERVERS])) as Record<string, Server>
  return Object.values(servers).filter(server => server.pane !== own)
}

async function takenPorts($: EngineInterface) {
  return parseListen((await $.process.run(LISTEN)).stdout)
}

async function lanIp($: EngineInterface) {
  for (const iface of ['en0', 'en1']) {
    const ran = await $.process.run(['ipconfig', 'getifaddr', iface])
    if (ran.exitCode === 0 && ran.stdout.trim()) return ran.stdout.trim()
  }
  return undefined
}

async function lanLine($: EngineInterface, port: number, isLan: boolean) {
  const ip = isLan ? await lanIp($) : undefined
  return ip ? `http://${ip}:${port}` : 'It listens on localhost only, so there is no LAN URL.'
}

async function readPackage($: EngineInterface, dir: string): Promise<Package | undefined> {
  try {
    return JSON.parse(await $.fs.read(`${dir}/package.json`)) as Package
  } catch {
    return undefined
  }
}

async function workspaceDirs($: EngineInterface, root: string, pkg: Package) {
  const patterns = Array.isArray(pkg.workspaces) ? pkg.workspaces : (pkg.workspaces?.packages ?? [])
  const dirs: string[] = []
  for (const pattern of patterns) {
    if (!pattern.endsWith('/*')) {
      dirs.push(joinPath(root, pattern))
      continue
    }
    const parent = joinPath(root, pattern.slice(0, -2))
    for (const entry of await $.fs.list(parent).catch(() => [])) if (entry.kind === 'dir') dirs.push(`${parent}/${entry.name}`)
  }
  return dirs
}

function rootApp(dir: string, script: string, text: string): App {
  return { dir, script, text, label: `npm run ${script}`, name: ['dev', 'start'].includes(script) ? 'dev server' : script }
}

async function resolveApp($: EngineInterface, cwd: string, arg: string): Promise<App | { error: string }> {
  const pkg = await readPackage($, cwd)
  if (!pkg) return { error: `No package.json in ${cwd}, so there is no app to start there.` }
  const scripts = pkg.scripts ?? {}
  const [name = '', wanted] = arg.split(/\s+/).filter(Boolean)
  const script = name === '' ? ['dev', 'start'].find(s => scripts[s]) : wanted ? undefined : name
  const text = script === undefined ? undefined : scripts[script]
  if (script !== undefined && text) return rootApp(cwd, script, text)

  const workspaces: { dir: string; base: string; pkg: Package }[] = []
  for (const dir of await workspaceDirs($, cwd, pkg)) {
    const found = await readPackage($, dir)
    if (found) workspaces.push({ dir, base: dir.slice(dir.lastIndexOf('/') + 1), pkg: found })
  }
  const match = workspaces.find(w => name !== '' && (w.pkg.name === name || w.pkg.name?.endsWith(`/${name}`) || w.base === name || w.dir === joinPath(cwd, name)))
  if (match) {
    const label = match.pkg.name ?? match.dir
    const chosen = wanted ?? ['dev', 'start'].find(s => match.pkg.scripts?.[s])
    const body = chosen ? match.pkg.scripts?.[chosen] : undefined
    if (!chosen || !body) return { error: `${label} has no ${wanted ?? 'dev or start'} script.` }
    return { dir: match.dir, script: chosen, text: body, label: `${label} npm run ${chosen}`, name: `${match.base} ${wanted ?? 'server'}` }
  }
  const known = [...Object.keys(scripts).map(s => `script ${s}`), ...workspaces.map(w => `workspace ${w.pkg.name ?? w.dir}`)]
  return { error: `Nothing named "${arg || 'dev'}" to start in ${cwd}. Choose one of: ${known.join(', ') || 'none'}.` }
}

async function screen($: EngineInterface, pane: string) {
  return rex($, ['capture', '-s', pane, '-b', pane, '--trim', '--unwrap'])
}

function paneLine(pane: string) {
  return `Its log is on screen there: mcp__rex__read with pane ${pane}. To bring it to the user, call mcp__rex__focus with that pane.`
}

function localUrls(shown: string, port: number) {
  return [...new Set([printedUrl(shown) ?? [], `http://localhost:${port}`].flat())]
}

async function runningText($: EngineInterface, app: App, server: Server) {
  return [
    `${app.label} already runs on port ${server.port} in the Rex tab "${server.tab}", from ${server.cwd}.`,
    ...localUrls(await screen($, server.pane), server.port),
    await lanLine($, server.port, isOpenToLan(server.address)),
    paneLine(server.pane),
  ].join('\n')
}

async function start($: EngineInterface, app: App, own: string, preferred: number) {
  const entry = entryFile(app.text)
  const entryText = entry ? await $.fs.read(joinPath(app.dir, entry)).catch(() => undefined) : undefined
  const port = choosePort(preferred, new Set((await takenPorts($)).map(listener => listener.port)))
  const args = launchArgs(devTool(app.text), port, entryText)
  const command = ['env', `PORT=${port}`, 'npm', 'run', app.script, ...(args.length > 0 ? ['--', ...args] : [])].map(quote).join(' ')

  const place = isWorktree(app.dir)
    ? ['split', '-s', own, ...columnPlace(JSON.parse(await rex($, ['session', 'inspect', own, '--json'])) as View, own), '--label', app.name]
    : ['window', 'new', app.name, '-s', own]
  const where = isWorktree(app.dir) ? `the pane "${app.name}" at the right of this one` : `the Rex tab "${app.name}"`
  const opened = JSON.parse(await rex($, [...place, '-c', app.dir, '--focus=false', '--json'])) as Opened
  const [pane] = opened.block_ids
  await rex($, ['send', '-s', pane, '-b', pane, command])
  await rex($, ['send-key', '-s', pane, '-b', pane, 'enter'])
  const wait = ['do', '-s', pane, '-b', pane, '-e', WAIT_FOR_PORT, `port=${port}`, `seconds=${WAIT_SECONDS}`]
  const { state } = JSON.parse(await rex($, wait, (WAIT_SECONDS + WAIT_GRACE) * 1000)) as Outcome
  const shown = await screen($, pane)

  switch (state) {
    case 'exited':
      await rex($, ['block', 'close', pane])
      return [`${command} exited in ${app.dir} before it listened on port ${port}. Its pane is closed; it ended with:`, shown.trim().split('\n').slice(-TAIL).join('\n')].join('\n')
    case 'waiting':
      return [`${command} runs in ${where} and is not listening on port ${port} after ${WAIT_SECONDS} seconds.`, paneLine(pane)].join('\n')
    case 'ready': {
      const isLan = (await takenPorts($)).some(listener => listener.port === port && listener.isLan)
      return [
        `${app.label} runs on port ${port} in ${where}, from ${app.dir}.`,
        ...localUrls(shown, port),
        await lanLine($, port, isLan),
        paneLine(pane),
      ].join('\n')
    }
  }
}

function askFirst(app: App) {
  return [
    `${app.label} is not running from ${app.dir}, and nothing was started.`,
    'The server of the main checkout is the user\'s own: ask them to start it, or whether you may.',
    'Once they said yes, call this again with userApproved.',
  ].join('\n')
}

async function tryApp($: EngineInterface, arg: string, userApproved: boolean) {
  const own = await $.env.get('REX_BLOCK')
  if (!own) return 'This session is not in a Rex terminal, and dev servers run in Rex tabs. Start the app with Bash instead.'
  const app = await resolveApp($, String(await $.session.cwd()), arg)
  if ('error' in app) return app.error
  const preferred = explicitPort(app.text) ?? devTool(app.text)?.port ?? FALLBACK_PORT
  const running = runningCopy(await tabServers($, own), app, preferred)
  if (running) return runningText($, app, running)
  return userApproved || isWorktree(app.dir) ? start($, app, own, preferred) : askFirst(app)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: 'try',
      description: DESCRIPTION,
      inputSchema: {
        type: 'object',
        properties: {
          app: { type: 'string', description: 'Script or workspace to start; empty for the repo dev script.' },
          userApproved: { type: 'boolean', description: 'the user said yes to starting a server from the main checkout' },
        },
      },
      isDeferred: false,
    })
    await $.command.register({ name: 'try', description: 'Start an app beside your work in Rex and show its local and LAN URLs', argumentHint: '[app]' })
    return next(e)
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const isServer = 'command' in e && typeof e.command === 'string' && startsServer(e.command)
    return isServer && (await $.env.get('REX_BLOCK')) ? { deny: IN_A_TAB } : next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: TOOL }, async ($, e) => {
    const app = 'app' in e && typeof e.app === 'string' ? e.app : ''
    const userApproved = 'userApproved' in e && e.userApproved === true
    return { result: await serial(() => tryApp($, app, userApproved)) }
  }).catch(() => ({ deny: 'try failed to start the app' }))

  on('command.run', { command: 'try' }, async ($, e) => ({ text: await serial(() => tryApp($, e.args, true)) }))
}
