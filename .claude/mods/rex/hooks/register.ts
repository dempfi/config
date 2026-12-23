import type { EngineInterface, Register } from 'claude-code'
import {
  type Pane,
  type PlacedPane,
  type RawPane,
  type SessionRecord,
  describePane,
  findPane,
  headline,
  isUnderTheUser,
  joinPanes,
  parsePs,
  showsPermissionDialog,
  TAB_COLORS,
  clean,
  isTabColor,
  matcher,
  needsTheUser,
  notification,
  tabTitle,
  tail,
  unseen,
} from './panes.ts'
import {
  type Anchor,
  type Client,
  PLACES,
  type View,
  appSessions,
  chord,
  isPlace,
  openCommand,
  placedPanes,
  screenRows,
} from './rex.ts'

const PREFIX = 'mcp__rex__'
const TOOL = (name: string) => `${PREFIX}${name}`
const READ_ONLY = new Set([TOOL('panes'), TOOL('read'), TOOL('wait')])
const REX_APP = 'com.superlogical.rex'
const IDLE_POLL = '3'
const TEXT_POLL = '5'
const WAIT_DEFAULT = 120
const WAIT_MAX = 600
const DIALOG_MARK = '[permission dialog on screen]'

const lastRead = new Map<string, string>()

const PANE = { type: 'string', description: 'tty (ttys002), Claude session name, or pane id' }

const TOOLS = [
  {
    name: 'panes',
    description:
      'Rex panes, one per line: tty, what runs there (Claude session and status, or the program), <Rex session>:<tab> (* in front), title, and the cwd when it differs from yours.',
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
      'Waits until a pane shows text (plain, or /regex/), or until the Claude session in it stops working (idle: true), up to timeout seconds (120 by default, 600 at most). Returns what it saw.',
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

const anchorOf = (pane: PlacedPane): Anchor => ({ session: pane.rexSession, block: pane.id })

async function isRexFrontmost($: EngineInterface) {
  const front = await $.process.run(['lsappinfo', 'front'])
  const info = await $.process.run(['lsappinfo', 'info', '-only', 'bundleid', front.stdout.trim()])
  return info.stdout.includes(`"${REX_APP}"`)
}

async function running($: EngineInterface, placed: PlacedPane): Promise<RawPane> {
  const [{ foreground }, { title }] = await Promise.all([
    blockCall<{ foreground?: { pid: number; cwd?: string } | null }>($, anchorOf(placed), 'process'),
    blockCall<{ title?: string }>($, anchorOf(placed), 'title'),
  ])
  return { ...placed, title: title ?? '', cwd: foreground?.cwd ?? '', foregroundPid: foreground?.pid }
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

async function serve($: EngineInterface, name: string, args: Record<string, unknown>) {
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
    const deadline = Date.now() + seconds * 1000
    if (args.idle === true) {
      const session = pane.session
      if (!session) return reply('No Claude session runs in that pane.', true)
      while (Date.now() < deadline) {
        const now = (await sessionRecords($)).find(record => record.sessionId === session.id)
        if (now?.status !== 'busy') return reply(`${session.name ?? session.id} (${now?.status ?? 'ended'}): stopped working`)
        await $.process.run(['sleep', IDLE_POLL])
      }
      return reply(`${headline(pane)}: still working after ${seconds}s`)
    }
    if (typeof args.text !== 'string' || !args.text) return reply('wait needs text or idle', true)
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
    if (args.userApproved !== true && showsPermissionDialog(tail(await screenOf($, pane, 'screen'), 40).text))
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

  on('session.start', async ($, e, next) => {
    await registerTools($)
    return next(e)
  })

  on('tool.call', { tool: /^mcp__rex__/ }, async ($, e) => {
    const call = e as Record<string, unknown>
    return answer($, String(call.tool).slice(PREFIX.length), call)
  }).catch(() => reply('the rex tool failed', true))

  on('tool.check', async ($, e, next) => {
    if (READ_ONLY.has(e.tool)) return { decision: 'allow', reason: 'Reading Rex panes changes nothing.' }
    return next(e)
  }).catch(($, e, next) => next(e))
}
