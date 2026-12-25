export type PlacedPane = {
  id: string
  rexSession: string
  rexSessionLabel: string
  window: string
  tab: number
  isFront: boolean
}

export type Report = {
  state: 'idle' | 'working' | 'blocked' | 'done' | 'error' | 'ended'
  kind?: 'permission' | 'question' | 'auth'
  msg?: string
}

export type RawPane = PlacedPane & {
  title: string
  cwd: string
  foregroundPid?: number
  report?: Report
}

export function rootReport(records: (Report & { id?: string })[]): Report | undefined {
  return records.find(record => record.id === undefined)
}

export function reportText({ state, kind, msg }: Report) {
  return [kind ? `${state} on ${kind}` : state, msg].filter(Boolean).join(': ')
}

export type SessionRecord = {
  pid: number
  sessionId: string
  name?: string
  nameSource?: string
  status?: string
  kind?: string
}

export type Pane = RawPane & {
  tty?: string
  foreground?: string
  session?: { name?: string; id: string; status?: string; kind?: string }
  isThisSession: boolean
}

export function parsePs(output: string) {
  const byPid = new Map<number, { tty: string; command: string }>()
  for (const line of output.split('\n')) {
    const match = /^\s*(\d+)\s+(\S+)\s+(.*)$/.exec(line)
    if (!match?.[1] || !match[2] || match[3] === undefined) continue
    byPid.set(Number(match[1]), { tty: match[2], command: match[3].trim() })
  }
  return byPid
}

function shortTty(tty: string) {
  return tty.replace(/^\/dev\//, '')
}

export function joinPanes(
  raw: RawPane[],
  sessions: SessionRecord[],
  processes: Map<number, { tty: string; command: string }>,
  thisSessionId: string,
) {
  const sessionByTty = new Map<string, SessionRecord>()
  for (const session of sessions) {
    const tty = processes.get(session.pid)?.tty
    if (tty && tty !== '??') sessionByTty.set(tty, session)
  }
  return raw.map((pane): Pane => {
    const running = pane.foregroundPid === undefined ? undefined : processes.get(pane.foregroundPid)
    const session = running && sessionByTty.get(running.tty)
    return {
      ...pane,
      ...(running
        ? { tty: running.tty, foreground: running.command.slice(running.command.lastIndexOf('/') + 1) }
        : {}),
      ...(session
        ? { session: { name: session.name, id: session.sessionId, status: session.status, kind: session.kind } }
        : {}),
      isThisSession: session?.sessionId === thisSessionId,
    }
  })
}

export function findPane(panes: Pane[], query: string) {
  const wanted = query.trim()
  const tty = shortTty(wanted)
  const matches = panes.filter(
    pane =>
      pane.id === wanted ||
      pane.tty === tty ||
      pane.session?.name === wanted ||
      pane.session?.id === wanted,
  )
  const [match] = matches
  if (matches.length === 1 && match) return match
  if (matches.length > 1) throw new Error(`"${query}" matches ${matches.length} panes; pass a pane id`)
  throw new Error(`no pane matches "${query}"; list them with the panes tool`)
}

export function isUnderTheUser(pane: Pane, frontmost: boolean) {
  return frontmost && pane.isFront
}

const PERMISSION_DIALOG = /Do you want to [^\n?]*\?\s*\n(?:[^\n]*\n){0,3}?\s*(?:❯\s*)?1\.\s*Yes/

export function showsPermissionDialog(screen: string) {
  return PERMISSION_DIALOG.test(screen)
}

const IMAGE_CELLS = /(?:\u{10EEEE}\p{M}*)+/gu
const SIDEBAR_SHARE = 0.4
const SIDEBAR_MIN_COLUMN = 40

const CHROME = [
  /^\s*─{8,}.*$/,
  /^\s*\d[\d,.]*k? tokens\s*$/,
  /^\s*⎿\s+Tip:/,
  /AUTOMATED · /,
  /^\s*◆ [A-Z0-9-]+ /,
]

function sidebarColumn(lines: string[][]) {
  const counts = new Map<number, number>()
  let filled = 0
  for (const chars of lines) {
    if (chars.length === 0) continue
    filled++
    chars.forEach((char, column) => {
      if (char === '│' && column >= SIDEBAR_MIN_COLUMN) counts.set(column, (counts.get(column) ?? 0) + 1)
    })
  }
  let best: number | null = null
  let most = 0
  for (const [column, count] of counts)
    if (count > most) {
      best = column
      most = count
    }
  return best !== null && filled > 0 && most / filled >= SIDEBAR_SHARE ? best : null
}

function cells(line: string) {
  return line.match(/\P{M}\p{M}*/gu) ?? []
}

export function clean(text: string) {
  const lines = text.split('\n').map(cells)
  const cut = sidebarColumn(lines)
  const kept = lines
    .map(row => (cut === null ? row : row.slice(0, cut)).join('').replace(IMAGE_CELLS, '[image]').trimEnd())
    .filter(line => !CHROME.some(pattern => pattern.test(line)))
  return kept
    .join('\n')
    .replace(/^\s*│\s*$/gm, '')
    .replace(/(?:\[image\]\n\s*)+\[image\]/g, '[image]')
    .replace(/\n{3,}/g, '\n\n')
}

export function unseen(before: string, now: string) {
  const seen = new Map<string, number>()
  for (const line of before.split('\n')) if (line.trim()) seen.set(line, (seen.get(line) ?? 0) + 1)
  const fresh: string[] = []
  for (const line of now.split('\n')) {
    if (!line.trim()) continue
    const count = seen.get(line) ?? 0
    if (count > 0) seen.set(line, count - 1)
    else fresh.push(line)
  }
  return fresh.join('\n')
}

export function matcher(pattern: string) {
  const regex = /^\/(.+)\/([a-z]*)$/.exec(pattern)
  if (regex?.[1]) {
    const compiled = new RegExp(regex[1], regex[2])
    return (text: string) => compiled.test(text)
  }
  return (text: string) => text.includes(pattern)
}

export function tail(text: string, lines: number) {
  const rows = clean(text).replace(/\s+$/, '').split('\n')
  const kept = rows.slice(-lines)
  const dropped = rows.length - kept.length
  return { text: kept.join('\n'), dropped }
}

export const TAB_COLORS = {
  blue: '🔵',
  green: '🟢',
  purple: '🟣',
  orange: '🟠',
  red: '🔴',
  yellow: '🟡',
  brown: '🟤',
  black: '⚫',
  white: '⚪',
} as const

export type TabColor = keyof typeof TAB_COLORS

export function isTabColor(value: unknown): value is TabColor {
  return typeof value === 'string' && value in TAB_COLORS
}

export function tabTitle(title: string | undefined, color: TabColor | undefined) {
  const text = title?.trim() ?? ''
  const marker = color ? TAB_COLORS[color] : ''
  return [marker, text].filter(Boolean).join(' ')
}

export function tabName(label: string) {
  const marker = Object.values(TAB_COLORS).find(one => label.startsWith(`${one} `))
  return marker ? label.slice(marker.length + 1) : label
}

export function capitalized(name: string) {
  return name.slice(0, 1).toUpperCase() + name.slice(1)
}

export function renamed(label: string, name: string) {
  return label.slice(0, label.length - tabName(label).length) + name
}

export function headline(pane: Pane) {
  const who = pane.isThisSession
    ? 'this session'
    : pane.session
      ? `${pane.session.name ?? pane.session.id} (${pane.report ? reportText(pane.report) : (pane.session.status ?? 'unknown')})`
      : (pane.foreground ?? 'shell')
  return `${pane.tty ?? pane.id} ${who}`
}

const ASKS_THE_USER = new Set([
  'permission_prompt',
  'worker_permission_prompt',
  'agent_needs_input',
  'push_notification',
  'plugin_notification',
  'auth_storage_failure',
])

export function needsTheUser(notificationType: string) {
  return ASKS_THE_USER.has(notificationType)
}

export function notification(pane: Pane, note: { title?: string; message: string }) {
  return [
    '-title',
    note.title || 'Claude Code',
    '-subtitle',
    pane.session?.name ?? pane.title,
    '-message',
    note.message,
    '-group',
    `rex-pane-${pane.id}`,
    '-execute',
    `PATH=/opt/homebrew/bin:$PATH rex focus -s ${pane.rexSession} ${pane.id}; open -b com.superlogical.rex`,
  ]
}

export function describePane(pane: Pane, cwd?: string) {
  const where = `${pane.rexSessionLabel}:${pane.tab}${pane.isFront ? '*' : ''}`
  const place = pane.cwd && pane.cwd !== cwd ? ` ${pane.cwd}` : ''
  return `${headline(pane)} ${where} "${pane.title}"${place}`
}
