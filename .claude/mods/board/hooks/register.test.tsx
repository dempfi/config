import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const PANE = {
  plugin: 'board',
  component: 'Pane',
  requestId: 'board',
  surface: 'terminal',
  props: {
    title: 'Board',
    isFocused: false,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const ORIGIN = { kind: 'composer' } as const

const COMPOSE = {
  model: 'claude-test',
  promptModel: 'claude-test',
  surfaces: ['terminal'],
  tools: ['Bash', 'mcp__board__board'],
  outputStyle: null,
  traits: [],
} as const

type Engine = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

function engine(on: On) {
  const seen = { status: undefined as string | undefined }
  on('session.id', () => ({ value: 'session-1' }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', (_, e) => {
    seen.status = e.text
    return { value: undefined }
  })
  on('tool.call', () => ({ result: {} }))
  on('prompt.submit', (_, e) => ({ text: e.text, ...(e.context ? { context: e.context } : {}) }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'intro', scope: 'shared' }] }))
  return seen
}

async function turn($: Engine, id: string, tools: string[], agentId?: string) {
  await $.turn.start({ text: 'go', turnId: id, ...(agentId ? { agentId } : {}) })
  for (const tool of tools)
    if (tool === 'board') await $.tool.call({ tool: 'mcp__board__board', action: 'note', text: `noted in ${id}`, ...(agentId ? { agentId } : {}) })
    else await $.tool.call({ tool: 'Bash', command: 'ls', ...(agentId ? { agentId } : {}) })
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: id, reason: 'answer', ...(agentId ? { agentId } : {}) })
}

async function context($: Engine) {
  const sent = await $.prompt.submit({ text: 'next', wait: false, origin: ORIGIN })
  return 'context' in sent ? (sent.context ?? []).join('\n') : ''
}

test('a session with an empty board gets no prompt section, no context and no nudge', async ($, on) => {
  const seen = engine(on)
  await turn($, 't1', ['Bash'])
  expect(seen.status).toBeUndefined()
  expect(await context($)).toBe('')
  const composed = await $.prompt.compose(COMPOSE)
  expect(composed.sections.map(section => section.id)).toEqual(['intro'])
})

test('a main turn that worked without touching a non-empty board warns and reminds on the next prompt', async ($, on) => {
  const seen = engine(on)
  await $.tool.call({ tool: 'mcp__board__board', action: 'note', text: 'shipped' })
  await turn($, 't1', ['Bash'])
  expect(seen.status).toContain('Bash')
  const first = await context($)
  expect(first).toContain('Board:')
  expect(first).toContain('Bash')
  expect(first).toContain('same turn')
  expect(await context($)).not.toContain('Bash')
})

test('a turn that touched the board stays quiet and clears the warning', async ($, on) => {
  const seen = engine(on)
  await $.tool.call({ tool: 'mcp__board__board', action: 'note', text: 'shipped' })
  await turn($, 't1', ['Bash'])
  await turn($, 't2', ['Bash', 'board'])
  expect(seen.status).toBeUndefined()
  await context($)
  expect(await context($)).not.toContain('same turn')
})

test('a subagent turn never counts toward the nudge', async ($, on) => {
  const seen = engine(on)
  await $.tool.call({ tool: 'mcp__board__board', action: 'note', text: 'shipped' })
  await turn($, 'a1', ['Bash'], 'agent-1')
  expect(seen.status).toBeUndefined()
})

test('the prompt carries the full board once, then only the pulse until the board changes outside the model', async ($, on) => {
  engine(on)
  await $.tool.call({ tool: 'mcp__board__board', action: 'stream', key: 'stream:x', text: 'X · rolling out' })
  const first = await context($)
  expect(first).toContain('X · rolling out [stream:x]')
  const second = await context($)
  expect(second).toContain('1 workstream')
  expect(second).not.toContain('X · rolling out')
})

test('a board with items adds the keep-current rule to the system prompt', async ($, on) => {
  engine(on)
  await $.tool.call({ tool: 'mcp__board__board', action: 'note', text: 'shipped' })
  const composed = await $.prompt.compose(COMPOSE)
  const added = composed.sections.at(-1)
  expect(added?.id).toBe('board:keep-current')
  expect(added?.scope).toBe('session')
  expect(added?.text).toContain('same turn')
})

test('a stream sent without a time is stamped with the time it arrived', async ($, on) => {
  engine(on)
  await $.tool.call({ tool: 'mcp__board__board', action: 'batch', ops: [{ action: 'stream', key: 's', text: 'S · live', who: 'Sam' }] })
  const ui = await $.ui.mount(PANE)
  const row = await ui.find({ type: 'Text', text: /S · live/ })
  expect(row?.text).toContain('Sam · just now')
  await ui.unmount()
})

test('a batch read from a file applies every op in it and reports one line per op', async ($, on) => {
  engine(on)
  const files: Record<string, string> = {
    '/tmp/requests.json': JSON.stringify({
      ops: [
        { action: 'stream', key: 'stream:a', text: 'A · live', who: 'Ann', detail: 'long detail', ref: 'sync:a' },
        { action: 'note', key: 'digest', text: 'FYI' },
      ],
    }),
    '/tmp/broken.json': '{',
  }
  on('fs.read', (_, e) => {
    const text = files[e.path]
    if (text === undefined) throw new Error(`ENOENT: ${e.path}`)
    return { value: text }
  })
  const ran = await $.tool.call({ tool: 'mcp__board__board', action: 'batch', file: '/tmp/requests.json' })
  expect(JSON.stringify(ran)).toContain('1. stream stream:a: Tracking #1.')
  expect(JSON.stringify(ran)).toContain('2. note digest: Noted #2.')
  const shown = await $.tool.call({ tool: 'mcp__board__board', action: 'show' })
  expect(JSON.stringify(shown)).toContain('A · live')
  const missing = await $.tool.call({ tool: 'mcp__board__board', action: 'batch', file: '/tmp/nope.json' })
  expect(JSON.stringify(missing)).toContain('/tmp/nope.json')
  const broken = await $.tool.call({ tool: 'mcp__board__board', action: 'batch', file: '/tmp/broken.json' })
  expect(JSON.stringify(broken)).toContain('JSON')
})

test('the pane lists workstreams first, most recently active first, with owners and age', async ($, on) => {
  engine(on)
  const now = Date.now()
  await $.tool.call({
    tool: 'mcp__board__board',
    action: 'batch',
    ops: [
      { action: 'plan', items: ['step one'] },
      { action: 'stream', key: 'stream:a', text: 'A · older', who: 'Ann', at: now - 3 * 3_600_000 },
      { action: 'stream', key: 'stream:b', text: 'B · newer', who: 'Bo', detail: 'B detail text', at: now - 12 * 60_000 },
    ],
  })
  const ui = await $.ui.mount(PANE)
  const rows = (await ui.findAll({ type: 'Text' })).map(row => row.text)
  const header = rows.findIndex(text => text.startsWith('WORKSTREAMS'))
  const plan = rows.findIndex(text => text.startsWith('PLAN'))
  const newer = rows.findIndex(text => text.includes('B · newer'))
  const older = rows.findIndex(text => text.includes('A · older'))
  expect(header).toBeGreaterThanOrEqual(0)
  expect(header).toBeLessThan(plan)
  expect(newer).toBeLessThan(older)
  expect(rows[newer]).toContain('Bo · 12m ago')
  expect(rows[older]).toContain('Ann · 3h ago')
  expect(rows.some(text => text.includes('B detail text'))).toBe(false)
  await ui.unmount()
})
