import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import type { Board, BoardRequest, ChartPaint, ChartPicture, ChartRequest, ChartSpec, Item } from '../types'
import {
  CHART_KINDS,
  type Row,
  describe as describeChart,
  legend,
  render as renderChart,
  titleRows,
  validate as validateChart,
} from './chart.ts'
import { type Scene, isPainted, scene } from './scene.ts'
import {
  ACTIONS,
  EMPTY,
  type Outcome,
  type Ran,
  ago,
  answer,
  apply,
  applyMany,
  brief,
  inSection,
  isWork,
  liveStreams,
  parseRequests,
  progress,
  pulse,
  stamped,
  summary,
  userAdd,
  waiting,
} from './model.ts'

const PANE = 'board'
const TOOL = 'mcp__board__board' as const
const CHART_TOOL = 'mcp__board__chart' as const
const OPTION_KEYS = 'abcdef'
const DONE_SHOWN = 2
const RULE = '─'
const WHO_WIDTH = 14
const OWNERS_WIDTH = 24
const PINNED_CHARTS = 4
const AGE_TICK_MS = 60_000
const RULE_SECTION_ID = 'board:keep-current'
const KEEP_CURRENT =
  'Anything settled, merged, deployed, answered or newly started in a turn is reflected on the board in the same turn.'
const RULE_SECTION = [
  '# Board',
  'This session keeps a board the user watches beside the chat (the board tool): it is how they follow the work without reading the transcript.',
  `${KEEP_CURRENT} Keep state on the board, not only in chat. Each prompt carries a line on the board's state and how long since it last changed.`,
].join('\n')

const boardAtom = atom({ plugin: 'board', key: 'board' } as const, EMPTY, { shape: 'board-1' })
const expandedAtom = atom({ plugin: 'board', key: 'expanded' } as const, 0)
const stateOpenAtom = atom({ plugin: 'board', key: 'stateOpen' } as const, false)
const chartsAtom = atom({ plugin: 'board', key: 'charts' } as const, [], { shape: 'charts-1' })

const CHART_DESCRIPTION = [
  'Draws a chart the user sees under this call; use it when numbers read better as a picture.',
  'kind: line, scatter (points [[x,y]]), bar, hbar (ranked, labelled), sparkline. series: [{name?, values}] or [{name?, points}].',
  'labels: one per value, or just a few (e.g. first and last date), spread evenly. height: rows, 10 by default.',
  'pin keeps it on the board, replacing one of the same title; unpin with the title removes it.',
].join('\n')

const CHART_SCHEMA = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: [...CHART_KINDS] },
    title: { type: 'string' },
    unit: { type: 'string' },
    series: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          values: { type: 'array', items: { type: 'number' } },
          points: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
        },
      },
    },
    labels: { type: 'array', items: { type: 'string' } },
    height: { type: 'number' },
    pin: { type: 'boolean' },
    unpin: { type: 'boolean' },
  },
  required: ['kind', 'series'],
}

const BRIEF_TEXT = 60

function clip(text: string) {
  return text.length > BRIEF_TEXT ? `${text.slice(0, BRIEF_TEXT - 1)}…` : text
}

export function briefInput(tool: string, input: unknown) {
  const given = (input ?? {}) as Record<string, unknown>
  if (tool === CHART_TOOL)
    return {
      kind: given.kind,
      ...(typeof given.title === 'string' ? { title: clip(given.title) } : {}),
      ...(given.pin === true ? { pin: true } : {}),
    }
  return {
    action: given.action,
    ...(typeof given.id === 'number' ? { id: given.id } : {}),
    ...(typeof given.key === 'string' ? { key: clip(given.key) } : {}),
    ...(typeof given.text === 'string' ? { text: clip(given.text) } : {}),
    ...(Array.isArray(given.items) ? { items: `${given.items.length} steps` } : {}),
    ...(Array.isArray(given.ops) ? { ops: `${given.ops.length} ops` } : {}),
    ...(typeof given.file === 'string' ? { file: clip(given.file) } : {}),
  }
}

function specOf(request: ChartRequest): ChartSpec {
  return {
    kind: request.kind,
    series: request.series,
    ...(request.title ? { title: request.title } : {}),
    ...(request.labels ? { labels: request.labels } : {}),
    ...(request.unit ? { unit: request.unit } : {}),
    ...(request.height ? { height: request.height } : {}),
  }
}

const CHART_DIR = '/tmp/claude-charts'
const LABEL_SCALE = 0.8
const PIXEL_SCALE = 2

type Font = { family: string; size: number; heightAdjust: number; labelScale: number }
type Painted = { file: string; columns: number; rows: number }

const PAINT_TICK_MS = 200

let terminalFont: Font | undefined
let isDraining = false
const ready = new Map<string, Painted>()
const pending = new Set<string>()
const queue: { drawn: Scene; font: Font; key: string }[] = []

function hash(text: string) {
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0
  return h.toString(36)
}

async function rexSetting($: EngineInterface, name: string) {
  const shown = await $.process.run(['defaults', 'read', 'com.superlogical.rex', `Workspace.${name}`]).catch(() => null)
  return shown?.exitCode === 0 ? shown.stdout.trim() : ''
}

async function fontOf($: EngineInterface) {
  if (!terminalFont) {
    const [family, size, heightPercent] = await Promise.all([
      rexSetting($, 'terminalFontName'),
      rexSetting($, 'terminalFontPointSize'),
      rexSetting($, 'terminalCellHeightPercent'),
    ])
    terminalFont = {
      family: family || 'Menlo',
      size: Number(size) || 13,
      heightAdjust: Number(heightPercent) / 100,
      labelScale: LABEL_SCALE,
    }
  }
  return terminalFont
}

async function paintFile($: EngineInterface, drawn: Scene, font: Font, file: string) {
  const isThere = await $.fs
    .stat(file)
    .then(stat => stat.kind === 'file')
    .catch(() => false)
  if (isThere) return true
  await $.process.run(['mkdir', '-p', CHART_DIR])
  const job = file.replace(/\.png$/, '.json')
  await $.fs.write(job, JSON.stringify({ scene: drawn, font, scale: PIXEL_SCALE, out: file }))
  const ran = await $.process.run(['osascript', '-l', 'JavaScript', `${$.plugin.root}/hooks/paint.js`, job])
  return ran.exitCode === 0
}

async function drain($: EngineInterface) {
  if (isDraining || queue.length === 0) return
  isDraining = true
  try {
    while (queue.length > 0) {
      const job = queue.shift()
      if (!job) break
      const file = `${CHART_DIR}/${job.key}.png`
      const isDone = await paintFile($, job.drawn, job.font, file).catch(() => false)
      if (isDone) ready.set(job.key, { file, columns: job.drawn.columns, rows: job.drawn.rows })
      pending.delete(job.key)
    }
  } finally {
    isDraining = false
  }
  $.ui.invalidate('ui.render')
}

function artFor(spec: ChartSpec, width: number) {
  if (!isPainted(spec) || !terminalFont) return null
  const drawn = scene(spec, width)
  const font = terminalFont
  const key = hash(JSON.stringify([drawn, font]))
  const done = ready.get(key)
  if (done) return done
  if (!pending.has(key)) {
    pending.add(key)
    queue.push({ drawn, font, key })
  }
  return 'drawing' as const
}

async function startPainter($: EngineInterface) {
  await fontOf($)
  $.clock.every(PAINT_TICK_MS, () => void drain($))
}

async function paintFor($: EngineInterface, { spec, columns }: ChartPaint): Promise<ChartPicture | null> {
  if (!isPainted(spec)) return null
  const font = await fontOf($)
  const drawn = scene(spec, columns)
  const key = hash(JSON.stringify([drawn, font]))
  const known = ready.get(key)
  if (known) return { ...known, legend: legend(spec) }
  const file = `${CHART_DIR}/${key}.png`
  const isDone = await paintFile($, drawn, font, file).catch(() => false)
  if (!isDone) return null
  const painted = { file, columns: drawn.columns, rows: drawn.rows }
  ready.set(key, painted)
  return { ...painted, legend: legend(spec) }
}

type Elements = ReturnType<EngineInterface['ui']['resolve']>

function textRows(els: Elements, rows: Row[], prefix: string) {
  const { Text } = els
  return rows.map((row, index) => (
    <Text key={`${prefix}${index}`} wrap="truncate-end">
      {row.map(piece => (
        <Text color={piece.color} dimColor={piece.dim === true}>
          {piece.text}
        </Text>
      ))}
    </Text>
  ))
}

function chartTree(els: Elements, spec: ChartSpec, width: number, prefix: string, art: Painted | 'drawing' | null) {
  const { Box, Text } = els
  const Image = 'Image' in els ? els.Image : undefined
  if (art === 'drawing' && Image)
    return (
      <Box flexDirection="column">
        {textRows(els, titleRows(spec), `${prefix}h`)}
        <Text dimColor>drawing…</Text>
      </Box>
    )
  if (!art || art === 'drawing' || !Image) return <Box flexDirection="column">{textRows(els, renderChart(spec, width), prefix)}</Box>
  return (
    <Box flexDirection="column">
      {textRows(els, titleRows(spec), `${prefix}h`)}
      <Box flexShrink={0}>
        <Image
          key={`${prefix}chart`}
          source={{ file: art.file, format: 'png' }}
          columns={art.columns}
          rows={art.rows}
          alt={`${spec.kind} chart${spec.title ? `: ${spec.title}` : ''}`}
        />
      </Box>
      {textRows(els, legend(spec), `${prefix}f`)}
    </Box>
  )
}

async function chartsKey($: EngineInterface) {
  return `charts:${String(await $.session.id())}`
}

async function pinChart($: EngineInterface, spec: ChartSpec, isUnpin: boolean) {
  const charts = await update($, chartsAtom, current => {
    const rest = (current ?? []).filter(one => (one.title ?? '') !== (spec.title ?? ''))
    return isUnpin ? rest : [...rest, spec].slice(-PINNED_CHARTS)
  })
  await $.store.set(await chartsKey($), charts)
  if (!isUnpin) await openPane($)
}

const DESCRIPTION = [
  'The checklist the user watches beside this session; keep it true.',
  'plan {items} lists a task\'s steps; start/done {id} as you go; add {text} a found step.',
  'ask {text, detail?, options?, draft?}: a decision only the user can make, parked so you keep working; detail is markdown evidence; draft is a message the user sends themselves, shown with a copy button; the answer arrives later as a board message.',
  'wait {text, who?}: something blocked on another person or system. note {text, detail?}: a settled outcome.',
  'stream {key, text, who?, detail?, at?}: a parallel workstream, upserted by key. text "<code> <name> · <one-line status>"; who the owners; detail markdown with status, next steps, recent activity and links; at the epoch ms of its last activity, now when left out. A stream update changes only the fields it sends; done {key} closes it.',
  'ask/wait/note/add sent again under a live key replace the item: detail, options, draft and who left out are cleared.',
  'text is always a short title (under 60 characters) shown on one line; everything else goes in detail, shown when the user expands it.',
  'key (any action): your own stable id. ask/wait/note/add under the key of a live item updates it in place; done/remove/start take key or id; answers name the key.',
  'batch {ops: [requests]} applies many in one call, one result line each; batch {file: "<absolute path>"} applies the ops of a JSON file ({"ops": [requests]}) the same way, so long requests need not be retyped. remove {id}, clear_done tidy. show returns the whole board.',
].join('\n')

const REQUEST_PROPERTIES = {
  action: { type: 'string', enum: [...ACTIONS] },
  key: { type: 'string' },
  items: { type: 'array', items: { type: 'string' } },
  text: { type: 'string' },
  detail: { type: 'string' },
  options: { type: 'array', items: { type: 'string' } },
  draft: { type: 'string' },
  who: { type: 'string' },
  at: { type: 'number' },
  id: { type: 'number' },
}

const SCHEMA = {
  type: 'object',
  properties: {
    ...REQUEST_PROPERTIES,
    ops: { type: 'array', items: { type: 'object', properties: REQUEST_PROPERTIES, required: ['action'] } },
    file: { type: 'string' },
  },
  required: ['action'],
}

async function storeKey($: EngineInterface) {
  return `board:${String(await $.session.id())}`
}

async function showStatus($: EngineInterface, _board: Board) {
  $.ui.status(undefined)
}

async function openPane($: EngineInterface) {
  return $.ui.open({ id: PANE, title: 'Board', backgroundColor: 'transparent' })
}

type Turn = { work: Set<string>; isTouched: boolean }

let turn: Turn | undefined
let nudge: string[] | undefined
let isNewToModel = true

async function change($: EngineInterface, step: (board: Board) => Outcome, isModel = false) {
  let outcome = { error: 'no change' } as Outcome
  const board = await update($, boardAtom, current => {
    outcome = step(current ?? EMPTY)
    return 'board' in outcome ? { ...outcome.board, changedAt: Date.now() } : (current ?? EMPTY)
  })
  if ('board' in outcome && !isModel) isNewToModel = true
  if ('board' in outcome) {
    await $.store.set(await storeKey($), board)
    await showStatus($, board)
    await openPane($)
  }
  return outcome
}

async function changeMany($: EngineInterface, ops: BoardRequest[]) {
  let ran: Ran = { board: EMPTY, lines: [], asked: [] }
  const board = await update($, boardAtom, current => {
    ran = applyMany(current ?? EMPTY, ops)
    return { ...ran.board, changedAt: Date.now() }
  })
  await $.store.set(await storeKey($), board)
  await showStatus($, board)
  await openPane($)
  return ran
}

function announce($: EngineInterface, asked: Item[]) {
  if (asked.length === 0) return
  const text = asked.length === 1 ? (asked[0]?.text ?? '') : `${asked.length} new questions`
  void $.ui.notify(text, { title: 'Waiting on you' })
}

async function copyDraft($: EngineInterface, text: string, surface: Parameters<EngineInterface['ui']['copy']>[0]['surface']) {
  const copied = await $.ui.copy({ text, surface })
  $.ui.toast(copied.isCopied ? 'Draft copied' : 'Could not copy the draft')
}

async function settle($: EngineInterface, id: number, reply: string) {
  const outcome = await change($, board => answer(board, id, reply))
  if ('error' in outcome) {
    $.ui.toast(outcome.error)
    return
  }
  await update($, expandedAtom, () => 0)
  await $.prompt.submit({ text: outcome.said })
}

async function toggle($: EngineInterface, id: number) {
  await update($, expandedAtom, current => (current === id ? 0 : id))
}

async function restore($: EngineInterface) {
  const current = await read($, boardAtom)
  if (current && current.items.length > 0) return current
  const saved = (await $.store.get(await storeKey($))) as Board | undefined
  if (!saved || !Array.isArray(saved.items) || saved.items.length === 0) return current ?? EMPTY
  return update($, boardAtom, () => saved)
}

function runCommand(board: Board, args: string): Outcome | null {
  const [verb = '', ...rest] = args.trim().split(/\s+/)
  const text = rest.join(' ')
  if (verb === '' || verb === 'open') return null
  if (verb === 'add') return userAdd(board, 'you', text)
  if (verb === 'note') return userAdd(board, 'state', text)
  if (verb === 'wait') return userAdd(board, 'others', text)
  if (verb === 'clear') return apply(board, { action: 'clear_done' })
  if (verb === 'done' || verb === 'rm') {
    const id = Number(text.replace(/^#/, ''))
    if (!Number.isInteger(id)) return { error: `usage: /board ${verb} <number>` }
    return verb === 'rm' ? apply(board, { action: 'remove', id }) : apply(board, { action: 'done', id })
  }
  return { error: 'usage: /board [open | add <text> | wait <text> | note <text> | done <n> | rm <n> | clear]' }
}

export const register: Register = on => {
  on('engine.create', async (_, e, next) => {
    const built = await next(e)
    return { ...built, chart: { paint: async () => null } }
  })

  on('chart.paint', async ($, e) => ({ value: await paintFor($, e) }))

  on('session.start', async ($, e, next) => {
    await $.tool.register({ name: 'board', description: DESCRIPTION, inputSchema: SCHEMA, isDeferred: false })
    await $.tool.register({ name: 'chart', description: CHART_DESCRIPTION, inputSchema: CHART_SCHEMA, isDeferred: false })
    await startPainter($)
    const savedCharts = (await $.store.get(await chartsKey($))) as ChartSpec[] | undefined
    if (Array.isArray(savedCharts) && savedCharts.length > 0) await update($, chartsAtom, () => savedCharts)
    await $.command.register({
      name: 'board',
      description: 'Open the board, or add, note, tick off or remove an item',
      argumentHint: '[add <text> | wait <text> | note <text> | done <n> | rm <n> | clear]',
    })
    const board = await restore($)
    await showStatus($, board)
    if (board.items.length > 0) void openPane($)
    $.clock.every(AGE_TICK_MS, async () => {
      const current = await read($, boardAtom)
      if (current && liveStreams(current).length > 0) $.ui.invalidate('ui.render')
    })
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) turn = { work: new Set(), isTouched: false }
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    if (e.agentId === undefined && turn && 'tool' in e && isWork(e.tool)) turn.work.add(e.tool)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId !== undefined || !turn) return result
    const ended = turn
    turn = undefined
    if (e.reason !== 'answer') return result
    const board = await read($, boardAtom)
    if (!board || board.items.length === 0) return result
    if (ended.isTouched || ended.work.size === 0) {
      nudge = undefined
      return result
    }
    nudge = [...ended.work]
    $.ui.status(`board not updated this turn · ${nudge.join(', ')}`)
    return result
  })

  on('prompt.submit', async ($, e, next) => {
    if (e.command) return next(e)
    const board = await read($, boardAtom)
    if (!board || board.items.length === 0) return next(e)
    const now = Date.now()
    const lines = [pulse(board, now)]
    if (isNewToModel) {
      lines.push(brief(board, now))
      if (!nudge) lines.push(KEEP_CURRENT)
      isNewToModel = false
    }
    if (nudge) {
      lines.push(`The last turn ran ${nudge.join(', ')} and left the board as it was. ${KEEP_CURRENT}`)
      nudge = undefined
    }
    return next({ ...e, context: [...(e.context ?? []), lines.join('\n')] })
  })

  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    if ('messages' in result) isNewToModel = true
    return result
  })

  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    if (e.traits.includes('teammate')) return composed
    const board = await read($, boardAtom)
    if (!board || board.items.length === 0) return composed
    return { sections: [...composed.sections, { id: RULE_SECTION_ID, text: RULE_SECTION, scope: 'session' as const }] }
  })

  on('tool.call', { tool: TOOL }, async ($, e) => {
    if (!('action' in e) || !(ACTIONS as readonly string[]).includes(e.action))
      return { deny: `action must be one of ${ACTIONS.join(', ')}` }
    if (e.action === 'show') return { result: summary((await read($, boardAtom)) ?? EMPTY) }
    if (e.agentId === undefined && turn) turn.isTouched = true
    if (e.action === 'batch' && typeof e.file === 'string') {
      const file = e.file
      const text = await $.fs.read(file).catch(() => null)
      if (typeof text !== 'string') return { deny: `cannot read ${file}` }
      const ops = parseRequests(text)
      if ('error' in ops) return { deny: `${file}: ${ops.error}` }
      if (ops.length === 0) return { result: `No ops in ${file}.` }
      const ran = await changeMany($, ops.map(op => stamped(op, Date.now())))
      announce($, ran.asked)
      return { result: [...ran.lines, progress(ran.board)].join('\n') }
    }
    const request = stamped(e, Date.now())
    if (request.action === 'batch') {
      if (!Array.isArray(request.ops) || request.ops.length === 0) return { deny: 'batch needs ops' }
      const ran = await changeMany($, request.ops)
      announce($, ran.asked)
      return { result: [...ran.lines, progress(ran.board)].join('\n') }
    }
    const outcome = await change($, board => apply(board, request), true)
    if ('error' in outcome) return { deny: outcome.error }
    if (e.action === 'ask' && !outcome.said.startsWith('Updated'))
      announce($, outcome.board.items.slice(-1))
    return { result: `${outcome.said} · ${progress(outcome.board)}` }
  }).catch(() => ({ deny: 'the board failed' }))

  on('tool.check', { tool: TOOL }, async () => ({ decision: 'allow', reason: 'The board only records the plan.' })).catch(
    ($, e, next) => next(e),
  )

  on('tool.call', { tool: CHART_TOOL }, async ($, e) => {
    if (!('kind' in e)) return { deny: 'a chart needs a kind and series' }
    const spec = specOf(e)
    if (e.unpin === true) {
      await pinChart($, spec, true)
      return { result: `Unpinned "${spec.title ?? ''}" from the board.` }
    }
    const problem = validateChart(spec)
    if (problem) return { deny: problem }
    if (e.pin === true) await pinChart($, spec, false)
    return { result: describeChart(spec) + (e.pin === true ? ' · pinned' : '') }
  }).catch(() => ({ deny: 'the chart failed' }))

  on('tool.check', { tool: CHART_TOOL }, async () => ({ decision: 'allow', reason: 'A chart only draws.' })).catch(
    ($, e, next) => next(e),
  )

  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    const isChart = e.props.tool === CHART_TOOL
    if (!isChart && e.props.tool !== TOOL) return next(e)
    const quiet = e.props.isExpanded ? e : { ...e, props: { ...e.props, input: briefInput(e.props.tool, e.props.input) } }
    if (!isChart || e.props.isRunning || e.props.isErrored) return next(quiet)
    const request = e.props.input as ChartRequest
    if (request.unpin === true || validateChart(specOf(request))) return next(quiet)
    const els = $.ui.resolve(e)
    const { Box } = els
    const theirs = await next(quiet)
    const width = Math.min(120, Math.max(20, (e.viewport?.columns ?? 100) - 6))
    const spec = specOf(request)
    const art = artFor(spec, width)
    return (
      <Box flexDirection="column">
        {theirs}
        <Box flexDirection="column" paddingLeft={2} marginTop={1}>
          {chartTree(els, spec, width, 't', art)}
        </Box>
      </Box>
    )
  })

  on('command.run', { command: 'board' }, async ($, e) => {
    const board = (await read($, boardAtom)) ?? EMPTY
    const step = runCommand(board, e.args)
    if (step === null) {
      await openPane($)
      return { text: `Board: ${progress(board)}${inSection(board, 'others').some(item => item.status !== 'done') ? ' · waiting on others' : ''}` }
    }
    if ('error' in step) return { text: step.error }
    const outcome = await change($, current => runCommand(current, e.args) ?? { error: 'no change' })
    return 'error' in outcome ? { text: outcome.error } : { text: outcome.said, context: [summary(outcome.board)] }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text, Button, Markdown, Input } = els
    const board = (await read($, boardAtom)) ?? EMPTY
    const expanded = (await read($, expandedAtom)) ?? 0
    const isStateOpen = (await read($, stateOpenAtom)) ?? false
    const charts = (await read($, chartsAtom)) ?? []
    const chartWidth = Math.max(20, e.props.bodyColumns - 1)
    const arts = charts.map(chart => artFor(chart, chartWidth))

    const claude = inSection(board, 'claude')
    const finished = claude.filter(item => item.status === 'done')
    const open = claude.filter(item => item.status !== 'done')
    const asks = inSection(board, 'you')
    const openAsks = asks.filter(item => item.status !== 'done')
    const settledAsks = asks.filter(item => item.status === 'done')
    const others = inSection(board, 'others').filter(item => item.status !== 'done')
    const state = inSection(board, 'state')
    const streams = liveStreams(board)
    const now = Date.now()

    const width = Math.max(30, e.props.bodyColumns - 2)
    const fit = (text: string, room: number) =>
      text.length > room ? `${text.slice(0, Math.max(1, room - 1)).trimEnd()}…` : text

    const header = (label: string, count: string, color?: string, inset = 0) => {
      const used = inset + label.length + (count ? count.length + 1 : 0) + 1
      return (
        <Text wrap="truncate-end">
          <Text bold color={color}>
            {label}
          </Text>
          {count ? <Text dimColor>{` ${count}`}</Text> : ''}
          <Text dimColor>{` ${RULE.repeat(Math.max(0, width - used))}`}</Text>
        </Text>
      )
    }

    const step = (item: Item) =>
      item.status === 'done' ? (
        <Text key={`s${item.id}`} dimColor strikethrough wrap="truncate-end">
          {`✓ ${fit(item.text, width - 2)}`}
        </Text>
      ) : item.status === 'active' ? (
        <Text key={`s${item.id}`} color="claude" bold wrap="truncate-end">
          {`▶ ${fit(item.text, width - 2)}`}
        </Text>
      ) : (
        <Text key={`s${item.id}`} wrap="truncate-end">
          {`○ ${fit(item.text, width - 2)}`}
        </Text>
      )

    const ask = (item: Item, index: number) => {
      const isOpen = expanded === item.id
      const hotkey = index < 9 ? String(index + 1) : undefined
      const room = width - (hotkey ? 5 : 2)
      const isClipped = item.text.length > room
      return (
        <Box key={`a${item.id}`} flexDirection="column">
          <Button key={`ask-${item.id}`} plain hotkey={hotkey} onPress={() => toggle($, item.id)}>
            <Text bold={isOpen}>
              <Text color="warning">{isOpen ? '▾ ' : '▸ '}</Text>
              {fit(item.text, room)}
            </Text>
          </Button>
          {isOpen && (
            <Box
              flexDirection="column"
              borderStyle="round"
              borderColor="warning"
              paddingX={1}
              marginLeft={3}
              marginTop={1}
              marginBottom={1}
              gap={1}
            >
              {isClipped && <Text bold>{item.text}</Text>}
              {item.detail ? <Markdown key={`d${item.id}`} text={item.detail} /> : <Text dimColor>No detail.</Text>}
              {item.draft && (
                <Box key={`draft-${item.id}`} flexDirection="column" borderStyle="single" borderDimColor paddingX={1}>
                  <Text dimColor>Draft for you to send</Text>
                  <Text>{item.draft}</Text>
                </Box>
              )}
              <Box flexDirection="column">
                {(item.options ?? []).map((option, n) => (
                  <Button
                    key={`opt-${item.id}-${n}`}
                    plain
                    hotkey={OPTION_KEYS[n]}
                    onPress={() => settle($, item.id, option)}
                  >
                    {option}
                  </Button>
                ))}
                {item.draft && (
                  <Button
                    key={`copy-${item.id}`}
                    plain
                    hotkey="y"
                    onPress={press => copyDraft($, item.draft ?? '', press.surface)}
                  >
                    Copy the draft
                  </Button>
                )}
                <Button key={`done-${item.id}`} plain hotkey="x" onPress={() => settle($, item.id, '')}>
                  Done, no answer needed
                </Button>
              </Box>
              <Input
                key={`answer-${item.id}`}
                label="Answer"
                placeholder={item.options?.length ? 'or type your own' : 'type an answer'}
                submitLabel="send"
                onSubmit={value => settle($, item.id, value)}
              />
            </Box>
          )}
        </Box>
      )
    }

    const whoWidth = Math.min(WHO_WIDTH, Math.max(0, ...others.map(item => (item.who ?? '').length)))
    const other = (item: Item) => (
      <Text key={`o${item.id}`} wrap="truncate-end">
        <Text color="suggestion">{'◷ '}</Text>
        {whoWidth > 0 ? <Text bold>{`${fit(item.who ?? '', whoWidth).padEnd(whoWidth)}  `}</Text> : ''}
        {fit(item.text, width - whoWidth - 4)}
      </Text>
    )

    const note = (item: Item) => {
      const isOpen = expanded === item.id
      const hasMore = Boolean(item.detail) || item.text.length > width - 2
      const mark = hasMore ? (isOpen ? '▾ ' : '▸ ') : '• '
      return (
        <Box key={`n${item.id}`} flexDirection="column">
          <Button key={`note-${item.id}`} plain onPress={() => toggle($, item.id)}>
            <Text>
              <Text dimColor>{mark}</Text>
              {isOpen ? item.text : fit(item.text, width - 2)}
            </Text>
          </Button>
          {isOpen && item.detail && (
            <Box paddingLeft={2} marginBottom={1}>
              <Markdown key={`nd${item.id}`} text={item.detail} />
            </Box>
          )}
        </Box>
      )
    }

    const stream = (item: Item) => {
      const isOpen = expanded === item.id
      const side = [item.who ? fit(item.who, OWNERS_WIDTH) : '', typeof item.at === 'number' ? ago(item.at, now) : '']
        .filter(Boolean)
        .join(' · ')
      const room = Math.max(10, width - 2 - (side ? side.length + 2 : 0))
      const shown = isOpen ? item.text : fit(item.text, room)
      const cut = shown.indexOf(' · ')
      const name = cut > 0 ? shown.slice(0, cut) : shown
      const status = cut > 0 ? shown.slice(cut) : ''
      const pad = isOpen ? '' : ' '.repeat(Math.max(0, room - shown.length))
      const mark = item.detail ? (isOpen ? '▾ ' : '▸ ') : '• '
      return (
        <Box key={`w${item.id}`} flexDirection="column">
          <Button key={`stream-${item.id}`} plain onPress={() => toggle($, item.id)}>
            <Text wrap={isOpen ? 'wrap' : 'truncate-end'}>
              <Text dimColor>{mark}</Text>
              <Text bold>{name}</Text>
              {status}
              {pad}
              {side ? <Text dimColor>{`  ${side}`}</Text> : ''}
            </Text>
          </Button>
          {isOpen && item.detail && (
            <Box paddingLeft={2} marginBottom={1}>
              <Markdown key={`wd${item.id}`} text={item.detail} />
            </Box>
          )}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap={1} paddingX={1}>
        {streams.length > 0 && (
          <Box flexDirection="column">
            {header('WORKSTREAMS', String(streams.length))}
            {streams.map(stream)}
          </Box>
        )}
        {claude.length > 0 && (
          <Box flexDirection="column">
            {header('PLAN', `${finished.length}/${claude.length}`)}
            {finished.length > DONE_SHOWN && <Text dimColor>{`✓ ${finished.length - DONE_SHOWN} earlier steps`}</Text>}
            {finished.slice(-DONE_SHOWN).map(step)}
            {open.map(step)}
          </Box>
        )}
        <Box flexDirection="column">
          {header('DECIDE', openAsks.length ? String(openAsks.length) : '', openAsks.length ? 'warning' : undefined)}
          {openAsks.length === 0 && <Text dimColor>Nothing waits on you.</Text>}
          {openAsks.map(ask)}
          {settledAsks.slice(-DONE_SHOWN).map(item => (
            <Text key={`r${item.id}`} dimColor wrap="truncate-end">
              {`✓ ${fit(`${item.text}${item.answer ? ` → ${item.answer}` : ''}`, width - 2)}`}
            </Text>
          ))}
        </Box>
        {others.length > 0 && (
          <Box flexDirection="column">
            {header('WAITING ON OTHERS', String(others.length))}
            {others.map(other)}
          </Box>
        )}
        {charts.map((chart, index) => (
          <Box key={`c${index}`} flexDirection="column">
            {chartTree(els, chart, chartWidth, `c${index}`, arts[index] ?? null)}
          </Box>
        ))}
        {state.length > 0 && (
          <Box flexDirection="column">
            <Button key="state-toggle" plain hotkey="s" onPress={() => update($, stateOpenAtom, current => !current)}>
              {header(`${isStateOpen ? '▾' : '▸'} NOTES`, String(state.length), undefined, 3)}
            </Button>
            {isStateOpen && state.map(note)}
          </Box>
        )}
      </Box>
    )
  })
}
