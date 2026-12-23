import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type Engine = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

const HOME = '/home'
const SESSION = 'session:1'
const TERMINAL = 'com.superlogical.terminal'
const DIALOG = ' Do you want to proceed?\n ❯ 1. Yes\n   2. No\n'

const VIEW = {
  session_id: SESSION,
  label: 'lantern',
  active_window_id: 'window:1',
  windows: ['mine', 'worker'].map((name, index) => ({
    window_id: `window:${index + 1}`,
    focused_block_id: `block:${name}`,
    layers: [{ blocks: [{ block_id: `block:${name}`, creator_name: TERMINAL }] }],
  })),
}

const RECORDS = [
  { pid: 10, sessionId: 'me', name: 'Mine' },
  { pid: 11, sessionId: 'w', name: 'Worker', status: 'idle' },
]

function world(on: On, screen: string) {
  const sent: string[] = []
  const pidOf = (argv: readonly string[]) => (argv.includes('block:mine') ? 10 : 11)
  const answer = (argv: readonly string[]) => {
    const line = argv.join(' ')
    if (line.startsWith('ps ')) return RECORDS.map(record => `${record.pid} ttys0${record.pid} claude`).join('\n')
    if (line.startsWith('lsappinfo info')) return 'bundleID="com.superlogical.rex"'
    if (line.includes('client ls')) return JSON.stringify({ clients: [{ info: { kind: 'app' }, session_ids: [SESSION] }] })
    if (line.includes('session inspect')) return JSON.stringify(VIEW)
    if (line.endsWith('ls --json')) return JSON.stringify({ sessions: [{ session_id: SESSION }] })
    if (line.endsWith(' process')) return JSON.stringify({ foreground: { pid: pidOf(argv), cwd: '/x/app' } })
    if (line.endsWith(' title')) return JSON.stringify({ title: 'a title' })
    if (line.endsWith(' size')) return JSON.stringify({ rows: 10 })
    if (line.includes(' capture ')) return screen
    if (line.includes(' window new ')) return JSON.stringify({ block_ids: ['block:new'] })
    if (argv[0] === 'rex') sent.push(line.replace('rex --autostart=false ', ''))
    return ''
  }
  on('env.get', (_, e) => ({ value: { HOME, REX_BLOCK: 'block:mine' }[e.name] }))
  on('session.id', () => ({ value: 'me' }))
  on('session.cwd', () => ({ value: '/x/app' }))
  on('fs.list', () => ({
    value: RECORDS.map(record => ({ name: `${record.pid}.json`, kind: 'file' as const, size: 1, mtimeMs: 1, isLink: false })),
  }))
  on('fs.read', (_, e) => ({ value: JSON.stringify(RECORDS.find(record => e.path.endsWith(`/${record.pid}.json`))) }))
  on('process.run', (_, e) => ({
    value: { exitCode: 0, stdout: answer(e.argv), stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  return sent
}

function call($: Engine, name: string, args: Record<string, unknown>) {
  return $.tool.call({ tool: `mcp__rex__${name}`, ...args } as Parameters<Engine['tool']['call']>[0])
}

test('text is pasted into another session and then entered', async ($, on) => {
  const sent = world(on, 'ready')
  await call($, 'type', { pane: 'Worker', text: 'one\ntwo', enter: true })
  expect(sent.length).toBe(2)
  expect(sent[0]).toContain('"type":"paste","payload":{"text":"one\\ntwo"}')
  expect(sent[1]).toBe('send-key -s session:1 -b block:worker enter')
})

test('nothing is typed into the pane this session runs in', async ($, on) => {
  const sent = world(on, 'ready')
  const ran = await call($, 'type', { pane: 'Mine', text: 'hello', evenIfFocused: true })
  expect(ran.deny).toContain('this session runs in')
  expect(sent).toEqual([])
})

test('a permission dialog is answered only with the approval of the user', async ($, on) => {
  const sent = world(on, DIALOG)
  const refused = await call($, 'key', { pane: 'Worker', key: '1' })
  expect(refused.deny).toContain('permission dialog')
  expect(sent).toEqual([])
  await call($, 'key', { pane: 'Worker', key: '1', userApproved: true })
  expect(sent).toEqual(['send-key -s session:1 -b block:worker 1'])
})

test('an opened tab runs its command and answers with the new pane', async ($, on) => {
  const sent = world(on, '')
  const ran = await call($, 'open', { where: 'tab', command: 'make', title: 'Build' })
  expect(ran.result).toBe('Opened tab pane block:new.')
  expect(sent[0]).toContain('"block_id":"block:new"')
  expect(sent[1]).toContain('block:new enter')
})
