import { expect, test } from 'claude-code/testing'
import {
  EMPTY,
  ago,
  answer,
  apply,
  applyMany,
  brief,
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
import type { Board } from '../types'

function must(outcome: ReturnType<typeof apply>): Board {
  if ('error' in outcome) throw new Error(outcome.error)
  return outcome.board
}

test('a plan lists its steps open, numbered from one', async () => {
  const board = must(apply(EMPTY, { action: 'plan', items: ['read', 'write', ' '] }))
  expect(board.items.map(item => [item.id, item.text, item.status])).toEqual([
    [1, 'read', 'open'],
    [2, 'write', 'open'],
  ])
})

test('a new plan replaces the open steps and keeps the finished ones', async () => {
  let board = must(apply(EMPTY, { action: 'plan', items: ['a', 'b'] }))
  board = must(apply(board, { action: 'done', id: 1 }))
  board = must(apply(board, { action: 'plan', items: ['c'] }))
  expect(board.items.map(item => item.text)).toEqual(['a', 'c'])
})

test('only one step is active at a time', async () => {
  let board = must(apply(EMPTY, { action: 'plan', items: ['a', 'b'] }))
  board = must(apply(board, { action: 'start', id: 1 }))
  board = must(apply(board, { action: 'start', id: 2 }))
  expect(board.items.map(item => item.status)).toEqual(['open', 'active'])
})

test('an ask waits on the user until it is answered, and the answer names the question', async () => {
  let board = must(apply(EMPTY, { action: 'ask', text: 'Batch answers?', options: ['now', 'batch'] }))
  expect(waiting(board).length).toBe(1)
  const answered = answer(board, 1, 'now')
  if ('error' in answered) throw new Error(answered.error)
  board = answered.board
  expect(waiting(board).length).toBe(0)
  expect(board.items[0]?.answer).toBe('now')
  expect(answered.said).toContain('Batch answers?')
  expect(answered.said).toContain('now')
})

test('an ask settled with no words reads as marked done', async () => {
  const board = must(apply(EMPTY, { action: 'ask', text: 'Approve the push' }))
  const settled = answer(board, 1, '  ')
  if ('error' in settled) throw new Error(settled.error)
  expect(settled.said).toContain('marked board item #1 done')
  expect(settled.board.items[0]?.answer).toBe(undefined)
})

test('an ask cannot be answered twice, and a step is not something to answer', async () => {
  let board = must(apply(EMPTY, { action: 'ask', text: 'q' }))
  board = must(apply(board, { action: 'add', text: 'step' }))
  const first = answer(board, 1, 'yes')
  if ('error' in first) throw new Error(first.error)
  expect('error' in answer(first.board, 1, 'again')).toBe(true)
  expect('error' in answer(board, 2, 'yes')).toBe(true)
})

test('options are held to six', async () => {
  const board = must(apply(EMPTY, { action: 'ask', text: 'q', options: ['1', '2', '3', '4', '5', '6', '7'] }))
  expect(board.items[0]?.options?.length).toBe(6)
})

test('clearing finished items keeps the state record', async () => {
  let board = must(apply(EMPTY, { action: 'plan', items: ['a'] }))
  board = must(apply(board, { action: 'done', id: 1 }))
  board = must(apply(board, { action: 'note', text: 'shipped' }))
  board = must(apply(board, { action: 'clear_done' }))
  expect(board.items.map(item => item.text)).toEqual(['shipped'])
})

test('an item the user adds is marked as theirs in the summary', async () => {
  const board = must(userAdd(EMPTY, 'you', 'call the bank'))
  expect(summary(board)).toContain('#1 call the bank (user)')
})

test('a board call answers in one line: what changed and where the work stands', async () => {
  let board = must(apply(EMPTY, { action: 'plan', items: ['a', 'b', 'c'] }))
  board = must(apply(board, { action: 'done', id: 1 }))
  board = must(apply(board, { action: 'ask', text: 'push?' }))
  expect(progress(board)).toBe('1/3 done · 1 waiting on the user')
  expect(progress(EMPTY)).toBe('0/0 done')
})

test('a missing id or text is an error, not a change', async () => {
  expect('error' in apply(EMPTY, { action: 'done', id: 9 })).toBe(true)
  expect('error' in apply(EMPTY, { action: 'add', text: '  ' })).toBe(true)
  expect('error' in apply(EMPTY, { action: 'plan', items: [] })).toBe(true)
})

test('asking again under the same key updates the open ask in place', async () => {
  let board = must(apply(EMPTY, { action: 'ask', key: 'thread:P3', text: 'Reply to Juno?', options: ['yes'] }))
  board = must(
    apply(board, { action: 'ask', key: 'thread:P3', text: 'Reply to Juno now?', detail: 'new facts', options: ['yes', 'later'] }),
  )
  expect(board.items.length).toBe(1)
  expect(board.items[0]).toEqual(
    expect.objectContaining({ id: 1, key: 'thread:P3', text: 'Reply to Juno now?', detail: 'new facts', options: ['yes', 'later'] }),
  )
})

test('a key whose ask was answered asks afresh', async () => {
  let board = must(apply(EMPTY, { action: 'ask', key: 'k', text: 'q' }))
  const answered = answer(board, 1, 'yes')
  if ('error' in answered) throw new Error(answered.error)
  board = must(apply(answered.board, { action: 'ask', key: 'k', text: 'q again' }))
  expect(board.items.map(item => [item.id, item.status])).toEqual([
    [1, 'done'],
    [2, 'open'],
  ])
})

test('done and remove find an item by its key', async () => {
  let board = must(apply(EMPTY, { action: 'ask', key: 'a', text: 'q' }))
  board = must(apply(board, { action: 'wait', key: 'b', text: 'Otto creates the conversion' }))
  board = must(apply(board, { action: 'done', key: 'b' }))
  board = must(apply(board, { action: 'remove', key: 'a' }))
  expect(board.items.map(item => [item.key, item.status])).toEqual([['b', 'done']])
  expect('error' in apply(board, { action: 'remove', key: 'missing' })).toBe(true)
})

test('an item posted without a key is still found by its id', async () => {
  const board = must(apply(EMPTY, { action: 'ask', text: 'posted before keys' }))
  const removed = must(apply(board, { action: 'remove', key: 'thread:P1', id: 1 }))
  expect(removed.items.length).toBe(0)
})

test('an answer names the key the caller gave the ask', async () => {
  const board = must(apply(EMPTY, { action: 'ask', key: 'issue:LAMP-1', text: 'Close it?' }))
  const answered = answer(board, 1, 'Close')
  if ('error' in answered) throw new Error(answered.error)
  expect(answered.said).toContain('key issue:LAMP-1')
})

test('what waits on someone else is not waiting on the user', async () => {
  const board = must(apply(EMPTY, { action: 'wait', text: 'Sign-up count', who: 'Wren' }))
  expect(waiting(board).length).toBe(0)
  expect(board.items[0]).toEqual(expect.objectContaining({ section: 'others', who: 'Wren', status: 'open' }))
  expect(summary(board)).toContain('Waiting on others:')
  expect(summary(board)).toContain('Sign-up count (Wren)')
})

test('an ask keeps the draft the user will send themselves', async () => {
  const board = must(apply(EMPTY, { action: 'ask', text: 'Send to Mabel?', draft: 'hey mabel, quick one' }))
  expect(board.items[0]?.draft).toBe('hey mabel, quick one')
})

test('a batch applies every op in order and reports the ones that failed', async () => {
  const ran = applyMany(EMPTY, [
    { action: 'ask', key: 'a', text: 'q1' },
    { action: 'remove', key: 'gone' },
    { action: 'note', key: 'n', text: 'shipped' },
    { action: 'ask', key: 'a', text: 'q1 updated' },
  ])
  expect(ran.board.items.map(item => [item.id, item.key, item.text])).toEqual([
    [1, 'a', 'q1 updated'],
    [2, 'n', 'shipped'],
  ])
  expect(ran.lines.length).toBe(4)
  expect(ran.lines[1]).toContain('failed')
  expect(ran.asked.map(item => item.id)).toEqual([1])
})

test('a workstream is tracked under its key and updated in place with its last activity time', async () => {
  let board = must(apply(EMPTY, { action: 'stream', key: 'stream:p1', text: 'P1 Lantern · launch day', who: 'Otto, Juno', at: 100 }))
  board = must(apply(board, { action: 'stream', key: 'stream:p1', text: 'P1 Lantern · launched', detail: 'notes', at: 200 }))
  expect(board.items).toEqual([
    expect.objectContaining({ id: 1, section: 'stream', status: 'open', text: 'P1 Lantern · launched', detail: 'notes', at: 200 }),
  ])
  expect(waiting(board).length).toBe(0)
  expect(summary(board)).toContain('Workstreams:')
})

const MIN = 60_000

test('a requests file is read as its list of ops', async () => {
  const ops = [{ action: 'stream', key: 's', text: 'S' }]
  expect(parseRequests(JSON.stringify({ ops }))).toEqual(ops)
  expect(parseRequests(JSON.stringify(ops))).toEqual(ops)
})

test('a requests file that is not JSON or holds no list of ops is refused', async () => {
  expect(parseRequests('not json')).toEqual({ error: expect.stringContaining('JSON') })
  expect(parseRequests('{"items": []}')).toEqual({ error: expect.stringContaining('ops') })
  expect(parseRequests('{"ops": [{"key": "x"}]}')).toEqual({ error: expect.stringContaining('action') })
})

test('a stream update changes only the fields it sends and keeps the rest', async () => {
  let board = must(apply(EMPTY, { action: 'stream', key: 's', text: 'S · old', who: 'Ann', detail: 'the log', at: 100 }))
  board = must(apply(board, { action: 'stream', key: 's', text: 'S · new' }))
  expect(board.items).toEqual([expect.objectContaining({ text: 'S · new', who: 'Ann', detail: 'the log', at: 100 })])
})

test('an ask asked again under its key replaces what it leaves out', async () => {
  let board = must(apply(EMPTY, { action: 'ask', key: 'q', text: 'Q?', detail: 'old evidence', options: ['a'] }))
  board = must(apply(board, { action: 'ask', key: 'q', text: 'Q again?' }))
  expect(board.items[0]?.detail).toBeUndefined()
  expect(board.items[0]?.options).toBeUndefined()
})

test('a stream op without a time is stamped now, inside a batch too, and a given time is kept', async () => {
  expect(stamped({ action: 'stream', key: 's', text: 'x' }, 500).at).toBe(500)
  expect(stamped({ action: 'stream', key: 's', text: 'x', at: 7 }, 500).at).toBe(7)
  expect(stamped({ action: 'note', text: 'x' }, 500).at).toBeUndefined()
  const batch = stamped({ action: 'batch', ops: [{ action: 'stream', key: 's', text: 'x' }, { action: 'ask', text: 'q' }] }, 500)
  expect(batch.ops?.map(op => op.at)).toEqual([500, undefined])
})

test('time since an activity reads in the largest whole unit', async () => {
  expect(ago(1000, 1000 + 20_000)).toBe('just now')
  expect(ago(0, 12 * MIN)).toBe('12m ago')
  expect(ago(0, 3 * 60 * MIN + 5 * MIN)).toBe('3h ago')
  expect(ago(0, 3 * 24 * 60 * MIN)).toBe('3d ago')
})

test('live workstreams come most recently active first and closed ones drop out', async () => {
  const ran = applyMany(EMPTY, [
    { action: 'stream', key: 'a', text: 'old', at: 100 },
    { action: 'stream', key: 'b', text: 'new', at: 300 },
    { action: 'stream', key: 'c', text: 'closed', at: 400 },
    { action: 'done', key: 'c' },
  ])
  expect(liveStreams(ran.board).map(item => item.text)).toEqual(['new', 'old'])
})

test('only work tools count toward a turn the board should reflect', async () => {
  for (const tool of ['Bash', 'Agent', 'SendMessage', 'Edit', 'Write', 'mcp__tracker__create_issue']) expect(isWork(tool)).toBe(true)
  for (const tool of ['Read', 'Grep', 'ToolSearch', 'mcp__board__board', 'mcp__board__chart']) expect(isWork(tool)).toBe(false)
})

test('the brief puts what waits on the user first, newest first, with finished items collapsed to a count', async () => {
  const ran = applyMany(EMPTY, [
    { action: 'plan', items: ['one', 'two', 'three'] },
    { action: 'done', id: 1 },
    { action: 'start', id: 2 },
    { action: 'note', text: 'older note' },
    { action: 'note', text: 'newer note' },
    { action: 'ask', key: 'pick', text: 'Pick a name?' },
    { action: 'stream', key: 'stream:x', text: 'X · rolling out', who: 'Ann', at: 0 },
  ])
  const text = brief(ran.board, 5 * MIN)
  expect(text.split('\n')[0]).toContain('Waiting on the user')
  expect(text).toContain('Pick a name? [pick]')
  expect(text).toContain('X · rolling out [stream:x] (Ann) · 5m ago')
  expect(text).toContain('1 done')
  expect(text).not.toContain('- one')
  expect(text.indexOf('newer note')).toBeLessThan(text.indexOf('older note'))
})

test('the brief never runs past its line cap and says how much it left out', async () => {
  const ran = applyMany(EMPTY, Array.from({ length: 40 }, (_, n) => ({ action: 'note' as const, text: `note ${n}` })))
  const lines = brief(ran.board, 0, 25).split('\n')
  expect(lines.length).toBe(25)
  expect(lines.at(-1)).toContain('more')
  expect(lines.join('\n')).toContain('note 39')
})

test('the pulse says how long since the board changed and what it holds', async () => {
  const ran = applyMany(EMPTY, [
    { action: 'plan', items: ['a', 'b'] },
    { action: 'done', id: 1 },
    { action: 'stream', key: 's', text: 'S' },
    { action: 'ask', text: 'q' },
  ])
  const line = pulse({ ...ran.board, changedAt: 0 }, 12 * MIN)
  expect(line).toContain('last change 12m ago')
  expect(line).toContain('1 workstream')
  expect(line).toContain('plan 1/2')
  expect(line).toContain('1 waiting on the user')
  expect(pulse(ran.board, 0)).not.toContain('last change')
})

test('a batch cannot nest or show', async () => {
  const ran = applyMany(EMPTY, [{ action: 'batch' }, { action: 'show' }])
  expect(ran.board).toEqual(EMPTY)
  expect(ran.lines.every(line => line.includes('failed'))).toBe(true)
})
