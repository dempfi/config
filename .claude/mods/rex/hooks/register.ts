import type { EngineInterface, Register } from 'claude-code'
import { type Helper, endingOf, helperCommand, runLabel, spareRun } from './helpers.ts'
import {
  type Pane,
  type PlacedPane,
  type RawPane,
  type Report,
  type SessionRecord,
  describePane,
  findPane,
  headline,
  isUnderTheUser,
  joinPanes,
  parsePs,
  rootReport,
  showsPermissionDialog,
  TAB_COLORS,
  capitalized,
  clean,
  isTabColor,
  matcher,
  needsTheUser,
  notification,
  renamed,
  tabName,
  tabTitle,
  tail,
  unseen,
} from './panes.ts'
import {
  type Anchor,
  type Client,
  PLACES,
  type View,
  WAIT_UNTIL_RESTED,
  type Window,
  appSessions,
  chord,
  columnFoot,
  isPlace,
  isShownRemotely,
  isUnnamed,
  openCommand,
  placedPanes,
  screenRows,
  windowOf,
} from './rex.ts'

const PREFIX = 'mcp__rex__'
const TOOL = (name: string) => `${PREFIX}${name}`
const READ_ONLY = new Set([TOOL('panes'), TOOL('read'), TOOL('wait')])
const REX_APP = 'com.superlogical.rex'
const TEXT_POLL = '5'
const WAIT_DEFAULT = 120
const WAIT_MAX = 590
const WAIT_GRACE = 10
const NAME_THE_SESSION =
  'This session has no name of its own yet. Your first action on this request, even a short question, is a mcp__rex__name call that names it after its subject in one or two words, e.g. Billing for invoice work. Do not mention it in your reply. Only a request with no subject, such as a greeting, waits for the next one.'
const DIALOG_MARK = '[permission dialog on screen]'

const LONG_RUN_MS = 60_000

type Run = { command: string; title: string; output: string }
type OwnPane = { at: Anchor; window: Window; session: SessionRecord }

const lastRead = new Map<string, string>()
let helpers: Helper[] = []
let opening: Promise<unknown> = Promise.resolve()

const PANE = { type: 'string', description: 'tty (ttys002), Claude session name, or pane id' }

const TOOLS = [
  {
    name: 'panes',
    description:
      'Rex panes, one per line: tty, what runs there (Claude session with its state, what it waits for and its own words on the work, or the program), <Rex session>:<tab> (* in front), title, and the cwd when it differs from yours.',
    inputSchema: { type: 'object', properties: {} },
    isDeferred: false,
  },
  {
    name: 'read',
    description:
      "A pane's screen, or its scrollback, cleaned of padding, sidebars and images. since: true returns only lines not shown at your last read of that pane.",
    inputSchema: {
      type: 'object',
      properties: {
        pane: PANE,
        scope: { type: 'string', enum: ['screen', 'scrollback'] },
        lines: { type: 'number', description: 'last lines; 60 by default' },
        since: { type: 'boolean' },
      },
      required: ['pane'],
    },
  },
  {
    name: 'wait',
    description:
      'Waits until a pane shows text (plain, or /regex/), or until the Claude session in it stops working (idle: true), up to timeout seconds (120 by default, 590 at most). Returns what it saw.',
    inputSchema: {
      type: 'object',
      properties: {
        pane: PANE,
        text: { type: 'string' },
        idle: { type: 'boolean' },
        timeout: { type: 'number' },
      },
      required: ['pane'],
    },
  },
  {
    name: 'type',
    description: "Pastes text into a pane, optionally pressing Enter. Refuses your own pane, and the user's front pane unless evenIfFocused.",
    inputSchema: {
      type: 'object',
      properties: {
        pane: PANE,
        text: { type: 'string' },
        enter: { type: 'boolean' },
        evenIfFocused: { type: 'boolean' },
        userApproved: { type: 'boolean', description: 'the user approved the permission dialog on screen' },
      },
      required: ['pane', 'text'],
    },
  },
  {
    name: 'key',
    description: 'Presses one key (enter, escape, tab, up, down, space, a letter) with optional modifiers (shift,control,option,command).',
    inputSchema: {
      type: 'object',
      properties: {
        pane: PANE,
        key: { type: 'string' },
        modifiers: { type: 'string' },
        evenIfFocused: { type: 'boolean' },
        userApproved: { type: 'boolean', description: 'the user approved the permission dialog on screen' },
      },
      required: ['pane', 'key'],
    },
  },
  {
    name: 'open',
    description:
      "Opens a tab in your Rex session, a split, or a new Rex session the user can watch, optionally running a command in its shell; focus stays with the user unless takeFocus. Returns the new pane's id.",
    inputSchema: {
      type: 'object',
      properties: {
        where: { type: 'string', enum: [...PLACES] },
        cwd: { type: 'string' },
        command: { type: 'string' },
        title: { type: 'string' },
        next: { ...PANE, description: 'pane to split, or whose Rex session gets the tab; yours by default' },
        takeFocus: { type: 'boolean' },
      },
      required: ['where'],
    },
  },
  {
    name: 'name',
    description:
      'Names this session after its subject in one or two words (Billing, Paper draft). Its Rex tab and pane take the name at once. Call it again when the work moves to a different subject.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    isDeferred: false,
  },
  {
    name: 'tab',
    description: "Renames a pane's tab, led by a colored circle so related tabs group by color; no title and no color clears it.",
    inputSchema: {
      type: 'object',
      properties: {
        pane: PANE,
        title: { type: 'string' },
        color: { type: 'string', enum: Object.keys(TAB_COLORS) },
      },
      required: ['pane'],
    },
  },
  {
    name: 'show',
    description: 'Opens a file or URL in its default app on the computer the user is sitting at, also when they view this session from another one.',
    inputSchema: {
      type: 'object',
      properties: { target: { type: 'string', description: 'absolute file path or URL' } },
      required: ['target'],
    },
  },
  {
    name: 'focus',
    description: 'Brings a pane to the front for the user.',
    inputSchema: { type: 'object', properties: { pane: PANE }, required: ['pane'] },
  },
  {
    name: 'close',
    description: 'Closes a pane and what runs in it; refuses your own.',
    inputSchema: { type: 'object', properties: { pane: PANE }, required: ['pane'] },
  },
] as const

function reply(text: string, isError = false) {
  return isError ? { deny: text } : { result: text }
}

function text(value: unknown) {
  return typeof value === 'string' && value ? value : undefined
}

async function rex($: EngineInterface, args: string[]) {
  const run = await $.process.run(['rex', '--autostart=false', ...args])
  if (run.exitCode !== 0) throw new Error(run.stderr.trim() || `rex ${args[0]} failed`)
  return run.stdout
}

async function rexJson<T>($: EngineInterface, args: string[]) {
  return JSON.parse(await rex($, args)) as T
}

function blockCall<T>($: EngineInterface, at: Anchor, method: string) {
  return rexJson<T>($, ['block', 'call', '-s', at.session, '-b', at.block, method])
}

function foregroundOf($: EngineInterface, at: Anchor) {
  return blockCall<{ foreground?: { pid: number; cwd?: string } | null }>($, at, 'process')
}

const anchorOf = (pane: PlacedPane): Anchor => ({ session: pane.rexSession, block: pane.id })

async function isRexFrontmost($: EngineInterface) {
  const front = await $.process.run(['lsappinfo', 'front'])
  const info = await $.process.run(['lsappinfo', 'info', '-only', 'bundleid', front.stdout.trim()])
  return info.stdout.includes(`"${REX_APP}"`)
}

async function running($: EngineInterface, placed: PlacedPane): Promise<RawPane> {
  const [{ foreground }, { title }, { records }] = await Promise.all([
    foregroundOf($, anchorOf(placed)),
    blockCall<{ title?: string }>($, anchorOf(placed), 'title'),
    blockCall<{ records: Parameters<typeof rootReport>[0] }>($, anchorOf(placed), 'program_status'),
  ])
  return { ...placed, title: title ?? '', cwd: foreground?.cwd ?? '', foregroundPid: foreground?.pid, report: rootReport(records) }
}

async function listed($: EngineInterface) {
  const [{ sessions }, { clients }] = await Promise.all([
    rexJson<{ sessions: { session_id: string }[] }>($, ['ls', '--json']),
    rexJson<{ clients: Client[] }>($, ['client', 'ls', '--json']),
  ])
  const views = await Promise.all(
    sessions.map(session => rexJson<View>($, ['session', 'inspect', session.session_id, '--json'])),
  )
  const shown = appSessions(clients)
  return Promise.all(views.flatMap(view => placedPanes(view, shown)).map(placed => running($, placed)))
}

async function sessionRecords($: EngineInterface) {
  const home = await $.env.get('HOME')
  if (!home) return []
  const dir = `${home}/.claude/sessions`
  const entries = await $.fs.list(dir).catch(() => [])
  const records = await Promise.all(
    entries
      .filter(entry => entry.kind === 'file' && entry.name.endsWith('.json'))
      .map(async entry => {
        try {
          return JSON.parse(await $.fs.read(`${dir}/${entry.name}`)) as SessionRecord
        } catch {
          return null
        }
      }),
  )
  return records.filter((record): record is SessionRecord => record !== null && typeof record.pid === 'number')
}

async function panes($: EngineInterface) {
  const [raw, frontmost, sessions, ps, thisSession] = await Promise.all([
    listed($),
    isRexFrontmost($),
    sessionRecords($),
    $.process.run(['ps', '-A', '-o', 'pid=,tty=,command=']),
    $.session.id(),
  ])
  return { frontmost, panes: joinPanes(raw, sessions, parsePs(ps.stdout), String(thisSession)) }
}

async function screenOf($: EngineInterface, pane: Pane, scope: 'screen' | 'scrollback') {
  const at = anchorOf(pane)
  const [capture, { rows }] = await Promise.all([
    rex($, ['capture', '-s', at.session, '-b', at.block]),
    blockCall<{ rows: number }>($, at, 'size'),
  ])
  return clean(scope === 'screen' ? screenRows(capture, rows) : capture)
}

async function press($: EngineInterface, at: Anchor, key: string) {
  await rex($, ['send-key', '-s', at.session, '-b', at.block, key])
}

async function paste($: EngineInterface, at: Anchor, pasted: string) {
  const event = { block_id: at.block, event: { type: 'paste', payload: { text: pasted } } }
  await rex($, ['api', 'call', '-s', at.session, 'block.event', JSON.stringify(event)])
}

async function ownAnchor($: EngineInterface): Promise<Anchor> {
  const block = await $.env.get('REX_BLOCK')
  if (!block) throw new Error('this session runs outside Rex; pass next to name a Rex pane')
  return { session: block, block }
}

async function open($: EngineInterface, args: Record<string, unknown>) {
  const where = args.where
  if (!isPlace(where)) return reply(`where must be one of ${PLACES.join(', ')}`, true)
  const next = text(args.next)
  const anchor = next ? anchorOf(findPane((await panes($)).panes, next)) : await ownAnchor($)
  const created = await rexJson<{ session_id?: string; block_ids?: string[]; initial_windows?: { block_ids: string[] }[] }>(
    $,
    openCommand({ where, anchor, cwd: text(args.cwd), title: text(args.title), takesFocus: args.takeFocus === true }),
  )
  const block = (created.block_ids ?? created.initial_windows?.[0]?.block_ids)?.[0]
  if (!block) throw new Error('Rex opened no pane')
  const at = { session: created.session_id ?? anchor.session, block }
  const command = text(args.command)
  if (command) {
    await paste($, at, command)
    await press($, at, 'enter')
  }
  return reply(`Opened ${where} pane ${block}.`)
}

async function focus($: EngineInterface, pane: Pane) {
  await rex($, ['focus', '-s', pane.rexSession, pane.id])
  await $.process.run(['open', '-b', REX_APP])
  const switched = await $.process.run(['rex', '--autostart=false', 'do', 'session.select', `session_id=${pane.rexSession}`])
  return switched.exitCode === 0
    ? `Focused ${pane.id}.`
    : `Focused ${pane.id} within the Rex session "${pane.rexSessionLabel}". The app stays on the session it shows: ${switched.stderr.trim()}`
}

function refuseInput(pane: Pane, frontmost: boolean, evenIfFocused: unknown) {
  if (pane.isThisSession) return 'That pane is the one this session runs in.'
  if (evenIfFocused !== true && isUnderTheUser(pane, frontmost))
    return 'That pane is in front of the user, who may be typing in it; pass evenIfFocused to type there anyway.'
  return null
}

async function rested($: EngineInterface, at: Anchor, seconds: number) {
  const script = ['rex', '--autostart=false', 'do', '-s', at.session, '-b', at.block, '-e', WAIT_UNTIL_RESTED, `seconds=${seconds}`]
  const run = await $.process.run(script, { timeoutMs: (seconds + WAIT_GRACE) * 1000 })
  if (run.exitCode !== 0) throw new Error(run.stderr.trim() || 'the wait failed')
  return JSON.parse(run.stdout) as Report
}

function ownView($: EngineInterface, own: Anchor) {
  return rexJson<View>($, ['session', 'inspect', own.session, '--json'])
}

async function show($: EngineInterface, target: string) {
  const block = await $.env.get('REX_BLOCK')
  const isRemote = block !== undefined && (await isOnAnotherComputer($, { session: block, block }))
  const ran = await $.process.run(isRemote ? ['rex', '--autostart=false', 'open', target] : ['open', target])
  if (ran.exitCode !== 0) return reply(ran.stderr.trim() || `could not open ${target}`, true)
  return reply(`Opened ${target}.`)
}

async function isOnAnotherComputer($: EngineInterface, own: Anchor) {
  const [view, { clients }] = await Promise.all([ownView($, own), rexJson<{ clients: Client[] }>($, ['client', 'ls', '--json'])])
  return isShownRemotely(view, own.block, clients)
}

async function ownPane($: EngineInterface) {
  const block = await $.env.get('REX_BLOCK')
  if (!block) return undefined
  const at = { session: block, block }
  const [view, { foreground }, sessions, id] = await Promise.all([
    ownView($, at),
    foregroundOf($, at),
    sessionRecords($),
    $.session.id(),
  ])
  const window = windowOf(view, block)
  const self = sessions.find(session => session.sessionId === String(id) && session.pid === foreground?.pid)
  return window && self ? { at, window, session: self } : undefined
}

function inTurn(work: () => Promise<void>) {
  opening = opening.then(work).catch(() => undefined)
  return opening
}

async function endingAt($: EngineInterface, output: string) {
  const end = (await $.process.run(['tail', '-c', '200', output])).stdout
  return { ending: endingOf(end), hasPrinted: end.trim() !== '' }
}

async function placeHelper($: EngineInterface, own: OwnPane, label: string, view: string[], output?: string) {
  const command = ['node', `${$.plugin.root}/views/${view[0]}`, ...view.slice(1), String(own.session.pid)]
  const split = helperCommand(own.at, columnFoot(own.window, own.at.block), label)
  const { block_ids: [pane] } = await rexJson<{ block_ids: [string] }>($, [...split, '--', ...command])
  helpers.push({ pane, output })
}

async function ownPaneWithHelpers($: EngineInterface) {
  const own = await ownPane($)
  const present = new Set(own?.window.layers.flatMap(layer => layer.blocks.map(block => block.block_id)))
  helpers = helpers.filter(helper => present.has(helper.pane))
  return own
}

async function showAgents($: EngineInterface) {
  const own = await ownPaneWithHelpers($)
  if (!own || helpers.some(helper => helper.output === undefined)) return
  const { transcriptPath } = await $.session.info()
  await placeHelper($, own, 'agents', ['agents.ts', `${transcriptPath.replace(/\.jsonl$/, '')}/subagents`])
}

async function showRun($: EngineInterface, run: Run) {
  const own = await ownPaneWithHelpers($)
  if (!own) return
  const outputs = helpers.flatMap(({ output }) => output ?? [])
  const endings = await Promise.all(outputs.map(async output => [output, (await endingAt($, output)).ending] as const))
  const spare = spareRun(helpers, new Map(endings))
  if (spare) await rex($, ['block', 'close', '-s', own.at.session, spare.pane])
  const cleared = spare ? await ownPaneWithHelpers($) : own
  if (!cleared) return
  await placeHelper($, cleared, runLabel(run.command), ['run.ts', run.output, run.title], run.output)
}

function watch($: EngineInterface, run: Run) {
  $.clock.after(LONG_RUN_MS, async () => {
    const { ending, hasPrinted } = await endingAt($, run.output)
    if (ending !== 'running') return
    if (hasPrinted) await inTurn(() => showRun($, run))
    else watch($, run)
  })
}

async function label($: EngineInterface, own: OwnPane, name: string) {
  await rex($, ['window', 'rename', '-s', own.at.session, own.window.window_id, renamed(own.window.label, name)])
  await rex($, ['block', 'rename', '-s', own.at.session, own.at.block, name])
}

async function nameSession($: EngineInterface, name: string) {
  const own = await ownPane($)
  if (!own) return reply('This session runs outside Rex.', true)
  if (own.session.nameSource === 'user') return reply(`The user named this session ${own.session.name}; that name stays.`, true)
  await label($, own, name)
  return reply(`Named ${name}.`)
}

async function serve($: EngineInterface, name: string, args: Record<string, unknown>) {
  if (name === 'name') {
    const chosen = text(args.name)?.trim()
    return chosen ? nameSession($, capitalized(chosen)) : reply('name needs a name', true)
  }

  if (name === 'show') {
    const target = text(args.target)
    return target ? show($, target) : reply('show needs a target', true)
  }

  if (name === 'panes') {
    const { frontmost, panes: all } = await panes($)
    const cwd = await $.session.cwd()
    const header = frontmost ? '' : 'Rex is in the background.\n'
    return reply(header + all.map(pane => describePane(pane, cwd)).join('\n'))
  }

  if (name === 'open') return open($, args)

  const { frontmost, panes: all } = await panes($)
  const pane = findPane(all, String(args.pane ?? ''))

  if (name === 'read') {
    const scope = args.scope === 'scrollback' ? 'scrollback' : 'screen'
    const lines = typeof args.lines === 'number' && args.lines > 0 ? Math.floor(args.lines) : 60
    const screen = await screenOf($, pane, scope)
    const mark = showsPermissionDialog(screen) ? `${DIALOG_MARK}\n` : ''
    if (args.since === true && lastRead.has(pane.id)) {
      const fresh = unseen(lastRead.get(pane.id) ?? '', screen)
      lastRead.set(pane.id, screen)
      return reply(`${headline(pane)}\n${mark}${fresh ? tail(fresh, lines).text : '[nothing new]'}`)
    }
    lastRead.set(pane.id, screen)
    const kept = tail(screen, lines)
    const note = kept.dropped > 0 ? `[${kept.dropped} earlier lines]\n` : ''
    return reply(`${headline(pane)}\n${mark}${note}${kept.text}`)
  }

  if (name === 'wait') {
    const seconds = Math.min(WAIT_MAX, typeof args.timeout === 'number' && args.timeout > 0 ? args.timeout : WAIT_DEFAULT)
    if (args.idle === true) {
      if (!pane.session) return reply('No Claude session runs in that pane.', true)
      const report = await rested($, anchorOf(pane), seconds)
      const outcome = report.state === 'working' ? `still working after ${seconds}s` : 'stopped working'
      return reply(`${headline({ ...pane, report })}: ${outcome}`)
    }
    if (typeof args.text !== 'string' || !args.text) return reply('wait needs text or idle', true)
    const deadline = Date.now() + seconds * 1000
    const isMatch = matcher(args.text)
    while (Date.now() < deadline) {
      const screen = await screenOf($, pane, 'screen')
      const hit = screen.split('\n').filter(isMatch)
      if (hit.length > 0) return reply(`${headline(pane)}: ${hit.slice(-3).join(' | ')}`)
      await $.process.run(['sleep', TEXT_POLL])
    }
    return reply(`${headline(pane)}: no "${args.text}" after ${seconds}s`)
  }

  if (name === 'type' || name === 'key') {
    const refusal = refuseInput(pane, frontmost, args.evenIfFocused)
    if (refusal) return reply(refusal, true)
    const asksPermission = pane.report?.kind === 'permission' || showsPermissionDialog(tail(await screenOf($, pane, 'screen'), 40).text)
    if (args.userApproved !== true && asksPermission)
      return reply(
        'That pane shows a permission dialog, which is the user\'s to answer. Ask them on your board; pass userApproved only once they approved this exact prompt.',
        true,
      )
    const at = anchorOf(pane)
    if (name === 'type') {
      const typed = text(args.text)
      if (typed) await paste($, at, typed)
      if (args.enter === true) await press($, at, 'enter')
      return reply(`Typed into ${pane.id}${args.enter === true ? ' and pressed Enter' : ''}.`)
    }
    const pressed = chord(String(args.key), text(args.modifiers))
    await press($, at, pressed)
    return reply(`Pressed ${pressed} in ${pane.id}.`)
  }

  if (name === 'tab') {
    const title = tabTitle(text(args.title), isTabColor(args.color) ? args.color : undefined)
    await rex($, ['window', 'rename', '-s', pane.rexSession, pane.window, title])
    return reply(title ? `Tab: ${title}` : 'Tab title cleared.')
  }

  if (name === 'focus') return reply(await focus($, pane))

  if (name === 'close') {
    if (pane.isThisSession) return reply('That pane is the one this session runs in.', true)
    await rex($, ['block', 'close', '-s', pane.rexSession, pane.id])
    return reply(`Closed ${pane.id}.`)
  }

  return reply(`unknown tool ${name}`, true)
}

async function registerTools($: EngineInterface) {
  for (const tool of TOOLS) await $.tool.register({ ...tool, inputSchema: { ...tool.inputSchema } })
}

async function answer($: EngineInterface, name: string, e: Record<string, unknown>) {
  try {
    return await serve($, name, e)
  } catch (err) {
    return reply(err instanceof Error ? err.message : String(err), true)
  }
}

async function raise($: EngineInterface, note: { title?: string; message: string }) {
  if ((await $.env.get('TERM_PROGRAM')) !== 'rex') return
  const launched = (await $.settings.read({ source: 'flag' })) as { preferredNotifChannel?: string }
  if (launched.preferredNotifChannel === 'notifications_disabled') return
  const { frontmost, panes: all } = await panes($)
  const own = all.find(pane => pane.isThisSession)
  if (!own || isUnderTheUser(own, frontmost)) return
  await $.process.run(['terminal-notifier', ...notification(own, note)])
}

export const register: Register = on => {
  on('classic.Notification', async ($, e, next) => {
    if (needsTheUser(e.notification_type)) await raise($, { title: e.title, message: e.message })
    return next(e)
  }).catch(($, e, next) => next(e))

  on('classic.UserPromptSubmit', async ($, e, next) => {
    const result = await next(e)
    const own = await ownPane($).catch(() => undefined)
    if (!own) return result
    if (own.session.nameSource === 'user' && own.session.name) {
      if (tabName(own.window.label) !== own.session.name) await label($, own, own.session.name)
      return result
    }
    if (!isUnnamed(own.window)) return { ...result, sessionTitle: tabName(own.window.label) }
    return { ...result, additionalContext: [...(result.additionalContext ?? []), NAME_THE_SESSION] }
  }).catch(($, e, next) => next(e))

  on('session.start', async ($, e, next) => {
    await registerTools($)
    return next(e)
  })

  on('agent.spawn', async ($, e, next) => {
    const started = await next(e)
    if (started.agentId && (await $.env.get('REX_BLOCK'))) void inTurn(() => showAgents($))
    return started
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const ran = await next(e)
    const output = (ran.result as { backgroundOutputPath?: string } | undefined)?.backgroundOutputPath
    if (output && (await $.env.get('REX_BLOCK'))) watch($, { command: e.command, title: e.description ?? e.command, output })
    return ran
  })

  on('tool.call', { tool: /^mcp__rex__/ }, async ($, e) => {
    const call = e as Record<string, unknown>
    return answer($, String(call.tool).slice(PREFIX.length), call)
  }).catch(() => reply('the rex tool failed', true))

  on('tool.check', async ($, e, next) => {
    if (READ_ONLY.has(e.tool)) return { decision: 'allow', reason: 'Reading Rex panes changes nothing.' }
    if (e.tool === TOOL('name')) return { decision: 'allow', reason: 'A session names itself.' }
    return next(e)
  }).catch(($, e, next) => next(e))
}
