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
  joinPath,
  launchArgs,
  parseListen,
  printedUrl,
  runningCopy,
  startsServer,
} from './servers.ts'

type App = { dir: string; script: string; text: string; label: string; tab: string }
type Package = { name?: string; scripts?: Record<string, string>; workspaces?: string[] | { packages?: string[] } }
type Tab = { block_ids: [string] }

const TOOL = 'mcp__try__try'
const LISTEN = ['lsof', '-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'n']
const WAIT_SECONDS = 90
const WAIT_GRACE = 10
const FALLBACK_PORT = 5173
const TAIL = 30

const DESCRIPTION = [
  'Start an app of this repo in its own Rex tab on a free port and get its local and LAN URLs, or the URLs of the copy already running in any tab.',
  'Use it whenever the user wants to run, try, test or open the app (on this machine or on a phone), instead of starting a dev server through Bash.',
  'app: an npm script of the root package.json, or a workspace name or folder (optionally followed by its script, "app preview"); empty runs the repo dev script.',
  'Leave app empty to reach the app: a workspace runs alone, outside the stack the repo dev script starts.',
  'The URL it answers first is the one the app printed, such as a local host name the dev script routes.',
  'The server outlives this session: it runs until its tab is closed.',
].join(' ')

const IN_A_TAB = [
  'Dev servers run in their own Rex tab, where the user sees the log and can stop them, never inside a Bash call.',
  `Call ${TOOL}: it answers with the URLs of the copy already running, or starts the app on a free port.`,
  'For a server that needs its own arguments or environment, call mcp__rex__open with where "tab", the folder as cwd and the whole command.',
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
  return { dir, script, text, label: `npm run ${script}`, tab: ['dev', 'start'].includes(script) ? 'dev server' : script }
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
    return { dir: match.dir, script: chosen, text: body, label: `${label} npm run ${chosen}`, tab: `${match.base} ${wanted ?? 'server'}` }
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

async function runningText($: EngineInterface, app: App, server: Server) {
  const url = printedUrl(await screen($, server.pane)) ?? `http://localhost:${server.port}`
  return [
    `${app.label} already runs on port ${server.port} in the Rex tab "${server.tab}", from ${server.cwd}.`,
    url,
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

  const opened = JSON.parse(await rex($, ['window', 'new', app.tab, '-s', own, '-c', app.dir, '--focus=false', '--json'])) as Tab
  const [pane] = opened.block_ids
  await rex($, ['send', '-s', pane, '-b', pane, command])
  await rex($, ['send-key', '-s', pane, '-b', pane, 'enter'])
  const wait = ['do', '-s', pane, '-b', pane, '-e', WAIT_FOR_PORT, `port=${port}`, `seconds=${WAIT_SECONDS}`]
  const { state } = JSON.parse(await rex($, wait, (WAIT_SECONDS + WAIT_GRACE) * 1000)) as Outcome
  const shown = await screen($, pane)

  switch (state) {
    case 'exited':
      await rex($, ['block', 'close', pane])
      return [`${command} exited in ${app.dir} before it listened on port ${port}. Its tab is closed; it ended with:`, shown.trim().split('\n').slice(-TAIL).join('\n')].join('\n')
    case 'waiting':
      return [`${command} runs in the Rex tab "${app.tab}" and is not listening on port ${port} after ${WAIT_SECONDS} seconds.`, paneLine(pane)].join('\n')
    case 'ready': {
      const isLan = (await takenPorts($)).some(listener => listener.port === port && listener.isLan)
      return [
        `${app.label} runs on port ${port} in the Rex tab "${app.tab}", from ${app.dir}.`,
        printedUrl(shown) ?? `http://localhost:${port}`,
        await lanLine($, port, isLan),
        paneLine(pane),
      ].join('\n')
    }
  }
}

async function tryApp($: EngineInterface, arg: string) {
  const own = await $.env.get('REX_BLOCK')
  if (!own) return 'This session is not in a Rex terminal, and dev servers run in Rex tabs. Start the app with Bash instead.'
  const app = await resolveApp($, String(await $.session.cwd()), arg)
  if ('error' in app) return app.error
  const preferred = explicitPort(app.text) ?? devTool(app.text)?.port ?? FALLBACK_PORT
  const running = runningCopy(await tabServers($, own), app, preferred)
  return running ? runningText($, app, running) : start($, app, own, preferred)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: 'try',
      description: DESCRIPTION,
      inputSchema: { type: 'object', properties: { app: { type: 'string', description: 'Script or workspace to start; empty for the repo dev script.' } } },
      isDeferred: false,
    })
    await $.command.register({ name: 'try', description: 'Start an app in its own Rex tab and show its local and LAN URLs', argumentHint: '[app]' })
    return next(e)
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const isServer = 'command' in e && typeof e.command === 'string' && startsServer(e.command)
    return isServer && (await $.env.get('REX_BLOCK')) ? { deny: IN_A_TAB } : next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: TOOL }, async ($, e) => {
    const app = 'app' in e && typeof e.app === 'string' ? e.app : ''
    return { result: await serial(() => tryApp($, app)) }
  }).catch(() => ({ deny: 'try failed to start the app' }))

  on('command.run', { command: 'try' }, async ($, e) => ({ text: await serial(() => tryApp($, e.args)) }))
}
