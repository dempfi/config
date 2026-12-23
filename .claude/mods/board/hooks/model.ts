import type { Board, BoardAction, BoardRequest, Item, Section } from '../types'

export const EMPTY: Board = { nextId: 1, items: [] }

export const MAX_OPTIONS = 6

export const ACTIONS = [
  'plan',
  'add',
  'start',
  'done',
  'ask',
  'wait',
  'stream',
  'note',
  'remove',
  'clear_done',
  'batch',
  'show',
] as const satisfies readonly BoardAction[]

export type Request = BoardRequest

export type Outcome = { board: Board; said: string } | { error: string }

export type Ran = { board: Board; lines: string[]; asked: Item[] }

type Fields = Omit<Item, 'id' | 'status' | 'by' | 'section'>

function fresh(board: Board, fields: Omit<Item, 'id'>): Board {
  return { nextId: board.nextId + 1, items: [...board.items, { ...fields, id: board.nextId }] }
}

function isLive(item: Item) {
  return item.section === 'state' || item.status !== 'done'
}

function keyed(board: Board, key: string | undefined) {
  if (!key) return undefined
  const all = board.items.filter(item => item.key === key)
  return all.find(isLive) ?? all.at(-1)
}

function target(board: Board, request: Request) {
  return keyed(board, request.key?.trim()) ?? board.items.find(item => item.id === request.id)
}

function named(request: Request) {
  return request.key?.trim() ? `"${request.key.trim()}"` : `#${request.id}`
}

function replace(board: Board, id: number, change: (item: Item) => Item): Board {
  return { ...board, items: board.items.map(item => (item.id === id ? change(item) : item)) }
}

function needText(request: Request) {
  const text = request.text?.trim()
  return text ? text : null
}

function optional(request: Request) {
  const options = (request.options ?? []).map(option => option.trim()).filter(Boolean).slice(0, MAX_OPTIONS)
  return {
    ...(request.key?.trim() ? { key: request.key.trim() } : {}),
    ...(request.detail?.trim() ? { detail: request.detail.trim() } : {}),
    ...(options.length > 0 ? { options } : {}),
    ...(request.draft?.trim() ? { draft: request.draft.trim() } : {}),
    ...(request.who?.trim() ? { who: request.who.trim() } : {}),
    ...(typeof request.at === 'number' ? { at: request.at } : {}),
  }
}

function put(board: Board, section: Section, fields: Fields, verb: string): Outcome {
  const held = keyed(board, fields.key)
  if (held && held.section === section && isLive(held)) {
    if (section === 'stream') return { board: replace(board, held.id, () => ({ ...held, ...fields })), said: `Updated #${held.id}.` }
    const { detail, options, draft, who, ...kept } = held
    return { board: replace(board, held.id, () => ({ ...kept, ...fields })), said: `Updated #${held.id}.` }
  }
  const status = section === 'state' ? 'done' : 'open'
  return { board: fresh(board, { ...fields, section, status, by: 'claude' }), said: `${verb} #${board.nextId}.` }
}

export function progress(board: Board) {
  const steps = inSection(board, 'claude')
  const done = steps.filter(item => item.status === 'done').length
  const asks = waiting(board).length
  return `${done}/${steps.length} done${asks ? ` · ${asks} waiting on the user` : ''}`
}

export function apply(board: Board, request: Request): Outcome {
  switch (request.action) {
    case 'show':
      return { board, said: summary(board) }
    case 'batch':
      return { error: 'a batch runs through applyMany' }
    case 'plan': {
      const steps = (request.items ?? []).map(step => step.trim()).filter(Boolean)
      if (steps.length === 0) return { error: 'plan needs items' }
      let next: Board = {
        ...board,
        items: board.items.filter(item => item.section !== 'claude' || item.status === 'done'),
      }
      for (const step of steps) next = fresh(next, { section: 'claude', text: step, status: 'open', by: 'claude' })
      return { board: next, said: `Planned ${steps.length} steps.` }
    }
    case 'add': {
      const text = needText(request)
      if (!text) return { error: 'add needs text' }
      return put(board, 'claude', { text, ...optional(request) }, 'Added')
    }
    case 'ask': {
      const text = needText(request)
      if (!text) return { error: 'ask needs text' }
      const outcome = put(board, 'you', { text, ...optional(request) }, 'Asked')
      return 'error' in outcome || outcome.said.startsWith('Updated')
        ? outcome
        : { ...outcome, said: `${outcome.said.slice(0, -1)}; the answer arrives as a message from the board.` }
    }
    case 'wait': {
      const text = needText(request)
      if (!text) return { error: 'wait needs text' }
      return put(board, 'others', { text, ...optional(request) }, 'Waiting')
    }
    case 'stream': {
      const text = needText(request)
      if (!text) return { error: 'stream needs text' }
      return put(board, 'stream', { text, ...optional(request) }, 'Tracking')
    }
    case 'note': {
      const text = needText(request)
      if (!text) return { error: 'note needs text' }
      return put(board, 'state', { text, ...optional(request) }, 'Noted')
    }
    case 'start': {
      const item = target(board, request)
      if (!item || item.section !== 'claude') return { error: `no step ${named(request)}` }
      const next: Board = {
        ...board,
        items: board.items.map(one =>
          one.section === 'claude' && one.status === 'active' ? { ...one, status: 'open' } : one,
        ),
      }
      return { board: replace(next, item.id, one => ({ ...one, status: 'active' })), said: `Started #${item.id}.` }
    }
    case 'done': {
      const item = target(board, request)
      if (!item) return { error: `no item ${named(request)}` }
      return { board: replace(board, item.id, one => ({ ...one, status: 'done' })), said: `Done #${item.id}.` }
    }
    case 'remove': {
      const item = target(board, request)
      if (!item) return { error: `no item ${named(request)}` }
      return { board: { ...board, items: board.items.filter(one => one.id !== item.id) }, said: `Removed #${item.id}.` }
    }
    case 'clear_done': {
      const kept = board.items.filter(isLive)
      return { board: { ...board, items: kept }, said: `Cleared ${board.items.length - kept.length} finished items.` }
    }
  }
}

export function applyMany(board: Board, ops: Request[]): Ran {
  let current = board
  const lines: string[] = []
  const askedIds = new Set<number>()
  ops.forEach((op, index) => {
    const tag = `${index + 1}. ${op.action}${op.key ? ` ${op.key}` : ''}`
    if (op.action === 'batch' || op.action === 'show') {
      lines.push(`${tag}: failed, ${op.action} cannot run inside a batch`)
      return
    }
    const outcome = apply(current, op)
    if ('error' in outcome) {
      lines.push(`${tag}: failed, ${outcome.error}`)
      return
    }
    if (op.action === 'ask' && !outcome.said.startsWith('Updated')) askedIds.add(current.nextId)
    current = outcome.board
    lines.push(`${tag}: ${outcome.said.split(';')[0]}`)
  })
  const asked = current.items.filter(item => askedIds.has(item.id))
  return { board: current, lines, asked }
}

export function answer(board: Board, id: number, reply: string): Outcome {
  const item = board.items.find(one => one.id === id)
  if (!item || item.section !== 'you') return { error: `no item #${id} waits on the user` }
  if (item.status === 'done') return { error: `#${id} is already settled` }
  const text = reply.trim()
  const named = item.key ? `#${id} (key ${item.key})` : `#${id}`
  const said = text
    ? `The user answered board item ${named} ("${item.text}"): ${text}`
    : `The user marked board item ${named} done: ${item.text}`
  return {
    board: replace(board, id, one => ({ ...one, status: 'done', ...(text ? { answer: text } : {}) })),
    said,
  }
}

export function userAdd(board: Board, section: Section, text: string): Outcome {
  const clean = text.trim()
  if (!clean) return { error: 'nothing to add' }
  const status = section === 'state' ? 'done' : 'open'
  return { board: fresh(board, { section, text: clean, status, by: 'user' }), said: `Added #${board.nextId}.` }
}

export function inSection(board: Board, section: Section) {
  return board.items.filter(item => item.section === section)
}

export function waiting(board: Board) {
  return inSection(board, 'you').filter(item => item.status !== 'done')
}

function line(item: Item) {
  const mark = item.status === 'done' ? 'x' : item.status === 'active' ? '>' : ' '
  const key = item.key ? ` [${item.key}]` : ''
  const who = item.who ? ` (${item.who})` : ''
  const answered = item.answer ? ` -> ${item.answer}` : ''
  const mine = item.by === 'user' ? ' (user)' : ''
  return `  [${mark}] #${item.id}${key} ${item.text}${who}${answered}${mine}`
}

const WORK_TOOLS = ['Bash', 'Agent', 'Task', 'SendMessage', 'Edit', 'Write', 'NotebookEdit']

export function isWork(tool: string) {
  return WORK_TOOLS.includes(tool) || (tool.startsWith('mcp__') && !tool.startsWith('mcp__board__'))
}

export function parseRequests(text: string): Request[] | { error: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { error: 'the file is not JSON' }
  }
  const ops = Array.isArray(parsed) ? parsed : (parsed as { ops?: unknown } | null)?.ops
  if (!Array.isArray(ops)) return { error: 'the file holds no "ops" list' }
  const bad = ops.findIndex(op => typeof (op as { action?: unknown } | null)?.action !== 'string')
  if (bad >= 0) return { error: `op ${bad + 1} in the file has no action` }
  return ops as Request[]
}

export function stamped(request: Request, now: number): Request {
  const ops = request.ops?.map(op => stamped(op, now))
  const at = request.action === 'stream' && typeof request.at !== 'number' ? { at: now } : {}
  return { ...request, ...at, ...(ops ? { ops } : {}) }
}

export function ago(at: number, now: number) {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

export function liveStreams(board: Board) {
  return inSection(board, 'stream')
    .filter(item => item.status !== 'done')
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || b.id - a.id)
}

const BRIEF_LINES = 25
const BRIEF_WIDTH = 120

function tag(item: Item) {
  return item.key ? `[${item.key}]` : `#${item.id}`
}

function newest(items: Item[]) {
  return [...items].sort((a, b) => b.id - a.id)
}

export function brief(board: Board, now: number, cap = BRIEF_LINES) {
  const live = (section: Section) => newest(inSection(board, section).filter(item => item.status !== 'done'))
  const asks = live('you')
  const streams = liveStreams(board)
  const steps = inSection(board, 'claude')
  const finished = steps.filter(item => item.status === 'done').length
  const others = live('others')
  const notes = newest(inSection(board, 'state'))
  const lines: string[] = []
  if (asks.length) lines.push('Waiting on the user:', ...asks.map(item => `- ${item.text} ${tag(item)}`))
  if (streams.length)
    lines.push(
      'Workstreams, most recently active first:',
      ...streams.map(
        item => `- ${item.text} ${tag(item)}${item.who ? ` (${item.who})` : ''}${typeof item.at === 'number' ? ` · ${ago(item.at, now)}` : ''}`,
      ),
    )
  if (steps.length)
    lines.push(
      `Plan${finished ? `, ${finished} done` : ''}:`,
      ...steps
        .filter(item => item.status !== 'done')
        .map(item => `${item.status === 'active' ? '>' : '-'} ${item.text} ${tag(item)}`),
    )
  if (others.length) lines.push('Waiting on others:', ...others.map(item => `- ${item.text} ${tag(item)}${item.who ? ` (${item.who})` : ''}`))
  if (notes.length) lines.push('Notes, newest first:', ...notes.map(item => `- ${item.text} ${tag(item)}`))
  const clipped = lines.map(text => (text.length > BRIEF_WIDTH ? `${text.slice(0, BRIEF_WIDTH - 1)}…` : text))
  if (clipped.length <= cap) return clipped.join('\n')
  const kept = clipped.slice(0, cap - 1)
  return [...kept, `… ${clipped.length - kept.length} more lines (board show)`].join('\n')
}

export function pulse(board: Board, now: number) {
  const streams = liveStreams(board).length
  const steps = inSection(board, 'claude')
  const asks = waiting(board).length
  const others = inSection(board, 'others').filter(item => item.status !== 'done').length
  const parts = [
    ...(typeof board.changedAt === 'number' ? [`last change ${ago(board.changedAt, now)}`] : []),
    ...(streams ? [`${streams} workstream${streams === 1 ? '' : 's'}`] : []),
    ...(steps.length ? [`plan ${steps.filter(item => item.status === 'done').length}/${steps.length}`] : []),
    ...(asks ? [`${asks} waiting on the user`] : []),
    ...(others ? [`${others} waiting on others`] : []),
  ]
  return `Board: ${parts.join(' · ') || 'notes only'}`
}

export function summary(board: Board) {
  const parts: string[] = []
  const streams = inSection(board, 'stream')
  if (streams.length) parts.push('Workstreams:', ...streams.map(line))
  const claude = inSection(board, 'claude')
  const you = inSection(board, 'you')
  const others = inSection(board, 'others')
  const state = inSection(board, 'state')
  if (claude.length) parts.push('Claude:', ...claude.map(line))
  if (you.length) parts.push('Waiting on the user:', ...you.map(line))
  if (others.length) parts.push('Waiting on others:', ...others.map(line))
  if (state.length) parts.push('State:', ...state.map(item => `  - #${item.id}${item.key ? ` [${item.key}]` : ''} ${item.text}`))
  return parts.length ? parts.join('\n') : 'The board is empty.'
}
